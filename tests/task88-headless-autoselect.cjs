/**
 * Task #88 (T8, harness restored by T26) — headless auto-selection:
 *   H1: enrichFileByPath enriches the note via vault path WITHOUT opening
 *       the file (zero workspace interaction, search + enrichment run).
 *   H2: ambiguous (mixed FILM+TV_SERIES) search -> headless default FILM;
 *       best-film chain prefers the FILM entry; no modal.
 *   H3: batch enrichAllNotes("all") on an untyped note never creates a
 *       modal; type inferred headlessly (default FILM), summary truthful.
 *   H4: contrast — the modal exists ONLY in the UI path (enrichCurrentFile)
 *       for mixed results; the pick decides type + film.
 *
 * Pattern: stub `obsidian` via Module._resolveFilename -> obsidian-stub.cjs,
 * instance registry (plugin constructor / addSettingTab / addText hooks;
 * modal instances are recorded by the stub's Modal constructor), built
 * main.js loaded as CJS. Precondition: `npm run build`.
 * Search and downstream enrichment are the stubbed external boundaries;
 * the headless inference flow itself runs for real.
 *
 * Run: node tests/task88-headless-autoselect.cjs   (exit 0 = criteria met)
 */
"use strict";
const Module = require("module");
const path = require("path");
const assert = require("assert");
const fs = require("fs");

// enrichAllNotes ends each note with a window.setTimeout (popout-safe timer);
// Node has no `window` — provide a zero-delay stub.
globalThis.window = { setTimeout: (fn) => setTimeout(fn, 0) };

// Redirect `require("obsidian")` to the local stub BEFORE loading main.js.
const STUB = path.join(__dirname, "obsidian-stub.cjs");
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  if (request === "obsidian") return STUB;
  return origResolve.call(this, request, ...args);
};
const stub = require(STUB);
const { TFile } = stub;

// Instance registry: every instance the flows under test construct. The
// headless paths must build NO settings UI (tabs/texts stay empty) and no
// modals (recorded by the stub's Modal constructor into __modals).
const registry = { plugins: [], tabs: [], texts: [], workspaceOpens: [] };
stub.Plugin.prototype.addSettingTab = function (tab) {
  registry.tabs.push(tab);
};
stub.Setting.prototype.addText = function (cb) {
  registry.texts.push(this);
  return cb ? cb({}) : this;
};

// Load the built main.js explicitly as CommonJS (repo package.json is ESM,
// but the Obsidian bundle is CJS — same as Obsidian itself loads it).
const mainPath = path.join(__dirname, "..", "main.js");
const mainModule = new Module(mainPath, null);
mainModule.filename = mainPath;
mainModule.paths = Module._nodeModulePaths(path.dirname(mainPath));
mainModule._compile(fs.readFileSync(mainPath, "utf8"), mainPath);
const PluginClass = mainModule.exports.default;

const F = (type, id) => ({ filmId: id, nameRu: "Тест", year: 2020, type });

function makePlugin(entries, searchFilms, activeFile) {
  const files = entries.map(([p, c]) => [p, new TFile(p), c]);
  const plugin = new PluginClass(
    {
      vault: {
        read: async (f) => {
          const e = files.find(([p]) => p === f.path);
          if (!e) throw new Error("no file " + f.path);
          return e[2];
        },
        getAbstractFileByPath: (p) => {
          const e = files.find(([fp]) => fp === p);
          return e ? e[1] : null;
        },
        getMarkdownFiles: () => files.map(([, f]) => f),
      },
      workspace: {
        getActiveFile: () => {
          registry.workspaceOpens.push("getActiveFile");
          return activeFile || null;
        },
      },
    },
    { version: "0.12.0", dir: "" }
  );
  registry.plugins.push(plugin);
  plugin.settings = {
    apiKeys: ["k"], posterDir: "p", serialPosterDir: "sp", cacheDir: "c",
    autoCache: false, filmMapping: {}, serialMapping: {},
    overwriteExisting: true, missingProperty: "add",
    filmNoteProperty: "type", filmNoteValue: "film",
    serialNoteProperty: "type", serialNoteValue: "serial",
    filmTemplate: "", serialTemplate: "",
  };
  // External boundary 1: Kinopoisk search.
  plugin.__searched = [];
  plugin.searchFilms = async (name) => {
    plugin.__searched.push(name);
    return { films: searchFilms };
  };
  // External boundary 2: downstream enrichment — record (name, noteType, filmId).
  plugin.__processed = [];
  plugin.processFilmSelection = async (film, f, name, noteType) => {
    plugin.__processed.push({ name, noteType, filmId: film.filmId });
  };
  return plugin;
}

