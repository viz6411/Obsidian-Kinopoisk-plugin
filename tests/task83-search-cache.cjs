/**
 * Task #83 (T24) — business-logic verification of the search result cache.
 *
 * Verifies through the REAL built code path (main.js -> searchFilms, which
 * exercises the private getCache/setCache helpers):
 *   S1: first search writes the `search-<basename>` cache record.
 *   S2: repeat search for the same basename returns from cache, no API call.
 *   S3: missing record is a miss — the API call happens.
 *
 * Run: node tests/task83-search-cache.cjs   (exit 0 = all criteria met)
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

// Controlled API payload + call counter: the stub hook decides what the API
// returns, the wrapper counts real calls so cache hits can be proven.
const SEARCH_PAYLOAD = { films: [{ nameRu: "Дюна", nameEn: "Dune", year: "2021" }], total: 1 };
globalThis.__fakeRequestUrl = async () => ({ status: 200, json: SEARCH_PAYLOAD });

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

// The batch flow searches by file basename, so the cache key is
// `search-<basename>` (encodeURIComponent is identity for plain names).
const BASENAME = "Dune";
const CACHE_PATH = `.kinopoisk-cache/search-${BASENAME}.json`;

async function main() {
  const files = new Map();
  const plugin = makePlugin(makeVault(files));

  // S1: first search writes the `search-<basename>` record.
  const first = await plugin.searchFilms(BASENAME);
  assert.deepStrictEqual(first, SEARCH_PAYLOAD, "S1: API payload returned on miss");
  assert.strictEqual(apiCalls, 1, "S1: one API call on miss");
  assert.ok(files.has(CACHE_PATH), "S1: cache file `search-" + BASENAME + "` written");
  const record = JSON.parse(files.get(CACHE_PATH));
  assert.deepStrictEqual(record.data, SEARCH_PAYLOAD, "S1: record carries the payload");
  console.log("S1 OK: first search writes `search-" + BASENAME + "` cache");

  // S2: repeat search returns from cache without an API call.
  const callsBefore = apiCalls;
  const hit = await plugin.searchFilms(BASENAME);
  assert.deepStrictEqual(hit, SEARCH_PAYLOAD, "S2: cached payload returned");
  assert.strictEqual(apiCalls, callsBefore, "S2: no API call on cache hit");
  console.log("S2 OK: repeat search served from cache, zero API calls");

  // S3: no record -> miss -> the API call happens.
  const callsBeforeMiss = apiCalls;
  const miss = await plugin.searchFilms("Inception");
  assert.deepStrictEqual(miss, SEARCH_PAYLOAD, "S3: fresh payload returned on miss");
  assert.strictEqual(apiCalls, callsBeforeMiss + 1, "S3: API call on miss");
  console.log("S3 OK: missing record is a miss, API call performed");

  console.log("All task #83 search-cache criteria met");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});