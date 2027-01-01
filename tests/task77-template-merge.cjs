/**
 * Task #77 (T3) — business-logic verification of template/frontmatter merge
 * during Kinopoisk enrichment (strategy A).
 *
 * Runs the REAL built code path (main.js -> processFilmSelection) against a
 * stubbed `obsidian` module and a fake vault. No production code is touched.
 *
 * Run: node tests/task77-template-merge.cjs   (exit 0 = all criteria met)
 */
"use strict";
const Module = require("module");
const path = require("path");
const assert = require("assert");
const yaml = require("js-yaml");

// Redirect `require("obsidian")` to the local stub BEFORE loading main.js.
const STUB = path.join(__dirname, "obsidian-stub.cjs");
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  if (request === "obsidian") return STUB;
  return origResolve.call(this, request, ...args);
};

const stub = require(STUB);
const { TFile } = stub;

// Load the built main.js explicitly as CommonJS (repo package.json is ESM,
// but the Obsidian bundle is CJS — same as Obsidian itself loads it).
const fs = require("fs");
const mainPath = path.join(__dirname, "..", "main.js");
const mainModule = new Module(mainPath, null);
mainModule.filename = mainPath;
mainModule.paths = Module._nodeModulePaths(path.dirname(mainPath));
mainModule._compile(fs.readFileSync(mainPath, "utf8"), mainPath);
const PluginClass = mainModule.exports.default;

// --- fake vault --------------------------------------------------------------
globalThis.__notices = [];

function makeVault(files) {
  // files: Map<path, content>
  return {
    adapter: {
      exists: async () => false, // force the real API path (no cache hit)
      write: async () => {},
      mkdir: async () => {},
      read: async () => "",
      readBinary: async () => new ArrayBuffer(0),
      writeBinary: async () => {},
    },
    read: async (f) => {
      if (!files.has(f.path)) throw new Error("no file " + f.path);
      return files.get(f.path);
    },
    getAbstractFileByPath: (p) => (files.has(p) ? new TFile(p) : null),
    process: async (f, cb) => { files.set(f.path, cb()); },
    getMarkdownFiles: () => [],
  };
}

function makePlugin(vault, overrides) {
  const p = new PluginClass({ vault }, { version: "0.9.2", dir: "" });
  p.settings = Object.assign(
    {
      apiKeys: ["test-key"],
      posterDir: "Films_posters",
      serialPosterDir: "TV_series_posters",
      cacheDir: ".kinopoisk-cache",
      autoCache: false,
      filmMapping: {},
      serialMapping: {},
      overwriteExisting: true,
      missingProperty: "add",
      filmNoteProperty: "type",
      filmNoteValue: "film",
      serialNoteProperty: "type",
      serialNoteValue: "serial",
      filmTemplate: "",
      serialTemplate: "",
    },
    overrides || {}
  );
  // T13 fixture: picker enabled-fields mirror the mapping keys, like the
  // onload migration does for upgraded installs.
  if (!p.settings.filmFields) p.settings.filmFields = Object.keys(p.settings.filmMapping);
  if (!p.settings.serialFields) p.settings.serialFields = Object.keys(p.settings.serialMapping);
  return p;
}

const FILM = { filmId: "456", nameRu: "Тест", year: 2020 };

function fm(content) {
  const m = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  assert.ok(m, "note must have frontmatter after enrichment");
  return { fm: yaml.load(m[1]), body: m[2] };
}

