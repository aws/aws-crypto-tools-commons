// Run with: node --test dashboard/components/compare.test.js
// Checks that the Components page counts only a component's own code: the mutated functions' lines when
// the mutation results name them, else the files components.json lists.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const Checks = require("../checks.js");
Checks.summaries.mutation = require("../summaries/mutation.js");
const Compare = require("./compare.js");
const config = require("./components.json");

const lines = entries => new Map(entries.map(([n, h]) => [n, h]));
const cov = {
  server: new Map([["lib/keyring.go", lines([[1, 1], [2, 0], [3, 1]])], ["lib/other.go", lines([[1, 1]])]]),
  local: { files: new Map([["lib/keyring.go", lines([[2, 1], [4, 0]])]]), branches: new Map() },
  serverBranches: new Map([["lib/keyring.go", new Map([[3, new Map([["0", 1], ["1", 0]])]])]]),
};

test("a line counts when either the test server or the local tests ran it, inside the scope only", () => {
  assert.deepStrictEqual(Compare.scopeStats(cov, { files: ["lib/keyring.go"] }),
    { files: 1, lines: 4, hit: 3, branches: 2, taken: 1 });
  assert.deepStrictEqual(Compare.scopeStats(cov, { lines: { "lib/keyring.go": [2, 3] } }),
    { files: 1, lines: 2, hit: 2, branches: 2, taken: 1 });
  assert.deepStrictEqual(Compare.scopeStats(cov, { files: ["lib/"] }).lines, 5);
});

test("the mutated functions' lines win over the listed files", () => {
  const impl = { files: ["lib/"] };
  const mutation = { parts: [{ results: { summary: { scope_lines: { "lib/keyring.go": [1, 2] } } } }] };
  assert.deepStrictEqual(Compare.scopeOf(impl, mutation).lines, { "lib/keyring.go": [1, 2] });
  assert.deepStrictEqual(Compare.scopeOf(impl, null).files, ["lib/"]);
  assert.match(Compare.scopeOf({ unscoped: "one big file" }, null).none, /one big file/);
});

test("whole-library mutation results keep only the component's files", () => {
  const results = { summary: {}, mutants: [{ file: "mpl/src/aws_kms/aws_kms_keyring.rs" }, { file: "mpl/src/other.rs" }] };
  assert.strictEqual(Compare.forComponent({ files: ["mpl/src/aws_kms/aws_kms_keyring.rs"] }, results).mutants.length, 1);
  const scoped = { summary: { scope_lines: {} }, mutants: results.mutants };
  assert.strictEqual(Compare.forComponent({ files: ["x"] }, scoped).mutants.length, 2);
});

test("a mutation cell says how many are caught and lists the rest by reason", () => {
  const mutants = [{ status: "killed" }, { status: "killed" }, { status: "survived", reason: "Same result either way" },
    { status: "not_covered" }];
  const parts = [{ results: { summary: { scope: "full" }, mutants } }];
  const cell = Compare.mutationCell({ mutation: ["x"] }, { status: "done", parts, counts: Checks.summaries.mutation.tally(parts) });
  assert.strictEqual(cell.text, "50%");
  assert.strictEqual(cell.sub, "2 not caught");
  assert.match(cell.title, /1 Same result either way\n1 No reason yet/);
  assert.strictEqual(Compare.mutationCell({ mutation: [] }, null).state, "none");
});

test("Go's branch cell is a check that can't exist, \"–\", since its coverage counts no branches", () => {
  const go = { server: new Map([["a.go", lines([[1, 1]])]]), local: null, serverBranches: new Map() };
  const cells = Compare.coverageCells({ lang: "go" }, go, { files: ["a.go"], what: "a.go" }, { phase: "done" });
  assert.strictEqual(cells.lines.text, "100%");
  assert.deepStrictEqual([cells.branches.state, cells.branches.text], ["cant", "–"]);
});

test("an implementation without the component has no cells, and code with no scope says why", () => {
  const comp = config.components[0];
  const missing = comp.implementations.find(i => i.missing);
  for (const cell of Object.values(Compare.rowCells(comp, missing, { tests: {}, coverage: {}, mutation: {} }))) {
    assert.strictEqual(cell.state, "empty");
  }
  const net = comp.implementations.find(i => i.lang === "net");
  const cells = Compare.rowCells(comp, net, { tests: {}, coverage: { MPL: { phase: "done", covs: [] } }, mutation: {} });
  assert.strictEqual(cells.lines.state, "unread");
  assert.match(cells.lines.title, /ImplementationFromDafny\.cs/);
});

