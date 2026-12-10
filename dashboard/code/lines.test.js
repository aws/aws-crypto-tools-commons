// Run with: node --test dashboard/code/lines.test.js
// Tests the parts of one line's column in the code pane that need no browser: reading per-test coverage,
// splitting test names, finding a line's blame, and the column's rows for hand-made marks.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const C = require("../checks.js");
const L = require("./lines.js");

// The words of some HTML, without its tags. It strips again until nothing changes, so a tag inside
// another tag can't come back together.
const wordsOf = html => { let s = html, was; do { was = s; s = s.replace(/<[^>]+>/g, ""); } while (s !== was); return s; };

const jsonl = [
  { test: "a.b.AwsKmsKeyringTest#the KMS client must be provided rust-v1", source: "test-server", status: "passed", files: { "mpl/src/k.rs": [1, 2] } },
  { test: "a.b.RawAesKeyringTest#wraps a key rust-v1", source: "test-server", status: "failed", files: { "mpl/src/k.rs": [2], "mpl/src/o.rs": [5] } },
].map(x => JSON.stringify(x)).join("\n") + "\n";

test("per-test coverage is indexed by file and line", () => {
  const index = L.indexJsonl(jsonl);
  assert.strictEqual(index.tests.length, 2);
  assert.deepStrictEqual(L.testsOn(index, "mpl/src/k.rs", 2).map(t => t.status), ["passed", "failed"]);
  assert.deepStrictEqual(L.testsOn(index, "mpl/src/k.rs", 3), []);
  assert.deepStrictEqual(L.testsOn(index, "mpl/src/nope.rs", 1), []);
  // Two artifacts' indexes as one: the second one's tests keep their own lines.
  const both = L.merge([L.indexJsonl(jsonl), L.indexJsonl(jsonl)]);
  assert.deepStrictEqual(both.files.get("mpl/src/o.rs").get(5), [1, 3]);
});

test("a test's name splits into its class, its words and the pair it ran on", () => {
  assert.deepStrictEqual(L.splitTest("aws.cryptography.mpl.testserver.tests.AwsKmsKeyringTest#the KMS client must be provided rust-v1"),
    { group: "AwsKmsKeyringTest", words: "the KMS client must be provided", pair: "rust-v1" });
  assert.deepStrictEqual(L.splitTest("x.T#Decrypt request rust-dafny-v1").pair, "rust-dafny-v1");
  assert.deepStrictEqual(L.splitTest("aws_kms::tests::encrypt"), { group: "aws_kms::tests", words: "encrypt", pair: "" });
  assert.deepStrictEqual(L.splitTest("plain"), { group: "", words: "plain", pair: "" });
});

test("a line's blame is the range that holds it", () => {
  const ranges = [{ startingLine: 1, endingLine: 9, commit: { oid: "a" } }, { startingLine: 10, endingLine: 10, commit: { oid: "b" } }];
  assert.strictEqual(L.blameAt(ranges, 10).commit.oid, "b");
  assert.strictEqual(L.blameAt(ranges, 4).commit.oid, "a");
  assert.strictEqual(L.blameAt(ranges, 11), null);
});

