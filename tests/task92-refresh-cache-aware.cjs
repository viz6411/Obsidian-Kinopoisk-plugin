/**
 * Task #92 (T17) — cache-aware rating refresh (business logic).
 *
 * Verifies through the REAL built code path (main.js -> refreshRatings):
 *   S1: cache hit — a `film-<id>` record whose ts is inside the freshness
 *       window is skipped with ZERO API calls (note untouched).
 *   S2: cache miss — details endpoint is called, ONLY the rating property is
 *       rewritten (other frontmatter + body kept), cache record refreshed
 *       with a new ts.
 *   S3: summary — one run over fresh/stale/broken notes reports truthful
 *       "updated, skipped, failed" counts.
 *
 * The UI button/age-selector wiring is covered by tests/task93-refresh-ratings.cjs.
 *
 * Run: node tests/task92-refresh-cache-aware.cjs   (exit 0 = all criteria met)
 */
"use strict";
const Module = require("module");
const path = require("path");
const assert = require("assert");
const fs = require("fs");

// Redirect `require("obsidian")` to the local stub BEFORE loading main.js.
const STUB = path.join(__dirname, "obsidian-stub.cjs");
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  if (request === "obsidian") return STUB;
  return origResolve.call(this, request, ...args);
};

const stub = require(STUB);
const { TFile } = stub;

// Count real API calls (and remember their URLs) so cache hits can be proven.
// main.js calls `obsidian.requestUrl` as a property at call time, so the
// wrap applies.
let apiCalls = 0;
const apiUrls = [];
const origRequestUrl = stub.requestUrl;
stub.requestUrl = async (opts) => {
  apiCalls++;
  apiUrls.push(opts.url);
  return origRequestUrl(opts);
};

// Load the built main.js explicitly as CommonJS (repo package.json is ESM,
// but the Obsidian bundle is CJS — same as Obsidian itself loads it).
const mainPath = path.join(__dirname, "..", "main.js");
const mainModule = new Module(mainPath, null);
mainModule.filename = mainPath;
mainModule.paths = Module._nodeModulePaths(path.dirname(mainPath));
mainModule._compile(fs.readFileSync(mainPath, "utf8"), mainPath);
const PluginClass = mainModule.exports.default;

const yaml = require("js-yaml");
const DAY_MS = 24 * 60 * 60 * 1000;
const CACHE = ".kinopoisk-cache";

// --- fake vault (real file map, so cache writes/reads go through it) -------
function makePlugin(noteEntries) {
  const files = new Map(noteEntries);
  const plugin = new PluginClass(
    {
      vault: {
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
        },
        read: async (f) => {
          if (!files.has(f.path)) throw new Error("no file " + f.path);
          return files.get(f.path);
        },
        process: async (f, cb) => {
          files.set(f.path, cb());
        },
        getMarkdownFiles: () =>
          [...files.keys()]
            .filter((p) => !p.startsWith(CACHE + "/"))
            .map((p) => new TFile(p)),
      },
    },
    { version: "0.11.1", dir: "" }
  );
  plugin.settings = {
    apiKeys: ["test-key"],
    cacheDir: CACHE,
    filmMapping: { webUrl: "kinopoisk", ratingKinopoisk: "kp_rating" },
    serialMapping: { webUrl: "kinopoisk", ratingKinopoisk: "kp_rating" },
    overwriteExisting: true,
    missingProperty: "add",
    filmNoteProperty: "type",
    filmNoteValue: "film",
    serialNoteProperty: "type",
    serialNoteValue: "serial",
  };
  plugin.__files = files;
  return plugin;
}

function parseFm(content) {
  const m = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  assert.ok(m, "note must have frontmatter");
  return { fm: yaml.load(m[1]) || {}, body: m[2] };
}

function lastNotice() {
  return (globalThis.__notices || []).join("\n");
}

// --- fixtures ---------------------------------------------------------------
// film notes: type=film, kinopoisk link carries the filmId, kp_rating to refresh.
const FRESH = [
  "Films/Fresh.md",
  "---\ntype: film\nkinopoisk: https://www.kinopoisk.ru/film/777/\nkp_rating: 7\ndescription: keep-fresh\n---\n\nBody fresh\n",
];
const STALE = [
  "Films/Stale.md",
  "---\ntype: film\nkinopoisk: https://www.kinopoisk.ru/film/888/\nkp_rating: 5\ndescription: keep-stale\n---\n\nBody stale\n",
];
const BROKEN = [
  "Films/Broken.md",
  "---\ntype: film\nkinopoisk: https://www.kinopoisk.ru/film/999/\nkp_rating: 6\n---\n\nBody broken\n",
];
const DETAIL_888 = { ratingKinopoisk: 8.5, nameRu: "Stale" };