test("every implementation in components.json is one the dashboard knows", () => {
  for (const comp of config.components) {
    for (const impl of comp.implementations) {
      assert.ok(Checks.implementationOf(impl.lib, impl.lang), `${comp.id}: ${impl.lib} ${impl.lang}`);
    }
  }
});

test("not caught mutants by reason: one row per title in every implementation, No reason yet first", () => {
  const comp = { implementations: [{ lib: "MPL", lang: "go" }, { lib: "MPL", lang: "java" }, { lib: "MPL", lang: "rust" },
    { lib: "ESDK", lang: "javascript" }] };
  const part = (list, mutants) => ({ results: { reasons: { list }, mutants } });
  const list = [{ title: "Same result either way", why: "w1" }, { title: "Can't fail", why: "w2" }];
  const data = { mutation: {
    "MPL|go": { status: "done", parts: [part(list, [
      { status: "survived", reason: "Can't fail" }, { status: "not_covered", reason: "Same result either way" }, { status: "killed", reason: "Can't fail" }])] },
    // A reason that the run's list doesn't have counts as no reason yet.
    "MPL|java": { status: "done", parts: [part(list, [{ status: "survived", reason: "Can't fail" }, { status: "survived", reason: "Not listed" }])] },
    // Every mutant caught: no column.
    "MPL|rust": { status: "done", parts: [part([], [{ status: "killed" }, { status: "unviable" }])] },
    "ESDK|javascript": { status: "load" },
  } };
  const { impls, rows } = Compare.reasonRows(comp, data);
  assert.deepStrictEqual(impls.map(i => i.lang), ["go", "java"]);
  assert.deepStrictEqual(rows.map(r => [r.title, r.n]), [
    ["No reason yet", { "MPL|java": 1 }],
    ["Can't fail", { "MPL|go": 1, "MPL|java": 1 }],
    ["Same result either way", { "MPL|go": 1 }],
  ]);
  assert.strictEqual(rows[1].why, "w2");
});

// The Mutation testing page's table of every language: go and net have the same counts, java differs,
// rust catches every mutant, javascript is still read, and python couldn't be read.
const tableComp = { implementations: [
  { lib: "MPL", lang: "rust", label: "rust (native)", mutation: ["m"] }, { lib: "MPL", lang: "java-native", missing: "No K keyring yet." },
  { lib: "MPL", lang: "net", mutation: ["m"] }, { lib: "MPL", lang: "go", mutation: ["m"] }, { lib: "MPL", lang: "java", mutation: ["m"] },
  { lib: "ESDK", lang: "javascript", mutation: ["m"] }, { lib: "MPL", lang: "python", mutation: ["m"] }, { lib: "ESDK", lang: "c" }] };
const tablePart = (mutants, stale = []) => ({ results: { reasons: { list: [{ title: "Can't fail", why: "w" }], stale }, mutants } });
const tableDone = (mutants, stale) => ({ status: "done", parts: [tablePart(mutants, stale)],
  counts: Checks.summaries.mutation.tally([tablePart(mutants, stale)]) });
const m = (reason, status = "survived") => ({ status, reason });
const tableData = (netStale = []) => ({ mutation: {
  "MPL|go": tableDone([m("Can't fail"), m(""), m("Can't fail", "killed")]),
  "MPL|net": tableDone([m("Can't fail", "not_covered"), m("")], netStale),
  "MPL|java": tableDone([m("Can't fail"), m("Can't fail")]),
  "MPL|rust": tableDone([m("", "killed"), m("", "unviable")]),
  "ESDK|javascript": { status: "load" },
  "MPL|python": { status: "err", error: "boom" },
} });

test("every language's table: languages whose counts match in every row share a column", () => {
  const t = Compare.reasonTable(tableComp, tableData());
  assert.deepStrictEqual(t.cols.map(c => c.map(i => i.lang)), [["go", "net"], ["java"]]);
  assert.deepStrictEqual(t.rows.map(r => [r.title, r.cells]), [["No reason yet", [1, 0]], ["Can't fail", [1, 2]]]);
  assert.deepStrictEqual(t.totals, [2, 2]);
  assert.deepStrictEqual(t.stale, [0, 0]);
  assert.deepStrictEqual(t.noReason.map(x => [x.impl.lang, x.n]), [["go", 1], ["net", 1]]);
  assert.deepStrictEqual(t.allCaught.map(x => [x.impl.label, x.n]), [["rust (native)", 1]]);
  assert.deepStrictEqual(t.reading.map(i => i.lang), ["javascript"]);
  assert.deepStrictEqual(t.errors.map(x => [x.impl.lang, x.error]), [["python", "boom"]]);
  assert.deepStrictEqual(t.none, []);
});

