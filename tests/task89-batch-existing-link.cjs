/**
 * Task #89 (T10) — batch must NOT skip notes with an existing Kinopoisk link.
 *
 * Business requirement: enrichAllNotes processes EVERY matching film/serial
 * note — the old "already enriched -> skip" gate is removed. A manually
 * inserted link (no enrichment yet) gets enriched too.
 *
 * Scenarios (built main.js + obsidian stub; search/process are the only
 * external boundaries, same pattern as task82):
 *   S1: typed film note WITH filled kinopoisk property -> search +
 *       processFilmSelection called, summary counts it enriched, 0 skipped.
 *   S2: untyped note with manually inserted kinopoisk link, kind "all" ->
 *       inferred headlessly and processed (no modal, no duplicate inference).
 *   S3: counters stay truthful: 1 processed + 1 empty-search note ->
 *       "1 enriched, 0 skipped, 1 failed".
 *
 * Run: node tests/task89-batch-existing-link.cjs   (exit 0 = criteria met)
 */
"use strict";
const Module = require("module");
const path = require("path");
const assert = require("assert");
const fs = require("fs");

// enrichAllNotes ends each note with window.setTimeout (popout-safe timer);
// Node has no `window` — provide a zero-delay stub.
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

function makePlugin(vaultFiles, searchByFile) {
  const files = vaultFiles.map(([p, content]) => [p, new TFile(p), content]);
  const plugin = new PluginClass(
    {
      vault: {
        read: async (f) => {
          const e = files.find(([p]) => p === f.path);
          if (!e) throw new Error("no file " + f.path);
          return e[2];
        },
        getMarkdownFiles: () => files.map(([, f]) => f),
      },
    },
    { version: "0.11.1", dir: "" }
  );
  plugin.settings = {
    apiKeys: ["k"], posterDir: "p", serialPosterDir: "sp", cacheDir: "c",
    autoCache: false, filmMapping: {}, serialMapping: {},
    overwriteExisting: true, missingProperty: "add",
    filmNoteProperty: "type", filmNoteValue: "film",
    serialNoteProperty: "type", serialNoteValue: "serial",
    filmTemplate: "", serialTemplate: "",
  };
  plugin.__searched = [];
  plugin.__processed = [];
  plugin.searchFilms = async (name) => {
    plugin.__searched.push(name);
    return searchByFile(name);
  };
  plugin.processFilmSelection = async (film, f, name, noteType) => {
    plugin.__processed.push({ name, noteType, filmId: film.filmId });
  };
  return plugin;
}

(async () => {
  // --- S1: typed film note with an already-filled kinopoisk link ---
  {
    const plugin = makePlugin(
      [
        [
          "Films/Тест.md",
          "---\ntype: film\nkinopoisk: https://www.kinopoisk.ru/film/423894/\n---\n\nОписание.\n",
        ],
      ],
      () => ({ films: [{ filmId: 423894, nameRu: "Тест", year: 2003, type: "FILM" }] })
    );
    globalThis.__notices = [];
    await plugin.enrichAllNotes("film");

    assert.deepStrictEqual(plugin.__searched, ["Тест"],
      "S1: search must run for a note with an existing link");
    assert.deepStrictEqual(plugin.__processed,
      [{ name: "Тест", noteType: "film", filmId: 423894 }],
      "S1: note with filled kinopoisk property must be processed, not skipped");
    const summary = globalThis.__notices[globalThis.__notices.length - 1];
    assert.ok(/1 enriched, 0 skipped, 0 failed/.test(summary),
      "S1: summary must count the note as enriched: " + summary);
    console.log("S1 OK: typed note with existing link processed (no skip)");
  }

  // --- S2: untyped note with a manually inserted link, kind "all" ---
  {
    const plugin = makePlugin(
      [
        [
          "Films/Ручная.md",
          "---\nkinopoisk: https://www.kinopoisk.ru/film/464412/\n---\n\nВставил ссылку вручную.\n",
        ],
      ],
      () => ({ films: [{ filmId: 464412, nameRu: "Ручная", year: 2006, type: "TV_SERIES" }] })
    );
    globalThis.__modals = [];
    globalThis.__notices = [];
    await plugin.enrichAllNotes("all");

    assert.deepStrictEqual(plugin.__searched, ["Ручная"],
      "S2: untyped note with manual link must be searched");
    assert.strictEqual(plugin.__processed.length, 1,
      "S2: untyped note with manual link must be enriched");
    assert.strictEqual(plugin.__processed[0].name, "Ручная");
    assert.ok(["film", "serial"].includes(plugin.__processed[0].noteType),
      "S2: type inferred headlessly, no modal");
    assert.deepStrictEqual(globalThis.__modals, [],
      "S2: inference must stay headless (no selection modal)");
    const summary = globalThis.__notices[globalThis.__notices.length - 1];
    assert.ok(/1 enriched, 0 skipped, 0 failed/.test(summary),
      "S2: summary must not report a skip: " + summary);
    console.log("S2 OK: untyped note with manual link enriched headlessly");
  }

  // --- S3: counters remain truthful for real failures only ---
  {
    const plugin = makePlugin(
      [
        ["Films/Тест.md", "---\ntype: film\nkinopoisk: https://www.kinopoisk.ru/film/423894/\n---\n"],
        ["Films/Пусто.md", "---\ntype: film\n---\n"],
      ],
      (name) =>
        name === "Тест"
          ? { films: [{ filmId: 423894, nameRu: "Тест", year: 2003, type: "FILM" }] }
          : { films: [] }
    );
    globalThis.__notices = [];
    await plugin.enrichAllNotes("film");

    assert.strictEqual(plugin.__processed.length, 1,
      "S3: only the findable note is processed");
    const summary = globalThis.__notices[globalThis.__notices.length - 1];
    assert.ok(/1 enriched, 0 skipped, 1 failed/.test(summary),
      "S3: summary must count the empty-search note as failed: " + summary);
    console.log("S3 OK: counters truthful (enriched/failed, no phantom skip)");
  }

  console.log("\nALL TASK #89 CRITERIA MET");
})().catch((e) => {
  console.error("FAIL:", e.message);
  process.exit(1);
});
