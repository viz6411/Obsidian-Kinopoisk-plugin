/**
 * Task #98 (T22) — batch summary must count internal enrichment errors
 * separately: "обработано / пропущено / ошибки" (enriched / skipped / failed).
 *
 * Business requirement: processFilmSelection catches its own internal error
 * (per-note ❌ Notice) and must report it to the batch caller; the batch
 * counts such a note under FAILED, not enriched. Per-note ❌ Notice stays.
 *
 * Unlike task89 (which mocks processFilmSelection), this harness runs the
 * REAL processFilmSelection and injects a realistic external failure at the
 * Kinopoisk details boundary (API 500 for one film only):
 *   S1: mixed batch — film A enriches fine (content persisted), film B's
 *       details API returns 500 -> summary "1 enriched, 0 skipped, 1 failed",
 *       per-note ❌ Notice present, ✅-note content written with API data.
 *   S2: all-fail batch — both details calls error -> "0 enriched, 0 skipped,
 *       2 failed": internal errors are NEVER counted as enriched.
 *
 * Run: node tests/task98-batch-error-counter.cjs   (exit 0 = criteria met)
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

// Fake vault with a real file map (cache reads/writes go through it), same
// pattern as task92.
function makePlugin(noteEntries, searchByName) {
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
  plugin.searchFilms = async (name) => {
    plugin.__searched = plugin.__searched || [];
    plugin.__searched.push(name);
    return searchByName(name);
  };
  // REAL processFilmSelection — not mocked. The only boundary is requestUrl.
  plugin.__files = files;
  return plugin;
}

// Details endpoint: 500 for film 999 (per-film API failure), 200 otherwise.
function installDetailsApi(failingFilmIds) {
  globalThis.__fakeRequestUrl = async (opts) => {
    const m = opts.url.match(/\/films\/(\d+)/);
    if (m && failingFilmIds.includes(Number(m[1]))) {
      return { status: 500, json: {} };
    }
    return { status: 200, json: DETAIL_OK };
  };
}

const summaryOf = () => globalThis.__notices[globalThis.__notices.length - 1];

(async () => {
  // --- S1: mixed batch — one enriched, one internal API error ---
  {
    const plugin = makePlugin(
      [
        ["Films/Тест.md", "---\ntype: film\n---\n\nОписание.\n"],
        ["Films/Сбой.md", "---\ntype: film\n---\n"],
      ],
      (name) => ({
        films: [{
          filmId: name === "Тест" ? 423894 : 999,
          nameRu: name, year: 2003, type: "FILM",
        }],
      })
    );
    globalThis.__notices = [];
    installDetailsApi([999]);
    await plugin.enrichAllNotes("film");

    const summary = summaryOf();
    assert.ok(/1 enriched, 0 skipped, 1 failed/.test(summary),
      "S1: internal error must count as failed, not enriched: " + summary);

    // Per-note ❌ Notice invariant: preserved, carries the internal error.
    const failNotice = globalThis.__notices.find(
      (n) => n.startsWith("❌") && n.includes("Kinopoisk API")
    );
    assert.ok(failNotice,
      "S1: per-note ❌ Notice for the internal error must remain: " +
      JSON.stringify(globalThis.__notices));

    // ✅-note: business-visible outcome — note content persisted with API data.
    const okNote = plugin.__files.get("Films/Тест.md");
    assert.ok(/kinopoisk:.*https:\/\/www\.kinopoisk\.ru\/film\/423894\//.test(okNote),
      "S1: enriched note must contain the Kinopoisk URL: " + okNote);
    assert.ok(globalThis.__notices.some((n) => n.includes("✅ Updated \"Тест\"")),
      "S1: ✅ per-note Notice for the enriched note must remain");

    // Failed note untouched.
    assert.strictEqual(plugin.__files.get("Films/Сбой.md"), "---\ntype: film\n---\n",
      "S1: failed note must not be modified");
    console.log("S1 OK: internal API error counted as failed; ✅/❌ Notices intact");
  }

  // --- S2: all-fail batch — errors are never counted as enriched ---
  {
    const plugin = makePlugin(
      [
        ["Films/А.md", "---\ntype: film\n---\n"],
        ["Films/Б.md", "---\ntype: film\n---\n"],
      ],
      (name) => ({ films: [{ filmId: 999, nameRu: name, year: 2003, type: "FILM" }] })
    );
    globalThis.__notices = [];
    installDetailsApi([999]);
    await plugin.enrichAllNotes("film");

    const summary = summaryOf();
    assert.ok(/0 enriched, 0 skipped, 2 failed/.test(summary),
      "S2: every internal error must land in the failed counter: " + summary);
    console.log("S2 OK: all internal errors counted as failed (0 enriched)");
  }

  console.log("\nALL TASK #98 CRITERIA MET");
})().catch((e) => {
  console.error("FAIL:", e.message);
  process.exit(1);
});
