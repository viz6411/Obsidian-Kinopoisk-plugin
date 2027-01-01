/**
 * Task #91 (T14) — template placeholder expansion BEFORE the merge.
 *
 * Runs the REAL built code path (main.js -> processFilmSelection) against a
 * stubbed `obsidian` module and a fake vault. Scenarios per card:
 *   S1 acceptance: template {{title}}/{{year}}/{{rating}} + fixture -> merged
 *      frontmatter with expanded values, strategy A merge preserved;
 *   S2 unknown placeholder / missing data -> empty string;
 *   S3 invariant: placeholders expand ONLY in template values — note and API
 *      data keep {{...}} literal;
 *   S4 T12 fields: {{director}} / {{actors}} (top 5) from the staff fixture;
 *   S5 serial: {{seasons}} / {{releasedSeasons}} from the seasons fixture.
 *
 * Run: node tests/task91-placeholders.cjs   (exit 0 = all criteria met)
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

// --- fixtures -----------------------------------------------------------------
const FILM_ID = "456";
const FILM = { filmId: FILM_ID, nameRu: "Тест", nameEn: "Test", year: 2020 };
const DETAIL = {
  filmId: FILM_ID,
  nameRu: "Тест",
  year: 2020,
  ratingKinopoisk: "8.1",
  description: "about {{title}}", // literal placeholder must survive in API data
};
const DIRECTOR_NAME = "Режиссёр Первый";
const ACTOR_NAMES = ["А1", "А2", "А3", "А4", "А5", "А6"];
const STAFF = [
  { nameRu: DIRECTOR_NAME, nameEn: "Dir One", professionKey: "DIRECTOR" },
  ...ACTOR_NAMES.map((n, i) => ({ nameRu: n, nameEn: `Actor ${i + 1}`, professionKey: "ACTOR" })),
];
const SEASONS = {
  total: 3,
  items: [
    { number: 0, episodes: [{ releaseDate: "2019-01-01" }] }, // pilot -> skipped
    { number: 1, episodes: [{ releaseDate: "2020-01-01" }] }, // released
    { number: 2, episodes: [{ releaseDate: "2030-01-01" }] }, // upcoming
  ],
};

// --- fake vault / request router ----------------------------------------------
function makeVault(files) {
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
  const p = new PluginClass({ vault }, { version: "0.12.0", dir: "" });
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
  // T13 migration default: picker keys fall back to the mapping keys.
  if (!p.settings.filmFields) p.settings.filmFields = Object.keys(p.settings.filmMapping);
  if (!p.settings.serialFields) p.settings.serialFields = Object.keys(p.settings.serialMapping);
  return p;
}

function installRouter() {
  const state = { staffCalls: 0, seasonsCalls: 0 };
  routerState = state;
  globalThis.__fakeRequestUrl = async (opts) => {
    if (opts.url.includes("/api/v1/staff")) {
      state.staffCalls++;
      return { status: 200, json: STAFF };
    }
    if (opts.url.includes(`/api/v2.2/films/${FILM_ID}/seasons`)) {
      state.seasonsCalls++;
      return { status: 200, json: SEASONS };
    }
    if (opts.url.includes(`/api/v2.2/films/${FILM_ID}`)) {
      return { status: 200, json: DETAIL };
    }
    throw new Error(`Unexpected requestUrl: ${opts.url}`);
  };
  return state;
}

function fmOf(content) {
  const m = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  assert.ok(m, "note must have frontmatter after enrichment");
  return { fm: yaml.load(m[1]), body: m[2] };
}

// --- scenarios ----------------------------------------------------------------
let routerState = null;
async function run(files, overrides) {
  installRouter();
  const vault = makeVault(files);
  const plugin = makePlugin(vault, overrides);
  const notePath = [...files.keys()].find((p) => !p.startsWith("Templates/"));
  await plugin.processFilmSelection(
    FILM,
    new TFile(notePath),
    "Тест",
    overrides.noteType || "film"
  );
  return { ...fmOf(files.get(notePath)), router: routerState };
}
async function main() {
  // S1 acceptance: {{title}}/{{year}}/{{rating}} expanded, strategy A kept.
  {
    const { fm, body } = await run(
      new Map([
        [
          "Templates/film.md",
          "---\ntype: film\nstatus: planned\ntitle: Film {{title}}\nyear: \"{{year}}\"\nrating: \"{{rating}}\"\n---\n",
        ],
        ["Films/Тест.md", "---\ntype: film\nstatus: watching\n---\n\nBody\n"],
      ]),
      { filmTemplate: "Templates/film.md", filmMapping: { ratingKinopoisk: "rating" } }
    );
    assert.strictEqual(fm.title, "Film Тест", "S1: {{title}} -> nameRu");
    assert.strictEqual(String(fm.year), "2020", "S1: {{year}} expanded");
    assert.strictEqual(String(fm.rating), "8.1", "S1: {{rating}} -> ratingKinopoisk");
    assert.strictEqual(fm.status, "watching", "S1: merge A — note value beats template");
    assert.strictEqual(fm.type, "film", "S1: note type preserved");
    assert.strictEqual(body, "\nBody\n", "S1: body preserved");
    console.log("S1 OK: placeholders expanded, strategy A merge preserved");
  }

  // S2: unknown placeholder / missing data -> empty string.
  {
    const { fm } = await run(
      new Map([
        ["Templates/film.md", "---\nunknown: \"{{nope}}\"\nimdb: \"{{ratingImdb}}\"\n---\n"],
        ["Films/Тест.md", "---\ntype: film\n---\n\nBody\n"],
      ]),
      { filmTemplate: "Templates/film.md" }
    );
    assert.strictEqual(fm.unknown, "", "S2: unknown placeholder -> empty");
    assert.strictEqual(fm.imdb, "", "S2: missing data -> empty");
    console.log("S2 OK: unknown/missing placeholders expand to empty string");
  }

  // S3 invariant: expansion touches template values ONLY.
  {
    const { fm, body } = await run(
      new Map([
        ["Templates/film.md", "---\ntitle: T {{title}}\n---\n"],
        ["Films/Тест.md", "---\ntype: film\nstatus: \"{{title}}\"\n---\nBody {{year}}\n"],
      ]),
      { filmTemplate: "Templates/film.md", filmMapping: { description: "description" } }
    );
    assert.strictEqual(fm.title, "T Тест", "S3: template expanded");
    assert.strictEqual(fm.status, "{{title}}", "S3: note value stays literal");
    assert.ok(body.includes("{{year}}"), "S3: note body stays literal");
    assert.strictEqual(fm.description, "about {{title}}", "S3: API data stays literal");
    console.log("S3 OK: note/API data untouched by expansion");
  }

  // S4: T12 fields {{director}} / {{actors}} (top 5) from the staff fixture.
  {
    const { fm, router } = await run(
      new Map([
        ["Templates/film.md", "---\ndir: \"{{director}}\"\ncast: \"{{actors}}\"\n---\n"],
        ["Films/Тест.md", "---\ntype: film\n---\n\nBody\n"],
      ]),
      { filmTemplate: "Templates/film.md" }
    );
    assert.strictEqual(fm.dir, DIRECTOR_NAME, "S4: {{director}} expanded");
    assert.strictEqual(fm.cast, ACTOR_NAMES.slice(0, 5).join(","), "S4: {{actors}} top-5 joined");
    assert.ok(router.staffCalls >= 1, "S4: staff fetched for placeholder");
    console.log("S4 OK: {{director}}/{{actors}} (T12 fields) expanded");
  }

  // S5: serial {{seasons}} / {{releasedSeasons}} from the seasons fixture.
  {
    const { fm, router } = await run(
      new Map([
        [
          "Templates/serial.md",
          "---\ntype: serial\nseasons: \"{{seasons}}\"\nreleased: \"{{releasedSeasons}}\"\n---\n",
        ],
        ["Series/Тест.md", "---\ntype: serial\n---\n\nBody\n"],
      ]),
      { serialTemplate: "Templates/serial.md", noteType: "serial" }
    );
    assert.strictEqual(String(fm.seasons), "2", "S5: seasons = total minus pilot");
    assert.strictEqual(String(fm.released), "1", "S5: releasedSeasons = aired only");
    assert.ok(router.seasonsCalls >= 1, "S5: seasons fetched for placeholder");
    console.log("S5 OK: {{seasons}}/{{releasedSeasons}} expanded");
  }

  console.log("\nALL TASK #91 CRITERIA VERIFIED");
}

main().catch((e) => {
  console.error("FAILED:", e.message);
  process.exit(1);
});
