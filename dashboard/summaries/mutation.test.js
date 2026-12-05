// Tests for the Mutation testing summary's cells, built from small hand-made results.
// Run with: node --test dashboard/summaries/mutation.test.js
const test = require("node:test");
const assert = require("node:assert");
const M = require("./mutation.js");

const mutant = status => ({ file: "src/a.rs", line: 1, status });
const done = (scope, statuses) => {
  const parts = [{ art: {}, results: { summary: { scope }, mutants: statuses.map(mutant) } }];
  return { status: "done", repo: "aws/aws-crypto-tools-rust", scope, parts, counts: M.tally(parts) };
};
const cell = (lib, lang, r, loading = false) => M.cells({ lib, loading, langs: r ? { [lang]: r } : {} }, lang).mutants;

test("main: the share of caught mutants, leaving out unviable and not sampled", () => {
  const c = cell("ESDK", "rust", done("full", ["killed", "killed", "timed_out", "survived", "not_covered", "unviable", "not_sampled"]));
  assert.deepStrictEqual([c.state, c.text], ["part", "60%"]);
  assert.strictEqual(c.title, "3 caught, 1 survive, 1 not covered");
});

test("main: every mutant caught is solid green", () => {
  assert.deepStrictEqual([cell("MPL", "rust", done("full", ["killed"])).state, cell("MPL", "rust", done("full", ["killed"])).text], ["pass", "100%"]);
});

test("a PR: survived and not covered mutants on changed lines fail", () => {
  const c = cell("ESDK", "rust", done("changed", ["killed", "survived", "not_covered"]));
  assert.deepStrictEqual([c.state, c.text], ["fail", "2 survive"]);
});

test("a PR: all caught passes, and no mutants means no changes", () => {
  const all = cell("ESDK", "rust", done("changed", ["killed", "timed_out", "unviable"]));
  assert.deepStrictEqual([all.state, all.text], ["pass", "all caught"]);
  const none = cell("ESDK", "rust", done("changed", ["unviable"]));
  assert.deepStrictEqual([none.state, none.text], ["zero", "no changes"]);
});

test("an older results.json without scope is changed lines when flags.changed_since is set", () => {
  assert.strictEqual(M.scopeOf({ flags: { changed_since: "main" } }), "changed");
  assert.strictEqual(M.scopeOf({ flags: {} }), "full");
  assert.strictEqual(M.scopeOf({ scope: "changed" }), "changed");
});

test("no results, loading, errors, and code without mutation testing", () => {
  assert.deepStrictEqual(cell("ESDK", "rust", { status: "none", why: "no run yet" }), { state: "none", text: "", title: "no run yet" });
  assert.strictEqual(cell("ESDK", "java", { status: "none", why: "not set up" }).text, "");
  assert.strictEqual(cell("ESDK", "rust", null, true).state, "load");
  assert.strictEqual(cell("ESDK", "rust", null, false).state, "none");
  assert.deepStrictEqual(cell("ESDK", "rust", { status: "err", error: "boom" }), { state: "err", text: "couldn't read", title: "boom" });
  assert.strictEqual(cell("ESDK", "go", null).state, "none");
  assert.strictEqual(cell("ESDK", "java-native", null).state, "empty");
  assert.strictEqual(cell("S3EC", "rust", null).state, "empty");
});

test("missing data gives cells, not an exception", () => {
  assert.strictEqual(M.cells(undefined, "rust").mutants.state, "empty");
  assert.strictEqual(M.cells({ lib: "ESDK" }, "rust").mutants.state, "load");
});

test("each status has the cells' word", () => {
  assert.deepStrictEqual(["killed", "timed_out", "survived", "unviable", "not_covered", "build_failed"].map(M.word),
    ["caught", "caught", "survive", "unviable", "not covered", "build failed"]);
});