test("every language's table: a stale entry is a count too, and lib keeps one library's languages", () => {
  const stale = Compare.reasonTable(tableComp, tableData([{ file: "f", line: 1, change: "c", reason: "Can't fail", now: "caught" }]));
  assert.deepStrictEqual(stale.cols.map(c => c.map(i => i.lang)), [["go"], ["java"], ["net"]]);
  assert.deepStrictEqual(stale.stale, [0, 0, 1]);
  const esdk = Compare.reasonTable(tableComp, tableData(), "ESDK");
  assert.deepStrictEqual([esdk.cols, esdk.reading.map(i => i.lang)], [[], ["javascript"]]);
});

test("a row's mutants are the ones that reasonRows counts in it", () => {
  const go = tableData().mutation["MPL|go"];
  assert.deepStrictEqual(Compare.rowMutants(go, "No reason yet").map(x => x.mutants), [[m("")]]);
  assert.deepStrictEqual(Compare.rowMutants(go, "Can't fail").map(x => x.mutants), [[m("Can't fail")]]);
  assert.deepStrictEqual(Compare.rowMutants(go, "Same result either way"), []);
});

// ---------- a PR's summary on All checks ----------
require("../summaries/tests.js");

// A test server run on go and rust with kms tests of the aws-kms feature, other tests of no feature,
// and a known bug that skips one kms test on go.
const run = (kms, other, bug = null) => ({ state: "done",
  decl: { catalog: ["aws-kms"], bugCatalog: {} },
  results: { langs: ["go", "rust"], cases: [
    { id: 1, c: "AwsKmsKeyringTest", n: "a", f: ["aws-kms"], r: [[kms, 0, 0, 0, bug ? 1 : 0], [kms, 0, 0, 0, 0]], why: bug ? { ["KNOWN BUG " + bug]: { go: 1 } } : {} },
    { id: 2, c: "RawAesKeyringTest", n: "b", f: [], r: [[other, 0, 0, 0, 0], [other, 0, 0, 0, 0]], why: {} },
  ] },
  servers: { go: { t: [kms + other, 0, 0, 0, bug ? 1 : 0], bugs: bug ? [bug] : [] }, rust: { t: [kms + other, 0, 0, 0, 0], bugs: [] } } });
const kms = { id: "k", name: "K keyring", feature: "aws-kms", implementations: [
  { lib: "MPL", lang: "go", files: ["lib/"], mutation: ["m-go"] }, { lib: "MPL", lang: "rust", files: ["src/"] },
  { lib: "MPL", lang: "java-native", missing: "No K keyring yet." }] };
const go = kms.implementations[0];

test("a component's tests on a server are new when the parent ran none of them, else compared with the parent's", () => {
  const now = run(114, 1211, "bug-1");
  assert.deepStrictEqual(Object.entries(Compare.testsChange(kms, go, now, run(0, 1211))).filter(([k]) => k !== "title" && k !== "facts"),
    [["state", "warn"], ["text", "114 new runs pass"], ["sub", "1 known bug skips some runs"]]);
  assert.match(Compare.testsChange(kms, go, now, run(0, 1211)).title, /A pair test runs once for each pair of languages\.$/);
  // Its count is data, marked as all new runs, and its second line counts known bugs.
  const f = Compare.testsChange(kms, go, now, run(0, 1211)).facts;
  assert.deepStrictEqual([f.value, f.subKind], [{ n: 114, unit: "new runs pass", pct: false, added: true }, { sub: "1 known bug skips some runs", kind: "known bugs skip some runs" }]);
  // One new run passes, in the singular.
  assert.strictEqual(Compare.testsChange(kms, go, run(1, 1211), run(0, 1211)).text, "1 new run passes");
  const same = Compare.testsChange(kms, go, now, now);
  assert.deepStrictEqual([same.text, same.sub, same.same], ["114 passed", "same as main", true]);
  assert.strictEqual(Compare.testsChange(kms, go, now, run(100, 1211, "bug-1"), "#179").sub, "14 more than #179");
  // A server that turns the feature off runs none of the component's tests: off, not "0 new runs pass".
  const off = run(0, 1211);
  off.results.cases[0].r[0] = [0, 0, 1, 0, 0];
  assert.deepStrictEqual((c => [c.state, c.text])(Compare.testsChange(kms, go, off, run(0, 1211))), ["warn", "off"]);
  // Until the parent's run is read, the cell is the PR's own.
  assert.strictEqual(Compare.testsChange(kms, go, now, { state: "load" }).text, "114 passed");
});

