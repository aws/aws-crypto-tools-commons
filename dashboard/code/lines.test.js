// Run with: node --test dashboard/code/lines.test.js
// Tests the parts of one line's column in the code pane that need no browser: reading per-test coverage,
// splitting test names, finding a line's blame, and the column's rows for hand-made marks.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const C = require("../checks.js");
const L = require("./lines.js");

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
  const state = { server: L.indexJsonl(jsonl), local: { none: "no per-test data for local tests on this commit" }, findings: [], blame: [] };
  const rows = L.rows(c, 2, state);
  assert.deepStrictEqual(rows.map(r => r[0]), ["This PR", "Test server tests", "Local tests", "Times run", "Branch sides", "Mutants", "Duvet", "Proofs", "PR finding", "Last change"]);
  for (const [label, v] of rows) assert.ok(v.replace(/<[^>]+>/g, "").trim(), `${label} has words`);
  const text = Object.fromEntries(rows.map(([k, v]) => [k, v.replace(/<[^>]+>/g, "")]));
  assert.match(text["Test server tests"], /^2 test server tests/);
  assert.strictEqual(text["Times run"], "the test server ran it 7 times · local tests 0 times");
  assert.strictEqual(text["Branch sides"], "1 of 2 taken");
  assert.match(text.Mutants, /caught replace \+ with -/);
  assert.match(text.Duvet, /a duvet test never runs this code: r1 MUST/);
  // A line nothing knows about still says so in each row, and the PR's rows go away off a PR.
  const empty = L.rows({ ...c, onPr: false, proofs: false, cov: null }, 9, { ...state, server: { none: "no test server run to read" } });
  assert.deepStrictEqual(empty.map(r => r[0]), ["Test server tests", "Local tests", "Times run", "Branch sides", "Mutants", "Duvet", "Last change"]);
  for (const [label, v] of empty) assert.ok(v.replace(/<[^>]+>/g, "").trim(), `${label} has words`);
});
