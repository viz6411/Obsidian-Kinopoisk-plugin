/**
 * Task #86 (T15) — poster download retry with backoff on transient CDN errors.
 *
 * Runs the REAL built code path (main.js -> downloadPoster) against a stubbed
 * `obsidian` module. Scenarios per card:
 *   - transient failures (network throw / 5xx) x2 then success -> true, 3 calls;
 *   - persistent 404 -> false, exactly 1 call (no extra attempts);
 *   - idempotency (file exists -> true, no request) and empty body -> immediate fail.
 *
 * Run: node tests/task86-poster-retry.cjs   (exit 0 = all criteria met)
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

// Load the built main.js explicitly as CommonJS (repo package.json is ESM,
// but the Obsidian bundle is CJS — same as Obsidian itself loads it).
const fs = require("fs");
const mainPath = path.join(__dirname, "..", "main.js");
const mainModule = new Module(mainPath, null);
mainModule.filename = mainPath;
mainModule.paths = Module._nodeModulePaths(path.dirname(mainPath));
mainModule._compile(fs.readFileSync(mainPath, "utf8"), mainPath);
const PluginClass = mainModule.exports.default;

// --- fake vault (adapter only; downloadPoster touches nothing else) ----------
function makeVault(fileExists) {
  return {
    adapter: {
      exists: async (p) => (p === "Films_posters/1.jpg" ? fileExists : false),
      mkdir: async () => {},
      writeBinary: async () => {},
    },
  };
}

function makePlugin(vault) {
  return new PluginClass({ vault }, { version: "0.9.2", dir: "" });
}

// Neutralize the 1s/2s backoff sleeps so the harness stays fast.
const realSetTimeout = globalThis.setTimeout;
function fastTimers() {
  globalThis.setTimeout = (fn) => {
    fn();
    return 0;
  };
}
function realTimers() {
  globalThis.setTimeout = realSetTimeout;
}

const URL = "https://cdn.kinopoisk.ru/poster/1.jpg";
const DEST = "Films_posters/1.jpg";
const OK_BODY = () => ({ status: 200, arrayBuffer: new ArrayBuffer(8) });

async function main() {
  fastTimers();
  try {
    // S1: idempotency — file already exists -> true, requestUrl never called.
    {
      globalThis.__notices = [];
      let calls = 0;
      globalThis.__fakeRequestUrl = () => {
        calls++;
        return OK_BODY();
      };
      const plugin = makePlugin(makeVault(true));
      const ok = await plugin.downloadPoster(URL, DEST);
      assert.strictEqual(ok, true, "S1: existing file -> true");
      assert.strictEqual(calls, 0, "S1: no download attempt when file exists");
      console.log("S1 OK: idempotency preserved (exists -> true, 0 requests)");
    }

    // S2: transient network errors (throw) x2, then success -> true, 3 calls.
    {
      globalThis.__notices = [];
      let calls = 0;
      globalThis.__fakeRequestUrl = () => {
        calls++;
        if (calls < 3) throw new Error("network timeout");
        return OK_BODY();
      };
      const plugin = makePlugin(makeVault(false));
      const ok = await plugin.downloadPoster(URL, DEST);
      assert.strictEqual(ok, true, "S2: transient x2 then success -> true");
      assert.strictEqual(calls, 3, "S2: exactly 3 attempts");
      assert.strictEqual(globalThis.__notices.length, 0, "S2: no failure notice");
      console.log("S2 OK: network timeout x2 retried, success on 3rd attempt");
    }

    // S3: transient 5xx x2, then success -> true, 3 calls.
    {
      globalThis.__notices = [];
      let calls = 0;
      globalThis.__fakeRequestUrl = () => {
        calls++;
        if (calls < 3) return { status: 503, arrayBuffer: new ArrayBuffer(0) };
        return OK_BODY();
      };
      const plugin = makePlugin(makeVault(false));
      const ok = await plugin.downloadPoster(URL, DEST);
      assert.strictEqual(ok, true, "S3: 5xx x2 then success -> true");
      assert.strictEqual(calls, 3, "S3: exactly 3 attempts");
      console.log("S3 OK: 503 x2 retried, success on 3rd attempt");
    }

    // S4: persistent 404 -> false, exactly 1 call (no extra attempts), Notice shown.
    {
      globalThis.__notices = [];
      let calls = 0;
      globalThis.__fakeRequestUrl = () => {
        calls++;
        return { status: 404, arrayBuffer: new ArrayBuffer(0) };
      };
      const plugin = makePlugin(makeVault(false));
      const ok = await plugin.downloadPoster(URL, DEST);
      assert.strictEqual(ok, false, "S4: persistent 404 -> false");
      assert.strictEqual(calls, 1, "S4: permanent 404 fails immediately, no retries");
      assert.ok(
        globalThis.__notices.some((n) => n.includes("Poster download failed")),
        "S4: failure Notice preserved"
      );
      console.log("S4 OK: 404 -> false after 1 attempt, Notice preserved");
    }

    // S5: empty body on 200 -> false immediately, 1 call.
    {
      globalThis.__notices = [];
      let calls = 0;
      globalThis.__fakeRequestUrl = () => {
        calls++;
        return { status: 200, arrayBuffer: new ArrayBuffer(0) };
      };
      const plugin = makePlugin(makeVault(false));
      const ok = await plugin.downloadPoster(URL, DEST);
      assert.strictEqual(ok, false, "S5: empty body -> false");
      assert.strictEqual(calls, 1, "S5: empty body fails immediately, no retries");
      console.log("S5 OK: empty body -> false after 1 attempt");
    }

    console.log("\nALL TASK #86 CRITERIA VERIFIED");
  } finally {
    realTimers();
    delete globalThis.__fakeRequestUrl;
  }
}

main().catch((e) => {
  console.error("FAILED:", e.message);
  process.exit(1);
});
