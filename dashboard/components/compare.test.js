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

test("Go's branch cell says no check, since its coverage counts no branches", () => {
  const go = { server: new Map([["a.go", lines([[1, 1]])]]), local: null, serverBranches: new Map() };
  const cells = Compare.coverageCells({ lang: "go" }, go, { files: ["a.go"], what: "a.go" }, { phase: "done" });
  assert.strictEqual(cells.lines.text, "100%");
  assert.strictEqual(cells.branches.state, "none");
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
