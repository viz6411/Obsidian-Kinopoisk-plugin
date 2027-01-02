/**
 * Task #90 (T27) — batch preview/summary harness (restores the lost T11
 * harness): the pre-run preview Notice (note count + search-cache-miss
 * estimate) and the final summary with the THREE counters introduced by
 * T22 (#98): enriched / skipped / failed.
 *
 * Unlike task89/task98, the focus here is the user-facing batch chatter:
 *   S1: 2 film notes, one with a cached `search-<name>` record, one without
 *       -> preview says "Found 2 ... ~1 API request(s) needed (search cache
 *       miss)"; the estimate matches reality (exactly 1 search API call);
 *       summary "2 enriched, 0 skipped, 0 failed".
 *   S2: mixed batch where one note's details API returns 500 (internal
 *       error) -> summary "1 enriched, 0 skipped, 1 failed" (error counted
 *       as failed, NEVER as enriched); per-note ❌ Notice preserved.
 *
 * Run: node tests/task90-batch-preview-summary.cjs   (exit 0 = criteria met)
 */
"use strict";
const Module = require("module");
const path = require("path");
const assert = require("assert");
const fs = require("fs");

// enrichAllNotes ends each note with window.setTimeout (popout-safe timer).
globalThis.window = { setTimeout: (fn) => setTimeout(fn, 0) };

const STUB = path.join(__dirname, "obsidian-stub.cjs");
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  if (request === "obsidian") return STUB;
  return origResolve.call(this, request, ...args);
};
const stub = require(STUB);
const { TFile } = stub;

const mainPath = path.join(__dirname, "..", "main.js");
const mainModule = new Module(mainPath, null);
mainModule.filename = mainPath;
mainModule.paths = Module._nodeModulePaths(path.dirname(mainPath));
mainModule._compile(fs.readFileSync(mainPath, "utf8"), mainPath);
const PluginClass = mainModule.exports.default;

const CACHE = ".kinopoisk-cache";
const DETAIL_OK = {
  filmId: 423894,
  webUrl: "https://www.kinopoisk.ru/film/423894/",
  ratingKinopoisk: 8.9,
  description: "Тестовое описание.",
};

