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
const { settled } = require("../testing.js");
// The page open() opened last, which wait() waits on.
let last = {};
const wait = () => settled(last);

// The PR rust#7 changes line 3 of mpl/src/k.rs. Its run of the MPL's rust code has a mutant that
// survives on line 3 and one on line 9, and mutated the scope given.
const PR = "aws/aws-crypto-tools-rust#7";
// more: fields that replace the run's results.json fields, as JS source.
const stubs = (scope, more = "{}") => `
  const art = { created_at: "2026-12-01T00:00:00Z", workflow_run: { id: 1, head_sha: "${"a".repeat(40)}" } };
  const mutant = line => ({ file: "mpl/src/k.rs", line, status: "survived", kind: "replace", description: "d", source_line: "x", function: "f" });
  Checks.summaries.mutation.load = async (lib, source, update) => {
    const parts = [{ art, results: { summary: { scope: "${scope}" }, mutants: [mutant(3), mutant(9)], ...${more} } }];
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

// The components.json that the page reads for its tables of every language. across is more stubs, as JS
// source, like the K keyring's results that ACROSS gives.
const CONFIG = { components: [{ id: "k", name: "K keyring", implementations: ["go", "net", "java"].map(lang => ({ lib: "MPL", lang, mutation: ["m"] })) }] };
async function open(scope, query, more, across = "") {
  const els = {};
  last = els;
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
  const code = read("loader.js") + "\n" + read("../checks.js") + "\nconst Checks = window.Checks;\n" + ["../summaries/coverage.js", "../summaries/mutation.js", "../components/compare.js", "../summaries/duvet.js", "../summaries/proofs.js", "../code/tree.js", "../code/pane.js", "../code/lines.js"].map(read).join("\n")
    + "\n" + stubs(scope, more) + "\n" + across + "\n" + inline + "\nwindow.paneCtx = paneCtx;";
  const win = { parent: { postMessage() {} }, postMessage() {} };
  const fetch = async url => String(url).endsWith("/components.json") ? { ok: true, json: async () => CONFIG } : { ok: false, status: 404 };
  new Function("window", "document", "fetch", "location", "localStorage", "sessionStorage", "history", "requestAnimationFrame", "addEventListener", code)(
    win, document, fetch,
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
  assert.match(els.toggle.innerHTML, /<button class="off" disabled[^>]*>All code<\/button><small>This PR&#39;s mutation run tested only its changed lines<\/small>/);
  assert.deepStrictEqual(mutantLines(els.detail.innerHTML), [3, 9]);
});

test("a PR whose run mutated the whole library shows its changed lines' mutants, or every mutant", async () => {
  const { els, pickAll, session } = await open("full", "?lib=MPL&lang=rust&run=" + encodeURIComponent(PR));
  assert.match(els.toggle.innerHTML, /data-want="" class="on">Changed in this PR/);
  assert.deepStrictEqual(mutantLines(els.detail.innerHTML), [3]);
  assert.match(els.grid.innerHTML, /<span class="cell v-fail"[^>]*>1 survive/);

  pickAll("1");
  await wait();
  assert.equal(session.getItem("checksAll"), "1");
  assert.match(els.toggle.innerHTML, /data-want="1" class="on">All code/);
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
  assert.match(els.toggle.innerHTML, /data-want="1" class="on">All code/);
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
  assert.match(els.detail.innerHTML, new RegExp(`<td colspan="4" class="path" data-code="mpl/src/k.rs" data-repo="aws/aws-crypto-tools-rust" data-sha="${sha}">`));
  assert.match(els.detail.innerHTML, new RegExp(`<a data-code="mpl/src/k.rs" data-repo="aws/aws-crypto-tools-rust" data-sha="${sha}" data-line="3" data-line-open>3</a>`));
  assert.doesNotMatch(els.detail.innerHTML, /href="https:\/\/github\.com\/[^"]*\/blob\//);
  const marks = win.paneCtx({ file: "mpl/src/k.rs" }).marks;
  assert.deepStrictEqual([...marks.keys()].sort((a, b) => a - b), [3, 9]);
  assert.strictEqual(marks.get(3).mutants[0].status, "survived");
  assert.match(win.CodePane.marksHtml(marks.get(3)), /<i class="m-bad" title="mutant survive: d">M<\/i>/);
});

// The run's two mutants, both not caught: line 3 has a reason with a note, line 9 has none. One entry is stale.
const REASONS = `{
  mutants: [{ ...mutant(3), reason: "Cannot fail", note: "Line 1 already rejects it." }, { ...mutant(9), status: "not_covered" }],
  reasons: { name: "AWS KMS keyring", list: [{ title: "Cannot fail", why: "An earlier check rules it out." }, { title: "Unused", why: "w" }],
    stale: [{ file: "mpl/src/k.rs", line: 5, change: "c", method: "m", reason: "Cannot fail", now: "caught" }] },
  sources: { "mpl/src/k.rs": "generated" } }`;
const reasonRows = html => [...html.matchAll(/<tr class="reason"( data-reason="[^"]*")?><td><span class="tw">(.?)<\/span>([^<]*)<\/td><td>[^<]*<\/td><td class="n">(\d+)/g)]
  .map(m => [m[3], +m[4], m[2], !!m[1]]);
const click = (els, closest) => els.detail.on.click.forEach(f => f({ target: { closest }, preventDefault() {} }));
const clickReason = (els, key) => click(els, s => s === "tr[data-reason]" ? { dataset: { reason: key } } : null);

test("a run with reasons lists its not caught mutants by reason, and No reason yet always shows", async () => {
  const { els } = await open("full", "?lib=MPL&lang=rust&run=", REASONS);
  assert.match(els.detail.innerHTML, /AWS KMS keyring: 2 mutants/);
  assert.match(els.detail.innerHTML, /<h2>Not caught: 2<\/h2>/);
  // The reason with no mutant left doesn't show; its entries are stale.
  assert.deepStrictEqual(reasonRows(els.detail.innerHTML),
    [["No reason yet", 1, "▸", true], ["Cannot fail", 1, "▸", true], ["Listed, but now caught or gone", 1, "▸", true]]);
  assert.doesNotMatch(els.detail.innerHTML, /Survive \(|data-line=/);
});

test("a click on a reason shows its mutants with their notes and code pane links, and a second click hides them", async () => {
  const { els } = await open("full", "?lib=MPL&lang=rust&run=", REASONS);
  clickReason(els, "reason:Cannot fail");
  assert.deepStrictEqual(reasonRows(els.detail.innerHTML).map(r => r[2]), ["▸", "▾", "▸"]);
  assert.deepStrictEqual(mutantLines(els.detail.innerHTML), [3]);
  assert.match(els.detail.innerHTML, /<th>Note<\/th>/);
  assert.match(els.detail.innerHTML, /<td>Line 1 already rejects it\.<\/td>/);
  assert.match(els.detail.innerHTML, /<a data-code="mpl\/src\/k.rs" data-repo="aws\/aws-crypto-tools-rust" data-sha="a{40}" data-line="3" data-line-open>3<\/a>/);

  // No reason yet is the first row, so its mutant comes first.
  clickReason(els, "none:");
  assert.deepStrictEqual(mutantLines(els.detail.innerHTML), [9, 3]);
  clickReason(els, "reason:Cannot fail");
  clickReason(els, "none:");
  assert.deepStrictEqual(mutantLines(els.detail.innerHTML), []);
});

test("a link from the Components page opens its reason, with every mutant of the PR's run", async () => {
  // The PR changes only line 3, and line 9's mutant has no reason yet.
  const { els, session } = await open("full", "?lib=MPL&lang=rust&reason=No%20reason%20yet&run=" + encodeURIComponent(PR), REASONS);
  assert.deepStrictEqual(reasonRows(els.detail.innerHTML).map(r => r[2]), ["▾", "▸", "▸"]);
  assert.deepStrictEqual(mutantLines(els.detail.innerHTML), [9]);
  assert.equal(session.getItem("checksAll"), null);
  const other = await open("full", "?lib=MPL&lang=rust&reason=Cannot%20fail&run=" + encodeURIComponent(PR), REASONS);
  assert.deepStrictEqual(mutantLines(other.els.detail.innerHTML), [3]);
});

test("a stale entry still caught links to its line", async () => {
  const { els } = await open("full", "?lib=MPL&lang=rust&run=", REASONS);
  clickReason(els, "stale:");
  assert.deepStrictEqual(mutantLines(els.detail.innerHTML), [5]);
  assert.match(els.detail.innerHTML, /<span class="cell v-pass"[^>]*>caught/);
});

test("No reason yet shows 0, with nothing to open, when every not caught mutant has a reason", async () => {
  const { els } = await open("full", "?lib=MPL&lang=rust&run=", REASONS.replace('{ ...mutant(9), status: "not_covered" }', '{ ...mutant(9), reason: "Unused" }'));
  assert.deepStrictEqual(reasonRows(els.detail.innerHTML)[0], ["No reason yet", 0, "", false]);
});

test("the Reason and Mutants heads sort the reasons", async () => {
  const more = REASONS.replace('{ ...mutant(9), status: "not_covered" }', '{ ...mutant(9), reason: "Unused" }, { ...mutant(9), reason: "Unused" }');
  const { els } = await open("full", "?lib=MPL&lang=rust&run=", more);
  assert.deepStrictEqual(reasonRows(els.detail.innerHTML).slice(1, 3).map(r => r[0]), ["Unused", "Cannot fail"]);
  click(els, s => s === "th[data-sort]" ? { dataset: { sort: "reason" } } : null);
  assert.deepStrictEqual(reasonRows(els.detail.innerHTML).slice(1, 3).map(r => r[0]), ["Cannot fail", "Unused"]);
  assert.match(els.detail.innerHTML, /<th data-sort="reason" class="on" title="Sort">Reason ▾<\/th>/);
});


// The K keyring's own mutation runs, which Compare.load reads for the tables of every language. go and
// net have the same counts: one mutant with a reason and one with none. java has two with a reason.
const ACROSS = `
  const kmut = (line, reason, status = "survived") => ({ file: "k.go", line, status, reason, kind: "k", description: "d" + line, source_line: "x", function: "f" });
  const kpart = mutants => ({ art: { workflow_run: { id: 2, head_sha: "${"b".repeat(40)}" } },
    results: { summary: {}, mutants, reasons: { list: [{ title: "Cannot fail", why: "An earlier check rules it out." }], stale: [] } } });
  const kdone = mutants => ({ status: "done", parts: [kpart(mutants)], counts: Checks.summaries.mutation.tally([kpart(mutants)]) });
  window.Compare.componentsOf = async () => [];
  window.Compare.load = async (comp, source, update) => {
    const d = { tests: {}, coverage: {}, mutation: {
      "MPL|go": kdone([kmut(1, "Cannot fail"), kmut(2, "")]),
      "MPL|net": kdone([kmut(1, "Cannot fail"), kmut(2, "")]),
      "MPL|java": kdone([kmut(1, "Cannot fail"), kmut(5, "Cannot fail"), kmut(6, "", "killed")]),
    } };
    update(d);
    return d;
  };`;
// The table's column heads, and each row's name with its counts.
const acrossHeads = html => [...html.matchAll(/<th class="n">([^<]*)/g)].map(m => m[1].replace(/&#39;/g, "'"));
const acrossRows = html => [...html.split("<tbody>")[1].matchAll(/<tr( class="total")?><td( class="reason")?>([^<]*)(.*?)<\/tr>/g)]
  .map(m => [m[3], [...m[4].matchAll(/<td[^>]*>(?:<span[^>]*>)?([\d,]*)/g)].map(c => c[1]).filter(Boolean)]);
const clickCount = (els, row, lang) => click(els, s => s === "[data-across]" ? { dataset: { across: JSON.stringify(["k", row, "MPL", lang]) } } : null);

test("with no language picked, the page ends with each component's not caught mutants in every language", async () => {
  const { els } = await open("full", "?run=" + encodeURIComponent(PR), undefined, ACROSS);
  await wait();
  const html = els.detail.innerHTML;
  assert.match(html, /<h2>K keyring: the mutants that no test catches, and why<\/h2>/);
  assert.match(html, /<p class="sum">2 mutants have no reason yet: 1 in each of go and net\. The rest have a reason\.<\/p>/);
  // The grid counts only the PR's changed lines, so a line says that the table counts every mutant.
  assert.match(html, /This counts every mutant of the K keyring, not only those on the lines that this PR changes\./);
  // go and net have the same counts, so they share a column.
  assert.deepStrictEqual(acrossHeads(html), ["go · net", "java"]);
  assert.deepStrictEqual(acrossRows(html), [["No reason yet", ["1", "0"]], ["Cannot fail", ["1", "2"]], ["Not caught", ["2", "2"]]]);
});

test("a count in a table of every language shows its mutants under its row, and a second click hides them", async () => {
  const { els } = await open("full", "?run=", undefined, ACROSS);
  await wait();
  assert.doesNotMatch(els.detail.innerHTML, /This counts every mutant/);
  clickCount(els, "Cannot fail", "java");
  assert.deepStrictEqual(mutantLines(els.detail.innerHTML), [1, 5]);
  assert.match(els.detail.innerHTML, /<div class="note"><b>java<\/b><\/div>/);
  // A shared column shows its first language's mutants, and names the others.
  clickCount(els, "No reason yet", "go");
  assert.match(els.detail.innerHTML, /<b>go<\/b>\. net has the same counts\./);
  assert.deepStrictEqual(mutantLines(els.detail.innerHTML), [2, 1, 5]);
  clickCount(els, "Cannot fail", "java");
  clickCount(els, "No reason yet", "go");
  assert.deepStrictEqual(mutantLines(els.detail.innerHTML), []);
});

test("a table of every language shows only for a library that has the component's code, and not for one language", async () => {
  const other = await open("full", "?lib=Primitives&run=", undefined, ACROSS);
  await wait();
  assert.doesNotMatch(other.els.detail.innerHTML, /K keyring/);
  const one = await open("full", "?lib=MPL&lang=rust&run=", undefined, ACROSS);
  await wait();
  assert.doesNotMatch(one.els.detail.innerHTML, /K keyring/);
  assert.match(one.els.detail.innerHTML, /<h2>Survive \(2\)<\/h2>/);
});
