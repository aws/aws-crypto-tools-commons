// Tests the Health page's graphs from a made-up history: what each graph draws, the picker, and the known
// bugs' lives. Run with: node --test dashboard/health/health.test.js
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const H = require("./history.js");

const row = (date, library, language, more) => ({ date, library, language, ...more });
const history = {
  rows: [
    row("2026-12-01", "MPL", "all", { run: { conclusion: "success", minutes: 40, url: "u1" }, tests: { n: 8, of: 10 }, failing: [], flaky: [] }),
    row("2026-12-01", "MPL", "java", { tests: { ran: 9, of: 10 }, lines: { ran: 50, of: 100 }, mutants: { caught: 3, of: 4 }, spec: { covered: 7, of: 20 }, bugs: ["b-1"], unsupported: ["x"], build: 60, start: 5 }),
    row("2026-12-01", "MPL", "rust", { tests: { ran: 10, of: 10 }, spec: { covered: 9, of: 20 }, bugs: [], unsupported: [] }),
    row("2026-12-03", "MPL", "all", { run: { conclusion: "failure", minutes: 55, url: "u3" }, tests: { n: 6, of: 12 }, failing: ["T.a java"], flaky: ["T.a java"] }),
    row("2026-12-03", "MPL", "java", { tests: { ran: 11, of: 12 }, bugs: [], unsupported: ["x"] }),
    row("2026-12-03", "MPL", "rust", { tests: { ran: 12, of: 12 }, bugs: ["b-2"], unsupported: [] }),
    row("2026-12-03", "ESDK", "rust-cpp", { spec: { covered: 3, of: 5 } }),
    row("2026-12-03", "ESDK", "rust", { spec: { covered: 30, of: 90 } }),
  ],
  merges: [{ date: "2026-12-03", repo: "aws/aws-crypto-tools-rust", n: 179, title: "native Rust AWS KMS keyring", url: "https://github.com/x" }],
};
const ix = H.indexOf(history);
const days = H.daysOf(ix, 3);
const all = new Set(ix.pairs);
const section = (id, picked = all) => H.sections(ix, picked, days).find(s => s.id === id);

test("the days run back from the newest one, with a day that has no rows kept as a gap", () => {
  assert.deepStrictEqual(days, ["2026-12-01", "2026-12-02", "2026-12-03"]);
  assert.deepStrictEqual(H.daysOf(ix, 90), days);
  const g = section("tests").graphs.find(g => g.id === "tests-MPL");
  assert.deepStrictEqual(g.lines.map(l => [l.label, l.values]), [["java", [9, null, 11]], ["rust", [10, null, 12]]]);
});

test("each library's tests get their own graph, and the share each language runs is a percent", () => {
  assert.deepStrictEqual(section("tests").graphs.map(g => g.id), ["tests-MPL"]);
  assert.deepStrictEqual(section("share").graphs[0].lines[0].values, [90, null, 91.7]);
});

test("the daily run's minutes, a ❌ on a run that didn't pass, and the share that passes in every language", () => {
  const runs = section("runs").graphs[0].lines;
  assert.deepStrictEqual(runs.map(l => [l.label, l.values, l.marks]), [["MPL", [40, null, 55], ["", "", "❌"]]]);
  assert.deepStrictEqual(section("every").graphs[0].lines[0].values, [80, null, 50]);
});

test("spec requirements: a count per language with the spec's total dashed, and ESDK's rust-cpp in a graph of its own", () => {
  const spec = section("spec").graphs;
  assert.deepStrictEqual(spec.map(g => g.title), ["ESDK", "ESDK in rust-cpp, against the C++ shim's spec", "MPL"]);
  const mpl = spec[2];
  assert.deepStrictEqual(mpl.lines.map(l => [l.label, l.values, !!l.dashed]), [["java", [7, null, null], false], ["rust", [9, null, null], false], ["in the spec", [20, null, null], true]]);
});

test("coverage compares lines, branch sides and mutants of one library and language; a kind with no numbers is left out", () => {
  const g = section("coverage").graphs;
  assert.deepStrictEqual(g.map(x => x.title), ["MPL in java"]);
  assert.deepStrictEqual(g[0].lines.map(l => [l.label, l.values[0]]), [["lines run", 50], ["mutants caught", 75]]);
});

