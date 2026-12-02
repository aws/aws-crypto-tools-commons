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

// Runs the whole page with a stand-in GitHub that knows nothing, and stand-ins for the page's elements.
// query is the page's URL query. Returns the elements and a click on an element with the given data-
// attributes inside the grid.
async function open(query) {
  const fs = require("node:fs");
  const path = require("node:path");
  const read = f => fs.readFileSync(path.join(__dirname, f), "utf8");
  const inline = read("index.html").split("<script>")[1].split("</script>")[0];
  const fetch = async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => "" });
  const els = {};
  const node = () => ({ innerHTML: "", value: "", hidden: false, dataset: {}, on: {}, style: { setProperty() {}, removeProperty() {} },
    classList: { add() {}, remove() {}, toggle() {} }, addEventListener(type, f) { (this.on[type] ??= []).push(f); } });
  const storage = () => { const m = new Map([["github-dashboard-token", "t"]]); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
  const doc = { getElementById: id => els[id] || (els[id] = node()), body: node(), querySelector: () => node(), querySelectorAll: () => [] };
  const win = { parent: { postMessage() {} }, postMessage() {} };
  const code = read("../test-servers/loader.js") + "\n" + read("../checks.js") + "\nconst Checks = window.Checks;\n"
    + read("../summaries/proofs.js") + "\n" + read("compare.js") + "\nconst ProofsCompare = window.ProofsCompare;\n" + inline;
  new Function("window", "document", "fetch", "location", "localStorage", "sessionStorage", "history", "requestAnimationFrame", "addEventListener", "module", code)(
    win, doc, fetch, { search: query, origin: "http://x" }, storage(), storage(), { replaceState() {} }, f => setTimeout(f, 0), () => {}, undefined);
  await new Promise(r => setTimeout(r, 50));
  // The toggle is in the grid, so closest finds #grid too.
  const click = dataset => els.left.on.click.forEach(f => f({ target: { closest: s => s.includes("data-toggle") ? { dataset } : s === "#grid" ? {} : null } }));
  return { els, click };
}

test("on a PR, the toggle is above the grid and a click on its buttons switches it", async () => {
  const { els, click } = await open("?run=" + encodeURIComponent("aws/aws-crypto-tools-rust#7"));
  assert.match(els.grid.innerHTML, /^<div class="all-toggle"><button data-toggle="all" data-want="" class="on">/);
  click({ want: "1" });
  assert.match(els.grid.innerHTML, /data-want="1" class="on">Everything on this PR/);
  click({ want: "" });
  assert.match(els.grid.innerHTML, /data-want="" class="on">Only what this PR touches/);
});

test("on main, Proofs has no toggle", async () => {
  const { els } = await open("?run=");
  assert.doesNotMatch(els.grid.innerHTML, /all-toggle/);
});
