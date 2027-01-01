/**
 * Task #87 (T16) — business-logic verification of cache timestamps.
 *
 * Verifies through the REAL built code path (main.js -> fetchSeasons, which
 * exercises the private getCache/setCache helpers):
 *   S1: setCache round-trip — cache file carries { ts: epoch ms, data }.
 *   S2: cache hit returns the payload (not the wrapper) without an API call.
 *   S3: legacy cache file (bare payload, no ts) stays readable — data is
 *       returned as-is, age unknown, no API call.
 *
 * Run: node tests/task87-cache-timestamp.cjs   (exit 0 = all criteria met)
 */
"use strict";
const Module = require("module");
const path = require("path");
const assert = require("assert");

// Redirect `require("obsidian")` to the local stub BEFORE loading main.js.
const STUB = path.join(__dirname, "obsidian-stub.cjs");
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  if (request === "obsidian") return STUB;
  return origResolve.call(this, request, ...args);
};

const stub = require(STUB);

// Count real API calls so cache hits can be proven (main.js calls
// `obsidian.requestUrl` as a property at call time, so the wrap applies).
let apiCalls = 0;
const origRequestUrl = stub.requestUrl;
stub.requestUrl = async (opts) => {
  apiCalls++;
  return origRequestUrl(opts);
};

// Load the built main.js explicitly as CommonJS (repo package.json is ESM,
// but the Obsidian bundle is CJS — same as Obsidian itself loads it).
const fs = require("fs");
const mainPath = path.join(__dirname, "..", "main.js");
const mainModule = new Module(mainPath, null);
mainModule.filename = mainPath;
mainModule.paths = Module._nodeModulePaths(path.dirname(mainPath));
mainModule._compile(fs.readFileSync(mainPath, "utf8"), mainPath);
const PluginClass = mainModule.exports.default;

// --- fake vault (real file map, so cache writes/reads go through it) -------
function makeVault(files) {
  return {
    adapter: {
      exists: async (p) => files.has(p),
      write: async (p, content) => {
        files.set(p, content);
      },
      mkdir: async () => {},
      read: async (p) => {
        if (!files.has(p)) throw new Error("no file " + p);
        return files.get(p);
      },
      readBinary: async () => new ArrayBuffer(0),
      writeBinary: async () => {},
    },
    read: async (f) => {
      if (!files.has(f.path)) throw new Error("no file " + f.path);
      return files.get(f.path);
    },
    getAbstractFileByPath: (p) => (files.has(p) ? p : null),
    process: async (f, cb) => {
      files.set(f.path, cb());
    },
    getMarkdownFiles: () => [],
  };
}

function makePlugin(vault) {
  const p = new PluginClass({ vault }, { version: "0.11.1", dir: "" });
  p.settings = {
    apiKeys: ["test-key"],
    cacheDir: ".kinopoisk-cache",
  };
  return p;
}

const FILM_ID = "777";
const CACHE_PATH = `.kinopoisk-cache/seasons-${FILM_ID}.json`;
const PAYLOAD = { items: [{ number: 1, episodes: [] }], total: 1 };

async function main() {
  // S1: setCache round-trip — record carries ts + data.
  const files = new Map();
  globalThis.__fakeDetail = PAYLOAD;
  const plugin = makePlugin(makeVault(files));
  const fetched = await plugin.fetchSeasons(FILM_ID);
  assert.deepStrictEqual(fetched, PAYLOAD, "S1: API payload returned on miss");
  assert.ok(files.has(CACHE_PATH), "S1: cache file written");
  const record = JSON.parse(files.get(CACHE_PATH));
  assert.strictEqual(typeof record.ts, "number", "S1: ts is a number (epoch ms)");
  assert.ok(record.ts > 1e12, "S1: ts looks like epoch ms");
  assert.deepStrictEqual(record.data, PAYLOAD, "S1: data holds the payload");
  console.log("S1 OK: setCache stores { ts: epoch ms, data }");

  // S2: cache hit returns data (not the wrapper), no extra API call.
  const callsBefore = apiCalls;
  const hit = await plugin.fetchSeasons(FILM_ID);
  assert.deepStrictEqual(hit, PAYLOAD, "S2: cached data returned, wrapper unwrapped");
  assert.strictEqual(apiCalls, callsBefore, "S2: no API call on cache hit");
  console.log("S2 OK: getCache unwraps { ts, data } -> data");

  // S3: legacy cache file (bare payload, no ts) stays readable.
  files.set(CACHE_PATH, JSON.stringify(PAYLOAD));
  const callsBeforeLegacy = apiCalls;
  const legacy = await plugin.fetchSeasons(FILM_ID);
  assert.deepStrictEqual(legacy, PAYLOAD, "S3: legacy bare payload returned as-is");
  assert.strictEqual(apiCalls, callsBeforeLegacy, "S3: no API call on legacy hit");
  console.log("S3 OK: legacy cache file readable, age unknown");

  console.log("All task #87 cache criteria met");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
