// Run with: node --test dashboard/checks.test.js
// Tests the rules in checks.js that every check page uses for a PR: the lines a patch changes, which
// files are a library's code, and the code a PR is about. GitHub is a stand-in.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const C = require("./checks.js");

const RUST = "aws/aws-crypto-tools-rust";
const files = (...names) => names.map(filename => ({ filename }));
const pr = n => ({ body: "", head: { sha: String(n).repeat(40) } });
const artifact = name => ({ name, expired: false, created_at: "2026-12-01T00:00:00Z" });
// checks.js calls loader.js's ghJson, a global in the browser. A PR with no reply for its head's runs
// has no CI results yet.
const REPLIES = {
  [`repos/${RUST}/pulls/1`]: pr(1),
  [`repos/${RUST}/pulls/1/files?per_page=100&page=1`]: files("esdk/Makefile", "esdk/test-server/src/k.rs", "mpl/src/k.rs"),
  [`repos/${RUST}/pulls/2`]: pr(2),
  [`repos/${RUST}/pulls/2/files?per_page=100&page=1`]: files("esdk/test-server/src/k.rs"),
  [`repos/${RUST}/pulls/3`]: pr(3),
  [`repos/${RUST}/pulls/3/files?per_page=100&page=1`]: files(".github/workflows/ci.yml"),
  // An MPL change whose CI also ran the ESDK's and the C++ shim's tests, and wrote every crate's
  // conformance report.
  [`repos/${RUST}/pulls/7`]: pr(7),
  [`repos/${RUST}/pulls/7/files?per_page=100&page=1`]: files("mpl/src/k.rs"),
  [`repos/${RUST}/actions/runs?head_sha=${"7".repeat(40)}&per_page=100&page=1`]: { workflow_runs: [{ id: 70 }] },
  [`repos/${RUST}/actions/runs/70/artifacts?per_page=100&page=1`]: { artifacts: ["local-coverage-mpl", "local-coverage-esdk",
    "mutation-results-esdk", "local-coverage-cpp-shim", "smithy-conformance-prim", "esdk-duvet-report"].map(artifact) },
  [`repos/${RUST}/pulls/4/files?per_page=100&page=1`]: [{ filename: "mpl/src/k.rs", patch: "@@ -1 +1 @@\n-a\n+b" }, { filename: "big.rs" }],
  [`repos/${C.COMMONS_REPO}/pulls/5`]: { body: "Tests.\n```\nTest-Server-Override: aws/aws-crypto-tools-rust#1\n```\n" },
  [`repos/${C.COMMONS_REPO}/pulls/6`]: { body: "" },
};
global.ghJson = async path => {
  if (!(path in REPLIES)) throw new Error("no reply for " + path);
  return structuredClone(REPLIES[path]);
};

test("a patch's added and changed lines are numbered as in the PR's version of the file", () => {
  const patch = "@@ -1,3 +1,4 @@\n a\n-b\n+B\n+c\n d\n@@ -10,2 +11,2 @@ fn x() {\n x\n-y\n+Y\n\\ No newline at end of file";
  assert.deepStrictEqual([...C.addedLines(patch)], [2, 3, 12]);
});

test("each file a PR changes maps to its changed lines, or to null when GitHub left out its patch", async () => {
  const got = await C.prChanges({ repo: RUST, n: 4 });
  assert.deepStrictEqual([...got.get("mpl/src/k.rs")], [1]);
  assert.strictEqual(got.get("big.rs"), null);
});

test("a library's code is its source files, not its tests, test servers, examples, benchmarks or build files", () => {
  const code = ["mpl/src/aws_kms/aws_kms_keyring.rs", "src/main/java/A.java", "dafny/src/Index.dfy", "modules/kms/src/index.ts"];
  const notCode = ["mpl/tests/t.rs", "esdk/test-server/src/keyring.rs", "test-server/mpl/go-v1-server/wire.go", "esdk/examples/a.rs",
    "esdk/Makefile", "src/test/java/ATest.java", "go/a_test.go", "TestVectors/x.dfy", "esdk/benches/b.rs", "mpl/.duvet/config.toml",
    ".github/scripts/coverage_lcov.py", "dashboard/checks.js", "scripts/smithy-conformance/check.py"];
  assert.deepStrictEqual(code.filter(C.isLibraryCode), code);
  assert.deepStrictEqual(notCode.filter(C.isLibraryCode), []);
});

test("a PR is about the code whose source it changes, else the code whose folders it changes, else its repository's", async () => {
  const scope = async source => [...await C.scopeFor(source)].sort();
  // Its source change is in mpl/; esdk/ gets only a Makefile and a test server change.
  assert.deepStrictEqual(await scope(`${RUST}#1`), ["MPL|rust"]);
  assert.deepStrictEqual(await scope(`${RUST}#2`), ["ESDK|rust"]);
  assert.deepStrictEqual(await scope(`${RUST}#3`), ["ESDK|rust", "ESDK|rust-cpp", "MPL|rust", "Primitives|rust"]);
});

test("a PR is also about the code whose tests its CI ran, but not about code with only a report", async () => {
  // Conformance and duvet reports are written for every crate, so Primitives is left out.
  assert.deepStrictEqual([...await C.scopeFor(`${RUST}#7`)].sort(), ["ESDK|rust", "ESDK|rust-cpp", "MPL|rust"]);
});

test("a PR's scope splits the code it changes from the other code its CI tested", async () => {
  const s = await C.prScope(`${RUST}#7`);
  assert.deepStrictEqual([[...s.changed], [...s.tested].sort()], [["MPL|rust"], ["ESDK|rust", "ESDK|rust-cpp"]]);
  assert.strictEqual(await C.prScope(""), null);
});

