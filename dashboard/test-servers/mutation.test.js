// Run with: node --test dashboard/test-servers/mutation.test.js
// Runs mutation.html with the real mutation summary, whose load is swapped for one that returns the
// results built here, stand-ins for the PR's checks, scope and changed lines, and stand-ins for the
// page's elements.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const read = f => fs.readFileSync(path.join(__dirname, f), "utf8");
const inline = read("mutation.html").split("<script>")[1].split("</script>")[0];
const wait = () => new Promise(r => setTimeout(r, 50));

// The PR rust#7 changes line 3 of mpl/src/k.rs. Its run of the MPL's rust code has a mutant that
// survives on line 3 and one on line 9, and mutated the scope given.
const PR = "aws/aws-crypto-tools-rust#7";
const stubs = scope => `
  const art = { created_at: "2026-12-01T00:00:00Z", workflow_run: { id: 1, head_sha: "${"a".repeat(40)}" } };
  const mutant = line => ({ file: "mpl/src/k.rs", line, status: "survived", kind: "replace", description: "d", source_line: "x", function: "f" });
  Checks.summaries.mutation.load = async (lib, source, update) => {
    const parts = [{ art, results: { summary: { scope: "${scope}" }, mutants: [mutant(3), mutant(9)] } }];
    const langs = {};
    for (const i of Checks.implementationsOf(lib).filter(i => i.mutation !== undefined)) langs[i.lang] = { status: "none", why: "not set up" };
    langs.rust = { status: "done", repo: "aws/aws-crypto-tools-rust", scope: "${scope}", parts, counts: Checks.summaries.mutation.tally(parts) };
    const d = { lib, source, loading: false, langs };
    update(d);
    return d;
  };
  Checks.showCi = async () => {};
  Checks.scopeFor = async source => source ? new Set(["MPL|rust"]) : null;
  Checks.prsFor = async () => [{ repo: "aws/aws-crypto-tools-rust", n: 7 }];
  Checks.prChanges = async () => new Map([["mpl/src/k.rs", new Set([3])]]);`;

async function open(scope, query) {
  const els = {};
  const el = id => els[id] || (els[id] = { innerHTML: "", value: "", dataset: {}, on: {},
    addEventListener(type, f) { (this.on[type] ??= []).push(f); } });
  const storage = () => { const m = new Map([["github-dashboard-token", "t"]]); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
  const session = storage();
  const code = read("loader.js") + "\n" + read("../checks.js") + "\nconst Checks = window.Checks;\n" + read("../summaries/mutation.js") + "\n" + stubs(scope) + "\n" + inline;
  new Function("window", "document", "fetch", "location", "localStorage", "sessionStorage", "history", "requestAnimationFrame", code)(
    { parent: { postMessage() {} }, postMessage() {} }, { getElementById: el }, async () => ({ ok: false, status: 404 }),
    { search: query, origin: "http://x" }, storage(), session, { replaceState() {} }, f => setTimeout(f, 0));
  await wait();
  const pickAll = want => els.toggle.on.click.forEach(f => f({ target: { closest: s => s.includes('data-toggle="all"') ? { dataset: { want } } : null } }));
  return { els, pickAll, session };
}

const mutantLines = html => [...html.matchAll(/#L(\d+)"/g)].map(m => +m[1]);

test("a PR whose run mutated only its changed lines has nothing more to show, so its second button is off", async () => {
  const { els } = await open("changed", "?lib=MPL&lang=rust&run=" + encodeURIComponent(PR));
  assert.match(els.toggle.innerHTML, /<button class="off" disabled[^>]*>Everything on this PR<\/button><small>This PR&#39;s mutation run tested only its changed lines<\/small>/);
  assert.deepStrictEqual(mutantLines(els.detail.innerHTML), [3, 9]);
});

test("a PR whose run mutated the whole library shows its changed lines' mutants, or every mutant", async () => {
  const { els, pickAll, session } = await open("full", "?lib=MPL&lang=rust&run=" + encodeURIComponent(PR));
  assert.match(els.toggle.innerHTML, /data-want="" class="on">Only what this PR touches/);
  assert.deepStrictEqual(mutantLines(els.detail.innerHTML), [3]);
  assert.match(els.grid.innerHTML, /<span class="cell v-fail"[^>]*>1 survive/);

  pickAll("1");
  await wait();
  assert.equal(session.getItem("checksAll"), "1");
  assert.match(els.toggle.innerHTML, /data-want="1" class="on">Everything on this PR/);
  assert.deepStrictEqual(mutantLines(els.detail.innerHTML), [3, 9]);
  assert.match(els.grid.innerHTML, /<span class="cell v-zero"[^>]*>0%/);

  pickAll("");
  await wait();
  assert.deepStrictEqual(mutantLines(els.detail.innerHTML), [3]);
});

test("on main there is no toggle and every mutant shows", async () => {
  const { els } = await open("full", "?lib=MPL&lang=rust&run=");
  assert.equal(els.toggle.innerHTML, "");
  assert.deepStrictEqual(mutantLines(els.detail.innerHTML), [3, 9]);
});