test("a server's other tests are its tests without the component's, against the parent's", () => {
  assert.ok(Compare.otherCell(kms, go, run(114, 1211), run(0, 1211)).same);
  const fewer = Compare.otherCell(kms, go, run(114, 1200), run(0, 1211));
  assert.deepStrictEqual([fewer.same, fewer.text, fewer.sub], [false, "1,200 passed", "11 fewer than main"]);
  assert.strictEqual(Compare.otherCell(kms, go, run(114, 1211), { state: "load" }), null);
});

test("a component's block shows only rows with something to show, and says what is new and what is the same", () => {
  const mutation = { status: "done", counts: { killed: 1, survived: 2 }, parts: [{ results: {
    reasons: { list: [{ title: "Can't fail", why: "w" }] },
    mutants: [{ status: "killed" }, { status: "survived", reason: "Can't fail" }, { status: "survived" }] } }] };
  const data = { tests: { MPL: run(114, 1211, "bug-1") }, coverage: { MPL: { phase: "done", covs: [] } }, mutation: { "MPL|go": mutation } };
  const s = Compare.summaryOf(kms, data, { tests: { MPL: run(0, 1211) } });
  // java-native has no K keyring, and no row of coverage has anything to show.
  assert.deepStrictEqual(s.impls.map(i => i.lang), ["go", "rust"]);
  assert.deepStrictEqual(s.rows.map(r => [r.id, r.cells.map(c => c.text || "")]),
    [["tests", ["114 new runs pass", "114 new runs pass"]], ["mutants", ["33%", ""]], ["noReason", ["1 no reason", ""]]]);
  // No reason yet is a light amber, not the red of a failing check.
  assert.strictEqual(s.rows.find(r => r.id === "noReason").cells[0].state, "fail");
  assert.deepStrictEqual(s.added.map(a => [a.impl.lang, a.n]), [["go", 114], ["rust", 114]]);
  assert.deepStrictEqual(s.noReason.map(a => [a.impl.lang, a.n]), [["go", 1]]);
  assert.deepStrictEqual(Compare.sameTestsWords(s.others), ["the 1,211 other MPL tests on every server"]);
  // Only the code that the PR is about shows. Other tests that differ get a row.
  const one = Compare.summaryOf(kms, { ...data, tests: { MPL: run(114, 1200) } }, { tests: { MPL: run(0, 1211) } }, "main", new Set(["MPL|go"]));
  assert.deepStrictEqual(one.impls.map(i => i.lang), ["go"]);
  assert.deepStrictEqual(one.rows.find(r => r.id === "other").cells.map(c => c.sub), ["11 fewer than main"]);
  assert.deepStrictEqual(Compare.sameTestsWords(one.others), []);
  assert.deepStrictEqual(Compare.sameTestsWords({ ESDK: { same: true, n: null, langs: ["rust"] } }), ["the other ESDK tests on rust"]);
});

test("a commons PR is about a component when it adds the component's feature or tests, or changes its reasons", async () => {
  const { prsFor, prFiles } = Checks;
  const prs = { "#1": Checks.COMMONS_REPO, "aws/aws-crypto-tools-rust#2": "aws/aws-crypto-tools-rust" };
  let files = [];
  Checks.prsFor = async source => [{ repo: prs[source], n: 1 }];
  Checks.prFiles = async () => files;
  try {
    const about = async f => { files = f; return (await Compare.componentsOf(config, "#1")).map(c => c.id); };
    assert.deepStrictEqual(await about([{ filename: "mpl/test-server/config/feature-set.json", patch: '@@ -1 +1,2 @@\n   "raw-aes",\n+  "aws-kms",' }]), ["aws-kms-keyring"]);
    assert.deepStrictEqual(await about([{ filename: "mpl/test-server/tests/src/test/java/K.java", patch: '+  @KeyringTest(feature = "aws-kms")' }]), ["aws-kms-keyring"]);
    assert.deepStrictEqual(await about([{ filename: "mpl/test-server/config/mutation-reasons/aws-kms-keyring.json" }]), ["aws-kms-keyring"]);
    // A feature on a line the PR doesn't add, or another feature that starts the same, isn't the component's.
    assert.deepStrictEqual(await about([{ filename: "mpl/test-server/config/feature-set.json", patch: '   "aws-kms",\n+  "aws-kms-discovery",' }]), []);
    // A PR in a language's repository is about its own code, not a component's block.
    files = [{ filename: "mpl/test-server/config/mutation-reasons/aws-kms-keyring.json" }];
    assert.deepStrictEqual(await Compare.componentsOf(config, "aws/aws-crypto-tools-rust#2"), []);
  } finally {
    Object.assign(Checks, { prsFor, prFiles });
  }
});

