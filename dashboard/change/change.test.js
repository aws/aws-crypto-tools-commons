// Run with: node --test dashboard/change/change.test.js
// Tests, on small changes made by hand: how a change's CI data is joined up (links.js), what is wrong with it and
// where (problems.js), what each kind of thing is related to and the two views' models (things.js), the Ask Kiro
// prompt (ask.js), the web page's HTML (view.js), and how read.js reads a change from a stand-in GitHub.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const C = require("../checks.js");
const L = require("./links.js");
const P = require("./problems.js");
const T = require("./things.js");
const A = require("./ask.js");
const V = require("./view.js");

const COMMONS = "aws/aws-crypto-tools-commons", RUST = "aws/aws-crypto-tools-rust", MPL = "aws/aws-cryptographic-material-providers-library";
const SPEC = "framework/multi-keyring.md";
const Q1 = "On keyring initialization, a keyring MUST define at least one of the following:";
const Q2 = "If the generator keyring fails OnEncrypt, this OnEncrypt MUST also fail.";
const Q3 = "Users SHOULD examine the keyrings they include.";
const Q4 = "The keyring MUST call each child keyring.";

// A commons test file: two tests that cite Q1 and Q2, a helper method between them, and a contract test.
const TEST_FILE = "mpl/test-server/tests/src/test/java/a/MultiKeyringTest.java";
const SOURCE = [
  "package a;",                                                      // 1
  "/** The class's tests. */",                                       // 2
  "@KeyringFeature({\"multi\", \"raw-aes\"})",                       // 3
  "public class MultiKeyringTest implements KeyringContract {",     // 4
  "    @KeyringTest(",                                                // 5
  "        name = \"[multi] a keyring must be defined {0}\")",        // 6
  "    void mustBeDefined(Mpl mpl) {",                                // 7
  `        //= spec/${SPEC}#inputs`,                                  // 8
  "        //= type=test",                                            // 9
  `        //# ${Q1}`,                                                // 10
  "        if (x) { y(\"}\"); }",                                     // 11
  "    }",                                                            // 12
  "    private static int helper() {",                                // 13
  "        return 1;",                                                // 14
  "    }",                                                            // 15
  "    @KeyringTest",                                                 // 16
  "    void failsWhenGeneratorFails(Mpl mpl) {",                      // 17
  `        //= spec/${SPEC}#onencrypt`,                               // 18
  "        //= type=test",                                            // 19
  `        //# ${Q2}`,                                                // 20
  "    }",                                                            // 21
  "}",                                                                // 22
].join("\n");
const CONTRACT = ["public interface KeyringContract {", "    @KeyringTest", "    default void encryptsAndDecrypts(Mpl mpl) {", "    }", "}"].join("\n");
const added = text => "@@ -0,0 +1," + text.split("\n").length + " @@\n" + text.split("\n").map(l => "+" + l).join("\n");

const req = (sec, q, ann, lvl = "MUST") => ({ sec, lvl, q, ann });
const pr = (repo, n, more = {}) => ({ repo, n, title: `t${n}`, url: `https://github.com/${repo}/pull/${n}`, state: "open", draft: false, mergeableState: "clean", review: "",
  base: "main", head: `h${n}`, sha: `s${n}`, defaultBranch: "main", waitsOn: null, files: [], findings: null,
  ci: { failed: [], required: [{ name: "all-required", conclusion: "SUCCESS" }], running: 0, total: 3 }, wait: { done: true, waiting: 0, never: "" }, ...more });
const run = cases => ({ state: "done", url: "u", repo: COMMONS, sha: "s101", langs: ["(none)", "go", "java", "rust"], cases,
  bugCatalog: { "go-bug": { description: "Go does it wrong." } }, built: [{ lang: "rust", repo: RUST, ref: "h211", commit: "s211" }],
  servers: [{ language: "go", repo: MPL, bugPath: "test-server/mpl/go-v1-server/bug-config.json", bugs: ["go-bug"], unsupported: [] },
    { language: "rust", repo: RUST, bugPath: "mpl/test-server/bug-config.json", bugs: [], unsupported: [] }] });
const CASES = () => [
  { c: "MultiKeyringTest", n: "[multi] a keyring must be defined", r: [[0, 0, 0, 0, 0], [0, 0, 1, 0, 0], [0, 0, 1, 0, 0], [1, 0, 0, 0, 0]], why: {}, err: {} },
  { c: "MultiKeyringTest", n: "[multi, raw-aes] failsWhenGeneratorFails", r: [[0, 0, 0, 0, 0], [0, 0, 0, 0, 1], [0, 1, 0, 0, 0], [3, 0, 0, 0, 1]],
    why: { "KNOWN BUG go-bug": { go: 1, rust: 1 } }, err: { java: "expected a failure" } },
  { c: "MultiKeyringTest", n: "[multi, raw-aes] encryptsAndDecrypts", r: [[0, 0, 0, 0, 0], [1, 0, 0, 0, 0], [1, 0, 0, 0, 0], [1, 0, 0, 0, 0]], why: {}, err: {} },
];
// The Rust report cites Q1, Q2 and Q4; the Dafny one cites Q1 only, and has Q2 and Q4 with no annotation. Q3 and Q4
// are rules no test of the change cites.
function inputs(over = {}) {
  return {
    source: "#101",
    prs: [pr(COMMONS, 101, { files: [{ path: TEST_FILE, status: "added", patch: added(SOURCE) }] }),
      pr(RUST, 211, { findings: over.findings || [], files: over.rustFiles || [{ path: "mpl/src/keyring/multi_keyring.rs", status: "modified", patch: "@@ -10,2 +10,3 @@\n line\n+new\n line" }] }),
      ...(over.prs || [])],
    stale: over.stale || [],
    codebases: [
      { key: "MPL|rust", label: "rust", lib: "MPL", langs: ["rust"], repo: RUST, dir: "mpl", from: "pr", state: "done", ref: "s211", reach: over.reach || null,
        specs: { [SPEC]: { title: "Multi-Keyring", reqs: [req("inputs", Q1, [["C", "src/keyring/multi_keyring.rs", 10, ""]]),
          req("onencrypt", Q2, [["C", "src/keyring/multi_keyring.rs", 30, ""]]), req("security", Q3, [["E", "src/keyring/multi_keyring.rs", 2, "advice"]], "SHOULD"),
          req("onencrypt", Q4, [["C", "src/keyring/multi_keyring.rs", 50, ""]])] } } },
      { key: `MPL|${MPL}|dafny`, label: "dafny", lib: "MPL", langs: ["go", "java"], repo: MPL, dir: "", from: "pr", state: "done", ref: "m1",
        specs: { [SPEC]: { title: "Multi-Keyring", reqs: [req("inputs", over.dafnyQ1 || Q1, [["C", over.dafnyFile || "src/Multi.dfy", 5, ""]]),
          ...(over.dafnyQ2 === false ? [] : [req("onencrypt", Q2, [])]), req("onencrypt", Q4, [])] } } },
      ...(over.codebases || []),
    ],
    runs: { MPL: over.run || run(over.cases || CASES()) },
    sources: [{ repo: COMMONS, sha: "s101", path: TEST_FILE, text: SOURCE }, { repo: COMMONS, sha: "s101", path: "mpl/test-server/tests/src/test/java/a/KeyringContract.java", text: CONTRACT }],
    fuzz: {}, coverage: over.coverage || {},
  };
}
const build = over => L.build(inputs(over));
const ruleOf = (links, q) => links.rules.find(r => r.quote === q);
const testNamed = (links, method) => links.tests.find(t => t.method === method);
const texts = (links, ps) => P.groupsOf(ps).flatMap(g => P.linesOf(g.problems, links).map(l => `${g.id}: ${l.text}`));
const all = over => { const links = build(over); return { links, ps: P.problemsOf(links) }; };

// ---------- links.js ----------
test("a test's name comes from its annotation, over lines; it ends where its body's brackets close", () => {
  const ts = L.testsInSource(SOURCE);
  assert.deepStrictEqual(ts.map(t => [t.method, t.name, t.line, t.start, t.end]),
    [["mustBeDefined", "[multi] a keyring must be defined {0}", 5, 7, 12], ["failsWhenGeneratorFails", "[multi, raw-aes] failsWhenGeneratorFails", 16, 17, 21]]);
  assert.deepStrictEqual(ts[0].rules, [{ target: `spec/${SPEC}#inputs`, quote: Q1 }]);
});

test("an edit to a helper between two tests marks neither as the change's; an edit inside a test does", () => {
  const helper = [{ path: TEST_FILE, status: "modified", patch: "@@ -14,1 +14,1 @@\n-        return 0;\n+        return 1;" }];
  const i = inputs();
  i.prs[0].files = helper;
  assert.deepStrictEqual(L.build(i).tests.filter(t => t.added).map(t => t.method), []);
  i.prs[0].files = [{ path: TEST_FILE, status: "modified", patch: "@@ -11,1 +11,1 @@\n-x\n+        if (x) { y(\"}\"); }" }];
  assert.deepStrictEqual(L.build(i).tests.filter(t => t.added).map(t => t.method), ["mustBeDefined"]);
});