test("gaps count known bugs and unsupported features; build and start times graph per library", () => {
  assert.deepStrictEqual(section("gaps").graphs[0].lines.map(l => l.values), [[2, null, 1], [0, null, 1]]);
  assert.deepStrictEqual(section("times").graphs.map(g => g.title), ["MPL: build time", "MPL: start time"]);
});

test("a known bug's life: when it opened and closed in each language, and the open ones first", () => {
  const lives = H.bugLives(ix, "MPL", ["java", "rust"], days);
  assert.deepStrictEqual(lives, [{ id: "b-2", langs: { rust: [{ from: "2026-12-03", to: null }] } },
    { id: "b-1", langs: { java: [{ from: "2026-12-01", to: "2026-12-03" }] } }]);
  const html = H.livesHtml(lives, ["java", "rust"]);
  assert.match(html, /<code>b-2<\/code><\/td><td><\/td><td>❌ since Dec 3<\/td>/);
  assert.match(H.livesHtml(lives, ["java", "rust"], "2026-12-01"), /✅ Dec 1 or earlier to Dec 3/);
  assert.match(html, /<details><summary>1 more, all fixed<\/summary>.*✅ Dec 1 to Dec 3/);
});

test("the picker: a box turns one line on or off, a library's or a language's name shows only its boxes", () => {
  assert.deepStrictEqual([...ix.pairs].sort(), ["ESDK|rust", "ESDK|rust-cpp", "MPL|java", "MPL|rust"]);
  let p = H.toggle(all, ["MPL|java"]);
  assert.deepStrictEqual(section("tests", p).graphs[0].lines.map(l => l.label), ["rust"]);
  p = H.only(ix, p, H.langKeys(ix, "rust"));
  assert.deepStrictEqual([...p].sort(), ["ESDK|rust", "MPL|rust"]);
  p = H.only(ix, p, H.langKeys(ix, "rust"));
  assert.deepStrictEqual(p, new Set(ix.pairs));
  p = H.only(ix, p, H.libKeys(ix, "MPL"));
  assert.deepStrictEqual([...p].sort(), ["MPL|java", "MPL|rust"]);
  p = H.toggle(p, H.libKeys(ix, "MPL"));
  assert.deepStrictEqual(section("tests", p).graphs, []);
  assert.match(H.pickerHtml(ix, p), /data-pick="MPL\|java" title="MPL in java"><\/td>/);
});

