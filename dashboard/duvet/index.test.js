// Run with: node --test dashboard/duvet/index.test.js
// Runs the page's "a spec against main" section on its own, with the real checks.js as Checks, and then
// the whole page for its toggle.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const Checks = require("../checks.js");

const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
const section = html.split("// ---------- a spec against main ----------")[1].split("// ---------- the grid ----------")[0];
const specVersusMain = new Function("Checks", section + "\nreturn specVersusMain;")(Checks);

const cell = { state:"part", f:.8, text:"80%", title:"8 of 10 requirements done" };

test("a spec count equal to main's is faded and says so", () => {
  const got = specVersusMain(cell, { n:10, done:8 }, { n:10, done:8 });
  assert.strictEqual(got.same, true);
  assert.strictEqual(got.sub, "same as main");
});

test("a spec with more or fewer requirements done says by how many", () => {
  assert.strictEqual(specVersusMain(cell, { n:10, done:8 }, { n:10, done:6 }).sub, "+2 done");
  assert.strictEqual(specVersusMain(cell, { n:10, done:8 }, { n:10, done:9 }).sub, "−1 done");
  assert.ok(!specVersusMain(cell, { n:10, done:8 }, { n:10, done:6 }).same);
});

test("a spec with a different number of requirements says what main had", () => {
  const got = specVersusMain(cell, { n:10, done:8 }, { n:12, done:8 });
  assert.strictEqual(got.sub, "main: 8 of 12");
  assert.ok(!got.same);
});

test("a spec with no report on main is not faded", () => {
  const got = specVersusMain(cell, { n:10, done:8 }, null);
  assert.strictEqual(got.sub, "not on main");
  assert.ok(!got.same);
});

// Runs the whole page with a stand-in GitHub that knows nothing, and stand-ins for the page's elements.
// query is the page's URL query. Returns the elements, for what the page drew in them.
// columns, when given, are the Duvet summary's columns for every library, in place of what it reads.
async function open(query, columns = null) {
  const read = f => fs.readFileSync(path.join(__dirname, f), "utf8");
  const inline = html.split("<script>")[1].split("</script>")[0];
  const fetch = async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => "" });
  const els = {};
  const node = () => ({ innerHTML: "", value: "", hidden: false, dataset: {}, on: {}, style: { setProperty() {} },
    classList: { add() {}, remove() {}, toggle() {} }, addEventListener(type, f) { (this.on[type] ??= []).push(f); } });
  const storage = () => { const m = new Map([["github-dashboard-token", "t"]]); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
  const doc = { getElementById: id => els[id] || (els[id] = node()), body: node(), querySelector: () => node() };
  els.body = doc.body;
  const stub = columns ? `Checks.summaries.duvet.load = (lib, source, tell) => tell({ lib, source, loading: false, error: null, prs: [], columns: ${JSON.stringify(columns)} });` : "";
  const code = read("../test-servers/loader.js") + "\n" + read("../checks.js") + "\nconst Checks = window.Checks;\n"
    + read("../summaries/duvet.js") + "\n" + read("../summaries/tests.js") + "\n" + stub + "\n" + inline;
  new Function("window", "document", "fetch", "location", "localStorage", "sessionStorage", "history", "requestAnimationFrame", code)(
    { parent: { postMessage() {} }, postMessage() {} }, doc, fetch, { search: query, origin: "http://x" },
    storage(), storage(), { replaceState() {} }, f => setTimeout(f, 0));
  await new Promise(r => setTimeout(r, 50));
  return els;
}
const PR = "?run=" + encodeURIComponent("aws/aws-crypto-tools-rust#7");

test("on a PR, Duvet has the toggle with both buttons, and test reach turns the second off and says why", async () => {
  const duvet = await open(PR);
  assert.match(duvet.msg.innerHTML, /<button data-toggle="all" data-want="1">Everything on this PR<\/button><\/div>/);
  const reach = await open(PR + "&view=reach");
  assert.match(reach.msg.innerHTML, /<button class="off" disabled title="This PR&#39;s CI checked only its changed annotations">Everything on this PR<\/button><small>This PR&#39;s CI checked only its changed annotations<\/small>/);
});

test("on main, Duvet has no toggle", async () => {
  const els = await open("?run=");
  assert.doesNotMatch(els.msg.innerHTML, /all-toggle/);
});

// The MPL's rust duvet report with one spec, whose section ondecrypt has two requirements.
const SPEC = "framework/aws-kms/aws-kms-keyring.md";
const COLUMNS = [{ key: "rust", label: "rust", langs: ["rust"], repo: "aws/aws-crypto-tools-rust", dir: "mpl", state: "done", reach: null,
  ref: "r", run: "u", specs: { [SPEC]: { title: "AWS KMS Keyring", reqs: [
    { sec: "ondecrypt", lvl: "MUST", q: "The keyring MUST fail.", ann: [["C", "mpl/src/k.rs", 3, ""]] },
    { sec: "ondecrypt", lvl: "MUST", q: "It MUST call [KMS](kms.md) Decrypt.", ann: [] }] } } }];
const AT = "?run=&lib=MPL&lang=rust&spec=" + encodeURIComponent(SPEC + "#ondecrypt");

test("?spec= with a quote opens the spec and the requirement, and marks it", async () => {
  const els = await open(AT + "&quote=" + encodeURIComponent("It MUST call KMS Decrypt."), COLUMNS);
  assert.match(els.detail.innerHTML, /<h2>AWS KMS Keyring <small>2 requirements<\/small><\/h2>/);
  assert.match(els.detail.innerHTML, /<tr class="rrow opened hit" data-row="[^"]*It MUST call/);
  assert.match(els.detail.innerHTML, /<tr class="open">/);
  // A click anywhere drops the mark.
  els.body.on.click.forEach(f => f({ target: { closest: () => null } }));
  assert.doesNotMatch(els.detail.innerHTML, /hit/);
});

