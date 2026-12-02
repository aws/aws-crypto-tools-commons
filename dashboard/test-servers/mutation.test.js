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
  Checks.scopeFor = async source => source ? new Set(["MPL|rust"]) : null;
  Checks.prsFor = async () => [{ repo: "aws/aws-crypto-tools-rust", n: 7 }];
  Checks.prChanges = async () => new Map([["mpl/src/k.rs", new Set([3])]]);`;

async function open(scope, query) {
  const els = {};
  const el = id => els[id] || (els[id] = { innerHTML: "", value: "", dataset: {}, on: {},
    addEventListener(type, f) { (this.on[type] ??= []).push(f); } });
  const storage = () => { const m = new Map([["github-dashboard-token", "t"]]); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
  const session = storage();
  // The window's click listeners, each query the page writes to the address bar, and how often the
  // detail's marked row was scrolled to.
  const winClicks = [], urls = [], scrolls = [];
  const location = { search: query, origin: "http://x", hash: "" };
  const history = { replaceState: (s, t, url) => { urls.push(url); location.search = url.split("#")[0]; } };
  const document = { getElementById: el,
    querySelector: s => s === "#detail tr.sel" && /<tr class="sel">/.test(els.detail.innerHTML) ? { scrollIntoView: o => scrolls.push(o) } : null };
  const code = read("loader.js") + "\n" + read("../checks.js") + "\nconst Checks = window.Checks;\n" + ["../summaries/coverage.js", "../summaries/mutation.js", "../summaries/duvet.js", "../summaries/proofs.js", "../code/tree.js", "../code/pane.js", "../code/lines.js"].map(read).join("\n")
    + "\n" + stubs(scope) + "\n" + inline + "\nwindow.paneCtx = paneCtx;";
  const win = { parent: { postMessage() {} }, postMessage() {} };
  new Function("window", "document", "fetch", "location", "localStorage", "sessionStorage", "history", "requestAnimationFrame", "addEventListener", code)(
    win, document, async () => ({ ok: false, status: 404 }),
    location, storage(), session, history, f => setTimeout(f, 0), (type, f) => { if (type === "click") winClicks.push(f); });
  await wait();
  // A click on the toggle, which then reaches the window, as in a browser.
  const pickAll = want => {
    const e = { target: { closest: s => s.includes('data-toggle="all"') ? { dataset: { want } } : null } };
    els.toggle.on.click.forEach(f => f(e));
    winClicks.forEach(f => f(e));
  };
  return { els, pickAll, session, urls, scrolls, win };
}

const mutantLines = html => [...html.matchAll(/data-line="(\d+)"/g)].map(m => +m[1]);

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

test("a link to a file and line lists that file's mutants with the line's marked, until the reader clicks", async () => {
  // Line 9 is not a line the PR changes, so the link shows everything on the PR without saving that pick.
  const { els, pickAll, session, urls, scrolls } = await open("full", "?lib=MPL&lang=rust&run=" + encodeURIComponent(PR) + "&file=mpl/src/k.rs&line=9");
  await wait();
  assert.match(els.toggle.innerHTML, /data-want="1" class="on">Everything on this PR/);
  assert.equal(session.getItem("checksAll"), null);
  assert.match(els.detail.innerHTML, /<h2>Mutants in this file \(2\)<\/h2>/);
  assert.deepStrictEqual(mutantLines(els.detail.innerHTML), [3, 9]);
  assert.deepStrictEqual([...els.detail.innerHTML.matchAll(/<tr class="sel"><td class="n"><a [^>]*data-line="(\d+)"/g)].map(m => +m[1]), [9]);
  assert.equal(scrolls.length, 1);

  // A click on the toggle goes back to the lists of mutants no test caught, and takes the link out of the address bar.
  pickAll("");
  await wait();
  assert.doesNotMatch(els.detail.innerHTML, /Mutants in this file|class="sel"/);
  assert.match(els.detail.innerHTML, /<h2>Survive \(1\)<\/h2>/);
  assert.doesNotMatch(urls.at(-1), /file=|line=/);
  assert.equal(scrolls.length, 1);
});

test("a link to a file with no mutants says so", async () => {
  const { els } = await open("full", "?lib=MPL&lang=rust&run=&file=mpl/src/other.rs&line=1");
  assert.match(els.detail.innerHTML, /This run made no mutants in mpl\/src\/other\.rs\./);
});

test("a mutant's line and its file's row open the code pane, with the mutant marked on its line", async () => {
  const { els, win } = await open("full", "?lib=MPL&lang=rust&run=");
  const sha = "a".repeat(40);
  assert.match(els.detail.innerHTML, new RegExp(`<td colspan="5" class="path" data-code="mpl/src/k.rs" data-repo="aws/aws-crypto-tools-rust" data-sha="${sha}">`));
  assert.match(els.detail.innerHTML, new RegExp(`<a data-code="mpl/src/k.rs" data-repo="aws/aws-crypto-tools-rust" data-sha="${sha}" data-line="3" data-line-open>3</a>`));
  assert.doesNotMatch(els.detail.innerHTML, /href="https:\/\/github\.com\/[^"]*\/blob\//);
  const marks = win.paneCtx({ file: "mpl/src/k.rs" }).marks;
  assert.deepStrictEqual([...marks.keys()].sort((a, b) => a - b), [3, 9]);
  assert.strictEqual(marks.get(3).mutants[0].status, "survived");
  assert.match(win.CodePane.marksHtml(marks.get(3)), /<i class="m-bad" title="mutant survive: d">M<\/i>/);
});
