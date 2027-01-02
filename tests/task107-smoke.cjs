/**
 * Task #107 (T30) — smoke of the built bundle: one shared auto-type hint in
 * the merged "Note detection" group, owner-feedback #282 order, old Film/Serial
 * group headings gone, field keys/defaults untouched.
 * Run: node tests/task107-smoke.cjs (exit 0 = PASS)
 */
"use strict";
const fs = require("fs");
const path = require("path");
const assert = require("assert");

const js = fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8");
const HINT =
  "Notes that don't match the property and value below get their type " +
  "detected automatically from the Kinopoisk search result — a value you " +
  "set here always takes precedence.";

const idx = (k) => js.indexOf(k);
// esbuild may escape non-ASCII inside string literals (em dash -> \u2014).
const HINT_ESCAPED = HINT.replace(/\u2014/g, "\\u2014");
const checks = {
  "hint verbatim in bundle": js.includes(HINT) || js.includes(HINT_ESCAPED),
  "heading Note detection present": js.includes("Note detection"),
  "old Film group heading gone": !js.includes("Film note detection"),
  "old Serial group heading gone": !js.includes("Serial note detection"),
  "subheads Film note / Serial note": js.includes("Film note") && js.includes("Serial note"),
  "order: API Keys < Note detection < Data Mapping":
    idx("Kinopoisk API Keys") < idx("Note detection") && idx("Note detection") < idx("Data Mapping"),
  "film keys before serial keys":
    idx("filmNoteProperty") < idx("filmNoteValue") &&
    idx("filmNoteValue") < idx("serialNoteProperty") &&
    idx("serialNoteProperty") < idx("serialNoteValue"),
};
let fail = 0;
for (const [k, v] of Object.entries(checks)) {
  console.log((v ? "PASS" : "FAIL"), "-", k);
  if (!v) fail++;
}
process.exit(fail ? 1 : 0);