(async () => {
  // --- H1: enrichFileByPath enriches without opening the file ---
  {
    registry.workspaceOpens.length = 0;
    globalThis.__modals = [];
    const plugin = makePlugin(
      [["Films/Тест.md", "Просто текст без типов.\n"]],
      [F("FILM", "1")]
    );
    await plugin.enrichFileByPath("Films/Тест.md");

    assert.deepStrictEqual(plugin.__searched, ["Тест"],
      "H1: search must run by basename");
    assert.deepStrictEqual(plugin.__processed,
      [{ name: "Тест", noteType: "film", filmId: "1" }],
      "H1: untyped note must be enriched headlessly as film");
    assert.strictEqual(registry.workspaceOpens.length, 0,
      "H1: file must NOT be opened (zero workspace interaction)");
    assert.strictEqual(globalThis.__modals.length, 0,
      "H1: no modal in the headless path");
    console.log("H1 OK: enrichFileByPath enriches without opening the file");
  }

  // --- H2: ambiguous search -> headless default FILM ---
  {
    globalThis.__modals = [];
    const plugin = makePlugin(
      [["Films/Тест.md", "Текст.\n"]],
      [F("FILM", "1"), F("TV_SERIES", "2")] // mixed, both name-matching
    );
    await plugin.enrichFileByPath("Films/Тест.md");

    assert.strictEqual(plugin.__processed.length, 1,
      "H2: ambiguous note must still be enriched");
    assert.strictEqual(plugin.__processed[0].noteType, "film",
      "H2: ambiguous results default to FILM headlessly");
    assert.strictEqual(plugin.__processed[0].filmId, "1",
      "H2: best-film chain prefers the FILM entry");
    assert.strictEqual(globalThis.__modals.length, 0,
      "H2: no modal for ambiguous headless results");
    console.log("H2 OK: ambiguous search -> default FILM (no modal)");
  }

  // --- H3: batch path creates no modal (untyped note, kind "all") ---
  {
    globalThis.__modals = [];
    globalThis.__notices = [];
    const plugin = makePlugin(
      [["Films/Тест.md", "Текст.\n"]],
      [F("FILM", "1"), F("TV_SERIES", "2")]
    );
    await plugin.enrichAllNotes("all");

    assert.strictEqual(plugin.__processed.length, 1,
      "H3: untyped note must be processed by the batch");
    assert.strictEqual(plugin.__processed[0].noteType, "film",
      "H3: batch infers headlessly (default FILM)");
    assert.strictEqual(globalThis.__modals.length, 0,
      "H3: batch must NEVER open a selection modal");
    const summary = globalThis.__notices[globalThis.__notices.length - 1];
    assert.ok(/1 enriched, 0 skipped, 0 failed/.test(summary),
      "H3: summary must be truthful: " + summary);
    console.log("H3 OK: batch stays modal-free, summary truthful");
  }

  // --- H4: contrast — modal ONLY in the UI path for mixed results ---
  {
    globalThis.__modals = [];
    const file = new TFile("Films/Тест.md");
    const plugin = makePlugin(
      [["Films/Тест.md", "Текст.\n"]],
      [F("FILM", "1"), F("TV_SERIES", "2")],
      file
    );
    await plugin.enrichCurrentFile();

    assert.strictEqual(globalThis.__modals.length, 1,
      "H4: UI path opens the modal for mixed results");
    const modal = globalThis.__modals[0];
    assert.strictEqual(modal.__opened, true, "H4: modal is open");
    modal.onSelect(modal.films[1]); // pick the TV_SERIES entry
    assert.strictEqual(plugin.__processed.length, 1,
      "H4: resolution happens on pick");
    assert.strictEqual(plugin.__processed[0].noteType, "serial",
      "H4: pick decides the type");
    assert.strictEqual(plugin.__processed[0].filmId, "2",
      "H4: pick decides the film");
    console.log("H4 OK: modal only in the UI path (mixed results)");
  }

  // Registry invariant: the headless flows built no settings UI at all.
  assert.strictEqual(registry.tabs.length, 0, "no settings tab built");
  assert.strictEqual(registry.texts.length, 0, "no text component built");
  assert.strictEqual(registry.plugins.length, 4, "all plugin instances recorded");

  console.log("\nALL TASK #88 CRITERIA MET");
})().catch((e) => {
  console.error("FAIL:", e.message);
  process.exit(1);
});
