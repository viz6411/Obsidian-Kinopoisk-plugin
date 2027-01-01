/**
 * Task #82 (T7) — INDEPENDENT tester verification of the enrichCurrentFile
 * UI flow (built main.js + obsidian stub):
 *   C1: untyped note is NOT rejected; type inferred from [FILM] results.
 *   C2: untyped note + mixed results -> inference modal; pick decides type+film.
 *   C3: explicit type: film = manual override, never re-inferred (no modal).
 *   C4: untyped note + empty results -> current "No entries found" notice.
 *
 * External boundaries (Kinopoisk search, downstream enrichment) are stubbed;
 * the changed business flow itself runs for real.
 * Run: node tests/task82-tester-enrich-flow.cjs
 */
"use strict";
const Module = require("module");
const path = require("path");
const assert = require("assert");

const STUB = path.join(__dirname, "obsidian-stub.cjs");
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  if (request === "obsidian") return STUB;
  return origResolve.call(this, request, ...args);
};
const { TFile } = require(STUB);

const fs = require("fs");
const mainPath = path.join(__dirname, "..", "main.js");
const mainModule = new Module(mainPath, null);
mainModule.filename = mainPath;
mainModule.paths = Module._nodeModulePaths(path.dirname(mainPath));
mainModule._compile(fs.readFileSync(mainPath, "utf8"), mainPath);
const PluginClass = mainModule.exports.default;

const F = (type, id) => ({ filmId: id, nameRu: "Тест", year: 2020, type });

function makePlugin(noteContent, searchFilms) {
  const file = new TFile("Films/Тест.md");
  const plugin = new PluginClass(
    {
      vault: { read: async () => noteContent },
      workspace: { getActiveFile: () => file },
    },
    { version: "0.9.2", dir: "" }
  );
  plugin.settings = {
    apiKeys: ["k"], posterDir: "p", serialPosterDir: "sp", cacheDir: "c",
    autoCache: false, filmMapping: {}, serialMapping: {},
    overwriteExisting: true, missingProperty: "add",
    filmNoteProperty: "type", filmNoteValue: "film",
    serialNoteProperty: "type", serialNoteValue: "serial",
    filmTemplate: "", serialTemplate: "",
  };
  // External boundary 1: Kinopoisk search.
  plugin.searchFilms = async () => ({ films: searchFilms });
  // External boundary 2: downstream enrichment — record (film, noteType).
  plugin.__processed = [];
  plugin.processFilmSelection = async (film, f, name, noteType) => {
    plugin.__processed.push({ film, name, noteType });
  };
  return plugin;
}

function noRejectNotice() {
  assert.ok(
    !globalThis.__notices.some((n) => n.includes("not a film or serial note")),
    "C?: must NOT show the old rejection notice"
  );
}

async function main() {
  // C1: untyped note + [FILM] -> proceeds as film (was: rejected before T7).
  {
    globalThis.__notices = [];
    const p = makePlugin("# Тест\n", [F("FILM", "1")]);
    await p.enrichCurrentFile();
    noRejectNotice();
    assert.strictEqual(p.__processed.length, 1, "C1: enrichment proceeded");
    assert.strictEqual(p.__processed[0].noteType, "film", "C1: inferred film");
    assert.strictEqual(p.__processed[0].film.filmId, "1", "C1: right film");
    console.log("C1 OK: untyped + [FILM] -> proceeds as film, no rejection");
  }

  // C2: untyped + mixed -> inference modal; TV_SERIES pick -> serial + picked film.
  {
    globalThis.__notices = [];
    globalThis.__modals = [];
    const p = makePlugin("# Тест\n", [F("FILM", "1"), F("TV_SERIES", "2")]);
    await p.enrichCurrentFile();
    noRejectNotice();
    assert.strictEqual(p.__processed.length, 0, "C2: waits for modal pick");
    assert.strictEqual(globalThis.__modals.length, 1, "C2: inference modal opened");
    const modal = globalThis.__modals[0];
    assert.strictEqual(modal.__opened, true, "C2: modal is open");
    modal.onSelect(modal.films.find((f) => f.type === "TV_SERIES"));
    assert.strictEqual(p.__processed.length, 1, "C2: processed after pick");
    assert.strictEqual(p.__processed[0].noteType, "serial", "C2: pick decides type");
    assert.strictEqual(p.__processed[0].film.filmId, "2", "C2: pick decides film");
    console.log("C2 OK: untyped + mixed -> modal pick decides type+film");
  }

  // C3: explicit type: film + mixed results -> override, never re-inferred.
  {
    globalThis.__notices = [];
    globalThis.__modals = [];
    const p = makePlugin("---\ntype: film\n---\n\n# Тест\n", [F("FILM", "1"), F("TV_SERIES", "2")]);
    await p.enrichCurrentFile();
    noRejectNotice();
    assert.strictEqual(globalThis.__modals.length, 0, "C3: no inference modal for explicit type");
    assert.strictEqual(p.__processed.length, 1, "C3: proceeded immediately");
    assert.strictEqual(p.__processed[0].noteType, "film", "C3: explicit type kept (prefer FILM)");
    assert.strictEqual(p.__processed[0].film.filmId, "1", "C3: prefer-matching film picked");
    console.log("C3 OK: explicit type = manual override, not re-inferred");
  }

  // C4: untyped + empty results -> current no-entries notice, nothing processed.
  {
    globalThis.__notices = [];
    globalThis.__modals = [];
    const p = makePlugin("# Тест\n", []);
    await p.enrichCurrentFile();
    noRejectNotice();
    assert.strictEqual(p.__processed.length, 0, "C4: nothing processed");
    assert.strictEqual(globalThis.__modals.length, 0, "C4: no modal");
    assert.ok(
      globalThis.__notices.some((n) => n.includes("No entries found")),
      "C4: current notice kept"
    );
    console.log("C4 OK: untyped + empty -> current notice");
  }

  console.log("\nALL INDEPENDENT TASK #82 FLOW CHECKS PASSED");
}

main().catch((e) => {
  console.error("FAIL:", e.message);
  process.exit(1);
});