async function main() {
  // S1 — cache hit (fresh ts inside the window): no API call, note untouched,
  // skipped counted.
  {
    const plugin = makePlugin([FRESH]);
    plugin.__files.set(
      `${CACHE}/film-777.json`,
      JSON.stringify({ ts: Date.now() - DAY_MS, data: { ratingKinopoisk: 9 } })
    );
    globalThis.__notices = [];
    const callsBefore = apiCalls;
    await plugin.refreshRatings(30);
    assert.strictEqual(apiCalls, callsBefore, "S1: zero API calls on fresh cache");
    const { fm, body } = parseFm(plugin.__files.get("Films/Fresh.md"));
    assert.strictEqual(fm.kp_rating, 7, "S1: rating untouched");
    assert.ok(body.includes("Body fresh"), "S1: body untouched");
    assert.ok(
      /0 updated, 1 skipped, 0 failed/.test(lastNotice()),
      `S1: summary counts skipped, got: ${lastNotice()}`
    );
    console.log("S1 OK: fresh cache -> no API call, skipped++, note untouched");
  }

  // S2 — cache miss (no record): details endpoint called, ONLY the rating
  // property rewritten, cache record refreshed with a new ts.
  {
    const plugin = makePlugin([STALE]);
    globalThis.__notices = [];
    globalThis.__fakeDetail = DETAIL_888;
    const callsBefore = apiCalls;
    const tsBefore = Date.now();
    await plugin.refreshRatings(30);
    assert.strictEqual(apiCalls, callsBefore + 1, "S2: exactly one API call");
    assert.match(apiUrls[apiUrls.length - 1], /\/api\/v2\.2\/films\/888$/, "S2: details endpoint");
    const { fm, body } = parseFm(plugin.__files.get("Films/Stale.md"));
    assert.strictEqual(fm.kp_rating, 8.5, "S2: rating property updated");
    assert.strictEqual(fm.description, "keep-stale", "S2: other frontmatter kept");
    assert.strictEqual(fm.type, "film", "S2: type kept");
    assert.strictEqual(fm.kinopoisk, "https://www.kinopoisk.ru/film/888/", "S2: link kept");
    assert.ok(body.includes("Body stale"), "S2: body kept");
    const rec = JSON.parse(plugin.__files.get(`${CACHE}/film-888.json`));
    assert.ok(rec.ts >= tsBefore, "S2: cache record carries a new ts");
    assert.strictEqual(rec.data.ratingKinopoisk, 8.5, "S2: cache data refreshed");
    assert.ok(
      /1 updated, 0 skipped, 0 failed/.test(lastNotice()),
      `S2: summary counts updated, got: ${lastNotice()}`
    );
    console.log("S2 OK: cache miss -> API call, rating-only rewrite, new cache ts");
  }

  // S3 — one run over fresh + stale + broken notes: truthful
  // "updated, skipped, failed" summary; broken note left untouched.
  {
    const plugin = makePlugin([FRESH, STALE, BROKEN]);
    plugin.__files.set(
      `${CACHE}/film-777.json`,
      JSON.stringify({ ts: Date.now() - DAY_MS, data: {} })
    );
    // 888 stays cache-less (stale/miss -> refreshed); 999 fails with a 500.
    globalThis.__notices = [];
    globalThis.__fakeDetail = DETAIL_888;
    globalThis.__fakeRequestUrl = (opts) =>
      opts.url.includes("/films/999")
        ? { status: 500, json: null }
        : { status: 200, json: globalThis.__fakeDetail };
    await plugin.refreshRatings(30);
    assert.ok(
      /1 updated, 1 skipped, 1 failed/.test(lastNotice()),
      `S3: summary reports updated/skipped/failed, got: ${lastNotice()}`
    );
    const broken = parseFm(plugin.__files.get("Films/Broken.md"));
    assert.strictEqual(broken.fm.kp_rating, 6, "S3: broken note untouched");
    console.log("S3 OK: summary '1 updated, 1 skipped, 1 failed', broken kept");
  }

  console.log("All task #92 cache-aware refresh criteria met");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});