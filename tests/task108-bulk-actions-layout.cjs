/**
 * Task #108 (T31) — Bulk actions: readable block layout.
 *
 * Business requirement: the three "Enrich all" actions (film / serial / both)
 * must no longer be squeezed into a narrow Setting column — each action is a
 * card with a header row (bold label + button) and a full-width description
 * below. Invariants that must NOT regress:
 *   - visibility gated by filmOk/serialOk; both props empty -> muted message;
 *   - click -> plugin.enrichAllNotes(kind); button disabled + "Enriching…"
 *     during execution, restored afterwards;
 *   - description copy reflects the configured detection props/values (T21/#97).
 *
 * Renders the REAL built settings tab (main.js -> "Bulk actions" def ->
 * renderActions) through the same minimal DOM shim as task85.
 *
 * Run: node tests/task108-bulk-actions-layout.cjs   (exit 0 = criteria met)
 */
"use strict";
const Module = require("module");
const path = require("path");
const assert = require("assert");
const fs = require("fs");

globalThis.window = { setTimeout: (fn) => setTimeout(fn, 0) };

const STUB = path.join(__dirname, "obsidian-stub.cjs");
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  if (request === "obsidian") return STUB;
  return origResolve.call(this, request, ...args);
};
const stub = require(STUB);

const mainPath = path.join(__dirname, "..", "main.js");
const mainModule = new Module(mainPath, null);
mainModule.filename = mainPath;
mainModule.paths = Module._nodeModulePaths(path.dirname(mainPath));
mainModule._compile(fs.readFileSync(mainPath, "utf8"), mainPath);
const PluginClass = mainModule.exports.default;

// --- minimal DOM shim (same contract as task85) ---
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
    this.disabled = false;
    this.onclick = null;
    this.parent = null;
  }
  createDiv(opts) { return this.createEl("div", opts); }
  createEl(tag, opts = {}) {
    const el = new El(tag);
    el.parent = this;
    if (opts.cls) for (const c of String(opts.cls).split(/\s+/)) if (c) el.classes.add(c);
    if (opts.text !== undefined) el.textContent = String(opts.text);
    this.children.push(el);
    return el;
  }
  setAttr(k, v) { this.attrs[k] = v; }
  setCssStyles(s) { Object.assign(this.style, s); }
  setText(t) { this.textContent = String(t); }
  click() { if (typeof this.onclick === "function") this.onclick({ type: "click", target: this }); }
  empty() { this.children = []; }
}

function fixtureSettings() {
  return {
    apiKeys: ["test-key"], posterDir: "Films_posters", serialPosterDir: "TV_series_posters",
    cacheDir: ".kinopoisk-cache", autoCache: false, mapping: {},
    filmMapping: { webUrl: "kinopoisk", ratingKinopoisk: "kp_rating", description: "description", posterUrl: "poster" },
    serialMapping: { webUrl: "kinopoisk", ratingKinopoisk: "kp_rating", description: "description", posterUrl: "poster", seasons: "seasons", releasedSeasons: "released_seasons" },
    filmFields: ["webUrl", "ratingKinopoisk", "description", "posterUrl"],
    serialFields: ["webUrl", "ratingKinopoisk", "description", "posterUrl", "seasons", "releasedSeasons"],
    overwriteExisting: true, missingProperty: "add", checkUpdatesOnStartup: false,
    filmNoteProperty: "type", filmNoteValue: "film",
    serialNoteProperty: "type", serialNoteValue: "serial",
    filmTemplate: "", serialTemplate: "", seasonsFieldsMigrated: true,
    ratingRefreshDays: 0, ratingRefreshMonths: 0, ratingRefreshYears: 0,
  };
}

async function setup() {
  const capturedTabs = [];
  stub.Plugin.prototype.addSettingTab = function (tab) { capturedTabs.push(tab); };
  const plugin = new PluginClass(
    {
      vault: {
        getMarkdownFiles: () => [], read: async () => "", process: async () => {},
        getAbstractFileByPath: () => null,
        adapter: { exists: async () => false, read: async () => "", write: async () => {}, mkdir: async () => {} },
      },
      workspace: { onLayoutReady: () => {} },
    },
    { version: "0.12.1", dir: "" }
  );
  plugin.loadData = async () => fixtureSettings();
  await plugin.onload();
  assert.strictEqual(capturedTabs.length, 1);
  return { plugin, tab: capturedTabs[0] };
}

