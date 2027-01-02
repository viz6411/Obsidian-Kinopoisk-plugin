/**
 * Task #101 (Harnest #85, T13) — settings field picker (filmFields/serialFields).
 *
 * Renders the REAL built mapping section (main.js -> KinopoiskSettingsTab ->
 * "Data Mapping" render -> renderMappingTabs -> renderMappingContent) through
 * a minimal DOM shim. Scenarios per card:
 *   S1 defaults: fixture filmFields/serialFields render checked, summary
 *      "4 of 4" / "6 of 6", seasons group only on the Serials tab;
 *   S2 add/remove: unchecking a checkbox drops the field from filmFields and
 *      its mapping row; checking adds it back (m grows, k unchanged if unmapped);
 *   S3 summary k/m: mapping-input edits change the mapped count (k) after
 *      re-render; empty input deletes the mapping ("off" hint);
 *   S4 isolation: Serials-tab edits touch serialFields only; activeMappingType
 *      switches content; filmFields untouched across tab switches;
 *   S5 enrichment gate: processFilmSelection writes ONLY fields enabled in
 *      filmFields — a mapped-but-unchecked field stays out of the note.
 *
 * T13 fixture lesson (task #94 merge): the settings fixture MUST provide
 * filmFields/serialFields — renderMappingContent reads them unguarded
 * (fields.filter/fields.includes), a fixture without the keys throws TypeError.
 *
 * Run: node tests/task85-settings-picker.cjs   (exit 0 = all criteria met)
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

// Load the built main.js explicitly as CommonJS (repo package.json is ESM,
// but the Obsidian bundle is CJS — same as Obsidian itself loads it).
const fs = require("fs");
const mainPath = path.join(__dirname, "..", "main.js");
const mainModule = new Module(mainPath, null);
mainModule.filename = mainPath;
mainModule.paths = Module._nodeModulePaths(path.dirname(mainPath));
mainModule._compile(fs.readFileSync(mainPath, "utf8"), mainPath);
const PluginClass = mainModule.exports.default;

// --- minimal DOM shim -------------------------------------------------------
class El {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.attrs = {};
    this.style = {};
    this.classes = new Set();
    this.classList = {
      add: (c) => this.classes.add(c),
      contains: (c) => this.classes.has(c),
    };
    this.textContent = "";
    this.value = "";
    this.checked = false;
    this.id = "";
    this.clientWidth = 0;
    this.listeners = Object.create(null);
    this.parent = null;
    this.onclick = null;
  }
  createDiv(opts) {
    return this.createEl("div", opts);
  }
  createEl(tag, opts = {}) {
    const el = new El(tag);
    el.parent = this;
    if (opts.cls) for (const c of String(opts.cls).split(/\s+/)) if (c) el.classes.add(c);
    if (opts.text !== undefined) el.textContent = String(opts.text);
    if (opts.attr) for (const k of Object.keys(opts.attr)) el.attrs[k] = opts.attr[k];
    this.children.push(el);
    return el;
  }
  setAttr(k, v) { this.attrs[k] = v; }
  setAttribute(k, v) { this.attrs[k] = v; }
  setCssStyles(s) { Object.assign(this.style, s); }
  setText(t) { this.textContent = String(t); }
  addEventListener(type, fn) {
    (this.listeners[type] || (this.listeners[type] = [])).push(fn);
  }
  dispatchEvent(ev) {
    for (const fn of (this.listeners[ev.type] || []).slice()) fn(ev);
    if (ev.type === "click" && typeof this.onclick === "function") this.onclick(ev);
    return true;
  }
  dispatch(type) { return this.dispatchEvent({ type, target: this }); }
  click() { return this.dispatch("click"); }
  empty() { this.children = []; }
}

// --- Setting shim (the stub's Setting is an empty class; the picker uses the
// imperative API: setName/addText/addButton chains). Records text inputs with
// their setting name so scenarios can address a mapping row by field label.
const createdInputs = [];
stub.Setting = class {
  constructor(containerEl) {
    this.settingEl = containerEl;
    this.name = "";
  }
  setName(t) { this.name = t; return this; }
  setDesc() { return this; }
  setHeading() { return this; }
  addText(cb) {
    const el = this.settingEl.createEl("input");
    const comp = {
      inputEl: el,
      setPlaceholder: () => comp,
      setValue: (v) => { el.value = String(v); return comp; },
      onChange: (fn) => {
        el.addEventListener("input", () => fn(el.value));
        return comp;
      },
    };
    cb(comp);
    createdInputs.push({ name: this.name, input: el });
    return this;
  }
  addButton(cb) {
    const btn = this.settingEl.createEl("button");
    const api = {
      setButtonText: () => api,
      setCta: () => api,
      onClick: (fn) => { btn.addEventListener("click", fn); return api; },
    };
    cb(api);
    return this;
  }
};
// PropertySuggest (mapping rows) extends the stub's AbstractInputSuggest at
// bundle-load time and touches this.scope in its constructor — patch the
// prototype (a class swap would not affect the already-extended chain).
stub.AbstractInputSuggest.prototype.scope = { register: () => {} };

// --- fixture -----------------------------------------------------------------
// Mirrors DEFAULT_SETTINGS (T13 picker defaults) — includes the new picker keys.
function fixtureSettings() {
  return {
    apiKeys: ["test-key"],
    posterDir: "Films_posters",
    serialPosterDir: "TV_series_posters",
    cacheDir: ".kinopoisk-cache",
    autoCache: false,
    mapping: {},
    filmMapping: {
      webUrl: "kinopoisk", ratingKinopoisk: "kp_rating",
      description: "description", posterUrl: "poster",
    },
    serialMapping: {
      webUrl: "kinopoisk", ratingKinopoisk: "kp_rating",
      description: "description", posterUrl: "poster",
      seasons: "seasons", releasedSeasons: "released_seasons",
    },
    filmFields: ["webUrl", "ratingKinopoisk", "description", "posterUrl"],
    serialFields: [
      "webUrl", "ratingKinopoisk", "description", "posterUrl",
      "seasons", "releasedSeasons",
    ],
    overwriteExisting: true,
    missingProperty: "add",
    checkUpdatesOnStartup: false,
    filmNoteProperty: "type",
    filmNoteValue: "film",
    serialNoteProperty: "type",
    serialNoteValue: "serial",
    filmTemplate: "",
    serialTemplate: "",
    seasonsFieldsMigrated: true,
    ratingRefreshDays: 0,
    ratingRefreshMonths: 0,
    ratingRefreshYears: 0,
  };
}

const FILM_DEFAULT_FIELDS = ["webUrl", "ratingKinopoisk", "description", "posterUrl"];
const SERIAL_DEFAULT_FIELDS = [...FILM_DEFAULT_FIELDS, "seasons", "releasedSeasons"];

async function setup() {
  const capturedTabs = [];
  stub.Plugin.prototype.addSettingTab = function (tab) { capturedTabs.push(tab); };
  const plugin = new PluginClass(
    {
      vault: {
        getMarkdownFiles: () => [],
        read: async () => "",
        process: async () => {},
        getAbstractFileByPath: () => null,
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
  plugin.loadData = async () => fixtureSettings();
  await plugin.onload();
  assert.strictEqual(capturedTabs.length, 1, "settings tab registered once");
  return { plugin, tab: capturedTabs[0] };
}

const tick = () => new Promise((r) => setImmediate(r));

// Render the Data Mapping section through its real definition entry point.
async function renderMapping(tab) {
  createdInputs.length = 0;
  const def = tab.getSettingDefinitions().find((d) => d.name === "Data Mapping");
  assert.ok(def, "Data Mapping definition exists");
  const container = new El("div");
  def.render({ settingEl: container });
  await tick(); // collectPropertyNames -> renderMappingContent
  return container;
}

function tabButton(container, label) {
  const row = container.children[0];
  const btn = row.children.find((c) => c.tagName === "button" && c.textContent === label);
  assert.ok(btn, `tab button "${label}" rendered`);
  return btn;
}

function walk(root, fn) {
  fn(root);
  for (const c of root.children) walk(c, fn);
}

function findCheckbox(root, labelText) {
  let found = null;
  walk(root, (el) => {
    if (found || el.tagName !== "label") return;
    const span = el.children.find((c) => c.tagName === "span" && c.textContent === labelText);
    const input = el.children.find((c) => c.tagName === "input" && c.attrs.type === "checkbox");
    if (span && input) found = input;
  });
  return found;
}

function summary(root) {
  let found = null;
  walk(root, (el) => {
    if (found) return;
    const m = /^(\d+) of (\d+) fields mapped/.exec(el.textContent || "");
    if (m) found = { k: Number(m[1]), m: Number(m[2]) };
  });
  return found;
}

function mappingInput(label) {
  return createdInputs.find((i) => i.name === label)?.input ?? null;
}

function frontmatterOf(content) {
  const m = /^---\n([\s\S]*?)\n---/.exec(content);
  assert.ok(m, "frontmatter block present");
  return yaml.load(m[1]);
}

// --- scenarios ----------------------------------------------------------------
async function main() {
  // S1 — defaults: filmFields/serialFields render checked, per-tab summary.
  {
    const { plugin, tab } = await setup();
    const container = await renderMapping(tab);
    assert.deepStrictEqual(plugin.settings.filmFields, FILM_DEFAULT_FIELDS, "S1: default filmFields");
    assert.deepStrictEqual(plugin.settings.serialFields, SERIAL_DEFAULT_FIELDS, "S1: default serialFields");

    let s = summary(container);
    assert.ok(s && s.k === 4 && s.m === 4, `S1: film summary "4 of 4", got ${JSON.stringify(s)}`);
    for (const label of ["Kinopoisk URL", "Name (RU)", "Rating (Kinopoisk)", "Description", "Poster", "Genres", "Director"]) {
      assert.ok(findCheckbox(container, label), `S1: picker checkbox "${label}" rendered (API_FIELDS id)`);
    }
    assert.ok(!findCheckbox(container, "Seasons (total, no pilot)"), "S1: seasons group absent on Films tab");
    assert.strictEqual(findCheckbox(container, "Rating (Kinopoisk)").checked, true, "S1: mapped field checked");
    assert.strictEqual(findCheckbox(container, "Year").checked, false, "S1: unselected field unchecked");

    tabButton(container, "Serials").click();
    await tick();
    s = summary(container);
    assert.ok(s && s.k === 6 && s.m === 6, `S1: serial summary "6 of 6", got ${JSON.stringify(s)}`);
    assert.ok(findCheckbox(container, "Seasons (total, no pilot)").checked, "S1: seasons checked on Serials");
    assert.deepStrictEqual(plugin.settings.filmFields, FILM_DEFAULT_FIELDS, "S1: filmFields untouched by tab switch");
    console.log("S1 OK: default filmFields/serialFields checked, summaries 4/4 and 6/6, seasons only on Serials");
  }

  // S2 — add/remove fields through the picker checkboxes.
  {
    const { plugin, tab } = await setup();
    const container = await renderMapping(tab);

    // Remove a mapped field: checkbox off -> gone from filmFields + mapping row.
    const ratingCb = findCheckbox(container, "Rating (Kinopoisk)");
    ratingCb.checked = false;
    createdInputs.length = 0;
    ratingCb.dispatch("change");
    await tick();
    assert.ok(!plugin.settings.filmFields.includes("ratingKinopoisk"), "S2: field removed from filmFields");
    assert.strictEqual(createdInputs.length, 3, "S2: mapping row for removed field gone");
    let s = summary(container);
    assert.ok(s && s.k === 3 && s.m === 3, `S2: summary "3 of 3" after remove, got ${JSON.stringify(s)}`);

    // Add an unmapped field: checkbox on -> row appears, m grows, k unchanged.
    const yearCb = findCheckbox(container, "Year");
    yearCb.checked = true;
    createdInputs.length = 0;
    yearCb.dispatch("change");
    await tick();
    assert.ok(plugin.settings.filmFields.includes("year"), "S2: field added to filmFields");
    assert.strictEqual(createdInputs.length, 4, "S2: mapping row for added field");
    s = summary(container);
    assert.ok(s && s.k === 3 && s.m === 4, `S2: summary "3 of 4" after adding unmapped field, got ${JSON.stringify(s)}`);

    // Remove it again, then restore the mapped field.
    yearCb.checked = false;
    createdInputs.length = 0;
    yearCb.dispatch("change");
    await tick();
    assert.ok(!plugin.settings.filmFields.includes("year"), "S2: year removed again");
    const ratingCb2 = findCheckbox(container, "Rating (Kinopoisk)");
    ratingCb2.checked = true;
    createdInputs.length = 0;
    ratingCb2.dispatch("change");
    await tick();
    // Re-added fields are appended (picker pushes), so compare as a set.
    assert.deepStrictEqual([...plugin.settings.filmFields].sort(), [...FILM_DEFAULT_FIELDS].sort(), "S2: filmFields restored");
    s = summary(container);
    assert.ok(s && s.k === 4 && s.m === 4, `S2: summary "4 of 4" after restore, got ${JSON.stringify(s)}`);
    assert.strictEqual(mappingInput("Rating (Kinopoisk)").value, "kp_rating", "S2: mapping row value intact");
    console.log("S2 OK: add/remove via checkboxes updates filmFields, mapping rows and summary");
  }

  // S3 — summary k/m reacts to mapping-input edits (after re-render).
  {
    const { plugin, tab } = await setup();
    const container = await renderMapping(tab);
    const desc = mappingInput("Description");
    assert.ok(desc, "S3: description mapping row rendered");
    assert.strictEqual(desc.value, "description", "S3: input shows current mapping");

    // Empty the input -> mapping entry deleted (hint "off" on next render).
    desc.value = "";
    createdInputs.length = 0;
    desc.dispatch("input");
    await tick();
    assert.ok(!("description" in plugin.settings.filmMapping), "S3: empty input deletes mapping");

    // Summary refreshes on re-render: re-click the active Films tab.
    tabButton(container, "Films").click();
    await tick();
    let s = summary(container);
    assert.ok(s && s.k === 3 && s.m === 4, `S3: summary "3 of 4" with one unmapped selected field, got ${JSON.stringify(s)}`);

    // Fill it back -> k returns to 4.
    const desc2 = mappingInput("Description");
    desc2.value = "desc";
    desc2.dispatch("input");
    await tick();
    assert.strictEqual(plugin.settings.filmMapping.description, "desc", "S3: new mapping value saved");
    tabButton(container, "Films").click();
    await tick();
    s = summary(container);
    assert.ok(s && s.k === 4 && s.m === 4, `S3: summary "4 of 4" after refill, got ${JSON.stringify(s)}`);
    console.log("S3 OK: summary k/m follows mapping edits (empty -> delete, refill -> count up)");
  }

  // S4 — film vs serial isolation via activeMappingType.
  {
    const { plugin, tab } = await setup();
    const container = await renderMapping(tab);
    tabButton(container, "Serials").click();
    await tick();

    const seasonsCb = findCheckbox(container, "Seasons (total, no pilot)");
    seasonsCb.checked = false;
    createdInputs.length = 0;
    seasonsCb.dispatch("change");
    await tick();
    assert.ok(!plugin.settings.serialFields.includes("seasons"), "S4: serialFields updated on Serials tab");
    assert.deepStrictEqual(plugin.settings.filmFields, FILM_DEFAULT_FIELDS, "S4: filmFields untouched");
    let s = summary(container);
    assert.ok(s && s.k === 5 && s.m === 5, `S4: serial summary "5 of 5" after remove, got ${JSON.stringify(s)}`);

    tabButton(container, "Films").click();
    await tick();
    s = summary(container);
    assert.ok(s && s.k === 4 && s.m === 4, `S4: film summary unaffected, got ${JSON.stringify(s)}`);
    assert.ok(!findCheckbox(container, "Seasons (total, no pilot)"), "S4: seasons group only on Serials tab");
    assert.deepStrictEqual(plugin.settings.serialFields,
      ["webUrl", "ratingKinopoisk", "description", "posterUrl", "releasedSeasons"],
      "S4: serial change persisted independently");
    console.log("S4 OK: activeMappingType isolates film/serial fields, summaries and picker content");
  }

  // S5 — enrichment writes only enabled fields (picker gates the mapping).
  {
    const { plugin } = await setup();
    const s = plugin.settings;
    s.filmMapping = { ratingKinopoisk: "kp_rating", description: "description" };
    s.filmFields = ["description"]; // rating mapped but unchecked
    const NOTE = "---\ntype: film\n---\n# Матрица\n";
    const vault = {
      written: null,
      read: async () => NOTE,
      process: async (_file, cb) => { vault.written = cb(); },
      getAbstractFileByPath: () => null,
      adapter: {
        exists: async () => false, // cache miss -> real detail fetch
        read: async () => "",
        write: async () => {},
        mkdir: async () => {},
      },
    };
    plugin.app.vault = vault;
    globalThis.__notices = [];
    globalThis.__fakeRequestUrl = undefined; // stub falls back to __fakeDetail
    globalThis.__fakeDetail = {
      filmId: "463193", nameRu: "Матрица", year: 1999,
      ratingKinopoisk: "8.9", description: "Хакер Нео узнаёт, что мир — симуляция.",
    };
    const file = { path: "Матрица.md", basename: "Матрица" };
    const film = { filmId: "463193", nameRu: "Матрица", year: 1999, type: "FILM" };
    await plugin.processFilmSelection(film, file, "Матрица", "film");
    assert.ok(vault.written, `S5: note written (notices: ${(globalThis.__notices || []).join("; ")})`);
    let fm = frontmatterOf(vault.written);
    assert.strictEqual(fm.description, "Хакер Нео узнаёт, что мир — симуляция.", "S5: enabled field written");
    assert.ok(!("kp_rating" in fm), "S5: mapped-but-unchecked field NOT written");

    // Enable the rating field -> it appears on the next enrichment.
    s.filmFields = ["description", "ratingKinopoisk"];
    vault.written = null;
    await plugin.processFilmSelection(film, file, "Матрица", "film");
    assert.ok(vault.written, "S5: note written on second pass");
    fm = frontmatterOf(vault.written);
    assert.strictEqual(String(fm.kp_rating), "8.9", "S5: newly enabled field written");
    console.log("S5 OK: enrichment writes only fields enabled in filmFields");
  }

  console.log("ALL SCENARIOS PASSED");
}

main().catch((e) => { console.error(e); process.exit(1); });
