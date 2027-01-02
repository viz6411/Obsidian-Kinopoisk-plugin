/**
 * Task #84 (T12) — extended API fields: director, top-5 actors (YAML list), year.
 *
 * Runs the REAL built code path (main.js -> processFilmSelection) against a
 * stubbed `obsidian` module. Scenarios per card:
 *   S1 acceptance: mapping `actors` on a fixture -> frontmatter contains a
 *      YAML block list of exactly 5 actor names (6 in payload -> top 5);
 *   S2 director maps to a scalar string;
 *   S3 invariant: genres/countries stay comma-joined strings (no list syntax),
 *      description/rating/webUrl scalar serialization untouched;
 *   S4 lazy fetch: staff endpoint is NOT called when director/actors unmapped.
 *
 * Run: node tests/task84-extended-fields.cjs   (exit 0 = all criteria met)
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

// Load the built main.js explicitly as CommonJS (repo package.json is ESM,
// but the Obsidian bundle is CJS — same as Obsidian itself loads it).
const fs = require("fs");
const mainPath = path.join(__dirname, "..", "main.js");
const mainModule = new Module(mainPath, null);
mainModule.filename = mainPath;
mainModule.paths = Module._nodeModulePaths(path.dirname(mainPath));
mainModule._compile(fs.readFileSync(mainPath, "utf8"), mainPath);
const PluginClass = mainModule.exports.default;

// --- fixtures ---------------------------------------------------------------
const FILM_ID = "463193";
const FILM = { filmId: FILM_ID, nameRu: "Матрица", nameEn: "The Matrix", year: 1999, type: "FILM" };
const DETAIL = {
  filmId: FILM_ID,
  nameRu: "Матрица",
  year: 1999,
  description: "Хакер Нео узнаёт, что мир — симуляция.",
  shortDescription: "Классика фантастики.",
  slogan: "Добро пожаловать в реальный мир",
  ratingKinopoisk: "8.9",
  ratingImdb: "8.7",
  genres: [{ genre: "драма" }, { genre: "фантастика" }],
  countries: [{ country: "США" }],
  posterUrl: "https://cdn.example/poster.jpg",
  webUrl: "https://www.kinopoisk.ru/film/463193/",
};
const DIRECTOR_NAME = "Режиссёр Первый";
const ACTOR_NAMES = [
  "Первый Актёр", "Второй Актёр", "Третий Актёр",
  "Четвёртый Актёр", "Пятый Актёр", "Шестой Актёр",
];
const STAFF = [
  { nameRu: DIRECTOR_NAME, nameEn: "Director One", professionKey: "DIRECTOR" },
  ...ACTOR_NAMES.map((n, i) => ({ nameRu: n, nameEn: `Actor ${i + 1}`, professionKey: "ACTOR" })),
];
const NOTE = "---\ntype: film\n---\n# Матрица\n\nТело заметки.\n";

// --- fake vault / request router --------------------------------------------
function makeVault() {
  const vault = {
    written: null,
    read: async () => NOTE,
    process: async (_file, cb) => { vault.written = cb(NOTE); },
    getAbstractFileByPath: () => null,
    adapter: {
      exists: async () => false, // cache miss everywhere -> real fetch path
      read: async () => { throw new Error("cache miss"); },
      mkdir: async () => {},
      write: async () => {},
    },
  };
  return vault;
}

function makePlugin(vault, filmMapping) {
  const plugin = new PluginClass({ vault }, { version: "0.12.0", dir: "" });
  plugin.settings = {
    apiKeys: ["test-key"],
    posterDir: "Films_posters",
    serialPosterDir: "TV_series_posters",
    cacheDir: ".kinopoisk-cache",
    autoCache: false,
    mapping: {},
    filmMapping,
    serialMapping: {},
    overwriteExisting: true,
    missingProperty: "add",
    checkUpdatesOnStartup: false,
    filmNoteProperty: "type",
    filmNoteValue: "film",
    serialNoteProperty: "type",
    serialNoteValue: "serial",
    filmTemplate: "",
    serialTemplate: "",
  };
  // T13 fixture: picker enabled-fields mirror the mapping keys, like the
  // onload migration does for upgraded installs.
  if (!plugin.settings.filmFields) plugin.settings.filmFields = Object.keys(plugin.settings.filmMapping);
  if (!plugin.settings.serialFields) plugin.settings.serialFields = Object.keys(plugin.settings.serialMapping);
  return plugin;
}

function installRouter() {
  const state = { staffCalls: 0, detailCalls: 0 };
  globalThis.__fakeRequestUrl = async (opts) => {
    if (opts.url.includes("/api/v1/staff")) {
      state.staffCalls++;
      return { status: 200, json: STAFF };
    }
    if (opts.url.includes(`/api/v2.2/films/${FILM_ID}`)) {
      state.detailCalls++;
      return { status: 200, json: DETAIL };
    }
    throw new Error(`Unexpected requestUrl: ${opts.url}`);
  };
  return state;
}

function frontmatterOf(content) {
  const m = /^---\n([\s\S]*?)\n---/.exec(content);
  assert.ok(m, "frontmatter block present");
  return yaml.load(m[1]);
}

async function runScenario(filmMapping) {
  const vault = makeVault();
  const router = installRouter();
  const plugin = makePlugin(vault, filmMapping);
  const file = { path: "Матрица.md", basename: "Матрица" };
  await plugin.processFilmSelection(FILM, file, "Матрица", "film");
  assert.ok(vault.written, "note was written");
  return { fm: frontmatterOf(vault.written), raw: vault.written, router };
}

async function main() {
  // S1 — acceptance: actors -> YAML block list of top-5 names.
  {
    const { fm, raw, router } = await runScenario({ actors: "cast" });
    assert.ok(Array.isArray(fm.cast), `S1: cast must be a YAML list, got ${JSON.stringify(fm.cast)}`);
    assert.strictEqual(fm.cast.length, 5, "S1: exactly 5 actors (top-5 cap)");
    assert.deepStrictEqual(fm.cast, ACTOR_NAMES.slice(0, 5), "S1: first 5 actor names");
    assert.ok(!fm.cast.includes("Шестой Актёр"), "S1: 6th actor excluded");
    assert.ok(raw.includes("cast:\n  - Первый Актёр"), "S1: block-list syntax in raw frontmatter");
    assert.ok(raw.includes("Тело заметки."), "S1: note body preserved");
    assert.ok(router.staffCalls >= 1, "S1: staff endpoint fetched");
    console.log("S1 OK: actors -> YAML list of 5 names (top-5 cap), body preserved");
  }

  // S2 — director -> scalar string.
  {
    const { fm } = await runScenario({ director: "dir" });
    assert.strictEqual(typeof fm.dir, "string", "S2: director is scalar");
    assert.strictEqual(fm.dir, DIRECTOR_NAME, "S2: director name");
    console.log("S2 OK: director -> scalar string");
  }

  // S3 — invariant: genres/countries stay strings; existing fields untouched.
  {
    const { fm, raw } = await runScenario({
      genres: "genre", countries: "country", description: "desc",
      ratingKinopoisk: "rating", webUrl: "link", year: "year",
    });
    assert.strictEqual(fm.genre, "драма,фантастика", "S3: genres comma-joined string");
    assert.strictEqual(fm.country, "США", "S3: country string");
    assert.ok(!Array.isArray(fm.genre) && !Array.isArray(fm.country), "S3: genres/countries NOT lists");
    assert.strictEqual(fm.desc, DETAIL.description, "S3: description scalar");
    assert.strictEqual(String(fm.rating), "8.9", "S3: rating scalar");
    assert.strictEqual(fm.link, DETAIL.webUrl, "S3: webUrl scalar");
    assert.strictEqual(String(fm.year), "1999", "S3: year covered by existing field");
    assert.ok(!/^genre:\n/m.test(raw) && !/^country:\n/m.test(raw), "S3: no list syntax for genres/countries");
    console.log("S3 OK: genres/countries strings, description/rating/link/year untouched");
  }

  // S4 — lazy fetch: no staff call when director/actors unmapped.
  {
    const { fm, router } = await runScenario({ year: "year", description: "desc" });
    assert.strictEqual(router.staffCalls, 0, "S4: staff endpoint not called when unmapped");
    assert.strictEqual(String(fm.year), "1999", "S4: existing mapping still works");
    console.log("S4 OK: staff fetched lazily only; existing form intact");
  }

  console.log("ALL SCENARIOS PASSED");
}

main().catch((e) => { console.error(e); process.exit(1); });