const tick = () => new Promise((r) => setImmediate(r));

// Render the Bulk actions section through its real definition entry point.
function renderBulk(tab) {
  const def = tab.getSettingDefinitions().find((d) => d.name === "Bulk actions");
  assert.ok(def, "Bulk actions definition exists");
  const container = new El("div");
  def.render({ settingEl: container });
  return container;
}

// Collect action cards: [ {head, label, button, desc} ]
function cards(container) {
  return container.children
    .filter((c) => c.classList.contains("kinopoisk-bulk-action"))
    .map((card) => {
      const head = card.children.find((c) => c.classList.contains("kinopoisk-bulk-action-head"));
      const desc = card.children.find((c) => c.classList.contains("kinopoisk-bulk-action-desc"));
      assert.ok(head && desc, "card has head row and description block");
      assert.notStrictEqual(desc.parent, head, "description is NOT nested in the head column");
      const label = head.children.find((c) => c.classList.contains("kinopoisk-bulk-action-label"));
      const button = head.children.find((c) => c.tagName === "button");
      assert.ok(label && button, "head row has label + button");
      return { card, head, label, button, desc };
    });
}

async function main() {
  const { plugin, tab } = await setup();

  // --- S1: both detection props empty -> muted message, no buttons ---
  plugin.settings.filmNoteProperty = "";
  plugin.settings.serialNoteProperty = "  ";
  let container = renderBulk(tab);
  assert.strictEqual(cards(container).length, 0, "no action cards when detection unconfigured");
  const muted = container.children.find((c) => c.classList.contains("text-muted"));
  assert.ok(muted, "muted fallback rendered");
  assert.strictEqual(
    muted.textContent,
    "Actions are disabled until note detection is configured (property names must not be empty)."
  );

  // --- S2: film-only -> 2 cards (film + all); click film -> enrichAllNotes("film")
  //     with disabled + "Enriching…" during execution, restored after.
  plugin.settings.filmNoteProperty = "type";
  plugin.settings.serialNoteProperty = "";
  container = renderBulk(tab);
  let list = cards(container);
  assert.strictEqual(list.length, 2, "film-only renders film + all cards");
  assert.ok(list[0].label.textContent.includes("film"), "first card is the film action");
  assert.ok(list[0].desc.textContent.includes('"type"') && list[0].desc.textContent.includes('"film"'),
    "film desc reflects configured prop/value (T21/#97 copy)");
  assert.ok(list[1].desc.textContent.includes("film and serial"), "second card is the combined action");

  const calls = [];
  let release;
  plugin.enrichAllNotes = (kind) => {
    calls.push(kind);
    return new Promise((r) => { release = r; });
  };
  const filmBtn = list[0].button;
  assert.strictEqual(filmBtn.textContent, "Enrich all");
  filmBtn.click();
  await tick();
  assert.deepStrictEqual(calls, ["film"], "click -> enrichAllNotes('film')");
  assert.strictEqual(filmBtn.disabled, true, "button disabled during execution");
  assert.strictEqual(filmBtn.textContent, "Enriching…", "button shows Enriching… during execution");
  release();
  await tick();
  assert.strictEqual(filmBtn.disabled, false, "button re-enabled after completion");
  assert.strictEqual(filmBtn.textContent, "Enrich all", "button text restored after completion");

  // --- S3: both configured -> 3 cards in order film / serial / all; "all" click ---
  plugin.settings.serialNoteProperty = "type";
  container = renderBulk(tab);
  list = cards(container);
  assert.strictEqual(list.length, 3, "both configured renders 3 cards");
  assert.ok(list[2].label.textContent.includes("film and serial"), "third card is the combined action");
  assert.ok(list[1].desc.textContent.includes('"serial"'), "serial desc reflects configured value");
  const allBtn = list[2].button;
  allBtn.click();
  await tick();
  assert.deepStrictEqual(calls, ["film", "all"], "third click -> enrichAllNotes('all')");
  release();
  await tick();

  console.log("task108: all criteria met (muted gate, readable card layout, click/disabled invariants, T21 copy intact)");
}

main().catch((e) => { console.error("task108 FAIL:", e.message); process.exit(1); });
