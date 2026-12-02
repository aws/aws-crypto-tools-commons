// Run with: node --test dashboard/test-servers/fuzz.test.js
// Runs fuzz.html's script with no GitHub token, so it loads nothing, and tests the functions it defines.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const read = f => fs.readFileSync(path.join(__dirname, f), "utf8");
const inline = read("fuzz.html").split("<script>")[1].split("</script>")[0];

function page() {
  const el = () => ({ innerHTML: "", value: "", dataset: {}, style: {}, addEventListener() {} });
  const els = {};
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };
  const win = {};
  const code = read("loader.js") + "\n" + read("../checks.js") + "\nconst Checks = window.Checks;\n" + read("../summaries/fuzz.js")
    + "\n" + inline + "\nreturn { familyShown, foldText };";
  return new Function("window", "document", "location", "localStorage", "sessionStorage", "history", "requestAnimationFrame", code)(
    win, { getElementById: id => els[id] || (els[id] = el()) }, { search: "", origin: "http://x" }, storage, storage, { replaceState() {} }, f => f());
}

// One library's fuzz data: one family F whose cases on rust have the results given.
const ran = (...sts) => {
  const cases = sts.map((st, i) => ({ cls: "T", method: "m" + i, labels: ["rust-v1"], st,
    msg: st === "skip" ? "KNOWN BUG some-bug — declared for rust-v1" : "" }));
  return { lib: "MPL", phase: "done", fuzz: { logged: true, entries: [{ family: "F", cases }], cases, langs: ["rust"] } };
};

test("a PR shows a family whose values didn't all pass, or whose result differs from main's", () => {
  const { familyShown } = page();
  assert.strictEqual(familyShown(ran("pass", "fail"), null, "F", "rust"), true);
  assert.strictEqual(familyShown(ran("pass", "skip"), ran("pass", "skip"), "F", "rust"), true);
  // Main had a known bug that the PR no longer has.
  assert.strictEqual(familyShown(ran("pass", "pass"), ran("pass", "skip"), "F", "rust"), true);
  assert.strictEqual(familyShown(ran("pass", "pass"), ran("pass"), "F", "rust"), false);
  // With no fuzz run on main, a family that passes folds away.
  assert.strictEqual(familyShown(ran("pass"), { lib: "MPL", phase: "none", reason: "no fuzz run yet" }, "F", "rust"), false);
});

test("the fold row says how many families it hides", () => {
  const { foldText } = page();
  assert.strictEqual(foldText(1), "▸ 1 family passes");
  assert.strictEqual(foldText(3), "▸ 3 families all pass");
});