test("a commit's artifacts come from the repository's list down to its oldest run, not one list per run", async () => {
  const sha = "8".repeat(40), asked = [];
  // 7 runs: a list for each would be 7 calls, and the repository's list is 1.
  const runs = [80, 81, 82, 83, 84, 85, 86].map(id => ({ id, created_at: `2026-12-1${Math.min(id - 80, 2)}T00:00:00Z` }));
  // Page 1 holds the newest: another commit's, then this commit's, then older ones. It ends before run 80 began.
  const art = (id, run, day) => ({ id, name: `a${id}`, expired: false, created_at: `2026-12-${day}T01:00:00Z`, workflow_run: { id: run } });
  const page1 = [art(9, 99, 20), art(8, 82, 12), art(7, 81, 11), { ...art(6, 81, 11), expired: true }, art(5, 80, 10),
    ...Array.from({ length: 95 }, (_, i) => art(1000 + i, 1, "09"))];
  const was = global.ghJson;
  global.ghJson = async path => {
    asked.push(path);
    if (path === `repos/${RUST}/actions/runs?head_sha=${sha}&per_page=100&page=1`) return { workflow_runs: runs };
    if (path === `repos/${RUST}/actions/artifacts?per_page=100&page=1`) return { artifacts: page1 };
    throw new Error("no reply for " + path);
  };
  try {
    const got = await C.artifactsOnCommit(RUST, sha);
    assert.deepStrictEqual(got.map(a => [a.name, a.run]), [["a8", 82], ["a7", 81], ["a5", 80]]);
    assert.strictEqual(asked.length, 2);
  } finally { global.ghJson = was; }
});

test("a commit whose oldest run is further back than the runs' own lists would cost reads those lists", async () => {
  const sha = "6".repeat(40), asked = [];
  // Page 1 spans one day; the oldest of the 8 runs began 20 days before its newest artifact.
  const runs = [60, 61, 62, 63, 64, 65, 66, 67].map(id => ({ id, created_at: "2026-11-01T00:00:00Z" }));
  const page1 = Array.from({ length: 100 }, (_, i) => ({ id: 500 + i, name: "x", expired: false, created_at: `2026-11-21T${String(23 - Math.floor(i / 5)).padStart(2, "0")}:00:00Z`, workflow_run: { id: 1 } }));
  page1[99].created_at = "2026-11-20T23:00:00Z";
  const was = global.ghJson;
  global.ghJson = async path => {
    asked.push(path);
    if (path === `repos/${RUST}/actions/runs?head_sha=${sha}&per_page=100&page=1`) return { workflow_runs: runs };
    if (path === `repos/${RUST}/actions/artifacts?per_page=100&page=1`) return { artifacts: page1 };
    const run = path.match(/runs\/(6\d)\/artifacts/);
    if (run) return { artifacts: [{ id: +run[1], name: `a${run[1]}`, expired: false, created_at: "2026-11-02T00:00:00Z" }] };
    throw new Error("no reply for " + path);
  };
  try {
    assert.deepStrictEqual((await C.artifactsOnCommit(RUST, sha)).map(a => a.name), ["a67", "a66", "a65", "a64", "a63", "a62", "a61", "a60"]);
    assert.ok(asked.some(p => p.includes("artifacts?per_page=100&page=1")) && !asked.some(p => p.includes("page=2")), asked.join("\n"));
  } finally { global.ghJson = was; }
});

test("each PR's code is read at the same time, not one PR after another", async () => {
  const was = global.ghJson;
  let open = 0, most = 0;
  global.ghJson = async path => {
    if (path === `repos/${C.COMMONS_REPO}/pulls/9`) return { body: "```\nTest-Server-Override: aws/aws-crypto-tools-rust#11 aws/aws-crypto-tools-rust#12\n```\n" };
    if (path === `repos/${RUST}/pulls/11`) return pr(11);
    if (path === `repos/${RUST}/pulls/12`) return pr(12);
    if (!/\/pulls\/1[12]\/files\?/.test(path)) return was(path);
    open++; most = Math.max(most, open);
    await new Promise(r => setTimeout(r, 30));
    open--;
    return files(path.includes("/11/") ? "mpl/src/k.rs" : "esdk/src/k.rs");
  };
  try {
    const s = await C.prScope(`${C.COMMONS_REPO}#9`);
    assert.deepStrictEqual([...s.changed].sort(), ["ESDK|rust", "MPL|rust"]);
    assert.strictEqual(most, 2);
  } finally { global.ghJson = was; }
});

// ---------- a PR against main ----------
const SCOPE = { changed: new Set(["MPL|rust"]), tested: new Set(["ESDK|rust"]) };

test("test servers and fuzz matter for code a PR tested; the other checks only for code it changed", () => {
  assert.ok(C.matters(C.ROW.duvet, "MPL|rust", SCOPE));
  assert.ok(C.matters(C.ROW.tests, "ESDK|rust", SCOPE) && C.matters(C.ROW.fuzz, "ESDK|rust", SCOPE));
  assert.ok(!C.matters(C.ROW.duvet, "ESDK|rust", SCOPE));
  assert.ok(!C.matters(C.ROW.tests, "DB-ESDK|rust", SCOPE));
  assert.ok(C.matters(C.ROW.duvet, "DB-ESDK|rust", null));
});

