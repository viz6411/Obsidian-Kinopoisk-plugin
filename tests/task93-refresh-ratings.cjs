/**
 * Task #93 (T18) — Rating refresh settings section: button + age selector.
 *
 * Renders the REAL built settings definitions (main.js -> KinopoiskSettingsTab
 * -> getSettingDefinitions) through a minimal DOM shim, per the card:
 *   - section renders: 3 number inputs (days/months/years) + the action button;
 *   - empty combination (all 0) -> validation Notice, refreshRatings NOT called;
 *   - button calls plugin.refreshRatings with days + months*30 + years*365;
 *   - any single-component combination works (months only, days only, ...);
 *   - values persist into plugin.settings (storage contract for T19 migration).
 *
 * Run: node tests/task93-refresh-ratings.cjs   (exit 0 = all criteria met)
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
    this.classes = new Set();
    this.style = {};
    this.textContent = "";
    this.value = "";
    this.onclick = null;
    this.listeners = Object.create(null);
    this.parent = null;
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
  setCssStyles(s) { Object.assign(this.style, s); }
  addEventListener(type, fn) {
    (this.listeners[type] || (this.listeners[type] = [])).push(fn);
  }
  dispatch(type) {
    for (const fn of (this.listeners[type] || []).slice()) fn({ target: this });
  }
  click() {
    if (typeof this.onclick === "function") this.onclick({ type: "click", target: this });
    this.dispatch("click");
  }
  empty() { this.children = []; }
}

// Render declarative setting definitions into the shim (the part Obsidian
// does natively): number controls bind to get/setControlValue, actions get a
// clickable button, render rows are built through their render callback
// (T32 addendum: «Refresh ratings» is a render row with a visible button).
function renderItems(root, items, tab) {
  const inputs = Object.create(null);
  let actionBtn = null;
  for (const item of items) {
    const row = root.createEl("div", { cls: "setting-item" });
    row.createEl("div", { cls: "setting-item-name", text: item.name });
    if (item.control) {
      const input = row.createEl("input");
      input.setAttr("type", item.control.type);
      const stored = tab.getControlValue(item.control.key);
      input.value = String(stored ?? item.control.defaultValue ?? "");
      input.addEventListener("change", () => {
        tab.setControlValue(item.control.key, Number(input.value));
      });
      inputs[item.control.key] = input;
    } else if (item.action) {
      actionBtn = row.createEl("button", { text: "Run" });
      actionBtn.addEventListener("click", () => item.action(actionBtn, 0));
    } else if (item.render) {
      // Minimal Setting shim: the real renderer calls setName/setDesc before
      // render, so the callback only needs the control area to build into.
      const ctl = row.createEl("div", { cls: "setting-item-control" });
      item.render({ settingEl: row, controlEl: ctl }, { settings: [] });
      const findButton = (el) => {
        for (const c of el.children) {
          if (c.tagName === "button") return c;
          const deep = findButton(c);
          if (deep) return deep;
        }
        return null;
      };
      actionBtn = findButton(row);
    }
  }
  return { inputs, actionBtn };
}

function findGroup(tab, heading) {
  return tab.getSettingDefinitions().find(
    (d) => d.type === "group" && d.heading === heading
  );
}

async function main() {
  // Capture the settings tab the plugin registers during onload.
  const capturedTabs = [];
  stub.Plugin.prototype.addSettingTab = function (tab) {
    capturedTabs.push(tab);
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
  assert.strictEqual(capturedTabs.length, 1, "settings tab registered once");
  const tab = capturedTabs[0];

  // Spy on the T17 entry point (its logic is T17's own harness territory).
  const refreshCalls = [];
  plugin.refreshRatings = async (ageDays) => { refreshCalls.push(ageDays); };

  const group = findGroup(tab, "Rating refresh");
  assert.ok(group, "S0: 'Rating refresh' group exists in setting definitions");

  // S1 — section renders: 3 number inputs + action button, defaults 0.
  {
    const root = new El("div");
    const { inputs, actionBtn } = renderItems(root, group.items, tab);
    const keys = ["ratingRefreshDays", "ratingRefreshMonths", "ratingRefreshYears"];
    for (const k of keys) {
      assert.ok(inputs[k], `S1: number control for ${k} rendered`);
      assert.strictEqual(inputs[k].attrs.type, "number", `S1: ${k} is a number input`);
      assert.strictEqual(inputs[k].value, "0", `S1: ${k} defaults to 0`);
    }
    assert.ok(actionBtn, "S1: refresh button rendered");
    console.log("S1 OK: section renders 3 number inputs + button, defaults 0");
  }

  // S2 — empty combination (0/0/0): validation Notice, no refresh launch.
  {
    globalThis.__notices = [];
    refreshCalls.length = 0;
    const root = new El("div");
    const { actionBtn } = renderItems(root, group.items, tab);
    actionBtn.click();
    assert.strictEqual(refreshCalls.length, 0, "S2: refreshRatings NOT called");
    const msg = (globalThis.__notices || []).join("\n");
    assert.ok(/greater than 0/.test(msg), `S2: validation Notice shown, got: ${msg}`);
    console.log("S2 OK: empty combination -> validation, no launch");
  }

  // S3 — full combination 7d + 2mo + 1y -> 7 + 60 + 365 = 432 days.
  {
    globalThis.__notices = [];
    refreshCalls.length = 0;
    const root = new El("div");
    const { inputs, actionBtn } = renderItems(root, group.items, tab);
    inputs.ratingRefreshDays.value = "7";
    inputs.ratingRefreshDays.dispatch("change");
    inputs.ratingRefreshMonths.value = "2";
    inputs.ratingRefreshMonths.dispatch("change");
    inputs.ratingRefreshYears.value = "1";
    inputs.ratingRefreshYears.dispatch("change");
    assert.strictEqual(plugin.settings.ratingRefreshDays, 7, "S3: days persisted");
    assert.strictEqual(plugin.settings.ratingRefreshMonths, 2, "S3: months persisted");
    assert.strictEqual(plugin.settings.ratingRefreshYears, 1, "S3: years persisted");
    actionBtn.click();
    assert.deepStrictEqual(refreshCalls, [432], "S3: refreshRatings(7 + 2*30 + 365 = 432)");
    console.log("S3 OK: 7d+2mo+1y -> refreshRatings(432), values persisted");
  }

  // S4 — any single component works: 1mo -> 30, 15d -> 15, 2y -> 730.
  {
    const cases = [
      ["ratingRefreshMonths", "1", 30],
      ["ratingRefreshDays", "15", 15],
      ["ratingRefreshYears", "2", 730],
    ];
    for (const [key, val, expected] of cases) {
      globalThis.__notices = [];
      refreshCalls.length = 0;
      const root = new El("div");
      const { inputs, actionBtn } = renderItems(root, group.items, tab);
      for (const k of ["ratingRefreshDays", "ratingRefreshMonths", "ratingRefreshYears"]) {
        inputs[k].value = k === key ? val : "0";
        inputs[k].dispatch("change");
      }
      actionBtn.click();
      assert.deepStrictEqual(refreshCalls, [expected], `S4: ${key}=${val} -> ${expected}`);
    }
    console.log("S4 OK: single-component combinations (months/days/years) all launch");
  }

  // S5 — back to empty combination after a successful run: still guarded.
  {
    globalThis.__notices = [];
    refreshCalls.length = 0;
    const root = new El("div");
    const { inputs, actionBtn } = renderItems(root, group.items, tab);
    for (const k of ["ratingRefreshDays", "ratingRefreshMonths", "ratingRefreshYears"]) {
      inputs[k].value = "0";
      inputs[k].dispatch("change");
    }
    actionBtn.click();
    assert.strictEqual(refreshCalls.length, 0, "S5: no launch on empty combination");
    assert.ok(/greater than 0/.test((globalThis.__notices || []).join("\n")), "S5: Notice shown");
    console.log("S5 OK: empty combination guarded after a successful run");
  }

  console.log("ALL SCENARIOS PASSED");
}

main().catch((e) => { console.error(e); process.exit(1); });
