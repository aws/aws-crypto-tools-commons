// Tests the Proofs cells: the share of shipped fn lines Verus checks, per native Rust crate.
// Run with: node --test dashboard/summaries/proofs.test.js
const test = require("node:test");
const assert = require("node:assert");
const P = require("./proofs.js");

const status = {
  crates: [{ name: "esdk", lines_checked: 120, lines_shipped: 480, fns_checked: 35, fns_shipped: 654 },
    { name: "prim", lines_checked: 50, lines_shipped: 50, fns_checked: 9, fns_shipped: 9 }],
  counts: [{ name: "esdk", runs: [{ label: "esdk", verified: 40, errors: 0 }] },
    { name: "prim", runs: [{ label: "prim", verified: 9, errors: 0 }, { label: "prim-sha", verified: 2, errors: 3 }] }],
};
const data = (lib, extra = {}) => ({ lib, loading: false, error: null, status, ...extra });

test("a crate's cell is the share of its shipped fn lines Verus checks", () => {
  const c = P.cells(data("ESDK"), "rust").proofs;
  assert.strictEqual(c.state, "part");
  assert.strictEqual(c.text, "25%");
  assert.strictEqual(c.sub, "35 of 654 fns");
  assert.strictEqual(c.title, "120 of 480 fn lines checked in esdk/src\n0 proven · 0 no panic only · 0 trusted · 0 not checked");
});

test("the tooltip counts each kind of shipped line and each claim mark with the page's words", () => {
  const s = { ...status,
    files: [{ path: "esdk/src/a.rs", counts: { proven: 100, no_panic: 20, trusted: 5, unverified: 355, ghost: 9 } },
      { path: "prim/src/b.rs", counts: { proven: 50 } }],
    claims: [{ mark: "proven", places: [{ path: "esdk/src/a.rs" }] }, { mark: "model", places: [{ path: "verification/m.rs" }] },
      { mark: "proven", places: [{ path: "prim/src/b.rs" }] }, { mark: "assumed", places: [] }] };
  assert.strictEqual(P.cells(data("ESDK", { status: s }), "rust").proofs.title,
    "120 of 480 fn lines checked in esdk/src\n100 proven · 20 no panic only · 5 trusted · 355 not checked\n"
    + "claims: 1 proven · 1 on a model · 1 assumed");
});

test("a share is whole percent rounded down", () => {
  const s = { ...status, crates: [{ name: "esdk", lines_checked: 479, lines_shipped: 480, fns_checked: 1, fns_shipped: 2 }] };
  assert.strictEqual(P.cells(data("ESDK", { status: s }), "rust").proofs.text, "99%");
});

test("a Verus run with errors fails the cell", () => {
  const c = P.cells(data("Primitives"), "rust").proofs;
  assert.strictEqual(c.state, "fail");
  assert.strictEqual(c.text, "3 errors");
  assert.strictEqual(c.sub, "9 of 9 fns");
});

test("a crate whose runs couldn't be read is couldn't read", () => {
  const s = { ...status, counts: [{ name: "esdk", unavailable: "verus not installed" }] };
  assert.deepStrictEqual(P.cells(data("ESDK", { status: s }), "rust").proofs,
    { state: "err", text: "couldn't read", title: "verus not installed" });
});

test("no file, or no crate in it, is not set up", () => {
  const none = { state: "none", text: "", title: "not set up" };
  assert.deepStrictEqual(P.cells(data("ESDK", { status: null }), "rust").proofs, none);
  assert.deepStrictEqual(P.cells(data("MPL"), "rust").proofs, none);
});

test("every language but native Rust doesn't apply, and a missing one is empty", () => {
  assert.deepStrictEqual(P.cells(data("ESDK"), "rust-cpp").proofs, { state: "na", text: "—", title: "doesn't apply" });
  assert.deepStrictEqual(P.cells(data("MPL"), "java-native").proofs, { state: "na", text: "—", title: "doesn't apply" });
  assert.deepStrictEqual(P.cells(data("DB-ESDK"), "rust").proofs, { state: "na", text: "—", title: "doesn't apply" });
  assert.deepStrictEqual(P.cells(data("S3EC"), "rust").proofs, { state: "empty" });
});

test("loading and a failed load", () => {
  assert.deepStrictEqual(P.cells(data("ESDK", { loading: true, status: null }), "rust").proofs, { state: "load", text: "" });
  assert.deepStrictEqual(P.cells(data("ESDK", { status: null, error: "GitHub 500" }), "rust").proofs,
    { state: "err", text: "couldn't read", title: "GitHub 500" });
});