test("every row of a line's column has words", () => {
  const impl = C.implementationOf("MPL", "rust");
  const marks = new Map([[2, { server: true, local: false, run: true, br: [1, 2], notes: [{ line: 2, kind: "C", text: "framework/k.md#s: r1 MUST" }],
    mutants: [], allMutants: [{ line: 2, status: "killed", description: "replace + with -" }], reach: false, reachWhy: "r1 MUST", proof: "proven" }]]);
  const cov = { server: new Map([[2, 7]]), local: new Map([[2, 0]]) };
  const c = { file: "mpl/src/k.rs", impl, marks, cov, changed: new Set([2]), onPr: true, proofs: true };
  const state = { server: L.indexJsonl(jsonl), local: { none: "no per-test data for local tests on this commit" },
    fuzz: { none: "no per-case data for fuzz runs yet" }, findings: [], blame: [] };
  const rows = L.rows(c, 2, state);
  assert.deepStrictEqual(rows.map(r => r[0]), ["This PR", "Test server tests", "Local tests", "Fuzz cases", "Mutants", "Duvet", "Proofs", "Times run", "Branch sides", "PR finding", "Last change"]);
  for (const [label, v] of rows) assert.ok(wordsOf(v).trim(), `${label} has words`);
  const text = Object.fromEntries(rows.map(([k, v]) => [k, wordsOf(v)]));
  assert.match(text["Test server tests"], /^2 test server tests/);
  assert.strictEqual(text["Fuzz cases"], "no data");
  assert.strictEqual(text["Times run"], "test server 7 times");
  assert.strictEqual(text["Branch sides"], "1 of 2 taken");
  assert.match(text.Mutants, /caught replace \+ with -/);
  assert.match(text.Duvet, /a duvet test never runs this code: r1 MUST/);
  // A line nothing knows about still says so in each row. The PR's rows go away off a PR, and the
  // coverage rows go away for a file coverage has no data for.
  const empty = L.rows({ ...c, onPr: false, proofs: false, cov: null }, 9, { ...state, server: { none: "no test server run to read" } });
  assert.deepStrictEqual(empty.map(r => r[0]), ["Test server tests", "Local tests", "Fuzz cases", "Mutants", "Duvet", "Last change"]);
  for (const [label, v] of empty) assert.ok(wordsOf(v).trim(), `${label} has words`);
});

test("a line marked from its branch sides says the per-test data can't name its tests", () => {
  const impl = C.implementationOf("MPL", "rust");
  const marks = new Map([[5, { server: true, local: false, run: true, br: [1, 2], fromSides: { server: 417, local: 0 }, notes: [], mutants: [], allMutants: [] }]]);
  const c = { file: "mpl/src/k.rs", impl, marks, cov: { server: new Map([[2, 7]]), local: new Map() }, onPr: false };
  const text = Object.fromEntries(L.rows(c, 5, { server: L.indexJsonl(jsonl), local: L.indexJsonl("") }).map(([k, v]) => [k, wordsOf(v)]));
  assert.strictEqual(text["Test server tests"], "ran it; which tests is unknown");
  assert.strictEqual(text["Local tests"], "unknown");
  assert.strictEqual(text["Times run"], "its branch sides: test server 417 times");
});

// The ↗ links of a line's column, each as the section and params it gives Checks.openCheck.
const linksOf = html => [...html.matchAll(/<a class="go" data-go-section="([^"]+)"([^>]*)>/g)].map(([, section, attrs]) => ({
  section, ...Object.fromEntries([...attrs.matchAll(/data-go-(\w+)="([^"]*)"/g)].map(([, k, v]) => [k, v.replace(/&#39;/g, "'").replace(/&quot;/g, '"')])),
}));

test("each part of a line's column links to its check page at that line", () => {
  const impl = C.implementationOf("MPL", "rust");
  const marks = new Map([[2, { br: [1, 2], notes: [{ line: 2, kind: "C", text: "framework/k.md#ondecrypt: r1 MUST" }], mutants: [], allMutants: [{ status: "survived", description: "x" }], proof: "proven" }]]);
  const c = { repo: "aws/aws-crypto-tools-rust", file: "mpl/src/k.rs", impl, marks, cov: { server: new Map([[2, 1]]), local: new Map() }, proofs: true };
  const local = L.indexJsonl(JSON.stringify({ test: "aws_kms::tests::encrypt", status: "passed", files: { "mpl/src/k.rs": [2] } }));
  const rows = L.rows(c, 2, { server: L.indexJsonl(jsonl), local, blame: [] });
  const by = Object.fromEntries(rows.map(([label, v, link]) => [label, { label: linksOf(link || ""), value: linksOf(v), html: v }]));
  const line = { lib: "MPL", lang: "rust", file: "mpl/src/k.rs", line: "2" };
  assert.deepStrictEqual(by["Times run"].label, [{ section: "line-coverage", ...line }]);
  assert.deepStrictEqual(by["Branch sides"].label, [{ section: "branch-coverage", ...line }]);
  assert.deepStrictEqual(by.Mutants.label, [{ section: "mutation", ...line }]);
  assert.deepStrictEqual(by.Proofs.label, [{ section: "proofs", ...line }]);
  assert.deepStrictEqual(by["Test server tests"].label, [{ section: "test-servers", lib: "MPL", lang: "rust" }]);
  assert.deepStrictEqual(by["Test server tests"].value.map(x => x.test).sort(),
    ["a.b.AwsKmsKeyringTest#the KMS client must be provided rust-v1", "a.b.RawAesKeyringTest#wraps a key rust-v1"]);
  assert.deepStrictEqual(by.Duvet.value, [{ section: "duvet", lib: "MPL", lang: "rust", spec: "framework/k.md#ondecrypt", quote: "r1 MUST" }]);
  // A local test has no page, so it searches the code for its function.
  assert.match(by["Local tests"].html, /href="https:\/\/github\.com\/search\?type=code&amp;q=repo%3Aaws%2Faws-crypto-tools-rust%20%22fn%20encrypt%22"/);
  // Without coverage, the rows about coverage are left out.
  const bare = L.rows({ ...c, cov: null }, 2, {}).map(([label]) => label);
  assert.ok(!bare.includes("Times run") && !bare.includes("Branch sides"));
});

