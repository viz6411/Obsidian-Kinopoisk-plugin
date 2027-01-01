/**
 * Task #82 (T7) — unit verification of inferNoteType (note-type inference
 * from Kinopoisk search results, UI path) on fixtures:
 *   [FILM] -> film, [TV_SERIES] -> serial, mixed -> FilmSelectionModal
 *   (the pick decides type + film), empty -> current "no entries" notice.
 *
 * Runs the REAL built code path (main.js) against a stubbed `obsidian`
 * module. No production code is touched.
 *
 * Run: node tests/task82-infer-note-type.cjs   (exit 0 = all criteria met)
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

require(STUB);

// Load the built main.js explicitly as CommonJS (repo package.json is ESM,
// but the Obsidian bundle is CJS — same as Obsidian itself loads it).
const fs = require("fs");
const mainPath = path.join(__dirname, "..", "main.js");
const mainModule = new Module(mainPath, null);
mainModule.filename = mainPath;
mainModule.paths = Module._nodeModulePaths(path.dirname(mainPath));
mainModule._compile(fs.readFileSync(mainPath, "utf8"), mainPath);
const PluginClass = mainModule.exports.default;

function makePlugin() {
  // inferNoteType only needs `app` (for the mixed-case modal).
  return new PluginClass({ vault: {} }, { version: "0.9.2", dir: "" });
}

const F = (type, id) => ({ filmId: id, nameRu: "Тест", year: 2020, type });

function main() {
  const plugin = makePlugin();

  // F1: [FILM] -> "film", no modal, no picked film.
  {
    globalThis.__modals = [];
    const calls = [];
    plugin.inferNoteType([F("FILM", "1")], "Тест", (t, picked) =>
      calls.push([t, picked])
    );
    assert.strictEqual(calls.length, 1, "F1: resolved synchronously");
    assert.strictEqual(calls[0][0], "film", "F1: all FILM -> film");
    assert.strictEqual(calls[0][1], undefined, "F1: no picked film");
    assert.strictEqual(globalThis.__modals.length, 0, "F1: no modal");
    console.log("F1 OK: [FILM] -> film");
  }

  // F2: [TV_SERIES] -> "serial", no modal, no picked film.
  {
    globalThis.__modals = [];
    const calls = [];
    plugin.inferNoteType([F("TV_SERIES", "2")], "Тест", (t, picked) =>
      calls.push([t, picked])
    );
    assert.strictEqual(calls.length, 1, "F2: resolved synchronously");
    assert.strictEqual(calls[0][0], "serial", "F2: all TV_SERIES -> serial");
    assert.strictEqual(calls[0][1], undefined, "F2: no picked film");
    assert.strictEqual(globalThis.__modals.length, 0, "F2: no modal");
    console.log("F2 OK: [TV_SERIES] -> serial");
  }

  // F3: mixed FILM+TV_SERIES -> FilmSelectionModal; the pick decides type+film.
  {
    globalThis.__modals = [];
    const calls = [];
    const films = [F("FILM", "1"), F("TV_SERIES", "2")];
    plugin.inferNoteType(films, "Тест", (t, picked) => calls.push([t, picked]));
    assert.strictEqual(calls.length, 0, "F3: no synchronous resolution");
    assert.strictEqual(globalThis.__modals.length, 1, "F3: modal opened");
    const modal = globalThis.__modals[0];
    assert.strictEqual(modal.__opened, true, "F3: modal is open");
    modal.onSelect(modal.films[1]); // pick the TV_SERIES entry
    assert.strictEqual(calls.length, 1, "F3: resolved on pick");
    assert.strictEqual(calls[0][0], "serial", "F3: picked TV_SERIES -> serial");
    assert.strictEqual(calls[0][1], modal.films[1], "F3: picked film passed through");
    console.log("F3 OK: mixed -> modal, pick decides type+film");
  }

  // F4: empty results -> current "No entries found" notice, no resolution.
  {
    globalThis.__modals = [];
    globalThis.__notices = [];
    let calls = 0;
    plugin.inferNoteType([], "Тест", () => calls++);
    assert.strictEqual(calls, 0, "F4: nothing resolved");
    assert.strictEqual(globalThis.__modals.length, 0, "F4: no modal");
    assert.ok(
      globalThis.__notices.some((n) => n.includes("No entries found")),
      "F4: current no-entries notice shown"
    );
    console.log("F4 OK: empty -> current notice");
  }

  console.log("\nALL TASK #82 CRITERIA VERIFIED");
}

main();