test("the SVG: a path per line broken at a missing day, a merge as a dot with its title, and the hover text", () => {
  const g = section("tests").graphs[0];
  const svg = H.chartSvg(g, days, { width: 400, merges: history.merges, picked: "2026-12-03" });
  assert.strictEqual((svg.match(/class="series"/g) || []).length, 2);
  // Day 2 has no number, so each line is two dots and no stroke between them.
  assert.strictEqual((svg.match(/<circle cx=/g) || []).length, 4);
  assert.match(svg, /<title>aws-crypto-tools-rust#179 merged Dec 3: native Rust AWS KMS keyring<\/title>/);
  assert.match(svg, /class="picked"/);
  assert.strictEqual(H.dayAt(days, 400 - 10, 400), "2026-12-03");
  assert.strictEqual(H.tipHtml(g, days, "2026-12-03"), "<b>Dec 3</b><br>rust: 12<br>java: 11");
  // A count of at most 1 still steps by whole numbers, so no two y labels read the same.
  const one = H.chartSvg({ id: "one", unit: "", lines: [{ label: "go", values: [1, 0, 1] }] }, days, { width: 400 });
  assert.deepStrictEqual([...one.matchAll(/text-anchor="end">(\d+)</g)].map(m => m[1]), ["0", "1", "2", "3", "4"]);
});

test("a day's view and the newest day: a run that didn't pass and its flaky tests show first", () => {
  const today = H.todayHtml(ix, all);
  assert.match(today, /❌ MPL · <a href="u3" target="_blank">daily run<\/a> failed/);
  const day = H.dayHtml(ix, history, all, "2026-12-03");
  assert.match(day, /⚠ 1 flaky: <code>T.a java<\/code>/);
  assert.match(day, /aws-crypto-tools-rust#179<\/a> · native Rust AWS KMS keyring/);
  assert.match(day, /➖ ESDK · no daily run saved/);
  assert.match(day, /daily run<\/a> failed, 55 min/);
});

test("the dashboard's menu lists the page, so Kiro's side bar does too", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const js = fs.readFileSync(path.join(__dirname, "..", "dashboard.js"), "utf8");
  assert.match(html, /data-section="health">[\s\S]*?Health over time/);
  assert.match(html, /id="healthSection"[\s\S]*?id="healthFrame"/);
  assert.match(js, /'health': \['healthFrame', 'health\/index.html'\]/);
});

test("the newest numbers: a table per library, each share filled by how far it is under its bar, as All checks fills it", () => {
  const h = H.newestHtml(ix, all);
  const mpl = h.split("<h3>MPL</h3>")[1].split("<h3>")[0];
  // MPL's java has lines, mutants and spec numbers from Dec 1; rust has only spec numbers, so its other cells are "–".
  assert.match(mpl, /<th>Java<\/th><th>Rust<\/th>/);
  assert.match(mpl, /<td class="sev r2" title="50 of 100 lines run in Java, as main showed on Dec 1">50%<\/td><td class="muted">–<\/td>/);
  assert.match(mpl, /<td class="sev r1" title="3 of 4 mutants caught in Java, as main showed on Dec 1">75%<\/td>/);
  assert.match(mpl, /<td class="sev r3" title="9 of 20 spec requirements done in Rust, as main showed on Dec 1">45%<\/td>/);
  // No branch numbers at all: no Branch coverage row.
  assert.ok(!mpl.includes("Branch coverage"));
  // The scale shows once.
  assert.strictEqual((h.match(/<p class="scale">/g) || []).length, 1);
});

test("the page is in the tab style: no range box or picker on top, the scale's CSS from severity.js, and each section's words in its tooltip", () => {
  const page = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  assert.ok(!/<select|class="top"/.test(page));
  assert.match(page, /<script src="\.\.\/severity\.js"><\/script>/);
  assert.match(page, /\$\("severity"\)\.textContent = Severity\.CSS/);
  assert.match(page, /<details id="pick"><summary>Pick libraries and languages<\/summary><div id="picker"><\/div><\/details>/);
  assert.match(page, /<h2 title="\$\{escHtml\(s\.about\)\}">/);
});

test("with no history file on GitHub, the page says there is no history yet, and hides the range links and the picker", async () => {
  const page = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const script = page.match(/<script>\n"use strict";([\s\S]*?)<\/script>/)[1];
  const els = {}, el = id => (els[id] ??= { id, innerHTML: "", textContent: "", hidden: false, addEventListener() {}, querySelectorAll: () => [] });
  const Checks = require("../checks.js");
  // readError's error for a 404: its words are "not found on GitHub", with no number in them.
  const ghRaw = async () => { throw Object.assign(new Error("not found on GitHub"), { status: 404 }); };
  const run = new Function("document", "window", "sessionStorage", "ghRaw", "COMMONS", "Health", "Checks", "Severity", "escHtml", script);
  run({ getElementById: el, querySelectorAll: () => [] }, { addEventListener() {} }, { getItem: () => null, setItem() {} }, ghRaw, "aws/aws-crypto-tools-commons",
    H, Checks, require("../severity.js"), s => String(s));
  await new Promise(r => setImmediate(r));
  assert.match(els.graphs.innerHTML, /^<p>➖ <span title="[^"]*backfill-days 90[^"]*">No history yet: the workflow that saves it isn't on main yet\.<\/span>/);
  assert.deepStrictEqual([els.range.hidden, els.pick.hidden], [true, true]);
  assert.ok(!/Couldn't read/.test(els.from.innerHTML + els.graphs.innerHTML));
});

test("with no history file, the page reads today's numbers and fills them as All checks does", async () => {
  const page = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const script = page.match(/<script>\n"use strict";([\s\S]*?)<\/script>/)[1];
  const els = {}, el = id => (els[id] ??= { id, innerHTML: "", textContent: "", hidden: false, addEventListener() {}, querySelectorAll: () => [] });
  const real = require("../checks.js");
  // A stand-in for the coverage summary: ESDK's Rust (Dafny) runs 18 of 100 lines.
  const coverage = { load: async () => ({}), cells: (d, lang) => lang === "dafny-rust" ? { lines: { state: "part", facts: { ran: 18, of: 100 } } } : {} };
  const Checks = { ...real, LIBRARIES: [{ name: "ESDK" }], implementationsOf: () => [{ lang: "dafny-rust" }], summaries: { coverage } };
  const ghRaw = async () => { throw Object.assign(new Error("not found on GitHub"), { status: 404 }); };
  const run = new Function("document", "window", "sessionStorage", "ghRaw", "COMMONS", "Health", "Checks", "Severity", "escHtml", script);
  run({ getElementById: el, querySelectorAll: () => [] }, { addEventListener() {} }, { getItem: () => null, setItem() {} }, ghRaw, "aws/aws-crypto-tools-commons",
    H, Checks, require("../severity.js"), s => String(s));
  for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r));
  assert.match(els.newest.innerHTML, /^<h2>Main&#39;s newest numbers<\/h2><h3>ESDK<\/h3>/);
  assert.match(els.newest.innerHTML, /<td class="sev r4" title="18 of 100 lines run in dafny-rust, as main showed on [^"]*">18%<\/td>/);
  assert.match(els.newest.innerHTML, /class="scale"/);
});

test("the newest numbers show the scale only when a cell has a fill", () => {
  const ix = H.indexOf({ rows: [{ date: "2026-12-22", library: "MPL", language: "go", lines: { ran: 95, of: 100 } }] });
  const h = H.newestHtml(ix, ix.pairs);
  assert.match(h, />95%</);
  assert.doesNotMatch(h, /class="scale"/);
});

test("a mutation share says which components it counts, and counts the mutants no test runs", () => {
  const cell = { state: "part", facts: { caught: 44, notCaught: 10, notCovered: 5, only: "Only the raw AES keyring's mutants: there is no run of the whole library yet." } };
  const n = H.countsOf("mutants", cell);
  assert.deepStrictEqual(n, { caught: 44, of: 59, only: cell.facts.only });
  const ix = H.indexOf({ rows: [{ date: "2026-12-22", library: "MPL", language: "go", mutants: n }] });
  assert.match(H.newestHtml(ix, ix.pairs), /title="44 of 59 mutants caught in Go, as main showed on Dec 22\nOnly the raw AES keyring&#39;s mutants[^"]*">74%</);
});

test("with no history and no number read, the page says it couldn't read them", async () => {
  const page = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const script = page.match(/<script>\n"use strict";([\s\S]*?)<\/script>/)[1];
  const els = {}, el = id => (els[id] ??= { id, innerHTML: "", textContent: "", hidden: false, addEventListener() {}, querySelectorAll: () => [] });
  const real = require("../checks.js");
  const coverage = { load: async () => { throw new Error("500"); }, cells: () => ({}) };
  const Checks = { ...real, LIBRARIES: [{ name: "ESDK" }], implementationsOf: () => [{ lang: "go" }], summaries: { coverage } };
  const ghRaw = async () => { throw Object.assign(new Error("not found on GitHub"), { status: 404 }); };
  const run = new Function("document", "window", "sessionStorage", "ghRaw", "COMMONS", "Health", "Checks", "Severity", "escHtml", script);
  run({ getElementById: el, querySelectorAll: () => [] }, { addEventListener() {} }, { getItem: () => null, setItem() {} }, ghRaw, "aws/aws-crypto-tools-commons",
    H, Checks, require("../severity.js"), s => String(s));
  for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r));
  assert.strictEqual(els.newest.innerHTML, "<p>❌ Couldn't read main's newest numbers.</p>");
});
