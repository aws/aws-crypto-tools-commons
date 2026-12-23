// Run with: node --test dashboard/change/cases.test.js
// Tests, on a small transition map made by hand: how a test's cases are found from its run names, the map and the
// run files (cases.js), the story and state machine of one case, the grid of every case, how a test's and a case's
// pages show them (things.js), and how read.js reads the maps and run files from a stand-in GitHub.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const L = require("./links.js");
const P = require("./problems.js");
const T = require("./things.js");
const Cases = require("./cases.js");
const R = require("./read.js");

const COMMONS = "aws/aws-crypto-tools-commons";
const FILE = "mpl/test-server/tests/src/test/java/a/CmcTransitionTest.java";
const SOURCE = [
  "public class CmcTransitionTest {",
  "    static List<CellCase> puts() {",
  "        return cells(Set.of(\"put\"));",
  "    }",
  "    static List<CellCase> hits() {",
  "        return cells(Set.of(\"hit\"));",
  "    }",
  "    @KeyringTest(name = \"[cmc] {0} {1}\", inputs = \"puts\")",
  "    void putCreatesAnEntry(Mpl mpl, TestClock clock, CellCase cell) {",
  "        //= spec/framework/cryptographic-materials-cache.md#put-cache-entry",
  "        //= type=test",
  "        //# The CMC MUST create a new cache entry for the specified cache ID.",
  "        check(mpl, clock, cell);",
  "    }",
  "    @KeyringTest(name = \"[cmc] {0} {1}\", inputs = \"hits\")",
  "    void getReturnsAnEntry(Mpl mpl, TestClock clock, CellCase cell) {",
  "        //= spec/framework/local-cryptographic-materials-cache.md#get-cache-entry",
  "        //= type=test",
  "        //# The local CMC MUST NOT return any _TTL-expired_ entry.",
  "        check(mpl, clock, cell);",
  "    }",
  "}"].join("\n");

const PUT = { op: "put", key: "a", expiry: "fresh", expect: ["put"], text: "put a, expires in an hour" };
const GET = { op: "get", key: "a", expect: ["hit"], text: "get a" };
// A cache whose key starts with no entry; a put gives it a fresh entry, and a get of a fresh entry hits.
const MAP = { schema: 1, component: "LocalCmc", operations: ["get", "put"], states: ["no entry", "fresh entry"], cells: [
  { id: "no entry | put", state: "no entry", operation: "put", rules: [{ id: "put", text: "PutCacheEntry stores the entry" }], path: [], call: PUT },
  { id: "fresh entry | get", state: "fresh entry", operation: "get", rules: [{ id: "hit", text: "fresh entry: hit" }], path: [PUT], call: GET },
] };
// The run files of the get's case: rust's cache missed, so no order fits; go's cache hit.
const runFile = (lang, result, passed) => ({ schema: 1, testClass: "a.CmcTransitionTest", test: "SynchronizedLocalCmc.1", language: `${lang}-v1`, component: "LocalCmc",
  mode: "fixed", fixedCell: "fresh entry | get", passed,
  rules: [{ id: "put", text: "PutCacheEntry stores the entry", target: "", quote: "" },
    { id: "hit", text: "fresh entry: hit", target: "spec/framework/local-cryptographic-materials-cache.md#get-cache-entry", quote: "- The local CMC MUST return the entry." }],
  calls: [{ id: "0.0", op: "Put", input: { identifier: "a" }, result: "null", error: false }, { id: "0.1", op: "Get", input: { identifier: "a" }, result, error: false }],
  order: [{ call: "0.0", rule: "put", cell: "no entry | put", after: {} }], failure: passed ? null : { message: "no order fits\nmore", rejected: [{ call: "0.1", rule: "hit" }] } });
const STATEFUL = (() => {
  const runs = [], rules = {};
  for (const [lang, result, passed] of [["rust", "miss", false], ["go", "Entry[put=fixed put 0, creationTime=1]", true]]) {
    const f = runFile(lang, result, passed);
    runs.push(Cases.compactRun(f, lang));
    Cases.rulesOf(f, rules);
  }
  return { maps: { SynchronizedLocalCmc: MAP }, rules, runs, groups: { CmcTransitionTest: Cases.groupsOf(SOURCE) } };
})();