test("methods that share one name pattern are one test of several methods, named by them", () => {
  const src = ["class X {", "  @KeyringTest(name = \"[cmc] {0} {1}\")", "  void a(Mpl m) {}", "  @KeyringTest(name = \"[cmc] {0} {1}\")", "  void b(Mpl m) {}", "}"].join("\n");
  assert.deepStrictEqual(L.testsInSource(src).map(t => [t.method, t.label, t.methods]), [["a, b", "[cmc] a and 1 more", 2]]);
});

test("a run's name fits its test's pattern without the last argument, and a contract's test under any features", () => {
  assert.ok(L.namesRun("[hierarchical] key store {0} round trip {1}", "[hierarchical] key store discovery round trip"));
  assert.ok(L.namesRun("encryptsAndDecrypts", "[multi, raw-aes] encryptsAndDecrypts"));
  assert.ok(L.namesRun("noCacheRejectsAHit", "noCacheRejectsAHit()"));
  assert.ok(!L.namesRun("[multi] a keyring must be defined {0}", "[multi] another test"));
});

test("each rule joins its code in each report and the tests that cite it, and a test's runs add up in each language", () => {
  const links = build();
  const r = ruleOf(links, Q1);
  assert.deepStrictEqual(Object.keys(r.code).sort(), [`MPL|${MPL}|dafny`, "MPL|rust"]);
  const t = testNamed(links, "mustBeDefined");
  assert.deepStrictEqual(r.tests, [t.id]);
  assert.deepStrictEqual(Object.fromEntries(Object.entries(t.results).map(([l, x]) => [l, x.state])), { go: "unsupported", java: "unsupported", rust: "pass" });
  const f = testNamed(links, "failsWhenGeneratorFails");
  // 3 runs pass in rust and 1 skips for a known bug: neither word alone is true, so the counts are kept.
  assert.deepStrictEqual([f.results.rust.state, f.results.rust.pass, f.results.rust.runs, f.results.rust.bugRuns], ["mixed", 3, 4, { "go-bug": 1 }]);
  assert.strictEqual(P.runWords(f.results.rust), "3 of 4 runs pass, 1 skip for go-bug");
  assert.strictEqual(P.runWords(testNamed(links, "mustBeDefined").results.rust), "passes");
  assert.deepStrictEqual([f.results.go.state, f.results.go.ran, f.results.java.state, f.results.java.message], ["bug", false, "fail", "expected a failure"]);
  assert.strictEqual(testNamed(links, "encryptsAndDecrypts").cls, "MultiKeyringTest");
});

test("the MPL's and the ESDK's rust reports are two codebases, whatever their labels", () => {
  const other = { key: "ESDK|rust", label: "rust", lib: "ESDK", langs: ["rust"], repo: RUST, dir: "esdk", from: "pr", state: "done", ref: "s211",
    specs: { "client-apis/encrypt.md": { title: "Encrypt", reqs: [req("behavior", "Encrypt MUST serialize.", [["C", "src/e.rs", 1, ""]])] } } };
  const links = build({ codebases: [other] });
  assert.deepStrictEqual([L.get(links, "codebase", "MPL|rust").lib, L.get(links, "codebase", "ESDK|rust").lib], ["MPL", "ESDK"]);
  const v = T.viewOf(links, P.problemsOf(links), "library", "MPL|rust");
  assert.deepStrictEqual(v.sections.find(s => s.id === "components").shown.concat(v.sections.find(s => s.id === "components").more ? v.sections.find(s => s.id === "components").more.items : []).map(i => i.text), ["Multi-Keyring"]);
});

test("one rule worded a little differently in two reports is one rule, and a report without it doesn't have it", () => {
  const links = build({ dafnyQ1: Q1.replace(/:$/, ""), dafnyQ2: false });
  assert.strictEqual(links.rules.filter(r => r.section === "inputs").length, 1);
  assert.deepStrictEqual(ruleOf(links, Q2).inReport, ["MPL|rust"]);
});

test("a run whose name left an argument unfilled counts for the languages its name ends with", () => {
  const cases = [{ c: "MultiKeyringTest", n: "[multi] a keyring must be defined go-v1->java-v1 {1}", r: [[1, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]], why: {}, err: {} }];
  assert.deepStrictEqual(Object.keys(testNamed(build({ cases }), "mustBeDefined").results).sort(), ["go", "java"]);
});

test("a bug that bug-config.json declares at a PR's head and not its base is one it adds, the other way one it takes out", () => {
  // Read from the files, not the diff: a patch that lists ids on lines of their own says nothing here.
  const rustFiles = [{ path: "mpl/test-server/bug-config.json", status: "modified", patch: "@@ -1 +1,3 @@\n-[]\n+[\n+  \"junk\"\n+]" }];
  const i = inputs({ rustFiles });
  i.configs = [{ lib: "MPL", lang: "rust", repo: RUST, pr: `${RUST}#211`, bugs: { head: ["kept", "new-bug"], base: ["old-bug", "kept"] } }];
  const links = L.build(i);
  assert.ok(!links.bugs.some(x => x.id === "junk"));
  const b = id => links.bugs.find(x => x.id === id) || { added: [], removed: [] };
  assert.deepStrictEqual(b("new-bug").added, [{ pr: `${RUST}#211`, lang: "rust" }]);
  assert.deepStrictEqual(b("old-bug").removed, [{ pr: `${RUST}#211`, lang: "rust" }]);
  assert.deepStrictEqual([b("kept").added, b("kept").removed], [[], []]);
});

test("the change touches the rules its tests cite, and its components are the change's", () => {
  const links = build();
  assert.deepStrictEqual([ruleOf(links, Q1).touched, ruleOf(links, Q4).touched, ruleOf(links, Q4).mine], [true, false, true]);
  assert.ok(links.edited.has("MPL|rust") && !links.edited.has("MPL|go"));
});

test("per-test coverage joins each test to the lines it ran, and each line to its tests", () => {
  const coverage = { MPL: { rows: [{ cls: "MultiKeyringTest", name: "[multi] a keyring must be defined", lang: "rust", repo: RUST, sha: "s211", files: { "mpl/src/k.rs": [4, 5] } }] } };
  const links = build({ coverage });
  const t = testNamed(links, "mustBeDefined");
  assert.deepStrictEqual(t.lines.rust.files, { "mpl/src/k.rs": [4, 5] });
  assert.deepStrictEqual(links.testsOnLine[L.lineId(RUST, "mpl/src/k.rs", 5)], [{ test: t.id, lang: "rust" }]);
});

test("a pair run whose name left an argument unfilled counts its known-bug skips for the language the bug is declared for", () => {
  // go encrypts and the bug skips it; rust encrypts and go decrypts, which passes.
  const cases = [{ c: "MultiKeyringTest", n: "[multi] a keyring must be defined go-v1->rust-v1 {1}", r: [[0, 0, 0, 1, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]],
    why: { "KNOWN BUG go-bug": { go: 1 } }, err: {} },
    { c: "MultiKeyringTest", n: "[multi] a keyring must be defined rust-v1->go-v1 {1}", r: [[1, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]], why: {}, err: {} }];
  const t = testNamed(build({ cases }), "mustBeDefined");
  // rust decrypts in the run that go's bug skips: its run counts, as the other side's skip.
  assert.deepStrictEqual([t.results.go.pass, t.results.go.bug, t.results.go.runs, t.results.rust.pass, t.results.rust.partner, t.results.rust.runs], [1, 1, 2, 1, 1, 2]);
  // go led one run and passed none: it ran the test only as the decrypting side.
  assert.deepStrictEqual([t.results.go.lead, t.results.go.onlyFollows, t.results.rust.onlyFollows], [[0, 1], true, false]);
  assert.strictEqual(P.runWords(t.results.go), "1 of 2 runs pass, 1 skip for go-bug");
  assert.deepStrictEqual(build({ cases }).bugs.find(b => b.id === "go-bug").langs.go, [t.id]);
});

test("a test cites the rules of the model class it checks against, and a unit test of commons never needs a rule", () => {
  const src = ["class ModelTest {", "  @KeyringTest(name = \"[multi] follows the model {0}\")", "  void followsTheModel(Mpl mpl) {", "    Checker.check(new StormModel());", "  }",
    "  @KeyringTest(name = \"[multi] checks nothing {0}\")", "  void checksNothing(Mpl mpl) {", "  }",
    "  static class LocalModel {", `    //= spec/${SPEC}#onencrypt`, "    //= type=test", `    //# ${Q2}`, "  }", "  static class StormModel extends LocalModel {", "  }", "}"].join("\n");
  const [follows, nothing] = L.testsInSource(src);
  assert.deepStrictEqual([follows.rules.map(r => r.quote), nothing.rules], [[Q2], []]);
  // A run of no language server is a unit test of commons, which never cites a rule.
  const i = inputs({ cases: [{ c: "MultiKeyringTest", n: "the saved map of {0} is current", r: [[1, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]], why: {}, err: {} }] });
  i.sources[0].text = SOURCE.replace("@KeyringTest\n    void failsWhenGeneratorFails", "@ParameterizedTest(name = \"the saved map of {0} is current\")\n    void failsWhenGeneratorFails")
    .replace(`        //= spec/${SPEC}#onencrypt\n        //= type=test\n        //# ${Q2}\n`, "");
  i.prs[0].files[0].patch = added(i.sources[0].text);
  const links = L.build(i), t = testNamed(links, "failsWhenGeneratorFails");
  assert.deepStrictEqual([t.unitTest, t.name, P.citesNoRule(t)], [true, "the saved map of … is current", false]);
});