test("a link's data-go- attributes are the params of the page it opens", () => {
  assert.deepStrictEqual(L.paramsOf({ dataset: { goSection: "proofs", goFile: "a.rs", goLine: "4", goLib: "MPL", other: "x" } }), { file: "a.rs", line: "4", lib: "MPL" });
  assert.deepStrictEqual(L.specOf("framework/k.md#s: the key MUST: be set"), { spec: "framework/k.md#s", quote: "the key MUST: be set" });
  assert.deepStrictEqual(L.specOf("framework/k.md#s"), { spec: "framework/k.md#s" });
});

// ---------- a file's or folder's cell ----------
const text = wordsOf;
const entry = (f, server, local, more = {}) => ({ f, cov: { server: new Map(server), local: new Map(local), branchLines: new Map(more.br || []) },
  allMutants: more.mutants || [], notes: more.notes || [], reach: more.reach || [], proof: more.proof || null });

test("lines join into ranges", () => {
  assert.deepStrictEqual(L.ranges([9, 3, 4, 5]), [[3, 5], [9, 9]]);
  assert.deepStrictEqual(L.ranges([]), []);
});

test("the tests over a file count the lines of it each ran, only the changed ones on a PR", () => {
  const index = L.indexJsonl(jsonl);
  const x = { entry: entry("mpl/src/k.rs", [[1, 1], [2, 2], [3, 0]], []), changed: new Set([2]) };
  assert.deepStrictEqual(L.testsOver(index, [x], false).map(t => [t.status, t.lines]), [["passed", 2], ["failed", 1]]);
  assert.deepStrictEqual(L.testsOver(index, [x], true).map(t => t.lines), [1, 1]);
});

