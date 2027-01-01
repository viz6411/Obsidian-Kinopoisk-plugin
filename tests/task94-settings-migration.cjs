/**
 * Task #94 (T19) — data.json v0.12.0 migration: defaults for new settings +
 * backward compatibility.
 *
 * Loads the REAL built main.js (same pattern as task84/task93 harnesses) with
 * stubbed obsidian storage, per the card:
 *   S1 legacy-data.json (0.11.x, no v0.12.0 fields) -> picker defaults derived
 *      from the existing filmMapping/serialMapping keys (per type),
 *      ratingRefresh* default 0; existing mappings/catalogs/user values kept;
 *   S2 reloading the saved settings is idempotent (byte-identical save);
 *   S3 an explicit user picker choice (custom / emptied) is NOT re-derived;
 *   S4 ancient format (apiKey/apiKey2/apiKey3 + shared mapping) still parses,
 *      per-type mappings + pickers migrate, idempotent;
 *   S5 legacy without apiKeys: default is a private copy — mutating it
 *      (settings tab pushes in place) does not pollute later loads.
 *
 * Run: node tests/task94-settings-migration.cjs   (exit 0 = all criteria met)
 */
"use strict";
const Module = require("module");
const path = require("path");
const fs = require("fs");
const assert = require("assert");

// Redirect `require("obsidian")` to the local stub BEFORE loading main.js.
const STUB = path.join(__dirname, "obsidian-stub.cjs");
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  if (request === "obsidian") return STUB;
  return origResolve.call(this, request, ...args);
};
const stub = require(STUB);

// Load the built main.js explicitly as CommonJS (repo package.json is ESM,
// but the Obsidian bundle is CJS — same as Obsidian itself loads it).
const mainPath = path.join(__dirname, "..", "main.js");
const mainModule = new Module(mainPath, null);
mainModule.filename = mainPath;
mainModule.paths = Module._nodeModulePaths(path.dirname(mainPath));
mainModule._compile(fs.readFileSync(mainPath, "utf8"), mainPath);
const PluginClass = mainModule.exports.default;

const legacy = JSON.parse(
  fs.readFileSync(path.join(__dirname, "legacy-data.json"), "utf8")
);

/** Run one full onload cycle against `data`; returns settings + what was saved. */
async function loadOnce(data) {
  let saved = null;
  stub.Plugin.prototype.loadData = async function () {
    return JSON.parse(JSON.stringify(data));
  };
  stub.Plugin.prototype.saveData = async function (s) {
    saved = JSON.parse(JSON.stringify(s));
  };
  const plugin = new PluginClass(
    {
      vault: {
        getMarkdownFiles: () => [],
        read: async () => "",
        adapter: {
          exists: async () => false,
          read: async () => "",
          write: async () => {},
          mkdir: async () => {},
        },
      },
      workspace: { onLayoutReady: () => {} },
    },
    { version: "0.12.0", dir: "" }
  );
  await plugin.onload();
  return { settings: plugin.settings, saved };
}

async function main() {
  // S1 — legacy file without v0.12.0 fields: defaults applied, nothing lost.
  {
    const { settings } = await loadOnce(legacy);
    assert.deepStrictEqual(
      settings.filmFields,
      Object.keys(legacy.filmMapping),
      "S1: film picker defaults to existing filmMapping keys"
    );
    assert.deepStrictEqual(
      settings.serialFields,
      Object.keys(legacy.serialMapping),
      "S1: serial picker defaults to existing serialMapping keys"
    );
    assert.strictEqual(settings.ratingRefreshDays, 0, "S1: ratingRefreshDays default 0");
    assert.strictEqual(settings.ratingRefreshMonths, 0, "S1: ratingRefreshMonths default 0");
    assert.strictEqual(settings.ratingRefreshYears, 0, "S1: ratingRefreshYears default 0");
    // Invariant: existing mappings and catalogs untouched.
    assert.deepStrictEqual(settings.filmMapping, legacy.filmMapping, "S1: filmMapping preserved");
    assert.deepStrictEqual(settings.serialMapping, legacy.serialMapping, "S1: serialMapping preserved");
    assert.strictEqual(settings.posterDir, legacy.posterDir, "S1: posterDir preserved");
    assert.strictEqual(settings.serialPosterDir, legacy.serialPosterDir, "S1: serialPosterDir preserved");
    assert.strictEqual(settings.cacheDir, legacy.cacheDir, "S1: cacheDir preserved");
    assert.strictEqual(settings.filmNoteValue, legacy.filmNoteValue, "S1: user note value preserved");
    assert.strictEqual(settings.filmTemplate, legacy.filmTemplate, "S1: user template preserved");
    console.log("S1 OK: legacy loads, pickers/refresh defaults applied, mappings & catalogs preserved");
  }

  // S2 — reload of the saved settings is idempotent.
  {
    const first = await loadOnce(legacy);
    const second = await loadOnce(first.saved);
    assert.deepStrictEqual(second.saved, first.saved, "S2: second load saves identical settings");
    console.log("S2 OK: repeated load is idempotent");
  }

  // S3 — explicit user picker choices survive the migration (not re-derived).
  {
    const custom = { ...legacy, filmFields: ["webUrl"], serialFields: [] };
    const { settings } = await loadOnce(custom);
    assert.deepStrictEqual(settings.filmFields, ["webUrl"], "S3: custom picker kept");
    assert.deepStrictEqual(settings.serialFields, [], "S3: emptied picker kept (not re-derived)");
    console.log("S3 OK: user picker choices (custom/empty) preserved");
  }

  // S4 — ancient format (apiKey/apiKey2/apiKey3 + shared mapping) still parses.
  {
    const ancient = {
      apiKey: "OLD-1", apiKey2: "OLD-2", apiKey3: "  ",
      posterDir: "P", cacheDir: "C",
      mapping: { webUrl: "kinopoisk", ratingKinopoisk: "kp_rating" },
      filmNoteProperty: "type", filmNoteValue: "film",
    };
    const first = await loadOnce(ancient);
    const s = first.settings;
    assert.deepStrictEqual(s.apiKeys, ["OLD-1", "OLD-2"], "S4: legacy keys migrated, blanks dropped");
    assert.deepStrictEqual(s.filmMapping, ancient.mapping, "S4: films keep the old mapping");
    assert.deepStrictEqual(
      s.serialFields,
      ["webUrl", "ratingKinopoisk", "description", "posterUrl", "seasons", "releasedSeasons"],
      "S4: serial picker from migrated defaults + seasons"
    );
    assert.deepStrictEqual(s.filmFields, ["webUrl", "ratingKinopoisk"], "S4: film picker from migrated mapping");
    assert.strictEqual(s.seasonsFieldsMigrated, true, "S4: seasons flag set");
    const second = await loadOnce(first.saved);
    assert.deepStrictEqual(second.saved, first.saved, "S4: ancient-format reload idempotent");
    console.log("S4 OK: ancient format parses, migrates, idempotent");
  }

  // S5 — default apiKeys is a private copy: in-place mutation never leaks.
  {
    const noKeys = { ...legacy };
    delete noKeys.apiKeys;
    const first = await loadOnce(noKeys);
    assert.deepStrictEqual(first.settings.apiKeys, [], "S5: apiKeys defaults to []");
    first.settings.apiKeys.push("USER-NEW-KEY"); // settings tab mutates in place
    const second = await loadOnce(noKeys);
    assert.deepStrictEqual(second.settings.apiKeys, [], "S5: defaults not polluted by earlier mutation");
    console.log("S5 OK: apiKeys default isolated from in-place mutation");
  }

  console.log("ALL SCENARIOS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