// --- scenarios ----------------------------------------------------------------
async function main() {
  // S1: strategy A full merge — template base <- note values <- API data.
  {
    const files = new Map([
      [
        "Templates/film.md",
        "---\ntype: film\nstatus: planned\nrating: 0\ntitle: A film about {{title}}\ngenres: drama\n---\n\n# {{title}}\n",
      ],
      ["Films/Тест.md", "---\ntype: film\nstatus: watching\n---\n\nMy body\n"],
    ]);
    // Detail is the full API payload (superset of the search result): it
    // carries nameRu/year needed by the {{title}}/{{year}} placeholders.
    globalThis.__fakeDetail = {
      nameRu: "Тест",
      year: 2020,
      ratingKinopoisk: "8.1",
      description: "API desc",
    };
    const vault = makeVault(files);
    const plugin = makePlugin(vault, {
      filmTemplate: "Templates/film.md",
      filmMapping: { ratingKinopoisk: "rating", description: "description" },
    });
    await plugin.processFilmSelection(FILM, new TFile("Films/Тест.md"), "Тест", "film");
    const { fm: out, body } = fm(files.get("Films/Тест.md"));
    assert.strictEqual(out.type, "film", "S1: note type preserved");
    assert.strictEqual(out.status, "watching", "S1: note value beats template (priority)");
    assert.strictEqual(String(out.rating), "8.1", "S1: API fills mapped field over template base");
    assert.strictEqual(out.title, "A film about Тест", "S1: {{title}} placeholder expanded (task #91)");
    assert.strictEqual(out.genres, "drama", "S1: template-only property kept");
    assert.strictEqual(out.description, "API desc", "S1: missingProperty=add fills new field");
    assert.strictEqual(body, "\nMy body\n", "S1: body preserved");
    console.log("S1 OK: template base + note priority + API fill, {{title}} expanded");
  }

  // S2: no template -> current behavior unchanged (only mapped updates).
  {
    const files = new Map([["Films/Тест.md", "---\ntype: film\nstatus: watching\n---\n\nMy body\n"]]);
    globalThis.__fakeDetail = { ratingKinopoisk: "8.1", description: "API desc" };
    const vault = makeVault(files);
    const plugin = makePlugin(vault, {
      filmTemplate: "",
      filmMapping: { ratingKinopoisk: "rating", description: "description" },
    });
    await plugin.processFilmSelection(FILM, new TFile("Films/Тест.md"), "Тест", "film");
    const { fm: out, body } = fm(files.get("Films/Тест.md"));
    assert.deepStrictEqual(out, { type: "film", status: "watching", rating: 8.1, description: "API desc" },
      "S2: no template -> legacy merge only");
    assert.strictEqual(body, "\nMy body\n", "S2: body preserved");
    console.log("S2 OK: no template -> behavior unchanged");
  }

  // S3a: overwriteExisting=false -> existing note value kept, API skipped.
  {
    const files = new Map([
      ["Templates/film.md", "---\nstatus: planned\nrating: 0\ngenres: drama\n---\n"],
      ["Films/Тест.md", "---\ntype: film\nrating: 7\n---\n\nBody\n"],
    ]);
    globalThis.__fakeDetail = { ratingKinopoisk: "8.1" };
    const vault = makeVault(files);
    const plugin = makePlugin(vault, {
      filmTemplate: "Templates/film.md",
      filmMapping: { ratingKinopoisk: "rating" },
      overwriteExisting: false,
    });
    await plugin.processFilmSelection(FILM, new TFile("Films/Тест.md"), "Тест", "film");
    const { fm: out } = fm(files.get("Films/Тест.md"));
    assert.strictEqual(String(out.rating), "7", "S3a: existing note value not overwritten");
    assert.strictEqual(out.status, "planned", "S3a: template base applied");
    assert.strictEqual(out.genres, "drama", "S3a: template-only kept");
    console.log("S3a OK: overwriteExisting=false keeps note+template values");
  }

  // S3b: missingProperty=ignore -> property absent from note AND template is skipped.
  {
    const files = new Map([
      ["Templates/film.md", "---\nstatus: planned\n---\n"],
      ["Films/Тест.md", "---\ntype: film\n---\n\nBody\n"],
    ]);
    globalThis.__fakeDetail = { description: "API desc", ratingKinopoisk: "8.1" };
    const vault = makeVault(files);
    const plugin = makePlugin(vault, {
      filmTemplate: "Templates/film.md",
      filmMapping: { description: "description", ratingKinopoisk: "rating" },
      missingProperty: "ignore",
    });
    await plugin.processFilmSelection(FILM, new TFile("Films/Тест.md"), "Тест", "film");
    const { fm: out } = fm(files.get("Films/Тест.md"));
    assert.ok(!("description" in out), "S3b: missing+ignore -> not added");
    assert.ok(!("rating" in out), "S3b: missing+ignore -> not added");
    assert.strictEqual(out.status, "planned", "S3b: template base still applied");
    console.log("S3b OK: missingProperty=ignore respected with template");
  }

  // S3c: template loaded but nothing mapped -> frontmatter still built from template.
  {
    const files = new Map([
      ["Templates/film.md", "---\ngenre: drama\n---\n"],
      ["Films/Тест.md", "---\ntype: film\n---\n\nBody\n"],
    ]);
    globalThis.__fakeDetail = {};
    const vault = makeVault(files);
    const plugin = makePlugin(vault, { filmTemplate: "Templates/film.md", filmMapping: {} });
    await plugin.processFilmSelection(FILM, new TFile("Films/Тест.md"), "Тест", "film");
    const { fm: out, body } = fm(files.get("Films/Тест.md"));
    assert.strictEqual(out.genre, "drama", "S3c: template base applied even with zero updates");
    assert.strictEqual(out.type, "film", "S3c: note values preserved");
    assert.strictEqual(body, "\nBody\n", "S3c: body preserved");
    console.log("S3c OK: template base applied with zero API updates");
  }

  console.log("\nALL TASK #77 CRITERIA VERIFIED");
}

main().catch((e) => {
  console.error("FAILED:", e.message);
  process.exit(1);
});