test("a PR's result is faded when main has the same, and says what main had when it differs", () => {
  const pass = { state: "pass", text: "9 passed" };
  assert.strictEqual(C.versusMain(pass, { ...pass }, C.ROW.tests).sub, "same as main");
  assert.ok(C.versusMain(pass, { ...pass }, C.ROW.tests).same);
  assert.strictEqual(C.versusMain({ ...pass, sub: "2 known bugs" }, pass, C.ROW.tests).sub, "+2 known bugs");
  // The change in a second line's count says what it counts, as data.
  assert.deepStrictEqual(C.versusMain({ ...pass, sub: "2 known bugs" }, pass, C.ROW.tests).facts.subKind, { sub: "+2 known bugs", kind: "known bugs" });
  assert.strictEqual(C.versusMain(pass, { ...pass, sub: "1 known bug" }, C.ROW.tests).sub, "−1 known bug");
  assert.strictEqual(C.versusMain({ ...pass, sub: "3 known bugs" }, { ...pass, sub: "1 known bug" }, C.ROW.tests).sub, "+2 known bugs");
  assert.strictEqual(C.versusMain({ state: "fail", text: "1 failed" }, { state: "pass", text: "9 passed" }, C.ROW.tests).sub,
    `main: ${C.STATE_NAMES.pass}`);
  // Its facts carry the change since main of what the first line counts, as a number; none for another count.
  const n = (cell, main) => C.versusMain(cell, main, C.ROW.tests).facts.versus.n;
  assert.deepStrictEqual([n({ state: "pass", text: "1,331 passed" }, { state: "pass", text: "1,211 passed" }), n({ state: "pass", text: "1,200 passed" }, { state: "pass", text: "1,211 passed" }),
    n({ state: "pass", text: "5 known bugs", sub: "" }, { state: "pass", text: "5 known bugs", sub: "2 known bugs" }), n({ ...pass, sub: "2 known bugs" }, pass)], [120, -11, -2, null]);
  assert.strictEqual(n({ state: "warn", text: "3 known bugs", sub: "3 known bugs" }, { state: "warn", text: "3 known bugs", sub: "1 known bug" }), 2);
  // With both cells' numbers in their facts, the change is of those, whatever the words say.
  assert.strictEqual(n(C.valued({ state: "pass", text: "1,331 runs pass" }, 1331, "passed"), C.valued({ state: "pass", text: "1,211 passed" }, 1211, "passed")), 120);
  assert.strictEqual(n(C.valued({ state: "pass", text: "1,331 passed" }, 1331, "passed"), C.valued({ state: "pass", text: "1,211 passed" }, 1211, "skipped")), null);
  // Both lines differ, and the second line says the change in known bugs: n isn't the first line's change.
  const both = C.versusMain({ state: "pass", text: "1,331 passed", sub: "2 known bugs" }, { state: "pass", text: "1,211 passed" }, C.ROW.tests);
  assert.deepStrictEqual([both.sub, both.facts.versus.n], ["+2 known bugs", null]);
  // Coverage counts only the PR's changed lines, so main's number is not the same thing.
  assert.strictEqual(C.versusMain(pass, { state: "fail", text: "1%" }, C.ROW.lines), pass);
  // Nothing to compare while either is loading.
  assert.strictEqual(C.versusMain(pass, { state: "load", text: "" }, C.ROW.tests), pass);
});

test("a PR's block shows the rows that matter and counts the rest; main shows them all", () => {
  const all = C.rowsOf("ESDK", ["rust"]);
  const pr = C.prRowsOf("ESDK", ["rust"], SCOPE);
  assert.deepStrictEqual(pr.rows.map(r => r.id), all.filter(r => r.id === "tests" || r.id === "fuzz").map(r => r.id));
  assert.strictEqual(pr.hidden, all.length - pr.rows.length);
  assert.deepStrictEqual(C.prRowsOf("ESDK", ["rust"], null), { rows: all, hidden: 0 });
});