// Real searchFilms/processFilmSelection; the only mocked boundary is
// requestUrl (same pattern as task98).
function makePlugin(noteEntries) {
  const files = new Map(noteEntries);
  const plugin = new PluginClass(
    {
      vault: {
        adapter: {
          exists: async (p) => files.has(p),
          write: async (p, content) => { files.set(p, content); },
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
        process: async (f, cb) => { files.set(f.path, cb(files.get(f.path))); },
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
    posterDir: "p", serialPosterDir: "sp", cacheDir: CACHE, autoCache: false,
    filmMapping: {
      webUrl: "kinopoisk", ratingKinopoisk: "kp_rating",
      description: "description",
    },
    serialMapping: { webUrl: "kinopoisk" },
    overwriteExisting: true, missingProperty: "add",
    filmNoteProperty: "type", filmNoteValue: "film",
    serialNoteProperty: "type", serialNoteValue: "serial",
    filmFields: ["webUrl", "ratingKinopoisk", "description"],
    serialFields: ["webUrl"],
    filmTemplate: "", serialTemplate: "",
  };
  plugin.__files = files;
  return plugin;
}

// Search endpoint answers from the name->filmId map; details endpoint
// returns 500 for failingFilmIds. Counts search calls (S1 estimate check).
let searchCalls = 0;
function installApi(filmIdByName, failingFilmIds) {
  globalThis.__fakeRequestUrl = async (opts) => {
    const s = opts.url.match(/search-by-keyword\?keyword=([^&]*)/);
    if (s) {
      searchCalls++;
      const name = decodeURIComponent(s[1]);
      return {
        status: 200,
        json: {
          films: [{
            filmId: filmIdByName[name], nameRu: name, year: 2003, type: "FILM",
          }],
        },
      };
    }
    const d = opts.url.match(/\/films\/(\d+)/);
    if (d && failingFilmIds.includes(Number(d[1]))) {
      return { status: 500, json: {} };
    }
    return { status: 200, json: DETAIL_OK };
  };
}

const FILM_NOTE = "---\ntype: film\n---\n";
const countersOf = (notice) => {
  const m = notice.match(/✅ Done: (\d+) enriched, (\d+) skipped, (\d+) failed\./);
  assert.ok(m, "summary must carry the three counters (enriched/skipped/failed): " + notice);
  return { enriched: +m[1], skipped: +m[2], failed: +m[3] };
};

(async () => {
  // --- S1: preview Notice — note count + cache-miss estimate ---
  {
    const plugin = makePlugin([
      ["Films/Кэш.md", FILM_NOTE],
      ["Films/Новый.md", FILM_NOTE],
    ]);
    // Pre-seed the search cache for "Кэш" (task #83 key, wrapped record).
    const cachedKey = `${CACHE}/search-${encodeURIComponent("Кэш")}.json`;
    plugin.__files.set(cachedKey, JSON.stringify({
      ts: Date.now(),
      data: { films: [{ filmId: 111, nameRu: "Кэш", year: 2001, type: "FILM" }] },
    }));

    globalThis.__notices = [];
    searchCalls = 0;
    installApi({ "Кэш": 111, "Новый": 222 }, []);
    await plugin.enrichAllNotes("film");

    const notices = globalThis.__notices;
    assert.ok(
      /^Found 2 film note\(s\); ~1 API request\(s\) needed \(search cache miss\)/
        .test(notices[0]),
      "S1: preview must report note count + cache-miss estimate: " + notices[0]
    );
    assert.strictEqual(searchCalls, 1,
      "S1: estimate must match reality — only the cache miss hits the search API");
    assert.deepStrictEqual(countersOf(notices[notices.length - 1]),
      { enriched: 2, skipped: 0, failed: 0 },
      "S1: all-fine batch -> 2 enriched, 0 skipped, 0 failed");
    assert.ok(/kinopoisk:.*https:\/\/www\.kinopoisk\.ru\/film\/423894\//
        .test(plugin.__files.get("Films/Новый.md")),
      "S1: enriched note must be persisted with API data: " +
      plugin.__files.get("Films/Новый.md"));
    console.log("S1 OK: preview (count + miss estimate) and 3-counter summary");
  }

  // --- S2: internal error -> failed++, NOT enriched++; ❌ Notice stays ---
  {
    const plugin = makePlugin([
      ["Films/А.md", FILM_NOTE],
      ["Films/Б.md", FILM_NOTE],
    ]);
    globalThis.__notices = [];
    searchCalls = 0;
    installApi({ "А": 423894, "Б": 999 }, [999]);
    await plugin.enrichAllNotes("film");

    const notices = globalThis.__notices;
    assert.ok(/~2 API request\(s\) needed/.test(notices[0]),
      "S2: preview with two misses -> ~2: " + notices[0]);
    assert.deepStrictEqual(countersOf(notices[notices.length - 1]),
      { enriched: 1, skipped: 0, failed: 1 },
      "S2: internal error must count as failed, not enriched");

    const failNotice = notices.find(
      (n) => n.startsWith("❌") && n.includes("Kinopoisk API")
    );
    assert.ok(failNotice,
      "S2: per-note ❌ Notice for the internal error must remain: " +
      JSON.stringify(notices));
    assert.ok(notices.some((n) => n.includes('✅ Updated "А"')),
      "S2: ✅ per-note Notice for the enriched note must remain");
    assert.strictEqual(plugin.__files.get("Films/Б.md"), FILM_NOTE,
      "S2: failed note must not be modified");
    console.log("S2 OK: error counted as failed (not enriched); ❌ Notice intact");
  }

  console.log("\nALL TASK #90 PREVIEW/SUMMARY CRITERIA MET");
})().catch((e) => {
  console.error("FAIL:", e.message);
  process.exit(1);
});
