// Tests the test server summary's counting: serversOf adds up a run's cases per server, and cells
// turns one library's data into the cell of one language. Run with: node --test dashboard/summaries/tests.test.js
const test = require("node:test");
const assert = require("node:assert");
global.Checks = require("../checks.js");
require("./tests.js");
const T = Checks.summaries.tests;

// Two cases on servers java and rust. Each r row is [passed, failed, not supported, skipped by the
// other server, skipped].
const decl = { servers: [{ language: "java", bugs: ["b1", "b2"] }, { language: "rust", bugs: [] }] };
const results = {
  langs: ["java", "rust", "(none)"],
  cases: [
    { r: [[5, 0, 1, 0, 2], [7, 0, 0, 0, 0], [0, 0, 0, 0, 0]], why: { "KNOWN BUG b1": { java: 2 } } },
    { r: [[3, 0, 0, 0, 0], [0, 1, 0, 0, 0], [0, 0, 0, 0, 0]], why: {}, stale: { b3: "java" } },
  ],
};
const done = servers => ({ lib: "ESDK", source: "", state: "done", servers });

test("serversOf adds up each server and counts distinct known bugs, stale ones included", () => {
  const s = T.serversOf(decl, results);
  assert.deepStrictEqual(Object.keys(s), ["java", "rust"]);
  assert.deepStrictEqual(s.java, { t: [8, 0, 1, 0, 2], bugRuns: 2, bugs: ["b1", "b2", "b3"] });
  assert.deepStrictEqual(s.rust, { t: [7, 1, 0, 0, 0], bugRuns: 0, bugs: [] });
});

test("a server with known bugs is amber with the bug count; a failure is red", () => {
  const data = done(T.serversOf(decl, results));
  const java = T.cells(data, "java").tests;
  assert.strictEqual(java.state, "warn");
  assert.strictEqual(java.text, "8 passed");
  assert.strictEqual(java.sub, "3 known bugs");
  const rust = T.cells(data, "rust").tests;
  assert.deepStrictEqual([rust.state, rust.text, rust.sub], ["fail", "1 failed", "0 known bugs"]);
});

test("all passed, and none ran", () => {
  const data = done({ go: { t: [4, 0, 0, 0, 0], bugRuns: 0, bugs: [] }, net: { t: [0, 0, 9, 0, 3], bugRuns: 0, bugs: [] } });
  assert.strictEqual(T.cells(data, "go").tests.state, "pass");
  assert.strictEqual(T.cells(data, "go").tests.sub, "0 known bugs");
  assert.strictEqual(T.cells(data, "go").tests.text, "4 passed");
  assert.deepStrictEqual([T.cells(data, "net").tests.state, T.cells(data, "net").tests.text], ["zero", "none ran"]);
});

test("a language with code but no server in the run is not in this run; one without code is empty", () => {
  const data = done({});
  assert.deepStrictEqual(T.cells(data, "c").tests, { state: "none", text: "", title: "not in this run" });
  assert.deepStrictEqual(T.cells(data, "java-native").tests, { state: "empty" });
});

test("a server in the run that IMPLEMENTATIONS does not list still gets its cell", () => {
  const data = done({ "java-native": { t: [2, 0, 0, 0, 0], bugRuns: 0, bugs: [] } });
  assert.strictEqual(T.cells(data, "java-native").tests.state, "pass");
});

test("loading, failed and missing runs", () => {
  assert.strictEqual(T.cells({ lib: "ESDK", state: "load" }, "c").tests.state, "load");
  assert.deepStrictEqual(T.cells({ lib: "ESDK", state: "err", error: "boom" }, "c").tests, { state: "err", text: "couldn't read", title: "boom" });
  assert.deepStrictEqual(T.cells({ lib: "MPL", state: "none", reason: "no run yet" }, "go").tests, { state: "none", text: "", title: "no run yet" });
  assert.deepStrictEqual(T.cells({ lib: "ESDK", state: "load" }, "java-native").tests, { state: "empty" });
});

test("S3EC has no test server", async () => {
  const data = await T.load("S3EC", "");
  assert.deepStrictEqual(T.cells(data, "go").tests, { state: "none", text: "", title: "no test server" });
});
