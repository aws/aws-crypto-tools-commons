// Run with: node --test dashboard/change/change.test.js
// Tests how a change's CI data is joined up (links.js), what is wrong with it (problems.js), where each problem
// is, what each kind of thing is related to (things.js), the Ask Kiro prompt (ask.js) and the views (view.js),
// on small changes made by hand.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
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

// A commons test file with one test that cites Q1.
const TEST_FILE = "mpl/test-server/tests/src/test/java/a/MultiKeyringTest.java";
const SOURCE = [
  "package a;",
  "/** The class's tests. */",
  "@KeyringFeature({\"multi\", \"raw-aes\"})",
  "public class MultiKeyringTest implements KeyringContract {",
  "    @KeyringTest(",
  "        name = \"[multi] a keyring must be defined {0}\")",
  "    void mustBeDefined(Mpl mpl) {",
  `        //= spec/${SPEC}#inputs`,
  "        //= type=test",
  `        //# ${Q1}`,
  "    }",
  "    @KeyringTest",
  "    void failsWhenGeneratorFails(Mpl mpl) {",
  `        //= spec/${SPEC}#onencrypt`,
  "        //= type=test",
  `        //# ${Q2}`,
  "    }",
  "}",
].join("\n");
const CONTRACT = ["public interface KeyringContract {", "    @KeyringTest", "    default void encryptsAndDecrypts(Mpl mpl) {", "    }", "}"].join("\n");

const req = (sec, q, ann, lvl = "MUST") => ({ sec, lvl, q, ann });
// The rust report has code for Q1 and Q2, the Dafny one for Q1 only, and neither for Q3.
function inputs(over = {}) {
  const files = over.files || [
    { path: TEST_FILE, status: "added", patch: "@@ -0,0 +1,18 @@\n" + SOURCE.split("\n").map(l => "+" + l).join("\n") },
  ];
  const rustFiles = over.rustFiles || [{ path: "mpl/src/keyring/multi_keyring.rs", status: "modified", patch: "@@ -10,2 +10,3 @@\n line\n+new\n line" }];
  return {
    source: "#101",
    prs: [
      { repo: COMMONS, n: 101, title: "tests", url: "https://github.com/x/101", state: "open", draft: false, mergeableState: "clean", base: "main", head: "t",
        sha: "c1", defaultBranch: "main", waitsOn: null, files, ci: { failed: [], running: 0, total: 3 }, wait: { done: true, waiting: 0, never: "" }, findings: null },
      { repo: RUST, n: 211, title: "rust", url: "https://github.com/x/211", state: "open", draft: false, mergeableState: "clean", base: "main", head: "r",
        sha: "r1", defaultBranch: "main", waitsOn: null, files: rustFiles, ci: { failed: [], running: 0, total: 3 }, wait: { done: true, waiting: 0, never: "" },
        findings: over.findings || [] },
      ...(over.prs || []),
    ],
    stale: over.stale || [],
    codebases: [
      { key: "rust", label: "rust", lib: "MPL", langs: ["rust"], repo: RUST, dir: "mpl", from: "pr", state: "done", ref: "r1",
        specs: { [SPEC]: { title: "Multi-Keyring", reqs: [req("inputs", Q1, [["C", "src/keyring/multi_keyring.rs", 10, ""]]),
          req("onencrypt", Q2, [["C", "src/keyring/multi_keyring.rs", 30, ""]]), req("security", Q3, [], "SHOULD")] } }, reach: over.reach || null },
      { key: `${MPL}|dafny`, label: "dafny", lib: "MPL", langs: ["go", "java"], repo: MPL, dir: "", from: "pr", state: "done", ref: "m1",
        specs: { [SPEC]: { title: "Multi-Keyring", reqs: [req("inputs", over.dafnyQ1 || Q1, [["C", "src/Multi.dfy", 5, ""]]), ...(over.dafnyQ2 === false ? [] : [req("onencrypt", Q2, [])])] } } },
    ],
    runs: { MPL: { state: over.runState || "done", url: "u", repo: COMMONS, sha: "c1", langs: ["(none)", "go", "java", "rust"],
      cases: over.cases || [
        { c: "MultiKeyringTest", n: "[multi] a keyring must be defined", r: [[0, 0, 0, 0, 0], [0, 0, 1, 0, 0], [0, 0, 1, 0, 0], [1, 0, 0, 0, 0]], why: {}, err: {} },
        { c: "MultiKeyringTest", n: "[multi, raw-aes] failsWhenGeneratorFails", r: [[0, 0, 0, 0, 0], [0, 0, 0, 0, 1], [0, 1, 0, 0, 0], [1, 0, 0, 0, 0]],
          why: { "KNOWN BUG go-bug": { go: 1 } }, err: { java: "expected a failure" } },
        { c: "MultiKeyringTest", n: "[multi, raw-aes] encryptsAndDecrypts", r: [[0, 0, 0, 0, 0], [1, 0, 0, 0, 0], [1, 0, 0, 0, 0], [1, 0, 0, 0, 0]], why: {}, err: {} },
      ],
      bugCatalog: { "go-bug": { description: "Go does it wrong." } },
      servers: [{ language: "go", repo: MPL, bugPath: "test-server/mpl/go-v1-server/bug-config.json", bugs: ["go-bug"], unsupported: [] },
        { language: "rust", repo: RUST, bugPath: "mpl/test-server/bug-config.json", bugs: [], unsupported: [] }] } },
    sources: [{ repo: COMMONS, sha: "c1", path: TEST_FILE, text: SOURCE }, { repo: COMMONS, sha: "c1", path: "mpl/test-server/tests/src/test/java/a/KeyringContract.java", text: CONTRACT }],
    fuzz: {}, coverage: over.coverage || {},
  };
}
const ruleOf = (links, q) => links.rules.find(r => r.quote === q);
const testNamed = (links, method) => links.tests.find(t => t.method === method);