test("?spec= without a quote marks the section's row", async () => {
  const els = await open(AT, COLUMNS);
  assert.match(els.detail.innerHTML, /<tr class="secrow hit"><th>ondecrypt<\/th>/);
  assert.doesNotMatch(els.detail.innerHTML, /rrow[^"]*hit/);
});

test("?spec= for a spec the library has no report of says so in one line", async () => {
  const els = await open("?run=&lib=MPL&lang=rust&spec=" + encodeURIComponent("framework/gone.md#x"), COLUMNS);
  assert.match(els.msg.innerHTML, /^<div class="note">MPL has no duvet report of framework\/gone.md#x.<\/div>/);
});

// The same report with a reach report: two tests cite the first requirement, one of which misses its
// code, and one test cites the second.
const finding = (quote, state, test, line) => ({ state, tests: [test],
  requirement: { target: "spec/" + SPEC + "#ondecrypt", quote },
  test_annotation: { repository: "aws/aws-crypto-tools-commons", commit: "c1", path: "mpl/T.java", line, end: line },
  implementations: [{ path: "mpl/src/k.rs", line: 3, region: [4, 6] }] });
const REACH = [{ ...COLUMNS[0], reach: { state: "done", mode: "all", repository: "aws/aws-crypto-tools-rust", commit: "r1", findings: [
  finding("It MUST call [KMS](kms.md) Decrypt.", "ok", "T#calls", 20),
  finding("The keyring MUST fail.", "ok", "T#fails", 10),
  finding("The keyring MUST fail.", "never-reaches", "T#failsAgain", 12)] } }];

test("test reach has a row per requirement, the ones not reached first, and no links in the rows", async () => {
  const els = await open("?run=&view=reach&lib=MPL&lang=rust", REACH);
  const h = els.lists.innerHTML;
  assert.match(h, /<h2>Requirements <small>2<\/small><\/h2>/);
  assert.match(h, /<tr><th>Result<\/th><th>Requirement<\/th><\/tr>/);
  const rows = [...h.matchAll(/<tr class="rreq" data-rreq="[^"]*">([\s\S]*?)<\/tr>/g)].map(m => m[1]);
  assert.strictEqual(rows.length, 2);
  assert.match(rows[0], /1 of 2 reached[\s\S]*The keyring MUST fail\.<\/div><div class="dim">aws-kms-keyring · ondecrypt<\/div>/);
  assert.match(rows[1], /reached[\s\S]*It MUST call KMS Decrypt\./);
  assert.doesNotMatch(h, /<a |rtests/);
});

test("an open requirement lists its tests, each with a test and a code link to the code pane", async () => {
  const els = await open("?run=&view=reach&lib=MPL&lang=rust", REACH);
  const key = els.lists.innerHTML.match(/data-rreq="([^"]*)"/)[1].replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  const click = target => els.body.on.click.forEach(f => f({ target }));
  click({ closest: sel => sel === "[data-rreq]" ? { dataset: { rreq: key } } : null });
  const h = els.lists.innerHTML;
  assert.match(h, /<tr class="rreq opened"/);
  assert.match(h, /<code>T#failsAgain<\/code><span class="rres r-fail"[^>]*>not reached<\/span>/);
  assert.match(h, /<a data-code="mpl\/T.java" data-repo="aws\/aws-crypto-tools-commons" data-sha="c1" data-line="12" data-end="12">test<\/a>/);
  assert.match(h, /<a data-code="mpl\/src\/k.rs" data-repo="aws\/aws-crypto-tools-rust" data-sha="r1" data-line="4" data-end="6">code<\/a>/);
  assert.doesNotMatch(h, /github\.com/);
  // A second click closes it.
  click({ closest: sel => sel === "[data-rreq]" ? { dataset: { rreq: key } } : null });
  assert.doesNotMatch(els.lists.innerHTML, /rtests/);
});
