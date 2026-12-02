// Run with: node --test dashboard/duvet/index.test.js
// Runs the page's "a spec against main" section on its own, with the real checks.js as Checks.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const Checks = require("../checks.js");

const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
const section = html.split("// ---------- a spec against main ----------")[1].split("// ---------- the grid ----------")[0];
const specVersusMain = new Function("Checks", section + "\nreturn specVersusMain;")(Checks);

const cell = { state:"part", f:.8, text:"80%", title:"8 of 10 requirements done" };

test("a spec count equal to main's is faded and says so", () => {
  const got = specVersusMain(cell, { n:10, done:8 }, { n:10, done:8 });
  assert.strictEqual(got.same, true);
  assert.strictEqual(got.sub, "same as main");
});

test("a spec with more or fewer requirements done says by how many", () => {
  assert.strictEqual(specVersusMain(cell, { n:10, done:8 }, { n:10, done:6 }).sub, "+2 done");
  assert.strictEqual(specVersusMain(cell, { n:10, done:8 }, { n:10, done:9 }).sub, "−1 done");
  assert.ok(!specVersusMain(cell, { n:10, done:8 }, { n:10, done:6 }).same);
});

test("a spec with a different number of requirements says what main had", () => {
  const got = specVersusMain(cell, { n:10, done:8 }, { n:12, done:8 });
  assert.strictEqual(got.sub, "main: 8 of 12");
  assert.ok(!got.same);
});

test("a spec with no report on main is not faded", () => {
  const got = specVersusMain(cell, { n:10, done:8 }, null);
  assert.strictEqual(got.sub, "not on main");
  assert.ok(!got.same);
});
