// Tests how the Proofs page puts a PR's claims, threats and files next to main's (compare.js).
// Run with: node --test dashboard/proofs/index.test.js
const test = require("node:test");
const assert = require("node:assert");
const V = require("./compare.js");

const place = (path, name) => ({ path, name, first: 1, last: 9 });
const claim = (text, mark, places = [place("esdk/src/a.rs", "f")], threats = []) => ({ area: "A", text, mark, places, threats });

test("a claim is the same as main's when its sentence, result and fns match", () => {
  const main = [claim("x is checked", "proven")];
  assert.deepStrictEqual(V.claimVersus(claim("x is checked", "proven"), main), { same: true, sub: "same as main" });
});

test("a claim that main lacks, or whose result or fns differ, says how", () => {
  const main = [claim("x is checked", "model")];
  assert.deepStrictEqual(V.claimVersus(claim("y is checked", "proven"), main), { same: false, sub: "new" });
  assert.deepStrictEqual(V.claimVersus(claim("x is checked", "proven"), main), { same: false, sub: "main: on a model" });
  assert.deepStrictEqual(V.claimVersus(claim("x is checked", "model", [place("esdk/src/a.rs", "g")]), main),
    { same: false, sub: "main: other fns" });
});

test("main's claims that the PR drops are listed", () => {
  const main = [claim("x", "proven"), claim("y", "assumed", [])];
  assert.deepStrictEqual(V.removedClaims([claim("x", "proven")], main).map(c => c.text), ["y"]);
});

test("a claim or threat touches the PR when it names a file the PR changes", () => {
  const changed = new Map([["esdk/src/a.rs", new Set([3])]]);
  assert.strictEqual(V.claimTouched(claim("x", "proven"), changed), true);
  assert.strictEqual(V.claimTouched(claim("x", "proven", [place("esdk/src/b.rs", "f")]), changed), false);
  assert.strictEqual(V.claimTouched(claim("x", "assumed", []), changed), false);
  assert.strictEqual(V.threatTouched({ claims: [claim("x", "proven")] }, changed), true);
});

test("a threat is compared by its best result and the claims that name it", () => {
  const row = (best, texts) => ({ id: "T1", best, claims: texts.map(t => claim(t, "proven")) });
  const main = [row("proven", ["x"])];
  assert.deepStrictEqual(V.threatVersus(row("proven", ["x"]), main), { same: true, sub: "same as main" });
  assert.deepStrictEqual(V.threatVersus(row(null, []), main), { same: false, sub: "main: proven" });
  assert.deepStrictEqual(V.threatVersus(row("proven", ["x", "y"]), main), { same: false, sub: "main: other claims" });
  assert.deepStrictEqual(V.threatVersus(row(null, []), [row(null, [])].map(r => ({ ...r, id: "T2" }))), { same: false, sub: "new" });
  assert.deepStrictEqual(V.threatVersus({ id: "T2", best: "proven", claims: [] }, [{ id: "T2", best: null, claims: [] }]),
    { same: false, sub: "main: not proven" });
});

test("a file is the same as main's when every kind's line count matches, a missing kind counting 0", () => {
  const main = [{ path: "esdk/src/a.rs", counts: { proven: 3, unverified: 0 } }];
  assert.deepStrictEqual(V.fileVersus({ path: "esdk/src/a.rs", counts: { proven: 3 } }, main), { same: true, main: main[0].counts });
  assert.strictEqual(V.fileVersus({ path: "esdk/src/a.rs", counts: { proven: 4 } }, main).same, false);
  assert.deepStrictEqual(V.fileVersus({ path: "esdk/src/b.rs", counts: {} }, main), { same: false, main: null });
});

test("split keeps what keep says, or everything when all is set, and counts the rest", () => {
  assert.deepStrictEqual(V.split([1, 2, 3], n => n > 1, false), { shown: [2, 3], hidden: 1 });
  assert.deepStrictEqual(V.split([1, 2, 3], n => n > 1, true), { shown: [1, 2, 3], hidden: 0 });
});