test("a run says what it built each language from: the PR its Override line names, at the commit it built", () => {
  const i = inputs();
  i.prs[1].named = true;
  i.runs.MPL.built = [{ lang: "rust", repo: RUST, ref: "old", commit: "o211" }, { lang: "go", repo: MPL, ref: "m", commit: "m1" }];
  let links = L.build(i);
  assert.deepStrictEqual([links.runs.MPL.from.rust, links.runs.MPL.from.go, links.runs.MPL.built.rust.head], ["rust#211", "main", false]);
  assert.strictEqual(T.viewOf(links, [], "library", "MPL|rust").sections.find(s => s.id === "results").shown[0].sub, "built from rust#211 at o211, not its head s211");
  // A second rust PR of the change that the run didn't build: its tests didn't run, and a bug it declares is no problem.
  i.prs.push(pr(RUST, 212, { files: [{ path: "mpl/test-server/bug-config.json", status: "modified", patch: '@@ -1 +1 @@\n-[]\n+["new-bug"]' }] }));
  i.configs = [{ lib: "MPL", lang: "rust", repo: RUST, pr: `${RUST}#212`, bugs: { head: ["new-bug"], base: [] } }];
  links = L.build(i);
  const ps = P.problemsOf(links);
  assert.ok(texts(links, ps).includes("unmeasured: rust#212 isn't in the commons test server run: rust results are from rust#211"), texts(links, ps).join("\n"));
  assert.ok(!ps.some(p => p.kind === "bug" && p.fields.bug === "new-bug"));
});

test("two PRs of the change that edit the same files must merge one after the other", () => {
  const f = { path: "mpl/src/keyring/multi_keyring.rs", status: "modified", patch: "@@ -1 +1 @@\n-a\n+b" };
  const { links, ps } = all({ prs: [pr(RUST, 212, { files: [f, { path: "mpl/test-server/bug-config.json", status: "modified", patch: "@@ -1 +1 @@\n-a\n+b" }] })] });
  assert.ok(texts(links, ps).includes("merge: rust#211 and rust#212 both edit multi_keyring.rs: merge one, then update the other"), texts(links, ps).join("\n"));
});

test("a read that failed is a line under Not measured; one that problems read leads the first line, one only view 2 reads doesn't", () => {
  const i = inputs();
  i.readErrors = [{ what: "the MPL test sources", why: "GitHub answered 502" }];
  let links = L.build(i), ps = P.problemsOf(links);
  assert.ok(texts(links, ps).includes("unmeasured: Couldn't read the MPL test sources from GitHub (GitHub answered 502)"), texts(links, ps).join("\n"));
  const v = P.verdictOf(ps, links);
  assert.deepStrictEqual([v.ready, v.text, v.sub], [false, "Not ready: 3 to fix, 1 not read", "couldn't read 1 thing, so this isn't the whole list"]);
  // Per-test coverage feeds only view 2: the count stands, and the change still isn't ready.
  i.readErrors = [{ what: "rust#211's per-test coverage", why: "GitHub answered 500", feeds: "views", langs: ["rust"] }];
  i.coverage = { MPL: { rows: [], unread: ["rust"] } };
  links = L.build(i); ps = P.problemsOf(links);
  assert.deepStrictEqual(P.verdictOf(ps, links).text, "Not ready: 3 things to fix");
  // No second line says the rust server wrote no per-test coverage: it couldn't be read.
  assert.ok(!links.unmeasured.some(u => u.kind === "lines"), JSON.stringify(links.unmeasured));
  // A copy that a newer one replaced says nothing.
  i.readErrors = [{ what: "an older report", why: "GitHub answered 500", feeds: "none" }];
  assert.ok(!L.build(i).unmeasured.some(u => u.kind === "read"));
  // With only drafts left and a failed read, the change is not ready.
  const j = inputs({ cases: CASES().slice(2) });
  j.codebases = [];
  for (const p of j.prs) p.draft = true;
  j.readErrors = [{ what: "x", why: "y", feeds: "views" }];
  const l3 = L.build(j);
  assert.strictEqual(P.verdictOf(P.problemsOf(l3), l3).ready, false);
});

test("drafts block, even when every other line is grey: checked, decided or an old gap", () => {
  const j = inputs({ cases: CASES().slice(2) });
  j.codebases = [];
  for (const p of j.prs) p.draft = true;
  j.prs[1].checked = { lines: ["mpl"] };
  const l = L.build(j), ps = P.problemsOf(l);
  assert.ok(ps.some(p => p.kind === "checked"));
  assert.deepStrictEqual(P.verdictOf(ps, l), { ready: false, text: "Ready except: commons#101 and rust#211 are drafts", sub: "" });
});

test("what CI checked and found fine is one grey line per PR, never counted", () => {
  const i = inputs();
  i.prs[1].checked = { lines: ["mpl"], branches: ["mpl"], mutation: ["mpl"] };
  const links = L.build(i), ps = P.problemsOf(links);
  assert.ok(texts(links, ps).includes("checked: rust#211's own CI: every line it changes runs, every branch is taken and no mutant survives"), texts(links, ps).join("\n"));
  i.prs[1].findings = [{ kind: "mutant-survived", file: "mpl/src/keyring/multi_keyring.rs", line: 11, evidence: { mutant: { description: "x" } } }];
  const l2 = L.build(i);
  assert.ok(texts(l2, P.problemsOf(l2)).includes("checked: rust#211's own CI: every line it changes runs and every branch is taken"));
});

test("a contract exception reads as one fact, from the reason the test server writes, for any component", () => {
  const cases = CASES();
  cases[0].r = [[0, 0, 0, 0, 0], [0, 0, 0, 0, 1], [0, 0, 0, 0, 1], [0, 0, 0, 0, 1]];
  for (const w of ["CONTRACT EXCEPTION: multi-keyring.md#onencrypt: it must fail", "cmm contract exception: it must fail"]) {
    cases[0].why = { [w]: { go: 1, java: 1, rust: 1 } };
    const { links, ps } = all({ cases });
    const t = testNamed(links, "mustBeDefined");
    assert.ok(P.byContract(t), w);
    assert.ok(!ps.some(p => p.thing.id === t.id));
    assert.deepStrictEqual(T.resultItems(t, links).map(x => x.state), ["info"]);
  }
});

test("a kind of thing outside links.js's own lists is looked up from the list it names", () => {
  const links = { ...build(), errors: [{ code: "E1", words: "bad" }] };
  assert.deepStrictEqual(L.get(links, "error", "E1", "errors", "code"), { code: "E1", words: "bad" });
  assert.strictEqual(L.get(links, "error", "E1"), null);
});

// ---------- problems.js ----------
test("a gap in code the change doesn't edit is a grey old gap, even on a rule a new test cites; in code it edits, it is new", () => {
  const { links, ps } = all();
  const lines = texts(links, ps);
  // The change edits rust's code, not Dafny's: Dafny's missing annotation of Q2 is old.
  assert.ok(!lines.some(l => l.includes("annotation cites")), lines.join("\n"));
  assert.ok(!lines.some(l => l.includes("each child keyring")), "Q4 is old: nothing the change adds cites it");
  assert.deepStrictEqual(P.oldGapsOf(links, ps).map(o => o.text), ["Multi-Keyring: 1 old rule no test cites, 2 rules no Dafny annotation cites, 1 rule whose new tests the Dafny test servers don't support"]);
  assert.strictEqual(ps.find(p => p.kind === "rule-no-cite").group, "old");
  // An MPL PR that edits the Dafny file with the component's annotations makes the same gap new, and counted.
  const dfy = "AwsCryptographicMaterialProviders/dafny/AwsCryptographicMaterialProviders/src/Keyrings/MultiKeyring.dfy";
  const edited = all({ dafnyFile: dfy, prs: [pr(MPL, 7, { files: [{ path: dfy, status: "modified", patch: "@@ -5,1 +5,1 @@\n-a\n+b" }] })] });
  const l2 = texts(edited.links, edited.ps);
  assert.ok(l2.includes(`new: “${Q2}”: no Dafny annotation cites it`), l2.join("\n"));
  assert.notStrictEqual(P.verdictOf(edited.ps, edited.links).text, P.verdictOf(edited.ps.filter(p => p.kind !== "rule-no-cite"), edited.links).text);
});

test("a language with none of a component's code, edits or test runs lacks none of its rules", () => {
  const native = { key: "MPL|java-native", label: "java-native", lib: "MPL", langs: ["java-native"], repo: "aws/aws-crypto-tools-java", dir: "mpl", from: "main", state: "done", ref: "j1",
    specs: { [SPEC]: { title: "Multi-Keyring", reqs: [req("inputs", Q1, []), req("onencrypt", Q2, [])] } } };
  const { links, ps } = all({ codebases: [native] });
  assert.ok(!texts(links, ps).some(l => l.includes("java-native")), texts(links, ps).join("\n"));
});