function linksOf(stateful = { MPL: STATEFUL }) {
  const pr = { repo: COMMONS, n: 9, title: "t9", url: `https://github.com/${COMMONS}/pull/9`, state: "open", draft: false, mergeableState: "clean", base: "main", head: "h9", sha: "s9", defaultBranch: "main",
    waitsOn: null, ci: { failed: [], running: 0, total: 1 }, wait: { done: true, waiting: 0, never: "" }, findings: null,
    files: [{ path: FILE, status: "added", patch: `@@ -0,0 +1,${SOURCE.split("\n").length} @@\n` + SOURCE.split("\n").map(l => "+" + l).join("\n") }] };
  const cs = [
    { c: "CmcTransitionTest", n: "[cmc] SynchronizedLocalCmc, no entry: put", r: [[1, 0, 0, 0, 0], [1, 0, 0, 0, 0]], why: {}, err: {} },
    { c: "CmcTransitionTest", n: "[cmc] SynchronizedLocalCmc, fresh entry: get", r: [[1, 0, 0, 0, 0], [0, 1, 0, 0, 0]], why: {}, err: { rust: "cell \"fresh entry | get\": no order of its calls fits the model." } }];
  return L.build({ source: "#9", stale: [], sources: [{ repo: COMMONS, sha: "s9", path: FILE, text: SOURCE }], fuzz: {}, coverage: {}, prs: [pr], codebases: [],
    runs: { MPL: { state: "done", url: "u", repo: COMMONS, sha: "s9", langs: ["go", "rust"], bugCatalog: {}, servers: [], cases: cs } }, stateful });
}
const theTest = links => links.tests.find(t => t.cls === "CmcTransitionTest");

test("groupsOf: each test method's cases are the cells whose spec requirement its picker names, with the quote it cites", () => {
  assert.deepStrictEqual(Cases.groupsOf(SOURCE), [
    { method: "putCreatesAnEntry", rules: ["put"], quote: "The CMC MUST create a new cache entry for the specified cache ID." },
    { method: "getReturnsAnEntry", rules: ["hit"], quote: "The local CMC MUST NOT return any _TTL-expired_ entry." }]);
  assert.deepStrictEqual(Cases.groupsOf("class X { @KeyringTest void a() {} }"), []);
});

test("casesOf: a run name is its cache's cell; a fixed run file is its cache's by its test name, not its model's", () => {
  const links = linksOf(), cs = Cases.casesOf(theTest(links), links);
  assert.deepStrictEqual(cs.map(c => [c.component, c.cell.id, c.state, c.group.method]),
    [["SynchronizedLocalCmc", "no entry | put", "ok", "putCreatesAnEntry"], ["SynchronizedLocalCmc", "fresh entry | get", "bad", "getReturnsAnEntry"]]);
  assert.strictEqual(cs[1].langs.rust.run.calls[1].result, "miss");
  // A change with no maps has no cases, and its test's page is as before.
  const plain = linksOf({});
  assert.strictEqual(Cases.casesOf(theTest(plain), plain), null);
  assert.ok(T.viewOf(plain, P.problemsOf(plain), "test", theTest(plain).id).sections.some(s => s.id === "inputs"));
});

test("a case's story: the steps with the key's state, the call, the model and its spec quote, each language's answer, the lit state machine and the real calls", () => {
  const links = linksOf(), c = Cases.casesOf(theTest(links), links)[1];
  const [steps, call, model, langs, machine, code] = Cases.storyOf(c, links);
  assert.deepStrictEqual(steps.children.map(s => [s.text, s.sub]), [["1. put a, expires in an hour", "the key was: no entry"]]);
  assert.strictEqual(call.text, "The call: get a");
  assert.strictEqual(call.sub, "the key is: fresh entry");
  assert.strictEqual(model.text, "The model says: fresh entry: hit");
  assert.strictEqual(model.sub, "the spec: “The local CMC MUST return the entry.”");
  assert.deepStrictEqual(langs.children.map(x => [x.state, x.text]), [["bad", "rust: fails; the call returned miss"], ["ok", "go: passes; the call returned the entry"]]);
  assert.deepStrictEqual(machine.machine, { states: ["a new cache", "fresh entry", "the model expects: fresh entry: hit"], calls: ["put a, expires in an hour", "get a"], mark: "fail" });
  assert.match(code.code, /cache\.putCacheEntry\("a", expires in an hour\);\s+\/\/ PutCacheEntry stores the entry\.\ncache\.getCacheEntry\("a"\);\s+\/\/ the call this case checks: fresh entry: hit\./);
  // A model rule with no spec quote shows the one its test method cites, in plain words.
  const put = Cases.casesOf(theTest(links), links)[0];
  assert.strictEqual(Cases.storyOf(put, links)[2].sub, "the spec: “The CMC MUST create a new cache entry for the specified cache ID.”");
  assert.strictEqual(Cases.plainQuote("- The key _is_ [within the grace interval](#x) now."), "The key is within the grace interval now.");
});

