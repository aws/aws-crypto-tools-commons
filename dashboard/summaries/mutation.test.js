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

// A run with reasons: two reasons, one mutant of each status, and one stale entry.
const withReasons = () => ({
  mutants: [
    { file: "a.java", line: 1, status: "survived", reason: "Same result either way" },
    { file: "a.java", line: 2, status: "not_covered", reason: "Can't fail" },
    { file: "a.java", line: 3, status: "survived", reason: "Can't fail" },
    { file: "a.java", line: 4, status: "survived" },
    { file: "a.java", line: 5, status: "killed" },
  ],
  reasons: { name: "AWS KMS keyring", list: [{ title: "Same result either way", why: "w1" }, { title: "Can't fail", why: "w2" }, { title: "Unused", why: "w3" }],
    stale: [{ file: "a.java", line: 9, change: "c", now: "gone", reason: "Can't fail" }] },
});

test("a run with no reasons has no reason view", () => {
  assert.strictEqual(M.byReason({ mutants: [{ status: "survived" }] }), null);
});

test("reasons group every not caught mutant, and the ones with no reason stay not caught", () => {
  const v = M.byReason(withReasons());
  assert.strictEqual(v.name, "AWS KMS keyring");
  assert.strictEqual(v.notCaught, 4);
  // The reasons with the most mutants come first, and a reason with none still shows.
  assert.deepStrictEqual(v.groups.map(g => [g.title, g.mutants.map(m => m.line)]),
    [["Can't fail", [2, 3]], ["Same result either way", [1]], ["Unused", []]]);
  assert.deepStrictEqual(v.none.map(m => m.line), [4]);
  assert.deepStrictEqual(v.stale.map(e => e.line), [9]);
});

test("a caught mutant never counts under a reason, even when it has one", () => {
  const r = withReasons();
  r.mutants[0].status = "killed";
  assert.deepStrictEqual(M.byReason(r).groups.find(g => g.title === "Same result either way").mutants, []);
});

test("reasons sort by title on request", () => {
  assert.deepStrictEqual(M.byReason(withReasons(), "reason").groups.map(g => g.title), ["Can't fail", "Same result either way", "Unused"]);
});

// load with GitHub's artifacts replaced: arts maps an artifact name to its results.json.
async function loadWith(arts) {
  const C = require("../checks.js");
  const artifactFor = C.artifactFor;
  C.artifactFor = async (repo, name) => (arts[name] ? { name, results: arts[name] } : null);
  global.cachedArtifact = async (repo, art) => art.results;
  // load keeps each library's data for the page's life, so each test reads a fresh copy of the summary.
  delete require.cache[require.resolve("./mutation.js")];
  try {
    return await require("./mutation.js").load("MPL", "");
  } finally {
    C.artifactFor = artifactFor;
    delete global.cachedArtifact;
  }
}
const results = statuses => ({ summary: { scope: "full" }, mutants: statuses.map(mutant) });

test("the MPL's whole-library run counts alone, without its components' runs", async () => {
  const data = await loadWith({
    "mutation-results-mpl-go-whole-library": results(["killed", "survived"]),
    "mutation-results-mpl-go-aws-kms-keyring": results(["killed"]),
  });
  assert.deepStrictEqual(data.langs.go.counts, { killed: 1, survived: 1 });
});

test("the MPL's components' runs count until there is a whole-library run", async () => {
  const data = await loadWith({
    "mutation-results-mpl-go-aws-kms-keyring": results(["killed"]),
    "mutation-results-mpl-go-raw-aes-keyring": results(["survived"]),
  });
  assert.deepStrictEqual(data.langs.go.counts, { killed: 1, survived: 1 });
});