// ---------- links.js ----------
test("a test's name comes from its annotation, over lines, else the class's features and the method", () => {
  const ts = L.testsInSource(SOURCE);
  assert.deepStrictEqual(ts.map(t => [t.cls, t.method, t.name, t.line]),
    [["MultiKeyringTest", "mustBeDefined", "[multi] a keyring must be defined {0}", 7], ["MultiKeyringTest", "failsWhenGeneratorFails", "[multi, raw-aes] failsWhenGeneratorFails", 13]]);
  assert.deepStrictEqual(ts[0].rules, [{ target: `spec/${SPEC}#inputs`, quote: Q1 }]);
});

test("methods that share one name pattern are one test, because the report can't tell their runs apart", () => {
  const src = ["class X {", "  @KeyringTest(name = \"[cmc] {0} {1}\")", "  void a(Mpl m) {}", "  @KeyringTest(name = \"[cmc] {0} {1}\")", "  void b(Mpl m) {}", "}"].join("\n");
  assert.deepStrictEqual(L.testsInSource(src).map(t => [t.method, t.label]), [["a, b", "[cmc] a and 1 more"]]);
});

test("a run's name fits its test's pattern without the last argument, and a contract's test under any features", () => {
  assert.ok(L.namesRun("[hierarchical] key store {0} round trip {1}", "[hierarchical] key store discovery round trip"));
  assert.ok(L.namesRun("encryptsAndDecrypts", "[multi, raw-aes] encryptsAndDecrypts"));
  assert.ok(L.namesRun("noCacheRejectsAHit", "noCacheRejectsAHit()"));
  assert.ok(!L.namesRun("[multi] a keyring must be defined {0}", "[multi] another test"));
});

