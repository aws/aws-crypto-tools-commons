// Run with: node --test dashboard/code/tree.test.js
// Tests how the Code page counts each check per file and per folder, on hand-made summary data for the
// MPL's rust code (mpl/ in aws-crypto-tools-rust).
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const C = require("../checks.js");
const Cov = require("../summaries/coverage.js");
const T = require("./tree.js");

const impl = C.implementationOf("MPL", "rust");
const lines = obj => new Map(Object.entries(obj).map(([f, l]) => [f, new Map(Object.entries(l).map(([n, h]) => [+n, h]))]));

// The test server ran lines 1-2 of a.rs and line 1 of b.rs; the local tests ran lines 2-3 of a.rs. Line 4
// of a.rs ran in neither. Line 2 of a.rs has two branch sides, one taken.
function coverage(changed = null) {
  const c = { language: "rust", repository: impl.repo, commit: "abc",
    server: lines({ "mpl/src/k/a.rs": { 1: 1, 2: 1, 3: 0, 4: 0 }, "mpl/src/b.rs": { 1: 1, 2: 0 }, "mpl/test-server/src/h.rs": { 1: 1 } }),
    serverBranches: new Map([["mpl/src/k/a.rs", new Map([[2, new Map([["0,0", 1], ["0,1", 0]])]])]]),
    local: { files: lines({ "mpl/src/k/a.rs": { 2: 1, 3: 1, 4: 0 } }), branches: new Map() } };
  c.files = Cov.mergeFiles(c, "mpl");
  c.changedFiles = changed && Cov.mergeFiles(c, "mpl", [], changed);
  return { covs: [c] };
}
const mutation = (scope = "full") => ({ langs: { rust: { status: "done", scope, parts: [{ results: { mutants: [
  { file: "mpl/src/k/a.rs", line: 2, status: "killed" }, { file: "mpl/src/k/a.rs", line: 3, status: "survived", description: "replace + with -" },
  { file: "mpl/src/k/a.rs", line: 4, status: "not_covered" }, { file: "mpl/src/b.rs", line: 1, status: "unviable" },
  { file: "mpl/src/b.rs", line: 2, status: "timed_out" }] } }] } } });
// Requirement r1 is done (code and test) and cites a.rs; r2 has only code, in a.rs and b.rs; r3 is
// implied in b.rs. The report ran in mpl/, so its paths start at src/.
const duvet = (reach = []) => ({ columns: [{ langs: ["rust"], dir: "mpl", state: "done", specs: { "framework/k.md": { reqs: [
  { sec: "s", q: "r1 MUST", ann: [["C", "src/k/a.rs", 1, ""], ["T", "../commons/T.java", 5, ""], ["T", "tests/k.rs", 3, ""]] },
  { sec: "s", q: "r2 MUST", ann: [["C", "src/k/a.rs", 3, ""], ["C", "./src/b.rs", 1, ""]] },
  { sec: "s", q: "r3 MUST", ann: [["I", "src/b.rs", 2, "by the type"]] }] } },
  reach: { state: "done", findings: reach } }] });
const reachFindings = [
  { state: "ok", implementations: [{ path: "mpl/src/k/a.rs", region: [1, 2] }] },
  { state: "never-reaches", implementations: [{ path: "mpl/src/k/a.rs", region: [3, 4] }], requirement: { quote: "r2 MUST" } },
  { state: "not-run", implementations: [{ path: "mpl/src/b.rs", region: [1, 1] }] }];
const proofs = { status: { files: [{ path: "mpl/src/b.rs", counts: { proven: 3, unverified: 1, ghost: 5 }, runs: [[1, 2, "proven"]] },
  { path: "esdk/src/x.rs", counts: { proven: 9 }, runs: [] }] } };
const data = (extra = {}) => ({ coverage: coverage(), mutation: mutation(), duvet: duvet(reachFindings), proofs, ...extra });
const ctx = { pr: false, changed: false, mutScope: "full", whole: {} };

test("each check's count for one file", () => {
  const { files } = T.collect(impl, data());
  const a = files.get("mpl/src/k/a.rs"), b = files.get("mpl/src/b.rs");
  const ca = T.cellsOf(a.counts, ctx), cb = T.cellsOf(b.counts, ctx);
  assert.deepStrictEqual([ca.tests.text, ca.local.text, ca.lines.text, ca.branches.text], ["50%", "50%", "75%", "50%"]);
  assert.strictEqual(cb.branches.state, "na");
  // a.rs: 1 caught, 1 survives, 1 not covered. b.rs: the timed-out one is caught, the unviable one isn't counted.
  assert.deepStrictEqual([ca.mutants.text, cb.mutants.text], ["33%", "100%"]);
  assert.deepStrictEqual([ca.duvet.text, cb.duvet.text], ["1 of 2", "1 of 2"]);
  // a.rs's two checked findings: one runs its code, one doesn't. b.rs's wasn't checked.
  assert.deepStrictEqual([ca.reach.text, cb.reach.text], ["50%", "none"]);
  assert.deepStrictEqual([ca.proofs.text, cb.proofs.text], ["—", "75%"]);
  assert.ok(!files.has("esdk/src/x.rs"), "another library's proofs file");
  assert.ok(!files.has("mpl/tests/k.rs"), "a file with only a test annotation");
  assert.ok(files.get("mpl/test-server/src/h.rs").server);
});

