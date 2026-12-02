// Run with: node --test dashboard/all-checks/facts.test.js
// Tests facts.js, then runs index.html with stand-in summaries, a stand-in GitHub and stand-ins for the
// page's elements.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("./facts.js");

// A summary whose cells are given by hand: cells[lang][row].
const fake = cells => ({ cells: (data, lang) => (data.ready ? cells[lang] || {} : {}) });
const summaries = cells => Object.fromEntries(F.SUMMARIES.map(id => [id, fake(cells)]));
const ready = Object.fromEntries(F.SUMMARIES.map(id => [id, { ready: true }]));
const na = { state: "na", text: "—" };

// ---------- facts.js ----------
test("a library's block leaves out a row that applies to none of its code", () => {
  const rows = lib => F.rowsOf(lib).map(r => r.id);
  assert.ok(rows("ESDK").includes("proofs") && rows("ESDK").includes("conformance"));
  assert.ok(!rows("DB-ESDK").includes("proofs") && !rows("DB-ESDK").includes("conformance"));
  assert.ok(!rows("Primitives").includes("duvet") && !rows("Primitives").includes("reach"));
  assert.ok(rows("S3EC").includes("tests"));
});

test("a language the library has no code in is empty, and a summary that has not answered is loading", () => {
  const s = summaries({ rust: { tests: { state: "pass", text: "9 passed" } } });
  const row = F.ROWS.find(r => r.id === "tests");
  assert.deepStrictEqual(F.cellOf(s, ready, "DB-ESDK", "c", row), { state: "empty" });
  assert.strictEqual(F.cellOf(s, {}, "DB-ESDK", "rust", row).state, "load");
  assert.strictEqual(F.cellOf(s, ready, "DB-ESDK", "rust", row).text, "9 passed");
});

test("the newest check run of each name counts, and the PR's line says how many failed", () => {
  const run = (id, name, status, conclusion) => ({ id, name, status, conclusion });
  const ci = F.ciOf([run(1, "Build", "completed", "failure"), run(2, "Build", "completed", "success"), run(3, "Lint", "completed", "failure"),
    run(4, "Fuzz", "in_progress", null)]);
  assert.deepStrictEqual([ci.failed.map(c => c.name), ci.running, ci.total], [["Lint"], 1, 3]);
  assert.deepStrictEqual(F.ciLine([{ name: "rust#1", ci }]), { good: false, text: "✗ 1 check failed", sub: "", title: "rust#1: Lint" });
  assert.deepStrictEqual(F.ciLine([{ name: "commons#2", ci: F.ciOf([]) }, { name: "rust#1", ci }]).sub, "in 1 PR");
  assert.strictEqual(F.ciLine([{ name: "rust#1", ci: F.ciOf([run(1, "Build", "completed", "success")]) }]).text, "✓ All 1 checks pass");
});

// ---------- the page ----------
const read = f => fs.readFileSync(path.join(__dirname, f), "utf8");
const html = read("index.html");
const inline = html.split("<script>")[1].split("</script>")[0];
// The stand-in summaries replace ../summaries/*.js: every language gets the cells given here.
const SUMMARY_STUB = cells => `for (const id of ${JSON.stringify(F.SUMMARIES)}) Checks.summaries[id] = {
  load: async () => ({ ready: true }), cells: (data, lang) => (${JSON.stringify(cells)}[lang] || {}) };`;

async function open(cells, query = "", replies = {}) {
  const posted = [];
  const fetch = async url => {
    const reply = replies[url.replace("https://api.github.com/", "")];
    return { ok: reply !== undefined, status: reply === undefined ? 404 : 200, json: async () => structuredClone(reply), text: async () => JSON.stringify(reply) || "" };
  };
  const els = {};
  const el = id => els[id] || (els[id] = { innerHTML: "", value: "", on: {}, addEventListener(type, f) { this.on[type] = f; } });
  const storage = () => { const m = new Map([["github-dashboard-token", "t"]]); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
  const win = { parent: null, postMessage: () => {} };
  win.parent = { postMessage: msg => posted.push(msg) };
  // checks.js and facts.js put their names on window, which is a plain object here.
  const code = read("../test-servers/loader.js") + "\n" + read("../checks.js") + "\nconst Checks = window.Checks;\n" + SUMMARY_STUB(cells)
    + "\n" + read("facts.js") + "\nconst AllChecks = window.AllChecks;\n" + inline;
  new Function("window", "document", "fetch", "location", "localStorage", "sessionStorage", "history", "requestAnimationFrame", code)(
    win, { getElementById: el }, fetch, { search: query, origin: "http://x" }, storage(), storage(), { replaceState() {} }, f => setTimeout(f, 0));
  await new Promise(r => setTimeout(r, 50));
  const click = (matches) => els.body.on.click({ target: { closest: s => matches[s] ? { dataset: matches[s] } : null } });
  return { els, posted, click };
}

test("the grid shows each summary's cell, and no row for a check that applies to none of a library's languages", async () => {
  const { els } = await open({ rust: { tests: { state: "pass", text: "1,294 passed" }, proofs: { state: "part", f: 0.07, text: "7%" } },
    java: { tests: { state: "fail", text: "3 failed" }, proofs: na } }, "?lib=MPL");
  const body = els.body.innerHTML;
  assert.match(body, /<span class="cell v-pass">1,294 passed<\/span>/);
  assert.match(body, /<span class="cell v-fail">3 failed<\/span>/);
  assert.match(body, />Proofs</);
  const db = await open({ rust: { tests: { state: "pass", text: "9 passed" }, proofs: na } }, "?lib=DB-ESDK");
  assert.doesNotMatch(db.els.body.innerHTML, />Proofs</);
});

test("a click on a cell opens that check's page for its library and language", async () => {
  const { posted, click } = await open({ rust: { lines: { state: "part", f: 0.5, text: "50%" } } }, "?lib=MPL");
  click({ "[data-open]": { open: "line-coverage", lib: "MPL", lang: "rust" } });
  assert.deepStrictEqual(posted, [{ type: "open-check", section: "line-coverage", params: { lib: "MPL", lang: "rust" } }]);
});

test("a PR's page starts with a line about its CI checks", async () => {
  const sha = "a".repeat(40);
  const { els } = await open({}, "?lib=MPL&run=" + encodeURIComponent("aws/aws-crypto-tools-rust#7"), {
    "repos/aws/aws-crypto-tools-rust/pulls/7": { html_url: "https://github.com/x/pull/7", title: "feat: k", head: { sha }, body: "" },
    "repos/aws/aws-crypto-tools-rust/pulls/7/files?per_page=100&page=1": [{ filename: "mpl/src/k.rs" }],
    [`repos/aws/aws-crypto-tools-rust/commits/${sha}/check-runs?per_page=100&page=1`]: { check_runs: [
      { id: 1, name: "Build", status: "completed", conclusion: "failure" }, { id: 2, name: "Lint", status: "completed", conclusion: "success" }] },
  });
  await new Promise(r => setTimeout(r, 50));
  assert.match(els.body.innerHTML, /<div class="status bad" title="aws-crypto-tools-rust#7: Build">✗ 1 check failed/);
  // The PR changes only mpl/, so only the MPL's rust code shows.
  assert.match(els.body.innerHTML, /<thead><tr><th><\/th><th>rust<\/th><\/tr><\/thead>/);
  assert.match(els.from.innerHTML, /aws-crypto-tools-rust#7<\/a>/);
});