test("each rule joins its code in each report, and the tests that cite it, with each test's result per language", () => {
  const links = L.build(inputs());
  const r = ruleOf(links, Q1);
  assert.deepStrictEqual(Object.keys(r.code).sort(), [`${MPL}|dafny`, "rust"]);
  assert.strictEqual(r.code.rust[0].path, "mpl/src/keyring/multi_keyring.rs");
  const t = testNamed(links, "mustBeDefined");
  assert.deepStrictEqual(r.tests, [t.id]);
  assert.deepStrictEqual(Object.fromEntries(Object.entries(t.results).map(([l, x]) => [l, x.state])), { go: "unsupported", java: "unsupported", rust: "pass" });
  const f = testNamed(links, "failsWhenGeneratorFails");
  assert.deepStrictEqual([f.results.go.state, f.results.go.bugs, f.results.java.state, f.results.java.message], ["bug", ["go-bug"], "fail", "expected a failure"]);
  // The contract's test runs under the class that implements it.
  assert.strictEqual(testNamed(links, "encryptsAndDecrypts").cls, "MultiKeyringTest");
  assert.ok(t.added, "a test in a file the change adds is the change's");
});

test("one rule worded a little differently in two reports is one rule, and a report without it doesn't have it", () => {
  const links = L.build(inputs({ dafnyQ1: Q1.replace(/:$/, ""), dafnyQ2: false }));
  assert.strictEqual(links.rules.filter(r => r.section === "inputs").length, 1);
  assert.deepStrictEqual(ruleOf(links, Q2).inReport, ["rust"]);
});

test("a run whose name left an argument unfilled counts for the languages its name ends with", () => {
  const cases = [{ c: "MultiKeyringTest", n: "[multi] a keyring must be defined go-v1->java-v1 {1}", r: [[1, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]], why: {}, err: {} }];
  const t = testNamed(L.build(inputs({ cases })), "mustBeDefined");
  assert.deepStrictEqual(Object.keys(t.results).sort(), ["go", "java"]);
});

test("a known bug that a PR's bug-config.json puts in is one it adds, and one it takes out is one it fixes", () => {
  const rustFiles = [{ path: "mpl/test-server/bug-config.json", status: "modified", patch: "@@ -1 +1 @@\n-[\"old-bug\"]\n+[\"new-bug\"]" }];
  const links = L.build(inputs({ rustFiles }));
  assert.deepStrictEqual(links.bugs.find(b => b.id === "new-bug").added, [{ pr: `${RUST}#211`, lang: "rust" }]);
  assert.deepStrictEqual(links.bugs.find(b => b.id === "old-bug").removed, [{ pr: `${RUST}#211`, lang: "rust" }]);
});

test("the change is about the rules its tests cite, and every rule of their components", () => {
  const links = L.build(inputs());
  assert.deepStrictEqual([ruleOf(links, Q1).touched, ruleOf(links, Q3).touched, ruleOf(links, Q3).mine], [true, false, true]);
  assert.ok(links.edited.has("MPL|rust") && !links.edited.has("MPL|go"));
});

test("per-test coverage joins each test to the lines it ran, and each line to its tests", () => {
  const coverage = { MPL: { rows: [{ cls: "MultiKeyringTest", name: "[multi] a keyring must be defined", lang: "rust", repo: RUST, sha: "r1", files: { "mpl/src/k.rs": [4, 5] } }] } };
  const links = L.build(inputs({ coverage }));
  const t = testNamed(links, "mustBeDefined");
  assert.deepStrictEqual(t.lines.rust.files, { "mpl/src/k.rs": [4, 5] });
  assert.deepStrictEqual(links.testsOnLine[L.lineId(RUST, "mpl/src/k.rs", 5)], [{ test: t.id, lang: "rust" }]);
});