test("a language PR's components are its override line's commons PR's, and the specs its own annotations cite", async () => {
  const { prsFor, prFiles } = Checks;
  const files = { [Checks.COMMONS_REPO]: [{ filename: "mpl/test-server/tests/src/test/java/K.java", patch: '+  @KeyringTest(feature = "aws-kms")' }],
    "aws/aws-crypto-tools-rust": [{ filename: "mpl/src/x.rs", patch: "+//= spec/framework/made-up-thing.md#a" }] };
  Checks.prsFor = async source => [{ repo: Checks.parsePR(source).repo, n: Checks.parsePR(source).n }];
  Checks.prFiles = async p => files[p.repo];
  const gh = async path => path.endsWith("aws-crypto-tools-rust/pulls/2") ? { body: "```\nTest-Server-Override: aws/aws-crypto-tools-commons#1\n```" } : { state: "open" };
  try {
    const comps = await Compare.componentsForChange(config, "aws/aws-crypto-tools-rust#2", { gh });
    assert.deepStrictEqual(comps.map(c => [c.id, !!c.fromSpec]), [["aws-kms-keyring", false], ["framework/made-up-thing.md", true]]);
    assert.strictEqual(comps[1].name, "Made-Up-Thing");
    // A merged commons PR on the override line isn't read: its tests are on main already.
    const merged = await Compare.componentsForChange(config, "aws/aws-crypto-tools-rust#2", { gh: async path => path.endsWith("pulls/2") ? (await gh(path)) : { state: "closed", merged_at: "x" } });
    assert.deepStrictEqual(merged.map(c => c.id), ["framework/made-up-thing.md"]);
    // A description that can't be read leaves the PR its own code.
    const unread = await Compare.componentsForChange(config, "aws/aws-crypto-tools-rust#2", { gh: async () => { throw new Error("404"); } });
    assert.deepStrictEqual(unread.map(c => c.id), ["framework/made-up-thing.md"]);
  } finally {
    Object.assign(Checks, { prsFor, prFiles });
  }
});

// commons #101 adds Multi-Keyring tests that 5 of the MPL's servers skip. Its block needs a column for each
// MPL language, or All checks shows only Rust's pass.
test("a commons PR that adds multi keyring tests gets the Multi-Keyring in every MPL language", async () => {
  const { prsFor, prFiles } = Checks;
  Checks.prsFor = async () => [{ repo: Checks.COMMONS_REPO, n: 101 }];
  Checks.prFiles = async () => [{ filename: "mpl/test-server/tests/src/test/java/MultiKeyringTest.java", patch: '+  @KeyringTest(feature = "multi")' }];
  try {
    const [comp] = await Compare.componentsForChange(config, "#101", { gh: async () => ({}) });
    assert.strictEqual(comp.id, "multi-keyring");
    assert.deepStrictEqual(comp.implementations.map(i => i.lang), ["rust", "java-native", "go", "java", "net", "python", "rust-dafny"]);
  } finally {
    Object.assign(Checks, { prsFor, prFiles });
  }
});

test("specsOf reads the spec files that added duvet annotations cite, under each of the spec's folder names", () => {
  const patch = ["+//= spec/framework/aws-kms/aws-kms-keyring.md#initialization", "+  # //= aws-encryption-sdk-specification/client-apis/encrypt.md",
    "+//= specification/framework/multi-keyring.md#x", "-//= spec/framework/removed.md#x", " //= spec/framework/unchanged.md#x", "+//= type=test"].join("\n");
  assert.deepStrictEqual(Compare.specsOf([{ filename: "a.java", patch }]),
    ["client-apis/encrypt.md", "framework/aws-kms/aws-kms-keyring.md", "framework/multi-keyring.md"]);
});

test("the grid rows whose numbers come from the commons test server run say so, so a cell can say whose run", () => {
  assert.deepStrictEqual(Compare.SUMMARY_ROWS.filter(r => r.run).map(r => r.id), ["mutants", "lines", "branches"]);
});

test("a language with no test server for the library has no tests cell to set up: –, not a missing check", () => {
  const cell = Compare.testsCell({ feature: "kms" }, { lang: "javascript", lib: "MPL", noTestServer: "The MPL has no JavaScript test server." },
    { state: "done", servers: {} });
  assert.deepStrictEqual(cell, { state: "cant", text: "–", title: "The MPL has no JavaScript test server." });
});