test("a code annotation carries the test annotations of the same requirement", () => {
  const { files } = T.collect(impl, data());
  const at = (f, line) => files.get(f).notes.find(x => x.line === line);
  assert.deepStrictEqual(at("mpl/src/k/a.rs", 1).tests, [{ f: "commons/T.java", line: 5 }, { f: "mpl/tests/k.rs", line: 3 }]);
  assert.deepStrictEqual(at("mpl/src/k/a.rs", 3).tests, []);
  assert.deepStrictEqual(at("mpl/src/b.rs", 2).tests, []);
});

test("a folder sums its files, counting a requirement cited in two of them once", () => {
  const { files } = T.collect(impl, data());
  const tree = T.buildTree([...files.values()].filter(f => !f.server), "mpl");
  const src = tree.dirs.find(d => d.name === "src");
  assert.strictEqual(src.path, "mpl/src");
  assert.deepStrictEqual(src.dirs.map(d => d.path), ["mpl/src/k"]);
  assert.deepStrictEqual(src.files.map(f => f.f), ["mpl/src/b.rs"]);
  // A folder holding only one folder is one row.
  const deep = T.buildTree([{ f: "x/a/b/c.rs", counts: T.emptyCounts() }, { f: "x/d.rs", counts: T.emptyCounts() }], "x");
  assert.deepStrictEqual(deep.dirs.map(d => [d.name, d.path]), [["a/b", "x/a/b"]]);
  const c = T.cellsOf(src.counts, ctx);
  assert.strictEqual(c.lines.title, "4 of 6 lines");
  // r1 and the implied r3 are done; r2, cited in both files, has no test.
  assert.strictEqual(c.duvet.text, "2 of 3");
  assert.strictEqual(c.mutants.title, "2 caught, 1 survive, 1 not covered");
});

test("a duvet annotation's path starts from the folder its report ran in", () => {
  assert.strictEqual(T.repoPath("mpl", "src/a.rs"), "mpl/src/a.rs");
  assert.strictEqual(T.repoPath("mpl", "./src/../src/a.rs"), "mpl/src/a.rs");
  assert.strictEqual(T.repoPath("", "src/a.rs"), "src/a.rs");
  const { files } = T.collect(impl, data());
  assert.deepStrictEqual(files.get("mpl/src/b.rs").notes.map(n => [n.line, n.kind]), [[1, "C"], [2, "I"]]);
});

test("on a PR, only the files it changes show, and coverage counts only its changed lines", () => {
  // The PR changes lines 3 and 4 of a.rs and a new file no check has results for yet.
  const changed = new Map([["mpl/src/k/a.rs", new Set([3, 4])], ["mpl/src/new.rs", null], ["mpl/README.md", null]]);
  const d = data({ coverage: coverage(changed), mutation: mutation("changed") });
  const { files } = T.collect(impl, d, changed);
  assert.deepStrictEqual([...files.keys()].sort(), ["mpl/src/k/a.rs", "mpl/src/new.rs"]);
  const pr = { pr: true, changed: true, mutScope: "changed", whole: {} };
  const c = T.cellsOf(files.get("mpl/src/k/a.rs").counts, pr);
  assert.deepStrictEqual([c.lines.text, c.lines.title], ["50%", "1 of 2 changed lines"]);
  assert.deepStrictEqual([c.mutants.state, c.mutants.text], ["fail", "2 survive"]);
  assert.deepStrictEqual([c.reach.state, c.reach.text], ["fail", "1 not reached"]);
  // The code pane still marks every line's hits.
  const marks = T.lineMarks(files.get("mpl/src/k/a.rs"));
  assert.deepStrictEqual([marks.get(1).server, marks.get(4).run, marks.get(3).mutants.length, marks.get(3).reach, marks.get(1).reach], [true, false, 1, false, true]);
  assert.deepStrictEqual(marks.get(2).br, [1, 2]);
  const n = T.cellsOf(files.get("mpl/src/new.rs").counts, pr);
  assert.deepStrictEqual([n.lines.state, n.duvet.text, n.mutants.text], ["na", "none", "none"]);
});

test("while a check loads or is not set up, each file says what the whole code's cell says", () => {
  const { files } = T.collect(impl, data({ mutation: undefined }));
  const loading = { state: "load", text: "" };
  const c = T.cellsOf(files.get("mpl/src/b.rs").counts, { ...ctx, whole: { mutants: loading, lines: { state: "part", f: 0.5, text: "50%" } } });
  assert.strictEqual(c.mutants, loading);
  assert.strictEqual(c.lines.text, "50%");
});