test("a PR's cell of code it doesn't change is faded; one it changes is put next to main's", () => {
  const summaries = { s: { cells: (data, lang) => ({ duvet: { state: "pass", text: data.t } }) } };
  const row = { ...C.ROW.duvet, summary: "s" };
  const pr = { s: { t: "100%" } }, main = { s: { t: "100%" } };
  assert.ok(C.prCellOf(summaries, pr, main, "ESDK", "rust", row, SCOPE).same);
  assert.match(C.prCellOf(summaries, pr, main, "ESDK", "rust", row, SCOPE).title, /doesn't change this code/);
  assert.strictEqual(C.prCellOf(summaries, pr, main, "MPL", "rust", row, SCOPE).sub, "same as main");
  assert.strictEqual(C.prCellOf(summaries, pr, main, "MPL", "rust", row, null).sub, undefined);
});

test("with All code, a PR's coverage counts every line, against its parent's, and a run of changed lines only shows main's", () => {
  const coverage = require("./summaries/coverage.js");
  // One file of 4 lines, 3 run; the PR changed one line, which no test runs.
  const covOf = run => ({ language: "rust", repository: "aws/aws-crypto-tools-rust", commit: "abc", server: new Map(),
    files: [{ f: "mpl/src/a.rs", total: 4, b: run, s: run, l: 0, bt: 0, bb: 0, bs: 0, bl: 0 }],
    changedFiles: [{ f: "mpl/src/a.rs", total: 1, b: 0, s: 0, l: 0, bt: 0, bb: 0, bs: 0, bl: 0 }] });
  const summaries = { coverage, mutation: { cells: (d, lang) => ({ mutants: { state: "pass", text: d.t } }), wholeRun: d => d.whole } };
  const pr = { coverage: { lib: "MPL", covs: [covOf(3)] }, mutation: { t: "all caught", whole: false } };
  const parent = { coverage: { lib: "MPL", covs: [covOf(2)] }, mutation: { t: "all caught", whole: false } };
  const main = { mutation: { t: "90%", whole: true } };
  const cell = (row, all) => C.prCellOf(summaries, pr, parent, "MPL", "rust", C.ROW[row], SCOPE, null, { label: "#179" }, { all, fulls: main });
  assert.strictEqual(cell("lines", false).text, "0%");
  assert.strictEqual(cell("lines", true).text, "75%");
  assert.strictEqual(cell("lines", true).sub, "#179: 50%");
  assert.strictEqual(cell("mutants", false).text, "all caught");
  assert.strictEqual(cell("mutants", true).text, "90%");
  assert.strictEqual(cell("mutants", true).sub, "on main");
});

test("a PR stacked on another PR is compared with that PR, in that PR's name", () => {
  const pass = { state: "pass", text: "9 passed" };
  const same = C.versusMain(pass, { ...pass }, C.ROW.tests, "#179");
  assert.strictEqual(same.sub, "same as #179");
  assert.match(same.title, /#179 has the same result/);
  const differs = C.versusMain({ state: "fail", text: "1 failed" }, pass, C.ROW.tests, "#179");
  assert.strictEqual(differs.sub, "#179: all good");
  assert.doesNotMatch(differs.title, /main/);
  // A parent that fell back to main says why in the tooltip.
  const fell = C.versusMain(pass, { ...pass }, C.ROW.tests, { label: "main", fallback: true, title: "Compared with main: the base branch x has no open PR." });
  assert.strictEqual(fell.sub, "same as main");
  assert.match(fell.title, /base branch x has no open PR/);
  // prCellOf passes the parent on, and a summary with its own vsParent compares the two itself.
  const summaries = { s: { cells: (data, lang) => ({ duvet: { state: "pass", text: data.t } }) } };
  const row = { ...C.ROW.duvet, summary: "s" }, data = { s: { t: "100%" } };
  assert.strictEqual(C.prCellOf(summaries, data, data, "MPL", "rust", row, SCOPE, null, { label: "#179" }).sub, "same as #179");
  summaries.s.vsParent = (cell, pr, parent, lang, label) => ({ ...cell, sub: `vs ${label.label} in ${lang}` });
  assert.strictEqual(C.prCellOf(summaries, data, data, "MPL", "rust", row, SCOPE, null, { label: "#179" }).sub, "vs #179 in rust");
});

test("a PR's parent is main for a PR into the default branch, the PR whose head is its base, or main when no PR has it", async () => {
  const base = (n, ref) => ({ ...pr(n), base: { ref } });
  Object.assign(REPLIES, {
    [`repos/${RUST}`]: { default_branch: "mainline" },
    [`repos/${RUST}/pulls/20`]: base(20, "mainline"),
    [`repos/${RUST}/pulls/21`]: base(21, "lucmcdon/aws-kms-keyring"),
    [`repos/${RUST}/pulls?head=aws:lucmcdon%2Faws-kms-keyring&state=open&per_page=5`]: [{ number: 179 }],
    [`repos/${RUST}/pulls/22`]: base(22, "gone"),
    [`repos/${RUST}/pulls?head=aws:gone&state=open&per_page=5`]: [],
  });
  assert.deepStrictEqual(await C.parentOf(`${RUST}#20`), { source: "", label: "main" });
  assert.deepStrictEqual(await C.parentOf(`${RUST}#21`), { source: `${RUST}#179`, label: "rust#179" });
  const fell = await C.parentOf(`${RUST}#22`);
  assert.deepStrictEqual([fell.source, fell.label, fell.fallback], ["", "main", true]);
  assert.match(fell.title, /base branch gone has no open PR/);
  assert.strictEqual(await C.parentOf(""), null);
  assert.strictEqual(C.labelOf(null), "main");
});

test("the Test-Server-Override line is read from the description's last code block", () => {
  const body = "```\nTest-Server-Override: aws/a#1\n```\ntext\n```\nTest-Server-Override: aws/b#2, aws/c#3\n```\n";
  assert.deepStrictEqual(C.overridesOf(body), [{ repo: "aws/b", n: 2 }, { repo: "aws/c", n: 3 }]);
  assert.deepStrictEqual(C.overridesOf("no blocks"), []);
});

test("a commons PR is about the PRs its Test-Server-Override line names, or all of the code when it names none", async () => {
  assert.deepStrictEqual([...await C.scopeFor("#5")], ["MPL|rust"]);
  assert.strictEqual((await C.scopeFor("#6")).size, C.IMPLEMENTATIONS.length);
  assert.strictEqual(await C.scopeFor(""), null);
});

// ---------- the checks and the grid ----------
test("a library's block leaves out a row that applies to none of its code", () => {
  const rows = lib => C.rowsOf(lib).map(r => r.id);
  assert.ok(rows("ESDK").includes("proofs") && rows("ESDK").includes("conformance"));
  // DB-ESDK is built from Dafny: Dafny proves it and its API is generated from the Smithy model.
  assert.ok(rows("DB-ESDK").includes("proofs") && rows("DB-ESDK").includes("conformance"));
  assert.ok(!rows("Primitives").includes("duvet") && !rows("Primitives").includes("reach"));
  assert.ok(rows("S3EC").includes("tests") && !rows("S3EC").includes("proofs") && !rows("S3EC").includes("conformance"));
});

test("a cell with no results says not shown yet when a workflow the dashboard doesn't read runs its check", () => {
  const summaries = { coverage: { cells: () => ({ lines: { state: "none", text: "", title: "not set up" }, branches: { state: "none", text: "" } }) } };
  const lines = C.cellOf(summaries, { coverage: {} }, "S3EC", "python", C.ROW.lines);
  assert.strictEqual(lines.state, "unread");
  assert.strictEqual(lines.url, "https://github.com/aws/amazon-s3-encryption-client-python/blob/HEAD/.github/workflows/python-integ.yml");
  assert.match(lines.title, /^python-integ\.yml in amazon-s3-encryption-client-python runs this check/);
  // No workflow measures its branches, so nothing checks them.
  assert.strictEqual(C.cellOf(summaries, { coverage: {} }, "S3EC", "python", C.ROW.branches).state, "none");
  // A cell with results keeps them.
  const pass = { coverage: { cells: () => ({ lines: { state: "pass", text: "100%" } }) } };
  assert.strictEqual(C.cellOf(pass, { coverage: {} }, "S3EC", "python", C.ROW.lines).state, "pass");
  // Dafny proofs are read, so their workflow never makes a cell "not shown yet".
  assert.strictEqual(C.unreadOf(C.implementationOf("MPL", "java"), "proofs"), null);
  assert.match(C.unreadNoteHtml("S3EC", "python", "lines"), /python-integ\.yml ↗<\/a> in amazon-s3-encryption-client-python runs this check/);
  assert.strictEqual(C.unreadNoteHtml("S3EC", "go", "lines"), "");
});

test("the legend names the new states, and a PR's cell that matches its parent's is faded", () => {
  assert.match(C.legendHtml(new Set(["unread", "none", "review", "deferred", "gen"])),
    /generated<\/span><span>[^]*to review<\/span>[^]*deferred, passes<\/span>[^]*not shown yet<\/span>[^]*no check</);
  const unread = { state: "unread", text: "" };
  assert.deepStrictEqual(C.versusMain(unread, unread, C.ROW.duvet, "#179").sub, "same as #179");
  assert.strictEqual(C.versusMain({ state: "review", text: "1 to review" }, { state: "pass", text: "pass" }, C.ROW.conformance, "#179").sub, "#179: all good");
});

test("a language the library has no code in is empty, and a summary that has not answered is loading", () => {
  const summaries = { tests: { cells: (data, lang) => (data.ready && lang === "rust" ? { tests: { state: "pass", text: "9 passed" } } : {}) } };
  const ready = { tests: { ready: true } };
  assert.deepStrictEqual(C.cellOf(summaries, ready, "DB-ESDK", "c", C.ROW.tests), { state: "empty" });
  assert.strictEqual(C.cellOf(summaries, {}, "DB-ESDK", "rust", C.ROW.tests).state, "load");
  assert.strictEqual(C.cellOf(summaries, ready, "DB-ESDK", "rust", C.ROW.tests).text, "9 passed");
});

test("the newest check run of each name counts, and the PR's line says how many failed", () => {
  const run = (id, name, status, conclusion) => ({ id, name, status, conclusion });
  const ci = C.ciOf([run(1, "Build", "completed", "failure"), run(2, "Build", "completed", "success"), run(3, "Lint", "completed", "failure"),
    run(4, "Fuzz", "in_progress", null)]);
  assert.deepStrictEqual([ci.failed.map(c => c.name), ci.running, ci.total], [["Lint"], 1, 3]);
  assert.deepStrictEqual(C.ciLine([{ name: "rust#1", ci }]), { good: false, text: "✗ 1 check failed", sub: "", title: "rust#1: Lint" });
  assert.deepStrictEqual(C.ciLine([{ name: "commons#2", ci: C.ciOf([]) }, { name: "rust#1", ci }]).sub, "in 1 PR");
  assert.strictEqual(C.ciLine([{ name: "rust#1", ci: C.ciOf([run(1, "Build", "completed", "success")]) }]).text, "✓ All 1 checks pass");
});

test("every grid has a column head per language, a block per library and room for a second line", () => {
  const cell = state => ({ cell: { state, text: state === "pass" ? "9 passed" : "" } });
  const blocks = [{ lib: "MPL", rows: [{ label: "Test servers", lines: 2, cells: [cell("pass"), cell("load")] },
    { heading: "Keyrings", depth: 1 }, { label: "raw-aes", depth: 1, cells: [cell("pass"), cell("empty")] }] }];
  const named = C.gridHtml({ langs: ["java", "rust"], blocks });
  assert.match(named, /<th data-pick-lang="java" title="Show only java">java<\/th>/);
  assert.match(named, /<th class="group" colspan="3" data-pick-lib="MPL" title="Show only MPL">MPL<\/th>/);
  assert.match(named, /<tr class="two"><th class="d1">Test servers<\/th>/);
  assert.match(named, /<th class="heading d2" colspan="3">Keyrings<\/th>/);
  assert.match(named, /<th class="d2">raw-aes<\/th>/);
  // A cell with no code gets no attributes, so a click on it does nothing.
  assert.match(named, /<td ><span class="cell v-empty">no code<\/span><\/td>/);
  assert.match(named, /<td data-lib="MPL" data-lang="java" ><span class="cell v-pass">9 passed<\/span><\/td>/);
  // While every cell loads, the legend is there with no names in it.
  assert.match(C.gridHtml({ langs: ["rust"], blocks: [{ lib: "MPL", rows: [{ label: "x", cells: [cell("load")] }] }] }), /<div class="legend"><\/div>$/);
  // With the Library box on MPL, the block has no name and its rows are not indented.
  const unnamed = C.gridHtml({ langs: ["rust"], lang: "rust", named: false, blocks });
  assert.doesNotMatch(unnamed, /class="group"/);
  assert.match(unnamed, /<th class="d0">Test servers<\/th>/);
  assert.match(unnamed, /<th data-pick-lang="" class="on" title="Show every language">rust<\/th>/);
  // A mark puts a ⚠ after the language's name, with its words as the tooltip.
  const marked = C.gridHtml({ langs: ["java", "rust"], blocks, marks: { java: "not main" } });
  assert.match(marked, /<th data-pick-lang="java" title="Show only java">java <span class="mark" title="not main">⚠\uFE0E<\/span><\/th>/);
  assert.match(marked, /<th data-pick-lang="rust" title="Show only rust">rust<\/th>/);
});

test("CI on a commit is done only when every workflow run finished and the repository's CI workflow has run", () => {
  const r = (name, status) => ({ name, status });
  // rust#210: the coverage report workflows finished, and CI waits in its queue.
  assert.deepStrictEqual(C.ciDone([r("Library Rust Coverage Report", "completed"), r("CI", "queued")], C.REPO_RUST), { done: false, waiting: 1, never: "" });
  // CI has no run on the commit yet.
  assert.deepStrictEqual(C.ciDone([r("Library Rust Coverage Report", "completed")], C.REPO_RUST), { done: false, waiting: 1, never: "" });
  assert.deepStrictEqual(C.ciDone([r("CI", "completed"), r("Duvet Report", "completed")], C.REPO_RUST), { done: true, waiting: 0, never: "" });
  // A repository with no CI workflow named is done when its runs are.
  assert.deepStrictEqual(C.ciDone([r("Build", "completed")], "o/other"), { done: true, waiting: 0, never: "" });
  assert.deepStrictEqual(C.ciDone([r("Build", "in_progress"), r("Lint", "pending")], "o/other"), { done: false, waiting: 2, never: "" });
});

test("CI that will never run on a commit says why, once the commit's runs have settled", () => {
  const now = Date.parse("2026-12-15T21:40:00Z");
  const r = (name, conclusion, at = "2026-12-15T21:18:00Z") => ({ name, status: "completed", conclusion, updated_at: at });
  // java#37: GitHub couldn't load ci.yml, which called a commons branch that was deleted.
  assert.match(C.ciDone([r(".github/workflows/ci.yml", "failure"), r("license-headers", "success")], "aws/aws-crypto-tools-java", now).never,
    /couldn't load \.github\/workflows\/ci\.yml/);
  // A branch made before main had the CI workflow.
  assert.match(C.ciDone([r("license-headers", "success")], "aws/aws-crypto-tools-java", now).never, /older than its CI workflow/);
  // Runs that finished a minute ago may still be joined by CI's.
  assert.strictEqual(C.ciDone([r("license-headers", "success", "2026-12-15T21:39:00Z")], "aws/aws-crypto-tools-java", now).never, "");
  // The cell keeps its state and says why in its tooltip; All checks' side column says so too.
  const none = { state: "none", text: "", title: "not set up" };
  const never = new Map([["aws/aws-crypto-tools-java", { done: false, waiting: 1, never: "CI didn't run", url: "u" }]]);
  assert.deepStrictEqual(C.whileCi(none, C.implementationOf("MPL", "java-native"), never), { ...none, title: "CI didn't run" });
});

test("a cell with no results says CI running until the PR's CI is done", () => {
  const impl = C.implementationOf("MPL", "rust");
  const none = { state: "none", text: "", title: "not set up" };
  const waiting = new Map([[C.REPO_RUST, { done: false, waiting: 2, url: "u" }]]);
  assert.deepStrictEqual(C.whileCi(none, impl, waiting), { state: "ci", text: "", title: "CI on this PR is still running: 2 workflows not finished" });
  assert.strictEqual(C.whileCi(none, impl, new Map([[C.REPO_RUST, { done: true, waiting: 0 }]])), none);
  // On main, for code outside the PR's repositories, and for a cell with results, nothing changes.
  assert.strictEqual(C.whileCi(none, impl, null), none);
  assert.strictEqual(C.whileCi(none, C.implementationOf("MPL", "go"), waiting), none);
  const pass = { state: "pass", text: "9 passed" };
  assert.strictEqual(C.whileCi(pass, impl, waiting), pass);
  assert.match(C.cellHtml(C.whileCi(none, impl, waiting)), /class="cell v-ci"[^>]*>CI running</);
  assert.match(C.legendHtml(new Set(["ci"])), /<i class="v-ci"><\/i>CI running/);
  // prCellOf does it for All checks.
  const summaries = { s: { cells: () => ({ duvet: none }) } };
  const row = { ...C.ROW.duvet, summary: "s" }, scope = { changed: new Set(["MPL|rust"]), tested: new Set(), all: new Set(["MPL|rust"]) };
  assert.strictEqual(C.prCellOf(summaries, { s: {} }, { s: {} }, "MPL", "rust", row, scope, waiting).state, "ci");
  assert.strictEqual(C.prCellOf(summaries, { s: {} }, { s: {} }, "MPL", "rust", row, scope).state, "none");
});

test("counts leave out their zeros, and the toggle's buttons are Changed in this PR and All code", () => {
  assert.strictEqual(C.countsText([[83, "passed"], [0, "failed"], [5, "skipped"]]), "83 passed · 5 skipped");
  assert.match(C.allToggleHtml(false), />Changed in this PR<\/button><button data-toggle="all" data-want="1">All code</);
});

test("every summary's 'not set up' cell says 'CI running' while the PR's CI runs, on every page", async () => {
  // PR 7's head has one workflow run with no status yet, and no run of the repository's CI workflow.
  let calls = 0;
  const inner = { lib: "MPL" }, once = Promise.resolve(inner);
  C.summaries.fake = { load: () => { calls++; return once; }, cells: () => ({ duvet: { state: "none", text: "" } }), other: 1 };
  const S = C.summaries.fake;
  const first = S.load("MPL", `${RUST}#7`), second = S.load("MPL", `${RUST}#7`);
  assert.strictEqual(first, second, "the same promise from the summary stays the same promise");
  let updated = null;
  const data = await S.load("MPL", `${RUST}#7`, d => { updated = d; });
  await new Promise(r => setTimeout(r, 0));
  assert.strictEqual(S.cells(data, "rust").duvet.state, "ci");
  assert.strictEqual(updated, data, "a page that reads only onUpdate gets the same data");
  // On main nothing changes, and the summary's other parts are still there.
  const main = await S.load("MPL", "");
  assert.strictEqual(main, inner);
  assert.strictEqual(S.cells(main, "rust").duvet.state, "none");
  assert.strictEqual(S.other, 1);
  assert.strictEqual(calls, 4);
  delete C.summaries.fake;
});

test("a test server cell whose count of tests changed differs from its parent's, and says by how many", () => {
  const was = { state: "pass", text: "1,211 passed" };
  const now = C.versusMain({ state: "pass", text: "1,331 passed" }, was, C.ROW.tests);
  assert.ok(!now.same);
  assert.strictEqual(now.sub, "120 more than main");
  assert.strictEqual(C.versusMain({ state: "pass", text: "1,200 passed" }, was, C.ROW.tests).sub, "11 fewer than main");
  // A fuzz family's count of values is not compared.
  assert.ok(C.versusMain({ state: "pass", text: "12 passed" }, { state: "pass", text: "10 passed" }, C.ROW.fuzz).same);
});

test("a commons PR leaves out the PRs its Test-Server-Override line names that are merged or closed", async () => {
  Object.assign(REPLIES, {
    [`repos/${C.COMMONS_REPO}/pulls/8`]: { body: "```\nTest-Server-Override: aws/aws-crypto-tools-rust#1, aws/aws-crypto-tools-rust#30, aws/aws-crypto-tools-rust#31\n```\n" },
    [`repos/${RUST}/pulls/30`]: { ...pr(30), state: "closed", merged_at: "2026-12-15T00:00:00Z" },
    [`repos/${RUST}/pulls/31`]: { ...pr(31), state: "closed", merged_at: null },
  });
  assert.deepStrictEqual((await C.prsFor("#8")).map(p => `${p.repo}#${p.n}`), [`${C.COMMONS_REPO}#8`, `${RUST}#1`]);
  assert.deepStrictEqual((await C.staleOverridesFor("#8")).map(p => p.n), [30, 31]);
  assert.deepStrictEqual(await C.staleOverridesFor(`${RUST}#1`), []);
});

test("a block named after a component has no library pick", () => {
  const h = C.gridHtml({ langs: ["go"], blocks: [{ lib: "AWS KMS keyring", pick: false, rows: [] }, { lib: "MPL", rows: [] }] });
  assert.match(h, /<th class="group" colspan="2">AWS KMS keyring<\/th>/);
  assert.match(h, /<th class="group" colspan="2" data-pick-lib="MPL" title="Show only MPL">MPL<\/th>/);
});

test("addedCode: a line that starts with * is code outside a block comment, and a line inside one is a comment", () => {
  const patch = ["@@ -1,1 +1,8 @@", " let x = a", "+        * self.factor;", "+/* a block", "+ * inside", "+   still inside */", "+let y = 1; // after", "+// only a comment", "+"].join("\n");
  assert.deepStrictEqual([...C.addedCode(patch)], [2, 6]);
  // A hunk that starts inside a block it doesn't show: a */ closes before any /* opens.
  assert.deepStrictEqual([...C.addedCode(["@@ -5,1 +5,3 @@", "+ * the rest of a doc", "+ */", "+fn a() {}"].join("\n"))], [7]);
});

test("addedCode: a /* inside a string opens no block", () => {
  assert.deepStrictEqual([...C.addedCode(["@@ -1,0 +1,3 @@", '+let g = "src/**/*.rs";', '+let u = "http://x/*";', "+let a = 1;"].join("\n"))], [1, 2, 3]);
});

test("addedCode: in a .rs file, use, const, attributes, struct bodies, impl heads and closers aren't code", () => {
  const patch = ["@@ -1,0 +1,16 @@", "+use std::{", "+    a,", "+};", "+const N: usize = 2;", "+pub(crate) const M: u8 =", "+    3;",
    "+pub struct S {", "+    x: Option<u8>,", "+}", "+#[derive(Clone)]", "+impl Cmm for S {", "+    fn f(&self) -> u8 {", "+        self.x.unwrap_or(1)", "+    }", "+}", "+let b = 2;"].join("\n");
  assert.deepStrictEqual([...C.addedCode(patch, "src/a.rs")], [12, 13, 16]);
  // An enum body with a variant's own braces ends at its last closing brace, not its first.
  const en = ["@@ -1,0 +1,5 @@", "+enum E {", "+    A { x: u8 },", "+    B,", "+}", "+let c = 3;"].join("\n");
  assert.deepStrictEqual([...C.addedCode(en, "a.rs")], [5]);
  // In any other file the same lines count as code, except lines of only brackets.
  assert.strictEqual(C.addedCode(patch, "A.java").size, 12);
});

test("addedCode and codeLines: a const fn's body and an inline mod's body are code; a const line and \"&[\" aren't", () => {
  const lines = ["const X: u8 = 1;", "pub const fn id(&self) -> u16 {", "    match self { _ => 1 }", "}", "mod h {", "    pub fn f() { g() }", "}",
    "use a::b;", "fn z() {", "    x(&[", "        1,", "    ]);", "}"];
  assert.deepStrictEqual([...C.codeLines(lines.join("\n"), "a.rs")], [2, 3, 6, 9, 10, 11]);
  assert.deepStrictEqual([...C.addedCode(["@@ -1,0 +1,13 @@", ...lines.map(l => "+" + l)].join("\n"), "a.rs")], [2, 3, 6, 9, 10, 11]);
});

test("codeLines: an annotation like @Test, a one-line block comment and a comment that opens at a line's end", () => {
  const java = ["@Test", "void a() {", "  /* one line */", "  x();", "  y(); /* opens", "  still a comment */", "  z();", "}"];
  assert.deepStrictEqual([...C.codeLines(java.join("\n"), "A.java")], [2, 4, 5, 7]);
});

test("runFrom names the PR a run built a language from, only for that language, repository and an unbuilt note", () => {
  const R = "aws/aws-crypto-tools-rust", J = "aws/aws-crypto-tools-java";
  const links = (u, built = { rust: { pr: `${R}#179` } }) => ({ runs: { MPL: { built, from: { rust: "rust#179", java: "java#1" } } }, unmeasured: [u] });
  const note = { kind: "unbuilt", pr: `${R}#180`, lang: "rust", langs: ["rust"] };
  assert.strictEqual(C.runFrom(links(note), "MPL", "rust"), "rust#179");
  assert.strictEqual(C.runFrom(links(note, { rust: { pr: `${R}#179` }, java: { pr: `${R}#179` } }), "MPL", "java"), "");
  assert.strictEqual(C.runFrom(links({ ...note, pr: `${J}#2` }), "MPL", "rust"), "");
  assert.strictEqual(C.runFrom(links({ ...note, kind: "read" }), "MPL", "rust"), "");
});

test("the rust implementation names its CI's test server run", () => {
  for (const lib of ["ESDK", "MPL"]) assert.strictEqual(C.IMPLEMENTATIONS.find(i => i.lib === lib && i.lang === "rust").testServerRun, "ci.yml", lib);
});

test("a check page takes the dashboard page's theme, and follows it when it changes", () => {
  const attr = () => { const a = {}; return { getAttribute: k => a[k] ?? null, setAttribute: (k, v) => { a[k] = v; } }; };
  const top = { document: { documentElement: attr() } }, doc = { documentElement: attr() };
  top.document.documentElement.setAttribute("data-theme", "light");
  const watched = [];
  global.MutationObserver = class { constructor(f) { this.f = f; watched.push(this); } observe() {} };
  assert.strictEqual(C.followTheme(doc, top), true);
  assert.strictEqual(doc.documentElement.getAttribute("data-theme"), "light");
  top.document.documentElement.setAttribute("data-theme", "dark");
  watched[0].f();
  assert.strictEqual(doc.documentElement.getAttribute("data-theme"), "dark");
  delete global.MutationObserver;
  // A page that isn't a frame, or a frame of another site, keeps its own.
  assert.strictEqual(C.followTheme(doc, null), false);
  assert.strictEqual(C.followTheme(doc, { get document() { throw new Error("cross-origin"); } }), false);
});

test("a test server of a language no entry names yet, and an artifact of a library's folder no entry lists, show under their raw names", () => {
  const n = C.IMPLEMENTATIONS.length;
  const entries = [{ language: "rust", serverLocation: { url: "https://github.com/aws/aws-crypto-tools-rust.git" } },
    { language: "kotlin", serverLocation: { url: "https://github.com/aws/aws-crypto-tools-kotlin.git" } }];
  try {
    assert.deepStrictEqual(C.discoverLanguages("MPL", entries), ["kotlin"]);
    assert.deepStrictEqual(C.implementationOf("MPL", "kotlin"), { lib: "MPL", lang: "kotlin", repo: "aws/aws-crypto-tools-kotlin", coverage: [], mutation: [], reach: [], discovered: true });
    assert.ok(C.LANGUAGES.includes("kotlin"));
    assert.deepStrictEqual(C.discoverLanguages("MPL", entries), [], "found once");
    const prim = C.implementationOf("Primitives", "rust");
    // A component's mutation run, like the MPL's AWS KMS keyring's, is not the library's.
    assert.deepStrictEqual(C.discoverArtifacts(prim, ["mutation-results-prim", "duvet-test-reach-prim-rust", "mutation-results-mpl-aws-kms-keyring", "local-coverage-prim-extra"]),
      ["duvet-test-reach-prim-rust"]);
    assert.ok(prim.reach.includes("duvet-test-reach-prim-rust"));
  } finally {
    C.IMPLEMENTATIONS.splice(C.IMPLEMENTATIONS.findIndex(i => i.lang === "kotlin"), 1);
    C.LANGUAGES.splice(C.LANGUAGES.indexOf("kotlin"), 1);
    const prim = C.implementationOf("Primitives", "rust");
    prim.reach.splice(prim.reach.indexOf("duvet-test-reach-prim-rust"), 1);
    delete prim.discoveredArtifacts;
    assert.strictEqual(C.IMPLEMENTATIONS.length, n);
  }
});

test("before a summary reads an implementation's artifacts, it takes in the ones CI uploaded that the list lacks", async () => {
  const repo = "aws/discover-test";
  REPLIES[`repos/${repo}/actions/artifacts?per_page=100`] = { artifacts: [artifact("mutation-results-mpl"),
    { ...artifact("smithy-conformance-mpl"), expired: true }] };
  const impl = { lib: "MPL", lang: "rust", repo, dirs: ["mpl/"], mutation: [], reach: [], conformance: [] };
  await C.discoverFor(impl, "");
  assert.deepStrictEqual([impl.mutation, impl.reach, impl.conformance], [["mutation-results-mpl"], [], []]);
  // A repository whose artifacts can't be read keeps its lists.
  const unread = { ...impl, repo: "aws/unread", mutation: [] };
  await C.discoverFor(unread, "");
  assert.deepStrictEqual(unread.mutation, []);
});

test("on main, each language's name in the grid says how many of its checks pass, of the cells that pass or need a look", () => {
  const cell = state => ({ cell: { state, text: state } });
  const blocks = [{ lib: "MPL", rows: [{ label: "Line coverage", cells: [cell("pass"), cell("fail")] }, { heading: "x" }, { label: "Mutation", cells: [cell("part"), cell("load")] }] },
    { lib: "ESDK", rows: [{ label: "Duvet", cells: [cell("gen"), cell("none")] }] }];
  const h = C.gridHtml({ langs: ["java", "rust"], blocks, scores: true });
  assert.match(h, /<th data-pick-lang="java" title="Show only java">java<span class="score">2 of 3 pass<\/span><\/th>/);
  assert.match(h, /<th data-pick-lang="rust" title="Show only rust">rust<span class="score">0 of 1 pass<\/span><\/th>/);
  assert.ok(!C.gridHtml({ langs: ["java", "rust"], blocks }).includes('class="score"'));
});

test("each spec repository is listed once, from the libraries that keep their spec in one", () => {
  const C = require("./checks.js");
  assert.deepStrictEqual(C.SPEC_REPOS, ["awslabs/aws-encryption-sdk-specification"]);
  assert.strictEqual(C.LIBRARY["DB-ESDK"].specRepo, undefined);
});

test("a test server folder in commons that LIBRARIES doesn't name, or names with no product, becomes that library's test server", async () => {
  const main = `repos/${C.COMMONS_REPO}/contents?ref=main`, config = d => `repos/${C.COMMONS_REPO}/contents/${d}/test-server/config/server-config.json?ref=main`;
  Object.assign(REPLIES, { [main]: ["esdk", "mpl", "s3ec", "kms-proxy", "dashboard", ".github"].map(name => ({ name, type: "dir" })),
    [config("s3ec")]: {}, [config("kms-proxy")]: {} });
  const ghRaw = global.ghRaw;
  global.ghRaw = async (repo, path) => {
    if (path === "kms-proxy/test-server/config/server-config.json") return JSON.stringify({ entries: [{ language: "go", serverLocation: { url: "https://github.com/aws/kms-proxy-go" } }] });
    throw new Error("no file " + path);
  };
  try {
    await C.productsReady("");
    // S3EC is named with no product: its folder spelled the same, lower case, is its test server.
    assert.strictEqual(C.LIBRARY.S3EC.product, "s3ec");
    // A folder no library names is a library of its own, with its languages from its server-config.json.
    assert.deepStrictEqual([C.LIBRARY["KMS-PROXY"].product, C.implementationsOf("KMS-PROXY").map(i => [i.lang, i.repo])],
      ["kms-proxy", [["go", "aws/kms-proxy-go"]]]);
    // A folder with no server-config.json, like dashboard, is no test server.
    assert.ok(!C.LIBRARY.DASHBOARD);
  } finally {
    global.ghRaw = ghRaw;
    for (const k of [main, config("s3ec"), config("kms-proxy")]) delete REPLIES[k];
  }
});
