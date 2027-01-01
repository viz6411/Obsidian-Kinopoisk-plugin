"use strict";
// Minimal `obsidian` API stub for headless verification of the built plugin.
const yaml = require("js-yaml");

class TFile {
  constructor(p) {
    this.path = p;
    this.basename = p.split("/").pop().replace(/\.md$/, "");
    this.extension = "md";
  }
}
class Plugin {
  constructor(app, manifest) {
    this.app = app;
    this.manifest = manifest;
  }
  async loadData() { return null; }
  async saveData() {}
  addCommand() {}
  addSettingTab() {}
}
class Notice {
  constructor(msg) {
    // eslint-disable-next-line no-undef
    globalThis.__notices = globalThis.__notices || [];
    globalThis.__notices.push(String(msg));
  }
}
module.exports = {
  TFile,
  Plugin,
  Notice,
  // Records instances so harnesses can inspect/open selection modals
  // (FilmSelectionModal extends Modal).
  Modal: class {
    constructor(app) {
      this.app = app;
      // eslint-disable-next-line no-undef
      globalThis.__modals = globalThis.__modals || [];
      // eslint-disable-next-line no-undef
      globalThis.__modals.push(this);
    }
    open() {
      this.__opened = true;
    }
    close() {
      this.__closed = true;
    }
  },
  AbstractInputSuggest: class {},
  Setting: class {},
  PluginSettingTab: class {},
  parseYaml: (s) => yaml.load(s),
  requestUrl: async (opts) => {
    // Test hook: scenarios that need to control requestUrl set __fakeRequestUrl.
    if (globalThis.__fakeRequestUrl) return globalThis.__fakeRequestUrl(opts);
    const d = globalThis.__fakeDetail;
    if (!d) throw new Error("requestUrl called without fake detail");
    return { status: 200, json: d };
  },
};