// ---------- problems.js ----------
const kinds = ps => ps.map(p => p.kind);
test("a rule with no code in a report that has it, and none for a report built from another spec version", () => {
  let ps = P.problemsOf(L.build(inputs()));
  assert.ok(ps.some(p => p.kind === "no-code" && p.codebase === `${MPL}|dafny` && p.thing.id === ruleOf(L.build(inputs()), Q2).id));
  ps = P.problemsOf(L.build(inputs({ dafnyQ2: false })));
  assert.ok(!ps.some(p => p.kind === "no-code" && p.codebase === `${MPL}|dafny` && p.text.includes("OnEncrypt")));
});

test("a rule no test cites, and a rule whose tests don't run in a language that has its code", () => {
  const links = L.build(inputs()), ps = P.problemsOf(links);
  assert.ok(ps.some(p => p.kind === "no-test" && p.thing.id === ruleOf(links, Q3).id && !p.codebase && p.text.startsWith("No test checks")));
  const dafny = ps.find(p => p.kind === "no-test" && p.codebase === `${MPL}|dafny` && p.thing.id === ruleOf(links, Q1).id);
  assert.ok(dafny, "the test is not supported in go and java, so no Dafny test runs the rule");
  assert.ok(!ps.some(p => p.kind === "no-test" && p.codebase === "rust" && p.thing.id === ruleOf(links, Q1).id), "it passes in rust");
});

test("a new test that fails, and a known bug that skips one, are problems", () => {
  const ps = P.problemsOf(L.build(inputs()));
  assert.ok(ps.some(p => p.kind === "fails" && p.langs[0] === "java" && p.text.includes("failsWhenGeneratorFails")));
  assert.ok(ps.some(p => p.kind === "bug" && p.thing.id === "go-bug" && p.langs[0] === "go"));
});

test("a test fails or skips in a language the change doesn't edit: found in existing code", () => {
  const ps = P.problemsOf(L.build(inputs()));
  assert.strictEqual(ps.find(p => p.kind === "fails").group, "existing");
  assert.strictEqual(ps.find(p => p.kind === "bug").group, "existing");
  const rustFails = inputs();
  rustFails.runs.MPL.cases[0].r[3] = [0, 1, 0, 0, 0];
  assert.strictEqual(P.problemsOf(L.build(rustFails)).find(p => p.kind === "fails" && p.langs[0] === "rust").group, "new");
});

test("CI's findings on the change's lines: lines no test runs as one block, branches, mutants, the API", () => {
  const f = (kind, line, more = {}) => ({ kind, file: "mpl/src/keyring/multi_keyring.rs", line, end_line: line, title: kind, ...more });
  const findings = [f("line-not-run", 11), f("line-not-run", 12), f("line-not-run", 20), f("branch-not-taken", 14, { what: "No test makes `x > 1` true." }),
    f("mutant-survived", 15, { evidence: { mutant: { description: "replace > with >=" } } }), f("api-new", 3, { what: "New API: Multi keyring." })];
  const ps = P.problemsOf(L.build(inputs({ findings })));
  assert.deepStrictEqual(ps.filter(p => p.kind === "untested").map(p => p.text).sort(),
    ["No test makes `x > 1` true (multi_keyring.rs line 14)", "No test runs multi_keyring.rs line 20", "No test runs multi_keyring.rs lines 11–12"]);
  assert.ok(ps.some(p => p.kind === "mutant" && p.text.includes("replace > with >=")));
  assert.ok(ps.some(p => p.kind === "review" && p.text === "Review New API: Multi keyring"));
  assert.ok(ps.filter(p => ["untested", "mutant", "review"].includes(p.kind)).every(p => p.group === "new"));
});

test("a test that never reaches its rule's code is a problem; one the check found no code for is not", () => {
  const x = state => ({ state, test_annotation: { repository: COMMONS, commit: "c1", path: TEST_FILE, line: 8 }, requirement: { target: `spec/${SPEC}#inputs`, quote: Q1 } });
  const reach = { state: "done", mode: "changed", findings: [x("never-reaches")] };
  assert.ok(kinds(P.problemsOf(L.build(inputs({ reach })))).includes("reach"));
  assert.ok(!kinds(P.problemsOf(L.build(inputs({ reach: { ...reach, findings: [x("no-region")] } })))).includes("reach"));
});