test("the new tests of a rule that a language's test server doesn't support say so, not that no test checks it", () => {
  const cases = CASES();
  cases[1].r[1] = [0, 0, 1, 0, 0]; cases[1].r[2] = [0, 0, 1, 0, 0]; cases[1].why = {};
  const { links, ps } = all({ cases });
  // Dafny's code isn't the change's, so it is an old gap, said once on the component's grey line.
  assert.ok(!texts(links, ps).some(l => l.includes("don't support")), texts(links, ps).join("\n"));
  assert.match(P.oldGapsOf(links, ps)[0].text, /2 rules whose new tests the Dafny test servers don't support/);
  // When an MPL PR of the change marks the test's feature unsupported, it is the change's decision: one grey line.
  const decided = inputs({ cases, prs: [pr(MPL, 9, { files: [{ path: "test-server/mpl/go-v1-server/feature-config.json", status: "modified",
    patch: '@@ -1 +1 @@\n-  "unsupportedFeatures": []\n+  "unsupportedFeatures": ["multi"]' }] })] });
  decided.runs.MPL.servers[0].bugPath = "test-server/mpl/go-v1-server/bug-config.json";
  decided.runs.MPL.servers.push({ language: "java", repo: MPL, bugPath: "test-server/mpl/java-v1-server/bug-config.json", bugs: [], unsupported: [] });
  decided.prs[2].files.push({ path: "test-server/mpl/java-v1-server/feature-config.json", status: "modified", patch: decided.prs[2].files[0].patch });
  decided.configs = ["go", "java"].map(lang => ({ lib: "MPL", lang, repo: MPL, pr: `${MPL}#9`, unsupported: { head: ["multi"], base: [] } }));
  const d = L.build(decided), dps = P.problemsOf(d);
  assert.ok(texts(d, dps).includes("decided: MPL#9 marks the `multi` feature unsupported in the Dafny test servers, so 2 rules aren't tested there"), texts(d, dps).join("\n"));
  assert.ok(!P.groupsOf(dps).find(g => g.id === "decided").counts);
  // The test's results there read as a fact, not a warning.
  const t = testNamed(d, "failsWhenGeneratorFails");
  assert.deepStrictEqual(T.resultItems(t, d).filter(i => /^go/.test(i.text)).map(i => [i.state, i.text]), [["info", "go: not supported: MPL#9 marks it unsupported"]]);
  assert.match(T.ruleRow(ruleOf(d, Q2), d.codebases[1], d).text, /the change marks its tests unsupported here/);
});

test("a test that fails or skips for a known bug in a language the change doesn't edit is found in existing code", () => {
  const { links, ps } = all();
  const lines = texts(links, ps);
  assert.ok(lines.includes("existing: MultiKeyringTest: failsWhenGeneratorFails fails in java"), lines.join("\n"));
  assert.ok(lines.includes("existing: go: go-bug skips the one run of MultiKeyringTest: failsWhenGeneratorFails"), lines.join("\n"));
  // A test that skips for a bug in some runs only, in rust, which the change edits: in the new code, with its counts.
  assert.ok(lines.includes("new: rust: go-bug skips 1 of 4 runs of MultiKeyringTest: failsWhenGeneratorFails"), lines.join("\n"));
  const rustFails = inputs();
  rustFails.runs.MPL.cases[0].r[3] = [0, 1, 0, 0, 0];
  const l2 = L.build(rustFails);
  assert.ok(texts(l2, P.problemsOf(l2)).includes("new: MultiKeyringTest: a keyring must be defined fails in rust"));
});

test("an old test that fails in a language the change doesn't edit is not the change's", () => {
  const i = inputs();
  i.prs[0].files = [];
  i.runs.MPL.cases[1].r[2] = [0, 1, 0, 0, 0];
  const links = L.build(i);
  assert.ok(!P.problemsOf(links).some(p => p.kind === "fails" && p.langs[0] === "java"));
});

test("a test the change adds that runs in no language is a problem, and says how it skips", () => {
  const cases = CASES();
  cases[0].r = [[0, 0, 0, 0, 0], [0, 0, 0, 0, 1], [0, 0, 0, 0, 1], [0, 0, 0, 0, 1]];
  cases[0].why = { "needs a KMS key": { go: 1, java: 1, rust: 1 } };
  const { links, ps } = all({ cases });
  assert.ok(texts(links, ps).includes("new: MultiKeyringTest: a keyring must be defined runs in no language: skipped: needs a KMS key in all 3"), texts(links, ps).join("\n"));
  const v = T.viewOf(links, ps, "test", testNamed(links, "mustBeDefined").id);
  assert.notStrictEqual(v.status.state, "fine");
  // A contract test that the keyring turns off with a contract exception skips by design.
  cases[0].why = { "keyring contract exception: multi-keyring.md#onencrypt: it must fail": { go: 1, java: 1, rust: 1 } };
  const off = all({ cases });
  assert.ok(!off.ps.some(p => p.thing && p.thing.id === testNamed(off.links, "mustBeDefined").id), texts(off.links, off.ps).join("\n"));
});

test("CI's findings on the change's lines: lines no test runs as one block, a branch from its fields, mutants, the API and Smithy", () => {
  const f = (kind, line, more = {}) => ({ kind, file: "mpl/src/keyring/multi_keyring.rs", line, end_line: line, title: kind, ...more });
  const findings = [f("line-not-run", 11), f("line-not-run", 12), f("line-not-run", 20),
    f("branch-not-taken", 14, { what: "No test makes `x > 1` true.", evidence: { condition: "x > 1", outcome: "true" } }),
    f("branch-not-taken", 15, { what: "No test takes one of the 4 ways through this line." }),
    f("mutant-survived", 16, { evidence: { mutant: { description: "replace > with >=" } } }),
    f("api-option-new", 3, { what: "New option `clock` on the A.", evidence: { lib: "mpl", api: "a", name: "A", option: "clock" } }),
    f("api-option-new", 4, { what: "New option `clock` on the B.", evidence: { lib: "mpl", api: "b", name: "B", option: "clock" } }),
    f("api-new", 5, { what: "New API: Required encryption context CMM.", evidence: { lib: "mpl", api: "rec-cmm", name: "Required encryption context CMM" } }),
    { kind: "conformance-documented", file: "scripts/config.toml", line: 2, what: "The Rust name differs from the model name.", evidence: { id: "ns#CreateX" } }];
  const { links, ps } = all({ findings });
  const lines = texts(links, ps);
  for (const want of ["new: No test runs multi_keyring.rs lines 11–12", "new: No test runs multi_keyring.rs line 20", "new: No test makes `x > 1` true (multi_keyring.rs line 14)",
    "new: No test takes one of the 4 ways through this line (multi_keyring.rs line 15)", "new: No test catches `replace > with >=` at multi_keyring.rs line 16",
    "new: rust#211 adds the option `clock` to 2 APIs: A and B: review it on the API types page",
    "new: rust#211 adds the API Required encryption context CMM: review it on the API types page",
    "new: `CreateX` differs from the Smithy model: the Rust name differs from the model name: review the reason"]) assert.ok(lines.includes(want), `${want}\n---\n${lines.join("\n")}`);
});

test("a test that never reaches its rule's code is a problem; one the check found no code for is not", () => {
  const x = state => ({ state, test_annotation: { repository: COMMONS, commit: "s101", path: TEST_FILE, line: 8 }, requirement: { target: `spec/${SPEC}#inputs`, quote: Q1 } });
  const reach = f => ({ state: "done", mode: "changed", findings: [x(f)] });
  assert.ok(P.problemsOf(build({ reach: reach("never-reaches") })).some(p => p.kind === "reach"));
  assert.ok(!P.problemsOf(build({ reach: reach("no-region") })).some(p => p.kind === "reach"));
});

test("Before merging lists only what GitHub requires: required checks, a review, conflicts, a base PR, a stale Override line", () => {
  const i = inputs({ stale: [{ repo: "aws/aws-encryption-sdk", n: 9, merged: true }] });
  Object.assign(i.prs[1], { mergeableState: "dirty", waitsOn: { repo: RUST, n: 180 }, review: "REVIEW_REQUIRED",
    ci: { failed: [{ name: "Build", required: true }, { name: "Lint", required: false }], required: [{ name: "Build", conclusion: "FAILURE" }], running: 0, total: 5 } });
  i.prs[0].review = "REVIEW_REQUIRED";
  const links = L.build(i), ps = P.problemsOf(links);
  assert.deepStrictEqual(texts(links, ps).filter(l => l.startsWith("merge")).sort(), [
    "merge: commons#101 and rust#211 need an approving review", "merge: commons#101's Test-Server-Override line names 1 merged PR: ESDK#9",
    "merge: rust#211 has merge conflicts with main", "merge: rust#211 waits on rust#180, which isn't merged", "merge: rust#211: the required check Build failed"]);
  // The check that isn't required shows in the PR's checks, not as a problem.
  const v = T.viewOf(links, ps, "pr", `${RUST}#211`);
  const checks = v.sections.find(s => s.id === "checks");
  assert.ok([...checks.shown, ...(checks.more ? checks.more.items : [])].some(c => c.text === "Lint" && c.sub === "failed, not required"));
});

test("a draft shows only when nothing else is left to fix", () => {
  const i = inputs({ cases: CASES().slice(2) });
  i.codebases = [];
  for (const p of i.prs) p.draft = true;
  let links = L.build(i);
  assert.deepStrictEqual(P.verdictOf(P.problemsOf(links), links), { ready: false, text: "Ready except: commons#101 and rust#211 are drafts", sub: "" });
  i.prs[1].mergeableState = "dirty";
  links = L.build(i);
  assert.ok(!P.problemsOf(links).some(p => p.kind === "draft"));
});

test("a spec change: a changed rule with no code annotation yet, and annotations that still quote the old text", () => {
  const specPath = "aws-encryption-sdk-specification/framework/multi-keyring.md";
  const i = inputs({ prs: [pr("aws/aws-encryption-sdk-specification", 5, { findings: null, files: [{ path: specPath, status: "modified", patch: `@@ -1,2 +1,2 @@\n-${Q2}\n+${Q3}` }] })] });
  const links = L.build(i), lines = texts(links, P.problemsOf(links));
  assert.ok(lines.some(l => l.startsWith("spec: The changed rule “Users SHOULD")), lines.join("\n"));
  assert.ok(lines.some(l => l.startsWith("spec: rust annotations still quote the old text “If the generator keyring fails")), lines.join("\n"));
});

test("the first line counts the lines it shows, and says ready only when nothing is left and everything was measured", () => {
  const { links, ps } = all();
  const shown = P.groupsOf(ps).filter(g => g.counts).reduce((n, g) => n + P.linesOf(g.problems, links).length, 0);
  assert.strictEqual(P.verdictOf(ps, links).text, `Not ready: ${shown} things to fix`);
  const clean = inputs({ cases: CASES().slice(2) });
  clean.codebases = [];
  let l = L.build(clean);
  assert.deepStrictEqual(P.verdictOf(P.problemsOf(l), l), { ready: true, text: "Ready to merge", sub: "" });
  for (const state of ["none", "err"]) {
    const i = inputs({ run: { state, why: "no run yet", url: "u" } });
    i.codebases = [];
    l = L.build(i);
    assert.deepStrictEqual(P.verdictOf(P.problemsOf(l), l).ready, false, state);
  }
  clean.prs[1].wait = { done: false, waiting: 2, never: "" };
  l = L.build(clean);
  assert.deepStrictEqual(P.verdictOf(P.problemsOf(l), l), { ready: false, text: "Not ready yet", sub: "CI is still running on rust#211" });
});

test("while the test server run hasn't finished, no rule is said to have no test, and the view says it isn't measured", () => {
  // The change edits the line of Q4's rust annotation, and no test cites Q4.
  const rustFiles = [{ path: "mpl/src/keyring/multi_keyring.rs", status: "modified", patch: "@@ -50,1 +50,1 @@\n-old\n+new" }];
  const done = all({ rustFiles });
  assert.ok(done.ps.some(p => p.kind === "rule-no-test" && p.thing.id === ruleOf(done.links, Q4).id), done.ps.map(p => p.text).join("\n"));
  // A rule whose tests don't run in a language the change edits: rust runs none of failsWhenGeneratorFails here.
  const cases = CASES();
  cases[1].r[3] = [0, 0, 0, 0, 0];
  assert.ok(all({ cases }).ps.some(p => p.kind === "rule-not-run-here"), "control");
  // A second library whose report reads the same spec, and whose run is still going: its languages aren't said to
  // run none of the rule's tests.
  const esdk = { key: "ESDK|python", label: "python", lib: "ESDK", langs: ["python"], repo: RUST, dir: "esdk", from: "pr", state: "done", ref: "s211",
    specs: { [SPEC]: { title: "Multi-Keyring", reqs: [req("onencrypt", Q2, [["C", "src/m.rs", 1, ""]])] } } };
  const two = inputs({ codebases: [esdk] });
  two.runs.ESDK = { state: "ci", why: "", url: "u" };
  two.prs[1].files.push({ path: "esdk/src/m.rs", status: "modified", patch: "@@ -1,1 +1,1 @@\n-a\n+b" });
  const l2 = L.build(two);
  assert.ok(!P.problemsOf(l2).some(p => p.kind.startsWith("rule-") && p.codebase === "ESDK|python"), texts(l2, P.problemsOf(l2)).join("\n"));
  for (const over of [{ rustFiles }, { cases }]) {
    const { links, ps } = all({ ...over, run: { ...run(over.cases || CASES()), state: "ci" } });
    assert.ok(!ps.some(p => /^rule-no-test|^rule-not-run|^rule-unsupported|^rule-no-run/.test(p.kind)), ps.map(p => p.text).join("\n"));
    assert.ok(texts(links, ps).includes("unmeasured: MPL test server results: CI is still running"), texts(links, ps).join("\n"));
  }
});

test("new tests that cite no rule are one line", () => {
  const src = SOURCE.replace(`        //= spec/${SPEC}#onencrypt\n        //= type=test\n        //# ${Q2}\n`, "");
  const i = inputs();
  i.sources[0].text = src;
  i.prs[0].files[0].patch = added(src);
  const links = L.build(i);
  assert.ok(texts(links, P.problemsOf(links)).includes("new: MultiKeyringTest: failsWhenGeneratorFails cites no rule"));
});

test("a rule's text in a line has no markdown: no link, list dash or emphasis", () => {
  assert.strictEqual(P.quoteOf("- If the key _is_ inflight, it [MUST](x.md) *wait*."), "If the key is inflight, it MUST wait.");
  assert.strictEqual(P.quoteOf("snake_case_name stays"), "snake_case_name stays");
});

// ---------- things.js ----------
test("every kind opens with its relations, and the items that need a look come first", () => {
  const { links, ps } = all({ findings: [{ kind: "line-not-run", file: "mpl/src/keyring/multi_keyring.rs", line: 11, end_line: 11 }] });
  const r = ruleOf(links, Q1), t = testNamed(links, "failsWhenGeneratorFails");
  const ids = { change: "#101", component: SPEC, rule: r.id, test: t.id, code: L.lineId(RUST, "mpl/src/keyring/multi_keyring.rs", 12), bug: "go-bug", library: "MPL|go",
    pr: `${RUST}#211`, unmeasured: (links.unmeasured[0] || { id: "x" }).id };
  for (const [kind, id] of Object.entries(ids)) if (kind !== "unmeasured" || links.unmeasured.length) assert.ok(T.viewOf(links, ps, kind, id), kind);
  const res = T.viewOf(links, ps, "test", t.id).sections.find(s => s.id === "results");
  const results = [...res.shown, ...(res.more ? res.more.items : [])];
  assert.deepStrictEqual(results.map(i => [i.state, i.text]), [["bad", "java: fails"], ["warn", "go: skips for go-bug"], ["warn", "rust: 3 of 4 runs pass, 1 skip for go-bug"]]);
  // A code line opens the rule whose annotation is above it.
  assert.deepStrictEqual(T.viewOf(links, ps, "code", ids.code).sections.find(s => s.id === "rules").shown.map(i => i.open.id), [r.id]);
});

test("a rule's row for each language says what cites it and how its tests do there", () => {
  const { links } = all();
  const rows = T.viewOf(links, P.problemsOf(links), "rule", ruleOf(links, Q2).id).sections.find(s => s.id === "langs");
  assert.deepStrictEqual([...rows.shown, ...(rows.more ? rows.more.items : [])].map(i => [i.state, i.text]), [
    ["bad", "Dafny: no annotation cites it (an old gap) · its tests skip for a known bug in go; a test fails in java"],
    ["ok", "rust: annotation at multi_keyring.rs line 30 · 1 test runs it"]]);
});

test("a fold's mark is ✓ only when every item under it is fine, and – when one isn't measured", () => {
  const ok = { state: "ok", text: "a" }, none = { state: "none", text: "b" }, info = { state: "info", text: "c" }, bad = { state: "bad", text: "d" };
  assert.deepStrictEqual(T.foldOf([bad, ok, ok, ok, ok]).more, { label: "4 more, every one fine", mark: "✓", items: [ok, ok, ok, ok] });
  assert.deepStrictEqual(T.foldOf([bad, ok, none, none, info]).more.label, "4 more: 1 fine, 2 not measured, 1 other");
  assert.deepStrictEqual(T.foldOf([ok, ok, none, ok, ok]).more.mark, "–");
  assert.deepStrictEqual(T.foldOf([info, info, info, ok, info]).more.mark, "·");
  assert.strictEqual(T.foldOf([ok, ok]).more, null);
});

test("a thing's own problems say it without repeating what its title says, and a rule's item carries them", () => {
  const { links, ps } = all();
  const r = ruleOf(links, Q2);
  // The java failure is the rule's problem in its own words; Dafny's missing annotation is an old gap, not one.
  const v = T.viewOf(links, ps, "rule", r.id);
  assert.deepStrictEqual(v.problems.map(l => l.text), []);
  const comp = T.viewOf(links, ps, "component", SPEC).sections.find(s => s.id === "rules");
  const item = [...comp.shown, ...(comp.more ? comp.more.items : [])].find(i => i.open.id === r.id);
  assert.doesNotMatch(item.sub, /annotation cites it/);
  const dfy = "AwsCryptographicMaterialProviders/dafny/AwsCryptographicMaterialProviders/src/Keyrings/MultiKeyring.dfy";
  const e = all({ dafnyFile: dfy, prs: [pr(MPL, 7, { files: [{ path: dfy, status: "modified", patch: "@@ -5,1 +5,1 @@\n-a\n+b" }] })] });
  assert.ok(T.viewOf(e.links, e.ps, "rule", r.id).problems.some(l => l.text === "No Dafny annotation cites it"));
});

test("a thing's problems are its own, or those inside it", () => {
  const { links, ps } = all();
  const comp = T.viewOf(links, ps, "component", SPEC), go = T.viewOf(links, ps, "library", "MPL|go");
  assert.ok(comp.problems.length && comp.problems.every(l => l.open.kind !== "change"));
  // Each of the go library's lines is about go.
  assert.ok(go.problems.length && go.problems.every(l => ps.filter(p => p.id === l.ask || P.linesOf([p], links)[0].id === l.ask).every(p => p.langs.includes("go"))), JSON.stringify(go.problems));
  assert.ok(!go.problems.some(l => /java/.test(l.text)), go.problems.map(l => l.text).join("\n"));
});

test("a made-up kind and relation are one entry each, and both views draw them", () => {
  const links = { ...build(), errors: [{ id: "E1", words: "bad input" }] };
  T.KINDS.push({ id: "error", name: "Error kind", list: "errors", title: e => `Error ${e.id}`, within: () => false,
    relations: [{ id: "words", name: "Its words", items: e => [{ text: e.words, state: "info" }] }] });
  T.KIND.error = T.KINDS[T.KINDS.length - 1];
  const change = T.KIND.change.relations;
  change.push({ id: "errors", name: "Errors", fold: "all", items: (x, l) => l.errors.map(e => ({ text: e.id, state: "warn", open: { kind: "error", id: e.id } })) });
  try {
    const html = V.thingHtml(T.viewOf(links, [], "error", "E1"));
    assert.match(html, /Error E1/);
    assert.match(html, /bad input/);
    assert.match(V.changeHtml(T.changeOf(links, []), { source: "#101" }), /Errors: 1[\s\S]*data-thing="error\|E1"/);
  } finally { T.KINDS.pop(); delete T.KIND.error; change.pop(); }
});

// ---------- ask.js ----------
test("Ask Kiro's prompt names the problem, its PRs and folders, the steps, and the skill only as help", () => {
  const { links, ps } = all();
  const line = P.groupsOf(ps).flatMap(g => P.linesOf(g.problems, links)).find(l => l.kind === "fails");
  const a = A.askOf(line.id, links, ps, { [COMMONS]: "/w/commons" });
  assert.match(a.prompt, /^Fix this problem of the change #101\./);
  assert.match(a.prompt, /Problem: MultiKeyringTest: .* fails in java/);
  assert.match(a.prompt, /folder \/w\/commons/);
  assert.doesNotMatch(a.prompt, /no clone/);
  assert.match(a.prompt, /\n1\. Read the failure/);
  assert.match(a.prompt, /If you have the test-server-tests skill, use it\./);
  assert.ok(a.prompt.endsWith(A.LAST));
  // A rule with no problem of its own is to review, not to fix.
  assert.match(A.askOf(`rule|${ruleOf(links, Q2).id}`, links, ps).prompt, /^Review this rule in the change #101\./);
  assert.doesNotMatch(A.askFor({ line: { ...line, text: "ghp_" + "a".repeat(30) } }, links, ps).prompt, /ghp_a/);
});

test("an old-gaps line's prompt says the gaps are old and asks for no fix", () => {
  const { links, ps } = all();
  const a = A.askOf(P.oldGapsOf(links)[0].id, links, ps);
  assert.match(a.prompt, /^These are old gaps in Multi-Keyring: the change #101 didn't make them, and doesn't need to fix them\./);
  assert.match(a.prompt, /Don't change any code\./);
  // It lists the old gaps: Q4, which nothing touches, and Q2's Dafny gap, in code the change doesn't edit, not Q1.
  assert.match(a.prompt, /each child keyring/);
  assert.match(a.prompt, /If the generator keyring fails OnEncrypt.*no Dafny annotation cites it/);
  assert.doesNotMatch(a.prompt.split("Its old gaps")[1], /On keyring initialization, a keyring MUST define at least one of the following:” \(multi-keyring\.md#inputs\)/);
});

// ---------- each part of the problems, one at a time ----------
const dfy = "AwsCryptographicMaterialProviders/dafny/AwsCryptographicMaterialProviders/src/Keyrings/MultiKeyring.dfy";
// The change also edits the Dafny file that holds the component's annotations, so Dafny's gaps are new.
const dafnyEdited = (more = {}) => ({ dafnyFile: dfy, prs: [pr(MPL, 7, { files: [{ path: dfy, status: "modified", patch: "@@ -5,1 +5,1 @@\n-a\n+b" }] })], ...more });

test("Before merging: all of a change's PRs are drafts, CI never ran, a reviewer asked for changes", () => {
  const i = inputs({ cases: CASES().slice(2) });
  i.codebases = [];
  i.prs.push(pr(MPL, 7));
  for (const p of i.prs) p.draft = true;
  let links = L.build(i);
  assert.strictEqual(P.verdictOf(P.problemsOf(links), links).text, "Ready except: all 3 PRs are drafts");
  i.prs[1].wait = { done: false, waiting: 0, never: "CI never ran on its head" };
  i.prs[2].review = "CHANGES_REQUESTED";
  links = L.build(i);
  const lines = texts(links, P.problemsOf(links));
  assert.ok(lines.includes("merge: rust#211: CI never ran on its head"), lines.join("\n"));
  assert.ok(lines.includes("merge: MPL#7: a reviewer asked for changes"), lines.join("\n"));
});

test("a required check that was cancelled blocks, and says it was cancelled", () => {
  const i = inputs();
  i.prs[1].ci.required = [{ name: "Build", conclusion: "CANCELLED" }];
  const links = L.build(i);
  assert.ok(texts(links, P.problemsOf(links)).includes("merge: rust#211: the required check Build was cancelled"));
});

test("an old test that fails in a language the change edits, and a test that never reaches its rule's code there, are the change's", () => {
  const i = inputs();
  i.prs[0].files = [];
  i.runs.MPL.cases[1].r[3] = [0, 1, 0, 0, 0];
  let links = L.build(i);
  assert.ok(P.problemsOf(links).some(p => p.kind === "fails" && p.langs[0] === "rust"));
  const x = { state: "never-reaches", test_annotation: { repository: COMMONS, commit: "s101", path: "other/T.java", line: 3 }, requirement: { target: `spec/${SPEC}#inputs`, quote: Q1 } };
  links = build({ reach: { state: "done", mode: "changed", findings: [x] } });
  assert.ok(P.problemsOf(links).some(p => p.kind === "reach" && p.thing.kind === "code"));
});

test("the first line says how many things aren't measured after the things to fix", () => {
  const i = inputs({ run: { ...run(CASES()), state: "ci" } });
  i.prs[1].mergeableState = "dirty";
  const links = L.build(i), ps = P.problemsOf(links);
  assert.deepStrictEqual(P.verdictOf(ps, links), { ready: false, text: "Not ready: 1 thing to fix", sub: "and 1 thing not measured" });
});

test("a contract exception excuses a test from citing a rule; a MAY rule needs no test", () => {
  const t = { added: true, isNew: true, rules: [], kind: "test server", results: { go: { contract: 1, runs: 1 } } };
  // An old test the change edits isn't a new test that cites no rule.
  assert.ok(!P.citesNoRule({ ...t, isNew: false, results: { go: { pass: 1, runs: 1 } } }));
  assert.ok(!P.citesNoRule(t));
  assert.ok(P.citesNoRule({ ...t, results: { go: { pass: 1, runs: 1 } } }));
  const i = inputs();
  i.codebases[0].specs[SPEC].reqs.push(req("onencrypt", "The keyring MAY log.", [["C", "src/keyring/multi_keyring.rs", 11, ""]], "MAY"));
  const links = L.build(i);
  assert.ok(ruleOf(links, "The keyring MAY log.").touched);
  assert.ok(!P.problemsOf(links).some(p => p.thing.id === ruleOf(links, "The keyring MAY log.").id));
});

test("a language whose code the change edits has the component, even with no annotation or test run of it", () => {
  const rustOnly = { key: "MPL|rust", label: "rust", lib: "MPL", langs: ["rust"], repo: RUST, state: "done" };
  const links = build({ cases: [] });
  links.components.find(c => c.id === SPEC).codebases = [];
  assert.ok(P.hasComponent(links, rustOnly, SPEC));
  assert.ok(!P.hasComponent(links, { ...rustOnly, key: "MPL|go", langs: ["go"] }, SPEC));
});

test("in code the change edits, a language's gaps are new, merged per component, and its rule items say so", () => {
  const cases = CASES();
  cases[1].r[1] = [0, 0, 1, 0, 0]; cases[1].r[2] = [0, 0, 1, 0, 0]; cases[1].why = {};
  const { links, ps } = all(dafnyEdited({ cases }));
  const lines = texts(links, ps);
  assert.ok(lines.includes("new: Multi-Keyring: the Dafny test servers don't support the new tests of 2 rules"), lines.join("\n"));
  const comp = T.viewOf(links, ps, "component", SPEC).sections.find(s => s.id === "rules");
  const item = [...comp.shown, ...(comp.more ? comp.more.items : [])].find(i => i.open.id === ruleOf(links, Q2).id);
  assert.match(item.sub, /The Dafny test servers don't support its new tests/);
});

test("the rust code a PR edits cites no spec rule, when the language's annotations cite none of the change's components", () => {
  const i = inputs();
  i.codebases[0].specs = { "framework/other.md": { title: "Other", reqs: [req("x", "It MUST.", [["C", "src/other.rs", 1, ""]])] } };
  const links = L.build(i), ps = P.problemsOf(links);
  assert.ok(texts(links, ps).includes("new: rust#211: no rust annotation cites a rule of Multi-Keyring; the files it edits with none: multi_keyring.rs"), texts(links, ps).join("\n"));
  // A PR that edits no library code of that language says nothing.
  i.prs[1].files = [{ path: "README.md", status: "modified", patch: "@@ -1 +1 @@\n-a\n+b" }];
  const l2 = L.build(i);
  assert.ok(!P.problemsOf(l2).some(p => p.kind === "component-unread"));
});

test("links note what wasn't measured: per-test lines, a PR's findings, an edited library's duvet report", () => {
  const i = inputs({ coverage: { MPL: { rows: [] } } });
  i.prs[1].findings = null;
  i.codebases[0].state = "none";
  i.codebases[0].why = "no report yet";
  const kinds = L.build(i).unmeasured.map(u => u.kind).sort();
  assert.deepStrictEqual(kinds, ["duvet", "findings", "lines"]);
});

test("a run built from a PR's head branch is that PR's results", () => {
  const i = inputs();
  i.runs.MPL.built = [{ lang: "rust", repo: RUST, ref: "h211", commit: "other" }];
  assert.strictEqual(L.build(i).runs.MPL.from.rust, "rust#211");
});

test("a rule's row says when a language's code comes from main", () => {
  const i = inputs();
  i.codebases[1].from = "main";
  const links = L.build(i);
  assert.match(T.ruleRow(ruleOf(links, Q1), links.codebases[1], links).text, /\(from main\)$/);
});

test("view 1's lines open GitHub for a merge problem of one PR, and the fold of nothing is left out", () => {
  const i = inputs();
  i.prs[1].mergeableState = "dirty";
  i.prs[0].files = [];
  const links = L.build(i), m = T.changeOf(links, P.problemsOf(links));
  const merge = m.groups.find(g => g.id === "merge").lines[0];
  assert.deepStrictEqual(merge.open, { url: i.prs[1].url });
  assert.ok(!m.folds.some(f => f.id === "tests"), m.folds.map(f => f.label).join("\n"));
  assert.match(V.changeHtml(m, { source: "#101" }), /data-url="https:\/\/github.com\/aws\/aws-crypto-tools-rust\/pull\/211"[^>]*>rust#211 has merge conflicts with main<\/a><button class="ask" data-ask="/);
});

test("two rules that read the same as far as a line shows start with their sections", () => {
  const i = inputs();
  const same = "If a cache entry is found and the entry's TTL has not expired, the hierarchical keyring MUST use those materials for this very operation and no other.";
  i.codebases[0].specs[SPEC].reqs.push(req("onencrypt", same + " On encrypt.", [["C", "src/keyring/multi_keyring.rs", 11, ""]]),
    req("ondecrypt", same + " On decrypt.", [["C", "src/keyring/multi_keyring.rs", 11, ""]]));
  const links = L.build(i), ps = P.problemsOf(links);
  const rules = T.viewOf(links, ps, "change", "#101") && T.changeOf(links, ps).folds.find(f => f.id === "rules");
  const texts2 = [...rules.shown, ...(rules.more ? rules.more.items : [])].map(x => x.text).filter(t => /cache entry/.test(t)).sort();
  assert.deepStrictEqual(texts2.map(t => t.split(":")[0]), ["ondecrypt", "onencrypt"]);
});

test("a component's view shows its old gaps, unfolded, since an old-gaps line opens it", () => {
  const { links, ps } = all();
  const old = T.viewOf(links, ps, "component", SPEC).sections.find(s => s.id === "old");
  assert.ok(old.open && !old.more && old.shown.some(i => /each child keyring/.test(i.text)), JSON.stringify(old));
});

test("a thing with nothing to look at but something not measured says so, not that all is fine", () => {
  const { links, ps } = all();
  const v = T.viewOf(links, ps, "code", L.lineId(RUST, "mpl/src/keyring/other.rs", 99));
  assert.strictEqual(v.status.state, "unknown");
});

// ---------- view.js and panel.js clicks ----------
// A stand-in for a page's element: its click listener, and clicks on elements with the given data attributes.
function clicks() {
  const on = [];
  const root = { addEventListener: (type, f) => on.push(f) };
  const click = data => on.forEach(f => f({ preventDefault() {}, stopPropagation() {}, target: { closest: sel => {
    const key = Object.keys(data).find(k => sel === `[data-${k}]`);
    return key ? { dataset: { [key.replace(/-(\w)/g, (_, c) => c.toUpperCase())]: data[key] } } : null;
  } } }));
  return { root, click };
}

test("Back in view 2 goes to the thing before, and from the first thing clears the panel", () => {
  const { links, ps } = all();
  const shown = [];
  const { root, click } = clicks();
  V.attach(root, { state: () => ({ links, problems: ps }), show: (html, kind, id) => shown.push(kind ? `${kind}|${id}` : null) });
  click({ thing: `component|${SPEC}` });
  click({ thing: `rule|${ruleOf(links, Q1).id}` });
  click({ back: "" });
  click({ back: "" });
  assert.deepStrictEqual(shown, [`component|${SPEC}`, `rule|${ruleOf(links, Q1).id}`, `component|${SPEC}`, null]);
});

test("panel.js: the same pick as the page draws again keeps what was clicked, and an older read never wins", async () => {
  const Panel = require("./panel.js");
  const answers = {};
  const read = source => new Promise(ok => { answers[source] = ok; });
  const { root, click } = clicks();
  global.window = { open() {} };
  const p = Panel.create(root, () => {}, { read });
  const first = p.read("#1"), second = p.read("#101");
  answers["#101"](inputs());
  await second;
  answers["#1"]({ ...inputs(), source: "#1" });
  await first;
  assert.strictEqual(p.state.links.source, "#101");
  p.pickRule(SPEC, "inputs", Q1);
  click({ thing: `component|${SPEC}` });
  assert.match(p.html(), /Multi-Keyring: the spec file/);
  p.pickRule(SPEC, "inputs", Q1);
  assert.match(p.html(), /Multi-Keyring: the spec file/);
  p.pickRule(SPEC, "onencrypt", Q2);
  assert.match(p.html(), /onencrypt/);
  delete global.window;
});

// ---------- view.js ----------
test("the change view says ready or not, then each group, then the old gaps, then the folds", () => {
  const { links, ps } = all();
  const h = V.changeHtml(T.changeOf(links, ps), { grid: "<table class=grid></table>", source: "#101" });
  assert.match(h, new RegExp(`✗ ${P.verdictOf(ps, links).text}`));
  const at = s => h.indexOf(s);
  assert.ok(at("In the new code") < at("Found in existing code") && at("Found in existing code") < at("Old gaps") && at("Old gaps") < at("PRs in this change"));
  assert.match(h, /data-thing="test\|/);
  assert.match(h, /data-fold="grid"/);
  assert.doesNotMatch(h, /Squash and merge all/, "the web page doesn't merge");
  for (const w of [/\bmap\b/i, /\bnode\b/i, /\bedge\b/i, /\blink\b/i, /\bstar\b/i]) assert.doesNotMatch(h.replace(/<[^>]+>/g, " "), w);
  const t = V.thingHtml(T.viewOf(links, ps, "rule", ruleOf(links, Q2).id));
  assert.match(t, /In each language/);
  assert.match(t, /<blockquote class="spec">/);
  assert.match(t, /data-ask="rule\|/);
});

// ---------- read.js, on a stand-in GitHub ----------
// Stand-ins for loader.js's globals and the summaries that read.js reads with. answers maps a GitHub API path to its JSON.
function standIn(answers, { duvet = {} } = {}) {
  const ghJson = async path => { const k = Object.keys(answers).find(p => path.startsWith(p)); if (!k) throw new Error(`GitHub 404 for ${path}`); return structuredClone(answers[k]); };
  Object.assign(global, { ghJson, ghRaw: async () => { throw new Error("404"); }, token: () => "t", cachedArtifact: async () => [], zipText: async () => "", perTestCoverage: async () => [],
    resolveRun: async () => null,
    fetch: async (url, o) => ({ ok: true, json: async () => answers.graphql(JSON.parse(o.body).variables) }) });
  const saved = { prsFor: C.prsFor, staleOverridesFor: C.staleOverridesFor, ciWaitFor: C.ciWaitFor, prFiles: C.prFiles, artifactsOnCommit: C.artifactsOnCommit, defaultBranch: C.defaultBranch, pages: C.pages };
  Object.assign(C, {
    prsFor: async s => (answers.prsFor[s] || []).map(p => ({ ...p })), staleOverridesFor: async () => [], ciWaitFor: async () => new Map(),
    prFiles: async p => answers.files[`${p.repo}#${p.n}`] || [], artifactsOnCommit: async () => [], defaultBranch: async () => "main",
    pages: async path => path.startsWith("search/issues") ? answers.search : [],
  });
  C.summaries.duvet = { load: async (lib, source) => duvet[source] || { columns: [] } };
  C.summaries.tests = { load: async () => ({ state: "none", reason: "no run yet" }) };
  return () => Object.assign(C, saved);
}
const ghPr = (repo, n, body = "") => ({ number: n, title: `t${n}`, html_url: `https://github.com/${repo}/pull/${n}`, state: "open", draft: false, mergeable_state: "clean",
  base: { ref: "main" }, head: { ref: `h${n}`, sha: `s${n}` }, body });
const R = require("./read.js");

test("read.js: a change is the same whichever of its PRs is picked, with every open PR that names its commons PR", async () => {
  const commons = { repo: COMMONS, n: 9, pr: ghPr(COMMONS, 9, "```\nTest-Server-Override: aws/aws-crypto-tools-rust#1\n```") };
  const one = { repo: RUST, n: 1, pr: ghPr(RUST, 1) };
  const restore = standIn({
    [`repos/${RUST}/pulls/2`]: ghPr(RUST, 2, "```\nTest-Server-Override: aws/aws-crypto-tools-commons#9\n```"),
    [`repos/${COMMONS}/pulls/9`]: commons.pr,
    prsFor: { "#9": [commons, one] },
    search: [{ repository_url: `https://api.github.com/repos/${RUST}`, number: 2, body: "```\nTest-Server-Override: aws/aws-crypto-tools-commons#9\n```" },
      { repository_url: "https://api.github.com/repos/aws/other", number: 3, body: "mentions aws-crypto-tools-commons#9 but names no PR" }],
  });
  try {
    const names = r => r.prs.map(p => `${p.repo}#${p.n}`);
    assert.deepStrictEqual(names(await R.prsOf("#9")), [`${COMMONS}#9`, `${RUST}#1`, `${RUST}#2`]);
    assert.deepStrictEqual(names(await R.prsOf(`${RUST}#2`)), names(await R.prsOf("#9")));
  } finally { restore(); }
});

test("read.js: required checks and the review come from GraphQL, page by page, and the newest run of a name counts", async () => {
  const restore = standIn({ graphql: v => ({ data: { repository: { pullRequest: { reviewDecision: "REVIEW_REQUIRED", commits: { nodes: [{ commit: { statusCheckRollup: { contexts: v.after
    ? { pageInfo: { hasNextPage: false }, nodes: [{ __typename: "CheckRun", name: "Build", status: "COMPLETED", conclusion: "SUCCESS", isRequired: true }] }
    : { pageInfo: { hasNextPage: true, endCursor: "c1" }, nodes: [{ __typename: "CheckRun", name: "Build", status: "COMPLETED", conclusion: "FAILURE", isRequired: true },
      { __typename: "StatusContext", context: "lint", state: "FAILURE", isRequired: false }] } } } }] } } } } }) });
  try {
    const r = await R.requiredOf(RUST, 1);
    assert.deepStrictEqual([r.review, r.checks.map(c => [c.name, c.conclusion, c.required])], ["REVIEW_REQUIRED", [["Build", "SUCCESS", true], ["lint", "FAILURE", false]]]);
  } finally { restore(); }
});

test("read.js: two workflows' checks of one name stay two, so a failing required one shows", async () => {
  const run = (suite, conclusion) => ({ __typename: "CheckRun", name: "TestServer / resolve refs", status: "COMPLETED", conclusion, isRequired: true, checkSuite: { id: suite } });
  const restore = standIn({ graphql: () => ({ data: { repository: { pullRequest: { reviewDecision: "", commits: { nodes: [{ commit: { statusCheckRollup: { contexts:
    { pageInfo: { hasNextPage: false }, nodes: [run("A", "FAILURE"), run("B", "SUCCESS"), run("A", "CANCELLED")] } } } }] } } } } }) });
  try {
    const r = await R.requiredOf(RUST, 1);
    // Suite A's rerun replaces its first run; suite B's check is its own.
    assert.deepStrictEqual(r.checks.map(c => [c.suite, c.conclusion]), [["A", "CANCELLED"], ["B", "SUCCESS"]]);
    assert.ok(R.BLOCKING.has("CANCELLED") && !R.FAILED.has("CANCELLED"));
  } finally { restore(); }
});

test("read.js: a failed read is recorded, never a smaller change, and the tree read is retried when GitHub cuts it short", async () => {
  const commons = { repo: COMMONS, n: 9, pr: ghPr(COMMONS, 9) };
  const restore = standIn({ [`repos/${COMMONS}/pulls/9`]: commons.pr, prsFor: { "#9": [commons] }, search: [] });
  C.pages = async () => { throw new Error("GitHub 403: rate limited"); };
  try {
    const r = await R.prsOf("#9");
    assert.deepStrictEqual(r.errors, [{ what: "the PRs that name this change", why: "GitHub 403: rate limited" }]);
  } finally { restore(); }
  // A truncated tree is read again, as the product's tests folder.
  const asked = [];
  const r2 = standIn({ "repos/aws/aws-crypto-tools-commons/git/trees/s1?": { tree: [], truncated: true },
    "repos/aws/aws-crypto-tools-commons/git/trees/s1%3Ampl": { tree: [{ path: "src/test/java/a/X.java" }] } });
  global.ghRaw = async (repo, path) => { asked.push(path); return "class X {}"; };
  try {
    const out = await R.sourcesOf("mpl", "s1", new Set(["X"]), []);
    assert.deepStrictEqual(out.map(x => x.path), ["mpl/test-server/tests/src/test/java/a/X.java"]);
    const errors = [];
    global.ghJson = async () => { throw new Error("GitHub 500"); };
    assert.deepStrictEqual(await R.sourcesOf("mpl", "s1", new Set(["X"]), [], errors), []);
    assert.deepStrictEqual(errors, [{ what: "the mpl test sources", why: "GitHub 500" }]);
  } finally { r2(); }
});

test("read.js: a language PR joins its commons PR's change only while that is open, and a stacked PR waits on the one below", async () => {
  const line = "```\nTest-Server-Override: aws/aws-crypto-tools-commons#9\n```";
  let restore = standIn({ [`repos/${RUST}/pulls/2`]: ghPr(RUST, 2, line), [`repos/${COMMONS}/pulls/9`]: { ...ghPr(COMMONS, 9), state: "closed" } });
  try { assert.strictEqual(await R.commonsOf(`${RUST}#2`), ""); } finally { restore(); }
  const commons = { repo: COMMONS, n: 9, pr: ghPr(COMMONS, 9) };
  const two = { repo: RUST, n: 2, pr: { ...ghPr(RUST, 2), base: { ref: "lucmcdon/below" } } };
  restore = standIn({ [`repos/${COMMONS}/pulls/9`]: commons.pr, [`repos/${RUST}/pulls?head=aws:lucmcdon%2Fbelow`]: [{ number: 1, title: "below" }],
    prsFor: { "#9": [commons, two] }, search: [], files: {},
    graphql: () => ({ data: { repository: { pullRequest: { reviewDecision: "", commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false },
      nodes: [{ __typename: "CheckRun", name: "Build", status: "COMPLETED", conclusion: "SUCCESS", isRequired: true, checkSuite: { id: "A" } },
        { __typename: "CheckRun", name: "Lint", status: "COMPLETED", conclusion: "FAILURE", isRequired: false, checkSuite: { id: "A" } }] } } } }] } } } } }) });
  try {
    const i = await R.read("#9");
    const p = i.prs.find(x => x.n === 2);
    assert.deepStrictEqual(p.waitsOn, { repo: RUST, n: 1, title: "below" });
    assert.deepStrictEqual(p.ci.required.map(c => c.name), ["Build"]);
    assert.deepStrictEqual(p.ci.failed, [{ name: "Lint", url: undefined, required: false }]);
  } finally { restore(); }
});

test("read.js: a language with no PR in the change reads main's report and says so", async () => {
  const commons = { repo: COMMONS, n: 9, pr: ghPr(COMMONS, 9) };
  const col = (key, repo, state) => ({ key, label: key, langs: [key], repo, dir: "", state, why: "", ref: "x", specs: {} });
  const restore = standIn({ [`repos/${COMMONS}/pulls/9`]: commons.pr, prsFor: { "#9": [commons] }, search: [],
    files: { [`${COMMONS}#9`]: [{ filename: "mpl/test-server/tests/src/test/java/a/X.java", status: "added", patch: "@@ -0,0 +1 @@\n+x" }] },
    graphql: () => ({ data: { repository: { pullRequest: { reviewDecision: null, commits: { nodes: [] } } } } }) },
  { duvet: { "#9": { columns: [col("rust", RUST, "none")] }, "": { columns: [col("rust", RUST, "done")] } } });
  try {
    const i = await R.read("#9");
    const cb = i.codebases.find(c => c.key === "MPL|rust");
    assert.deepStrictEqual([cb.from, cb.state], ["main", "done"]);
    assert.deepStrictEqual(i.runs.MPL.state, "none");
  } finally { restore(); }
});