test("the state machine draws each state and call, and lights the case's call in its result's color", () => {
  const svg = Cases.machineSvg({ states: ["a new cache", "fresh entry", "where it goes"], calls: ["put a", "get a"], mark: "fail" });
  assert.strictEqual((svg.match(/<g class="state/g) || []).length, 3);
  assert.strictEqual((svg.match(/<g class="arrow/g) || []).length, 2);
  assert.match(svg, /<g class="arrow lit fail"><path [^>]*marker-end="url\(#cm-fail\)"\/><text[^>]*>get a<\/text>/);
  assert.match(svg, /<g class="state end fail">/);
});

test("a test with cases starts with the failing case's story, then a grid per cache whose cells open each case", () => {
  const links = linksOf(), t = theTest(links), v = T.viewOf(links, P.problemsOf(links), "test", t.id);
  assert.deepStrictEqual(v.sections.slice(0, 2).map(s => [s.id, s.name]), [["story", "What fails"], ["cases", "Every case"]]);
  assert.ok(!v.sections.some(s => s.id === "inputs"));
  const story = v.sections[0].shown[0];
  assert.strictEqual(story.text, "SynchronizedLocalCmc: get a, when the key is fresh entry");
  assert.strictEqual(story.sub, "it checks “The local CMC MUST NOT return any TTL-expired entry.”");
  assert.deepStrictEqual(story.open, { kind: "case", id: `${t.id}#SynchronizedLocalCmc#fresh entry | get` });
  const grid = v.sections[1].shown[0].children[0].grid;
  assert.deepStrictEqual(grid.cols, ["get", "put"]);
  assert.deepStrictEqual(grid.rows.map(r => [r.name, r.cells.map(c => c.text)]), [["no entry", ["–", "passes"]], ["fresh entry", ["fails in rust", "–"]]]);
  assert.deepStrictEqual(grid.rows[1].cells[0].open, story.open);
  // Its code shows the case's own calls, not the helper the test method calls.
  const code = v.sections.find(s => s.id === "source").shown[0];
  assert.match(code.code, /cache\.getCacheEntry\("a"\);/);
});

test("a case's page says what its test checks, then its story, and links back to its test", () => {
  const links = linksOf(), t = theTest(links), v = T.viewOf(links, P.problemsOf(links), "case", `${t.id}#SynchronizedLocalCmc#fresh entry | get`);
  assert.strictEqual(v.title, "SynchronizedLocalCmc: get a, when the key is fresh entry");
  assert.deepStrictEqual(v.sections.map(s => s.id), ["checks", "story", "test"]);
  assert.strictEqual(v.sections[0].shown[0].text, "The local CMC MUST NOT return any TTL-expired entry.");
  assert.strictEqual(v.sections[1].shown.length, 6);
  assert.deepStrictEqual(v.sections[2].shown[0].open, { kind: "test", id: t.id });
  assert.strictEqual(T.viewOf(links, [], "case", `${t.id}#SynchronizedLocalCmc#no such | get`), null);
});

test("read.js statefulOf: reads the fixed run files of the run's reports and each cache's map at the run's commit", async () => {
  const zip = { entries: [
    { name: "mpl/test-server/tests/build/test-results/stateful-runs/rust-v1/CmcTransitionTest.SynchronizedLocalCmc.1.fixed.json", json: runFile("rust", "miss", false) },
    { name: "mpl/test-server/tests/build/test-results/stateful-runs/rust-v1/CmcStatefulTest.x.parallel.json", json: { ...runFile("rust", "miss", false), mode: "parallel" } },
    { name: "mpl/test-server/tests/build/test-results/TEST-a.xml", json: null }] };
  const asked = [];
  Object.assign(global, {
    reportArtifacts: async (repo, id, product) => (asked.push(`artifacts ${repo} ${id} ${product}`), [{ id: 5, name: "mpl-test-server-reports" }]),
    cachedArtifact: async (repo, art, progress, parse) => parse(zip, zip.entries),
    zipText: async (z, e) => JSON.stringify(e.json),
    ghRaw: async (repo, path, sha) => (asked.push(`raw ${repo} ${path} ${sha}`), JSON.stringify(MAP)) });
  try {
    const out = await R.statefulOf("mpl", { repo: COMMONS, databaseId: 7, headSha: "abc" }, [{ path: FILE, text: SOURCE }]);
    assert.deepStrictEqual(out.runs.map(r => [r.lang, r.component, r.cell, r.passed]), [["rust", "SynchronizedLocalCmc", "fresh entry | get", false]]);
    assert.deepStrictEqual(Object.keys(out.maps), ["SynchronizedLocalCmc"]);
    assert.deepStrictEqual(asked, [`artifacts ${COMMONS} 7 mpl`, `raw ${COMMONS} mpl/test-server/tests/src/test/resources/transition-maps/SynchronizedLocalCmc.json abc`]);
    assert.strictEqual(out.rules.SynchronizedLocalCmc.hit.quote, "- The local CMC MUST return the entry.");
    assert.deepStrictEqual(out.groups.CmcTransitionTest.map(g => g.method), ["putCreatesAnEntry", "getReturnsAnEntry"]);
  } finally { for (const k of ["reportArtifacts", "cachedArtifact", "zipText", "ghRaw"]) delete global[k]; }
});