test("what stops a merge: a draft, conflicts, a PR it waits on, a failed check, and merged PRs in the Override line", () => {
  const i = inputs({ stale: [{ repo: "aws/aws-encryption-sdk", n: 9, merged: true }] });
  Object.assign(i.prs[1], { draft: true, mergeableState: "dirty", waitsOn: { repo: RUST, n: 180 }, ci: { failed: [{ name: "Build" }, { name: "pr-ci-all-required" }], running: 0, total: 5 } });
  const ps = P.problemsOf(L.build(i)).filter(p => p.kind === "merge");
  assert.deepStrictEqual(ps.map(p => p.text).sort(), ["commons#101's Test-Server-Override line names 1 merged PR: ESDK#9", "rust#211 has merge conflicts with main",
    "rust#211 is a draft", "rust#211 waits on rust#180, which isn't merged", "rust#211: the check Build failed"]);
  assert.ok(ps.every(p => p.group === "merge"));
});

test("a spec change: a changed rule with no code yet, and code that still quotes the old text", () => {
  const specPath = "aws-encryption-sdk-specification/framework/multi-keyring.md";
  const i = inputs({ prs: [{ repo: "aws/aws-encryption-sdk-specification", n: 5, title: "spec", url: "u", state: "open", draft: false, mergeableState: "clean", base: "main",
    head: "s", sha: "s1", defaultBranch: "main", waitsOn: null, ci: null, wait: null, findings: null,
    files: [{ path: specPath, status: "modified", patch: `@@ -1,2 +1,2 @@\n-${Q2}\n+${Q3}` }] }] });
  const ps = P.problemsOf(L.build(i)).filter(p => p.kind === "spec");
  assert.ok(ps.some(p => p.text.startsWith("The changed rule “Users SHOULD")), "Q3 is changed and has no code");
  assert.ok(ps.some(p => p.text.includes("still quote the old text") && p.text.includes("If the generator keyring fails")));
  assert.ok(ps.every(p => p.group === "spec"));
});

test("problems of one kind on one component in one language read as one line, and one bug in many languages as one", () => {
  const links = L.build(inputs());
  const lines = P.linesOf(P.problemsOf(links).filter(p => p.codebase === `${MPL}|dafny` && p.kind === "no-test"), links);
  assert.strictEqual(lines.length, 1);
  const twoBugs = P.linesOf([{ kind: "bug", thing: { kind: "bug", id: "b" }, text: "Known bug b skips 1 new test in go", langs: ["go"] },
    { kind: "bug", thing: { kind: "bug", id: "b" }, text: "Known bug b skips 1 new test in net", langs: ["net"] }], links);
  assert.deepStrictEqual(twoBugs.map(x => x.text), ["Known bug b skips 1 new test in go and net"]);
});

test("the first line says ready only with no problem and no CI running", () => {
  const links = L.build(inputs());
  assert.deepStrictEqual(P.verdictOf([], links), { ready: true, text: "Ready to merge" });
  links.prs[1].wait = { done: false, waiting: 2, never: "" };
  assert.deepStrictEqual(P.verdictOf([], links), { ready: false, text: "Not ready yet", sub: "CI is still running on rust#211" });
});

test("while the test server run hasn't finished, no rule is said to have no test that runs", () => {
  const ps = P.problemsOf(L.build(inputs({ runState: "ci" })));
  assert.ok(!ps.some(p => p.kind === "no-test" && p.codebase));
});

