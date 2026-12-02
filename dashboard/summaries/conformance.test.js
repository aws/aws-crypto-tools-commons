// Tests the Smithy conformance cells and the rows and columns of its page's grid.
// Run with: node --test dashboard/summaries/conformance.test.js
const test = require("node:test");
const assert = require("node:assert");
const S = require("./conformance.js");

const crate = (name, result, open = []) => ({ crate: name, result, open, run: null, at: null });

test("every crate passing with no open finding passes", () => {
  const c = S.cells({ crates: { rust: [crate("esdk", "PASS")] } }, "rust").conformance;
  assert.strictEqual(c.state, "pass");
  assert.strictEqual(c.text, "pass");
  assert.strictEqual(c.title, "esdk: pass");
});

test("a failing crate, or one with an open finding, fails the cell", () => {
  const data = { crates: { rust: [crate("esdk", "PASS", [{ id: "E1", message: "x" }]), crate("prim", "FAIL"), crate("mpl", "PASS")] } };
  const c = S.cells(data, "rust").conformance;
  assert.strictEqual(c.state, "fail");
  assert.strictEqual(c.text, "2 of 3 fail");
  assert.strictEqual(c.title, "esdk: fail, 1 open finding\nprim: fail\nmpl: pass");
});

test("a report with no result line can't be read, unless another crate fails", () => {
  assert.deepStrictEqual(S.cells({ crates: { rust: [crate("esdk", "PASS"), crate("mpl", null)] } }, "rust").conformance,
    { state: "err", text: "couldn't read", title: "esdk: pass\nmpl: couldn't read" });
  assert.strictEqual(S.cells({ crates: { rust: [crate("prim", "FAIL"), crate("mpl", null)] } }, "rust").conformance.state, "fail");
});

test("a crate's cell in the detail uses the grid's words", () => {
  assert.deepStrictEqual(S.crateCell(crate("esdk", "PASS")), { state: "pass", text: "pass", title: "esdk: pass" });
  assert.deepStrictEqual(S.crateCell(crate("esdk", "PASS", [{ id: "E1", message: "x" }])),
    { state: "fail", text: "fail", title: "esdk: fail, 1 open finding" });
  assert.deepStrictEqual(S.crateCell(crate("prim", "FAIL")), { state: "fail", text: "fail", title: "prim: fail" });
});

test("loading, no report, a failed read, and code with no check", () => {
  assert.deepStrictEqual(S.cells({ crates: { rust: null } }, "rust").conformance, { state: "load", text: "" });
  assert.deepStrictEqual(S.cells({ crates: { rust: [] } }, "rust").conformance, { state: "none", text: "", title: "not set up" });
  assert.deepStrictEqual(S.cells({ error: "GitHub 500", crates: { rust: [] } }, "rust").conformance,
    { state: "err", text: "couldn't read", title: "GitHub 500" });
  assert.deepStrictEqual(S.cells({ crates: { rust: [] } }, "go").conformance, { state: "na", text: "—", title: "doesn't apply" });
});

test("the CI run comes from either kind of artifact", () => {
  assert.strictEqual(S.runUrl("o/r", { workflow_run: { id: 7 } }), "https://github.com/o/r/actions/runs/7");
  assert.strictEqual(S.runUrl("o/r", { run: 8 }), "https://github.com/o/r/actions/runs/8");
  assert.strictEqual(S.runUrl("o/r", {}), null);
});

test("the grid leaves out libraries with no conformance check", () => {
  assert.deepStrictEqual(S.gridOf(null).libs, ["ESDK", "MPL", "Primitives"]);
  assert.deepStrictEqual(S.gridOf(null, "DB-ESDK").libs, []);
  const pr = S.gridOf(new Set(["MPL|rust", "DB-ESDK|java"]));
  assert.deepStrictEqual(pr.libs, ["MPL"]);
  assert.deepStrictEqual(pr.langs, ["rust"]);
  assert.deepStrictEqual(S.gridOf(new Set(["MPL|java-native"])).langs, ["java-native"]);
});