test("every row of a cell's column has words", () => {
  const impl = C.implementationOf("MPL", "rust");
  const x = { entry: entry("mpl/src/k.rs", [[1, 1], [2, 2], [3, 0], [4, 0]], [[3, 1]], {
    br: [[2, [1, 2]]], mutants: [{ line: 2, status: "killed", description: "a" }, { line: 3, status: "survived", description: "b" }],
    notes: [{ line: 1, kind: "C", text: "framework/k.md#s: r1 MUST", done: false }],
    reach: [{ ok: false, quote: "r1 MUST", tests: ["t1"], line: 3, end: 4 }],
    proof: { counts: { proven: 2, unverified: 3 }, fns: [{ name: "f", kind: "proven", first: 1, last: 2 }] } }), changed: null };
  const c = { repo: "aws/aws-crypto-tools-rust", sha: "s", impl, files: [x], only: false };
  const state = { server: L.indexJsonl(jsonl), local: { none: "no per-test data for local tests on this commit" } };
  const of = col => Object.fromEntries(L.cellRows({ ...c, col }, state).map(([k, v]) => [k, text(v)]));
  for (const col of ["tests", "local", "lines", "branches", "mutants", "duvet", "reach", "proofs"]) {
    const rows = L.cellRows({ ...c, col }, state);
    assert.ok(rows.length, col);
    for (const [label, v] of rows) assert.ok(text(v).trim(), `${col}: ${label} has words`);
  }
  assert.match(of("tests")["Test server tests"], /^2 test server tests/);
  assert.match(of("tests")["Lines no test server test runs"], /^2 of 4 lines.*lines 3–4/);
  assert.strictEqual(of("local")["Local tests"], "no data");
  assert.match(of("lines")["Lines no test runs"], /^1 of 4 lines.*line 4/);
  assert.match(of("branches")["Lines with a branch side not taken"], /1 of 2 branch sides not taken.*line 2 · 1 of 2 taken/);
  assert.match(of("mutants").Mutants, /^1 caught · 1 survive\s*survives b/);
  assert.match(of("duvet")["Requirements cited here"], /0 of 1 requirement done\s*not done framework/);
  assert.match(of("reach")["Test annotations"], /not reached r1 MUST · not run by t1 · lines 3–4/);
  assert.strictEqual(of("proofs")["Fn lines Verus checks"], "2 of 5 shipped fn lines");
  // A file no test server test runs says none.
  const dark = { ...c, col: "tests", files: [{ entry: entry("mpl/src/k.rs", [[1, 0]], [[1, 1]]), changed: null }] };
  assert.strictEqual(text(L.cellRows(dark, state)[0][1]), "none");
  assert.strictEqual(text(L.cellRows(dark, { server: { none: "no per-test data" } })[0][1]), "none");
  // On a PR, only its changed lines count.
  const pr = Object.fromEntries(L.cellRows({ ...c, col: "lines", only: true, files: [{ ...x, changed: new Set([4]) }] }, state).map(([k, v]) => [k, text(v)]));
  assert.match(pr["Changed lines no test runs"], /^1 of 1 changed lines/);
});

test("a folder's cell links each range to its file", () => {
  const impl = C.implementationOf("MPL", "rust");
  const files = [{ entry: entry("mpl/src/a.rs", [[1, 0]], []), changed: null }, { entry: entry("mpl/src/b.rs", [[5, 0], [6, 0]], []), changed: null }];
  const [[, v]] = L.cellRows({ repo: "r/x", sha: "s", impl, files, dir: "mpl/src", col: "lines" });
  assert.match(text(v), /^3 of 3 lines\s*a\.rs 1\s*b\.rs 5–6/);
  assert.match(v, /data-code="mpl\/src\/b\.rs"[^>]*data-line="5" data-end="6" data-cell-col="lines"/);
});