// ---------- things.js ----------
test("every kind opens with its relations, and the items that need a look come first", () => {
  const links = L.build(inputs()), ps = P.problemsOf(links);
  const r = ruleOf(links, Q1), t = testNamed(links, "failsWhenGeneratorFails");
  const ids = { change: "#101", component: SPEC, rule: r.id, test: t.id, code: L.lineId(RUST, "mpl/src/keyring/multi_keyring.rs", 10), bug: "go-bug", library: "MPL|go" };
  assert.deepStrictEqual(T.KINDS.map(k => k.id).sort(), Object.keys(ids).sort());
  for (const [kind, id] of Object.entries(ids)) {
    const v = T.viewOf(links, ps, kind, id);
    assert.ok(v && v.title && v.sections.length === T.KIND[kind].relations.length, kind);
  }
  const results = T.viewOf(links, ps, "test", t.id).sections.find(s => s.id === "results").items;
  assert.deepStrictEqual(results.map(i => i.state), ["bad", "warn", "ok"]);
  const code = T.viewOf(links, ps, "rule", ruleOf(links, Q2).id).sections.find(s => s.id === "code").items;
  assert.deepStrictEqual(code.map(i => [i.state, i.text.split(":")[0]]), [["bad", "Dafny (go, java)"], ["ok", "rust"]]);
  // A code line opens the rule whose annotation is above it.
  assert.deepStrictEqual(T.viewOf(links, ps, "code", ids.code).sections.find(s => s.id === "rules").items.map(i => i.open.id), [r.id]);
});

test("a thing's problems are its own, or those inside it", () => {
  const links = L.build(inputs()), ps = P.problemsOf(links);
  const comp = T.viewOf(links, ps, "component", SPEC), go = T.viewOf(links, ps, "library", "MPL|go");
  assert.ok(comp.problems.length && comp.problems.every(p => p.thing.kind !== "change"));
  assert.ok(go.problems.some(p => p.kind === "bug") && go.problems.every(p => p.langs.includes("go")));
});

// ---------- ask.js ----------
test("Ask Kiro's prompt names the problem, its PRs and folders, the steps, and the skill only as help", () => {
  const links = L.build(inputs()), ps = P.problemsOf(links);
  const p = ps.find(x => x.kind === "fails");
  const a = A.askFor({ problem: p }, links, ps, { [COMMONS]: "/w/commons" });
  assert.match(a.prompt, /^Fix this problem with the change #101\./);
  assert.match(a.prompt, /Problem: MultiKeyringTest: .* fails in java/);
  assert.match(a.prompt, /\/w\/commons/);
  assert.match(a.prompt, /\n1\. Read the failure/);
  assert.match(a.prompt, /If you have the test-server-tests skill, use it\./);
  assert.ok(a.prompt.endsWith(A.LAST));
  const t = A.askFor({ kind: "rule", id: ruleOf(links, Q1).id }, links, ps);
  assert.match(t.prompt, /^Fix what is wrong with this rule/);
  assert.doesNotMatch(A.askFor({ problem: { ...p, text: "ghp_" + "a".repeat(30) } }, links, ps).prompt, /ghp_a/);
});

// ---------- view.js ----------
test("the change view says ready or not, then each group with its problems, then the folds", () => {
  const links = L.build(inputs()), ps = P.problemsOf(links);
  const h = V.changeHtml(links, ps, { grid: "<table class=grid></table>" });
  assert.match(h, /✗ Not ready: \d+ problems/);
  assert.ok(h.indexOf("Found in existing code") > 0 && h.indexOf("Found in existing code") < h.indexOf("PRs in this change"));
  assert.match(h, /data-thing="test\|/);
  assert.match(h, /data-fold="grid"/);
  assert.doesNotMatch(h, /Squash and merge all/, "the web page doesn't merge");
  for (const w of [/\bmap\b/i, /\bnode\b/i, /\bedge\b/i, /\blink\b/i, /\bstar\b/i]) assert.doesNotMatch(h.replace(/<[^>]+>/g, " "), w);
  const t = V.thingHtml(T.viewOf(links, ps, "rule", ruleOf(links, Q2).id));
  assert.match(t, /Code in each language/);
  assert.match(t, /data-ask="rule\|/);
});
