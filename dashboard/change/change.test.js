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
    fuzz: {}, coverage: over.coverage || {}, readErrors: over.readErrors || [],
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
  assert.deepStrictEqual(L.testsInSource(src).map(t => [t.method, t.label, t.methods]), [["a, b", "[cmc] a and 1 more method", 2]]);
});

test("a run's name fits its test's pattern without the last argument, and a contract's test under any features", () => {
  assert.ok(L.namesRun("[hierarchical] key store {0} round trip {1}", "[hierarchical] key store discovery round trip"));
  assert.ok(L.namesRun("encryptsAndDecrypts", "[multi, raw-aes] encryptsAndDecrypts"));
  assert.ok(L.namesRun("noCacheRejectsAHit", "noCacheRejectsAHit()"));
  assert.ok(!L.namesRun("[multi] a keyring must be defined {0}", "[multi] another test"));
  // A last word that leads into the arguments goes with them; a capital A is a name, not "a".
  assert.deepStrictEqual(["[k] the KeyId must be a key ARN, not {0} {1}", "[c] cache identifiers follow Appendix A {0} {1}", "[m] a keyring must be defined {0}", "[s] the map of {0} is current"].map(L.nameOf),
    ["[k] the KeyId must be a key ARN", "[c] cache identifiers follow Appendix A", "[m] a keyring must be defined", "[s] the map of … is current"]);
});

test("each spec requirement joins its code in each report and the tests that cite it, and a test's runs add up in each language", () => {
  const links = build();
  const r = ruleOf(links, Q1);
  assert.deepStrictEqual(Object.keys(r.code).sort(), [`MPL|${MPL}|dafny`, "MPL|rust"]);
  const t = testNamed(links, "mustBeDefined");
  assert.deepStrictEqual(r.tests, [t.id]);
  assert.deepStrictEqual(Object.fromEntries(Object.entries(t.results).map(([l, x]) => [l, x.state])), { go: "unsupported", java: "unsupported", rust: "pass" });
  const f = testNamed(links, "failsWhenGeneratorFails");
  // 3 runs pass in rust and 1 skips for a known bug: neither word alone is true, so the counts are kept.
  assert.deepStrictEqual([f.results.rust.state, f.results.rust.pass, f.results.rust.runs, f.results.rust.bugRuns], ["mixed", 3, 4, { "go-bug": 1 }]);
  assert.strictEqual(P.runWords(f.results.rust), "3 of 4 runs pass, 1 skip for a known bug");
  // A test's tab names the bug whole; a list cuts a long name.
  const long = "Go does it wrong " + "and more ".repeat(15) + "at the end";
  links.bugs.find(b => b.id === "go-bug").description = long;
  assert.ok(T.resultItems(f, links).some(i => i.text.includes(long)), JSON.stringify(T.resultItems(f, links)));
  assert.ok(!T.summaryOf(f, links).includes(long));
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

test("a library's tab names every PR of the change that edits its code", () => {
  const two = build({ prs: [pr(RUST, 212, { findings: [], files: [{ path: "mpl/src/keyring/other.rs", status: "modified", patch: "@@ -1,1 +1,2 @@\n line\n+new" }] })] });
  assert.strictEqual(T.viewOf(two, P.problemsOf(two), "library", "MPL|rust").title, "MPL rust · rust#211 and rust#212");
});

test("one spec requirement worded a little differently in two reports is one spec requirement, and a report without it doesn't have it", () => {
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
  // The change's line for a bug says whether the change adds it; go-bug is older, and only skips the change's tests.
  const bugLines = T.changeOf(links, P.problemsOf(links)).groups.flatMap(g => g.lines).filter(l => l.kind === "bug");
  assert.deepStrictEqual([...new Set(bugLines.map(l => `${l.open.id} ${l.addsBug}`))].sort(), ["go-bug false", "new-bug true"]);
});

test("the change touches the spec requirements its tests cite, and its components are the change's", () => {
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

test("a test that passed in rust with no line in its per-test coverage says why: reach ran only the tests of changed annotations", () => {
  const links = build({ coverage: { MPL: { rows: [covRow("[multi] other test", [4])] } } });
  const t = testNamed(links, "mustBeDefined"), ps = P.problemsOf(links);
  const rust = () => tests_(T.viewOf(links, ps, "test", t.id)).lines.find(x => /^rust: /.test(x[1]));
  assert.deepStrictEqual(rust(), ["none", "rust: its record of the lines each test runs has none for this test", ""]);
  // Duvet test reach in its "changed" mode wrote the coverage, so it holds only the tests it ran.
  links.codebases.find(c => c.langs.includes("rust")).reach = { state: "done", mode: "changed", findings: [] };
  assert.deepStrictEqual(rust(), ["none", "rust: the lines a test runs are recorded only for the tests that cite a spec requirement whose annotation this change edits", ""]);
  // The rule's tab says the same of its rust row: grey, not a tick, since whether the test reaches its code is unknown.
  const rr = T.ruleRow(ruleOf(links, Q1), links.codebases.find(c => c.langs.includes("rust")), links);
  assert.deepStrictEqual([rr.state, rr.text.replace(/^.* · /, "")], ["none", "1 test that cites it runs; the lines a test runs are recorded only for the tests that cite a spec requirement whose annotation this change edits"]);
  // The test's own Rules don't say it again: its Lines run says it once.
  const ruleSec = T.viewOf(links, ps, "test", t.id).sections.find(s => s.id === "rules");
  const subs = [...ruleSec.shown, ...(ruleSec.more ? ruleSec.more.items : [])].map(x => x.sub || "");
  assert.ok(subs.some(x => /annotation at/.test(x)) && subs.every(x => !/recorded only/.test(x)), JSON.stringify(subs));
  // It links its rule's code, which is what the test would run.
  const row = () => T.viewOf(links, ps, "test", t.id).sections.flatMap(s => [...s.shown, ...(s.more ? s.more.items : [])]).find(x => /^rust: the lines a test runs are recorded only/.test(x.text));
  const at = ruleOf(links, Q1).code["MPL|rust"][0];
  // The link opens the first line of code under the annotation, past its //# lines and comments.
  const f = links.files.find(x => x.repo === at.repo && x.path === at.path), keep = f.text;
  f.text = { [at.line]: "//= spec", [at.line + 1]: "//# It MUST.", [at.line + 2]: "", [at.line + 3]: "// a note", [at.line + 4]: "x();" };
  assert.deepStrictEqual(row().children.map(c => [c.text, c.open.id]), [[`Spec requirement's code: ${at.path.split("/").pop()} line ${at.line + 4}`, L.lineId(at.repo, at.path, at.line + 4)]]);
  f.text = keep;
  // A second rule at the same annotation is one link; an implication's annotation, which has no code, is none.
  const q4 = ruleOf(links, Q4), keepRules = t.rules, keepCode = q4.code, alone = row().children.map(c => c.open.id);
  t.rules = [...keepRules, q4.id];
  q4.code = { "MPL|rust": [{ ...at }] };
  assert.deepStrictEqual(row().children.map(c => c.open.id), alone);
  q4.code = { "MPL|rust": [{ ...at, line: at.line + 40, implied: true }] };
  assert.deepStrictEqual(row().children.map(c => c.open.id), alone);
  t.rules = keepRules; q4.code = keepCode;
  // A rule with code beside its implication still has code to run, so the row isn't an implication's.
  const q1Code = ruleOf(links, Q1).code;
  ruleOf(links, Q1).code = { "MPL|rust": [{ ...at, implied: true }, { ...at, line: at.line + 40 }] };
  assert.doesNotMatch(row().text, /implication/);
  ruleOf(links, Q1).code = q1Code;
  // A test that cites no rule is never one reach records on a PR. Its Problems say it cites none, so this row says
  // only why that leaves it with no lines, whether it cites nothing or quotes words that are no rule.
  const rules = t.rules; t.rules = [];
  assert.deepStrictEqual(rust(), ["none", "rust: the lines a test runs are recorded only for the tests that cite a spec requirement whose annotation this change edits", ""]);
  t.unknownRules = ["spec/x.md#y"];
  assert.deepStrictEqual(rust(), ["none", "rust: the lines a test runs are recorded only for the tests that cite a spec requirement whose annotation this change edits", ""]);
  delete t.unknownRules;
  t.rules = rules;
  // When each rule the test cites is an implication in rust, reach had no code to run it against.
  for (const a of ruleOf(links, Q1).code["MPL|rust"]) a.implied = true;
  assert.match(T.ruleRow(ruleOf(links, Q1), links.codebases[0], links).text, /^rust: implication at multi_keyring\.rs line 10/);
  // Its rule row says an implication has no code to run, not that the run missed its lines.
  assert.deepStrictEqual((r => [r.state, r.text.replace(/^.* · /, "")])(T.ruleRow(ruleOf(links, Q1), links.codebases[0], links)), ["ok", "1 test that cites it runs; an implication has no code to run"]);
  // With a known bug in another language, the languages it runs in come before the implication's words.
  t.results.go = { runs: 1, bug: 1, bugs: ["b"], bugRuns: { b: 1 }, state: "bug", ran: false };
  assert.match(T.ruleRow(ruleOf(links, Q1), { ...links.codebases[0], langs: ["go", "rust"] }, links).text, / · its test skips for a known bug in go, and runs in rust; an implication has no code to run$/);
  delete t.results.go;
  assert.deepStrictEqual(rust(), ["none", "rust: each spec requirement it cites is an implication here, with no code to run", ""]);
  // A language where the test didn't run has no row there: its result already says so.
  const notRan = [...links.runs.MPL.langs].filter(l => !P.ranHere(t.results[l]));
  const named = tests_(T.viewOf(links, ps, "test", t.id)).lines.flatMap(x => String(x[1]).split(":")[0].split(/, | and /));
  assert.deepStrictEqual([notRan.length > 0, notRan.filter(l => named.includes(l))], [true, []]);
});

test("a known bug's words name each test whole, never cut mid-phrase", () => {
  const name = "the GenerateDataKey reply KeyId must be a key ARN, not an alias ARN or a key ID alone";
  const t = { cls: "AwsKmsKeyringTest", name, methods: 1 };
  assert.strictEqual(P.skipsWords([{ test: t, k: 2, n: 5 }]), `2 of 5 runs of AwsKmsKeyringTest: ${name}`);
  // Two tests of one class name the class once.
  const u = { cls: "AwsKmsKeyringTest", name: "the Encrypt reply KeyId must be a key ARN", methods: 1 };
  assert.strictEqual(P.skipsWords([{ test: u, k: 2, n: 5 }, { test: t, k: 2, n: 5 }]), `2 of 5 runs of AwsKmsKeyringTest: the Encrypt reply KeyId must be a key ARN and 2 of 5 runs of ${name}`);
});

test("a pair test that passes every run counts the runs of every pair, not one language's", () => {
  const ok = [[1, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]];
  const cases = ["go-v1->go-v1", "go-v1->rust-v1", "rust-v1->go-v1", "rust-v1->rust-v1"].map(p => ({ c: "MultiKeyringTest", n: `[multi] a keyring must be defined ${p} {1}`, r: ok, why: {}, err: {} }));
  const links = build({ cases }), t = testNamed(links, "mustBeDefined");
  assert.deepStrictEqual([t.results.go.runs, t.results.rust.runs], [3, 3]);
  assert.strictEqual(T.summaryOf(t, links), "passes all 4 runs, one for each pair of languages");
  // Its tab counts the same 4, not each language's 3.
  assert.deepStrictEqual(T.resultItems(t, links).map(i => [i.state, i.text])[0], ["ok", "go and rust: passes all 4 runs, one for each pair of languages"]);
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
  // So go didn't run it as its own: a rule's "runs it" counts rust only.
  assert.deepStrictEqual([P.ranHere(t.results.go), P.ranHere(t.results.rust)], [false, true]);
  assert.strictEqual(P.runWords(t.results.go), "1 of 2 runs pass, 1 skip for a known bug");
  assert.deepStrictEqual(build({ cases }).bugs.find(b => b.id === "go-bug").langs.go, [t.id]);
});

test("a test cites the spec requirements of the model class it checks against, and a unit test of commons never needs a spec requirement", () => {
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

test("two spec requirements one report holds side by side stay two spec requirements, by case and by length, and a test cites the one it quotes", () => {
  const SHORT = "MUST output the modified encryption materials.", LONG = "If all Encrypt calls succeed, OnEncrypt MUST output the modified encryption materials.";
  const LOWER = "the [ciphertext](#x) MUST be the response `CiphertextBlob`.", UPPER = "The [ciphertext](#x) MUST be the response `CiphertextBlob`.";
  const i = inputs();
  for (const cb of i.codebases) for (const q of [SHORT, LONG, LOWER, UPPER]) cb.specs[SPEC].reqs.push(req("onencrypt", q, []));
  i.sources[0].text = SOURCE.replace(`//# ${Q2}`, `//# ${LONG}\n        //= spec/${SPEC}#onencrypt\n        //= type=test\n        //# ${UPPER}`);
  const links = L.build(i), t = testNamed(links, "failsWhenGeneratorFails");
  const quotes = links.rules.filter(r => r.section === "onencrypt").map(r => r.quote);
  assert.deepStrictEqual([SHORT, LONG, LOWER, UPPER].map(q => quotes.includes(q)), [true, true, true, true]);
  assert.deepStrictEqual(t.rules.map(id => links.rules.find(r => r.id === id).quote).sort(), [LONG, UPPER].sort());
});

test("a spec requirement that the change quotes only in other words leads with the change's words and names the report that words it differently", () => {
  const i = inputs();
  const NEW = "If the generator keyring fails OnEncrypt, this OnEncrypt MUST fail too.";
  i.sources[0].text = SOURCE.replace(`//# ${Q2}`, `//# ${NEW}`);
  // No report's annotation quotes Q2, so only the test quotes the rule, in its own words.
  for (const cb of i.codebases) for (const r of cb.specs[SPEC].reqs) if (r.q === Q2) r.ann = [];
  const links = L.build(i), r = links.rules.find(x => x.section === "onencrypt" && x.reportQuote);
  assert.deepStrictEqual([r.quote, r.reportQuote, r.reworded], [NEW, Q2, []]);
  const said = T.viewOf(links, P.problemsOf(links), "rule", r.id).sections.find(s => s.id === "reworded");
  assert.deepStrictEqual(said.shown.map(x => [x.text, x.sub]), [[`“${Q2}”`, "rust#211's rust duvet report and the Dafny duvet report's words, which say “also” where the words above say “too”; the change's tests and code quote the words above"]]);
  // A report from main is main's.
  links.codebases.find(c => c.repo === MPL).from = "main";
  assert.match(T.viewOf(links, P.problemsOf(links), "rule", r.id).sections.find(s => s.id === "reworded").shown[0].sub, /and main's Dafny duvet report's words/);
  // A second wording of the change's says it is another, as the words above are the change's own, not a report's.
  r.reworded = ["If the generator keyring fails, OnEncrypt MUST fail."];
  const two = T.viewOf(links, P.problemsOf(links), "rule", r.id).sections.find(s => s.id === "reworded");
  assert.deepStrictEqual(two.shown.map(x => x.sub).slice(1), ["another test or finding of the change quotes it this way"]);
});

test("a spec requirement that the change quotes in other words keeps the report's words when a test or reach finding of the change quotes them too", () => {
  const NEW = "If the generator keyring fails OnEncrypt, this OnEncrypt MUST fail too.";
  const base = () => { const i = inputs(); i.sources[0].text = SOURCE.replace(`//# ${Q2}`, `//# ${NEW}`);
    for (const cb of i.codebases) for (const r of cb.specs[SPEC].reqs) if (r.q === Q2) r.ann = []; return i; };
  const q2 = links => links.rules.find(x => x.section === "onencrypt" && [x.quote, x.reportQuote].includes(Q2));
  // Only the reworded test: the change's words lead.
  assert.strictEqual(q2(L.build(base())).quote, NEW);
  // Another test quotes the report's words as they are.
  const i = base();
  i.sources[0].text = i.sources[0].text.replace(`        //# ${Q1}`, `        //# ${Q1}\n        //= spec/${SPEC}#onencrypt\n        //= type=test\n        //# ${Q2}`);
  assert.deepStrictEqual([q2(L.build(i)).quote, q2(L.build(i)).reportQuote], [Q2, undefined]);
  // A reach finding quotes them as they are, or quotes part of them.
  const finding = quote => ({ state: "ok", test_annotation: { repository: COMMONS, commit: "s101", path: TEST_FILE, line: 18 }, requirement: { target: `spec/${SPEC}#onencrypt`, quote } });
  for (const quote of [Q2, "this OnEncrypt MUST also fail."]) {
    const j = base();
    j.codebases[0].reach = { state: "done", mode: "changed", findings: [finding(quote)] };
    assert.strictEqual(q2(L.build(j)).quote, Q2, quote);
  }
});

test("a test that quotes a newer wording of a spec requirement cites that spec requirement; one whose words are no spec requirement of a spec a report reads is a new test that checks no spec requirement", () => {
  const i = inputs();
  i.sources[0].text = SOURCE.replace(`//# ${Q2}`, "//# If the generator keyring fails OnEncrypt, this OnEncrypt MUST fail too.");
  let links = L.build(i), t = testNamed(links, "failsWhenGeneratorFails");
  const q2 = ruleOf(links, Q2);
  assert.ok(t.rules.includes(q2.id) && q2.tests.includes(t.id) && t.reworded.includes(q2.id), JSON.stringify(t.rules));
  // The rule's tab says the change quotes it in other words, and in which.
  const said = T.viewOf(links, P.problemsOf(links), "rule", q2.id).sections.find(s => s.id === "reworded");
  assert.deepStrictEqual(said.shown.map(x => x.text), ["“If the generator keyring fails OnEncrypt, this OnEncrypt MUST fail too.”"]);
  // A reach finding in those words is about that rule too.
  const x = { state: "ok", test_annotation: { repository: COMMONS, commit: "s101", path: TEST_FILE, line: 8 }, requirement: { target: `spec/${SPEC}#onencrypt`, quote: "If the generator keyring fails OnEncrypt, this OnEncrypt MUST fail too." } };
  const r = inputs({ reach: { state: "done", mode: "changed", findings: [x] } });
  r.sources[0].text = i.sources[0].text;
  const both = L.build(r);
  assert.deepStrictEqual(both.reach.map(f => f.rule), [q2.id]);
  // The same other words, from the test and the finding, are said once.
  assert.deepStrictEqual(ruleOf(both, Q2).reworded, ["If the generator keyring fails OnEncrypt, this OnEncrypt MUST fail too."]);
  // A finding in words of its own adds them.
  const own = inputs({ reach: { state: "done", mode: "changed", findings: [{ ...x, requirement: { ...x.requirement, quote: "If the generator keyring fails OnEncrypt, this OnEncrypt MUST also abort." } }] } });
  assert.deepStrictEqual(ruleOf(L.build(own), Q2).reworded, ["If the generator keyring fails OnEncrypt, this OnEncrypt MUST also abort."]);
  i.sources[0].text = SOURCE.replace(`//# ${Q2}`, "//# Some words that no spec has ever said about any keyring.");
  links = L.build(i);
  assert.ok(texts(links, P.problemsOf(links)).includes("new: MultiKeyringTest: fails when generator fails: it quotes “Some words that no spec has ever said about any keyring.”, which is no spec requirement"),
    texts(links, P.problemsOf(links)).join("\n"));
  // Its line opens the test, as every line about one test does.
  assert.deepStrictEqual(P.problemsOf(links).find(p => p.kind === "no-rule").thing, { kind: "test", id: testNamed(links, "failsWhenGeneratorFails").id });
});

test("a test that quotes a spec requirement a spec PR of the change adds cites a spec requirement, though no report holds it yet", () => {
  const NEW = "If the generator keyring is missing, this OnEncrypt MUST fail at once.";
  const spec = pr("awslabs/aws-encryption-sdk-specification", 333, { files: [{ path: SPEC, status: "modified", patch: `@@ -1,1 +1,2 @@\n line\n+${NEW}` }] });
  const i = inputs({ prs: [spec] });
  i.sources[0].text = SOURCE.replace(`//# ${Q2}`, `//# ${NEW}`);
  const links = L.build(i), t = testNamed(links, "failsWhenGeneratorFails");
  assert.deepStrictEqual(t.specRules.map(x => x.quote), [NEW]);
  assert.ok(!P.problemsOf(links).some(p => p.kind === "no-rule"), texts(links, P.problemsOf(links)).join("\n"));
  // The same words with no spec PR are no spec requirement.
  const none = inputs();
  none.sources[0].text = i.sources[0].text;
  assert.ok(P.problemsOf(L.build(none)).some(p => p.kind === "no-rule"));
});

test("a run says what it built each language from: the PR its Override line names, at the commit it built", () => {
  const i = inputs();
  i.prs[1].named = true;
  i.runs.MPL.built = [{ lang: "rust", repo: RUST, ref: "old", commit: "o211" }, { lang: "go", repo: MPL, ref: "m", commit: "m1" }];
  let links = L.build(i);
  assert.deepStrictEqual([links.runs.MPL.from.rust, links.runs.MPL.from.go, links.runs.MPL.built.rust.head], ["rust#211", "main", false]);
  assert.strictEqual(T.viewOf(links, [], "library", "MPL|rust").sections.find(s => s.id === "results").shown[0].sub, "built from rust#211 at o211, not its head s211");
  // Its run counts are written as every other count is, with commas.
  for (const t of links.tests.filter(t => t.lib === "MPL" && t.results.rust)) t.results.rust = { ...t.results.rust, pass: 617, fail: 0, bug: 0, unsupported: 0, contract: 0, partner: 0, skip: 0 };
  assert.match(T.viewOf(links, [], "library", "MPL|rust").sections.find(s => s.id === "results").shown[0].text, /^\d,\d{3} of \d,\d{3} runs pass$/);
  // A second rust PR of the change that the run didn't build: its tests didn't run, and a bug it declares is no problem.
  i.prs.push(pr(RUST, 212, { files: [{ path: "mpl/test-server/bug-config.json", status: "modified", patch: '@@ -1 +1 @@\n-[]\n+["new-bug"]' }] }));
  i.configs = [{ lib: "MPL", lang: "rust", repo: RUST, pr: `${RUST}#212`, bugs: { head: ["new-bug"], base: [] } }];
  links = L.build(i);
  const ps = P.problemsOf(links);
  assert.ok(texts(links, ps).includes("unmeasured: rust#212 isn't in the commons test server run: rust results are from rust#211"), texts(links, ps).join("\n"));
  assert.ok(!ps.some(p => p.kind === "bug" && p.fields.bug === "new-bug"));
  // A PR under the built PR in its stack is built with it, so the run holds its code.
  i.prs[i.prs.length - 1].over = [`${RUST}#211`];
  assert.ok(!texts(L.build(i), P.problemsOf(L.build(i))).some(t => t.includes("rust#212 isn't in the commons test server run")));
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
  assert.ok(texts(links, ps).includes("unmeasured: Couldn't read the MPL test sources: GitHub had an error (502); try again"), texts(links, ps).join("\n"));
  const v = P.verdictOf(ps, links);
  assert.deepStrictEqual([v.ready, v.text, v.note], [false, "Not ready: 1 thing to fix; 2 things to look at; 1 thing couldn't be read: the MPL test sources, because GitHub had an error (502); try again", ""]);
  // Its parts come apart too, so a page that lays them out splits none of them on the "; " in GitHub's words.
  assert.deepStrictEqual([v.head, v.also], ["Not ready: 1 thing to fix", ["2 things to look at", "1 thing couldn't be read: the MPL test sources, because GitHub had an error (502); try again"]]);
  // Per-test coverage feeds only view 2: the count stands, and the change still isn't ready.
  i.readErrors = [{ what: "rust#211's per-test coverage", why: "GitHub answered 500", feeds: "views", langs: ["rust"] }];
  i.coverage = { MPL: { rows: [], unread: ["rust"] } };
  links = L.build(i); ps = P.problemsOf(links);
  assert.deepStrictEqual(P.verdictOf(ps, links).text, "Not ready: 1 thing to fix; 2 things to look at");
  // No second line says the rust server wrote no per-test coverage: it couldn't be read.
  assert.ok(!links.unmeasured.some(u => u.kind === "lines"), JSON.stringify(links.unmeasured));
  // A copy that a newer one replaced says nothing.
  i.readErrors = [{ what: "an older report", why: "GitHub answered 500", feeds: "none" }];
  assert.ok(!L.build(i).unmeasured.some(u => u.kind === "read"));
  // With nothing to fix and a read that failed, the first line says what couldn't be read, and why.
  const j = inputs({ cases: CASES().slice(2) });
  j.codebases = [];
  j.readErrors = [{ what: "the MPL test sources", why: "GitHub answered 502" }];
  const l3 = L.build(j), v3 = P.verdictOf(P.problemsOf(l3), l3);
  assert.deepStrictEqual([v3.ready, v3.text], [false, "Nothing to fix in what was read; 1 thing couldn't be read: the MPL test sources, because GitHub had an error (502); try again"]);
});

test("while checks are still read, the first line says what it has so far and how many checks are left, never Ready", () => {
  const i = inputs();
  i.reading = { left: 9 };
  const l = L.build(i), v = P.verdictOf(P.problemsOf(l), l);
  assert.deepStrictEqual([v.ready, v.reading, v.head, v.text], [false, true, "Not ready so far: 1 to fix", "Not ready so far: 1 to fix · 2 things to look at · still reading 9 checks"]);
  const j = inputs({ cases: CASES().slice(2) });
  j.codebases = [];
  j.reading = { left: 1 };
  const l2 = L.build(j), v2 = P.verdictOf(P.problemsOf(l2), l2);
  assert.strictEqual(v2.ready, false);
  assert.match(v2.text, /^Reading \d+ PRs? · still reading 1 check$/);
  assert.match(V.verdictHtml(T.changeOf(l2, P.problemsOf(l2)), "#101"), /^<div class="verdict reading"><i class="spin"><\/i> Reading \d+ PRs?/);
});

test("drafts, reviews and stacked PRs are the PRs' state: one grey line under Nothing to fix, never counted", () => {
  const j = inputs({ cases: CASES().slice(2) });
  j.codebases = [];
  for (const p of j.prs) p.draft = true;
  j.prs[1].review = "REVIEW_REQUIRED";
  j.prs[1].waitsOn = { repo: COMMONS, n: 124 };
  const l = L.build(j), ps = P.problemsOf(l);
  assert.deepStrictEqual(P.verdictOf(ps, l), { ready: true, running: false, text: "Nothing to fix", head: "Nothing to fix", also: [],
    state: "commons#101 and rust#211 are drafts · rust#211 needs a review · rust#211 merges after commons#124", note: "" });
  // No group lists them, and no thing's view calls them a problem.
  assert.ok(!T.changeOf(l, ps).groups.some(g => g.lines.some(x => /draft|review|merges after/.test(x.text))));
  assert.deepStrictEqual(T.viewOf(l, ps, "pr", `${RUST}#211`).problems, []);
  // A change of one open PR says its state in short words.
  const one = inputs({ cases: CASES().slice(2) });
  one.codebases = [];
  one.prs = [one.prs[0]];
  Object.assign(one.prs[0], { draft: true, review: "REVIEW_REQUIRED", waitsOn: { repo: COMMONS, n: 124 } });
  const l1 = L.build(one);
  assert.strictEqual(P.verdictOf(P.problemsOf(l1), l1).state, "Draft · needs a review · merges after commons#124");
});

test("a test's tab: a spec requirement it checks that is fine has no words beside it", () => {
  const { links, ps } = all();
  const ok = T.viewOf(links, ps, "test", testNamed(links, "mustBeDefined").id).sections.find(s => s.id === "rules").shown.filter(i => i.state === "ok");
  assert.ok(ok.length && ok.every(i => !i.sub), JSON.stringify(ok));
});

test("a stateful test's tab links to no web page of the dashboard", () => {
  const { links, ps } = all();
  const t = testNamed(links, "mustBeDefined");
  t.body = "Stateful.of(driver, cache, model).sending(randomCalls(CLOCK_MOVES)).oneAtATimeThenParallel();";
  const v = T.viewOf(links, ps, "test", t.id);
  assert.ok(v.sections.length);
  assert.ok(v.sections.every(s => s.shown.every(i => !(i.open && i.open.page))), JSON.stringify(v.sections.map(s => s.id)));
  assert.doesNotMatch(V.thingHtml(v), /data-page=/);
});

test("a problem line keeps its link, and the change's PR list names one PR as the PR in this change", () => {
  const i = inputs(); i.prs[1].mergeableState = "dirty";
  const links = L.build(i), v = T.viewOf(links, P.problemsOf(links), "change", links.source);
  assert.strictEqual(v.problems.find(l => l.kind === "merge-conflicts").url, i.prs[1].url);
  assert.strictEqual(T.KIND.change.relations.find(r => r.id === "prs").label([{}], {}, links), "The PR in this change");
});

test("the state line puts a draft first, then a review, then the merge order", () => {
  const i = inputs(); i.prs = i.prs.slice(0, 1); i.prs[0].draft = true; i.prs[0].review = "REVIEW_REQUIRED"; i.prs[0].waitsOn = { repo: COMMONS, n: 124 };
  const links = L.build(i), ps = P.problemsOf(links);
  const shuffled = [...ps].reverse();
  assert.strictEqual(P.stateOf(shuffled, links), P.stateOf(ps, links));
  assert.match(P.stateOf(shuffled, links), /^Draft · .*merges after commons#124$/);
});

test("a PR the change merges after, outside the change, with merge conflicts is a thing to fix; one inside it says its own", () => {
  const j = inputs({ cases: CASES().slice(2) });
  j.codebases = [];
  j.prs[1].waitsOn = { repo: RUST, n: 180, conflicted: { repo: RUST, n: 178 } };
  const l = L.build(j), ps = P.problemsOf(l);
  // The conflicts are two PRs down: the line says how far, and the PR rows say which PR each merges after.
  assert.deepStrictEqual(texts(l, ps).filter(t => /conflicts/.test(t)), ["merge: rust#178, 2 PRs below rust#211, has merge conflicts"]);
  // A PR's own row says it without its own name, and its fix is on rust#178's branch.
  assert.strictEqual(P.ownOf(ps.find(p => p.kind === "merge-base-conflicts")), "rust#178, 2 PRs below, has merge conflicts");
  // When the PR it merges after has the conflicts itself, the line names only that one.
  j.prs[1].waitsOn = { repo: RUST, n: 178, conflicted: { repo: RUST, n: 178 } };
  const l1 = L.build(j);
  assert.deepStrictEqual(texts(l1, P.problemsOf(l1)).filter(t => /conflicts/.test(t)), ["merge: rust#178, below rust#211, has merge conflicts"]);
  // Three PRs down, the line says how far, not a PR in between that the conflict isn't under.
  j.prs[1].waitsOn = { repo: RUST, n: 180, conflicted: { repo: RUST, n: 178 }, chain: [{ repo: RUST, n: 180 }, { repo: RUST, n: 179 }, { repo: RUST, n: 178 }] };
  const l4 = L.build(j);
  assert.deepStrictEqual(texts(l4, P.problemsOf(l4)).filter(t => /conflicts/.test(t)), ["merge: rust#178, 3 PRs below rust#211, has merge conflicts"]);
  // A PR of the change in the middle of that stack says it on its own line, so rust#211's line is left out.
  j.prs.push(pr(RUST, 179, { waitsOn: { repo: RUST, n: 178, conflicted: { repo: RUST, n: 178 }, chain: [{ repo: RUST, n: 178 }] } }));
  const l5 = L.build(j);
  assert.deepStrictEqual(texts(l5, P.problemsOf(l5)).filter(t => /conflicts/.test(t)), ["merge: rust#178, below rust#179, has merge conflicts"]);
  j.prs.pop();
  j.prs[1].waitsOn = { repo: RUST, n: 180, conflicted: { repo: RUST, n: 178 } };
  assert.deepStrictEqual(ps.find(p => p.kind === "merge-base-conflicts").fixes, { id: `${RUST}#178`, repo: RUST, n: 178, name: "rust#178" });
  // The page's line carries what a Kiro job's key is made of: the problem's id, kind, PR and the PR it fixes.
  const mb = ps.find(p => p.kind === "merge-base-conflicts");
  const line = T.changeOf(l, ps).groups.flatMap(g => g.lines).find(x => (x.problems || []).some(p => p.kind === "merge-base-conflicts"));
  assert.deepStrictEqual(line.problems.find(p => p.kind === "merge-base-conflicts"), { id: mb.id, kind: "merge-base-conflicts", pr: mb.pr, fixes: { id: `${RUST}#178` } });
  // A stack of two PRs of the change over a PR outside it with conflicts: only the lower PR's line says it, so
  // one conflict is one thing to fix.
  j.prs.push(pr(RUST, 180, { waitsOn: { repo: RUST, n: 178, conflicted: { repo: RUST, n: 178 } } }));
  const l3 = L.build(j), ps3 = P.problemsOf(l3);
  assert.deepStrictEqual(texts(l3, ps3).filter(t => /conflicts/.test(t)), ["merge: rust#178, below rust#180, has merge conflicts"]);
  assert.match(P.verdictOf(ps3, l3).text, /^Not ready: 1 thing to fix\b/);
  j.prs.pop();
  j.prs.push(pr(RUST, 178, { mergeableState: "dirty" }));
  const l2 = L.build(j), ps2 = P.problemsOf(l2);
  assert.deepStrictEqual(texts(l2, ps2).filter(t => /conflicts/.test(t)), ["merge: rust#178 has merge conflicts with main"]);
});

test("what CI checked and found fine is one grey line per PR, never counted", () => {
  const i = inputs();
  i.prs[1].checked = { lines: ["mpl"], branches: ["mpl"], mutation: ["mpl"] };
  i.prs[1].measured = { lines: 3, branches: 1, mutants: 2 };
  const links = L.build(i), ps = P.problemsOf(links);
  assert.ok(texts(links, ps).includes("checked: rust#211's own CI: every line it changes runs, every branch is taken and no mutant survives"), texts(links, ps).join("\n"));
  i.prs[1].findings = [{ kind: "mutant-survived", file: "mpl/src/keyring/multi_keyring.rs", line: 11, evidence: { mutant: { description: "x" } } }];
  const l2 = L.build(i);
  assert.ok(texts(l2, P.problemsOf(l2)).includes("checked: rust#211's own CI: every line it changes runs and every branch is taken"));
  // A line no test runs takes "every line it changes runs" out.
  i.prs[1].findings = [{ kind: "line-not-run", file: "mpl/src/keyring/multi_keyring.rs", line: 11, end_line: 11 }];
  const l3 = L.build(i);
  assert.ok(texts(l3, P.problemsOf(l3)).includes("checked: rust#211's own CI: every branch is taken and no mutant survives"), texts(l3, P.problemsOf(l3)).join("\n"));
});

test("a check whose results hold none of the lines a PR changes checked nothing: no tick, and a Not measured line says why", () => {
  // A comment line is no code: it isn't counted as a line the coverage can't see.
  const i = inputs({ rustFiles: [{ path: "mpl/src/keyring/multi_keyring.rs", status: "modified", patch: "@@ -10,2 +10,4 @@\n line\n+new\n+    //# a MUST spec requirement\n line" }] });
  i.prs[1].checked = { lines: ["mpl"], branches: ["mpl"], mutation: ["mpl"] };
  i.prs[1].findings = [];
  i.prs[1].measured = { lines: 0, branches: 0, mutants: 0 };
  let links = L.build(i), lines = texts(links, P.problemsOf(links));
  assert.ok(!lines.some(l => l.startsWith("checked:")), lines.join("\n"));
  assert.ok(lines.includes("unmeasured: rust#211's own CI: its coverage doesn't count the 1 line of code it changes, because rust's coverage can't see the lines inside an #[async_trait] method, other than the lines that branch, like an if, so no test is known to run it"), lines.join("\n"));
  // An older pr-findings without counts: the commons run's coverage says which changed lines are counted.
  delete i.prs[1].measured;
  i.coverage = { MPL: { rows: [], counted: [{ lang: "rust", repo: RUST, files: { "mpl/src/keyring/multi_keyring.rs": [1, 2] } }] } };
  links = L.build(i); lines = texts(links, P.problemsOf(links));
  assert.ok(!lines.some(l => l.startsWith("checked:")), lines.join("\n"));
  const changed = links.files.find(f => f.pr === `${RUST}#211` && f.kind === "library").lines;
  i.coverage.MPL.counted[0].files["mpl/src/keyring/multi_keyring.rs"] = changed;
  links = L.build(i);
  // The commons run's coverage counts lines, not branches or mutants.
  assert.ok(texts(links, P.problemsOf(links)).includes("checked: rust#211's own CI: every line it changes runs"), texts(links, P.problemsOf(links)).join("\n"));
  // A PR the commons run didn't build: that run's coverage says nothing of it, so nothing is claimed either way.
  i.coverage.MPL.counted[0].files["mpl/src/keyring/multi_keyring.rs"] = [];
  links = L.build(i);
  links.unmeasured.push({ id: "u", kind: "unbuilt", pr: `${RUST}#211`, state: "none", why: "rust results are from rust#179" },
    { id: "f", kind: "findings", pr: `${RUST}#211`, state: "none", why: "its CI is still running" });
  lines = texts(links, P.problemsOf(links));
  assert.ok(!lines.some(l => l.startsWith("checked:") || /counts none of|doesn't count the/.test(l)), lines.join("\n"));
  // Its tab is titled in view 1's words, not by its kind, and opens the PR whose own CI checked it.
  const u = T.viewOf(links, P.problemsOf(links), "unmeasured", "u");
  assert.strictEqual(u.title, "rust#211 isn't in the commons test server run");
  // Its sections are the PR alone: the line above already says whose results they are.
  assert.deepStrictEqual(u.sections.map(s => s.id), ["pr"]);
  assert.deepStrictEqual(u.sections.find(s => s.id === "pr").shown[0].open, { kind: "pr", id: `${RUST}#211` });
  // Another kind of note has no PR section, and its title names what wasn't measured.
  const f = T.viewOf(links, P.problemsOf(links), "unmeasured", "f");
  assert.deepStrictEqual([f.title, f.sections.map(s => s.id)], ["rust#211's lines no test runs and mutants", ["why"]]);
});

test("a PR whose checks couldn't be read is never Nothing to fix; what to review and mutants with no reason are said", () => {
  const i = inputs({ cases: CASES().slice(2) });
  i.codebases = [];
  i.prs[1].ci = { error: "GitHub answered 502" };
  let links = L.build(i), ps = P.problemsOf(links);
  assert.deepStrictEqual(P.verdictOf(ps, links).text, "Nothing to fix in what was read; 1 thing couldn't be read: rust#211's checks, because GitHub had an error (502); try again");
  // The PR list page's title says the same: a read that failed is never "Nothing to fix" there either.
  assert.strictEqual(require("./things.js").prListOf(links, ps).summary, `${links.prs.length} PRs · Nothing to fix in what was read; 1 thing couldn't be read: rust#211's checks, because GitHub had an error (502); try again`);
  // A new API is to review: its own group, not counted.
  delete i.prs[1].ci;
  i.prs[1].findings = [{ kind: "api-new", file: "mpl/src/a.rs", line: 5, what: "New API: A.", evidence: { lib: "mpl", api: "a", name: "A" } }];
  links = L.build(i); ps = P.problemsOf(links);
  assert.ok(texts(links, ps).includes("review: rust#211 adds the API A"), texts(links, ps).join("\n"));
  assert.deepStrictEqual(P.verdictOf(ps, links).ready, true);
  // A mutant that no test catches and no reason explains is a thing to fix.
  const mutant = (status, reason) => ({ status, reason, file: "mpl/src/a.rs", line: 1, description: "x" });
  links.mutation = [{ comp: { spec: SPEC, name: "Multi-Keyring", implementations: [{ lib: "MPL", lang: "rust" }] }, data: { mutation: { "MPL|rust": { status: "done",
    parts: [{ results: { reasons: { list: [{ title: "Equivalent" }] }, mutants: [mutant("survived"), mutant("not_covered"), { ...mutant("survived", "Equivalent"), description: "y" }, mutant("killed")] } }] } } } }];
  ps = P.problemsOf(links);
  assert.ok(texts(links, ps).some(l => /^new: .*: 2 of the 3 rust mutants that no test catches have no reason$/.test(l)), texts(links, ps).join("\n"));
  assert.deepStrictEqual(P.verdictOf(ps, links).ready, false);
  // Mutants in a language whose code the change doesn't edit are in existing code.
  links.mutation[0].data.mutation = { "MPL|go": links.mutation[0].data.mutation["MPL|rust"] };
  ps = P.problemsOf(links);
  assert.ok(texts(links, ps).some(l => /^existing: .*: 2 of the 3 go mutants that no test catches have no reason$/.test(l)), texts(links, ps).join("\n"));
  // Their reasons go in commons, so the line is the commons PR's, on its PR list row.
  const commons = links.prs.find(p => p.repo === COMMONS);
  assert.strictEqual(ps.find(p => p.kind === "no-reason").pr, commons.id);
  // The line opens the mutation testing page of its library and language, not the component's page.
  assert.deepStrictEqual(ps.find(p => p.kind === "no-reason").thing, { kind: "cell", id: "mutants|MPL|go" });
  assert.ok(T.prListOf(links, ps).rows.find(r => r.id === commons.id).fixes.some(x => /have no reason/.test(x.text)));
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
    // Its row in a list is a fact too, not a warning.
    assert.strictEqual(T.testItem(t, links).state, "info");
  }
});

test("the old-gap spec requirement asks whether the change edits a file the language's annotations of the component are in", () => {
  // rust#211 edits multi_keyring.rs, where rust's annotations of the multi-keyring are.
  let links = build();
  const cb = links.codebases.find(c => c.key === "MPL|rust");
  assert.strictEqual(P.editsComponent(links, cb, SPEC), true);
  // An edit to another rust file of the library isn't an edit of the component.
  links = build({ rustFiles: [{ path: "mpl/src/keyring/other.rs", status: "modified", patch: "@@ -1,1 +1,1 @@\n-a\n+b" }] });
  assert.ok(links.edited.has("MPL|rust"));
  assert.strictEqual(P.editsComponent(links, links.codebases.find(c => c.key === "MPL|rust"), SPEC), false);
});

test("a language has a component when a test of it runs there, even with no annotation and no edit", () => {
  const links = build();
  // failsWhenGeneratorFails runs (and fails) in java; nothing runs in python.
  assert.strictEqual(P.hasComponent(links, { key: "X|java", lib: "MPL", langs: ["java"] }, SPEC), true);
  assert.strictEqual(P.hasComponent(links, { key: "X|python", lib: "MPL", langs: ["python"] }, SPEC), false);
});

test("a known bug's line counts only the runs of the tests the change adds or edits", () => {
  const cases = CASES();
  // encryptsAndDecrypts isn't the change's; give it a go-bug skip in go too.
  cases[2].r[1] = [0, 0, 0, 0, 1];
  cases[2].why = { "KNOWN BUG go-bug": { go: 1 } };
  const links = build({ cases }), b = L.get(links, "bug", "go-bug");
  assert.deepStrictEqual(P.bugSkips(links, b, "go", true).map(x => x.test.method), ["failsWhenGeneratorFails"]);
  assert.deepStrictEqual(P.bugSkips(links, b, "go").map(x => x.test.method).sort(), ["encryptsAndDecrypts", "failsWhenGeneratorFails"]);
});

test("a kind of thing outside links.js's own lists is looked up from the list it names", () => {
  const links = { ...build(), errors: [{ code: "E1", words: "bad" }] };
  assert.deepStrictEqual(L.get(links, "error", "E1", "errors", "code"), { code: "E1", words: "bad" });
  assert.strictEqual(L.get(links, "error", "E1"), null);
});

// ---------- problems.js ----------
test("a gap in code the change doesn't edit is a grey old gap, even on a spec requirement a new test cites; in code it edits, it is new", () => {
  const { links, ps } = all();
  const lines = texts(links, ps);
  // The change edits rust's code, not Dafny's: Dafny's missing annotation of Q2 is old.
  assert.ok(!lines.some(l => l.includes("annotation cites")), lines.join("\n"));
  assert.ok(!lines.some(l => l.includes("each child keyring")), "Q4 is old: nothing the change adds cites it");
  assert.deepStrictEqual(P.oldGapsOf(links, ps).map(o => o.text), ["Multi-Keyring: 1 old spec requirement no test cites, 2 spec requirements no Dafny annotation cites, 1 spec requirement whose new tests the Dafny test servers don't support"]);
  assert.strictEqual(ps.find(p => p.kind === "rule-no-cite").group, "old");
  // An MPL PR that edits the Dafny file with the component's annotations makes the same gap new, and counted.
  const dfy = "AwsCryptographicMaterialProviders/dafny/AwsCryptographicMaterialProviders/src/Keyrings/MultiKeyring.dfy";
  const edited = all({ dafnyFile: dfy, prs: [pr(MPL, 7, { files: [{ path: dfy, status: "modified", patch: "@@ -5,1 +5,1 @@\n-a\n+b" }] })] });
  const l2 = texts(edited.links, edited.ps);
  assert.ok(l2.includes(`new: “${Q2}”: no Dafny annotation cites it`), l2.join("\n"));
  assert.notStrictEqual(P.verdictOf(edited.ps, edited.links).text, P.verdictOf(edited.ps.filter(p => p.kind !== "rule-no-cite"), edited.links).text);
});

test("a language with none of a component's code, edits or test runs lacks none of its spec requirements", () => {
  const native = { key: "MPL|java-native", label: "java-native", lib: "MPL", langs: ["java-native"], repo: "aws/aws-crypto-tools-java", dir: "mpl", from: "main", state: "done", ref: "j1",
    specs: { [SPEC]: { title: "Multi-Keyring", reqs: [req("inputs", Q1, []), req("onencrypt", Q2, [])] } } };
  const { links, ps } = all({ codebases: [native] });
  assert.ok(!texts(links, ps).some(l => l.includes("java-native")), texts(links, ps).join("\n"));
});

test("the new tests of a spec requirement that a language's test server doesn't support say so, not that no test checks it", () => {
  const cases = CASES();
  cases[1].r[1] = [0, 0, 1, 0, 0]; cases[1].r[2] = [0, 0, 1, 0, 0]; cases[1].why = {};
  const { links, ps } = all({ cases });
  // Dafny's code isn't the change's, so it is an old gap, said once on the component's grey line.
  assert.ok(!texts(links, ps).some(l => l.includes("don't support")), texts(links, ps).join("\n"));
  assert.match(P.oldGapsOf(links, ps)[0].text, /2 spec requirements whose new tests the Dafny test servers don't support/);
  // When an MPL PR of the change marks the test's feature unsupported, it is the change's decision: one grey line.
  const decided = inputs({ cases, prs: [pr(MPL, 9, { files: [{ path: "test-server/mpl/go-v1-server/feature-config.json", status: "modified",
    patch: '@@ -1 +1 @@\n-  "unsupportedFeatures": []\n+  "unsupportedFeatures": ["multi"]' }] })] });
  decided.runs.MPL.servers[0].bugPath = "test-server/mpl/go-v1-server/bug-config.json";
  decided.runs.MPL.servers.push({ language: "java", repo: MPL, bugPath: "test-server/mpl/java-v1-server/bug-config.json", bugs: [], unsupported: [] });
  decided.prs[2].files.push({ path: "test-server/mpl/java-v1-server/feature-config.json", status: "modified", patch: decided.prs[2].files[0].patch });
  decided.configs = ["go", "java"].map(lang => ({ lib: "MPL", lang, repo: MPL, pr: `${MPL}#9`, unsupported: { head: ["multi"], base: [] } }));
  const d = L.build(decided), dps = P.problemsOf(d);
  assert.ok(texts(d, dps).includes("decided: MPL#9 marks the `multi` feature unsupported in the Dafny test servers, so 2 spec requirements aren't tested there"), texts(d, dps).join("\n"));
  assert.ok(!P.groupsOf(dps).find(g => g.id === "decided").counts);
  // The test's results there read as a fact, not a warning.
  const t = testNamed(d, "failsWhenGeneratorFails");
  assert.deepStrictEqual(T.resultItems(t, d).filter(i => /^go/.test(i.text)).map(i => [i.state, i.text]), [["info", "go and java: MPL#9 marks it unsupported"]]);
  // Each language under that row opens its own run, named by the language alone.
  assert.deepStrictEqual(T.resultItems(t, d).find(i => /^go/.test(i.text)).children, [{ text: "go", open: { kind: "run", id: `${t.id}|go` } }, { text: "java", open: { kind: "run", id: `${t.id}|java` } }]);
  assert.match(T.ruleRow(ruleOf(d, Q2), d.codebases[1], d).text, /MPL#9 marks its test unsupported$/);
  // A library where the component isn't found, as when its PR only turns the tests off, still has the decision.
  for (const c of d.components) c.codebases = [];
  assert.ok(texts(d, P.problemsOf(d)).some(t => /^decided: MPL#9 marks the `multi` feature unsupported/.test(t)), texts(d, P.problemsOf(d)).join("\n"));
});

test("a test that fails or skips for a known bug in a language the change doesn't edit is found in existing code", () => {
  const { links, ps } = all();
  const lines = texts(links, ps);
  assert.ok(lines.includes("existing: MultiKeyringTest: fails when generator fails fails in java"), lines.join("\n"));
  assert.ok(lines.includes("existing: Known bug go-bug skips 1 test, in go"), lines.join("\n"));
  // A test that skips for a bug in some runs only, in rust, which the change edits: in the new code, with its counts.
  assert.ok(lines.includes("new: Known bug go-bug skips 1 of 4 runs of 1 test, in rust"), lines.join("\n"));
  // Tests are counted on view 1's line; the bug's tab names each.
  const t = name => ({ cls: "K", name });
  assert.strictEqual(P.skipsCount([{ test: t("a"), k: 2, n: 5 }, { test: t("b"), k: 2, n: 5 }]), "4 runs of 2 new tests");
  assert.strictEqual(P.skipsCount([{ test: t("a"), k: 1, n: 1 }, { test: t("b"), k: 3, n: 3 }]), "all 4 runs of 2 new tests");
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
  // A contract test that the keyring turns off with a contract exception skips by design.
  cases[0].why = { "keyring contract exception: multi-keyring.md#onencrypt: it must fail": { go: 1, java: 1, rust: 1 } };
  const off = all({ cases });
  assert.ok(!off.ps.some(p => p.thing && p.thing.id === testNamed(off.links, "mustBeDefined").id), texts(off.links, off.ps).join("\n"));
  // Its reason reads without the spec section it starts with.
  assert.deepStrictEqual(testNamed(off.links, "mustBeDefined").results.go.contracts, ["it must fail"]);
});

test("CI's findings on the change's lines: lines no test runs as one block, a branch from its fields, mutants, the API and Smithy", () => {
  const f = (kind, line, more = {}) => ({ kind, file: "mpl/src/keyring/multi_keyring.rs", line, end_line: line, title: kind, ...more });
  const findings = [f("line-not-run", 11), f("line-not-run", 12), f("line-not-run", 20),
    f("branch-not-taken", 14, { what: "No test makes `x > 1` true.", evidence: { condition: "x > 1", outcome: "true" } }),
    f("branch-not-taken", 15, { what: "No test takes one of the 4 ways through this line." }),
    f("mutant-survived", 16, { evidence: { mutant: { description: "replace > with >=" } } }),
    f("mutant-not-covered", 30, { evidence: { mutants: [{}, {}] } }),
    f("mutant-not-covered", 31, { end_line: 32, evidence: { mutants: [{}, {}] } }),
    f("mutant-not-covered", 14, { evidence: { mutants: [{}, {}, {}] } }),
    f("api-option-new", 3, { what: "New option `clock` on the A.", evidence: { lib: "mpl", api: "a", name: "A", option: "clock" } }),
    f("api-option-new", 4, { what: "New option `clock` on the B.", evidence: { lib: "mpl", api: "b", name: "B", option: "clock" } }),
    f("api-new", 5, { what: "New API: Required encryption context CMM.", evidence: { lib: "mpl", api: "rec-cmm", name: "Required encryption context CMM" } }),
    { kind: "conformance-documented", file: "scripts/config.toml", line: 2, what: "The Rust name differs from the model name.", evidence: { id: "ns#CreateX" } },
    { kind: "conformance-documented", file: "scripts/config.toml", line: 3, what: "It takes a client.", why: ["Reason: Clients are cheap to clone."], evidence: { id: "member:ns#CreateYInput$kmsClient*" } }];
  const { links, ps } = all({ findings });
  // One file's findings are one line of view 1; its tab lists each, in its own words.
  const own = r => r.ps.filter(p => p.kind === "untested").map(p => `new: ${P.shortOf(p)}`);
  assert.ok(texts(links, ps).includes("new: multi_keyring.rs lines 11–32: no test makes 2 conditions go both ways; no test runs 3 lines; 7 mutants can't be caught"), texts(links, ps).join("\n"));
  const lines = [...texts(links, ps), ...own({ ps })];
  for (const want of ["new: No test runs multi_keyring.rs lines 11–12", "new: No test runs multi_keyring.rs line 20", "new: No test makes `x > 1` true (multi_keyring.rs line 14), and its 3 mutants can't be caught",
    "new: No test takes one of the 4 ways through this line (multi_keyring.rs line 15)", "new: No test catches `replace > with >=` at multi_keyring.rs line 16",
    "review: rust#211 adds the option `clock` to 2 APIs: A and B",
    "review: rust#211 adds the API Required encryption context CMM",
    "review: `CreateX` differs from the Smithy model: the Rust name differs from the model name",
    "review: the `kmsClient` input of `CreateY` differs from the Smithy model: it takes a client (clients are cheap to clone)",
    "new: The tests that mutation testing ran never reach multi_keyring.rs line 30, so its 2 mutants can't be caught",
    "new: The tests that mutation testing ran never reach multi_keyring.rs lines 31–32, so their 2 mutants can't be caught"]) assert.ok(lines.includes(want), `${want}\n---\n${lines.join("\n")}`);
  // Line 14's mutants are said on its branch's line, not on a line of their own.
  assert.ok(!lines.some(l => /never reach multi_keyring.rs line 14/.test(l)), lines.join("\n"));
  // With a second PR in the same repository, a line says which PR it is in.
  const two = all({ findings: [f("line-not-run", 20), f("branch-not-taken", 14, { evidence: { condition: "x > 1", outcome: "true" } }), f("mutant-not-covered", 30, { evidence: { mutants: [{}] } })],
    prs: [pr(RUST, 212, { findings: [], files: [] })] });
  assert.ok(texts(two.links, two.ps).includes("new: multi_keyring.rs lines 14–30 (rust#211): no test makes 1 condition go both ways; no test runs 1 line; 1 mutant can't be caught"), texts(two.links, two.ps).join("\n"));
  const twoLines = own(two);
  for (const want of ["new: No test runs multi_keyring.rs line 20, in rust#211", "new: No test makes `x > 1` true (multi_keyring.rs line 14, in rust#211)",
    "new: The tests that mutation testing ran never reach multi_keyring.rs line 30, in rust#211, so its 1 mutant can't be caught"]) assert.ok(twoLines.includes(want), `${want}\n---\n${twoLines.join("\n")}`);
  // In the line's tab, a row that names its PR doesn't add its language; one that doesn't name it does.
  const rowsOf = x => { const l = P.groupsOf(x.ps).flatMap(g => P.linesOf(g.problems, x.links)).find(l => /no test makes/.test(l.text));
    return T.viewOf(x.links, x.ps, "line", l.id).sections.find(s => s.id === "items").shown.map(i => i.sub); };
  assert.ok(rowsOf(two).every(sub => sub === ""), JSON.stringify(rowsOf(two)));
  assert.ok(rowsOf({ links, ps }).every(sub => sub === "rust"), JSON.stringify(rowsOf({ links, ps })));
  // A library's tab says a block of lines no test runs as lines, and one line as a line.
  const cov = T.KIND.library.relations.find(r => r.id === "coverage").items({ lib: "MPL", lang: "rust" }, { findings: [
    { kind: "line-not-run", lib: "MPL", lang: "rust", repo: RUST, file: "src/a.rs", line: 3, end_line: 5 }, { kind: "line-not-run", lib: "MPL", lang: "rust", repo: RUST, file: "src/a.rs", line: 9 }] });
  assert.deepStrictEqual(cov.map(i => i.text), ["No test runs a.rs lines 3–5", "No test runs a.rs line 9"]);
  // Its rows are in the file's order, by their first line.
  const at = (() => { const l = P.groupsOf(ps).flatMap(g => P.linesOf(g.problems, links)).find(l => /no test makes/.test(l.text)), sec = T.viewOf(links, ps, "line", l.id).sections.find(s => s.id === "items");
    return [...sec.shown, ...(sec.more ? sec.more.items : [])].map(i => +/lines? (\d+)/.exec(i.text)[1]); })();
  assert.deepStrictEqual(at, [...at].sort((a, b) => a - b));
  // Words that happen to hold the PR's name, like a file named for it, don't say where the row is: only inPr does.
  const named = { links: two.links, ps: two.ps.map(p => p.fields.inPr ? { ...p, fields: { ...p.fields, inPr: "", file: "rust#211.rs" } } : p) };
  assert.ok(rowsOf(named).every(sub => sub === "rust"), JSON.stringify(rowsOf(named)));
  // Two languages are joined as words.
  for (const p of ps) if ((p.langs || []).length) p.langs = ["go", "rust"];
  assert.ok(rowsOf({ links, ps }).some(sub => sub === "go and rust"), JSON.stringify(rowsOf({ links, ps })));
});

test("a PR's file list marks red only a file with a thing to fix, counted as view 1's lines; one with only things to review says so, and a file under its folder's line is named alone", () => {
  const files = ["mpl/src/keyring/multi_keyring.rs", "mpl/src/a.rs", "esdk/.duvet/config.toml", "esdk/.duvet/snapshot.txt", "mpl/.duvet/config.toml", "mpl/.duvet/snapshot.txt", "mpl/src/b.rs", "mpl/src/c.rs", "mpl/src/d.rs", "mpl/src/e.rs", "x/f.rs"]
    .map(path => ({ path, status: "modified", patch: "@@ -10,2 +10,3 @@\n line\n+new\n line" }));
  const findings = [{ kind: "api-new", file: "mpl/src/a.rs", line: 11, what: "New API: A.", evidence: { lib: "mpl", api: "a", name: "A" } },
    { kind: "line-not-run", file: "mpl/src/keyring/multi_keyring.rs", line: 11, what: "" },
    { kind: "mutant-not-covered", file: "mpl/src/keyring/multi_keyring.rs", line: 30, what: "", evidence: { mutants: [{}, {}] } }];
  const { links, ps } = all({ findings, rustFiles: files });
  const items = T.filesOfPr(links, links.prs.find(p => p.id === `${RUST}#211`), ps).items.flatMap(i => i.children || [i]);
  const at = path => items.find(i => i.file && i.file.path === path);
  assert.deepStrictEqual([at("mpl/src/keyring/multi_keyring.rs").state, at("mpl/src/a.rs").state], ["bad", "info"]);
  // Its 2 findings are one line in view 1, so one thing to fix.
  assert.match(at("mpl/src/keyring/multi_keyring.rs").sub, / · 1 thing to fix$/);
  assert.match(at("mpl/src/a.rs").sub, /1 to review$/);
  assert.doesNotMatch(at("mpl/src/a.rs").sub, /to fix/);
  assert.deepStrictEqual(["esdk/.duvet/config.toml", "mpl/.duvet/config.toml"].map(p => at(p).text), ["config.toml", "config.toml"]);
  assert.strictEqual(at("mpl/src/b.rs").text, "b.rs");
  // A file that isn't code, with nothing to fix or review, opens its diff; a code file opens its tab.
  assert.deepStrictEqual(at("esdk/.duvet/snapshot.txt").open.diff, { pr: `${RUST}#211`, file: "esdk/.duvet/snapshot.txt" });
  assert.strictEqual(at("mpl/src/b.rs").open.kind, "code");
  // Each file row says what the PR does to its lines, as GitHub counts them.
  assert.match(at("mpl/src/b.rs").sub, /^adds 1 line(?: ·|$)/);
  assert.deepStrictEqual([{ adds: 85, drops: 77 }, { adds: 0, drops: 2 }, { adds: 0, drops: 0 }, { adds: 1, drops: 0 }].map(T.changeWords),
    ["adds 85 lines, removes 77", "removes 2 lines", "changes no line", "adds 1 line"]);
});

test("a test that never reaches its spec requirement's code is a problem; one the check found no code for is not", () => {
  const x = state => ({ state, test_annotation: { repository: COMMONS, commit: "s101", path: TEST_FILE, line: 8 }, requirement: { target: `spec/${SPEC}#inputs`, quote: Q1 } });
  const reach = f => ({ state: "done", mode: "changed", findings: [x(f)] });
  assert.ok(P.problemsOf(build({ reach: reach("never-reaches") })).some(p => p.kind === "reach"));
  assert.ok(!P.problemsOf(build({ reach: reach("no-region") })).some(p => p.kind === "reach"));
  // The rule's rust row: red when its test never reaches its code, grey when coverage can't see it.
  const row = f => { const l = build({ reach: reach(f) }); return T.ruleRow(ruleOf(l, Q1), l.codebases[0], l).state; };
  assert.deepStrictEqual([row("never-reaches"), row("no-region"), row("ok")], ["bad", "info", "ok"]);
  // The grey one carries its reason as a field, so a fold of such rules can say it once. Only rust's report here.
  const why = f => { const l = build({ reach: reach(f) }), r = ruleOf(l, Q1);
    l.codebases = l.codebases.filter(cb => cb.langs.includes("rust"));
    const s = T.viewOf(l, P.problemsOf(l), "component", SPEC).sections.find(s => s.id === "rules");
    return [T.ruleRow(r, l.codebases[0], l).why, [...s.shown, ...(s.more ? s.more.items : [])].flatMap(i => i.children || [i]).find(i => i.open && i.open.id === r.id).why]; };
  assert.deepStrictEqual([why("no-region"), why("ok")], [["coverage can't see its code", "coverage can't see its code"], ["", ""]]);
});

test("a test annotation whose code the coverage can't see is one Not measured line, never not reached, and the test's view says it once", () => {
  const x = (state, line) => ({ state, test_annotation: { repository: COMMONS, commit: "s101", path: TEST_FILE, line }, requirement: { target: `spec/${SPEC}#inputs`, quote: Q1 },
    implementations: [{ path: RS, line: 20, region: [21, 30], lines: [] }] });
  const links = build({ reach: { state: "done", mode: "changed", blind: C.blindWhy("MPL", "rust"), findings: [x("no-region", 8), x("no-region", 9), x("ok", 10)] } });
  const ps = P.problemsOf(links);
  assert.deepStrictEqual(links.reach.map(r => r.verdict), ["cant-check", "cant-check", "reached"]);
  assert.ok(links.reach.every(r => r.rule), "each finding names the change's spec requirement");
  const m = T.changeOf(links, ps), g = m.groups.find(g => g.id === "unmeasured");
  assert.deepStrictEqual(g.lines.map(l => l.text), ["rust: 2 test annotations can't be checked, because rust's coverage can't see the lines inside an #[async_trait] method, other than the lines that branch, like an if"]);
  assert.ok(!ps.some(p => p.kind === "reach"), "no-region is never not reached");
  // The line's tab: one row for the test that holds both annotations, naming the rule they cite.
  const items = T.viewOf(links, ps, "line", P.linesOf(ps.filter(p => p.kind === "reach-cant"), links)[0].id).sections.find(s => s.id === "items");
  const rows = [...items.shown, ...(items.more ? items.more.items : [])].filter(i => !i.head);
  assert.strictEqual(rows.length, 1, rows.map(r => r.text).join("\n"));
  assert.match(rows[0].sub, /^cites “/);
  // The test's view: one can't-check item per language with the cause, and no problem line saying it again.
  const t = L.get(links, "test", ps.find(p => p.kind === "reach-cant").thing.id), v = T.viewOf(links, ps, "test", t.id);
  const lines = v.sections.find(s => s.id === "lines").shown.map(i => i.text + " | " + (i.sub || ""));
  assert.ok(lines.some(l => /^rust: can't check whether it reaches its code for .* \| because rust's coverage can't see the lines inside an #\[async_trait\] method, other than the lines that branch, like an if$/.test(l)), lines.join("\n"));
  assert.ok(!v.problems.some(p => p.kind === "reach-cant"));
  // A line whose rule the duvet report can't name, like a report with no text for its spec, takes the rule that
  // duvet test reach found its code under.
  for (const r of links.rules) { r.code = {}; r.exceptions = {}; }
  const rules = T.viewOf(links, ps, "code", L.lineId(RUST, RS, 25)).sections.find(s => s.id === "rules").shown;
  assert.deepStrictEqual(rules.map(i => i.open), [{ kind: "rule", id: links.reach[0].rule }]);
  // With two such rules, the row counts them; What it checks lists them, so the row doesn't again.
  t.rules = [...new Set([...t.rules, ruleOf(links, Q2).id])];
  links.reach.push({ ...links.reach[0], rule: ruleOf(links, Q2).id });
  const two = T.reachItems(t, links).filter(i => /can't check/.test(i.text));
  assert.deepStrictEqual(two.map(i => [i.text, !!i.children]), [["rust: can't check whether it reaches the code of 2 spec requirements it cites", false]]);
});

test("Before merging lists only what GitHub requires: required checks, a review, conflicts, a base PR, a stale Override line", () => {
  const i = inputs({ stale: [{ repo: "aws/aws-encryption-sdk", n: 9, merged: true }] });
  Object.assign(i.prs[1], { mergeableState: "dirty", waitsOn: { repo: RUST, n: 180 }, review: "REVIEW_REQUIRED",
    ci: { failed: [{ name: "Build", required: true }, { name: "Lint", required: false }], required: [{ name: "Build", conclusion: "FAILURE" }], running: 0, total: 5 } });
  i.prs[0].review = "REVIEW_REQUIRED";
  const links = L.build(i), ps = P.problemsOf(links);
  assert.deepStrictEqual(texts(links, ps).filter(l => l.startsWith("merge")).sort(), [
    "merge: commons#101's Test-Server-Override line names 1 merged PR: ESDK#9",
    "merge: rust#211 has merge conflicts with main", "merge: rust#211: required check Build failed"]);
  assert.strictEqual(P.verdictOf(ps, links).state, "commons#101 and rust#211 need a review · rust#211 merges after rust#180");
  // The checks that aren't required show as one count in the PR's checks and under its row, not as a problem.
  const v = T.viewOf(links, ps, "pr", `${RUST}#211`);
  const checks = v.sections.find(s => s.id === "checks");
  const rows = [...checks.shown, ...(checks.more ? checks.more.items : [])];
  assert.ok(rows.some(c => c.text === "1 check that isn't required failed" && c.open.url.endsWith("/checks")), JSON.stringify(rows));
  assert.ok(!rows.some(c => c.text === "Lint"));
  // Its page starts with what it is now, and the diff is one click away.
  const sum = v.sections.find(s => s.id === "summary"), sumRows = [...sum.shown, ...(sum.more ? sum.more.items : [])];
  assert.deepStrictEqual(sumRows.find(i => i.text === "Open the diff").open, { diff: { pr: `${RUST}#211` } });
  assert.ok(sumRows.some(i => i.text === "Has merge conflicts" && i.state === "bad"), JSON.stringify(sumRows));
  // Its conversation, oldest first: a review says what it did, a comment who wrote it.
  const talked = L.build({ ...i, prs: i.prs.map(p => p.n === 211 ? { ...p, talk: [{ who: "ana", kind: "review", state: "APPROVED", body: "", url: "u1", at: "2026-12-01T00:00:00Z" },
    { who: "bo", kind: "comment", state: "", body: "Why  this\nloop?", url: "u2", at: "2026-12-02T00:00:00Z" }] } : p) });
  const talk = T.viewOf(talked, P.problemsOf(talked), "pr", `${RUST}#211`).sections.find(s => s.id === "talk");
  assert.deepStrictEqual([...talk.shown, ...(talk.more ? talk.more.items : [])].map(t => [t.text, t.sub, t.state]), [["ana approved", "2026-12-01", "ok"], ["bo commented", "2026-12-02 · Why this loop?", "info"]]);
  const prRow = T.changeOf(links, ps).folds.find(f => f.id === "prs").shown.find(i => i.open.id === `${RUST}#211`);
  // Its things to fix make its row red and are counted on it; its failed checks that aren't required are a count
  // too; under it are only its files.
  assert.deepStrictEqual([prRow.state, prRow.sub, prRow.children.map(g => [g.text, g.children.map(c => c.text)])], ["bad", "1 file · 2 things to fix · 1 check that isn't required failed", [["Library code", ["multi_keyring.rs"]]]]);
});

test("two PRs of one repository that edit the same files conflict, unless one is stacked on the other", () => {
  const i = inputs();
  i.prs.push(pr(RUST, 212, { files: i.prs[1].files }));
  let links = L.build(i);
  assert.ok(P.problemsOf(links).some(p => p.kind === "merge-overlap"));
  // The line is on both PRs' rows.
  const line = T.changeOf(links, P.problemsOf(links)).groups.flatMap(g => g.lines).find(l => l.kind === "merge-overlap");
  assert.deepStrictEqual(Object.keys(line.prs).sort(), [`${RUST}#211`, `${RUST}#212`]);
  assert.strictEqual(line.prs[`${RUST}#212`], "edits multi_keyring.rs, as another PR of the change does");
  i.prs[2].waitsOn = { repo: RUST, n: 211 };
  links = L.build(i);
  assert.ok(!P.problemsOf(links).some(p => p.kind === "merge-overlap"));
});

test("a spec change: a changed spec requirement with no code annotation yet, and annotations that still quote the old text", () => {
  const specPath = "aws-encryption-sdk-specification/framework/multi-keyring.md";
  const i = inputs({ prs: [pr("aws/aws-encryption-sdk-specification", 5, { findings: null, files: [{ path: specPath, status: "modified", patch: `@@ -1,2 +1,2 @@\n-${Q2}\n+${Q3}` }] })] });
  const links = L.build(i), lines = texts(links, P.problemsOf(links));
  assert.ok(lines.some(l => l.startsWith("spec: The changed spec requirement “Users SHOULD")), lines.join("\n"));
  assert.ok(lines.some(l => l.startsWith("spec: rust annotations still quote the old text “If the generator keyring fails")), lines.join("\n"));
});

test("the first line counts the lines it shows, and says ready only when nothing is left and everything was measured", () => {
  const { links, ps } = all();
  // Only ❌ lines are things to fix; ⚠ lines are counted apart, as things to look at.
  const shown = P.groupsOf(ps).filter(g => g.counts).flatMap(g => P.linesOf(g.problems, links));
  const bad = shown.filter(l => l.severity === "bad").length, warn = shown.length - bad;
  assert.ok(bad && warn, "the fixture has lines of both kinds");
  assert.strictEqual(P.verdictOf(ps, links).text, `Not ready: ${P.plural(bad, "thing")} to fix; ${P.plural(warn, "thing")} to look at`);
  // With only ⚠ lines left, nothing is to fix.
  const looks = ps.filter(p => P.KIND[p.kind].severity !== "bad");
  assert.deepStrictEqual([P.verdictOf(looks, links).ready, P.verdictOf(looks, links).text.replace(/; .*/, "")], [true, "Nothing to fix"]);
  // When every ⚠ it counts is in one group, the first line names that group, so the reader knows which ⚠ rows.
  const groups = P.groupsOf(looks).filter(g => g.counts && g.problems.length);
  assert.ok(groups.length > 1, "the fixture has ⚠ lines in more than one group");
  const one = groups[0], n = P.linesOf(one.problems, links).length;
  assert.strictEqual(P.verdictOf(one.problems, links).text, `Nothing to fix; ${P.plural(n, "thing")} to look at, ${one.name.charAt(0).toLowerCase()}${one.name.slice(1)}`);
  const clean = inputs({ cases: CASES().slice(2) });
  clean.codebases = [];
  let l = L.build(clean);
  assert.deepStrictEqual(P.verdictOf(P.problemsOf(l), l), { ready: true, running: false, text: "Nothing to fix", head: "Nothing to fix", also: [], state: "", note: "" });
  clean.prs[1].wait = { done: false, waiting: 2, never: "" };
  l = L.build(clean);
  assert.deepStrictEqual(P.verdictOf(P.problemsOf(l), l), { ready: true, running: true, text: "Nothing to fix so far", head: "Nothing to fix so far", also: [], state: "", note: "CI is still running on rust#211" });
});

test("while the test server run hasn't finished, no spec requirement is said to have no test, and the view says it isn't measured", () => {
  // The change edits the line of Q4's rust annotation, and no test cites Q4.
  const rustFiles = [{ path: "mpl/src/keyring/multi_keyring.rs", status: "modified", patch: "@@ -50,1 +50,1 @@\n-old\n+new" }];
  const done = all({ rustFiles });
  assert.ok(done.ps.some(p => p.kind === "rule-no-test" && p.thing.id === ruleOf(done.links, Q4).id), done.ps.map(p => p.text).join("\n"));
  // Its tab's tests section says so once: its heading, then "None".
  const sec = T.viewOf(done.links, done.ps, "rule", ruleOf(done.links, Q4).id).sections.find(s => s.id === "tests");
  assert.deepStrictEqual(sec.shown.map(i => [i.text, i.state]), [["None", "bad"]]);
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

test("new tests that cite no spec requirement are one line", () => {
  const src = SOURCE.replace(`        //= spec/${SPEC}#onencrypt\n        //= type=test\n        //# ${Q2}\n`, "");
  const i = inputs();
  i.sources[0].text = src;
  i.prs[0].files[0].patch = added(src);
  const links = L.build(i);
  assert.ok(texts(links, P.problemsOf(links)).includes("new: MultiKeyringTest: fails when generator fails cites no spec requirement"));
});

test("an acknowledged line leaves the things to fix, is counted apart, and comes back when its facts change", () => {
  const links = build();
  const ts = links.tests.filter(t => t.kind !== "local" && !t.unitTest);
  for (const t of ts.slice(0, 2)) Object.assign(t, { isNew: true, added: true, rules: [], unknownRules: [] });
  const raw = P.problemsOf(links), line = P.groupsOf(raw).flatMap(g => P.linesOf(g.problems, links)).find(l => /new tests cite no spec requirement$/.test(l.text));
  const acks = P.ackOf(raw, links, [line.id]);
  assert.deepStrictEqual(Object.keys(acks), [line.id]);
  const ps = P.acknowledge(raw, links, acks), m = T.changeOf(links, ps);
  const g = m.groups.find(x => x.id === "acked");
  assert.deepStrictEqual([g.counts, g.lines.map(l => [l.text, l.acked, l.ask])], [false, [[line.text, true, line.id]]]);
  assert.ok(!m.groups.some(x => x.id !== "acked" && x.lines.some(l => l.ask === line.id)));
  assert.match(m.verdict.text, / · 1 acknowledged$/);
  // A third test that cites no spec rule changes the line's words: it comes back, saying so.
  Object.assign(ts[2], { isNew: true, added: true, rules: [], unknownRules: [] });
  const raw2 = P.problemsOf(links), back = T.changeOf(links, P.acknowledge(raw2, links, acks));
  const l2 = back.groups.flatMap(x => x.lines).find(l => /new tests cite no spec requirement$/.test(l.text));
  assert.deepStrictEqual([l2.acked, l2.note, back.groups.some(x => x.id === "acked")], [false, "changed since you acknowledged it", false]);
  // A new head commit on a PR it is about brings it back too.
  assert.notStrictEqual(P.fingerprintOf({ text: "x", problems: [{ pr: links.prs[0].id }] }, links),
    P.fingerprintOf({ text: "x", problems: [{ pr: links.prs[0].id }] }, { ...links, prs: links.prs.map((p, i) => i ? p : { ...p, sha: "new" }) }));
  // GitHub would still block a merge with conflicts, so that line can't be acknowledged.
  const conflicts = { kind: "merge-conflicts", group: "merge", pr: links.prs[0].id, thing: { kind: "pr", id: links.prs[0].id }, fields: { pr: "p", base: "main" }, id: "c", text: "p has merge conflicts with main", langs: [] };
  assert.deepStrictEqual([P.ackOf([conflicts], links, ["c"]), P.ackable("merge-conflicts"), P.ackable("no-rule")], [{}, false, true]);
});

test("the tab of the line \"N new tests cite no spec requirement\" doesn't say cites no spec requirement on its rows", () => {
  const links = build();
  const two = links.tests.filter(t => t.kind !== "local" && !t.unitTest).slice(0, 2);
  for (const t of two) Object.assign(t, { isNew: true, added: true, rules: [], unknownRules: [] });
  const ps = P.problemsOf(links), line = P.groupsOf(ps).flatMap(g => P.linesOf(g.problems, links)).find(l => /new tests cite no spec requirement$/.test(l.text));
  const rows = T.viewOf(links, ps, "line", line.id).sections.find(s => s.id === "items").shown.filter(i => !i.head);
  assert.deepStrictEqual(rows.map(r => r.open.id).sort(), two.map(t => t.id).sort());
  const all = T.viewOf(links, ps, "line", line.id).sections.find(s => s.id === "items").shown;
  assert.ok(all.every(r => !/cites no spec requirement/.test(`${r.text} ${r.sub || ""}`)), JSON.stringify(all));
  // A test whose annotation quotes text that is no rule says so with the text, in quote marks.
  const q = links.tests.find(t => t.kind !== "local" && !t.unitTest && !two.includes(t));
  Object.assign(q, { isNew: true, added: true, rules: [], unknownRules: ["x"], notRules: 1, unknownQuotes: ["No spec requirement says this."] });
  const ps2 = P.problemsOf(links), line2 = P.groupsOf(ps2).flatMap(g => P.linesOf(g.problems, links)).find(l => /new tests cite no spec requirement$/.test(l.text));
  const quoted = T.viewOf(links, ps2, "line", line2.id).sections.find(s => s.id === "items").shown.find(r => r.open && r.open.id === q.id);
  assert.match(quoted.sub, /^quotes “.+”, which is no spec requirement/);
});

test("a spec requirement one test cites says its test once, across languages that differ", () => {
  const links = build(), dafny = links.codebases.find(c => c.langs.includes("go") && c.langs.includes("java"));
  const r = links.rules.find(r => r.tests.length === 1 && r.inReport.includes(dafny.key) && (r.code[dafny.key] || []).length);
  assert.ok(r, "the fixture has a spec requirement that one test cites, with a dafny annotation");
  const t = L.get(links, "test", r.tests[0]);
  t.results = { go: { runs: 1, bug: 1, bugs: { b: 1 }, skip: 0, pass: 0, state: "skip" }, java: { runs: 1, pass: 1, ran: true, state: "pass" } };
  assert.match(T.ruleRow(r, dafny, links).text, / · its test skips for a known bug in go, and runs in java$/);
});

test("a component's view names it in fewer words, for a tab's title", () => {
  const links = build(), c = links.components.find(c => c.mine);
  const v = T.viewOf(links, P.problemsOf(links), "component", c.id);
  assert.deepStrictEqual([v.short, v.title], [c.title, `${c.title}: the spec file ${c.id}`]);
  assert.strictEqual(T.viewOf(links, P.problemsOf(links), "rule", links.rules[0].id).short, "");
  assert.deepStrictEqual(["tests", "rules"].map(k => T.viewOf(links, P.problemsOf(links), k, "change").short), ["of the change", "the change cites"]);
  assert.deepStrictEqual([T.KIND.bug.short({ id: "some-bug-id", description: "Go does it wrong" }), T.KIND.bug.short({ id: "some-bug-id" })], ["Go does it wrong", "some-bug-id"]);
});

test("a local test names each language it is in, and a contract skip says the component turns the shared test off", () => {
  const links = build();
  assert.strictEqual(T.testItem({ kind: "local", langs: ["go", "java"], results: {}, rules: [], lib: "MPL", cls: "a.rs", name: "b" }, links).sub, "a local test in go and java");
  assert.strictEqual(P.runWords({ runs: 2, pass: 1, contract: 1 }), "1 of 2 runs pass, 1 skip because this component turns that shared test off");
});

test("a spec requirement's text in a line has no markdown: no link, list dash or emphasis", () => {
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
  // A known bug's skips are a fact here: view 1 lists the bug once, under Found in existing code.
  assert.deepStrictEqual(results.map(i => [i.state, i.text]), [["bad", "java: fails"], ["info", "go: skips for the known bug: Go does it wrong"], ["info", "rust: 3 of 4 runs pass, 1 skip for the known bug: Go does it wrong"]]);
  // A list of tests is short: the tab names the bug. Each result names its languages.
  assert.strictEqual(T.summaryOf(t, links), "go: skips for a known bug; java: fails; rust: 3 of 4 runs pass, 1 skip for a known bug");
  const five = { ...t, results: Object.fromEntries([...["go", "java", "net", "python", "rust-dafny"].map(l => [l, t.results.go]), ["rust", { ...t.results.rust, pass: 4, runs: 4, bugRuns: {}, bugs: [] }]]) };
  assert.strictEqual(T.summaryOf(five, links), "go, java, net, python and rust-dafny: skips for a known bug; rust: passes 4 runs");
  // Counts of runs are each language's own.
  const counted = { ...five, results: { ...five.results, ...Object.fromEntries(["go", "java", "net"].map(l => [l, t.results.rust])) } };
  assert.strictEqual(T.summaryOf(counted, links), "go, java and net: 3 of 4 runs pass, 1 skip for a known bug; python and rust-dafny: skips for a known bug; rust: passes 4 runs");
  // A code line opens the rule whose annotation is above it.
  assert.deepStrictEqual(T.viewOf(links, ps, "code", ids.code).sections.find(s => s.id === "rules").shown.map(i => i.open.id), [r.id]);
});

test("a spec requirement's row tells a bug that skips some runs of a test that ran from one that skips a whole other test", () => {
  const links = build();
  const r = ruleOf(links, Q2), t = links.tests.find(x => x.id === r.tests.find(id => links.tests.some(y => y.id === id && (y.results.rust || {}).bug)));
  // The test that ran loses no runs; a second test of the rule is skipped in full by the bug.
  const clean = { ...t.results.rust, bug: false, bugs: [], bugRuns: {} };
  const other = { ...t, id: `${t.id}-other`, results: { rust: { ...t.results.rust, ran: false, state: "skip", bug: true } } };
  t.results = { ...t.results, rust: clean };
  links.tests.push(other);
  r.tests = [...r.tests, other.id];
  const rows = T.viewOf(links, P.problemsOf(links), "rule", r.id).sections.find(s => s.id === "langs");
  const rust = [...rows.shown, ...(rows.more ? rows.more.items : [])].find(i => /^rust/.test(i.text));
  assert.deepStrictEqual([rust.state, rust.text], ["warn", "rust: annotation at multi_keyring.rs line 30 · 1 test that cites it runs; a known bug skips its other test"]);
  // Two such tests are counted.
  const more2 = build(), r2 = ruleOf(more2, Q2), t2 = more2.tests.find(x => x.id === t.id);
  t2.results = { ...t2.results, rust: clean };
  for (const k of ["a", "b"]) { more2.tests.push({ ...other, id: `${t.id}-${k}` }); r2.tests = [...r2.tests, `${t.id}-${k}`]; }
  const two = T.viewOf(more2, P.problemsOf(more2), "rule", r2.id).sections.find(s => s.id === "langs");
  const rust2 = [...two.shown, ...(two.more ? two.more.items : [])].find(i => /^rust/.test(i.text));
  assert.strictEqual(rust2.text, "rust: annotation at multi_keyring.rs line 30 · 1 test that cites it runs; a known bug skips its other 2 tests");
  // Languages that read the same are named as a list is: "go and net".
  const more = build(), dafny = more.codebases.find(c => c.label === "dafny");
  dafny.langs.push("net");
  for (const x of more.tests) if (x.results.go) x.results.net = x.results.go;
  const drows = T.viewOf(more, P.problemsOf(more), "rule", ruleOf(more, Q2).id).sections.find(s => s.id === "langs");
  assert.match([...drows.shown, ...(drows.more ? drows.more.items : [])].find(i => /^Dafny/.test(i.text)).text, /skips for a known bug in go and net; a test fails in java$/);
});

test("a spec requirement's row for each language says what cites it and how its tests do there", () => {
  const { links } = all();
  const rows = T.viewOf(links, P.problemsOf(links), "rule", ruleOf(links, Q2).id).sections.find(s => s.id === "langs");
  assert.deepStrictEqual([...rows.shown, ...(rows.more ? rows.more.items : [])].map(i => [i.state, i.text]), [
    ["bad", "Dafny: no annotation cites it (an old gap) · its test skips for a known bug in go; a test fails in java"],
    ["warn", "rust: annotation at multi_keyring.rs line 30 · 1 test that cites it runs; a known bug skips some of its runs"]]);
  // The rule as an item elsewhere, like a line's rule, has a ⚠ with the row that gives it beside it.
  const item = T.viewOf(links, P.problemsOf(links), "code", L.lineId(RUST, "mpl/src/keyring/multi_keyring.rs", 31)).sections.find(s => s.id === "rules").shown[0];
  assert.deepStrictEqual([item.state, item.sub], ["warn", "rust: annotation at multi_keyring.rs line 30 · 1 test that cites it runs; a known bug skips some of its runs"]);
  // Duvet test reach decides whether the test runs the rule's code: a tick only when it does.
  const rustRow = verdict => { links.reach = [{ codebase: links.codebases.find(c => c.langs.includes("rust")).key, rule: ruleOf(links, Q2).id, verdict, langs: ["rust"], lib: "MPL", path: "x", line: 1, why: "w" }];
    return T.viewOf(links, P.problemsOf(links), "rule", ruleOf(links, Q2).id).sections.find(s => s.id === "langs").shown.concat([]).find(i => /^rust/.test(i.text)) ||
      T.viewOf(links, P.problemsOf(links), "rule", ruleOf(links, Q2).id).sections.find(s => s.id === "langs").more.items.find(i => /^rust/.test(i.text)); };
  assert.deepStrictEqual([rustRow("reached").state, rustRow("reached").text], ["warn", "rust: annotation at multi_keyring.rs line 30 · 1 test annotation of it reaches its code; a known bug skips some of its runs"]);
  assert.deepStrictEqual([rustRow("cant-check").state, rustRow("cant-check").text], ["warn", "rust: annotation at multi_keyring.rs line 30 · 1 test that cites it runs; coverage can't see its code; a known bug skips some of its runs"]);
  // The component says the same: a rule whose test can't be checked is not known to run its code.
  const comp = T.viewOf(links, P.problemsOf(links), "component", ruleOf(links, Q2).component).sections.find(s => s.id === "langs");
  const rust = [...comp.shown, ...(comp.more ? comp.more.items : [])].find(i => /^rust/.test(i.text));
  // Reach checked one of its 4 rules, so it says nothing of the other 3.
  // The line says the one count to look at; the tooltip has every count.
  assert.strictEqual(rust.text, "rust: 2 of 4 spec requirements have no test that runs");
  assert.match(rust.tip, /annotations cite 4 of 4 spec requirements · tests that run cite 2 · a test runs the code of 0 of the 1 checked, and coverage can.t see the code of 1$/);
  assert.strictEqual(rust.state, "warn");
  // A spec requirement's one mark is its item's on the component's list, which the spec page shows too.
  const ps = P.problemsOf(links), listed = T.viewOf(links, ps, "component", ruleOf(links, Q2).component).sections.find(s => s.id === "rules");
  const onList = [...listed.shown, ...(listed.more ? listed.more.items : [])].find(i => i.open.id === ruleOf(links, Q2).id);
  assert.strictEqual(T.ruleMark(links, ps, ruleOf(links, Q2).id), onList.state);
  assert.strictEqual(T.ruleMark(links, ps, "no such"), "");
});

test("a fold's mark is ✓ only when every item under it is fine, and – when one isn't measured", () => {
  const ok = { state: "ok", text: "a" }, none = { state: "none", text: "b" }, info = { state: "info", text: "c" }, bad = { state: "bad", text: "d" };
  assert.deepStrictEqual(T.foldOf([bad, ok, ok, ok, ok]).more, { label: "4 more, every one fine", mark: "✓", items: [ok, ok, ok, ok] });
  assert.deepStrictEqual(T.foldOf([bad, ok, none, none, info]).more.label, "4 more, nothing to fix (2 not fully measured)");
  assert.deepStrictEqual(T.foldOf([bad, none, none]).more, { label: "2 more, none fully measured", mark: "–", items: [none, none] });
  // When each says the same why, the fold says it.
  const blind = w => ({ state: "none", text: w, sub: "rust: 1 test that cites it runs; coverage can't see its code", why: "coverage can't see its code" });
  assert.strictEqual(T.foldOf([bad, blind("e"), blind("f")]).more.label, "2 more, each: coverage can't see its code");
  // Words alone say no reason: rows with "no test runs it" in their sub but no why field are "none fully measured".
  const worded = w => ({ state: "none", text: w, sub: "no test runs it" });
  assert.strictEqual(T.foldOf([bad, worded("e"), worded("f")]).more.label, "2 more, none fully measured");
  assert.strictEqual(T.foldOf([bad, blind("e"), { ...blind("f"), why: "other" }]).more.label, "2 more, none fully measured");
  assert.deepStrictEqual(T.foldOf([bad, info, info]).more.mark, "");
  // Nothing to look at: up to 8 items show whole; a longer list shows its first 3 and folds the rest.
  assert.strictEqual(T.foldOf([ok, ok, none, info, ok, ok, ok, ok]).more, null);
  const long = T.foldOf([ok, ok, ok, ok, ok, ok, ok, ok, ok, ok]);
  assert.deepStrictEqual([long.shown.length, long.more.label], [3, "7 more, every one fine"]);
  // A fold would hold one item: it shows instead.
  assert.deepStrictEqual(T.foldOf([bad, ok]), { shown: [bad, ok], more: null });
  // No label says "All" or "other".
  for (const xs of [[bad, ok, info], [ok, info, none, ok, info, ok, info, ok, none, info]]) assert.doesNotMatch((T.foldOf(xs).more || { label: "" }).label, /\bAll\b|other/);
  // A head item stays first and doesn't count as something to look at.
  const head = { state: "info", text: "h", head: true };
  assert.deepStrictEqual(T.foldOf([ok, head, ok]).shown[0], head);
});

test("a thing's own problems say it without repeating what its title says, and a spec requirement's item carries them", () => {
  const { links, ps } = all();
  const r = ruleOf(links, Q2);
  // The java failure is the rule's problem in its own words; Dafny's missing annotation is an old gap, not one.
  const v = T.viewOf(links, ps, "rule", r.id);
  assert.deepStrictEqual(v.problems.map(l => l.text), []);
  const comp = T.viewOf(links, ps, "component", SPEC).sections.find(s => s.id === "rules");
  const item = [...comp.shown, ...(comp.more ? comp.more.items : [])].find(i => i.open.id === r.id);
  // Its item names every language row that needs a look, each with its reason; Dafny's says it is an old gap.
  assert.match(item.sub, /^rust: annotation at multi_keyring\.rs line 30 · .* · Dafny: no annotation cites it \(an old gap\)/);
  const dfy = "AwsCryptographicMaterialProviders/dafny/AwsCryptographicMaterialProviders/src/Keyrings/MultiKeyring.dfy";
  const e = all({ dafnyFile: dfy, prs: [pr(MPL, 7, { files: [{ path: dfy, status: "modified", patch: "@@ -5,1 +5,1 @@\n-a\n+b" }] })] });
  // The change edits Dafny's code, so the gap is new. Its row says it, red, and Problems don't say it again.
  const ev = T.viewOf(e.links, e.ps, "rule", r.id), rows = ev.sections.find(s => s.id === "langs");
  assert.ok([...rows.shown, ...(rows.more ? rows.more.items : [])].some(i => i.state === "bad" && /^Dafny: no annotation cites it ·/.test(i.text)));
  assert.ok(!ev.problems.some(l => /annotation cites it/.test(l.text)));
});

test("a thing's problems are its own, or those inside it", () => {
  const { links, ps } = all();
  const comp = T.viewOf(links, ps, "component", SPEC), go = T.viewOf(links, ps, "library", "MPL|go");
  assert.ok(comp.problems.length && comp.problems.every(l => l.open.kind !== "change"));
  // Each of the go library's lines is about go.
  // Each line's problems come from linesOf, so a line that merges several problems is checked too.
  const lines = P.linesOf(ps.filter(p => !["old", "decided", "checked"].includes(p.group) && T.KIND.library.within(p, go.thing, links)), links);
  assert.deepStrictEqual(lines.map(l => l.id), go.problems.map(l => l.ask));
  assert.ok(lines.length && lines.every(l => l.problems.length && l.problems.every(p => p.langs.includes("go"))), JSON.stringify(lines.map(l => l.text)));
  assert.ok(!go.problems.some(l => /java/.test(l.text)), go.problems.map(l => l.text).join("\n"));
});

test("a made-up kind, with its problem kind, is one entry, and a relation is one more; both views draw them", () => {
  const K = require("./kinds.js");
  const links = { ...build(), errors: [{ id: "E1", words: "bad input", spec: SPEC }] };
  // One entry: the thing kind, which component it is part of (data, read by the component kind), and its problem kind.
  const entry = K.add({ id: "error", name: "Error kind", list: "errors", title: e => `Error ${e.id}`, componentsOf: e => [e.spec],
    relations: [{ id: "words", name: "Its words", items: e => [{ text: e.words, state: "info" }] }],
    problems: [{ id: "error-unraised", group: "new", severity: "bad", steps: "Add a test that raises it.", text: f => `No test raises ${f.id}`,
      find: l => (l.errors || []).map(e => ({ thing: { kind: "error", id: e.id }, fields: { id: e.id } })) }] });
  const change = T.KIND.change.relations;
  change.push({ id: "errors", name: "Errors", fold: "all", items: (x, l) => l.errors.map(e => ({ text: e.id, state: "warn", open: { kind: "error", id: e.id } })) });
  try {
    const ps = P.problemsOf(links);
    assert.ok(ps.some(p => p.kind === "error-unraised" && p.group === "new"), ps.map(p => p.kind).join(" "));
    const html = V.thingHtml(T.viewOf(links, ps, "error", "E1"));
    assert.match(html, /Error E1/);
    assert.match(html, /bad input/);
    assert.match(html, /No test raises E1/);
    // The component's view holds the new kind's problem, with no edit to the component kind.
    assert.ok(T.viewOf(links, ps, "component", SPEC).problems.some(l => l.text === "No test raises E1"));
    const v1 = V.changeHtml(T.changeOf(links, ps), { source: "#101" });
    assert.match(v1, /In the new code[\s\S]*No test raises E1/);
    assert.match(v1, /Errors: 1[\s\S]*data-thing="error\|E1"/);
  } finally { K.remove(entry); change.pop(); }
  assert.ok(!T.KIND.error && !P.KIND["error-unraised"]);
});

// One row of per-test coverage: test method's run name, the language, and the lines it ran in the rust file.
const covRow = (name, lines, lang = "rust") => ({ cls: "MultiKeyringTest", name, lang, repo: RUST, sha: "s211", files: { "mpl/src/keyring/multi_keyring.rs": lines } });
const tests_ = v => Object.fromEntries(v.sections.map(s => [s.id, [...s.shown, ...(s.more ? s.more.items : [])].map(i => [i.state, i.text, i.sub || ""])]));
const RS = "mpl/src/keyring/multi_keyring.rs";

test("a test's library lines list the files the change edits, and leave out the others", () => {
  const row = files => ({ ...covRow("[multi, raw-aes] failsWhenGeneratorFails", [11]), files });
  const rust = files => { const links = build({ coverage: { MPL: { rows: [row(files)] } } }), ps = P.problemsOf(links);
    return T.viewOf(links, ps, "test", testNamed(links, "failsWhenGeneratorFails").id).sections.find(s => s.id === "lines").shown.find(i => /^rust: runs/.test(i.text)); };
  const mine = rust({ [RS]: [10, 11], "mpl/src/a.rs": [1], "mpl/src/b.rs": [2, 3] });
  // Its row says how many of the lines it runs the change changes, and opens the first of those: line 11, not line 10.
  assert.deepStrictEqual([mine.text, mine.children.map(c => [c.text, c.open.code.line])], ["rust: runs 1 file the change edits", [["multi_keyring.rs: runs 2 lines, 1 of them changed", 11]]]);
  assert.strictEqual(rust({ "mpl/src/a.rs": [1], "mpl/src/b.rs": [2, 3] }).text, "rust: runs 2 library files, and the change edits none");
  // A file the change adds is new, so its row says that, not how many of its lines changed.
  const links = build({ coverage: { MPL: { rows: [row({ [RS]: [10, 11] })] } } });
  links.files.find(f => f.path === RS).status = "added";
  const added = T.viewOf(links, P.problemsOf(links), "test", testNamed(links, "failsWhenGeneratorFails").id).sections.find(s => s.id === "lines").shown.find(i => /^rust: runs/.test(i.text));
  assert.strictEqual(added.children[0].text, "multi_keyring.rs: runs 2 lines of this new file");
});

test("a line's tab says the fact: the PR changes this line, else how many lines it adds and removes", () => {
  const links = build(), ps = P.problemsOf(links);
  const said = n => T.viewOf(links, ps, "code", L.lineId(RUST, RS, n)).sections.find(s => s.id === "change").shown.map(i => i.text);
  assert.deepStrictEqual([said(11), said(10)], [["rust#211: changes this line"], ["rust#211: adds 1 line"]]);
  // The row names the PR and file whose diff Kiro opens.
  const row = T.viewOf(links, ps, "code", `${RUST}|${RS}`).sections.find(s => s.id === "change").shown[0];
  assert.deepStrictEqual(row.open.diff, { pr: links.files.find(f => f.path === RS).pr, file: RS });
  // A whole file's row counts both sides, as GitHub does: lines added and lines removed.
  const f = links.files.find(f => f.path === RS);
  Object.assign(f, { adds: 85, drops: 77 });
  const whole = () => T.viewOf(links, ps, "code", `${RUST}|${RS}`).sections.find(s => s.id === "change").shown[0].text;
  assert.strictEqual(whole(), "rust#211: adds 85 lines, removes 77");
  Object.assign(f, { adds: 0, drops: 2 });
  assert.strictEqual(whole(), "rust#211: removes 2 lines");
  // GitHub's counts are read with the files: additions and deletions.
  const read = build({ rustFiles: [{ path: RS, status: "modified", patch: "@@ -10,2 +10,3 @@\n line\n+new\n line", additions: 7, deletions: 3 }] }).files.find(f => f.path === RS);
  assert.deepStrictEqual([read.adds, read.drops], [7, 3]);
  // With no counts from GitHub, the patch's own lines are counted.
  const own = build().files.find(f => f.path === RS);
  assert.deepStrictEqual([own.adds, own.drops], [1, 0]);
});

test("a line the language's line coverage doesn't count says so, not that per-test coverage recorded nothing there", () => {
  // rust's line coverage counts lines 11 and 32 of the file, and not line 33, like the body of an #[async_trait] method.
  const cov = { MPL: { rows: [covRow("[multi, raw-aes] failsWhenGeneratorFails", [11])], counted: [{ lang: "rust", repo: RUST, files: { [RS]: [11, 32] } }] } };
  const links = build({ coverage: cov }), ps = P.problemsOf(links);
  const at = n => tests_(T.viewOf(links, ps, "code", L.lineId(RUST, RS, n))).tests;
  const rows = at(33);
  assert.ok(rows.some(x => x[0] === "none" && x[1] === "rust: its coverage counts no code on this line"));
  // Line 33 is under Q2's annotation, so the test that cites Q2 is listed, as the test that should run it.
  assert.match(rows.find(x => /fails when generator fails/.test(x[1]))[2], /^cites its spec requirement · /);
  assert.strictEqual(rows.length, 2);
  // A line it counts and no test ran keeps per-test coverage's words.
  assert.deepStrictEqual(at(32).map(x => x[1]), ["rust: nothing records which tests run this line"]);
});

test("a line the coverage doesn't count, in a file that was read, names the one cause: a comment, or code the coverage can't see", () => {
  const cov = { MPL: { rows: [covRow("[multi, raw-aes] failsWhenGeneratorFails", [11])], counted: [{ lang: "rust", repo: RUST, files: { [RS]: [11, 32] } }] } };
  const i = inputs({ coverage: cov });
  i.libSources = [{ repo: RUST, sha: "s211", path: RS, text: Array.from({ length: 40 }, (_, k) => k === 32 ? "        // why" : k === 33 ? "        return Err(e);" : "x();").join("\n") }];
  const links = L.build(i), ps = P.problemsOf(links);
  const row = n => tests_(T.viewOf(links, ps, "code", L.lineId(RUST, RS, n))).tests.find(x => x[0] === "none");
  assert.deepStrictEqual(row(33).slice(1), ["rust: nothing on this line for a test to run", "like a comment, a brace, or a line such as use or const that runs nothing"]);
  // A const line is no code either, by the same rule as the changed lines: it never gets the #[async_trait] cause.
  i.libSources[0].text = i.libSources[0].text.split("\n").map((l, k) => k === 32 ? "const RESOURCE_ID: u8 = 0x01;" : l).join("\n");
  const links2 = L.build(i), row2 = n => tests_(T.viewOf(links2, P.problemsOf(links2), "code", L.lineId(RUST, RS, n))).tests.find(x => x[0] === "none");
  assert.strictEqual(row2(33)[1], "rust: nothing on this line for a test to run");
  assert.deepStrictEqual(row(34).slice(1), ["rust: no test is known to run this line", C.blindWhy("MPL", "rust")]);
});

test("a file's changed lines that its coverage can't see say so, and the tests that cite their spec requirement don't count as running them", () => {
  const cov = { MPL: { rows: [covRow("[multi, raw-aes] failsWhenGeneratorFails", [11])], counted: [{ lang: "rust", repo: RUST, files: { [RS]: [11, 32] } }] } };
  const i = inputs({ coverage: cov });
  i.prs[1].files[0].patch = "@@ -32,1 +32,3 @@\n line\n+a\n+b";
  const links = L.build(i), ps = P.problemsOf(links);
  const lines = tests_(T.viewOf(links, ps, "code", `${RUST}|${RS}`)).lines;
  assert.ok(lines.some(x => x[1] === "Lines 33–34" && x[0] === "none" && x[2] === "changed · rust's coverage can't see them, so no test is known to run them"), JSON.stringify(lines));
  assert.ok(!lines.some(x => /3[34]/.test(x[1]) && /runs? (it|them)/.test(x[2]) && !/known/.test(x[2])), JSON.stringify(lines));
  // A changed comment or blank line is no code: it is one of the lines no coverage records, not one it can't see.
  i.prs[1].files[0].patch = "@@ -32,1 +32,4 @@\n line\n+a\n+    //# a spec requirement\n+";
  const l2 = L.build(i), lines2 = tests_(T.viewOf(l2, P.problemsOf(l2), "code", `${RUST}|${RS}`)).lines;
  assert.ok(lines2.some(x => x[1] === "Line 33" && /can't see it/.test(x[2])), JSON.stringify(lines2));
  assert.ok(!lines2.some(x => /34|35/.test(x[1])), JSON.stringify(lines2));
});

test("a line's tests: one from per-test coverage, grey where coverage couldn't be read or records nothing, red only where CI says so", () => {
  // failsWhenGeneratorFails passes in rust and cites Q2, whose annotation is at line 30.
  const cov = { MPL: { rows: [covRow("[multi, raw-aes] failsWhenGeneratorFails", [11])] } };
  let links = build({ coverage: cov }), ps = P.problemsOf(links);
  const at = n => tests_(T.viewOf(links, ps, "code", L.lineId(RUST, RS, n))).tests;
  // It fails in java, so its row is red and says so; it is the one test that runs line 11.
  // A test that cites line 11's rule but recorded no lines is one grey row after it, never a test that runs it.
  assert.deepStrictEqual(at(11).map(x => x[0]), ["bad", "none"]);
  assert.match(at(11)[1][1], /^\d more tests? cites? this line's spec requirement$/);
  assert.match(at(11)[0][2], /· fails in java$/);
  assert.match(at(11)[0][1], /fails when generator fails/);
  // Line 32 is under Q2's annotation: a passing test cites that rule, so the line isn't called untested.
  assert.deepStrictEqual(at(32), [["none", "rust: nothing records which tests run this line", "1 test that cites its spec requirement passes in rust"]]);
  // Line 90 is under no rule and no finding names it: coverage records nothing there, which says nothing more.
  assert.deepStrictEqual(at(90), [["none", "rust: nothing records which tests run this line", ""]]);
  // A line the PR's CI says no test runs is red.
  links = build({ coverage: cov, findings: [{ kind: "line-not-run", file: RS, line: 90, end_line: 91 }] }); ps = P.problemsOf(links);
  assert.deepStrictEqual(at(91), [["bad", "rust: no test runs it", "its PR's CI says so too"]]);
  // More than 2 tests that run a line in one language are one row, which opens to them.
  const names = links.tests.filter(t => t.kind !== "local").slice(0, 3);
  assert.strictEqual(names.length, 3);
  links = build({ coverage: { MPL: { rows: ["[multi] a keyring must be defined", "[multi, raw-aes] failsWhenGeneratorFails", "[multi, raw-aes] encryptsAndDecrypts"].map(n => covRow(n, [11])) } } }); ps = P.problemsOf(links);
  const row = T.viewOf(links, ps, "code", L.lineId(RUST, RS, 11)).sections.find(s => s.id === "tests").shown[0];
  assert.deepStrictEqual([row.text, (row.children || []).length], ["3 tests run this line in rust", 3]);
  // Coverage that couldn't be read isn't "no test runs it".
  links = build({ coverage: { MPL: { rows: [], unread: ["rust"] } }, findings: [{ kind: "line-not-run", file: RS, line: 90, end_line: 91 }],
    readErrors: [{ what: "rust#211's rust per-test coverage", why: "GitHub had an error (502); try again", lib: "MPL", langs: ["rust"], feeds: "views" }] }); ps = P.problemsOf(links);
  // It says why, from the read's own error.
  assert.deepStrictEqual(at(91), [["none", "rust: not measured", "couldn't read which lines it runs: GitHub had an error (502); try again"]]);
  // The test's own view says the same, not "this test ran no measured line".
  const lines = tests_(T.viewOf(links, ps, "test", testNamed(links, "failsWhenGeneratorFails").id)).lines;
  assert.deepStrictEqual(lines.find(x => x[1].startsWith("rust")), ["none", "rust: couldn't read which lines it runs: GitHub had an error (502); try again", ""]);
});

test("a file of the change opens its view: the lines tests run, in runs, and the changed lines none records", () => {
  const cov = { MPL: { rows: [covRow("[multi, raw-aes] failsWhenGeneratorFails", [11, 12, 13, 20]), covRow("[multi] a keyring must be defined", [11, 12])] } };
  const links = build({ coverage: cov }), ps = P.problemsOf(links);
  // Files are under their PR, in the PRs fold: there is no Files fold.
  const m = T.changeOf(links, ps);
  assert.ok(!m.folds.some(f => f.id === "files"));
  const tree = m.folds.find(f => f.id === "prs").shown.find(p => p.open.id === `${RUST}#211`);
  const file = tree.children.flatMap(g => g.children).find(c => c.file);
  assert.deepStrictEqual(file.open, { kind: "code", id: L.fileId ? L.fileId(RUST, RS) : `${RUST}|${RS}` });
  // Line 11 is changed; 12 isn't; both run the same 2 tests. 13 runs one. 20 runs one. 10 is changed and runs none.
  assert.deepStrictEqual(tests_(T.viewOf(links, ps, "code", file.open.id)).lines, [
    ["ok", "Line 11", "changed · 2 tests run it"], ["info", "Line 12", "2 tests run it"], ["info", "Line 13", "1 test runs it"], ["info", "Line 20", "1 test runs it"]]);
  // A changed line that no test's coverage records is counted, not called untested.
  const i = inputs({ coverage: cov });
  i.prs[1].files[0].patch = "@@ -10,2 +10,6 @@\n line\n+new\n+a\n+b\n+// a comment\n line";
  const l2 = L.build(i);
  assert.deepStrictEqual(tests_(T.viewOf(l2, P.problemsOf(l2), "code", file.open.id)).lines.pop(),
    ["none", "1 changed line that no test server test's coverage records", "comments, blank lines, or code that no recorded test runs"]);
  // A line that more than 2 tests run, which the line's view folds into one row, is a line tests run, not a
  // changed line no test runs.
  const l3 = L.build(i), t0 = l3.tests.find(t => t.method === "mustBeDefined");
  l3.tests.push({ ...t0, id: `${t0.id}#3`, name: "third" });
  l3.testsOnLine[L.lineId(RUST, RS, 30)] = [t0.id, `${t0.id}#3`, testNamed(l3, "failsWhenGeneratorFails").id].map(test => ({ test, lang: "rust" }));
  const rows = tests_(T.viewOf(l3, P.problemsOf(l3), "code", file.open.id)).lines;
  assert.deepStrictEqual([rows.find(x => x[1] === "Line 30"), rows.pop()[1]], [["info", "Line 30", "3 tests run it"], "1 changed line that no test server test's coverage records"]);
  // And the page draws the PR open, so a file is 2 clicks from view 1: PRs, then the file.
  assert.match(V.foldHtml({ shown: [tree], more: null }), /^<ul class="its"><li class="it info tree"><details open>/);
});

test("a PR that marks several tests unsupported is said once, above them, and each test then says the rest", () => {
  // Both multi tests are unsupported in go and java.
  const i = inputs({ cases: CASES().map(c => c.n.includes("failsWhenGeneratorFails") ? { ...c, r: [[0, 0, 0, 0, 0], [0, 0, 1, 0, 0], [0, 0, 1, 0, 0], [3, 0, 0, 0, 1]], err: {} } : c) });
  i.runs.MPL.servers.push({ language: "java", repo: MPL, bugPath: "", bugs: [], unsupported: [] });
  i.configs = [{ lib: "MPL", lang: "go", repo: MPL, pr: `${MPL}#7`, bugs: { head: [], base: [] }, unsupported: { head: ["multi"], base: [] } },
    { lib: "MPL", lang: "java", repo: MPL, pr: `${MPL}#7`, bugs: { head: [], base: [] }, unsupported: { head: ["multi"], base: [] } }];
  i.prs.push(pr(MPL, 7));
  i.runs.MPL.built.push({ lang: "go", repo: MPL, ref: "h7", commit: "s7" }, { lang: "java", repo: MPL, ref: "h7", commit: "s7" });
  const links = L.build(i), items = T.viewOf(links, P.problemsOf(links), "tests", "change").sections[0].shown;
  // The change's tab has no fold of its tests: its first link opens their tab.
  assert.ok(!T.changeOf(links, P.problemsOf(links)).folds.some(f => f.id === "tests"));
  assert.deepStrictEqual(items[0], { text: "MPL#7 marks all 2 tests unsupported in go and java, so they run only in rust", state: "info", head: true, open: { url: `https://github.com/${MPL}/pull/7` } });
  // Each test is one row, said once, and none says MPL#7 again.
  const tests = items.slice(1);
  assert.strictEqual(tests.length, links.tests.filter(t => t.added).length);
  assert.ok(tests.every(x => x.open.kind === "test" && !x.children), JSON.stringify(tests));
  assert.ok(!tests.some(x => /MPL#7/.test(x.sub)), JSON.stringify(items));
  // The first line names rust, the one language left, so no test says "in rust" or "in every language" again.
  assert.ok(!tests.some(x => / in (rust|every language)/.test(x.sub)), JSON.stringify(items));
});

test("a known bug's skips are ⚠ on a test's row, before the tests that pass; a unit test or an edited old test never says it cites no spec requirement with ⚠", () => {
  const { links, ps } = all();
  const f = T.testItem(testNamed(links, "failsWhenGeneratorFails"), links);
  // It fails in java, so it is red.
  assert.strictEqual(f.state, "bad");
  const i = inputs({ cases: CASES().map(c => c.n.includes("failsWhenGeneratorFails") ? { ...c, r: [[0, 0, 0, 0, 0], [0, 0, 0, 0, 1], [1, 0, 0, 0, 0], [3, 0, 0, 0, 1]], err: {} } : c) });
  const l2 = L.build(i);
  // ⚠, not ✓: a known bug skips it in a language, which needs a look, so a list puts it before the tests that pass.
  assert.strictEqual(T.testItem(testNamed(l2, "failsWhenGeneratorFails"), l2).state, "warn");
  const listed = T.testList([testNamed(l2, "mustBeDefined"), testNamed(l2, "failsWhenGeneratorFails")], l2);
  assert.deepStrictEqual(listed.map(x => x.state)[0], "warn");
  // Every test is of one class, so the list leaves the class out.
  assert.ok(listed.every(x => !x.text.startsWith("MultiKeyringTest: ")), JSON.stringify(listed));
  // A unit test that cites no rule: grey "It cites no spec rule".
  const unit = { ...testNamed(links, "mustBeDefined"), unitTest: true, rules: [], isNew: true };
  assert.ok(!P.citesNoRule(unit));
  const old = { ...testNamed(links, "mustBeDefined"), rules: [], isNew: false };
  assert.ok(!P.citesNoRule(old));
  assert.ok(P.citesNoRule({ ...old, isNew: true }));
});

test("a spec requirement's and a component's views have no row for a language that has nothing of the component", () => {
  const native = { key: "MPL|java-native", label: "java-native", lib: "MPL", langs: ["java-native"], repo: "aws/aws-crypto-tools-java", dir: "", from: "main", state: "done", ref: "j1",
    specs: { "framework/raw-aes-keyring.md": { title: "Raw AES", reqs: [req("x", "A raw AES keyring MUST x.", [["C", "src/A.java", 1, ""]])] } } };
  const links = build({ codebases: [native] }), ps = P.problemsOf(links);
  const rows = tests_(T.viewOf(links, ps, "rule", ruleOf(links, Q2).id)).langs;
  assert.ok(rows.length && !rows.some(x => /java-native/.test(x[1])), JSON.stringify(rows));
  assert.ok(!tests_(T.viewOf(links, ps, "component", SPEC)).langs.some(x => /java-native/.test(x[1])));
});

test("a known bug's view names a PR of the change that may fix it, and lists no problem lines again", () => {
  const { links, ps } = all();
  const b = L.get(links, "bug", "go-bug");
  b.mayFix = [{ pr: `${RUST}#211`, files: [RS] }];
  const v = T.viewOf(links, ps, "bug", "go-bug");
  // Its title is what it does, not its id, and a bug with no words is its id.
  assert.strictEqual(v.title, b.description || "go-bug");
  assert.ok(b.description, "the fixture's bug has words");
  assert.strictEqual(T.KIND.bug.title({ id: "x-bug", description: "" }), "x-bug");
  assert.deepStrictEqual(v.problems, []);
  assert.deepStrictEqual(tests_(v).prs, [["ok", "rust#211 edits the same code, multi_keyring.rs, and doesn't declare it", "t211"]]);
  // Its Languages rows count the runs it skips; Tests it skips names each test, so the rows don't name them again.
  assert.ok(tests_(v).langs.every(x => /: skips (\d+ tests?|(all )?\d+ (of \d+ )?runs? of \d+ tests?)$/.test(x[1])), JSON.stringify(tests_(v).langs));
  // Its configs are all in one repository, so no row names it; in two, each row does.
  assert.ok(tests_(v).code.every(x => x[2] === ""), JSON.stringify(tests_(v).code));
  const configs = b.configs;
  b.configs = [...configs, { ...configs[0], lang: "rust", repo: RUST, path: "mpl/test-server/bug-config.json" }];
  assert.ok(tests_(T.viewOf(links, ps, "bug", "go-bug")).code.every(x => x[2]), JSON.stringify(tests_(T.viewOf(links, ps, "bug", "go-bug")).code));
  b.configs = configs;
  // One test: its row is only its name, as the Languages rows already say where it skips.
  assert.deepStrictEqual(tests_(v).tests.map(x => x[2]), [""], JSON.stringify(tests_(v).tests));
  // The title and a rule's text in their own views are never cut.
  const long = "x ".repeat(120) + "MUST";
  const r = { ...ruleOf(links, Q2), quote: long };
  links.rules.push({ ...r, id: "long" });
  assert.strictEqual(T.viewOf(links, ps, "rule", "long").quote, `“${long.trim()} …”`);
});

test("a library's Not measured lists only its own languages' reads", () => {
  const i = inputs();
  i.readErrors = [{ what: "rust#211's per-test coverage", why: "GitHub answered 500", feeds: "views", lib: "MPL", langs: ["rust"] }];
  const links = L.build(i), ps = P.problemsOf(links);
  assert.ok(tests_(T.viewOf(links, ps, "library", "MPL|rust")).unmeasured.some(x => /rust#211's per-test coverage/.test(x[1])));
  assert.ok(!(tests_(T.viewOf(links, ps, "library", "MPL|go")).unmeasured || []).length);
  // And the library's problem lines don't repeat it.
  assert.ok(!T.viewOf(links, ps, "library", "MPL|rust").problems.some(l => /Couldn't read/.test(l.text)));
});

test("a view 1 line's view has no kind name, and names its section by what it lists", () => {
  const i = inputs();
  i.prs[0].mergeableState = i.prs[1].mergeableState = "dirty";
  const links = L.build(i), ps = P.problemsOf(links);
  const line = P.linesOf(ps.filter(p => p.kind === "merge-conflicts"), links)[0];
  const v = T.viewOf(links, ps, "line", line.id);
  assert.deepStrictEqual([v.name, v.sections[0].name], ["", "The PRs"]);
  assert.doesNotMatch(V.thingHtml(v), /tkind|What it is about/);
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
  assert.match(A.askOf(`rule|${ruleOf(links, Q2).id}`, links, ps).prompt, /^Review this spec requirement in the change #101\./);
  // A test with nothing to fix asks what it checks and what it misses.
  const fine = links.tests.find(t => !ps.some(p => p.thing && p.thing.kind === "test" && p.thing.id === t.id) && T.viewOf(links, ps, "test", t.id).problems.length === 0);
  assert.match(A.askOf(`test|${fine.id}`, links, ps).prompt, /Say in one or two sentences what this test checks\. Then list as warnings what it misses/);
  assert.doesNotMatch(A.askFor({ line: { ...line, text: "ghp_" + "a".repeat(30) } }, links, ps).prompt, /ghp_a/);
});

test("the fix-all prompt holds each PR's branch, each line to fix with its facts, Kiro's open findings, and only the checked lines when asked", () => {
  const { links, ps } = all();
  const lines = P.groupsOf(ps).filter(g => g.counts).flatMap(g => P.linesOf(g.problems, links));
  const f = { pr: links.prs[0].id, sev: "should", title: "A finding", why: "Its why.", fix: "Fix: do it.", where: [{ path: "a.java", line: 3, end: 5 }] };
  const r = A.fixAllOf(links, ps, { findings: [f, { ...f, sev: "answered", title: "Settled" }], login: links.prs[0].author });
  for (const p of links.prs.filter(p => p.state === "open")) assert.ok(r.prompt.includes(`branch ${p.head} at ${p.sha.slice(0, 7)}`), p.name);
  for (const l of lines) assert.ok(r.prompt.includes(l.full || l.text), l.text);
  // The other machine has its own clones: files are named by repository, and no folder of this one shows.
  assert.doesNotMatch(r.prompt, /not cloned here|\/w\//);
  assert.match(r.prompt, /\. Should fix, [^:]+: A finding\n {3}Why: Its why\.\n {3}Fix: do it\.\n {3}Lines: a\.java line 3-5 in /);
  assert.doesNotMatch(r.prompt, /Settled/);
  assert.match(r.prompt, /push it to its PR's branch as a fast-forward\. Before a push, check that the PR has no approval/);
  assert.strictEqual(r.count, lines.length + P.groupsOf(ps).filter(g => ["review", "unmeasured"].includes(g.id)).flatMap(g => P.linesOf(g.problems, links)).length + 1);
  // Only the checked lines.
  const one = A.fixAllOf(links, ps, { ids: [lines[0].id] });
  assert.strictEqual(one.count, 1);
  assert.ok(one.prompt.includes(lines[0].full || lines[0].text));
  assert.ok(!lines.slice(1).some(l => one.prompt.includes(`. ${l.full || l.text}\n`)));
});

test("Ask Kiro's prompt gives each file its full path and the test's code, so the chat searches for nothing", () => {
  const { links, ps } = all();
  const line = P.groupsOf(ps).flatMap(g => P.linesOf(g.problems, links)).find(l => l.kind === "fails");
  const a = A.askFor(line.thing, links, ps, { [COMMONS]: "/w/commons" });
  assert.match(a.prompt, /Files:\n(- .*\n)*- \/w\/commons\/[^\n]*\.java:\d+\n/);
  assert.ok(a.prompt.includes(A.NO_SEARCH));
  assert.ok(A.askOf(line.id, links, ps).prompt.includes(A.NO_SEARCH));
  // A file in a repository with no clone open says so, instead of a path that isn't there.
  assert.deepStrictEqual(A.placesOf([{ open: { code: { repo: "aws/x", path: "a/b.rs", line: 3 } } }], {}), ["a/b.rs line 3 in aws/x (not cloned here)"]);
  // A code thing's id and a child's code link are the same place, named once. Each is read on its own too.
  assert.deepStrictEqual(A.placesOf([{ open: { kind: "code", id: "aws/x|a/b.rs:7" }, children: [{ open: { code: { repo: "aws/x", path: "a/b.rs", line: 7 } } }] }],
    { "aws/x": "/w/x/" }), ["/w/x/a/b.rs:7"]);
  assert.deepStrictEqual(A.placesOf([{ open: { kind: "code", id: "aws/x|a/b.rs:7" } }], { "aws/x": "/w/x" }), ["/w/x/a/b.rs:7"]);
  assert.deepStrictEqual(A.placesOf([{ text: "p", children: [{ open: { code: { repo: "aws/x", path: "a/c.rs", line: 2 } } }] }], { "aws/x": "/w/x" }), ["/w/x/a/c.rs:2"]);
  // Two PRs of one repository each have their own clone: a file at a PR's head is in that PR's clone.
  const two = { "aws/x": "/w/x-179", "aws/x@s179": "/w/x-179", "aws/x@s180": "/w/x-180" };
  assert.deepStrictEqual(A.placesOf([{ open: { code: { repo: "aws/x", sha: "s179", path: "a.rs", line: 1 } } }, { open: { code: { repo: "aws/x", sha: "s180", path: "a.rs", line: 2 } } }], two),
    ["/w/x-179/a.rs:1", "/w/x-180/a.rs:2"]);
  // The test's own body is in the prompt, cut at 80 lines.
  const t = L.get(links, "test", line.thing.id);
  assert.ok(t.body && a.prompt.includes(`Code: ${T.viewOf(links, ps, "test", t.id).code[0].text}:`), a.prompt);
  assert.ok(a.prompt.includes(t.body.split("\n").find(l => l.trim()).trim()));
  // A 200-line test, in its file.
  const key = Object.keys(links.testSources).find(k => k.endsWith(t.path)), long = Array.from({ length: 200 }, (_, k) => `  line${k};`);
  const was = [t.body, t.bodyLine, links.testSources[key]];
  Object.assign(t, { body: long.join("\n"), bodyLine: 1 }); links.testSources[key] = long;
  const cut = A.askFor(line.thing, links, ps, {}).prompt;
  [t.body, t.bodyLine, links.testSources[key]] = was;
  assert.ok(cut.includes("line70;") && !cut.includes("line150;"), "the code is cut at 80 lines");
});

test("a failing test's page says why it fails, from its first failure line", () => {
  const { links, ps } = all();
  const p = ps.find(x => x.kind === "fails" && x.thing.kind === "test");
  assert.ok(p, "the fixture has a failing test");
  p.facts = [["Failure", "\nexpected a miss but got a hit\n  at Foo.java:12"]];
  const v = T.viewOf(links, ps, "test", p.thing.id);
  assert.strictEqual(v.problems.find(l => l.kind === "fails").why, "Why: expected a miss but got a hit");
});

test("Ask Kiro's File fact is the problem's own repository's file, when two PRs change files of one path", () => {
  const { links, ps } = all();
  // A failing test's problem names the test's file; its repository is the test's.
  const p = ps.find(x => x.kind === "fails" && x.file);
  assert.ok(p, "the fixture has a failing test");
  const repo = L.get(links, "test", p.thing.id).repo;
  // Another PR's file of the same path, listed first.
  links.files.unshift({ ...links.files.find(f => f.path === p.file), repo: "aws/other", pr: "aws/other#1" });
  const a = A.askFor({ line: { problems: [p], text: p.text, thing: p.thing } }, links, ps, { [repo]: "/w/mine", "aws/other": "/w/other" });
  assert.ok(a.prompt.includes(`/w/mine/${p.file}`), a.prompt);
  assert.ok(!a.prompt.includes(`/w/other/${p.file}`), a.prompt);
  // A problem with a PR is in that PR's repository.
  const q = { ...p, pr: "aws/other#1", thing: { kind: "code", id: `aws/other|${p.file}:1` } };
  assert.ok(A.askFor({ line: { problems: [q], text: q.text, thing: q.thing } }, links, ps, { [repo]: "/w/mine", "aws/other": "/w/other" }).prompt.includes(`/w/other/${p.file}`));
  // With a thing whose view names no file, the File fact alone puts the file in its clone: by its PR, by its test,
  // or by the one changed file of that path.
  const bare = (x, l = links) => A.askFor({ line: { problems: [x], text: x.text, thing: { kind: "nothing", id: "x" } } }, l, ps, { [repo]: "/w/mine", "aws/other": "/w/other" }).prompt;
  assert.ok(bare({ ...p, pr: "aws/other#1" }).includes(`/w/other/${p.file}`));
  assert.ok(bare({ ...p, pr: "" }).includes(`/w/mine/${p.file}`));
  const one = { ...links, files: [{ path: "only.rs", repo: "aws/other" }] };
  assert.ok(bare({ ...p, pr: "", thing: { kind: "code", id: "c" }, file: "only.rs" }, one).includes("/w/other/only.rs"));
});

test("the review on load names the first line, the view's lines, each PR and each changed file's full path and lines", () => {
  const { links, ps } = all();
  const r = A.reviewOf(links, ps, { [COMMONS]: "/w/commons" });
  assert.match(r.prompt, /^Review the change #101, then wait for my questions\./);
  assert.ok(r.prompt.includes(`First line: ${P.verdictOf(ps, links).text}`));
  assert.match(r.prompt, /The change view:\n- /);
  const f = links.files.find(x => x.repo === COMMONS && (x.lines || []).length);
  assert.ok(r.prompt.includes(`/w/commons/${f.path}, changed lines `), r.prompt);
  for (const p of links.prs) assert.ok(r.prompt.includes(`- ${p.name}: ${p.title}`));
  assert.match(r.prompt, /wait for my questions\.\n/);
  assert.ok(r.prompt.includes(A.NO_SEARCH));
  // The review reads what each part of a change is for before anything else: the paths it is given, else the names.
  assert.match(r.prompt, /\n1\. First read crypto-tools-parts\.md, crypto-tools-checks\.md, correctness-driven-development\.md from the crypto-dev agent's context in full\./);
  const read = A.READ_FIRST.map(n => `/ctx/${n}`);
  assert.ok(A.reviewOf(links, ps, {}, { read }).prompt.includes(`\n1. First read ${read.join(", ")} in full.`));
  // Each spec requirement the new tests cite gets a verdict, with its tests named; unsure is Needs you.
  const cited = links.rules.find(x => x.tests.some(id => (L.get(links, "test", id) || {}).added));
  assert.ok(r.prompt.includes(`(${cited.spec}#${cited.section}): `), r.prompt);
  assert.match(r.prompt, /Covered \(every case has a test, and the facts agree\), Missing a case .*, or Needs you/);
  assert.doesNotMatch(r.prompt, /a person/);
  // A moved head is a new review; the same heads are the same review.
  const moved = { ...links, prs: links.prs.map((p, i) => i ? p : { ...p, sha: "0".repeat(40) }) };
  assert.strictEqual(A.reviewKey(links), A.reviewKey({ ...links, prs: [...links.prs].reverse() }));
  assert.notStrictEqual(A.reviewKey(links), A.reviewKey(moved));
});

test("an old-gaps line's prompt says the gaps are old and asks for no fix", () => {
  const { links, ps } = all();
  const a = A.askOf(P.oldGapsOf(links)[0].id, links, ps);
  assert.match(a.prompt, /^These are old gaps in Multi-Keyring: the change #101 didn't make them, and doesn't need to fix them\./);
  assert.match(a.prompt, /Don't change any code\./);
  // It lists the old gaps: Q4, which nothing touches, and Q2's Dafny gap, in code the change doesn't edit, not Q1.
  assert.match(a.prompt, /each child keyring/);
  assert.match(a.prompt, /If the generator keyring fails OnEncrypt.*no Dafny annotation cites it/);
  assert.doesNotMatch(a.prompt.split("Its gaps from before this change")[1], /On keyring initialization, a keyring MUST define at least one of the following:” \(multi-keyring\.md#inputs\)/);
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
  assert.strictEqual(P.verdictOf(P.problemsOf(links), links).state, "All 3 PRs are drafts");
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
  assert.ok(texts(links, P.problemsOf(links)).includes("merge: rust#211: required check Build was cancelled"));
});

test("an old test that fails in a language the change edits, and a test that never reaches its spec requirement's code there, are the change's", () => {
  const i = inputs();
  i.prs[0].files = [];
  i.runs.MPL.cases[1].r[3] = [0, 1, 0, 0, 0];
  let links = L.build(i);
  assert.ok(P.problemsOf(links).some(p => p.kind === "fails" && p.langs[0] === "rust"));
  const x = { state: "never-reaches", test_annotation: { repository: COMMONS, commit: "s101", path: "other/T.java", line: 3 }, requirement: { target: `spec/${SPEC}#inputs`, quote: Q1 } };
  links = build({ reach: { state: "done", mode: "changed", findings: [x] } });
  assert.ok(P.problemsOf(links).some(p => p.kind === "reach" && p.thing.kind === "code"));
});

test("the first line never says what isn't measured: that is in its own group", () => {
  const i = inputs({ run: { ...run(CASES()), state: "ci" } });
  i.prs[1].mergeableState = "dirty";
  const links = L.build(i), ps = P.problemsOf(links);
  assert.ok(P.groupsOf(ps).some(g => g.id === "unmeasured"));
  assert.deepStrictEqual(P.verdictOf(ps, links), { ready: false, text: "Not ready: 1 thing to fix", head: "Not ready: 1 thing to fix", also: [], state: "", note: "" });
  // Its lines carry their group's name, so a thing's tab puts them under Not measured, not Problems.
  assert.ok(T.changeOf(links, ps).groups.find(g => g.id === "unmeasured").lines.every(l => l.group === "Not measured"));
  assert.ok(T.changeOf(links, ps).groups.filter(g => g.counts).flatMap(g => g.lines).every(l => l.group === ""));
});

test("a contract exception excuses a test from citing a spec requirement; a MAY spec requirement needs no test", () => {
  const t = { added: true, isNew: true, rules: [], kind: "test server", results: { go: { contract: 1, runs: 1 } } };
  // An old test the change edits isn't a new test that cites no rule.
  assert.ok(!P.citesNoRule({ ...t, isNew: false, results: { go: { pass: 1, runs: 1 } } }));
  assert.ok(!P.citesNoRule(t));
  assert.ok(P.citesNoRule({ ...t, results: { go: { pass: 1, runs: 1 } } }));
  // Its words say what turned it off, in plain words.
  assert.strictEqual(T.summaryOf({ ...t, results: { go: { contract: 1, runs: 1 }, rust: { contract: 1, runs: 1 } } }, { runs: {} }),
    "skipped in every language: this component turns this shared test off");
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

test("in code the change edits, a language's gaps are new, merged per component, and its spec requirement items say so", () => {
  const cases = CASES();
  cases[1].r[1] = [0, 0, 1, 0, 0]; cases[1].r[2] = [0, 0, 1, 0, 0]; cases[1].why = {};
  const { links, ps } = all(dafnyEdited({ cases }));
  const lines = texts(links, ps);
  assert.ok(lines.includes("new: Multi-Keyring: the Dafny test servers don't support the new tests of 2 spec requirements"), lines.join("\n"));
  const comp = T.viewOf(links, ps, "component", SPEC).sections.find(s => s.id === "rules");
  const item = [...comp.shown, ...(comp.more ? comp.more.items : [])].find(i => i.open.id === ruleOf(links, Q2).id);
  assert.match(item.sub, /The Dafny test servers don't support its new tests/);
});

test("the rust code a PR edits cites no spec requirement, when the language's annotations cite none of the change's components", () => {
  const i = inputs();
  i.codebases[0].specs = { "framework/other.md": { title: "Other", reqs: [req("x", "It MUST.", [["C", "src/other.rs", 1, ""]])] } };
  const links = L.build(i), ps = P.problemsOf(links);
  assert.ok(texts(links, ps).includes("new: rust#211: no rust annotation cites a spec requirement of Multi-Keyring; the files it edits with none: multi_keyring.rs"), texts(links, ps).join("\n"));
  // A PR that edits no library code of that language says nothing.
  i.prs[1].files = [{ path: "README.md", status: "modified", patch: "@@ -1 +1 @@\n-a\n+b" }];
  const l2 = L.build(i);
  assert.ok(!P.problemsOf(l2).some(p => p.kind === "component-unread"));
});

test("CI scripts, a test server's code and files no implementation holds are not library code, so the change edits no library", () => {
  const i = inputs({ prs: [pr(MPL, 7, { files: [".github/scripts/coverage_lcov.py", "mpl/test-server/go/server.go", "README.md"].map(path => ({ path, status: "modified", patch: "@@ -1,1 +1,1 @@\n-a\n+b" })) })] });
  const links = L.build(i);
  assert.deepStrictEqual(links.files.filter(f => f.pr === `${MPL}#7`).map(f => f.kind), ["other", "test server", "other"]);
  assert.deepStrictEqual([...links.edited], ["MPL|rust"]);
  // A source file in a repository no implementation is built from isn't library code either.
  const j = inputs({ prs: [pr("aws/other", 3, { files: [{ path: "src/a.rs", status: "modified", patch: "@@ -1,1 +1,1 @@\n-a\n+b" }] })] });
  assert.strictEqual(L.build(j).files.find(f => f.pr === "aws/other#3").kind, "other");
});

test("a report with annotations of a spec but no text for it says they can't be matched, never that none cites it", () => {
  const i = inputs();
  i.codebases[0].specs = { "framework/other.md": { title: "Other", reqs: [req("x", "It MUST.", [["C", "src/other.rs", 1, ""]])] } };
  i.codebases[0].textless = { [SPEC]: 25 };
  const links = L.build(i), ps = P.problemsOf(links), lines = texts(links, ps);
  assert.ok(!ps.some(p => p.kind === "component-unread" || p.kind === "component-unread-old"), lines.join("\n"));
  assert.ok(lines.includes(`unmeasured: rust's duvet report has no text for ${SPEC.split("/").pop()}, so the 25 annotations of Multi-Keyring it reads, in code and tests, match its sections, not its spec requirements`), lines.join("\n"));
  const comp = T.viewOf(links, ps, "component", SPEC).sections.find(s => s.id === "langs");
  assert.ok([...comp.shown, ...(comp.more ? comp.more.items : [])].some(x => x.text === "rust: not measured" && /the 25 annotations it reads, in code and tests, can.t be matched/.test(x.sub)));
  // A line of that code names the rules of the section whose annotation is nearest above it, and only those.
  i.codebases[0].sections = { [SPEC]: { inputs: [["C", "src/keyring/multi_keyring.rs", 10]] } };
  const links2 = L.build(i), ps2 = P.problemsOf(links2);
  const rulesOn = n => (T.viewOf(links2, ps2, "code", L.lineId(RUST, "mpl/src/keyring/multi_keyring.rs", n)).sections.find(s => s.id === "rules") || { shown: [] }).shown;
  assert.deepStrictEqual(rulesOn(11).map(x => x.head ? x.text : x.open.id), ["Every spec requirement of the annotation's section, since the annotation doesn't say which one", ruleOf(links2, Q1).id]);
  // Why is said once, on the first line, not on each rule.
  assert.ok(rulesOn(11).filter(x => !x.head).every(x => !/no text/.test(x.sub || "")));
  // A line above every annotation is for no rule, and the section isn't drawn: no "not measured" over every spec.
  assert.deepStrictEqual(rulesOn(5), []);
  // When the change's patch shows the annotation's //# lines, the line's rule is the one they quote, of the 2 in
  // its section.
  const j = inputs({ rustFiles: [{ path: "mpl/src/keyring/multi_keyring.rs", status: "modified",
    patch: "@@ -28,0 +28,5 @@\n+fn x() {\n+    //= spec/multi-keyring.md#onencrypt\n+    //# If the generator keyring fails OnEncrypt, this OnEncrypt\n+    //# MUST also fail.\n+    call();" }] });
  j.codebases[0].specs = i.codebases[0].specs; j.codebases[0].textless = i.codebases[0].textless;
  j.codebases[0].sections = { [SPEC]: { onencrypt: [["C", "src/keyring/multi_keyring.rs", 29]] } };
  const links3 = L.build(j), ps3 = P.problemsOf(links3);
  const rulesOf3 = n => T.viewOf(links3, ps3, "code", L.lineId(RUST, "mpl/src/keyring/multi_keyring.rs", n)).sections.find(s => s.id === "rules").shown;
  assert.deepStrictEqual(rulesOf3(32).map(x => x.open.id), [ruleOf(links3, Q2).id]);
  // That quoted rule's test that recorded no lines is named under the line's tests too, as the rule's code it should run.
  const links3c = L.build({ ...j, coverage: { MPL: { rows: [covRow("[multi] a keyring must be defined", [32])] } } });
  const more3 = T.viewOf(links3c, P.problemsOf(links3c), "code", L.lineId(RUST, "mpl/src/keyring/multi_keyring.rs", 32)).sections.find(s => s.id === "tests").shown.find(i => /more test/.test(i.text));
  assert.deepStrictEqual(more3 && more3.children.map(c => c.open.id), [testNamed(links3c, "failsWhenGeneratorFails").id]);
  // Without those lines, both rules of the section.
  j.prs.find(p => p.repo === RUST).files[0].patch = "@@ -32,0 +32,1 @@\n+    call();";
  const links4 = L.build(j), ps4 = P.problemsOf(links4);
  assert.deepStrictEqual(T.viewOf(links4, ps4, "code", L.lineId(RUST, "mpl/src/keyring/multi_keyring.rs", 32)).sections.find(s => s.id === "rules").shown.filter(x => !x.head).map(x => x.open.id).sort(),
    [ruleOf(links4, Q2).id, ruleOf(links4, Q4).id].sort());
  const rulesWith = patch => { j.prs.find(p => p.repo === RUST).files[0].patch = patch; const l = L.build(j);
    return T.viewOf(l, P.problemsOf(l), "code", L.lineId(RUST, "mpl/src/keyring/multi_keyring.rs", 29)).sections.find(s => s.id === "rules").shown.map(x => x.head ? "head" : x.open.id).sort(); };
  // A block that quotes both rules of the section is for both, with no head line.
  assert.deepStrictEqual(rulesWith(`@@ -28,0 +28,5 @@\n+fn x() {\n+    //= spec/multi-keyring.md#onencrypt\n+    //# ${Q2}\n+    //# ${Q4}\n+    call();`),
    [ruleOf(links4, Q2).id, ruleOf(links4, Q4).id].sort());
  // A block the patch cuts short ("MUST also" ends the hunk) could be either rule: both, under the head line.
  assert.deepStrictEqual(rulesWith("@@ -28,0 +28,3 @@\n+fn x() {\n+    //= spec/multi-keyring.md#onencrypt\n+    //# If the generator keyring fails OnEncrypt, this OnEncrypt"),
    ["head", ruleOf(links4, Q2).id, ruleOf(links4, Q4).id].sort());
  // The report's text is what is missing: textlessOf finds the spec its annotations cite that has no requirements.
  const D = require("../summaries/duvet.js");
  const html = `<script type="application/json" id=result>${JSON.stringify({ specifications: { "spec/framework/a.md": { requirements: [0] }, "spec/framework/b.md": { requirements: [] } },
    annotations: [{ target_path: "spec/framework/a.md" }, { target_path: "spec/framework/b.md" }, { target_path: "spec/framework/c.md" }, { target_path: "spec/framework/c.md", type: "SPEC" }] })}</script>`;
  assert.deepStrictEqual(D.textlessOf(html, ["framework"]), { "framework/b.md": 1, "framework/c.md": 1 });
});

test("a report with no text for a spec: a spec requirement that duvet test reach checked reads reach, and the library tab gives the same reason", () => {
  const i = inputs({ reach: { state: "done", mode: "changed", findings: [{ state: "ok", test_annotation: { repository: COMMONS, commit: "s101", path: TEST_FILE, line: 8 },
    requirement: { target: `spec/${SPEC}#inputs`, quote: Q1 }, implementations: [{ path: "mpl/src/keyring/multi_keyring.rs", line: 10, region: [11, 14] }] }] } });
  i.codebases[0].specs = { "framework/other.md": { title: "Other", reqs: [req("x", "It MUST.", [["C", "src/other.rs", 1, ""]])] } };
  i.codebases[0].textless = { [SPEC]: 25 };
  const links = L.build(i), ps = P.problemsOf(links);
  const row = cb => T.viewOf(links, ps, "rule", ruleOf(links, Q1).id).sections.find(s => s.id === "langs").shown.find(x => x.text.startsWith(cb));
  assert.deepStrictEqual([row("rust:").text, row("rust:").state], ["rust: annotation at multi_keyring.rs line 10 · 1 test annotation of it reaches its code", "ok"]);
  // A rule reach didn't check still says why it isn't measured.
  assert.strictEqual(T.viewOf(links, ps, "rule", ruleOf(links, Q2).id).sections.find(s => s.id === "langs").shown.find(x => x.text.startsWith("rust:")).text, "rust: not measured");
  const lib = T.viewOf(links, ps, "library", L.libraryId("MPL", "rust")).sections.find(s => s.id === "components");
  const comp = [...lib.shown, ...(lib.more ? lib.more.items : [])].find(x => x.text === "Multi-Keyring");
  assert.deepStrictEqual([comp.sub, comp.state], ["its duvet report has no text for this spec, so the 25 annotations it reads, in code and tests, can't be matched to spec requirements", "none"]);
});

test("a report with no text for a spec still says which spec requirements' sections its code annotations cite", () => {
  const i = inputs();
  i.codebases[0].specs = { "framework/other.md": { title: "Other", reqs: [req("x", "It MUST.", [["C", "src/other.rs", 1, ""]])] } };
  i.codebases[0].textless = { [SPEC]: 25 };
  i.codebases[0].sections = { [SPEC]: { inputs: [["C", "src/keyring/multi_keyring.rs", 10]] } };
  const links = L.build(i), ps = P.problemsOf(links);
  const row = q => T.viewOf(links, ps, "rule", ruleOf(links, q).id).sections.find(s => s.id === "langs").shown.find(x => x.text.startsWith("rust:"));
  assert.deepStrictEqual([row(Q1).text, row(Q1).state], ["rust: can't tell if its annotation at multi_keyring.rs line 10 is for this spec requirement or another of its section", "info"]);
  // No rust code annotation cites the onencrypt section, and a test of the change cites Q2: a thing to fix.
  assert.deepStrictEqual([row(Q2).text, row(Q2).state], ["rust: no annotation in its section", "bad"]);
  // That row says it, so the rule's Problems don't say it again.
  assert.ok(!T.viewOf(links, ps, "rule", ruleOf(links, Q2).id).problems.some(l => /annotation cites it/.test(l.text)));
  assert.ok(ps.some(p => p.kind === "rule-no-cite" && p.thing.id === ruleOf(links, Q2).id && p.codebase === i.codebases[0].key), texts(links, ps).join("\n"));
  assert.ok(!ps.some(p => p.kind === "rule-no-cite" && p.thing.id === ruleOf(links, Q1).id));
  const comp = T.viewOf(links, ps, "component", SPEC).sections.find(s => s.id === "langs");
  const r = [...comp.shown, ...(comp.more ? comp.more.items : [])].find(x => x.text.startsWith("rust:"));
  assert.strictEqual(r.text, "rust: annotations cite 1 of its 2 sections");
  // Reach that finds a test that never runs the rule's code makes its row red.
  links.reach = [...(links.reach || []), { codebase: i.codebases[0].key, rule: ruleOf(links, Q1).id, verdict: "not-reached", regions: [] }];
  assert.deepStrictEqual([row(Q1).state, /never reaches its code/.test(row(Q1).text)], ["bad", true]);
  links.reach = links.reach.slice(0, -1);
  // Reach's count is of rules, out of the component's rules.
  links.reach = [...(links.reach || []), { codebase: i.codebases[0].key, rule: ruleOf(links, Q1).id, verdict: "reached" }];
  const comp2 = T.viewOf(links, ps, "component", SPEC).sections.find(s => s.id === "langs");
  const nRules = L.get(links, "component", SPEC).rules.length;
  assert.strictEqual([...comp2.shown, ...(comp2.more ? comp2.more.items : [])].find(x => x.text.startsWith("rust:")).text,
    // Reach checked only Q1, so the count is of the rules it checked, not of every rule.
    `rust: annotations cite 1 of its 2 sections · a test runs the code of 1 of the 1 checked`);
  assert.ok(nRules > 1);
  links.reach = links.reach.slice(0, -1);
  // The library tab says the same match, not that the annotations can't be matched.
  const lib = T.viewOf(links, ps, "library", L.libraryId("MPL", "rust")).sections.find(s => s.id === "components");
  const libRow = [...lib.shown, ...(lib.more ? lib.more.items : [])].find(x => x.text === "Multi-Keyring");
  assert.deepStrictEqual([libRow.sub, libRow.state], ["annotations cite 1 of its 2 sections", "info"]);
  // A rule with no tick in a list says which language's row it is from.
  const rules = T.viewOf(links, ps, "component", SPEC).sections.find(s => s.id === "rules"), q1 = [...rules.shown, ...(rules.more ? rules.more.items : [])].find(x => x.open.id === ruleOf(links, Q1).id);
  assert.deepStrictEqual([q1.state, q1.sub], ["warn", "Dafny: annotation at Multi.dfy line 5 · its test isn't supported"]);
  // A test's What it checks gives the same reason beside the rule, with no section.
  const t = links.tests.find(x => x.rules.includes(ruleOf(links, Q1).id));
  const checked = T.viewOf(links, ps, "test", t.id).sections.find(s => s.id === "rules").shown.find(x => x.open.id === ruleOf(links, Q1).id);
  // It ran only in rust, so the row is rust's.
  assert.deepStrictEqual([checked.state, checked.sub], ["none", "rust: can't tell if its annotation at multi_keyring.rs line 10 is for this spec requirement or another of its section"]);
  // A rust file's tab gives the rule rust's row too.
  const onRust = T.viewOf(links, ps, "code", L.lineId(RUST, "mpl/src/keyring/multi_keyring.rs", 11)).sections.find(s => s.id === "rules").shown.find(x => !x.head);
  assert.ok(!/Dafny/.test(onRust.sub), onRust.sub);
  // textlessSectionsOf reads the sections from the report, only for the specs it has no text for.
  const D = require("../summaries/duvet.js");
  const html = `<script type="application/json" id=result>${JSON.stringify({ specifications: { "spec/framework/a.md": { requirements: [0] } },
    annotations: [{ target_path: "spec/framework/a.md", target_section: "x", source: "src/a.rs", line: 1 }, { target_path: "spec/framework/b.md", target_section: "Init", source: "src/b.rs", line: 4 },
      { target_path: "spec/framework/b.md", target_section: "init", source: "T.java", line: 9, type: "TEST" }] })}</script>`;
  assert.deepStrictEqual(D.textlessSectionsOf(html, ["framework"]), { "framework/b.md": { init: [["C", "src/b.rs", 4]] } });
});

test("a library tab names the PR whose library code its duvet report doesn't hold", () => {
  const file = path => ({ path, status: "added", patch: "@@ -0,0 +1,1 @@\n+fn a() {}" });
  // rust#211's own new file is in its report, which this is, so only rust#212 has a row.
  const i = inputs({ rustFiles: [file("mpl/src/keyring/helper.rs")], prs: [pr(RUST, 212, { files: [file("mpl/src/keyring/new_keyring.rs")] })] });
  const links = L.build(i), ps = P.problemsOf(links);
  const s = T.viewOf(links, ps, "library", L.libraryId("MPL", "rust")).sections.find(x => x.id === "components");
  const rows = [...s.shown, ...(s.more ? s.more.items : [])].filter(x => /library code/.test(x.text)), row = rows[0];
  assert.strictEqual(rows.length, 1);
  assert.deepStrictEqual([row.text, row.sub, row.open], ["rust#212's library code: 1 file",
    "this tab reads rust#211's duvet report, which doesn't hold rust#212's code, so its components can't be named", { kind: "pr", id: `${RUST}#212` }]);
});

test("a line under an exception is for the exception's spec requirement, even when the report has no text for another spec", () => {
  const i = inputs();
  i.codebases[0].textless = { "framework/keyring-interface.md": 3 };
  const links = L.build(i), ps = P.problemsOf(links);
  const line = T.viewOf(links, ps, "code", L.lineId(RUST, "mpl/src/keyring/multi_keyring.rs", 3)).sections.find(s => s.id === "rules");
  assert.deepStrictEqual(line.shown.map(x => x.open), [{ kind: "rule", id: ruleOf(links, Q3).id }]);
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

test("a spec requirement's row says when a language's code comes from main", () => {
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

test("two spec requirements that read the same as far as a line shows start with their sections", () => {
  const i = inputs();
  const same = "If a cache entry is found and the entry's TTL has not expired, the hierarchical keyring MUST use those materials for this very operation and no other.";
  i.codebases[0].specs[SPEC].reqs.push(req("onencrypt", same + " On encrypt.", [["C", "src/keyring/multi_keyring.rs", 11, ""]]),
    req("ondecrypt", same + " On decrypt.", [["C", "src/keyring/multi_keyring.rs", 11, ""]]));
  // The report holds the spec's headings, so each section reads as its heading does: "OnDecrypt", not "Ondecrypt".
  i.codebases[0].specs[SPEC].headings = { onencrypt: "OnEncrypt", ondecrypt: "OnDecrypt" };
  const links = L.build(i), ps = P.problemsOf(links);
  // The change's rules tab lists them under their sections' headings, so a row doesn't say its section again.
  const rules = T.viewOf(links, ps, "rules", "change").sections.find(s => s.id === "rules");
  const under = [...rules.shown, ...(rules.more ? rules.more.items : [])].flatMap(g => (g.children || []).filter(x => /cache entry/.test(x.text)).map(x => [g.text, x.text.slice(0, 4), /#on(en|de)crypt/.test(x.sub)])).sort();
  assert.deepStrictEqual(under, [["OnDecrypt", "“If ", false], ["OnEncrypt", "“If ", false]]);
  // A report with no headings gives the anchor in words: "Get encryption materials", not get-encryption-materials.
  assert.strictEqual(T.sectionName({ section: "get-encryption-materials" }), "Get encryption materials");
});

test("a component's view shows its old gaps, unfolded, since an old-gaps line opens it", () => {
  const { links, ps } = all();
  const old = T.viewOf(links, ps, "component", SPEC).sections.find(s => s.id === "old");
  assert.ok(old.open && !old.more && old.shown.some(i => /each child keyring/.test(i.text)), JSON.stringify(old));
  // A rule one language marks an exception says so beside what another language misses.
  const i = inputs();
  i.codebases[1].specs[SPEC].reqs.push(req("security", Q3, [], "SHOULD"));
  const l = L.build(i), q3 = T.viewOf(l, P.problemsOf(l), "component", SPEC).sections.find(s => s.id === "old").shown.find(x => x.open.id === ruleOf(l, Q3).id);
  assert.strictEqual(q3.sub, "multi-keyring.md#security · no test cites it · no Dafny annotation · rust marks it an exception");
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

test("panel.js: with no read given, the change is read with Compare.componentsForChange's components, as on All checks", async () => {
  const Panel = require("./panel.js");
  const { root } = clicks();
  const seen = [];
  const comps = [{ id: "multi-keyring" }];
  global.window = { open() {},
    Compare: { componentsForChange: async (config, source) => { seen.push([config.components.length, source]); return comps; } },
    ChangeRead: { read: async (source, step, opts) => { seen.push(await opts.componentsOf(), opts.Compare === global.window.Compare); return inputs(); } } };
  global.fetch = async () => ({ ok: true, json: async () => ({ components: [1, 2] }) });
  try {
    await Panel.create(root, () => {}).read("#101");
    assert.deepStrictEqual(seen, [[2, "#101"], comps, true]);
  } finally { delete global.window; delete global.fetch; }
});

test("panel.js's pages load compare.js and the mutation summary before it, so the panel reads the change's components", () => {
  const fs = require("fs"), path = require("path");
  for (const page of ["duvet", "test-servers"]) {
    const html = fs.readFileSync(path.join(__dirname, "..", page, "index.html"), "utf8"), at = s => html.indexOf(`<script src="${s}"></script>`);
    for (const s of ["../summaries/mutation.js", "../components/compare.js"]) assert.ok(at(s) >= 0 && at(s) < at("../change/panel.js"), `${page}: ${s}`);
  }
});

// ---------- view.js ----------
test("the change view says ready or not, then each group, then the old gaps, then the folds", () => {
  const { links, ps } = all();
  const h = V.changeHtml(T.changeOf(links, ps), { grid: "<table class=grid></table>", source: "#101" });
  assert.match(h, new RegExp(`✗ ${P.verdictOf(ps, links).text}`));
  const at = s => h.indexOf(s);
  assert.ok(at("In the new code") < at("Found in existing code") && at("Found in existing code") < at("Gaps from before this change") && at("Gaps from before this change") < at("PRs in this change"));
  assert.match(h, /data-thing="test\|/);
  assert.match(h, /data-fold="grid"/);
  assert.doesNotMatch(h, /Squash and merge all/, "the web page doesn't merge");
  for (const w of [/\bmap\b/i, /\bnode\b/i, /\bedge\b/i, /\blink\b/i, /\bstar\b/i]) assert.doesNotMatch(h.replace(/<[^>]+>/g, " "), w);
  const t = V.thingHtml(T.viewOf(links, ps, "rule", ruleOf(links, Q2).id));
  assert.match(t, /Languages/);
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

test("read.js: the change's PRs' default branches are asked for at once, and the PRs keep their order", async () => {
  const commons = { repo: COMMONS, n: 9, pr: ghPr(COMMONS, 9, "```\nTest-Server-Override: aws/aws-crypto-tools-rust#1\n```") };
  const one = { repo: RUST, n: 1, pr: ghPr(RUST, 1) };
  const restore = standIn({
    [`repos/${COMMONS}/pulls/9`]: commons.pr, prsFor: { "#9": [commons, one] },
    search: [{ repository_url: `https://api.github.com/repos/${MPL}`, number: 2, body: "```\nTest-Server-Override: aws/aws-crypto-tools-commons#9\n```" }],
    [`repos/${MPL}/pulls/2`]: ghPr(MPL, 2, "```\nTest-Server-Override: aws/aws-crypto-tools-commons#9\n```"),
  });
  let open = 0, most = 0;
  C.defaultBranch = async () => { open++; most = Math.max(most, open); await new Promise(r => setTimeout(r, 20)); open--; return "main"; };
  try {
    assert.deepStrictEqual((await R.prsOf("#9")).prs.map(p => `${p.repo}#${p.n}`), [`${COMMONS}#9`, `${RUST}#1`, `${MPL}#2`]);
    // One for each of the 3 PRs, at the same time; one at a time would be 1.
    assert.ok(most >= 3, `at most ${most} at once`);
  } finally { restore(); }
});

test("read.js: a PR the extension opened for the change is in it at once, before GitHub's search finds it, until it merges", async () => {
  const SPEC = "awslabs/aws-encryption-sdk-specification";
  const commons = { repo: COMMONS, n: 9, pr: ghPr(COMMONS, 9, "```\nTest-Server-Override: aws/aws-crypto-tools-rust#1\n```") };
  const one = { repo: RUST, n: 1, pr: ghPr(RUST, 1) };
  const answers = { [`repos/${SPEC}/pulls/4`]: ghPr(SPEC, 4), [`repos/${COMMONS}/pulls/9`]: commons.pr, prsFor: { "#9": [commons, one] }, search: [] };
  const restore = standIn(answers);
  try {
    const names = r => r.prs.map(p => `${p.repo}#${p.n}`);
    assert.deepStrictEqual(names(await R.prsOf("#9")), [`${COMMONS}#9`, `${RUST}#1`]);
    const r = await R.prsOf("#9", [{ repo: SPEC, n: 4 }]);
    assert.deepStrictEqual(names(r), [`${COMMONS}#9`, `${RUST}#1`, `${SPEC}#4`]);
    assert.strictEqual(r.prs[2].named, true);
    answers[`repos/${SPEC}/pulls/4`] = { ...ghPr(SPEC, 4), state: "closed" };
    assert.deepStrictEqual(names(await R.prsOf("#9", [{ repo: SPEC, n: 4 }])), [`${COMMONS}#9`, `${RUST}#1`]);
  } finally { restore(); }
});

test("read.js: a PR that names the change but is stacked on one of its PRs is later work, not in the change, unless it is the PR picked", async () => {
  const commons = { repo: COMMONS, n: 9, pr: ghPr(COMMONS, 9, "```\nTest-Server-Override: aws/aws-crypto-tools-rust#1\n```") };
  const one = { repo: RUST, n: 1, pr: ghPr(RUST, 1) };
  const body = "```\nTest-Server-Override: aws/aws-crypto-tools-commons#9\n```";
  const two = { ...ghPr(RUST, 2, body), base: { ref: "h1" } };
  const restore = standIn({ [`repos/${RUST}/pulls/2`]: two, [`repos/${COMMONS}/pulls/9`]: commons.pr, prsFor: { "#9": [commons, one], [`${RUST}#2`]: [{ repo: RUST, n: 2, pr: two }] },
    search: [{ repository_url: `https://api.github.com/repos/${RUST}`, number: 2, body }] });
  try {
    const r = await R.prsOf("#9");
    assert.deepStrictEqual([r.prs.map(p => `${p.repo}#${p.n}`), r.above], [[`${COMMONS}#9`, `${RUST}#1`], [{ repo: RUST, n: 2, on: { repo: RUST, n: 1 } }]]);
    assert.deepStrictEqual((await R.prsOf(`${RUST}#2`)).above, []);
  } finally { restore(); }
});

test("read.js: the open PRs under a PR of the change in its stack merge with it, so they are in the change", async () => {
  const commons = { repo: COMMONS, n: 9, pr: ghPr(COMMONS, 9, "```\nTest-Server-Override: aws/aws-crypto-tools-rust#3\n```") };
  const at = (n, base) => ({ ...ghPr(RUST, n), base: { ref: base } });
  const restore = standIn({ [`repos/${COMMONS}/pulls/9`]: commons.pr, prsFor: { "#9": [commons, { repo: RUST, n: 3, pr: at(3, "h2") }] }, search: [],
    [`repos/${RUST}/pulls?head=aws:h2`]: [{ number: 2 }], [`repos/${RUST}/pulls/2`]: at(2, "h1"), [`repos/${RUST}/pulls?head=aws:h1`]: [{ number: 1 }], [`repos/${RUST}/pulls/1`]: at(1, "main") });
  try {
    const r = await R.prsOf("#9");
    assert.deepStrictEqual(r.prs.map(p => [`${p.repo}#${p.n}`, p.over || []]), [[`${COMMONS}#9`, []], [`${RUST}#3`, []], [`${RUST}#2`, [`${RUST}#3`]], [`${RUST}#1`, [`${RUST}#3`]]]);
    assert.deepStrictEqual(r.errors, []);
  } finally { restore(); }
});

test("read.js: a commons PR stacked on another commons PR brings the one below into the change", async () => {
  const top = { ...ghPr(COMMONS, 101), base: { ref: "lucmcdon/kms" } };
  const restore = standIn({ [`repos/${COMMONS}/pulls/101`]: top, prsFor: { "#101": [{ repo: COMMONS, n: 101, pr: top }] }, search: [],
    [`repos/${COMMONS}/pulls?head=aws:lucmcdon%2Fkms`]: [{ number: 72 }], [`repos/${COMMONS}/pulls/72`]: { ...ghPr(COMMONS, 72), base: { ref: "main" } } });
  try {
    const r = await R.prsOf("#101");
    assert.deepStrictEqual(r.prs.map(p => [`${p.repo}#${p.n}`, p.over || []]), [[`${COMMONS}#101`, []], [`${COMMONS}#72`, [`${COMMONS}#101`]]]);
    assert.deepStrictEqual(r.errors, []);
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
    // In plain words, with GitHub's own text kept for the tooltip.
    assert.deepStrictEqual(r.errors, [{ what: "the PRs that name this change", why: "GitHub's rate limit ran out", raw: "GitHub 403: rate limited", feeds: "problems" }]);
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
    assert.deepStrictEqual(errors, [{ what: "the mpl test sources", why: "GitHub had an error (500); try again", raw: "GitHub 500", feeds: "problems" }]);
  } finally { r2(); }
});

test("read.js: a stacked PR waits on the one below, and conflicts two PRs down hold it back", async () => {
  const commons = { repo: COMMONS, n: 9, pr: ghPr(COMMONS, 9) };
  const two = { repo: RUST, n: 2, pr: { ...ghPr(RUST, 2), base: { ref: "lucmcdon/below" } } };
  const restore = standIn({ [`repos/${COMMONS}/pulls/9`]: commons.pr,
    [`repos/${RUST}/pulls?head=aws:lucmcdon%2Fbelow`]: [{ number: 1, title: "below" }], [`repos/${RUST}/pulls/1`]: { ...ghPr(RUST, 1), base: { ref: "lucmcdon/lower" } },
    [`repos/${RUST}/pulls?head=aws:lucmcdon%2Flower`]: [{ number: 3, title: "lower" }], [`repos/${RUST}/pulls/3`]: { ...ghPr(RUST, 3), mergeable_state: "dirty" },
    prsFor: { "#9": [commons, two] }, search: [], files: { [`${RUST}#2`]: [{ filename: "a.rs", status: "modified", patch: "@@ -1 +1 @@\n-x\n+y", additions: 85, deletions: 77 }] },
    graphql: () => ({ data: { repository: { pullRequest: { reviewDecision: "", commits: { nodes: [] } } } } }) });
  try {
    const i = await R.read("#9");
    assert.deepStrictEqual(i.prs.find(x => x.n === 2).waitsOn, { repo: RUST, n: 1, title: "below", conflicted: { repo: RUST, n: 3, title: "lower" }, chain: [{ repo: RUST, n: 1 }, { repo: RUST, n: 3 }] });
    // GitHub's own counts of a file's added and removed lines are kept, not the patch's.
    assert.deepStrictEqual(["additions", "deletions"].map(k => i.prs.find(x => x.n === 2).files[0][k]), [85, 77]);
  } finally { restore(); }
});

test("read.js: a language PR joins its commons PR's change only while that is open, and a stacked PR waits on the one below", async () => {
  const line = "```\nTest-Server-Override: aws/aws-crypto-tools-commons#9\n```";
  let restore = standIn({ [`repos/${RUST}/pulls/2`]: ghPr(RUST, 2, line), [`repos/${COMMONS}/pulls/9`]: { ...ghPr(COMMONS, 9), state: "closed" } });
  try { assert.strictEqual(await R.commonsOf(`${RUST}#2`), ""); } finally { restore(); }
  const commons = { repo: COMMONS, n: 9, pr: ghPr(COMMONS, 9) };
  const two = { repo: RUST, n: 2, pr: { ...ghPr(RUST, 2), base: { ref: "lucmcdon/below" } } };
  restore = standIn({ [`repos/${COMMONS}/pulls/9`]: commons.pr, [`repos/${RUST}/pulls?head=aws:lucmcdon%2Fbelow`]: [{ number: 1, title: "below" }],
    [`repos/${RUST}/pulls/1`]: { ...ghPr(RUST, 1), mergeable_state: "dirty" },
    prsFor: { "#9": [commons, two] }, search: [], files: {},
    graphql: () => ({ data: { repository: { pullRequest: { reviewDecision: "", commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false },
      nodes: [{ __typename: "CheckRun", name: "Build", status: "COMPLETED", conclusion: "SUCCESS", isRequired: true, checkSuite: { id: "A" } },
        { __typename: "CheckRun", name: "Lint", status: "COMPLETED", conclusion: "FAILURE", isRequired: false, checkSuite: { id: "A" } }] } } } }] } } } } }) });
  try {
    const i = await R.read("#9");
    const p = i.prs.find(x => x.n === 2);
    assert.deepStrictEqual(p.waitsOn, { repo: RUST, n: 1, title: "below", conflicted: { repo: RUST, n: 1, title: "below" }, chain: [{ repo: RUST, n: 1 }] });
    assert.deepStrictEqual(p.ci.required.map(c => c.name), ["Build"]);
    assert.deepStrictEqual(p.ci.failed, [{ name: "Lint", url: undefined, required: false }]);
  } finally { restore(); }
});

test("read.js: a stacked PR's check that its default branch requires counts as required, so its failure is a thing to fix", async () => {
  const commons = { repo: COMMONS, n: 9, pr: ghPr(COMMONS, 9) };
  const two = { repo: RUST, n: 2, pr: { ...ghPr(RUST, 2), base: { ref: "lucmcdon/below" } } };
  const restore = standIn({ [`repos/${COMMONS}/pulls/9`]: commons.pr, [`repos/${RUST}/pulls?head=aws:lucmcdon%2Fbelow`]: [{ number: 1, title: "below" }],
    [`repos/${RUST}/rules/branches/main`]: [{ type: "deletion" }, { type: "required_status_checks", parameters: { required_status_checks: [{ context: "Lint" }] } }],
    // Classic branch protection requires Docs, which the rules list doesn't have.
    [`repos/${RUST}/branches/main`]: { name: "main", protection: { enabled: true, required_status_checks: { contexts: ["Docs"] } } },
    prsFor: { "#9": [commons, two] }, search: [], files: {},
    graphql: () => ({ data: { repository: { pullRequest: { reviewDecision: "", commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false },
      nodes: [{ __typename: "CheckRun", name: "Lint", status: "COMPLETED", conclusion: "FAILURE", isRequired: false, checkSuite: { id: "A" } },
        { __typename: "CheckRun", name: "Docs", status: "COMPLETED", conclusion: "FAILURE", isRequired: false, checkSuite: { id: "A" } }] } } } }] } } } } }) });
  try {
    const i = await R.read("#9");
    const p = i.prs.find(x => x.n === 2);
    assert.deepStrictEqual(p.ci.failed.map(c => [c.name, c.required, c.on]), [["Lint", true, "main"], ["Docs", true, "main"]]);
    // main's rules ask no review, so the stacked PR needs none when it lands there.
    assert.strictEqual(p.reviewLater, false);
  } finally { restore(); }
});

test("read.js: a branch asks a review when its spec requirements have a pull_request spec requirement that needs an approval", async () => {
  const restore = standIn({ [`repos/${RUST}/rules/branches/main?per_page=100&page=1`]: [{ type: "pull_request", parameters: { required_approving_review_count: 1 } }],
    [`repos/${RUST}/rules/branches/dev?per_page=100&page=1`]: [{ type: "pull_request", parameters: { required_approving_review_count: 0 } }],
    [`repos/${RUST}/branches/main`]: { name: "main" }, [`repos/${RUST}/branches/dev`]: { name: "dev" } });
  try {
    assert.deepStrictEqual([(await R.landsOnRequired(RUST, "main")).review, (await R.landsOnRequired(RUST, "dev")).review], [true, false]);
  } finally { restore(); }
});

test("read.js: a protected branch with no pull_request spec requirement asks a review when its classic protection does", async () => {
  const JS = "aws/aws-encryption-sdk-javascript";
  const base = { [`repos/${JS}/rules/branches/master?per_page=100&page=1`]: [], [`repos/${JS}/rules/branches/open?per_page=100&page=1`]: [] };
  const fails = why => async () => { throw new Error(why); };
  let restore = standIn({ ...base, [`repos/${JS}/branches/master/protection/required_pull_request_reviews`]: { required_approving_review_count: 1 },
    [`repos/${JS}/branches/master`]: { name: "master", protected: true }, [`repos/${JS}/branches/open`]: { name: "open", protected: false } });
  try {
    assert.deepStrictEqual([(await R.landsOnRequired(JS, "master")).review, (await R.landsOnRequired(JS, "open")).review], [true, false]);
  } finally { restore(); }
  // GitHub answers 404 when the protection asks no review, and any other error leaves it unknown.
  for (const [why, want] of [["GitHub 404 for x: Not Found", false], ["GitHub 502 for x: bad gateway", undefined]]) {
    restore = standIn({ ...base, [`repos/${JS}/branches/master`]: { name: "master", protected: true } });
    const keep = global.ghJson;
    global.ghJson = path => /required_pull_request_reviews$/.test(path) ? fails(why)() : keep(path);
    try { assert.strictEqual((await R.landsOnRequired(JS, "master")).review, want); } finally { global.ghJson = keep; restore(); }
  }
});

test("read.js: a branch's required checks are read from every page of its spec requirements, past the first 100", async () => {
  const rule = i => ({ type: "required_status_checks", parameters: { required_status_checks: [{ context: `c${i}` }] } });
  const restore = standIn({ [`repos/${RUST}/rules/branches/main?per_page=100&page=1`]: Array.from({ length: 100 }, (_, i) => rule(i)),
    [`repos/${RUST}/rules/branches/main?per_page=100&page=2`]: [rule(100)], [`repos/${RUST}/branches/main`]: { name: "main" } });
  try {
    const { checks } = await R.landsOnRequired(RUST, "main");
    assert.deepStrictEqual([checks.size, checks.has("c100")], [101, true]);
  } finally { restore(); }
});

test("read.js: a failed read of the change's components says so, so the first line can't say Nothing to fix", async () => {
  const commons = { repo: COMMONS, n: 9, pr: ghPr(COMMONS, 9) };
  const restore = standIn({ [`repos/${COMMONS}/pulls/9`]: commons.pr, prsFor: { "#9": [commons] }, search: [], files: {},
    graphql: () => ({ data: { repository: { pullRequest: { reviewDecision: null, commits: { nodes: [] } } } } }) });
  try {
    const i = await R.read("#9", () => {}, { componentsOf: async () => { throw new Error("GitHub 500"); } });
    assert.deepStrictEqual(i.readErrors.filter(e => e.what === "the change's components").map(e => [e.why, e.feeds]), [["GitHub had an error (500); try again", "problems"]]);
    assert.match(P.verdictOf(P.problemsOf(L.build(i)), L.build(i)).text, /couldn't be read/);
    let asked = 0;
    const ok = await R.read("#9", () => {}, { componentsOf: async () => { asked++; return []; } });
    assert.strictEqual(asked, 1);
    assert.ok(!ok.readErrors.some(e => e.what === "the change's components"));
  } finally { restore(); }
});

test("read.js: a language with no PR in the change reads main's report and says so", async () => {
  const commons = { repo: COMMONS, n: 9, pr: ghPr(COMMONS, 9) };
  const col = (key, repo, state) => ({ key, label: key, langs: [key], repo, dir: "", state, why: "", ref: "x", specs: {} });
  const restore = standIn({ [`repos/${COMMONS}/pulls/9`]: commons.pr, prsFor: { "#9": [commons] }, search: [], files: {},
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

test("read.js: when GitHub's rate limit runs out, the change keeps its last read, says when it was read and when the limit resets", async () => {
  const commons = { repo: COMMONS, n: 9, pr: ghPr(COMMONS, 9) };
  const restore = standIn({ [`repos/${COMMONS}/pulls/9`]: commons.pr, prsFor: { "#9": [commons] }, search: [], files: {},
    graphql: () => ({ data: { repository: { pullRequest: { reviewDecision: "", commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: [] } } } }] } } } } }) });
  try {
    const first = await R.read("#9");
    assert.ok(first && first.prs.length === 1 && !first.readErrors.some(e => e.rate));
    // Now every read of the PR list is refused for the rate limit.
    const reset = new Date(2026, 11, 19, 4, 11).getTime();
    C.prsFor = async () => { throw Object.assign(new Error("GitHub's rate limit ran out (GitHub 403 for repos/x)"), { rate: true, resetAt: reset }); };
    const again = await R.read("#9");
    assert.deepStrictEqual(again.prs, first.prs);
    const e = again.readErrors.find(x => x.rate);
    assert.match(e.why, /^GitHub's rate limit ran out: showing what was read at \d{1,2}:\d\d [AP]M; it resets at 4:11 AM$/);
    // The page says it, and the first line keeps its count but says it is the last read's, never "Ready to merge".
    const links = L.build(again), ps = P.problemsOf(links);
    assert.ok(texts(links, ps).includes(`unmeasured: ${e.why}`), texts(links, ps).join("\n"));
    const v = P.verdictOf(ps, links);
    assert.deepStrictEqual([v.ready, v.text, v.note], [false, "Nothing to fix when last read", e.why]);
    // A change never read before has nothing to keep: the error stands.
    await assert.rejects(R.read("#10"), /rate limit/);
  } finally { restore(); }
});

test("loader.js: GitHub's refusal for a used-up rate limit says so, with when it resets", async () => {
  // loader.js is a page script of globals, so it runs here in a context of its own.
  const src = require("fs").readFileSync(require("path").join(__dirname, "../test-servers/loader.js"), "utf8");
  const Lo = { ghError: require("vm").runInNewContext(`${src}\n;ghError`, { window: {}, localStorage: { getItem: () => null }, sessionStorage: { getItem: () => null }, console }) };
  const headers = { get: n => ({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1800000000" })[n] || null };
  const e = await Lo.ghError({ status: 403, headers, text: async () => "rate limited" }, "repos/x");
  assert.deepStrictEqual([e.rate, e.resetAt, /rate limit ran out/.test(e.message)], [true, 1800000000000, true]);
  const other = await Lo.ghError({ status: 403, headers: { get: () => "5" }, text: async () => "forbidden" }, "repos/x");
  assert.deepStrictEqual([other.rate, other.message], [undefined, "GitHub 403 for repos/x: forbidden"]);
});

test("read.js: every read that fails is recorded: a test source, pr-findings, per-test coverage, fuzz, and a language PR's run", async () => {
  // commons#9 names rust#2, whose MPL code it edits; every read after the PR list fails.
  const line = "```\nTest-Server-Override: aws/aws-crypto-tools-rust#2\n```";
  const commons = { repo: COMMONS, n: 9, pr: ghPr(COMMONS, 9, line) }, two = { repo: RUST, n: 2, pr: ghPr(RUST, 2) };
  const restore = standIn({ [`repos/${COMMONS}/pulls/9`]: commons.pr, prsFor: { "#9": [commons, two] }, search: [],
    files: { [`${RUST}#2`]: [{ filename: "mpl/src/keyring/multi_keyring.rs", status: "modified", patch: "@@ -1,1 +1,1 @@\n-a\n+b" }] },
    [`repos/${COMMONS}/git/trees/s9`]: { tree: [{ path: "mpl/test-server/tests/src/test/java/a/MultiKeyringTest.java" }] },
    graphql: () => ({ data: { repository: { pullRequest: { reviewDecision: "", commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: [] } } } }] } } } } }) });
  const saved = { tests: C.summaries.tests, fuzz: C.summaries.fuzz };
  C.summaries.tests = { load: async () => ({ state: "done", run: { repo: COMMONS, headSha: "s9", url: "https://github.com/run/1" },
    results: { built: [], langs: ["rust"], cases: [{ c: "MultiKeyringTest" }] }, decl: { bugCatalog: {}, servers: [] } }) };
  C.summaries.fuzz = { load: async () => { throw new Error("GitHub 502 for fuzz"); } };
  C.artifactsOnCommit = async () => { throw new Error("GitHub 500 for artifacts"); };
  global.ghRaw = async () => { throw new Error("GitHub 500 for a file"); };
  global.perTestCoverage = async () => { throw new Error("GitHub 500 for coverage"); };
  global.resolveRun = async () => { throw new Error("GitHub 504 for runs"); };
  global.reportArtifacts = async () => { throw new Error("GitHub 500 for the reports"); };
  try {
    const inputs = await R.read("#9");
    const got = inputs.readErrors.map(e => [e.what, e.why, e.feeds]).sort();
    assert.deepStrictEqual(got, [
      ["MultiKeyringTest.java", "GitHub had an error (500); try again", "problems"],
      // The PR's file of code, which its node pages show, feeds no count.
      ["multi_keyring.rs", "GitHub had an error (500); try again", "none"],
      ["rust#2's pr-findings", "GitHub had an error (500); try again", "problems"],
      ["the MPL fuzz results", "GitHub had an error (502); try again", "problems"],
      ["the MPL run files", "GitHub had an error (500); try again", "views"],
      ["the MPL test server run of rust#2", "GitHub had an error (504); try again", "problems"],
      ["the commons test server run's per-test coverage", "GitHub had an error (500); try again", "views"]]);
    // rust#2 is named by commons#9's Override line; commons#9 itself isn't.
    assert.deepStrictEqual(inputs.prs.map(p => [p.n, p.named]), [[9, false], [2, true]]);
    // A language PR whose test server run wrote no reports is no failed read, and says how its run ended.
    global.resolveRun = async () => { throw Object.assign(new Error("x"), { none: true, ended: { words: "failed to start", url: "u" } }); };
    const again = (await R.read("#9")).readErrors.find(e => e.what === "rust#2's own test server run");
    assert.deepStrictEqual([again.why, again.none, again.feeds], ["failed to start, so its per-test coverage isn't read", true, "views"]);
  } finally { Object.assign(C.summaries, saved); restore(); delete global.reportArtifacts; }
});

test("read.js: partial gets the PRs at once and a library only once all its checks have ended, with how many are left", async () => {
  const line = "```\nTest-Server-Override: aws/aws-crypto-tools-rust#2\n```";
  const commons = { repo: COMMONS, n: 9, pr: ghPr(COMMONS, 9, line) }, two = { repo: RUST, n: 2, pr: ghPr(RUST, 2) };
  const restore = standIn({ [`repos/${COMMONS}/pulls/9`]: commons.pr, prsFor: { "#9": [commons, two] }, search: [],
    files: { [`${RUST}#2`]: [{ filename: "mpl/src/keyring/multi_keyring.rs", status: "modified", patch: "@@ -1,1 +1,1 @@\n-a\n+b" }] },
    graphql: () => ({ data: { repository: { pullRequest: { reviewDecision: "", commits: { nodes: [] } } } } }) });
  const saved = { tests: C.summaries.tests, fuzz: C.summaries.fuzz };
  let release;
  const held = new Promise(r => { release = r; });
  C.summaries.tests = { load: async () => { await held; return { state: "none", reason: "no run yet" }; } };
  C.summaries.fuzz = { load: async () => ({ phase: "none", reason: "no run" }) };
  const seen = [];
  try {
    const done = R.read("#9", () => {}, { partial: i => seen.push({ left: i.reading.left, prs: i.prs.length, mpl: "MPL" in i.runs || "MPL" in i.fuzz }) });
    await new Promise(r => setTimeout(r, 20));
    // MPL's duvet reports and fuzz run have ended; its test server run hasn't, so none of MPL is in yet.
    assert.deepStrictEqual(seen.at(-1), { left: 1, prs: 2, mpl: false });
    assert.ok(seen[0].left === 3, JSON.stringify(seen));
    release();
    const inputs = await done;
    assert.deepStrictEqual([inputs.reading, inputs.runs.MPL.state, inputs.fuzz.MPL.state], [undefined, "none", "none"]);
  } finally { Object.assign(C.summaries, saved); restore(); }
});

test("view.js: a group the first line doesn't count is grey, with no words on it, the PRs' state is left to the PR list, and a line's tooltip names its languages", () => {
  const i = inputs();
  i.prs[1].checked = { lines: ["mpl"] };
  i.prs[1].measured = { lines: 1, branches: 0, mutants: 0 };
  for (const p of i.prs) p.draft = true;
  const links = L.build(i), m = T.changeOf(links, P.problemsOf(links));
  const html = V.changeHtml(m, { source: "#101" });
  assert.match(html, /<div class="pgroup dim"><h3>Checked and fine <small>1<\/small><\/h3>/);
  assert.doesNotMatch(html, /not counted/);
  assert.ok(m.verdict.state && !html.includes(m.verdict.state), m.verdict.state);
  const bug = m.groups.flatMap(g => g.lines).find(l => l.kind === "bug");
  assert.ok(bug && bug.tip, JSON.stringify(m.groups));
  assert.ok(html.includes(` title="${bug.tip}">`), bug.tip);
});

// loader.js is a page script of globals; this runs it in a context of its own, with stand-ins for what it reads.
function loaderContext(more = {}) {
  const src = require("fs").readFileSync(require("path").join(__dirname, "../test-servers/loader.js"), "utf8");
  const ctx = require("vm").createContext({ window: {}, localStorage: { getItem: () => null }, sessionStorage: { getItem: () => null }, console, ...more });
  require("vm").runInContext(src, ctx);
  return ctx;
}

test("each language's run of a test has its own page: what it did, where it ran, and the report's entry", () => {
  const { links, ps } = all();
  const t = testNamed(links, "failsWhenGeneratorFails");
  const res = T.viewOf(links, ps, "test", t.id).sections.find(s => s.id === "results");
  const rows = [...res.shown, ...(res.more ? res.more.items : [])];
  const java = rows.find(r => /^java/.test(r.text));
  assert.deepStrictEqual(java.open, { kind: "run", id: `${t.id}|java` });
  const page = T.viewOf(links, ps, "run", `${t.id}|java`);
  assert.strictEqual(page.title, `${P.testName(t)} in java`);
  const result = page.sections.find(s => s.id === "result").shown;
  assert.deepStrictEqual([result[0].text, result[0].state], ["fails", "bad"]);
  assert.match(page.sections.find(s => s.id === "evidence").shown[0].code, /"fail": 1/);
  // A language it didn't run in says so.
  assert.strictEqual(T.viewOf(links, ps, "run", `${t.id}|python`).sections.find(s => s.id === "result").shown[0].text, "It didn't run in python");
});

test("each input of a test has its own page: each language's result, its pairs, and the report's entry", () => {
  const { links, ps } = all();
  const t = testNamed(links, "failsWhenGeneratorFails");
  t.inputs = [{ name: "[1] raw AES", results: { go: { pass: 1, runs: 1 }, rust: { fail: 1, message: "boom" } }, pairs: { "go>rust": [0, 1, 0, 0] } },
    { name: "[2] KMS", results: { go: { pass: 1 }, rust: { pass: 1 } } }];
  const grid = T.inputItems(t, links)[0].grid;
  assert.deepStrictEqual(grid.rows.map(r => r.open), [{ kind: "input", id: `${t.id}|0` }, { kind: "input", id: `${t.id}|1` }]);
  const page = T.viewOf(links, ps, "input", `${t.id}|0`);
  assert.deepStrictEqual(page.sections.find(s => s.id === "results").shown.map(i => [i.text, i.state]), [["rust: fails", "bad"], ["go: passes", "ok"]]);
  assert.deepStrictEqual(page.sections.find(s => s.id === "pairs").shown.map(i => i.text), ["go encrypts, rust decrypts: fails"]);
});

test("each mutation reason has its own page, from its component's: what it says, then each mutant with the lines around it", () => {
  const { links } = all();
  const mutant = (status, reason) => ({ status, reason, file: "mpl/src/a.rs", line: 1, description: "x" });
  links.mutation = [{ comp: { spec: SPEC, name: "Multi-Keyring", implementations: [{ lib: "MPL", lang: "rust" }] }, data: { mutation: { "MPL|rust": { status: "done",
    parts: [{ results: { reasons: { file: "/ci/commons/mpl/test-server/config/mutation-reasons/multi.json", list: [{ title: "Equivalent", why: "Both sides give the same bytes." }] }, mutants: [mutant("survived"), mutant("not_covered"), { ...mutant("survived", "Equivalent"), description: "y" }, mutant("killed")] } }] } } } }];
  const ps = P.problemsOf(links);
  links.sources = { ...links.sources, [`${RUST}|mpl/src/a.rs`]: ["fn a() {", "  if x {", "    y", "  }", "}"] };
  const reasons = T.viewOf(links, ps, "component", SPEC).sections.find(s => s.id === "reasons").shown;
  assert.deepStrictEqual(reasons.map(r => [r.text, r.sub, r.open]), [["No reason yet", "rust 2", { kind: "reason", id: `${SPEC}|No reason yet` }], ["Equivalent", "rust 1", { kind: "reason", id: `${SPEC}|Equivalent` }]]);
  const page = T.viewOf(links, ps, "reason", `${SPEC}|No reason yet`);
  assert.strictEqual(page.title, "No reason yet: 2 mutants no test catches");
  const ms = page.sections.find(s => s.id === "mutants");
  const rows = [...ms.shown, ...(ms.more ? ms.more.items : [])];
  assert.deepStrictEqual(rows.map(m => [m.text, m.sub]), [["rust: `x` at a.rs:1", "tests run this line, and none fails with the change"], ["rust: `x` at a.rs:1", "no test runs this line"]]);
  assert.strictEqual(rows[0].code, "   1 ▶ fn a() {\n   2     if x {\n   3       y\n   4     }");
  const eq = T.viewOf(links, ps, "reason", `${SPEC}|Equivalent`).sections.find(s => s.id === "why").shown;
  assert.deepStrictEqual(eq.map(i => i.text), ["Both sides give the same bytes.", "Multi-Keyring: its component page"]);
  // A mutant's page edits its reason's title in the reasons file, as the reason's page does; No reason yet isn't a text there.
  const reasonRow = state => { const all = T.viewOf(links, ps, "reason", `${SPEC}|${state}`).sections.find(s => s.id === "mutants");
    const id = [...all.shown, ...(all.more ? all.more.items : [])][0].open.id; return T.viewOf(links, ps, "mutant", id).sections.find(s => s.id === "result").shown.find(i => /^Reason/.test(i.text)); };
  assert.deepStrictEqual(reasonRow("Equivalent").edit, { value: "Equivalent", file: { repo: C.COMMONS_REPO, sha: "", path: "mpl/test-server/config/mutation-reasons/multi.json" }, how: "json", key: "title" });
  assert.strictEqual(reasonRow("No reason yet").edit, undefined);
  // Two mutants of the same change on one line say their columns, and each opens its own page.
  const parts = links.mutation[0].data.mutation["MPL|rust"].parts[0].results.mutants;
  parts[0].column = 5; parts[1].column = 9;
  const two = (m => [...m.shown, ...(m.more ? m.more.items : [])])(T.viewOf(links, ps, "reason", `${SPEC}|No reason yet`).sections.find(s => s.id === "mutants"));
  assert.deepStrictEqual(two.map(m => m.text), ["rust: `x` at a.rs:1:5", "rust: `x` at a.rs:1:9"]);
  assert.deepStrictEqual(two.map(m => T.viewOf(links, ps, "mutant", m.open.id).thing.column), [5, 9]);
});

test("loader.js: a PR whose test server run wrote no reports says so, and how the newest one ended", async () => {
  const runs = [{ id: 1, name: "CI", conclusion: "success" }, { id: 2, name: "MPL TestServer", conclusion: "startup_failure", html_url: "https://github.com/r/1" }];
  const answer = list => async url => ({ ok: true, status: 200, headers: { get: () => null },
    json: async () => url.includes("/pulls/") ? { head: { sha: "abc", ref: "b" } } : url.includes("/artifacts") ? { artifacts: [] } : { workflow_runs: url.includes("head_sha") ? list : [] } });
  const e = await loaderContext({ fetch: answer(runs) }).resolveRun("mpl", "aws/x#5").catch(e => e);
  assert.deepStrictEqual([e.none, e.ended && e.ended.words, e.ended && e.ended.url], [true, "failed to start", "https://github.com/r/1"], String(e && e.stack));
  const none = await loaderContext({ fetch: answer([]) }).resolveRun("mpl", "aws/x#5").catch(e => e);
  assert.deepStrictEqual([none.none, none.ended], [true, null]);
  // Another product's run, or the MPL's mutation run, says nothing of how the MPL's run ended.
  const others = [{ id: 3, name: "ESDK TestServer", path: ".github/workflows/esdk-test-server.yml", conclusion: "success" },
    { id: 4, name: "MPL test server mutation testing", path: ".github/workflows/mutation-mpl.yml", conclusion: "cancelled" }];
  const other = await loaderContext({ fetch: answer(others) }).resolveRun("mpl", "aws/x#5").catch(e => e);
  assert.deepStrictEqual([other.none, other.ended], [true, null]);
  // A language repository's own workflow that writes the test server reports, like rust's ci.yml, is the run.
  const Checks = { IMPLEMENTATIONS: [{ lib: "MPL", repo: "aws/x", testServerRun: "ci.yml" }], LIBRARY: { MPL: { product: "mpl" } } };
  const ci = [{ id: 5, name: "CI", path: ".github/workflows/ci.yml", conclusion: "cancelled", html_url: "https://github.com/r/5" }];
  const own = await loaderContext({ fetch: answer(ci), window: { Checks } }).resolveRun("mpl", "aws/x#5").catch(e => e);
  assert.deepStrictEqual([own.none, own.ended && own.ended.words], [true, "was cancelled"]);
  const elsewhere = await loaderContext({ fetch: answer(ci), window: { Checks } }).resolveRun("mpl", "aws/y#5").catch(e => e);
  assert.deepStrictEqual([elsewhere.none, elsewhere.ended], [true, null]);
});

test("loader.js: a contract exception keeps its whole reason, and a pair of one language is one run", () => {
  const ctx = loaderContext();
  const why = "CONTRACT EXCEPTION: multi-keyring.md#onencrypt: [rust-v1] keyrings already include a plaintext data key, so the contract's (go-v1) case doesn't apply here at all";
  assert.strictEqual(ctx.reasonOf(why), why.slice(0, 180));
  const cases = new Map();
  ctx.addTestcase(cases, ' classname="a.MultiKeyringTest" name="[multi] x rust-v1-&gt;rust-v1"', "");
  ctx.addTestcase(cases, ' classname="a.MultiKeyringTest" name="[multi] x rust-v1-&gt;go-v1"', "");
  const c = [...cases.values()][0];
  assert.deepStrictEqual(JSON.parse(JSON.stringify([c.langs.rust[0], c.langs.go[0]])), [2, 1]);
});

test("loader.js: per-test coverage keeps the newest report that reads for each language, and fails only when none reads", async () => {
  const arts = [{ id: 2, name: "mpl-test-server-reports", created_at: "2" }, { id: 1, name: "mpl-test-server-reports", created_at: "1" }];
  const rows = { 2: [{ language: "rust", test: "a" }], 1: [{ language: "rust", test: "old" }, { language: "go", test: "b" }] };
  const ctx = loaderContext();
  ctx.reportArtifacts = async () => arts;
  ctx.cachedArtifact = async (repo, art) => { if (ctx.broken.includes(art.id)) throw new Error(`GitHub 500 for ${art.id}`); return rows[art.id]; };
  ctx.broken = [1];
  let out = await ctx.perTestCoverage("mpl", { repo: "r", databaseId: 9 });
  const plain = x => JSON.parse(JSON.stringify(x));
  assert.deepStrictEqual(plain([out.map(r => r.test), out.unread.map(u => u.id)]), [["a"], [1]]);
  ctx.broken = [];
  out = await ctx.perTestCoverage("mpl", { repo: "r", databaseId: 9 });
  // The newer report's rust rows win; go comes from the older one.
  assert.deepStrictEqual(plain(out.map(r => r.test)), ["a", "b"]);
  ctx.broken = [1, 2];
  await assert.rejects(ctx.perTestCoverage("mpl", { repo: "r", databaseId: 9 }), /GitHub 500/);
});

test("a library view puts the change's components first, folds other components' bugs, and a file of unread coverage says so", () => {
  // A bug of a test that cites no rule of the change's components: another component's.
  const cases = CASES();
  cases[2].r[1] = [0, 0, 0, 0, 1];
  cases[2].why = { "KNOWN BUG other-bug": { go: 1 } };
  const i = inputs({ cases });
  i.runs.MPL.servers[0].bugs.push("other-bug");
  const links = L.build(i), ps = P.problemsOf(links);
  const v = T.viewOf(links, ps, "library", "MPL|go"), sec = id => v.sections.find(s => s.id === id);
  const bugs = [...sec("bugs").shown, ...(sec("bugs").more ? sec("bugs").more.items : [])];
  // go-bug skips the change's tests, so it is under Problems and not listed again.
  assert.ok(v.problems.some(p => p.kind === "bug" && /go-bug|Go bug/i.test(`${p.text} ${p.ask}`)), JSON.stringify(v.problems.map(p => [p.kind, p.text])));
  assert.deepStrictEqual(bugs.map(b => [b.text, (b.children || []).map(c => c.text)]), [["1 known bug of components outside the change", ["other-bug"]]]);
  assert.strictEqual(sec("components").shown[0].text, "Multi-Keyring");
  // rust's coverage couldn't be read: the file's changed lines are not measured, not "comments".
  const j = inputs({ coverage: { MPL: { rows: [], unread: ["rust"] } } });
  const l2 = L.build(j);
  const lines = T.viewOf(l2, P.problemsOf(l2), "code", `${RUST}|mpl/src/keyring/multi_keyring.rs`).sections.find(s => s.id === "lines").shown;
  assert.deepStrictEqual(lines.map(x => [x.text, x.sub]), [["1 changed line: not measured", "rust: couldn't read which lines it runs"]]);
});

test("a test's sides are its own comments, and the sides with none are counted once", () => {
  const body = ["  @KeyringTest", "  void t(Mpl mpl) {", "    //= spec/x.md#a", "    //# A MUST b.", "", "    // generator fails: fails", "    mpl.a();", "", "    mpl.b();", "  }"].join("\n");
  const items = T.scenarioItems({ body, bodyLine: 10, repo: "r", sha: "s", path: "T.java" });
  assert.deepStrictEqual(items.map(i => [i.text, i.sub || "", i.open.code.line]), [["generator fails: fails", "", 15], ['1 side has no "scenario: outcome" comment', "mpl.b();", 18]]);
  // A test that only calls its contract's method shows the contract's sides.
  const contract = ["  default void t(Mpl mpl) {", "    // no keys: fails", "    mpl.c();", "  }"].join("\n");
  const over = T.scenarioItems({ body: "  @KeyringTest\n  public void t(Mpl mpl) {\n    KeyringContract.super.t(mpl);\n  }", contract: "KeyringContract", method: "t",
    contractBody: contract, contractAt: { repo: "r", sha: "s", path: "K.java", line: 40 }, repo: "r", sha: "s", path: "T.java", bodyLine: 1 });
  assert.deepStrictEqual(over.map(i => i.text), ["From KeyringContract's t", "no keys: fails"]);
  // A contract method with no comment is one row, not its code as sides.
  const bare = T.scenarioItems({ body: "  @KeyringTest\n  public void t(Mpl mpl) {\n    KeyringContract.super.t(mpl);\n  }", contract: "KeyringContract", method: "t",
    contractBody: "  default void t(Mpl mpl) {\n    Keyring k = workingKeyring(mpl);\n\n    k.assertEncryptsAndDecrypts();\n  }", contractAt: { repo: "r", sha: "s", path: "K.java", line: 40 }, repo: "r", sha: "s", path: "T.java", bodyLine: 1 });
  assert.deepStrictEqual(bare.map(i => [i.text, i.state]), [["From KeyringContract's t", "info"], ['KeyringContract\'s t has no "scenario: outcome" comment', "warn"]]);
  // When the change doesn't edit the contract's file, that isn't the change's to fix.
  const t = { body: "  @KeyringTest\n  public void t(Mpl mpl) {\n    KeyringContract.super.t(mpl);\n  }", contract: "KeyringContract", method: "t",
    contractBody: "  default void t(Mpl mpl) {\n    Keyring k = workingKeyring(mpl);\n\n    k.assertEncryptsAndDecrypts();\n  }", contractAt: { repo: "r", sha: "s", path: "K.java", line: 40 }, repo: "r", sha: "s", path: "T.java", bodyLine: 1 };
  // It names the shared test, in words, so the row says which one runs.
  assert.deepStrictEqual(T.scenarioItems({ ...t, method: "encryptsAndDecrypts" }, { files: [{ repo: "r", path: "T.java" }] }).map(i => [i.text, i.state]),
    [["Runs the shared test “encrypts and decrypts”", "info"]]);
  assert.strictEqual(T.scenarioItems(t, { files: [{ repo: "r", path: "K.java" }] }).at(-1).state, "warn");
  // A comment after a whole "scenario: outcome" is a row of its own, not run on to it.
  const note = ["  void t(Mpl mpl) {", "    // keyring provided: succeeds", "    // The materials are a default CMM's.", "    mpl.d();", "  }"].join("\n");
  assert.deepStrictEqual(T.scenarioItems({ body: note, bodyLine: 1, repo: "r", sha: "s", path: "T.java" }).map(i => i.text), ["keyring provided: succeeds", "The materials are a default CMM's."]);
  // A test that overrides the contract's method with its own code lists only its comments, not the lines that build things.
  const own = ["  @KeyringTest", "  public void t(Mpl mpl) {", "    Keyring keyring = workingKeyring(mpl);", "", "    // data key already there: succeeds", "    keyring.a();", "", "    keyring.b();", "  }"].join("\n");
  const mine = { contract: "KeyringContract", method: "t", contractBody: contract, contractAt: { repo: "r", sha: "s", path: "K.java", line: 40 }, repo: "r", sha: "s", path: "T.java", bodyLine: 1 };
  assert.deepStrictEqual(T.scenarioItems({ ...mine, body: own }).map(i => [i.text, i.state]), [["data key already there: succeeds", "info"]]);
  assert.deepStrictEqual(T.scenarioItems({ ...mine, body: own.replace("    // data key already there: succeeds\n", "") }).map(i => i.state), ["warn"]);
  // Two "<scenario>: <outcome>" comments over one block are two rows; a line with no colon goes on the one above.
  const two = ["  void t(Mpl mpl) {", "    // generator keyring is unable to decrypt, first child keyring", "    // succeeds: succeeds",
    "    // generator and first child keyring are unable to decrypt: fails", "    mpl.d();", "  }"].join("\n");
  assert.deepStrictEqual(T.scenarioItems({ body: two, bodyLine: 1, repo: "r", sha: "s", path: "T.java" }).map(i => [i.text, i.open.code.line]), [
    ["generator keyring is unable to decrypt, first child keyring succeeds: succeeds", 2], ["generator and first child keyring are unable to decrypt: fails", 4]]);
});

test("a test's inputs are one grid by language, each input named past the words every input's name starts with", () => {
  const ok = { pass: 1 }, bug = { bug: 1, bugs: { "b-1": 1 } };
  const t = { inputs: [{ name: "[x] a", results: { go: ok, rust: ok } }, { name: "[x] b", results: { go: ok, rust: ok } }, { name: "[x] c", results: { go: bug, rust: { fail: 1, message: "boom" } } }] };
  const [all, more] = T.inputItems(t, {});
  assert.strictEqual(more, undefined);
  assert.deepStrictEqual([all.text, all.state], ["3 inputs", "bad"]);
  // A known bug is said in its cell, which opens it, and not again in the input's name.
  assert.deepStrictEqual(all.grid.rows.map(r => [r.name, r.cells.map(c => c.text)]), [["a", ["passes", "passes"]], ["b", ["passes", "passes"]], ["c", ["known bug", "fails"]]]);
  assert.deepStrictEqual([all.grid.rows[2].cells[0].open, all.grid.rows[2].cells[0].state], [{ kind: "bug", id: "b-1" }, "warn"]);
  // The words every input's name starts with are the test's, so they are cut.
  const named = { inputs: ["GenerateDataKey request with 1 key", "GenerateDataKey request with 2 keys"].map(n => ({ name: `[x] ${n}`, results: { go: ok } })) };
  assert.deepStrictEqual(T.inputItems(named, {})[0].grid.rows.map(r => r.name), ["1 key", "2 keys"]);
});

test("a test's tab counts the mutants the mutation results say it caught, and none it didn't", () => {
  const links = build({ coverage: {} });
  const t = testNamed(links, "failsWhenGeneratorFails");
  const killed = (by, line) => ({ status: "killed", file: "mpl/src/keyring/multi_keyring.rs", line, description: `swap ${line}`, killed_by: by });
  links.mutation = [{ comp: { spec: SPEC, implementations: [{ lib: "MPL", lang: "rust" }] }, data: { mutation: { "MPL|rust": { status: "done", parts: [{ results: { summary: { commit: "c1" },
    mutants: [killed(`[engine:junit-jupiter]/[class:a.b.${t.cls}]/[test-template:${t.method}(Mpl)]`, 12), killed(`[class:a.b.${t.cls}]/[test-template:${t.method}(Mpl)]`, 12),
      killed("[class:a.b.OtherTest]/[method:x()]", 13), { status: "survived", line: 14, file: "x.rs" }] } }] } } } }];
  const kills = T.viewOf(links, P.problemsOf(links), "test", t.id).sections.find(s => s.id === "kills");
  // One row per language with its count, each mutant counted once; under it each mutant, which opens its page.
  assert.deepStrictEqual(kills.shown.map(i => [i.text, i.children.map(c => [c.text, c.open.kind])]), [["rust: 1 mutant caught", [["`swap 12` at multi_keyring.rs:12", "mutant"]]]]);
  const page = T.viewOf(links, P.problemsOf(links), "mutant", kills.shown[0].children[0].open.id);
  const result = page.sections.find(x => x.id === "result").shown, evidence = page.sections.find(x => x.id === "evidence").shown;
  assert.deepStrictEqual(result.map(i => [i.text, i.open]), [[`${P.testName(t)} catches it`, { kind: "test", id: t.id }]]);
  assert.match(evidence[0].code, /"description": "swap 12"/);
  assert.deepStrictEqual(evidence[1].text, "No CI run was read for it");
  // Languages with the same count share a row; another count is its own.
  const results = links.mutation[0].data.mutation["MPL|rust"];
  links.mutation[0].comp.implementations.push({ lib: "MPL", lang: "go" }, { lib: "MPL", lang: "java" });
  const two = { ...results, parts: [{ results: { ...results.parts[0].results, mutants: [...results.parts[0].results.mutants, killed(`[class:a.b.${t.cls}]/[test-template:${t.method}(Mpl)]`, 20)] } }] };
  Object.assign(links.mutation[0].data.mutation, { "MPL|go": results, "MPL|java": two });
  const rows = T.viewOf(links, P.problemsOf(links), "test", t.id).sections.find(s => s.id === "kills").shown.map(i => i.text);
  assert.deepStrictEqual(rows, ["go and rust: 1 mutant caught each", "java: 2 mutants caught"]);
  links.mutation = [];
  assert.ok(!T.viewOf(links, P.problemsOf(links), "test", t.id).sections.some(s => s.id === "kills"));
});

test("a side's comment with a blank line under it still names that side; an empty body says its contract exception", () => {
  const body = ["  @KeyringTest", "  void t(Mpl mpl) {", "    // materials have a data key: succeeds", "", "    mpl.a();", "  }"].join("\n");
  assert.deepStrictEqual(T.scenarioItems({ body, bodyLine: 1, repo: "r", sha: "s", path: "T.java" }).map(i => i.text), ["materials have a data key: succeeds"]);
  const empty = ["  @KeyringTest", '  @ContractException(reason = "x.md#a: with a generator, "', '      + "it MUST fail")', "  public void t(Mpl mpl) {", "  }"].join("\n");
  assert.deepStrictEqual(T.scenarioItems({ body: empty, bodyLine: 1, repo: "r", sha: "s", path: "T.java" }).map(i => [i.text, i.state]),
    [["It doesn't apply here: with a generator, it MUST fail", "info"]]);
});

test("statements before a test's first commented side set it up, and aren't shown or counted", () => {
  const body = ["  @KeyringTest", "  void t(Mpl mpl) {", "    Keyring k = mpl.k();", "", "    // k encrypts: succeeds", "    k.a();", "", "    k.b();", "  }"].join("\n");
  assert.deepStrictEqual(T.scenarioItems({ body, bodyLine: 1, repo: "r", sha: "s", path: "T.java" }).map(i => [i.text, i.state]),
    [["k encrypts: succeeds", "info"], ['1 side has no "scenario: outcome" comment', "warn"]]);
});

test("a block that starts with an assertion checks the side above it, and the sides keep the code's order", () => {
  const body = ["  @KeyringTest", "  void t(Mpl mpl) {", "    // no data key: succeeds", "    k.a();", "", "    assertThat(x).noCalls();", "", "    k.b();", "  }"].join("\n");
  const items = T.scenarioItems({ body, bodyLine: 1, repo: "r", sha: "s", path: "T.java" });
  assert.deepStrictEqual(items.map(i => i.text), ["no data key: succeeds", '1 side has no "scenario: outcome" comment']);
  assert.deepStrictEqual(T.foldOf(items, "ordered").shown.map(i => i.text), ["no data key: succeeds", '1 side has no "scenario: outcome" comment']);
});

test("the change links its tests and spec requirements at the top, and a page's side pane list opens as a tab: a feature's tests, a spec's spec requirements", () => {
  const links = build({}), ps = P.problemsOf(links), m = T.changeOf(links, ps);
  const added = links.tests.filter(t => t.added), cited = links.rules.filter(r => r.touched);
  assert.deepStrictEqual(m.top.map(i => [i.text, i.open]), [[`${added.length} new test${added.length === 1 ? "" : "s"}`, { kind: "tests", id: "change" }],
    [`${cited.length} spec requirement${cited.length === 1 ? "" : "s"}`, { kind: "rules", id: "change" }]]);
  // Each row of the tests tab is one test, which opens its own tab, the ones that need a look first.
  const v = T.viewOf(links, ps, "tests", "change"), rows = [...v.sections[0].shown, ...(v.sections[0].more ? v.sections[0].more.items : [])];
  assert.deepStrictEqual(rows.map(r => r.open.id).sort(), added.map(t => t.id).sort());
  // Its title is short, as it is a tab's name.
  assert.strictEqual(v.title, `The change's tests: ${added.length}`);
  const rank = { bad: 0, warn: 1, ci: 2, info: 3, ok: 4, none: 5, old: 6 };
  assert.ok(rows.every((r, i) => !i || rank[rows[i - 1].state] <= rank[r.state]), JSON.stringify(rows.map(r => r.state)));
  const f = added[0].features[0], ft = T.viewOf(links, ps, "tests", `feature|MPL|${f}`);
  assert.strictEqual(ft.title, `MPL tests of the ${f} feature: ${links.tests.filter(t => t.lib === "MPL" && t.features.includes(f)).length}`);
  // A spec's rules, from the Duvet page's spec name, every rule of it, each opening its tab.
  const r = T.viewOf(links, ps, "rules", `component|spec/${SPEC}`);
  const all = [].concat(...r.sections.find(s => s.id === "rules").shown.map(i => i.children || [i]));
  assert.strictEqual(all.length, L.get(links, "component", SPEC).rules.length);
  assert.ok(all.every(i => i.open.kind === "rule"));
  assert.strictEqual(T.viewOf(links, ps, "tests", "nothing"), null);
});

test("the change's spec requirements are by section of each spec: two specs' OnDecrypt are two sections, each named with its spec", () => {
  const links = build({}), ps = P.problemsOf(links);
  const r = links.rules.find(x => x.touched);
  links.rules.push({ ...r, id: `other.md#${r.section}|x`, spec: "spec/framework/other.md", component: "framework/other.md" });
  const v = T.viewOf(links, ps, "rules", "change"), rs = v.sections.find(s => s.id === "rules"), names = [...rs.shown, ...(rs.more ? rs.more.items : [])].map(i => i.text);
  const title = L.get(links, "component", r.component).title;
  const sec = names.filter(n => n.toLowerCase().endsWith(`: ${r.section}`));
  assert.deepStrictEqual(sec.map(n => n.split(":")[0]).sort(), [title, "other.md"].sort(), names.join("\n"));
});

test("a pair's skips because the other language doesn't support the test aren't said again on this language's row", () => {
  // rust to rust passes; rust with go is skipped, since go doesn't support the multi feature.
  const t = { features: ["multi"], inputs: [{ pairs: { "rust>rust": [1, 0, 0, 0], "rust>go": [0, 0, 1, 0] } }], results: { go: { unsupported: 1, runs: 1 } } };
  const links = { declared: [{ lang: "go", feature: "multi", pr: "aws/mpl#1978" }] };
  assert.strictEqual(T.pairWords(t, "rust", links), "rust encrypts, rust decrypts: passes");
  // A list's short words leave it out too: go's own words say it is unsupported.
  assert.strictEqual(T.pairWords(t, "rust", links, true), "rust encrypts, rust decrypts: passes");
  // A skip for any other reason is said.
  t.results.go = { runs: 1, skip: 1 };
  assert.strictEqual(T.pairWords(t, "rust", links), "rust encrypts, rust decrypts: passes. rust with go: skipped, because the other side skipped");
  assert.strictEqual(T.pairWords(t, "rust", links, true), "rust encrypts, rust decrypts: passes; skipped with go");
  // A list's row leads with the pair's words, which name the language, so the language isn't said again before them.
  t.results.rust = { runs: 2, pass: 1, partner: 1, ran: true, bugs: [] };
  assert.strictEqual(T.summaryOf(t, links, new Set(["go"])), "rust encrypts, rust decrypts: passes; skipped with go");
  // Every run it could run passed, so it passes here, as a line's panel counts it.
  const rust = () => T.resultItems({ ...t, results: { rust: t.results.rust } }, { ...links, runs: {} })[0].state;
  assert.strictEqual(rust(), "ok");
  t.results.rust = { runs: 2, pass: 1, partner: 0, skip: 1, ran: true, bugs: [] };
  assert.notStrictEqual(rust(), "ok");
});

test("a PR's reach run that skips test annotations without naming them adds no line to view 1: a skip has no code to check", () => {
  const x = { state: "ok", test_annotation: { repository: COMMONS, commit: "s101", path: TEST_FILE, line: 8 }, requirement: { target: `spec/${SPEC}#inputs`, quote: Q1 } };
  const links = build({ reach: { state: "done", mode: "changed", skipped: { "no implementation annotation": 2 }, skippedNamed: false, findings: [x] } });
  assert.deepStrictEqual(texts(links, P.problemsOf(links)).filter(l => /skipped|reach/.test(l)), []);
});

test("a test's reach rows: one per cited spec requirement, the ones reach didn't check say so, and spec requirements that read the same start with their sections", () => {
  const x = (state, quote, section) => ({ state, test_annotation: { repository: COMMONS, commit: "s101", path: TEST_FILE, line: 8 }, requirement: { target: `spec/${SPEC}#${section}`, quote } });
  const links = build({ reach: { state: "done", mode: "changed", findings: [x("ok", Q1, "inputs")] } });
  const t = links.tests.find(t => t.path === TEST_FILE && t.line <= 8 && 8 <= (t.end || t.line));
  t.rules = [...new Set([...t.rules, ...links.rules.filter(r => r.component === SPEC).map(r => r.id)])].slice(0, 3);
  const rows = T.reachItems(t, links).map(i => [i.state, i.text]);
  assert.ok(rows.some(([s, w]) => s === "ok" && /^rust: reaches its code for /.test(w)), JSON.stringify(rows));
  assert.ok(rows.some(([s, w]) => s === "none" && /^rust: can't check its code for /.test(w)), JSON.stringify(rows));
  assert.strictEqual(rows.length, t.rules.length, JSON.stringify(rows));
  // With the test's own lines in rust, a rule that no rust annotation cites still has its row.
  const bare = links.rules.find(r => r.component === SPEC && !Object.values(r.code).flat().length);
  const t2 = { ...t, rules: [bare.id], lines: { rust: { repo: RUST, sha: "s211", files: {} } } };
  assert.deepStrictEqual(T.reachItems(t2, { ...links, reach: [] }).map(i => [i.state, /^rust: can't check its code for /.test(i.text)]), [["none", true]]);
  // Two rules reached in one language are one row, with each rule and where it was reached under it.
  const at = (f, line) => ({ ...f, hit: { path: RS, line } });
  const two = build({ reach: { state: "done", mode: "changed", findings: [at(x("ok", Q1, "inputs"), 30), at(x("ok", Q2, "onencrypt"), 21)] } });
  const t3 = { ...t, rules: [ruleOf(two, Q1).id, ruleOf(two, Q2).id] };
  const one = T.reachItems(t3, two);
  assert.deepStrictEqual([one.length, one[0].state, one[0].text, one[0].children.length], [1, "ok", "rust: reaches the code of both spec requirements it cites", 2]);
  // The rows under it say where, and the rule reached there.
  assert.deepStrictEqual(one[0].children.map(c => [c.text, c.open.code.line, /^“/.test(c.sub)]), [["multi_keyring.rs line 21", 21, true], ["multi_keyring.rs line 30", 30, true]]);
  // Two rules reached at one line are one row that says so.
  const same = build({ reach: { state: "done", mode: "changed", findings: [at(x("ok", Q1, "inputs"), 30), at(x("ok", Q2, "onencrypt"), 30)] } });
  const stacked = T.reachItems({ ...t, rules: [ruleOf(same, Q1).id, ruleOf(same, Q2).id] }, same);
  assert.deepStrictEqual(stacked[0].children.map(c => [c.text, c.sub]), [["multi_keyring.rs line 30", "both spec requirements"]]);
  // Reach names an annotation's line. With the file's text known, a row names and opens the code under it.
  const text = Array.from({ length: 60 }, () => "    let x = 1;");
  text[20] = "    //= spec/x.md#a"; text[21] = "    //# a spec requirement"; text[29] = "    //= spec/x.md#b"; text[30] = "    //# b spec requirement"; text[31] = "    // why";
  const known = T.reachItems(t3, { ...two, files: [], sources: { [`${RUST}|${RS}`]: text } });
  assert.deepStrictEqual(known[0].children.map(c => [c.text, c.open.code.line]), [["multi_keyring.rs line 23", 23], ["multi_keyring.rs line 33", 33]]);
  // The rows carry no bookkeeping of how they were grouped.
  assert.ok([...one, ...T.reachItems(t, links)].every(i => !("reached" in i)));
});

test("a spec requirement's item is a tick only when every language's row of its tab is", () => {
  const { links, ps } = all();
  const comp = T.viewOf(links, ps, "component", SPEC).sections.find(s => s.id === "rules");
  // Each rule's own tab has a row that isn't a tick, so neither item is.
  assert.deepStrictEqual([...comp.shown, ...(comp.more ? comp.more.items : [])].map(i => i.state), ["warn", "warn"]);
  // A rule whose languages aren't measured is no tick either: it is grey, with the reason beside it.
  const q1 = ruleOf(links, Q1), cbs = links.codebases.filter(cb => T.viewOf(links, ps, "rule", q1.id) && cb.state === "done");
  for (const cb of cbs) cb.state = "missing";
  assert.strictEqual(T.viewOf(links, ps, "component", SPEC).sections.find(s => s.id === "rules").shown.find(i => i.open.id === q1.id).state, "none");
  for (const cb of cbs) cb.state = "done";
  // A component's row says nothing of the rules reach didn't check.
  const cb = links.codebases.find(c => c.langs.includes("rust"));
  links.reach = [{ codebase: cb.key, rule: "another spec requirement", verdict: "reached", langs: ["rust"], lib: "MPL", path: "x", line: 1 }];
  const rows = T.viewOf(links, ps, "component", SPEC).sections.find(s => s.id === "langs");
  assert.match([...rows.shown, ...(rows.more ? rows.more.items : [])].find(i => /^rust/.test(i.text)).tip, /· tests that run cite \d+$/);
  // A library lists the change's components, not every component its report holds.
  links.components.push({ id: "framework/other.md", title: "Other", mine: false, codebases: [cb.key], readers: [cb.key], rules: [] });
  const lib = T.viewOf(links, ps, "library", "MPL|rust").sections.find(s => s.id === "components");
  assert.deepStrictEqual(lib.shown.map(i => i.text), ["Multi-Keyring"]);
});

test("a line's tests name the tests that cite its spec requirement but whose lines the run didn't record", () => {
  // mustBeDefined runs line 31, under Q2's annotation. failsWhenGeneratorFails cites Q2 and passes in rust, with no lines recorded.
  const links = build({ coverage: { MPL: { rows: [covRow("[multi] a keyring must be defined", [31])] } } });
  const shown = T.viewOf(links, P.problemsOf(links), "code", L.lineId(RUST, RS, 31)).sections.find(s => s.id === "tests").shown;
  const more = shown.find(i => /more test/.test(i.text));
  assert.deepStrictEqual([more.text, more.sub, more.children.map(c => c.open.id)], ["1 more test cites this line's spec requirement", "this rust run didn't record its lines", [testNamed(links, "failsWhenGeneratorFails").id]]);
  // A test whose lines the run did record, just not this one, isn't said to have none recorded.
  const recorded = build({ coverage: { MPL: { rows: [covRow("[multi] a keyring must be defined", [31]), covRow("[multi, raw-aes] failsWhenGeneratorFails", [90])] } } });
  assert.ok(!T.viewOf(recorded, P.problemsOf(recorded), "code", L.lineId(RUST, RS, 31)).sections.find(s => s.id === "tests").shown.some(i => /more test/.test(i.text)));
  // A file's lines don't count it as a test that runs the line.
  const lines = T.viewOf(links, P.problemsOf(links), "code", `${RUST}|${RS}`).sections.find(s => s.id === "lines").shown;
  assert.ok(!JSON.stringify(lines).includes("2 tests run"), JSON.stringify(lines));
});

test("a line's tests are each marked by their result in that language, and the count says only what the rows show", () => {
  const links = build({ coverage: { MPL: { rows: ["[multi] a keyring must be defined", "[multi, raw-aes] failsWhenGeneratorFails", "[multi, raw-aes] encryptsAndDecrypts"].map(n => covRow(n, [11])) } } });
  const row = T.viewOf(links, P.problemsOf(links), "code", L.lineId(RUST, RS, 11)).sections.find(s => s.id === "tests").shown[0];
  // mustBeDefined needs a look elsewhere, but passes in rust: its row here is a tick.
  assert.deepStrictEqual([row.sub, row.children.map(c => c.state)], ["2 pass, 1 need a look", ["ok", "bad", "ok"]]);
  // The head says "in rust", so its rows don't.
  assert.ok(row.children.every(c => !/runs it in/.test(c.sub)), JSON.stringify(row.children.map(c => c.sub)));
  // A pair test's words already name the language, so its row doesn't say "runs it in rust" before them.
  const t = testNamed(links, "encryptsAndDecrypts");
  Object.assign(t, { inputs: [{ name: "x", results: {}, pairs: { "rust>rust": [1, 0, 0, 0] } }] });
  t.results.rust = { ...t.results.rust, partner: 1, runs: 2, pass: 1, fail: 0, bug: 0 };
  const pair = T.viewOf(links, P.problemsOf(links), "code", L.lineId(RUST, RS, 11)).sections.find(s => s.id === "tests").shown[0].children.find(c => c.open.id === t.id);
  assert.strictEqual(pair.sub.split(" · ")[0], "rust encrypts, rust decrypts: passes");
  // With rust's coverage from reach in its "changed" mode, the file's lines say that other tests may run them.
  links.codebases.find(c => c.langs.includes("rust")).reach = { state: "done", mode: "changed", findings: [] };
  const lines = T.viewOf(links, P.problemsOf(links), "code", `${RUST}|${RS}`).sections.find(s => s.id === "lines").shown;
  assert.ok(lines.some(i => i.text === "rust: the lines a test runs are recorded only for the tests that cite a spec requirement whose annotation this change edits"), JSON.stringify(lines));
});

test("a new test whose annotations quote no spec requirement cites no spec requirement, in every list", () => {
  const i = inputs();
  i.sources[0].text = SOURCE.replace(`//# ${Q2}`, "//# Some words that no spec has ever said about any keyring.");
  const links = L.build(i), t = testNamed(links, "failsWhenGeneratorFails");
  assert.deepStrictEqual([t.rules.length, t.unknownRules.length], [0, 1]);
  assert.match(T.testItem(t, links).sub, /^quotes no spec requirement.s text/);
  // Its tab says what its annotations quote once, under Problems, as for a test that cites nothing at all.
  const v = T.viewOf(links, P.problemsOf(links), "test", t.id);
  assert.deepStrictEqual([v.sections.some(s => s.id === "rules"), v.problems.filter(l => /quotes/.test(l.text)).map(l => l.text)],
    [false, ["it quotes “Some words that no spec has ever said about any keyring.”, which is no spec requirement"]]);
  const none = { ...t, unknownRules: [], isNew: true };
  assert.ok(P.citesNoRule(none));
  assert.ok(!T.KIND.test.relations.find(r => r.id === "rules").when(none));
});

test("a fold whose items skip for a known bug says so, and not that they are fine", () => {
  const bad = { state: "bad", text: "d" }, bug = { state: "info", text: "b", bug: true }, info = { state: "info", text: "c" };
  assert.strictEqual(T.foldOf([bad, bug, info]).more.label, "2 more, nothing new to fix (1 skip for a known bug)");
});

test("a test's words name its languages when a first line already said some skip, never \"every language\"", () => {
  const ok = { runs: 1, pass: 1, ran: true, bugs: [], bugRuns: {} }, no = { runs: 1, unsupported: 1, bugs: [], bugRuns: {} };
  const t = { results: { go: no, java: no, net: ok, python: ok, rust: ok }, rules: [], features: [] };
  assert.strictEqual(T.summaryOf(t, { runs: {}, declared: [] }, new Set(["go", "java"])), "net, python and rust: passes");
  assert.strictEqual(T.summaryOf({ ...t, results: { net: ok, python: ok, rust: ok } }, { runs: {}, declared: [] }), "passes in every language");
  // One result in every language that isn't a pass says it once too.
  const half = { runs: 2, pass: 1, ran: true, bug: 1, bugs: ["b"], bugRuns: { b: 1 } };
  assert.strictEqual(T.summaryOf({ ...t, results: { go: half, java: half, net: half } }, { runs: {}, declared: [], bugs: [] }), "1 of 2 runs pass, 1 skip for a known bug in every language");
});

test("items that all say the same words say them once, first, and names drop a class every test shares", () => {
  const i = (text, sub) => ({ text, sub, state: "warn", open: { kind: "test", id: text } });
  const out = T.hoisted([i("KTest: a", "cites no spec requirement · passes"), i("KTest: b", "cites no spec requirement · passes · 1 bug")], [{ cls: "KTest" }, { cls: "KTest" }]);
  assert.deepStrictEqual(out.map(x => [x.text, x.sub || ""]), [["Same for every test below: cites no spec requirement · passes", ""], ["a", ""], ["b", "1 bug"]]);
  // Nothing shared: no first line, and two classes keep their names.
  assert.deepStrictEqual(T.hoisted([i("A: a", "x"), i("B: b", "y")], [{ cls: "A" }, { cls: "B" }]).map(x => x.text), ["A: a", "B: b"]);
  // Words that most, but not all, say are said once, and the item that differs keeps its own.
  const most = T.hoisted([i("a", "passes in every language"), i("b", "passes in every language"), i("c", "passes in every language"), i("d", "fails in go")],
    [{ cls: "A" }, { cls: "B" }, { cls: "A" }, { cls: "B" }]);
  assert.deepStrictEqual(most.map(x => [x.text, x.sub || ""]), [["passes in every language, unless a row says otherwise", ""], ["a", ""], ["b", ""], ["c", ""], ["d", "fails in go"]]);
  // An item's own parts are used as they are, so a part that holds " · ", like a quote, stays whole.
  const q = { ...i("q"), parts: ["“a · b”"], sub: "“a · b”", state: "ok" }, r = { ...i("r"), parts: ["“a · c”"], sub: "“a · c”", state: "ok" };
  assert.deepStrictEqual(T.hoisted([q, r], [{}, {}]).map(x => x.text), ["q", "r"]);
  // Only a result is said once that way: 5 of 7 tests cite no rule, but the 2 that cite one say no other words.
  const seven = T.hoisted([..."abcde"].map(x => i(x, "cites no spec requirement · passes in rust")).concat([i("f", "passes in rust"), i("g", "passes in rust")]), [..."abcdefg"].map(() => ({})));
  assert.deepStrictEqual(seven.map(x => [x.text, x.sub || ""]), [["Same for every test below: passes in rust", ""], ...[..."abcde"].map(x => [x, "cites no spec requirement"]), ["f", ""], ["g", ""]]);
  // Rows that aren't tests, like code findings that all say "rust", keep their own words and get no first line.
  const code = [{ text: "x", sub: "rust", state: "bad", open: { kind: "line", id: "1" } }, { text: "y", sub: "rust", state: "bad", open: { kind: "line", id: "2" } }];
  assert.deepStrictEqual(T.hoisted(code, []).map(x => [x.text, x.sub]), [["x", "rust"], ["y", "rust"]]);
  // Parts whose keys the tab's title says aren't said again, on any row; a part with the same words but another key stays.
  const k = (text, parts, keys) => ({ ...i(text), parts, keys, sub: parts.join(" · ") });
  const titled = T.hoisted([k("a", ["cites no spec requirement", "passes"], ["noRule", "result"]), k("b", ["quotes no spec requirement's text", "fails"], ["quotesOnly", "result"])], [{}, {}], ["noRule"]);
  assert.deepStrictEqual(titled.map(x => [x.text, x.sub || ""]), [["a", "passes"], ["b", "quotes no spec requirement's text · fails"]]);
  // A title's words decide nothing: two tests that fail in rust keep saying so.
  const rust = T.hoisted([k("a", ["fails in rust"], ["result"]), k("b", ["fails in rust"], ["result"])], [{}, {}], []);
  assert.deepStrictEqual(rust.map(x => x.text), ["Same for every test below: fails in rust", "a", "b"]);
  // A result every row says is said once, as shared words, not again as the usual result.
  assert.deepStrictEqual(T.hoisted([i("a", "passes"), i("b", "passes"), i("c", "passes")], [{}, {}, {}]).filter(x => x.head).map(x => x.text), ["Same for every test below: passes"]);
  // Two of four is no majority.
  assert.strictEqual(T.hoisted([i("a", "x"), i("b", "x"), i("c", "y"), i("d", "z")], [{}, {}, {}, {}]).length, 4);
});

test("a PR's line about its coverage gives its own cause in its tab, and view 1 says a cause once", () => {
  const x = { state: "no-region", test_annotation: { repository: COMMONS, commit: "s101", path: TEST_FILE, line: 8 }, requirement: { target: `spec/${SPEC}#inputs`, quote: Q1 },
    implementations: [{ path: RS, line: 20, region: [21, 30], lines: [] }] };
  const i = inputs({ reach: { state: "done", mode: "changed", blind: C.blindWhy("MPL", "rust"), findings: [x] } });
  i.prs[1].checked = { lines: ["mpl"] };
  i.prs[1].measured = { lines: 0, branches: 0, mutants: 0 };
  const links = L.build(i), ps = P.problemsOf(links), lines = texts(links, ps);
  assert.strictEqual(ps.find(p => p.where === "blind").text, `rust#211's own CI: its coverage doesn't count the 1 line of code it changes, because ${C.blindWhy("MPL", "rust")}, so no test is known to run it`);
  // View 1 has the reach line above it with the same cause.
  assert.deepStrictEqual(lines.filter(l => /rust/.test(l) && /^unmeasured/.test(l)), [
    `unmeasured: rust: 1 test annotation can't be checked, because ${C.blindWhy("MPL", "rust")}`,
    "unmeasured: rust#211's own CI: its coverage doesn't count the 1 line of code it changes, so no test is known to run it"]);
  // Ask Kiro shows the second line alone, so its prompt keeps the cause.
  const second = P.groupsOf(ps).flatMap(g => P.linesOf(g.problems, links)).find(l => /^rust#211's own CI/.test(l.text));
  assert.match(A.askOf(second.id, links, ps).prompt, new RegExp(`Problem: rust#211's own CI: its coverage doesn't count the 1 line of code it changes, because ${C.blindWhy("MPL", "rust").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  // Grey rows in a row with one reason say it once; other rows keep theirs.
  const g = (text, sub, state = "none") => ({ text, sub, state });
  assert.deepStrictEqual(T.saidOnce([g("a", "why"), g("b", "why"), g("c", "why", "ok"), g("d", "why", "ok"), g("e", "other")]).map(x => x.sub), ["why", "", "why", "why", "other"]);
  // A grey row after a row of another state, and a fold's head, keep theirs.
  assert.deepStrictEqual(T.saidOnce([g("a", "why", "ok"), g("b", "why")]).map(x => x.sub), ["why", "why"]);
  assert.deepStrictEqual(T.saidOnce([g("a", "why"), { ...g("h", "why"), head: true }]).map(x => x.sub), ["why", "why"]);
});

test("a known bug's skip count is capped by the runs that skipped, when the log's reason tally counts more", () => {
  // The JUnit says java skipped 9 runs; the log's tally said 10 for the bug.
  const r = L.resultOf([8, 0, 0, 0, 9], { "KNOWN BUG decrypt-accepts-out-of-order-frame-sequence": { java: 10 } }, "java");
  assert.deepStrictEqual([r.bug, r.bugs], [9, { "decrypt-accepts-out-of-order-frame-sequence": 9 }]);
});

test("a library tab's run count holds the pair runs the other language skipped, as its JUnit does", () => {
  const links = build();
  const t = links.tests.find(t => t.lib === "MPL" && t.results.rust);
  t.results.rust = { ...t.results.rust, pass: 5, fail: 0, bug: 0, unsupported: 0, contract: 0, skip: 0, partner: 2 };
  for (const o of links.tests) if (o !== t && o.lib === "MPL") delete o.results.rust;
  const row = T.viewOf(links, [], "library", "MPL|rust").sections.find(s => s.id === "results").shown[0];
  assert.strictEqual(row.text, "5 of 7 runs pass, 2 skip because the other language of their pair can't run them");
});

test("a library tab's contract skip names the test class and the shared test it turns off", () => {
  const links = build();
  const mpl = links.tests.filter(t => t.lib === "MPL" && t.results.rust);
  const [t, u] = mpl;
  for (const o of links.tests) if (o !== t && o !== u && o.lib === "MPL") delete o.results.rust;
  const zero = { pass: 0, fail: 0, bug: 0, unsupported: 0, contract: 0, skip: 0, partner: 0 };
  t.results.rust = { ...zero, pass: 3 };
  u.results.rust = { ...zero, contract: 1 };
  u.cls = "MultiKeyringTest"; u.name = "[multi] keepsAnExistingDataKeyOnEncrypt";
  const row = () => T.viewOf(links, [], "library", "MPL|rust").sections.find(s => s.id === "results").shown[0].text;
  assert.strictEqual(row(), "3 of 4 runs pass, 1 skip because MultiKeyringTest turns off the shared test “keeps an existing data key on encrypt”");
  t.results.rust = { ...zero, contract: 1 };
  t.cls = "MultiKeyringTest";
  assert.strictEqual(row(), "0 of 2 runs pass, 2 skip because MultiKeyringTest turns off 2 shared tests");
  t.cls = "CachingCmmTest";
  assert.strictEqual(row(), "0 of 2 runs pass, 2 skip because CachingCmmTest and MultiKeyringTest turn off 2 shared tests");
});

test("a view 1 line over two PRs names each PR, in the words of that PR's own row", () => {
  const i = inputs();
  i.prs[0].mergeableState = i.prs[1].mergeableState = "dirty";
  const links = L.build(i), ps = P.problemsOf(links);
  const line = T.changeOf(links, ps).groups.flatMap(g => g.lines).find(l => l.kind === "merge-conflicts");
  assert.deepStrictEqual(Object.keys(line.prs).sort(), i.prs.slice(0, 2).map(p => `${p.repo}#${p.n}`).sort());
  assert.deepStrictEqual(Object.values(line.prs), [`merge conflicts with ${i.prs[0].base}`, `merge conflicts with ${i.prs[1].base}`]);
});

test("a report with no text for a spec matches an annotation to the spec requirement its //# lines quote, and the spec requirement covers only the code under it", () => {
  const text = q2 => { const t = Array(60).fill("");
    t[29] = `    //= spec/${SPEC}#onencrypt`; t[30] = `    //# ${Q4}`; t[31] = "    call();"; t[32] = "    // a note"; t[33] = "    let x = 1;";
    t[49] = `    //= spec/${SPEC}#onencrypt`; t[50] = `    //# ${q2}`; t[51] = "    other();"; return t.join("\n"); };
  const at = q2 => {
    const i = inputs();
    i.codebases[0].specs = { "framework/other.md": { title: "Other", reqs: [req("x", "It MUST.", [["C", "src/other.rs", 1, ""]])] } };
    i.codebases[0].textless = { [SPEC]: 25 };
    i.codebases[0].sections = { [SPEC]: { onencrypt: [["C", "src/keyring/multi_keyring.rs", 30], ["C", "src/keyring/multi_keyring.rs", 50]] } };
    i.libSources = [{ repo: RUST, sha: "s211", path: RS, text: text(q2) }];
    const links = L.build(i);
    return { links, row: q => T.ruleRow(ruleOf(links, q), links.codebases[0], links) };
  };
  // Line 30 quotes Q4; line 50 quotes words like no rule, so which rule it is for is not known.
  const { links, row } = at("Words like no spec requirement of the spec.");
  assert.match(row(Q4).text, /^rust: annotation at multi_keyring\.rs line 30 · /);
  assert.deepStrictEqual([row(Q2).text, row(Q2).state], ["rust: can't tell if its annotation at multi_keyring.rs line 50 is for this spec requirement or another of its section", "info"]);
  // Line 50 quotes Q2 in other words, like a newer spec's: it is Q2's.
  assert.match(at(Q2.replace("also fail", "fail too")).row(Q2).text, /^rust: annotation at multi_keyring\.rs line 50 · /);
  // Both quote Q4: no annotation cites Q2.
  assert.deepStrictEqual([at(Q4).row(Q2).text, at(Q4).row(Q2).sub], ["rust: no annotation cites it", "no annotation of #onencrypt quotes it"]);
  // An implication that quotes a rule is that rule's, and says it is an implication.
  const implied = (() => { const i = inputs();
    i.codebases[0].specs = { "framework/other.md": { title: "Other", reqs: [req("x", "It MUST.", [["C", "src/other.rs", 1, ""]])] } };
    i.codebases[0].textless = { [SPEC]: 25 };
    i.codebases[0].sections = { [SPEC]: { onencrypt: [["I", "src/keyring/multi_keyring.rs", 30], ["C", "src/keyring/multi_keyring.rs", 50]] } };
    i.libSources = [{ repo: RUST, sha: "s211", path: RS, text: text(Q2) }];
    const l = L.build(i); return T.ruleRow(ruleOf(l, Q4), l.codebases[0], l); })();
  assert.match(implied.text, /^rust: implication at multi_keyring\.rs line 30 · /);
  // A section with only an exception says so.
  const exOnly = (() => { const i = inputs();
    i.codebases[0].specs = { "framework/other.md": { title: "Other", reqs: [req("x", "It MUST.", [["C", "src/other.rs", 1, ""]])] } };
    i.codebases[0].textless = { [SPEC]: 25 }; i.codebases[0].sections = { [SPEC]: { onencrypt: [["E", "src/keyring/multi_keyring.rs", 30]] } };
    const l = L.build(i); return T.ruleRow(ruleOf(l, Q2), l.codebases[0], l).text; })();
  assert.strictEqual(exOnly, "rust: can't tell if its exception at multi_keyring.rs line 30 is for this spec requirement or another of its section");
  // Q4 covers its statement, up to the comment under it; the code past the comment is no rule's.
  const quoted = n => T.sectionRulesAt(links, RUST, RS, n);
  assert.deepStrictEqual([quoted(32).quoted, quoted(32).rules.map(r => r.quote)], [true, [Q4]]);
  assert.deepStrictEqual(quoted(34).rules, []);
  // A blank line ends the code under an annotation.
  assert.strictEqual(T.reachEnd(links, RUST, RS, 50), 52);
  // Inside a block the code opens, a comment or a blank line doesn't end it; a deref isn't a comment.
  const block = lines => { const i = inputs(), t = Array(60).fill("");
    t[29] = `    //= spec/${SPEC}#onencrypt`; t[30] = `    //# ${Q4}`; lines.forEach((l, k) => { t[31 + k] = l; });
    i.libSources = [{ repo: RUST, sha: "s211", path: RS, text: t.join("\n") }];
    return T.reachEnd(L.build(i), RUST, RS, 30); };
  assert.strictEqual(block(["    if !ok {", "        // say why", "        return Err(e);", "    }", "", "    next();"]), 35);
  assert.strictEqual(block(["    match x {", "        A => a(\"}\"),", "", "        B => b(),", "    }", "    // done"]), 36);
  assert.strictEqual(block(["    call();", "    *count += 1;", "", "    next();"]), 33);
});

test("old gaps list a tested spec requirement whose only gap is that no annotation cites its section", () => {
  const i = inputs();
  i.codebases[0].specs = { "framework/other.md": { title: "Other", reqs: [req("x", "It MUST.", [["C", "src/other.rs", 1, ""]])] } };
  i.codebases[0].textless = { [SPEC]: 25 };
  i.codebases[0].sections = { [SPEC]: { inputs: [["C", "src/keyring/multi_keyring.rs", 10]] } };
  const links = L.build(i);
  for (const r of links.rules) r.touched = false;
  const q2 = ruleOf(links, Q2);
  assert.ok(q2.tests.length, "Q2 has a test");
  const old = T.viewOf(links, P.problemsOf(links), "component", SPEC).sections.find(s => s.id === "old");
  const row = [...old.shown, ...(old.more ? old.more.items : [])].find(x => x.open.id === q2.id);
  assert.ok(row, "Q2 is an old gap");
  assert.match(row.sub, /no rust annotation in its section$/);
  assert.doesNotMatch(row.sub, /no test cites it/);
});

test("old gaps say a report with no text for the spec misses an annotation of a spec requirement whose section's annotations are all another spec requirement's", () => {
  const i = inputs(), t = Array(60).fill("");
  t[29] = `    //= spec/${SPEC}#onencrypt`; t[30] = `    //# ${Q4}`; t[31] = "    call();";
  i.codebases[0].specs = { "framework/other.md": { title: "Other", reqs: [req("x", "It MUST.", [["C", "src/other.rs", 1, ""]])] } };
  i.codebases[0].textless = { [SPEC]: 25 };
  i.codebases[0].sections = { [SPEC]: { onencrypt: [["C", "src/keyring/multi_keyring.rs", 30]] } };
  i.libSources = [{ repo: RUST, sha: "s211", path: RS, text: t.join("\n") }];
  const links = L.build(i);
  for (const r of links.rules) r.touched = false;
  const q2 = ruleOf(links, Q2);
  // The rule tab and the old gap say the same thing.
  assert.strictEqual(T.ruleRow(q2, links.codebases[0], links).text, "rust: no annotation cites it");
  const old = T.viewOf(links, P.problemsOf(links), "component", SPEC).sections.find(s => s.id === "old");
  const row = [...old.shown, ...(old.more ? old.more.items : [])].find(x => x.open.id === q2.id);
  assert.ok(row, "Q2 is an old gap");
  assert.match(row.sub, /no rust annotation$/);
  // Q4, which the annotation quotes, misses none.
  const q4 = [...old.shown, ...(old.more ? old.more.items : [])].find(x => x.open.id === ruleOf(links, Q4).id);
  assert.ok(!q4 || !/no rust annotation/.test(q4.sub));
});

test("a spec requirement no test cites says so, not that no test runs it; one whose tests didn't run says that", () => {
  const { links } = all();
  const r = links.rules.find(x => x.tests.length && x.inReport.includes(links.codebases[0].key));
  const row = tests => T.ruleRow({ ...r, tests }, links.codebases[0], links).text;
  assert.match(row([]), /· no test cites it$/);
  const t = L.get(links, "test", r.tests[0]), saved = t.results;
  t.results = {};
  try { assert.match(row([t.id]), /· 1 test cites it; none ran$/); } finally { t.results = saved; }
});

test("the web page draws a test file's grid as Kiro does: its head, a row that opens its test, its note, a cell's state and tip, and one cell for a row that passes everywhere", () => {
  const h = V.itemHtml({ text: "Sec", state: "info", grid: { head: "Test", cols: ["go", "rust"], rows: [
    { name: "fails on empty", open: { kind: "test", id: "t1" }, note: "Known bug: it skips", cells: [{ text: "fails", state: "bad", tip: "boom" }, { text: "passes", state: "ok" }] },
    { name: "passes", cells: [{ text: "passes", state: "ok" }, { text: "passes", state: "ok" }], all: { text: "passes in all 2", state: "ok" } }] } });
  assert.match(h, /<th>Test<\/th>/);
  assert.match(h, /<td><a data-thing="test\|t1">fails on empty<\/a> <small>Known bug: it skips<\/small><\/td><td class="bad" title="boom">fails<\/td><td class="ok">passes<\/td>/);
  assert.match(h, /<td class="ok" colspan="2">passes in all 2<\/td>/);
});

test("the web page puts a thing's uncounted lines under their group's name, as Kiro's tab does", () => {
  const h = V.thingHtml({ kind: "test", name: "Test", title: "t", quote: "", ask: "test|t", sections: [],
    problems: [{ text: "a fix", severity: "bad", ask: "a" }, { text: "a gap", severity: "none", ask: "b", group: "Not measured" }] });
  assert.match(h, /<h3>Problems <small>1<\/small><\/h3><ul class="pbs"><li class="pb bad">.*a fix/);
  assert.match(h, /<div class="pgroup dim"><h3>Not measured <small>1<\/small><\/h3><ul class="pbs"><li class="pb none">.*a gap/);
});

test("the web page draws a thing as Kiro's tab does: no status sentence, and an old gap's grey mark", () => {
  const { links, ps } = all();
  const h = V.thingHtml(T.viewOf(links, ps, "component", SPEC));
  assert.doesNotMatch(h, /class="status|not measured\.|known and fine/);
  assert.match(h, /<li class="it old"><span class="mk">–<\/span>/);
});

test("a report with no text for a spec, that names its sections, says it once: on the component's row, not as a Not measured line", () => {
  const i = inputs();
  i.codebases[0].specs = { "framework/other.md": { title: "Other", reqs: [req("x", "It MUST.", [["C", "src/other.rs", 1, ""]])] } };
  i.codebases[0].textless = { [SPEC]: 25 };
  i.codebases[0].sections = { [SPEC]: { inputs: [["C", "src/keyring/multi_keyring.rs", 10]] } };
  const links = L.build(i), ps = P.problemsOf(links);
  assert.ok(!texts(links, ps).some(l => /has no text for/.test(l)), texts(links, ps).join("\n"));
  const comp = T.viewOf(links, ps, "component", SPEC);
  const row = comp.sections.find(s => s.id === "langs").shown.find(x => x.text.startsWith("rust:"));
  // Sections and rules are each counted out of their own total, with no tool words under them.
  assert.match(row.text, /^rust: annotations cite \d+ of its \d+ sections?( · tests run the code of \d+ of its \d+ spec requirements?)?$/);
  assert.strictEqual(row.sub, "");
  assert.ok(!comp.problems.some(l => /has no text for/.test(l.text)));
});

test("a known bug's view 1 line names the bug by its id and counts more than two languages", () => {
  const p = lang => ({ fields: { bug: "aws-kms-keyring-skips-alias-arn-provider-info", name: "AWS KMS keyring OnDecrypt skips an aws-kms encrypted data key whose provider info is an alias ARN", langs: lang, what: "1 test" } });
  const words = P.KIND.bug.merge.words;
  assert.strictEqual(words(["go", "java", "net"].map(p)), "Known bug aws-kms-keyring-skips-alias-arn-provider-info skips 1 test, in each of 3 languages");
  assert.strictEqual(words(["go", "java"].map(p)).endsWith(", in go and java"), true);
});

test("a test that passes every run in every language says so without the count, which its own tab keeps", () => {
  const links = build();
  const t = links.tests.find(t => Object.keys(t.results).length > 2);
  for (const l of Object.keys(t.results)) t.results[l] = { ...t.results[l], runs: 36, pass: 36, fail: 0, bug: 0, unsupported: 0, contract: 0, partner: 0, skip: 0, bugs: {}, bugRuns: {} };
  assert.strictEqual(T.testItem(t, links).sub, "passes in every language");
  // Two languages are named; a pair test whose runs the other side skipped is not "every language".
  const two = { ...t, results: Object.fromEntries(Object.entries(t.results).slice(0, 2)) };
  assert.strictEqual(T.summaryOf(two, links), `${P.andList(Object.keys(two.results).sort())}: passes 36 runs`);
  const partner = { ...t, results: Object.fromEntries(Object.entries(t.results).map(([l, r]) => [l, { ...r, partner: 1 }])) };
  assert.notStrictEqual(T.summaryOf(partner, links), "passes in every language");
});

test("a list's test row counts the languages a PR of the change marks unsupported, and leaves the PR to the test's tab", () => {
  const links = build();
  const t = links.tests.find(t => Object.keys(t.results).length > 2);
  for (const l of ["net", "python"]) t.results[l] ??= { ...Object.values(t.results)[0] };
  const langs = Object.keys(t.results).sort(), keep = "rust", off = langs.filter(l => l !== keep);
  t.features = ["caps"];
  links.declared = off.map(lang => ({ lib: t.lib, lang, feature: "caps", pr: `${RUST}#211` }));
  t.results[keep] = { ...t.results[keep], runs: 2, pass: 2, fail: 0, bug: 0, unsupported: 0, contract: 0, partner: 0, skip: 0, bugs: {}, bugRuns: {} };
  for (const l of off) t.results[l] = { ...t.results[l], runs: 2, pass: 0, fail: 0, bug: 0, unsupported: 2, contract: 0, partner: 0, skip: 0, bugs: {}, bugRuns: {} };
  assert.ok(off.length > 2);
  assert.strictEqual(T.summaryOf(t, links), `${P.andList(off)}: rust#211 marks it unsupported; rust: passes 2 runs`);
});

test("a test's spec requirement that duvet test reach didn't check says why", () => {
  const x = { state: "ok", test_annotation: { repository: COMMONS, commit: "s101", path: TEST_FILE, line: 8 }, requirement: { target: `spec/${SPEC}#inputs`, quote: Q1 },
    implementations: [{ path: RS, line: 20, region: [21, 30], lines: [21] }] };
  const links = build({ reach: { state: "done", mode: "changed", findings: [x] } }), ps = P.problemsOf(links);
  const t = links.tests.find(t => t.path === TEST_FILE && t.line <= 8 && 8 <= (t.end || t.line));
  const other = links.rules.find(r => r.id !== links.reach[0].rule && r.code && Object.keys(r.code).length);
  t.rules = [...new Set([...t.rules, other.id])];
  const rows = T.reachItems(t, links).filter(i => /can't check its code/.test(i.text));
  assert.ok(rows.length, JSON.stringify(T.reachItems(t, links).map(i => i.text)));
  assert.ok(rows.every(i => i.sub), rows.map(i => i.text).join("\n"));
  const subOf = l => T.reachItems(t, l).find(i => /can't check its code/.test(i.text) && i.open.id === other.id).sub;
  // On a PR, reach checks only the annotations and code the change edits.
  assert.strictEqual(subOf(links), "this change edits neither its annotation nor its code, and reach checks only those");
  // A run over every annotation skips none for that, so all it can say is that the run has no finding for it.
  const cb = L.codebaseOf(links, t.lib, "rust");
  cb.reach.mode = "full";
  assert.strictEqual(subOf(links), "its run has no finding for this test's annotation of it");
  // An implication has no code to check.
  for (const a of other.code[cb.key]) a.implied = true;
  assert.strictEqual(subOf(links), "its rust annotation is an implication, which has no code to check");
  // Rules with one reason are one row, which lists them, and What it checks marks them ➖ with no words of its own.
  cb.reach.mode = "changed";
  for (const a of other.code[cb.key]) a.implied = false;
  const third = links.rules.find(r => r.id !== links.reach[0].rule && r.id !== other.id && r.code && Object.keys(r.code).length);
  t.rules = [...t.rules, third.id];
  const both = T.reachItems(t, links).filter(i => /can't check (its|the) code/.test(i.text));
  assert.deepStrictEqual(both.map(i => [i.text, i.children.length]), [["rust: can't check the code of 2 spec requirements it cites", 2]]);
  const checks = T.viewOf(links, ps, "test", t.id).sections.find(s => s.id === "rules").shown.filter(i => [other.id, third.id].includes(i.open.id));
  assert.deepStrictEqual(checks.map(i => i.sub), ["", ""]);
  assert.ok(checks.every(i => i.state !== "ok"), JSON.stringify(checks));
});

test("a test file's line names the test it is in, and a line outside every test opens the file's page and names the next test", () => {
  const { links, ps } = all();
  const t = links.tests.filter(x => x.repo === COMMONS && x.path === TEST_FILE).sort((a, b) => a.line - b.line)[0];
  const at = n => T.viewOf(links, ps, "code", L.lineId(COMMONS, TEST_FILE, n)).sections.find(s => s.id === "test").shown;
  assert.deepStrictEqual(at(t.line).map(i => i.open.id), [t.id]);
  const before = at(t.line - 1);
  assert.deepStrictEqual([before[0].open, before[1].open.id, before[1].sub.endsWith(`the next test, at line ${t.line}`)], [{ kind: "testfile", id: `${COMMONS}|${TEST_FILE}` }, t.id, true]);
  // The next test keeps its result words, so its mark says why.
  assert.strictEqual(before[1].sub, [T.testItem(t, links).sub, `the next test, at line ${t.line}`].filter(Boolean).join(" · "));
  // A line past a test's end, before the next test, is in neither: it names the next one, the nearest below.
  const ts = links.tests.filter(x => x.repo === COMMONS && x.path === TEST_FILE).sort((a, b) => a.line - b.line);
  const gap = ts.findIndex((x, k) => k + 1 < ts.length && x.end && x.end + 1 < ts[k + 1].line);
  assert.ok(gap >= 0, "the fixture has a gap between two tests");
  const after = at(ts[gap].end + 1);
  assert.deepStrictEqual([after[0].open.kind, after[1].open.id], ["testfile", ts[gap + 1].id]);
  // Out of line order in the read, the next test is still the nearest below: above the first test, every test is
  // below, so a list read last to first would name the last one.
  assert.ok(ts.length >= 2, "the fixture has two tests in the file");
  links.tests.reverse();
  assert.strictEqual(at(ts[0].line - 1)[1].open.id, ts[0].id);
  links.tests.reverse();
  // A whole file's tab has no test it is in.
  assert.strictEqual(T.viewOf(links, ps, "code", `${COMMONS}|${TEST_FILE}`).sections.find(s => s.id === "test"), undefined);
});

test("a test's and a line's views mark the relations Kiro's bottom panel shows, in order", () => {
  const { links, ps } = all();
  const order = (kind, id) => T.KIND[kind].relations.filter(r => r.panel).sort((a, b) => a.panel - b.panel).map(r => r.id);
  assert.deepStrictEqual(order("code"), ["rules", "tests", "test", "findings"]);
  assert.deepStrictEqual(order("test"), ["rules", "results", "lines"]);
  const v = T.viewOf(links, ps, "test", links.tests[0].id);
  assert.ok(v.sections.filter(s => s.panel).length > 0);
});

test("a view 1 line of several problems of one PR gives that PR's row one thing to fix, not the line's words again", () => {
  const f = (kind, line, more = {}) => ({ kind, file: "mpl/src/keyring/multi_keyring.rs", line, end_line: line, title: kind, ...more });
  const { links, ps } = all({ findings: [f("line-not-run", 11), f("mutant-not-covered", 30, { evidence: { mutants: [{}] } })] });
  const line = T.changeOf(links, ps).groups.flatMap(g => g.lines).find(l => l.kind === "untested");
  assert.deepStrictEqual(Object.values(line.prs), ["1 thing to fix"]);
});

// TestMulti.dfy has two test methods, at lines 2 and 8. Lines 4 and 5 are annotations inside the first.
const DFY_TEST = "test/TestMulti.dfy";
const DFY_TEXT = ["module M {", "  method {:test} TestHappyCase() {", "    var a := 1;", "    //= x", "    //= y", "    expect a == 1;", "  }",
  "  method {:test} TestChildFails() {", "    //= z", "    expect true;", "  }", "}"].join("\n");
const localCodebase = { key: "MPL|local-dafny", label: "local", lib: "MPL", langs: ["go"], repo: MPL, dir: "", from: "pr", state: "done", ref: "m2",
  specs: { [SPEC]: { title: "Multi-Keyring", reqs: [req("inputs", Q1, [["T", DFY_TEST, 4, ""]]), req("onencrypt", Q2, [["T", DFY_TEST, 5, ""], ["T", DFY_TEST, 9, ""]])] } } };
test("a local test is the test method its annotations sit in, named by the method", () => {
  const i = inputs({ codebases: [localCodebase] });
  i.localSources = [{ repo: MPL, sha: "m2", path: DFY_TEST, text: DFY_TEXT }];
  const local = L.build(i).tests.filter(t => t.kind === "local");
  assert.deepStrictEqual(local.map(t => [P.testName(t), t.line, t.end, t.annotations]),
    [["TestMulti.dfy: test happy case", 2, 7, [4, 5]], ["TestMulti.dfy: test child fails", 8, 12, [9]]]);
});
test("a local test whose file wasn't read stands for its annotation", () => {
  const local = L.build(inputs({ codebases: [localCodebase] })).tests.filter(t => t.kind === "local");
  assert.deepStrictEqual(local.map(t => P.testName(t)), ["TestMulti.dfy: the test annotation at line 4", "TestMulti.dfy: the test annotation at line 5", "TestMulti.dfy: the test annotation at line 9"]);
});
test("a Rust test is the fn under its #[test], and an annotation above it is that test's", () => {
  const text = ["//= a", "//# q", "#[test]", "fn first() {", "    x();", "}", "", "#[tokio::test]", "async fn second() {", "    //= b", "}"].join("\n");
  assert.deepStrictEqual(L.localTestAt(text, "tests/t.rs", 1), { name: "first", line: 4, end: 8 });
  assert.deepStrictEqual(L.localTestAt(text, "tests/t.rs", 10), { name: "second", line: 9, end: 11 });
  assert.deepStrictEqual(L.localTestsIn("fn helper() {}", "tests/t.rs"), []);
  // A helper right after a short test is no test: the test's code stops the look up for an attribute.
  assert.deepStrictEqual(L.localTestsIn("#[test]\nfn a() { x(); }\n\nfn helper() {}", "t.rs").map(t => t.name), ["a"]);
  assert.deepStrictEqual(L.localTestsIn("  @Test\n  void a() { x(); }\n  void helper() {}\n  @Test(\n    name = \"b\")\n  void b() {\n  }", "T.java").map(t => t.name), ["a", "b"]);
});
test("a cell says whose run it is from by its own library's run: the MPL's rust from rust#179, the ESDK's from rust#180", () => {
  const R1 = `${RUST}#179`, R2 = `${RUST}#180`;
  const links = { runs: { MPL: { from: { rust: "rust#179" }, built: { rust: { pr: R1 } } }, ESDK: { from: { rust: "rust#180", java: "main" }, built: { rust: { pr: R2 }, java: { pr: "" } } } },
    unmeasured: [{ kind: "unbuilt", pr: R2, lang: "rust", langs: ["rust"] }, { kind: "unbuilt", pr: R1, lang: "rust", langs: ["rust"] }] };
  assert.deepStrictEqual([C.runFrom(links, "MPL", "rust"), C.runFrom(links, "ESDK", "rust"), C.runFrom(links, "ESDK", "java")], ["rust#179", "rust#180", ""]);
  // With one rust PR in the change, every run built it, so no cell names a run.
  assert.strictEqual(C.runFrom({ ...links, unmeasured: [] }, "MPL", "rust"), "");
  assert.match(C.cellHtml({ state: "pass", text: "100%", run: "rust#179" }), /<small class="run">rust#179's run<\/small>/);
});
test("a PR's row in the change's PRs says no draft: the state line does", () => {
  const i = inputs();
  for (const p of i.prs) p.draft = true;
  const links = L.build(i), ps = P.problemsOf(links), m = T.changeOf(links, ps);
  const rows = m.folds.find(f => f.id === "prs").shown;
  assert.ok(rows.length && rows.every(r => !/draft/.test(`${r.text} ${r.sub || ""}`)), JSON.stringify(rows.map(r => [r.text, r.sub])));
});

test("a spec requirement in a list whose mark isn't a tick names only the rows its mark is from, not the fine languages", () => {
  const links = build(), ps = P.problemsOf(links);
  const rules = T.viewOf(links, ps, "component", SPEC).sections.find(s => s.id === "rules");
  const q1 = [...rules.shown, ...(rules.more ? rules.more.items : [])].find(x => x.open.id === ruleOf(links, Q1).id);
  assert.deepStrictEqual([q1.state, q1.sub], ["warn", "Dafny: annotation at Multi.dfy line 5 · its test isn't supported"]);
});

test("a spec requirement that is fine everywhere but whose code reach didn't check for this test is ➖ in What it checks, as What it runs says", () => {
  const x = { state: "ok", test_annotation: { repository: COMMONS, commit: "s101", path: TEST_FILE, line: 8 }, requirement: { target: `spec/${SPEC}#onencrypt`, quote: Q4 },
    implementations: [{ path: RS, line: 50, region: [51, 60], lines: [51] }] };
  const rule = (links, ps, t) => T.viewOf(links, ps, "test", t.id).sections.find(s => s.id === "rules").shown.map(i => [i.state, i.sub]);
  const plain = build(), t0 = testNamed(plain, "mustBeDefined");
  assert.deepStrictEqual(rule(plain, P.problemsOf(plain), t0), [["ok", ""]]);
  // Reach checked this test's annotation of another rule, and not this one.
  const links = build({ reach: { state: "done", mode: "changed", findings: [x] } }), t = testNamed(links, "mustBeDefined");
  assert.deepStrictEqual(T.reachItems(t, links).map(i => i.state), ["none"]);
  assert.deepStrictEqual(rule(links, P.problemsOf(links), t), [["none", ""]]);
});

test("a PR of the change that two libraries' runs didn't build says whose run each language's cell is from", () => {
  const i = inputs({ prs: [pr(RUST, 300)] });
  const esdk = { ...run(CASES()), built: [{ lang: "rust-cpp", repo: RUST, ref: "h211", commit: "s211" }], servers: [] };
  i.runs = { MPL: run(CASES()), ESDK: esdk };
  const links = L.build(i), note = links.unmeasured.find(u => u.kind === "unbuilt" && u.pr === `${RUST}#300`);
  assert.deepStrictEqual([note.langs, note.lang], [["rust", "rust-cpp"], "rust, rust-cpp"]);
  assert.deepStrictEqual([C.runFrom(links, "MPL", "rust"), C.runFrom(links, "ESDK", "rust-cpp")], ["rust#211", "rust#211"]);
});

test("in a report with text, a line past a blank line under an annotation is no spec requirement's", () => {
  const i = inputs(), t = Array(60).fill("");
  t[29] = `    //= spec/${SPEC}#onencrypt`; t[30] = `    //# ${Q2}`; t[31] = "    call();"; t[32] = ""; t[33] = "    other();";
  i.codebases[0].specs[SPEC].reqs[1] = req("onencrypt", Q2, [["C", "src/keyring/multi_keyring.rs", 30, ""]]);
  i.libSources = [{ repo: RUST, sha: "s211", path: RS, text: t.join("\n") }];
  const links = L.build(i);
  assert.deepStrictEqual(T.rulesAt(links, RUST, RS, 32).map(x => x.rule.quote), [Q2]);
  assert.deepStrictEqual(T.rulesAt(links, RUST, RS, 34), []);
  // Annotations stacked over one line, joined by "//", are all that line's rules.
  const j = inputs(), u = Array(60).fill("");
  u[19] = `    //= spec/${SPEC}#inputs`; u[20] = `    //# ${Q1}`; u[21] = "    //"; u[22] = `    //= spec/${SPEC}#onencrypt`; u[23] = `    //# ${Q2}`; u[24] = "    if x {";
  j.codebases[0].specs[SPEC].reqs[0] = req("inputs", Q1, [["C", "src/keyring/multi_keyring.rs", 20, ""]]);
  j.codebases[0].specs[SPEC].reqs[1] = req("onencrypt", Q2, [["C", "src/keyring/multi_keyring.rs", 23, ""]]);
  j.libSources = [{ repo: RUST, sha: "s211", path: RS, text: u.join("\n") }];
  assert.deepStrictEqual(T.rulesAt(L.build(j), RUST, RS, 25).map(x => x.rule.quote).sort(), [Q1, Q2].sort());
  // A blank line between them isn't a stack.
  u[21] = ""; j.libSources = [{ repo: RUST, sha: "s211", path: RS, text: u.join("\n") }];
  assert.deepStrictEqual(T.rulesAt(L.build(j), RUST, RS, 25).map(x => x.rule.quote), [Q2]);
});

test("a pair test's result is a pass only when it passed some runs, none hit a known bug, and the rest are its pair's skips", () => {
  const links = { runs: { MPL: { state: "done", langs: ["rust"] } }, bugs: [], declared: [] };
  const st = r => T.resultItems({ lib: "MPL", kind: "server", results: { rust: { fail: 0, bug: 0, contract: 0, unsupported: 0, bugs: [], bugRuns: {}, ...r } }, features: [], inputs: [] }, links).map(i => i.state);
  assert.deepStrictEqual(st({ runs: 4, pass: 2, partner: 2 }), ["ok"]);
  // A known bug skipped one: a fact, not a pass.
  assert.deepStrictEqual(st({ runs: 4, pass: 2, partner: 2, bug: 1, bugs: ["b"] }), ["info"]);
  // It passed none.
  assert.deepStrictEqual(st({ runs: 2, pass: 0, partner: 2 }), ["info"]);
  // Some runs neither passed nor were the pair's skips.
  assert.deepStrictEqual(st({ runs: 4, pass: 1, partner: 1 }), ["warn"]);
});

test("a report's tested words count the spec requirements out of the same total, and say all when it is all", () => {
  const cb = { key: "K" }, rs = [{ id: "a" }, { id: "b" }];
  assert.deepStrictEqual(T.testedWords(cb, rs, 2, { reach: [] }), { words: "tests that run cite all 2", all: true, missed: 0, cant: 0 });
  assert.deepStrictEqual(T.testedWords(cb, rs, 1, { reach: [] }), { words: "tests that run cite 1", all: false, missed: 0, cant: 0 });
  const reach = rs.map(r => ({ codebase: "K", rule: r.id, verdict: "reached" }));
  assert.deepStrictEqual(T.testedWords(cb, rs, 2, { reach }), { words: "tests that run cite all 2 · a test runs the code of 2 of them", all: true, missed: 0, cant: 0 });
  assert.strictEqual(T.testedWords(cb, rs, 2, { reach: reach.slice(1) }).words, "tests that run cite all 2 · a test runs the code of 1 of the 1 checked");
  // A rule reach didn't check because its annotation is an implication says why.
  const imp = [{ id: "a" }, { id: "b", code: { K: [{ implied: true }] } }];
  assert.strictEqual(T.testedWords(cb, imp, 2, { reach: reach.slice(0, 1) }).words, "tests that run cite all 2 · a test runs the code of 1 of the 1 checked (the other is an implication, with no code to run)");
  // When some unchecked rule isn't an implication, the implications aren't the reason, so nothing is added.
  const mixed = [{ id: "a" }, { id: "b", code: { K: [{ implied: true }] } }, { id: "c", code: { K: [{ implied: false }] } }];
  assert.strictEqual(T.testedWords(cb, mixed, 3, { reach: reach.slice(0, 1) }).words, "tests that run cite all 3 · a test runs the code of 1 of the 1 checked");
});

test("a known bug's tab counts what it skips: tests when it skips every run, runs when not", () => {
  const { links, ps } = all();
  const b = L.get(links, "bug", "go-bug"), t1 = L.get(links, "test", b.langs.go[0]);
  const rows = () => tests_(T.viewOf(links, ps, "bug", "go-bug")), go = xs => xs.map(x => x[1]).filter(w => w.startsWith("go:"));
  t1.results.go = { ...t1.results.go, runs: 1, bugRuns: { "go-bug": 1 } };
  assert.deepStrictEqual(go(rows().langs), ["go: skips 1 test"]);
  // A second test that it skips in each of its 2 runs.
  const t2 = testNamed(links, "mustBeDefined");
  t2.results.go = { ...t2.results.go, runs: 2, bugRuns: { "go-bug": 2 } };
  b.langs.go.push(t2.id); b.tests.push(t2.id);
  assert.deepStrictEqual(go(rows().langs), ["go: skips all 3 runs of 2 tests"]);
  assert.deepStrictEqual(rows().tests.map(x => x[2].split(" · ")[0]).sort(), ["skips all 2 runs in go", "skips it in go"]);
  // One run of each test, every run skipped: a count of tests.
  t2.results.go = { ...t2.results.go, runs: 1, bugRuns: { "go-bug": 1 } };
  assert.deepStrictEqual(go(rows().langs), ["go: skips 2 tests"]);
  // Not every run: the runs it skips, of all of them.
  t2.results.go = { ...t2.results.go, runs: 3, bugRuns: { "go-bug": 1 } };
  assert.deepStrictEqual(go(rows().langs), ["go: skips 2 of 4 runs of 2 tests"]);
  assert.ok(rows().tests.some(x => x[2].split(" · ").includes("skips 1 of 3 runs in go")), JSON.stringify(rows().tests));
});

test("a cause said on an earlier line is left off a later merged line, which still counts all its problems", () => {
  const cant = (codebase, where, i) => ({ kind: "reach-cant", id: `c${codebase}${i}`, codebase, langs: [where], text: "", thing: null,
    fields: { test: `t${i}`, where, quote: "q", why: "its coverage can't see it", n: 1 } });
  const lines = P.linesOf([cant("a", "rust", 1), cant("b", "go", 2), cant("b", "go", 3)], {});
  assert.deepStrictEqual(lines.map(l => l.text), ["rust: 1 test annotation can't be checked, because its coverage can't see it", "go: 2 test annotations can't be checked"]);
  // Ask Kiro shows a line alone, so it keeps the cause.
  assert.strictEqual(lines[1].full, "go: 2 test annotations can't be checked, because its coverage can't see it");
});

test("a spec requirement only this test cites, marked ⚠ by how its tests do, says no more in What it checks: its Result says it", () => {
  const { links, ps } = all();
  const rows = links.tests.flatMap(t => (T.viewOf(links, ps, "test", t.id).sections.find(s => s.id === "rules") || { shown: [] }).shown.map(i => ({ t, i })));
  const mine = (t, i) => i.open && i.open.kind === "rule" && i.state === "warn" && (L.get(links, "rule", i.open.id).tests || []).join() === t.id;
  const own = i => ps.some(p => p.thing.kind === "rule" && p.thing.id === i.open.id);
  const alone = rows.filter(({ t, i }) => mine(t, i) && !own(i)), problem = rows.filter(({ t, i }) => mine(t, i) && own(i));
  // One with a problem of its own keeps its words, which say it.
  assert.ok(problem.length && problem.every(({ i }) => i.sub), JSON.stringify(problem.map(x => x.i)));
  assert.ok(alone.every(({ i }) => i.sub === ""), JSON.stringify(alone.map(x => x.i)));
  // Without that problem, its Result says the rest.
  const { t, i } = problem[0], ps2 = ps.filter(p => !(p.thing.kind === "rule" && p.thing.id === i.open.id));
  assert.strictEqual(T.viewOf(links, ps2, "test", t.id).sections.find(s => s.id === "rules").shown.find(x => x.open.id === i.open.id).sub, "");
});

test("a fold's badge says what is to fix apart from what is to look at, as the first line does", () => {
  const items = [{ state: "warn" }, { state: "info", children: [{ state: "bad" }, { state: "ci" }] }, { state: "ok" }];
  assert.strictEqual(T.badgeOf(items), "1 to fix · 2 to look at");
  assert.strictEqual(T.badgeOf([{ state: "bad" }]), "1 to fix");
  assert.strictEqual(T.badgeOf([{ state: "ok" }, { state: "none" }]), "");
});

test("prListOf: a row per PR with its state, checks, review and conflicts as pills, a why only when something is wrong, and its things to fix", () => {
  const T = require("./things.js");
  const pr = (n, more = {}) => ({ id: `${RUST}#${n}`, repo: RUST, n, name: `rust#${n}`, title: `t${n}`, url: `https://github.com/${RUST}/pull/${n}`, state: "open", draft: false,
    review: "", mergeableState: "clean", waitsOn: null, ci: { failed: [], running: 0, total: 3 }, wait: { done: true }, ...more });
  const links = { prs: [
    pr(1, { draft: true, review: "REVIEW_REQUIRED", mergeableState: "dirty" }),
    pr(2, { review: "APPROVED", waitsOn: { repo: RUST, n: 1, conflicted: { repo: RUST, n: 1 } }, ci: { failed: [{ name: "build", required: true }, { name: "lint" }], running: 0, total: 3 } }),
    pr(3, { state: "merged", ci: { failed: [{ name: "lint" }], running: 0, total: 3 } }),
    pr(4, { ci: { failed: [], running: 2, total: 3 }, review: "CHANGES_REQUESTED" }),
  ], files: [{ pr: `${RUST}#1`, path: "a.rs" }], tests: [], rules: [], unmeasured: [], above: [{ repo: RUST, n: 5, on: { repo: RUST, n: 1 } }] };
  const m = T.prListOf(links, []);
  const pills = r => [r.state.text, r.checks.text, r.review.text, r.conflicts.text].join(" | ");
  // A conflict is the PR's own: rust#2's base's conflict is said beside its base, not in its Conflicts pill.
  assert.deepStrictEqual(m.rows.map(pills), ["Draft | Passing | Needs a review | Merge conflicts", "Open | 1 required check failed | Approved | None",
    "Merged | 1 check that isn't required failed | Merged | None", "Open | Running | Changes requested | None"]);
  assert.deepStrictEqual([m.rows[1].checks.why, m.rows[1].waits, m.rows[0].checks.why, m.rows[0].files, m.rows[2].failedNames], ["build", { id: `${RUST}#1`, name: "rust#1", conflicts: "rust#1", open: { kind: "pr", id: `${RUST}#1` } }, undefined, 1, ["lint"]]);
  // The summary counts only things to fix: drafts, reviews and running CI are each row's own.
  // It counts the things to fix as the first line does.
  assert.strictEqual(m.summary, "4 PRs · Nothing to fix so far");
  const conflicted = { problems: [{ kind: "merge-conflicts", group: "merge", pr: `${RUST}#1`, thing: { kind: "pr", id: `${RUST}#1` }, fields: { pr: "rust#1", base: "main" }, id: "x" }] };
  assert.match(T.prListOf(links, conflicted.problems).summary, /^4 PRs · 1 thing to fix$/);
  // The fix line of merge conflicts keeps only its buttons: the Conflicts cell says it.
  const fixes = T.prListOf(links, conflicted.problems).rows.find(r => r.id === `${RUST}#1`).fixes;
  assert.deepStrictEqual(fixes.map(x => [x.kind, x.said]), [["merge-conflicts", "conflicts"]]);
  // A read that failed says why in plain words, as the problem line does; a check a branch below requires names it; a PR on
  // another PR's branch needs a review, in amber, with no second word for its base.
  const more = T.prListOf({ unmeasured: [], prs: [pr(6, { ci: { error: "HTTP 403: {\"message\":\"API rate limit exceeded for user\"}" } }),
    pr(7, { waitsOn: { repo: RUST, n: 6 }, ci: { failed: [{ name: "all-required", required: true, on: "main" }], running: 0, total: 3 } }), pr(8, { state: "closed" })], files: [] }, []);
  assert.deepStrictEqual(more.rows.map(r => [r.checks.text, r.checks.why || "", r.review.text]), [["Couldn't read", C.whyOf("HTTP 403: {\"message\":\"API rate limit exceeded for user\"}"), "No review needed"],
    ["Fails 1 check main requires", "all-required", "Needs a review"], ["Passing", "", "No review needed"]]);
  assert.strictEqual(more.rows[1].review.tone, "wait");
  assert.deepStrictEqual(more.rows[1].waits.open, { kind: "pr", id: `${RUST}#6` });
  // A stacked PR whose default branch's rules ask no review, like rust main, needs none.
  const later = T.prListOf({ unmeasured: [], prs: [pr(9, { waitsOn: { repo: RUST, n: 6 }, reviewLater: false }), pr(10, { waitsOn: { repo: RUST, n: 6 }, reviewLater: true })], files: [] }, []);
  assert.deepStrictEqual(later.rows.map(r => r.review.text), ["No review needed", "Needs a review"]);
  // A PR below that isn't in the change, like one already merged, has no tab: its link is its GitHub page.
  assert.deepStrictEqual(later.rows[0].waits.open, { url: `https://github.com/${RUST}/pull/6` });
  assert.notStrictEqual(more.rows[0].checks.why, "HTTP 403: {\"message\":\"API rate limit exceeded for user\"}");
  // Later work stacked on a PR of the change isn't in it, and isn't a thing to fix: the list doesn't name it.
  assert.ok(!JSON.stringify(m).includes("rust#5"));
});

test("a fold's count is of the rows that hold a thing to fix: a folder red for its file is that one thing", () => {
  const fold = T.foldOf([{ text: "pr", state: "bad", children: [{ text: "dir/", state: "bad", folder: true, children: [{ text: "a.rs", state: "bad" }] }] },
    { text: "pr2", state: "bad", children: [{ text: "b.rs", state: "info" }] }], "all");
  assert.strictEqual(T.badgeOf([...fold.shown]), "2 to fix");
});

test("a spec requirement a report quotes with different words says which words differ, so a changed hash reads as a change, not a rewording", () => {
  assert.strictEqual(T.wordsApart("the SHA-512 hash of the key", "the SHA-384 hash of the key."), ", which say “SHA-512” where the words above say “SHA-384”");
  assert.strictEqual(T.wordsApart("a b c", "a  b c"), "");
  assert.strictEqual(T.wordsApart("one two three four five", "six seven eight nine ten"), "");
});

test("a test's tab is named by the test alone, in words, so two tests of one class read apart", () => {
  const tab = T.KIND.test.tab;
  assert.strictEqual(tab({ cls: "MultiKeyringTest", name: "rejectsDecryptionMaterialsThatHaveADataKey" }), "rejects decryption materials that have a data key");
  assert.strictEqual(tab({ cls: "CachingCmmTest", name: "[rust] the TTL must be greater than 0" }), "the TTL must be greater than 0");
});

test("a PR's files are grouped by what the change's data says they are: tests, library code, spec and model, helpers, then other files", () => {
  const links = { prs: [{ id: "o/r#1", url: "https://github.com/o/r/pull/1" }], tests: [{ repo: "o/r", path: "t/ATest.java", added: true, line: 5 }, { repo: "o/r", path: "t/ATest.java", added: true, line: 9 }],
    files: [["t/ATest.java", "test server test"], ["t/Mock.java", "test server test"], ["src/a.rs", "library"], ["m/x.smithy", "other"], ["ci.yml", "other"], ["spec/a.md", "spec"],
      ["tests/test_a.rs", "test"], ["test-server/handlers.rs", "test server"]]
      .map(([path, kind]) => ({ id: path, pr: "o/r#1", repo: "o/r", path, kind, status: "modified", adds: 1, drops: 0 })) };
  const g = T.filesOfPr(links, links.prs[0], []).groups;
  // A library's own test file is a test too; the test server's own code is no test helper.
  assert.deepStrictEqual(g.map(x => [x.text, x.expand, x.children.map(c => c.text)]), [["Tests", true, ["ATest.java", "test_a.rs"]], ["Library code", true, ["a.rs"]],
    ["Spec and model", true, ["x.smithy", "a.md"]], ["Test helpers", false, ["Mock.java"]], ["Test server code", false, ["handlers.rs"]], ["Other files", false, ["ci.yml"]]]);
  assert.strictEqual(g[0].children[0].sub, "2 new tests · adds 1 line · t");
  // A new file of new tests doesn't say new twice.
  links.files[0].status = "added";
  assert.strictEqual(T.filesOfPr(links, links.prs[0], []).groups[0].children[0].sub, "2 new tests · t");
});

test("a thing to fix about a duvet report and no PR is on the row of the one PR that edits that report's code", () => {
  const pr = n => ({ id: `${RUST}#${n}`, repo: RUST, n, name: `rust#${n}`, title: "t", url: "u", state: "open", review: "", mergeableState: "clean", ci: { failed: [], running: 0, total: 1 }, wait: { done: true } });
  const links = { prs: [pr(1), pr(2)], files: [{ pr: `${RUST}#2`, repo: RUST, path: "mpl/src/cmm/caching_cmm.rs" }, { pr: `${RUST}#1`, repo: RUST, path: "esdk/x.rs" }],
    codebases: [{ key: "MPL|rust", repo: RUST, dir: "mpl", langs: ["rust"] }], tests: [], rules: [], unmeasured: [] };
  const p = { kind: "rule-no-cite", group: "new", codebase: "MPL|rust", thing: { kind: "rule", id: "r" }, langs: ["rust"], fields: { quote: "“q”", component: "c", where: "rust" }, id: "x" };
  p.text = P.KIND["rule-no-cite"].text(p.fields);
  const rows = T.prListOf(links, [p]).rows;
  assert.deepStrictEqual(rows.map(r => r.fixes.length), [0, 1]);
  // With no PR in the report's folder, it is on no row.
  links.files = links.files.filter(f => f.pr !== `${RUST}#2`);
  assert.deepStrictEqual(T.prListOf(links, [p]).rows.map(r => r.fixes.length), [0, 0]);
});

test("a PR whose files are all Other files shows them only when there are a few: a long list stays folded", () => {
  const files = n => Array.from({ length: n }, (_, i) => ({ id: `f${i}`, repo: "o/r", path: `.github/f${i}.yml`, kind: "other", status: "modified" }));
  const g = n => T.fileGroupsOf({ tests: [] }, files(n), f => ({ text: f.path, sub: "", state: "info", file: f }));
  assert.deepStrictEqual([g(2)[0].expand, g(47)[0].expand], [true, false]);
});

test("in a group of files, one with a thing to fix comes first and opens the group, even a group that starts closed", () => {
  const files = ["ci.yml", "deploy.yml"].map(path => ({ id: path, repo: "o/r", path, kind: "other", status: "modified" }));
  const g = T.fileGroupsOf({ tests: [] }, files, f => ({ text: f.path, sub: "", state: f.path === "deploy.yml" ? "bad" : "info", file: f }));
  assert.deepStrictEqual([g[0].text, g[0].expand, g[0].state, g[0].children.map(c => c.text)], ["Other files", true, "bad", ["deploy.yml", "ci.yml"]]);
});

test("a test file's tests whose sections differ only in spaces and case are one group, named with the spaces", () => {
  const { links, ps } = all();
  const id = `${COMMONS}|${TEST_FILE}`, mine = links.tests.filter(t => t.repo === COMMONS && t.path === TEST_FILE);
  assert.ok(mine.length > 1);
  // Two tests on two spec requirements, one in a section named "PutCacheEntry", one in "Put Cache Entry".
  const r1 = { ...links.rules[0], id: "x|1", heading: "PutCacheEntry" }, r2 = { ...links.rules[0], id: "x|2", heading: "Put Cache Entry" };
  links.rules.push(r1, r2);
  mine[0].rules = [r1.id]; mine[1].rules = [r2.id];
  const L2 = require("./links.js"); if (L2.index) L2.index(links);
  const names = T.viewOf(links, ps, "testfile", id).sections.find(s => s.id === "grid").shown.filter(g => g.grid).map(g => g.text);
  assert.ok(names.includes("Put Cache Entry") && !names.includes("PutCacheEntry"), names.join(" | "));
});

test("a test file's page is a grid of its tests by language, failures first, and names the spec requirements no test in it cites", () => {
  const { links, ps } = all();
  const id = `${COMMONS}|${TEST_FILE}`, mine = links.tests.filter(t => t.repo === COMMONS && t.path === TEST_FILE);
  const v = T.viewOf(links, ps, "testfile", id);
  assert.ok(v, "the fixture's test file has a page");
  const grids = v.sections.find(s => s.id === "grid").shown.filter(g => g.grid);
  const rows = grids.flatMap(g => g.grid.rows);
  // Every test of the file is one row, which opens its tab and names it for the cursor mark.
  assert.deepStrictEqual(rows.map(r => r.row).sort(), mine.map(t => t.id).sort());
  assert.ok(rows.every(r => r.open.kind === "test" && r.open.id === r.row));
  // One column per language, one cell per language, each with its state; the inputs grid has the same shape.
  assert.ok(grids.every(g => g.grid.rows.every(r => r.cells.length === g.grid.cols.length && r.cells.every(c => c.text && c.state))));
  // A failing test's row comes before every row that only passes: the last row moves to the top.
  assert.ok(rows.length > 1, "the fixture's file has two tests");
  const t = mine.find(x => x.id === rows[rows.length - 1].row), l = Object.keys(t.results).find(x => x !== "commons");
  t.results[l] = { ...t.results[l], fail: 1, pass: 0 };
  const again = T.viewOf(links, P.problemsOf(links), "testfile", id).sections.find(s => s.id === "grid").shown;
  assert.strictEqual(again[0].grid.rows[0].row, t.id);
  assert.strictEqual(again[0].grid.rows[0].cells[again[0].grid.cols.indexOf(l)].state, "bad");
  // The rules of its component that no test here cites.
  const cited = new Set(mine.flatMap(x => x.rules)), uncited = (v.sections.find(s => s.id === "uncited") || { shown: [] }).shown;
  assert.ok(uncited.every(i => !cited.has(i.open.id)));
  // A MAY rule no test cites is no gap, here as in the component's old gaps.
  const comp = L.get(links, "rule", [...cited][0]).component, r = links.rules.find(x => x.component === comp && !cited.has(x.id));
  assert.ok(r, "the fixture's component has a spec requirement no test of the file cites");
  const uncitedIds = level => { r.level = level; return T.viewOf(links, P.problemsOf(links), "testfile", id).sections.find(s => s.id === "uncited").shown.map(i => i.open.id); };
  assert.deepStrictEqual([uncitedIds("MUST").includes(r.id), uncitedIds("MAY").includes(r.id)], [true, false]);
  r.level = "MUST";
  assert.strictEqual(T.viewOf(links, ps, "testfile", `${COMMONS}|no/such/File.java`), null);
  // The page has no File section: its counts are in the Tests heading.
  assert.ok(!v.sections.some(s => s.id === "file"));
  // Every test of the fixture's file is new, so the heading says so once.
  assert.match(v.sections.find(s => s.id === "grid").name, mine.every(t => t.added) ? /^Tests · \d+ new tests? · / : /^Tests · \d+ tests? · \d+ new/);
});

test("a test file's grid drops a language no test of it runs, says so once, makes a row that passes everywhere one cell, and names a row's known bug", () => {
  const { links } = all();
  const b = { id: "b1", description: "The keyring skips a child.", tests: [], langs: {}, added: [] };
  links.bugs.push(b);
  const id = `${COMMONS}|${TEST_FILE}`, mine = links.tests.filter(t => t.repo === COMMONS && t.path === TEST_FILE);
  const grid = () => T.viewOf(links, P.problemsOf(links), "testfile", id).sections.find(s => s.id === "grid").shown;
  const langs = [...new Set(mine.flatMap(t => Object.keys(t.results)))].filter(l => l !== "commons").sort();
  assert.ok(langs.length > 1, "the fixture's file runs in two languages");
  const [gone, kept] = langs;
  for (const t of mine) t.results[gone] = { runs: 2, unsupported: 2, pass: 0, fail: 0, bugs: [], state: "unsupported", ran: false };
  for (const t of mine) for (const l of langs.slice(1)) t.results[l] = { ...t.results[l], runs: 2, pass: 2, fail: 0, unsupported: 0, bug: 0, bugs: [], state: "pass", ran: true };
  let g = grid();
  assert.deepStrictEqual([g[0].grid, g[0].text], [undefined, `Not supported in ${gone}`]);
  // Round 46-4: the steering file threw on the grid's "Not supported" line, which has no grid.
  assert.match(A.steeringOf(links, P.problemsOf(links)), new RegExp(`${kept} passes`));
  assert.ok(g.filter(x => x.grid).every(x => !x.grid.cols.includes(gone) && x.grid.cols.includes(kept)));
  const many = langs.length > 2;
  assert.ok(g.filter(x => x.grid).flatMap(x => x.grid.rows).every(r => many ? r.all && r.all.state === "ok" : !r.all));
  // A known bug's row names the bug under its name.
  mine[0].results[kept] = { ...mine[0].results[kept], pass: 0, bug: 2, bugs: [b.id], bugRuns: { [b.id]: 2 }, state: "skip", ran: false };
  g = grid();
  const row = g.filter(x => x.grid).flatMap(x => x.grid.rows).find(r => r.row === mine[0].id);
  assert.strictEqual(row.note, `Known bug: ${P.cut(String(b.description || b.id).replace(/\.$/, ""), 110)}`);
  assert.ok(!row.all);
  // A test that applies in no language, like a shared test the file turns off, keeps no column: its row says why in full.
  const why = "The multi keyring's children already include a plaintext data key, so this shared test can't run on it.";
  for (const l of langs) mine[1].results[l] = { runs: 2, contract: 2, contracts: [why], unsupported: 0, pass: 0, fail: 0, bugs: [], state: "skip", ran: false };
  g = grid();
  assert.strictEqual(g[0].text, `Not supported in ${gone}`);
  assert.ok(g.filter(x => x.grid).every(x => !x.grid.cols.includes(gone)));
  assert.strictEqual(g.filter(x => x.grid).flatMap(x => x.grid.rows).find(r => r.row === mine[1].id).note, `Doesn't apply: ${why}`);
});

test("the steering file holds the change's first line, its PRs, each line to fix, its new tests by full path with each language's result, and fits in a chat", () => {
  const { links, ps } = all();
  const s = A.steeringOf(links, ps, { [COMMONS]: "/w/commons" }, ["pr_checks", "rule_status"]);
  assert.match(s, /^---\ninclusion: always\n---\n# The change #101\n/);
  assert.ok(s.includes(P.verdictOf(ps, links).text));
  for (const p of links.prs) assert.ok(s.includes(p.url), p.url);
  // Each line the first line counts, in the words the views use.
  for (const g of T.changeOf(links, ps).groups) for (const x of g.lines) assert.ok(s.includes(x.text), x.text);
  // A new test by its file's full path in its clone, its lines and a result per language.
  const t = links.tests.find(x => x.added && x.repo === COMMONS);
  assert.ok(s.includes(`## Tests in /w/commons/${t.path}`), s);
  assert.match(s, new RegExp(`${P.testName(t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}, lines ${t.bodyLine || t.line}-\\d+: \\w+ (passes|fails|known bug|not supported|off|skipped)`));
  assert.ok(s.includes("read-only chat tools give more: pr_checks, rule_status"));
  assert.ok(s.split("\n").length <= A.MAX_STEERING + 1);
  // A token in a fact is never written.
  links.prs[0].head = "ghp_" + "a".repeat(30);
  assert.ok(!A.steeringOf(links, ps).includes("ghp_"));
});

test("the PRs fold's badge counts the things to fix the first line counts, not the PRs they are on", () => {
  const { links, ps } = all();
  const m = T.changeOf(links, ps), n = Number((m.verdict.text.match(/(\d+) things? to fix/) || [])[1] || 0);
  assert.ok(n > 0, m.verdict.text);
  assert.strictEqual(m.folds.find(f => f.id === "prs").badge, `${n} to fix`);
});

test("the change's Libraries are one line per library, its languages grouped by where each is built from", () => {
  const { links, ps } = all();
  const fold = T.changeOf(links, ps).folds.find(f => f.id === "libraries");
  assert.ok(fold, "the fixture has libraries");
  const items = [...fold.shown, ...(fold.more ? fold.more.items : [])];
  assert.deepStrictEqual(items.map(i => i.text), [...new Set(items.map(i => i.text))]);
  // No row under it repeats it; it opens the tab of the language whose code the change edits, when one is.
  assert.ok(items.every(i => !i.children));
  assert.strictEqual(fold.label, "Libraries");
  for (const i of items) { const ed = links.libraries.find(l => l.lib === i.text && l.edited); if (ed) assert.strictEqual(i.open.id, ed.id); }
  // Every language of a library is named once in its line.
  for (const i of items) {
    const langs = links.libraries.filter(l => l.lib === i.text).map(l => l.lang).filter(l => i.sub.includes(l));
    assert.ok(langs.length > 0, i.sub);
  }
});

test("a PR with no clone at its head is given no other PR's clone: its facts and files say it isn't cloned", () => {
  const { links, ps } = all();
  const rust = links.prs.find(p => p.repo === RUST);
  const other = { ...rust, id: `${RUST}#999`, n: 999, name: "rust#999", sha: "other-sha", head: "other-branch" };
  links.prs.push(other);
  const folders = { [`${RUST}@${rust.sha}`]: "/w/rust-head", [RUST]: "/w/rust-head" };
  const s = A.steeringOf(links, ps, folders);
  assert.ok(s.includes(`branch ${rust.head}, folder /w/rust-head:`), s);
  assert.ok(s.includes("branch other-branch:"), s);
  links.prs.pop();
});

test("a new test that cites no spec requirement shows the comment above it, which often says why", () => {
  const { links } = all();
  const t = links.tests.find(x => x.repo === COMMONS && x.bodyLine > 3);
  const keep = { rules: t.rules, isNew: t.isNew };
  Object.assign(t, { rules: [], isNew: true });
  let f = links.files.find(x => x.repo === t.repo && x.path === t.path);
  if (!f) links.files.push(f = { repo: t.repo, path: t.path, text: {} });
  const text = f.text;
  f.text = { ...text, [t.bodyLine - 4]: "    }", [t.bodyLine - 3]: "    /**", [t.bodyLine - 2]: "     * No spec requirement asks for this check.", [t.bodyLine - 1]: "     */" };
  const comment = () => (T.viewOf(links, P.problemsOf(links), "test", t.id).sections.find(s => s.id === "comment") || { shown: [] }).shown.map(i => i.text);
  assert.deepStrictEqual(comment(), ["No spec requirement asks for this check."]);
  // A test that cites a rule has its rule, not a comment.
  t.rules = keep.rules;
  assert.deepStrictEqual(comment(), []);
  Object.assign(t, keep); f.text = text;
});

test("the web page's PRs fold is the PR list as a table, with the same pills and fixes as Kiro's page", () => {
  const { links, ps } = all();
  const V = require("./view.js");
  const list = T.prListOf(links, ps);
  const h = V.changeHtml(T.changeOf(links, ps), { source: "#101", prList: list });
  const fold = h.slice(h.indexOf('data-fold="prs"'), h.indexOf("</details>", h.indexOf('data-fold="prs"')));
  assert.ok(fold.includes('<table class="prs">') && fold.includes(V.prListHtml(list)));
  for (const r of list.rows) assert.ok(fold.includes(`data-thing="pr|${r.id}"`) && fold.includes(`<span class="pill ${r.state.tone}">${r.state.text}</span>`), r.name);
  // Without it, the fold is its list, as before.
  assert.ok(!V.changeHtml(T.changeOf(links, ps), { source: "#101" }).includes('<table class="prs">'));
});

test("a PR whose files are all in one folded group, like a dependency bump's Other files, shows them", () => {
  const links = { files: [], tests: [], rules: [], codebases: [] };
  const fs = [{ repo: COMMONS, path: "esdk/test-server/cdk/package.json" }, { repo: COMMONS, path: "esdk/test-server/cdk/package-lock.json" }];
  const item = f => ({ text: f.path, state: "info" });
  assert.deepStrictEqual(T.fileGroupsOf(links, fs, item).map(g => [g.id, g.expand]), [["other", true]]);
  // With another group, Other files stays folded.
  const two = T.fileGroupsOf(links, [...fs, { repo: COMMONS, path: "spec/x.smithy" }], item);
  assert.deepStrictEqual(two.map(g => [g.id, g.expand]), [["spec", true], ["other", false]]);
});

test("a pair test that fails only when java encrypts and rust decrypts is one line for the pair, not a fails line per language", () => {
  const cases = CASES();
  cases[2] = { ...cases[2], pair: true, r: [[0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [2, 1, 0, 0, 0], [2, 1, 0, 0, 0]], err: { rust: "can't decrypt" },
    p: { "java>java": [1, 0, 0, 0], "rust>rust": [1, 0, 0, 0], "rust>java": [1, 0, 0, 0], "java>rust": [0, 1, 0, 0] } };
  const { links, ps } = all({ cases });
  const pair = ps.filter(p => p.kind === "pair-fails");
  assert.deepStrictEqual(pair.map(p => [p.text, p.langs]), [["MultiKeyringTest: encrypts and decrypts fails when java encrypts and rust decrypts", ["java", "rust"]]]);
  assert.ok(!ps.some(p => p.kind === "fails" && p.thing.id === pair[0].thing.id), texts(links, ps).join("\n"));
  assert.strictEqual(P.KIND["pair-fails"].severity, "bad");
  assert.deepStrictEqual(P.labelOf(pair, pair[0].text), { what: "Fails when java encrypts and rust decrypts", where: "MultiKeyringTest: encrypts and decrypts" });
});

test("the checks file for agents names every red and yellow kind with what it means and how to check it locally", () => {
  const D = require("./checks-doc.js").doc();
  for (const k of P.KINDS.filter(x => x.severity === "bad" || x.severity === "warn")) {
    assert.ok(k.means && k.local, `${k.id} needs means and local in problems.js FOR_AGENTS`);
    assert.ok(D.includes(`### ${k.id}\n\n${k.means}`), k.id);
  }
  assert.ok(D.includes("### pair-fails") && D.indexOf("### pair-fails") < D.indexOf("## Yellow"), "a pair that fails is red");
  assert.ok(!D.includes("LOCAL_CHECK"), "LOCAL_CHECK is written out as its command");
});

test("a text that lives in a file says where, so Kiro can edit it in place: a side's comment, a contract exception, a test's code, a bug and a PR", () => {
  // A side's comment of two lines is the lines it spans, and its value is their words.
  const body = ["  @KeyringTest", "  void t(Mpl mpl) {", "    // generator fails", "    // with no key: fails", "    mpl.a();", "  }"].join("\n");
  const [side] = T.scenarioItems({ body, bodyLine: 10, repo: "r", sha: "s", path: "T.java" });
  assert.deepStrictEqual(side.edit, { value: "generator fails with no key: fails", file: { repo: "r", sha: "s", path: "T.java" }, how: "comment", line: 12, end: 13 });
  // A contract exception's value is the reason as Java has it, its strings joined, with the section.
  const empty = ["  @KeyringTest", '  @ContractException(reason = "x.md#a: say \\"no\\", "', '      + "it MUST fail")', "  public void t(Mpl mpl) {", "  }"].join("\n");
  const [skip] = T.scenarioItems({ body: empty, bodyLine: 1, repo: "r", sha: "s", path: "T.java" });
  assert.deepStrictEqual(skip.edit, { value: 'x.md#a: say "no", it MUST fail', file: { repo: "r", sha: "s", path: "T.java" }, how: "contract", line: 1, end: 5 });
  // A known bug: its description in its library's bug-list.json, and its id in every file that names it.
  const { links, ps } = all();
  const v = T.viewOf(links, ps, "bug", "go-bug"), b = L.get(links, "bug", "go-bug");
  assert.deepStrictEqual(v.titleEdit, { value: b.description, file: { repo: C.COMMONS_REPO, sha: "", path: `${C.LIBRARY[b.lib].product}/test-server/config/bug-list.json` }, how: "json", key: "description", at: ["bugs", b.id] });
  const id = v.sections.find(s => s.id === "id").shown[0];
  assert.strictEqual(id.edit.how, "rename");
  assert.strictEqual(id.edit.files.length, 1 + b.configs.length);
  // An open PR's title and description go to GitHub.
  const p = links.prs.find(x => x.id === `${RUST}#211`);
  p.body = "Rust published a new version.";
  const pv = T.viewOf(links, ps, "pr", p.id);
  assert.deepStrictEqual(pv.titleEdit, { value: p.title, pr: p.id, field: "title" });
  assert.deepStrictEqual(pv.sections.find(s => s.id === "body").shown[0].codeEdit, { value: p.body, pr: p.id, field: "body" });
});

test("the first line's parts keep what to look at and what is acknowledged, when ready and when a rate limit kept the last read", () => {
  const p = (kind, fields, id, group) => ({ id, kind, fields, group, text: id, thing: { kind: "change", id: "c" }, langs: [], line: 0, end: 0, url: "" });
  const ps = [p("bug", { bug: "b", name: "B", what: "2 tests", langs: "Go" }, "b1", "new"), p("no-reason", { title: "T", lang: "Go", n: 3 }, "n1", "acked")];
  const ready = P.verdictOf(ps, { prs: [], unmeasured: [] });
  assert.deepStrictEqual([ready.head, ready.also], ["Nothing to fix", ["1 thing to look at, in the new code", "1 acknowledged"]]);
  const kept = P.verdictOf(ps, { prs: [], unmeasured: [{ kind: "read", rate: true, why: "rate limited" }] });
  assert.deepStrictEqual([kept.head, kept.also, kept.note], ["Nothing to fix when last read", ["1 acknowledged"], "rate limited"]);
});

test("a thing to fix comes before the known bugs in its group", () => {
  const p = (kind, fields, id) => ({ id, kind, fields, text: id, thing: { kind: "change", id: "c" }, langs: [], line: 0, end: 0, url: "" });
  const ls = P.linesOf([p("bug", { bug: "kms-alias", name: "Alias", what: "2 tests", langs: "Go" }, "b1"),
    p("no-reason", { title: "AWS KMS Keyring", lang: "JavaScript", n: 56 }, "n1")], { prs: [] });
  assert.deepStrictEqual(ls.map(l => l.kind), ["no-reason", "bug"]);
});

test("a line's side bar words are what and how many, with where in the grey words; a known bug is its id", () => {
  const p = (kind, fields, more = {}) => ({ kind, fields, langs: [], line: 0, end: 0, ...more });
  assert.deepStrictEqual(P.labelOf([p("no-reason", { title: "AWS KMS Keyring", lang: "JavaScript", n: 56 })], ""), { what: "56 mutants have no reason", where: "JavaScript · AWS KMS Keyring" });
  assert.deepStrictEqual(P.labelOf([p("bug", { bug: "kms-alias", name: "Alias ARNs fail", what: "2 tests", langs: "Go" }), p("bug", { bug: "kms-alias", what: "2 tests", langs: "Java" })], ""),
    { what: "kms-alias", where: "skips 2 tests · Go and Java" });
  assert.deepStrictEqual(P.labelOf([p("untested", { file: "a.rs" }, { line: 3, end: 5 }), p("untested", { file: "a.rs", condition: "x > 1" }, { line: 9 })], ""),
    { what: "3 lines untested", where: "1 condition · a.rs lines 3–9" });
  assert.deepStrictEqual(P.labelOf([p("no-rule", { methods: 12 }), p("no-rule", { methods: 0 })], ""), { what: "Tests with no spec requirement", where: "12 tests cite none" });
  // A kind with no words of its own is split at its first ": ", where first.
  assert.deepStrictEqual(P.labelOf([p("spec-old", {})], "rust#1: a reviewer asked for changes"), { what: "A reviewer asked for changes", where: "rust#1" });
  assert.deepStrictEqual(P.labelOf([p("spec-old", {})], "No colon here"), { what: "No colon here", where: "" });
  // A line whose words are a list says what and how many; the list is its grey words.
  assert.deepStrictEqual(P.labelOf([p("merge-override", { pr: "commons#101", n: 2, merged: true, names: ["ESDK#982", "ESDK-C#841"] })], ""),
    { what: "Old override line", where: "commons#101 · names merged ESDK#982 and ESDK-C#841" });
  assert.deepStrictEqual(P.labelOf([{ ...p("merge-overlap", { prs: "rust#211 and rust#179", files: ["a.rs", "b.rs", "c.rs", "2 more files"] }), facts: [["Files both edit", ["a", "b", "c", "d", "e"]]] }], "").what,
    "Two PRs edit the same 5 files");
});

test("a PR's Summary rows act on themselves: a waited-on review has the review's actions, a branch behind has Update from base, merge conflicts have Fix with Kiro", () => {
  const pr = { id: "aws/r#1", name: "rust#1", repo: "aws/r", n: 1, url: "https://github.com/aws/r/pull/1", state: "open", review: "REVIEW_REQUIRED", mergeableState: "behind", base: "main" };
  const rows = (p, ps = []) => T.KIND.pr.relations.find(r => r.id === "summary").items(p, { prs: [p] }, ps);
  const acts = items => items.filter(i => i.acts).map(i => [i.text, i.acts.map(a => a.action || `fix ${a.fix}`)]);
  assert.deepStrictEqual(acts(rows(pr)), [["Waiting for a review", ["approve", "approveComment", "requestChanges", "comment", "reviewers"]], ["Behind its base branch", ["update"]]]);
  const conflicts = { id: "merge-conflicts|change|#9|aws/r#1|", kind: "merge-conflicts", group: "merge", pr: "aws/r#1", fields: { pr: "rust#1", base: "main" }, thing: { kind: "change", id: "#9" }, langs: [], text: "rust#1 has merge conflicts with main" };
  assert.deepStrictEqual(acts(rows({ ...pr, review: "APPROVED", mergeableState: "dirty" }, [conflicts])), [["Has merge conflicts", [`fix ${conflicts.id}`]]]);
  // A merged PR has nothing to act on.
  assert.deepStrictEqual(acts(rows({ ...pr, state: "merged" })), []);
  // A PR on another PR's branch, which GitHub asks no review of yet, needs one once that PR merges, as the PR list says.
  const stacked = { ...pr, review: "", mergeableState: "clean", waitsOn: { repo: "aws/r", n: 7 } };
  assert.deepStrictEqual(rows(stacked)[2].text, "Needs a review once r#7 merges");
  assert.deepStrictEqual(rows({ ...stacked, reviewLater: false })[2].text, "No review needed");
});

test("Kiro's whole review JSON gives every verdict worst first, each with an id, the tests it looked at, and notes on single tests", () => {
  const { links, ps } = all();
  const added = links.tests.filter(t => t.added);
  assert.ok(added.length > 0);
  const t = added[0], name = P.testName(t);
  // The prompt lists the new tests by name and asks for notes on them.
  const prompt = A.reviewOf(links, ps, {}, { reply: true }).prompt;
  assert.ok(prompt.includes(`- ${name}`), prompt);
  assert.ok(prompt.includes('"notes": [{"test":'), prompt);
  // Kiro writes, per verdict, what the reader should decide or check, why it couldn't, and the cases no test checks.
  for (const k of ['"ask": "<for Needs you: one short question or instruction', '"why": "<one short sentence: what you couldn\'t tell', '"name": "<the spec requirement in 3 to 8 of its own words', '"missing": ["<for Missing a case']) assert.ok(prompt.includes(k), prompt);
  // Without reply, the review asks for no JSON.
  assert.ok(!A.reviewOf(links, ps, {}).prompt.includes("```json"));
  const cited = links.rules.find(x => x.tests.some(id => (L.get(links, "test", id) || {}).added));
  const json = { key: A.reviewKey(links), verdicts: [
    { rule: "x.md#y", quote: "Fine.", verdict: "Covered", why: "" },
    { rule: `${cited.spec}#${cited.section}`, quote: cited.quote, verdict: "Missing a case", why: "No test passes an empty list.", missing: ["Missing: no test where the list is empty", ""], tests: [name, "no such test"] },
    { rule: "x.md#y", quote: "Something else MUST hold.", verdict: "Needs you", name: "Something else", ask: "Decide: should Go run\nthe fail case?", why: "Why: no test sends a null client." },
    { rule: "x.md#y", quote: "Odd.", verdict: "Maybe", why: "" }],
    notes: [{ test: name, note: "It never checks the error." }, { test: "nope", note: "x" }, { test: name, note: "It fails on cells CmcCells.expected allows under rust-storm-abandoned-fetch." }] };
  const m = A.reviewModelOf(json, links, T.ruleByText);
  assert.deepStrictEqual(m.verdicts.map(v => v.verdict), ["Needs you", "Missing a case", "Covered"]);
  // Kiro's lines come as one line each, without a label the page adds again.
  assert.deepStrictEqual([m.verdicts[0].ask, m.verdicts[0].why, m.verdicts[1].missing], ["Decide: should Go run the fail case?", "no test sends a null client.", ["no test where the list is empty"]]);
  assert.strictEqual(m.verdicts[0].name, "Something else");
  // A Needs you about a known bug's skip is dropped, and a line in the tests' own names is dropped.
  const more = A.reviewModelOf({ ...json, verdicts: [...json.verdicts, { rule: "x.md#z", quote: "Q2.", verdict: "Needs you", ask: "Decide: is it fine that Go never runs it until the known bug is fixed?" },
    { rule: "x.md#w", quote: "Q3.", verdict: "Missing a case", why: "the key-appears case never runs", missing: ["no storm-hit-waited step"] }] }, links, T.ruleByText);
  assert.ok(!more.verdicts.some(v => v.quote === "Q2."));
  const q3 = more.verdicts.find(v => v.quote === "Q3.");
  assert.deepStrictEqual([q3.why, q3.missing], ["", []]);
  // A review saved before the rename still reads, with the new names.
  const old = A.reviewModelOf({ ...json, verdicts: [{ quote: "Q.", verdict: "Needs a person", why: "w" }, { quote: "R.", verdict: "Gaps", why: "x" }] }, links, T.ruleByText);
  assert.deepStrictEqual(old.verdicts.map(v => v.verdict), ["Needs you", "Missing a case"]);
  assert.strictEqual(m.verdicts[1].rule, cited.id);
  assert.deepStrictEqual(m.verdicts[1].tests, [t.id]);
  // A note with the test code's names is left out: it would show on the test's side bar row.
  assert.deepStrictEqual(m.notes, [{ test: t.id, note: "It never checks the error." }]);
  // A word of another spec requirement of the change, like an operation's name, reads fine.
  const op = (links.rules.map(r => r.quote).join(" ").match(/\b[A-Z][a-z]+[A-Z][A-Za-z]+\b/) || [])[0];
  if (op) assert.strictEqual(A.reviewModelOf({ ...json, verdicts: [{ rule: "x.md#q", quote: "Q4.", verdict: "Needs you", ask: `Check: does ${op} fail here?` }] }, links, T.ruleByText).verdicts[0].ask, `Check: does ${op} fail here?`);
  // The same spec requirement gets the same id in a later review.
  assert.strictEqual(A.reviewModelOf(json, links, T.ruleByText).verdicts[1].id, m.verdicts[1].id);
  assert.notStrictEqual(m.verdicts[0].id, m.verdicts[1].id);
  assert.strictEqual(A.reviewModelOf({ ...json, key: "other" }, links), null);
});

test("Kiro's review is told to write for a reader who never saw the test code, and a line with the test code's names is left out", () => {
  const { links, ps } = all();
  const prompt = A.reviewOf(links, ps, {}, { reply: true }).prompt;
  assert.ok(prompt.includes(A.PLAIN) && prompt.includes('"name": "<the spec requirement in 3 to 8 of its own words'), prompt);
  const quote = "If the key is inflight and the current time is within the grace interval GetCacheEntry MUST block until a FanOut slot is available, or the key appears in the cache.";
  // Lucas's four: none of them reads cold.
  for (const [line, bad] of [["The key-appears case happens only here.", "key-appears"], ["The runs matched storm-hit-waited once.", "storm-hit-waited"],
    ["The transition map has nothing for it.", "transition map"], ["It happens only in the stateful parallel runs.", "stateful"]]) assert.ok(A.internalOf(line, { quote }).includes(bad), line);
  // A test's name in its own spelling, and a model's id as words, are names too.
  assert.deepStrictEqual(A.internalOf("CmcStatefulTest never checks it.", { quote }), ["CmcStatefulTest"]);
  assert.deepStrictEqual(A.internalOf("A storm hit waited here.", { ids: ["storm-hit-waited"] }), ["storm hit waited"]);
  // Plain words, ordinary hyphenated words and the quote's own words read fine.
  for (const line of ["No test makes a second get wait while the key is inflight.", "GetCacheEntry has a fan-out of 2 and a non-empty cache.", "No test where the key appears in the cache.",
    "no test sends a zero-length key", "the entry expires mid-get"])
    assert.deepStrictEqual(A.internalOf(line, { quote }), [], line);
  const json = { key: A.reviewKey(links), verdicts: [{ rule: "x.md#y", quote, name: "block until a slot is free", verdict: "Needs you",
    ask: "Check: does a second get wait?", why: "The key-appears case happens only in the stateful parallel runs.", missing: ["no test for storm-hit-waited", "no test where the clock passes the grace interval"] }] };
  const [v] = A.reviewModelOf(json, links, T.ruleByText).verdicts;
  assert.deepStrictEqual([v.name, v.ask, v.why, v.missing, v.unclear], ["block until a slot is free", "Check: does a second get wait?", "",
    ["no test where the clock passes the grace interval"], ["key-appears", "stateful", "parallel runs", "storm-hit-waited"]]);
  // Kiro is asked once to say those lines again, plainly; a review with none left out asks nothing.
  const again = A.plainAgainOf({ verdicts: [v] });
  assert.ok(again.startsWith("Some lines of your verdicts use names a reader doesn't know: key-appears, stateful, parallel runs and storm-hit-waited.") && again.includes(`- “${v.quote}”`), again);
  assert.strictEqual(A.plainAgainOf({ verdicts: [{ ...v, unclear: [] }] }), "");
});

test("a mutation testing cell page walks from each spec requirement to its lines, their mutants and the tests that run them", () => {
  const { links } = all();
  const JS = "aws/aws-encryption-sdk-javascript", F = "src/kms.js";
  // The file the run tested: a duvet annotation over the if of lines 11-13; its else, line 14, is the next branch,
  // and lines 20 and 30 are under no annotation.
  const text = Array.from({ length: 40 }, () => "");
  text[9] = "  //= compliance/framework/aws-kms/aws-kms-key-arn.txt#2.5"; text[10] = "  //# The service MUST be the string \"kms\"";
  text[11] = "  if (service !== KMS_SERVICE &&"; text[12] = "      ok) {"; text[13] = "  } else {"; text[14] = "  }"; text[19] = "  needs(a && b)"; text[29] = "  return res";
  const at = (line, description, status, more = {}) => ({ file: F, line, description, status, ...more });
  const ms = [at(12, "replace && with ||", "survived", { tests_run: 7 }), at(12, "replace && with ||", "survived", { tests_run: 7 }), at(12, "replace !== with ===", "killed", { killed_by: "[class:a.b.Gone]/[method:serviceMustBeKms()]" }),
    at(14, "remove the else", "survived", { tests_run: 2 }), at(20, "delete !", "survived", { tests_run: 3 }), at(30, "replace return with null", "not_covered"), at(31, "true", "survived", { reason: "Equivalent" }), at(32, "false", "unviable")];
  links.mutation = [{ comp: { spec: "framework/aws-kms/aws-kms-keyring.md", name: "AWS KMS Keyring", implementations: [{ lib: "MPL", lang: "javascript" }] },
    data: { mutation: { "MPL|javascript": { status: "done", parts: [{ results: { summary: { repository: JS, commit: "c1" }, reasons: { list: [{ title: "Equivalent", why: "It changes nothing." }] }, mutants: ms } }] } } } }];
  links.mutantSources = { [`${JS}|c1|${F}`]: text };
  const ps = P.problemsOf(links);
  assert.deepStrictEqual(ps.find(p => p.kind === "no-reason").thing, { kind: "cell", id: "mutants|MPL|javascript" });
  const v = T.viewOf(links, ps, "cell", "mutants|MPL|javascript");
  assert.deepStrictEqual(v.problems.map(p => p.kind), ["no-reason"]);
  const sec = id => v.sections.find(s => s.id === id), all_ = s => s.shown.concat(s.more ? s.more.items : []);
  // One heading per spec requirement, then the lines no spec requirement is for; each heading's lines under it.
  const [rule, none] = sec("noreason").shown;
  assert.deepStrictEqual([rule.heading, rule.text, rule.sub], [true, "“The service MUST be the string \"kms\"”", "aws-kms-key-arn.txt#2.5 · 1 line, 2 mutants no test catches"]);
  // A line's mutants are on one line, the same change at two places named once; it shows in its file, with the
  // tests that run it, and opens its code.
  const [l12] = rule.children;
  assert.deepStrictEqual([l12.text, l12.sub], ["kms.js line 12: 7 tests run it, and none fails on these mutants", "2 mutants no test catches: `replace && with ||` at 2 places"]);
  assert.deepStrictEqual(l12.view, { lines: text, line: 12, end: 12 });
  assert.deepStrictEqual(l12.open, { kind: "code", id: L.lineId(JS, F, 12) });
  assert.deepStrictEqual(l12.children.map(c => [c.text, c.sub]), [["Gone.serviceMustBeKms", "runs this line, and catches `replace !== with ===` on it"]]);
  // The lines with no spec requirement are their own group, the line no test runs first.
  assert.deepStrictEqual([none.text, none.children.map(c => c.text)], ["No spec requirement", ["kms.js line 30: no test runs it", "kms.js line 14: 2 tests run it, and none fails on this mutant", "kms.js line 20: 3 tests run it, and none fails on this mutant"]]);
  // Then the ones a reason explains, by reason, then how many are caught; a mutant that doesn't build is neither.
  assert.deepStrictEqual(all_(sec("reasoned")).map(i => [i.text, i.sub, i.children.map(c => c.text)]), [["Equivalent", "It changes nothing. · 1 mutant", ["kms.js line 31: tests run it, and none fails on these mutants"]]]);
  assert.deepStrictEqual([sec("caught").shown[0].text, sec("caught").shown[0].sub], ["The tests catch 1 of the 7 mutants", "1 more mutant didn't build or didn't finish"]);
  assert.ok(!v.sections.some(s => s.id === "found"));
  // With no run there, the page says so; with every mutant explained, it says that.
  assert.strictEqual(T.viewOf(links, ps, "cell", "mutants|MPL|go").sections.find(s => s.id === "noreason").shown[0].text, "No mutation run here");
  for (const m of ms) if (m.status !== "killed" && m.status !== "unviable") m.reason = "Equivalent";
  assert.strictEqual(T.viewOf(links, P.problemsOf(links), "cell", "mutants|MPL|javascript").sections.find(s => s.id === "noreason").shown[0].text, "Every mutant no test catches has a reason");
});

test("a check's cell page lists a test server's failing tests, then its known bug skips, then each spec requirement with its tests", () => {
  const { links, ps } = all();
  const view = lang => T.viewOf(links, ps, "cell", `tests|MPL|${lang}`);
  const shape = v => v.sections.map(s => [s.name, s.shown.map(i => [i.state, i.text]), s.more && s.more.label]);
  assert.strictEqual(view("java").title, "Test servers: MPL in Java");
  assert.deepStrictEqual(shape(view("java")), [["Failing tests", [["bad", "MultiKeyringTest: fails when generator fails"]], null],
    ["Each spec requirement, its code and its tests", [["bad", "“If the generator keyring fails OnEncrypt, this OnEncrypt MUST also fail.”"],
      ["none", "“On keyring initialization, a keyring MUST define at least one of the following:”"], ["ok", "No spec requirement"]], null]]);
  assert.strictEqual(view("java").sections[0].shown[0].code, "expected a failure");
  assert.deepStrictEqual(shape(view("go"))[0], ["Skipped for known bugs", [["warn", "MultiKeyringTest: fails when generator fails"]], null]);
  assert.strictEqual(view("go").sections[0].shown[0].sub, "skips for go-bug");
  // Under each spec requirement, its code here, then the tests that cite it, with their results in the language.
  const walk = v => v.sections.find(s => s.id === "walk").shown;
  const init = walk(view("java"))[1].children[0];
  assert.deepStrictEqual([init.text, init.children.map(t => [t.state, t.text, t.sub])], ["Multi.dfy line 5", [["none", "MultiKeyringTest: a keyring must be defined", "not supported"]]]);
  assert.deepStrictEqual(walk(view("java"))[2].children.map(t => [t.state, t.text, t.sub]), [["ok", "MultiKeyringTest: encrypts and decrypts", "passes"]]);
  // Its tests are its sections, so no problem line says them again.
  assert.strictEqual(view("java").problems.length, 0);
  assert.strictEqual(T.viewOf(links, ps, "cell", "nope|MPL|go"), null);
  // Another check's page lists the change's problems that check counts there, or says there are none.
  const duvet = T.viewOf(links, ps, "cell", "duvet|MPL|go");
  assert.deepStrictEqual([duvet.problems.length, duvet.sections.map(s => [s.id, s.shown.map(i => [i.state, i.text])])], [0, [["walk", [
    ["bad", "“If the generator keyring fails OnEncrypt, this OnEncrypt MUST also fail.”"], ["bad", "“The keyring MUST call each child keyring.”"],
    ["warn", "“On keyring initialization, a keyring MUST define at least one of the following:”"], ["none", "“Users SHOULD examine the keyrings they include.”"]]]]]);
  // A spec requirement no annotation here cites says so where its code would be, with its tests under that.
  assert.deepStrictEqual(walk(duvet)[1].children.map(c => [c.state, c.text, c.children.map(t => t.text)]), [["none", "No Dafny annotation cites it", ["No test cites it"]]]);
  const own = (kind, row, lang = "go") => T.KIND.cell.within({ kind, lib: "MPL", langs: ["go"] }, { row, lib: "MPL", lang });
  assert.deepStrictEqual([own("rule-no-test", "duvet"), own("rule-no-test", "lines"), own("untested", "lines"), own("untested", "lines", "java"), own("fails", "tests")], [true, false, true, false, false]);
});

// Round 46-6: "Fails in rust · CmcTransitionTest: putCreatesAnEntry and 13 more" read as 14 failures beside
// Kiro's 6, when 14 was the methods and 6 the runs that failed.
test("a failing test's line says how many of its runs fail", () => {
  const p = { kind: "fails", fields: { test: "CmcTransitionTest", lang: "rust", fail: 6, runs: 5041 } };
  assert.deepStrictEqual(P.labelOf([p], ""), { what: "Fails in rust", where: "CmcTransitionTest · 6 of 5041 runs fail" });
});

test("a check's page shows each spec requirement's code in a short view of its file, lit to the end of its code", () => {
  const { links } = all();
  const a = links.rules.flatMap(r => Object.values(r.code).flat()).find(x => x.path.endsWith("Multi.dfy"));
  const text = ["module Multi {", "", "  method Make() {", "", "    //= spec/multi-keyring.md#inputs", "    //# On keyring initialization, a keyring MUST define at least one of the following:",
    "    var g := generator;", "    var c := children;", "", "    return;", "  }", "}"].join("\n");
  const lines = text.split("\n");
  const seen = L.build({ ...inputs(), checkSources: [{ repo: a.repo, sha: a.sha, path: a.path, text }] });
  const at = T.viewOf(seen, P.problemsOf(seen), "cell", "duvet|MPL|go").sections.find(s => s.id === "walk").shown
    .find(h => /On keyring initialization/.test(h.text)).children[0];
  // The annotation's line to the last line of the code right under it.
  assert.deepStrictEqual([at.text, at.view.line, at.view.end, at.view.lines], ["Multi.dfy line 5-8", 5, 8, lines]);
  // With no text for the file, the code is its place alone.
  assert.strictEqual(T.viewOf(links, P.problemsOf(links), "cell", "duvet|MPL|go").sections.find(s => s.id === "walk").shown.find(h => /On keyring initialization/.test(h.text)).children[0].view, undefined);
});

test("a check's page with nothing to read says what it would show, and test vectors that cite no spec requirement group by class", () => {
  const { links, ps } = all();
  const first = id => T.viewOf(links, ps, "cell", id).sections.find(s => s.id === "walk").shown.map(i => [i.state, i.text]);
  assert.deepStrictEqual([first("lines|MPL|go"), first("branches|MPL|go"), first("reach|MPL|go"), first("fuzz|MPL|go")],
    [[["none", "The change edits no Go library code"]], [["none", "The change edits no Go library code"]], [["none", "No duvet test reach here"]], [["none", "No fuzz run here"]]]);
  const many = all().links, t = testNamed(many, "encryptsAndDecrypts");
  many.tests.push(...Array.from({ length: 30 }, (_, i) => ({ ...t, id: `v${i}`, cls: i < 25 ? "TestVectors" : "Other", rules: [], name: `[multi] vector ${i}` })));
  const none = T.viewOf(many, P.problemsOf(many), "cell", "tests|MPL|java").sections.find(s => s.id === "walk").shown.find(h => h.text === "No spec requirement");
  assert.deepStrictEqual(none.children.map(c => [c.text, c.sub, c.children.length]), [["MultiKeyringTest", "1 test, every one passes", 1], ["Other", "5 tests, every one passes", 5], ["TestVectors", "25 tests, every one passes", 20]]);
  // A fuzz case is on the Fuzz check's page, under its fuzz target, and not on the test server's.
  many.tests.push({ ...t, id: "fz", kind: "fuzz", cls: "KeyringFuzz", rules: [], name: "fuzz: encrypt" });
  const again = T.viewOf(many, P.problemsOf(many), "cell", "tests|MPL|java").sections.find(s => s.id === "walk").shown.find(h => h.text === "No spec requirement");
  assert.ok(!again.children.some(c => c.text === "KeyringFuzz"));
  assert.deepStrictEqual(T.viewOf(many, P.problemsOf(many), "cell", "fuzz|MPL|java").sections.find(s => s.id === "walk").shown.map(h => [h.state, h.text, h.sub, h.children.map(c => c.sub)]),
    [["ok", "KeyringFuzz", "1 fuzz case", ["passes"]]]);
});

test("read.js: a check's page reads the code under the change's components' annotations, reach's code and the findings' files, each once", async () => {
  const asked = [], errors = [];
  global.ghRaw = async (repo, path, sha) => { asked.push(`${repo}|${sha}|${path}`); if (path === "bad.rs") throw new Error("GitHub 500"); return "text"; };
  const all = { libSources: [{ repo: RUST, sha: "r1", path: "mpl/src/known.rs" }], prs: [{ repo: RUST, sha: "h1", findings: [{ file: "scripts/config.toml" }, { file: "bad.rs" }] }],
    codebases: [{ state: "done", ref: "r1", repo: RUST, dir: "mpl", specs: {
      "framework/kms.md": { reqs: [{ ann: [["C", "src/kms.rs", 3, ""], ["T", "tests/t.rs", 9, ""], ["C", "src/known.rs", 1, ""], ["I", "build/test-server-duvet/mpl.java", 4, ""]] }] },
      "framework/other.md": { reqs: [{ ann: [["C", "src/other.rs", 3, ""]] }] } },
      reach: { state: "done", commit: "r2", findings: [{ implementations: [{ path: "mpl/src/kms.rs" }] }] } }] };
  const out = await R.checkSourcesOf(all, new Set(["framework/kms.md"]), errors);
  assert.deepStrictEqual(asked, [`${RUST}|r1|mpl/src/kms.rs`, `${RUST}|r2|mpl/src/kms.rs`, `${RUST}|h1|scripts/config.toml`, `${RUST}|h1|bad.rs`]);
  assert.deepStrictEqual(out.map(f => f.path), ["mpl/src/kms.rs", "mpl/src/kms.rs", "scripts/config.toml"]);
  assert.deepStrictEqual(errors.map(e => [e.what, e.feeds]), [["bad.rs", "none"]]);
});

test("line and branch coverage pages walk the changed code by spec requirement, what no test runs first, and Smithy conformance shows each difference at its line", () => {
  const f = (kind, line, more = {}) => ({ kind, file: "mpl/src/keyring/multi_keyring.rs", line, end_line: line, title: kind, ...more });
  const patch = "@@ -1,0 +1,8 @@\n" + ["fn a() {", "    let x = 1;", "    if x > 1 {", "        b();", "    }", "}", "", "fn c() { d(); }"].map(l => "+" + l).join("\n");
  const { links, ps } = all({ rustFiles: [{ path: "mpl/src/keyring/multi_keyring.rs", status: "added", patch }],
    findings: [f("line-not-run", 4), f("branch-not-taken", 3, { what: "No test makes `x > 1` true.", evidence: { condition: "x > 1", outcome: "true" } }),
      { kind: "conformance-documented", check: "conformance", file: "scripts/config.toml", line: 2, what: "The Rust name differs from the model name.", why: ["Reason: builders."], evidence: { id: "ns#CreateX" } }] });
  const walk = id => T.viewOf(links, ps, "cell", id).sections.find(s => s.id === "walk").shown;
  const shape = id => walk(id).map(h => [h.state, h.text, h.children.map(c => [c.state, c.text, c.sub])]);
  const SECURITY = "“Users SHOULD examine the keyrings they include.”";
  const unread = [["none", "multi_keyring.rs line 1", "not measured: no coverage of this file was read"], ["none", "multi_keyring.rs line 8", "not measured: no coverage of this file was read"]];
  assert.deepStrictEqual(shape("lines|MPL|rust"), [["bad", SECURITY, [["bad", "multi_keyring.rs line 2-4", "No test runs line 4"]]], ["none", "No spec requirement", unread]]);
  assert.deepStrictEqual(shape("branches|MPL|rust"), [["bad", SECURITY, [["bad", "multi_keyring.rs line 2-4", "No test makes `x > 1` true"]]], ["none", "No spec requirement", unread]]);
  // When the PR's CI checked its lines and found nothing there, a block says every line runs.
  links.prs.find(p => p.repo === RUST).checked = { lines: ["mpl"] };
  assert.deepStrictEqual(walk("lines|MPL|rust")[1].children.map(c => [c.state, c.sub]), [["ok", "every line here runs"], ["ok", "every line here runs"]]);
  assert.deepStrictEqual(shape("conformance|MPL|rust"), [["warn", "`CreateX`", [["info", "config.toml line 2", "Reason: builders."]]]]);
  assert.deepStrictEqual(walk("conformance|MPL|go").map(i => i.text), ["No PR of the change is in this language's library"]);
});

test("the duvet test reach page shows each spec requirement's code that its tests must run, once, with each test and whether it runs it", () => {
  const x = (state, line) => ({ state, test_annotation: { repository: COMMONS, commit: "s101", path: TEST_FILE, line }, requirement: { target: `spec/${SPEC}#inputs`, quote: Q1 },
    implementations: [{ path: RS, line: 20, region: [21, 30], lines: [] }] });
  const links = build({ reach: { state: "done", mode: "changed", findings: [x("ok", 8), x("ok", 10)] } });
  const v = T.viewOf(links, P.problemsOf(links), "cell", "reach|MPL|rust").sections.find(s => s.id === "walk").shown;
  assert.deepStrictEqual(v.map(h => [h.state, h.text, h.sub]), [["ok", `“${Q1}”`, "multi-keyring.md · inputs · 2 test annotations"]]);
  // Both tests must run lines 21-30, so they are under one view of that code.
  assert.deepStrictEqual(v[0].children.map(c => [c.text, c.children.map(t => t.sub)]), [["multi_keyring.rs line 21-30", ["runs this code", "runs this code"]]]);
});

test("the proofs page says what proves the code here, and the examples page lists each keyring's example files, the PR's own first", () => {
  const { links, ps } = all();
  const walk = id => T.viewOf(links, ps, "cell", id).sections.find(s => s.id === "walk").shown;
  links.proofs = { MPL: { status: null, dafny: { go: { state: "fail", jobs: 2, failed: 1, run: { url: "https://github.com/x/actions/runs/1", file: "pull.yml" } } } } };
  assert.deepStrictEqual(walk("proofs|MPL|go").map(i => [i.state, i.text, i.open]), [["bad", "1 of 2 Dafny verification jobs failed in pull.yml.", { url: "https://github.com/x/actions/runs/1" }]]);
  assert.deepStrictEqual(walk("proofs|MPL|rust").map(i => [i.state, i.text]), [["none", "No Verus proofs of mpl yet."]]);
  links.examples = { MPL: { state: "done", keyrings: [{ feature: "raw-aes", name: "Raw AES keyring" }, { feature: "aws-kms", name: "AWS KMS keyring" }, { feature: "multi", name: "Multi-keyring" }, { feature: "rsa", name: "Raw RSA keyring" }],
    cols: { rust: { repo: RUST, ref: "s211", found: { "raw-aes": ["esdk/examples/raw_aes.rs"], "aws-kms": [], multi: [], rsa: [] }, added: ["aws-kms"] } } } };
  assert.deepStrictEqual(walk("examples|MPL|rust").map(i => [i.state, i.text, i.sub || "", (i.children || []).map(c => c.text)]), [
    ["bad", "AWS KMS keyring", "this PR adds it · no example", []], ["info", "Raw AES keyring", "1 example file", ["esdk/examples/raw_aes.rs"]],
    ["none", "No example in Rust: Multi-keyring and Raw RSA keyring", "", []]]);
});

// A PR's page for a reviewer: what is wrong, one line each, then what it does by part, then the walk from each spec
// requirement to its code, its tests and their results, whose rows each open their own page and never fold.
test("a PR's page says what is wrong, what it does, and walks each spec requirement to its results", () => {
  const links = build(), ps = P.problemsOf(links);
  const v = T.viewOf(links, ps, "pr", `${COMMONS}#101`), sec = id => v.sections.find(s => s.id === id);
  const all = s => [...s.shown, ...(s.more ? s.more.items : [])];
  // failsWhenGeneratorFails fails in java: its line says so and opens the test.
  assert.deepStrictEqual(all(sec("wrong")).map(i => [i.text, i.state, i.open.kind]), [["MultiKeyringTest: fails when generator fails: fails", "bad", "test"]]);
  // Its tests are a part, which says what they reach, and the Files section is gone.
  const parts = all(sec("parts"));
  assert.strictEqual(parts[0].text, "Tests");
  assert.match(parts[0].sub, /cite 2 spec requirements, run in /);
  assert.ok(!sec("files"));
  // The walk: Q1 and Q2 as headings, each over its rust code in its file, then its test, then its results.
  const walk = all(sec("walk"));
  assert.deepStrictEqual(walk.map(h => [h.heading, h.open.id]).sort(), [[true, ruleOf(links, Q1).id], [true, ruleOf(links, Q2).id]].sort());
  const q1 = walk.find(h => h.open.id === ruleOf(links, Q1).id), code = q1.children[0];
  assert.strictEqual(code.open.code.path, "mpl/src/keyring/multi_keyring.rs");
  const t = code.children[0];
  assert.deepStrictEqual([t.open.kind, t.keep], ["test", true]);
  assert.ok(t.children.length && t.children.every(r => r.keep && r.open.kind === "run" && !r.children), JSON.stringify(t.children));
});
test("a PR with nothing wrong says so in one line, and a server it adds is a part with the tests that ran in it", () => {
  const cfg = "s3ec/test-server/config/server-config.json";
  const i = inputs({ prs: [pr(COMMONS, 130, { files: [{ path: cfg, status: "modified", patch: '@@ -1,1 +1,2 @@\n {\n+  "language": "java-transition",' }] })] });
  i.runs.S3EC = { ...run([{ c: "RoundTripTests", n: "round-trip", r: [[0, 0, 0, 0, 0], [1, 0, 0, 0, 0]], why: {}, err: {} }]), langs: ["(none)", "java-transition"] };
  const links = L.build(i), ps = P.problemsOf(links), v = T.viewOf(links, ps, "pr", `${COMMONS}#130`), sec = id => v.sections.find(s => s.id === id);
  assert.deepStrictEqual(sec("wrong").shown.map(x => [x.text, x.state]), [["Nothing is wrong", "ok"]]);
  const server = sec("parts").shown.find(x => x.text === "The java-transition server it adds");
  assert.deepStrictEqual([server.sub, server.open], ["1 test ran in it", { kind: "cell", id: "tests|S3EC|java-transition" }]);
  const ran = sec("walk").shown.find(h => h.text === "The java-transition server it adds");
  assert.deepStrictEqual(ran.children[0].children[0].open.kind, "run");
  assert.strictEqual(sec("walk").name, "What ran it");
});

// ---------- every node's page: its code in its file, then why it matters ----------
const codeOf = (links, kind, id) => T.viewOf(links, P.problemsOf(links), kind, id).code;
const whyOf = (links, kind, id) => T.viewOf(links, P.problemsOf(links), kind, id).why;

test("a test's page shows its code in its whole file, a shared test's in its contract's file", () => {
  const { links } = all(), t = testNamed(links, "failsWhenGeneratorFails"), c = testNamed(links, "encryptsAndDecrypts");
  const [own] = codeOf(links, "test", t.id);
  assert.deepStrictEqual([own.view.lines, own.view.line, own.view.end, own.codeEdit.line], [SOURCE.split("\n"), 16, 21, 16]);
  // A test a contract's default method holds is shown in the contract's file.
  const [shared] = codeOf(links, "test", c.id);
  assert.deepStrictEqual([shared.view.lines, shared.view.line, shared.view.end], [CONTRACT.split("\n"), 2, 4]);
  // The relation below keeps only what the view doesn't show: the file's other tests.
  assert.ok(!T.viewOf(links, P.problemsOf(links), "test", t.id).sections.find(s => s.id === "source").shown.some(i => i.code));
});

test("a spec requirement's page shows each language's annotation in its file and says what it asks and what backs it", () => {
  const { links } = all(), r = ruleOf(links, Q1), a = r.code["MPL|rust"][0];
  const text = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\n");
  const seen = L.build({ ...inputs(), checkSources: [{ repo: a.repo, sha: a.sha, path: a.path, text }] });
  const items = codeOf(seen, "rule", r.id);
  assert.deepStrictEqual(items.map(i => [i.text, i.view ? i.view.line : null]), [["rust: multi_keyring.rs line 10", 10], ["Dafny: Multi.dfy line 5", null]]);
  assert.strictEqual(whyOf(links, "rule", r.id), "Every library must do this. The rust and Dafny code cites it. 1 test checks it.");
  assert.strictEqual(whyOf(links, "rule", ruleOf(links, Q4).id), "Every library must do this. The rust code cites it. No test checks it.");
});

test("a test's page says what it checks, whether it is the only test of it, and where it passes and fails", () => {
  const { links } = all();
  assert.strictEqual(whyOf(links, "test", testNamed(links, "mustBeDefined").id),
    "It checks one spec requirement of the Multi-Keyring. It is the only test of it. It passes in rust.");
  assert.match(whyOf(links, "test", testNamed(links, "failsWhenGeneratorFails").id), /It fails in java\./);
});

test("a known bug's page shows the line of each test that skips for it, and says which libraries go unchecked", () => {
  const lines = SOURCE.split("\n"); lines.splice(20, 0, "        mpl.unlessKnownBug(\"go-bug\");");
  const text = lines.join("\n");
  const links = L.build({ ...inputs(), prs: [pr(COMMONS, 101, { files: [{ path: TEST_FILE, status: "added", patch: added(text) }] }), pr(RUST, 211)],
    sources: [{ repo: COMMONS, sha: "s101", path: TEST_FILE, text }] });
  assert.deepStrictEqual(codeOf(links, "bug", "go-bug").map(i => [i.text, i.view.line]), [["MultiKeyringTest: fails when generator fails: MultiKeyringTest.java line 21", 21]]);
  assert.match(whyOf(links, "bug", "go-bug"), /^1 test skips go and rust for it, so it doesn't check those libraries\./);
});

test("a PR's and a library's pages show each file of code they change at its first change, the changed lines marked", () => {
  const text = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n");
  const links = L.build({ ...inputs(), checkSources: [{ repo: RUST, sha: "s211", path: "mpl/src/keyring/multi_keyring.rs", text }] });
  const [f] = codeOf(links, "pr", `${RUST}#211`);
  assert.deepStrictEqual([f.text, f.view.line, f.view.added], ["multi_keyring.rs: adds 1 line", 11, [[11, 11]]]);
  assert.deepStrictEqual(codeOf(links, "library", "MPL|rust").map(i => i.view.line), [11]);
  assert.strictEqual(whyOf(links, "pr", `${RUST}#211`), "It changes 1 file of library code.");
});

test("a line's page shows it in its file and says its spec requirement and the tests that run it", () => {
  const text = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n");
  const links = L.build({ ...inputs(), checkSources: [{ repo: RUST, sha: "s211", path: "mpl/src/keyring/multi_keyring.rs", text }] });
  const id = `${RUST}|mpl/src/keyring/multi_keyring.rs:12`;
  assert.deepStrictEqual(codeOf(links, "code", id).map(i => [i.text, i.view.line]), [["multi_keyring.rs line 12", 12]]);
  assert.match(whyOf(links, "code", id), /^It is the code for “On keyring initialization/);
});

test("a component's page shows, in each language, the file with most of its annotations, and says how much the change touches", () => {
  const { links } = all();
  const a = ruleOf(links, Q1).code["MPL|rust"][0], text = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join("\n");
  const seen = L.build({ ...inputs(), checkSources: [{ repo: a.repo, sha: a.sha, path: a.path, text }] });
  const [rust] = codeOf(seen, "component", SPEC);
  assert.deepStrictEqual([rust.text, rust.view.line], ["rust: multi_keyring.rs", 10]);
  assert.match(whyOf(links, "component", SPEC), /^It is the spec of the Multi-Keyring: 4 spec requirements\. The change touches 2 of them/);
});

test("read.js: a node's page reads the first files of code each PR changes", async () => {
  const asked = [];
  global.ghRaw = async (repo, path, sha) => { asked.push(`${sha}|${path}`); return "text"; };
  const files = ["README.md", "test/AThing.java", "src/a.rs", "src/gone.rs", ...Array.from({ length: 8 }, (_, i) => `src/m${i}.rs`)].map(path => ({ path, status: path === "src/gone.rs" ? "removed" : "modified" }));
  await R.checkSourcesOf({ prs: [{ repo: RUST, sha: "h1", files }], codebases: [] }, new Set(), []);
  assert.deepStrictEqual(asked, ["h1|src/a.rs", "h1|src/m0.rs", "h1|src/m1.rs", "h1|src/m2.rs", "h1|src/m3.rs", "h1|src/m4.rs"]);
});

test("a finding of Kiro's review is the same thing as a line when it cites the line's lines in the same repository, or names its known bug", () => {
  const links = { prs: [{ id: `${COMMONS}#72`, repo: COMMONS, sha: "h" }, { id: `${RUST}#9`, repo: RUST, sha: "r" }],
    tests: [{ id: "mpl|KmsTest|getsKey", repo: COMMONS, path: "t/KmsTest.java", line: 40, end: 60 }] };
  const ps = [
    { id: "b", kind: "bug", group: "new", thing: { kind: "bug", id: "rust-kms-no-key-id" }, langs: ["rust"], fields: { bug: "rust-kms-no-key-id", what: "2 tests", langs: "rust", pr: "" }, text: "Known bug rust-kms-no-key-id skips 2 tests, in rust" },
    { id: "u", kind: "untested", group: "new", thing: { kind: "code", id: "x" }, pr: `${RUST}#9`, file: "src/kms.rs", line: 10, end: 12, langs: [], fields: {}, text: "kms.rs lines 10-12: no test runs them" },
    { id: "f", kind: "fails", group: "new", thing: { kind: "test", id: "mpl|KmsTest|getsKey" }, file: "t/KmsTest.java", line: 40, langs: ["go"], fields: {}, text: "KmsTest fails in go" },
  ];
  const f = (where, title = "") => ({ title, why: "", where });
  // A test's line is its whole method: lines 50-52 are inside it.
  assert.deepStrictEqual(P.sameAs(ps, links, `${COMMONS}#72`, f([{ path: "t/KmsTest.java", from: 50, to: 52 }])), ["f"]);
  assert.deepStrictEqual(P.sameAs(ps, links, `${RUST}#9`, f([{ path: "src/kms.rs", from: 12, to: 20 }])), ["u"]);
  // The same path in another repository is another file.
  assert.deepStrictEqual(P.sameAs(ps, links, `${COMMONS}#72`, f([{ path: "src/kms.rs", from: 12, to: 20 }])), []);
  // A known bug, named in the finding's words or on the lines it cites; a longer id is another bug.
  assert.deepStrictEqual(P.sameAs(ps, links, `${COMMONS}#72`, f([], "Bug rust-kms-no-key-id has no ticket")), ["b"]);
  assert.deepStrictEqual(P.sameAs(ps, links, `${COMMONS}#72`, f([{ path: "bug-list.json", from: 2, to: 2 }]), () => ["{", '  "rust-kms-no-key-id": {']), ["b"]);
  assert.deepStrictEqual(P.sameAs(ps, links, `${COMMONS}#72`, f([], "rust-kms-no-key-id-2 is new")), []);
});

test("an acknowledged line stays on its thing's page, under Acknowledged", () => {
  const links = build();
  const t = links.tests.filter(x => x.kind !== "local" && !x.unitTest)[0];
  Object.assign(t, { isNew: true, added: true, rules: [], unknownRules: [] });
  const raw = P.problemsOf(links), line = P.groupsOf(raw).flatMap(g => P.linesOf(g.problems, links)).find(l => l.problems.some(p => p.kind === "no-rule" && p.thing.id === t.id));
  const v = T.viewOf(links, P.acknowledge(raw, links, P.ackOf(raw, links, [line.id])), "test", t.id);
  assert.deepStrictEqual(v.problems.filter(x => x.ask === line.id).map(x => [x.acked, x.group]), [[true, "Acknowledged"]]);
});