test("a line's column maps it to every fuzz case, mutant killer and duvet test that touches it", () => {
  const impl = C.implementationOf("MPL", "rust");
  const junit = "[engine:junit-jupiter]/[class:a.b.AwsKmsKeyringTest]/[test-template:clientMustBeProvided(a.b.Mpl)]/[test-template-invocation:#1]";
  const server = L.indexJsonl([
    { test: "a.b.AwsKmsKeyringTest#the KMS client must be provided rust-v1", junit_id: junit, source: "test-server", status: "passed", files: { "mpl/src/k.rs": [2] } },
    { test: "fuzz#case 7", source: "fuzz", status: "passed", files: { "mpl/src/k.rs": [2] } },
  ].map(x => JSON.stringify(x)).join("\n"));
  const fuzz = L.indexJsonl([
    { test: "a.b.FuzzTest#random keyring case 7 rust-v1", source: "fuzz", status: "passed", fuzz: { seed: 9, value: { frame: 84 } }, files: { "mpl/src/k.rs": [2] } },
    { test: "a.b.KeyringTest#not a fuzz case rust-v1", source: "test-server", status: "passed", files: { "mpl/src/k.rs": [2] } },
    // A regular test the fuzz run reran: source "fuzz", but it ran no random example.
    { test: "a.b.FuzzTest#encrypts and decrypts rust-v1", source: "fuzz", status: "passed", files: { "mpl/src/k.rs": [2] } },
  ].map(x => JSON.stringify(x)).join("\n"));
  const marks = new Map([[2, { notes: [{ line: 2, kind: "C", text: "framework/k.md#s: r1 MUST", tests: [{ f: "mpl/tests/k_test.rs", line: 40 }, { f: "mpl/build/test-server-duvet/mpl.java", line: 82 }] },
    { line: 2, kind: "C", text: "framework/k.md#s: r2 MUST", tests: [] }], mutants: [],
  allMutants: [{ line: 2, status: "killed", description: "replace != with ==", killed_by: junit },
    { line: 2, status: "killed", description: "delete !", killed_by: "aws-crypto-mpl::test_k::builder_works" },
    { line: 2, status: "killed", description: "replace || with &&", killed_by: ["[engine:junit-jupiter]/[class:a.b.OtherTest]/[method:checks()]"] },
    { line: 2, status: "survived", description: "replace > with >=" }] }]]);
  const c = { repo: "aws/aws-crypto-tools-rust", sha: "abc", file: "mpl/src/k.rs", impl, marks, cov: null };
  const rows = Object.fromEntries(L.rows(c, 2, { server, local: L.indexJsonl(""), fuzz, blame: [] }).map(([k, v]) => [k, v]));
  // The test server row leaves out fuzz cases, and the fuzz row lists only them, with the value it ran.
  assert.match(text(rows["Test server tests"]), /^1 test server test/);
  assert.match(text(rows["Fuzz cases"]), /^1 fuzz case\s*FuzzTest\s*random keyring case 7 rust-v1 \{&quot;frame&quot;:84\}/);
  // A caught mutant names the test that caught it, by its name on Test servers when the per-test data
  // has its JUnit id, by its class and method when it doesn't, and a local test by its function.
  const mut = text(rows.Mutants);
  assert.match(mut, /caught replace != with == · caught by AwsKmsKeyringTest: the KMS client must be provided/);
  assert.match(mut, /caught delete ! · caught by builder_works/);
  assert.match(mut, /caught replace \|\| with &amp;&amp; · caught by OtherTest: checks/);
  assert.match(mut, /survives replace &gt; with &gt;=$/);
  assert.deepStrictEqual(linksOf(rows.Mutants).filter(x => x.test).map(x => x.test), ["a.b.AwsKmsKeyringTest#the KMS client must be provided rust-v1"]);
  assert.match(rows.Mutants, /search\?type=code&amp;q=repo%3Aaws%2Faws-crypto-tools-rust%20%22fn%20builder_works%22/);
  // A code annotation lists the tests that cite the same requirement: a test file opens there, and a test
  // server test, whose annotation is in a generated file, opens the requirement on Duvet.
  assert.match(text(rows.Duvet), /r1 MUST↗2 tests cite it:1 test server test↗k_test\.rs line 40/);
  assert.match(rows.Duvet, /data-code="mpl\/tests\/k_test\.rs" data-repo="aws\/aws-crypto-tools-rust" data-sha="abc" data-line="40"/);
  assert.match(text(rows.Duvet), /r2 MUST↗no test cites this requirement/);
  // Without per-case data the fuzz row says so.
  const bare = Object.fromEntries(L.rows(c, 2, { server, fuzz: { none: "no per-case data for fuzz runs yet" } }));
  assert.strictEqual(text(bare["Fuzz cases"]), "no data");
  assert.match(bare["Fuzz cases"], /title="no per-case data for fuzz runs yet"/);
});

test("the code pane's legend names only the marks in the file", () => {
  const Pane = require("./pane.js");
  const marks = new Map([[1, { server: true, local: false, run: true, mutants: [], notes: [] }], [2, { run: false, br: [0, 2], mutants: [], notes: [] }]]);
  const used = Pane.marksUsed(marks, false);
  assert.deepStrictEqual([...used].sort(), ["br", "none", "srv"]);
  assert.strictEqual(text(Pane.legendHtml({ used, changed: false, findings: false })), "Sthe test server runs it●no test runs it◐branch side not taken");
  assert.strictEqual(Pane.legendHtml({ used: new Set(), changed: false, findings: false }), "");
});