test("a column shows only when the code has that check's results per file", () => {
  assert.deepStrictEqual(T.columnsOf(impl).map(c => c.id), ["tests", "local", "lines", "branches", "mutants", "duvet", "reach", "proofs"]);
  assert.deepStrictEqual(T.columnsOf(C.implementationOf("ESDK", "java")).map(c => c.id), ["tests", "local", "lines", "branches"]);
  assert.deepStrictEqual(T.columnsOf(C.implementationOf("ESDK", "java"), { localOnly: true }).map(c => c.id), ["local", "lines", "branches"]);
  assert.deepStrictEqual(T.columnsOf(C.implementationOf("MPL", "java-native")).map(c => c.id), ["tests", "local", "lines", "branches", "mutants", "duvet", "reach"]);
});

test("with every file of the commit, each library file gets a row, even with no results", () => {
  const all = ["mpl/src/k/a.rs", "mpl/src/quiet.rs", "mpl/tests/t.rs", "mpl/README.md", "esdk/src/x.rs"];
  const { files } = T.collect(impl, { mutation: mutation() }, null, all);
  assert.deepStrictEqual([...files.keys()].sort(), ["mpl/src/b.rs", "mpl/src/k/a.rs", "mpl/src/quiet.rs"]);
  const c = T.cellsOf(files.get("mpl/src/quiet.rs").counts, { ...ctx, whole: { lines: { state: "none", text: "" } } });
  assert.deepStrictEqual([c.lines.state, c.mutants.text], ["none", "none"]);
});

test("a line's marks keep every mutant on it, caught ones too", () => {
  const { files } = T.collect(impl, data());
  const marks = T.lineMarks(files.get("mpl/src/k/a.rs"));
  assert.deepStrictEqual(marks.get(2).allMutants.map(y => y.status), ["killed"]);
  assert.deepStrictEqual([marks.get(2).mutants.length, marks.get(3).allMutants.length], [0, 1]);
});

test("a cell's column reads each file's requirements, reach findings and folder from collect", () => {
  const { files } = T.collect(impl, data());
  const a = files.get("mpl/src/k/a.rs");
  assert.deepStrictEqual(a.notes.filter(n => n.kind === "C").map(n => [n.line, n.done]), [[1, true], [3, false]]);
  assert.deepStrictEqual(a.reach.map(x => [x.ok, x.quote, x.line, x.end]), [[true, "", 1, 2], [false, "r2 MUST", 3, 4]]);
  const tree = T.buildTree([...files.values()].filter(f => !f.server), "mpl");
  const src = T.findDir(tree, "mpl/src");
  assert.deepStrictEqual(T.filesUnder(src).map(f => f.f).sort(), ["mpl/src/b.rs", "mpl/src/k/a.rs"]);
  assert.strictEqual(T.findDir(tree, "mpl/nope"), null);
});

test("only a cell with something to explain can be clicked", () => {
  const c = T.cellsOf(T.collect(impl, data()).files.get("mpl/src/b.rs").counts, ctx);
  assert.deepStrictEqual(Object.keys(c).filter(k => T.explains(c[k])), ["tests", "local", "lines", "mutants", "duvet", "proofs"]);
  assert.ok(!T.explains({ state: "load", text: "" }));
});

test("a line with branch sides but no line count is marked from its sides", () => {
  // Rust's coverage of an #[async_trait] fn: lines 1 and 9 have counts, the body's lines 5 and 6 only
  // branch sides. The test server took a side of line 5 three times, the local tests once. No test took
  // a side of line 6.
  const c = { language: "rust", repository: impl.repo, commit: "abc",
    server: lines({ "mpl/src/c.rs": { 1: 4, 9: 4 } }),
    serverBranches: new Map([["mpl/src/c.rs", new Map([[5, new Map([["0,0", 3], ["0,1", 0]])], [6, new Map([["0,0", 0], ["0,1", 0]])]])]]),
    local: { files: lines({ "mpl/src/c.rs": { 1: 1, 9: 1 } }), branches: new Map([["mpl/src/c.rs", new Map([[5, new Map([["0,0", 0], ["0,1", 1]])]])]]) } };
  c.files = Cov.mergeFiles(c, "mpl");
  const marks = T.lineMarks(T.collect(impl, { coverage: { covs: [c] } }).files.get("mpl/src/c.rs"));
  const at = n => [marks.get(n).server, marks.get(n).local, marks.get(n).run];
  assert.deepStrictEqual(at(5), [true, true, true]);
  assert.deepStrictEqual(marks.get(5).fromSides, { server: 3, local: 1 });
  assert.deepStrictEqual(at(6), [false, false, false]);
  // A line with its own count keeps it.
  assert.deepStrictEqual([...at(1), marks.get(1).fromSides], [true, true, true, undefined]);
});

test("only a cell short of all good is named under a file's name", () => {
  const T = require("./tree.js");
  assert.ok(T.saysSomething({ state: "part", text: "85%" }));
  assert.ok(T.saysSomething({ state: "fail", text: "2 survive" }));
  assert.ok(T.saysSomething({ state: "err", text: "couldn't read" }));
  assert.ok(!T.saysSomething({ state: "pass", text: "56 of 56" }));
  assert.ok(!T.saysSomething({ state: "zero", text: "none" }));
  assert.ok(!T.saysSomething({ state: "none", text: "not set up" }));
  assert.ok(!T.saysSomething({ state: "na", text: "—" }));
});
