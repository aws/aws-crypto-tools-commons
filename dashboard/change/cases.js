// dashboard/change/cases.js: the cases of a test that sends one list of calls per case, like CmcTransitionTest.
// Each case is one cell of a cache's saved transition map (mpl/test-server/tests/src/test/resources/transition-maps):
// a state the cache can be in for one key, and one kind of call on that key. The map says which calls reach the
// state from a new cache (its path), the call, and the spec requirement the call must follow there. The run files
// (test-server-common/tests-support/STATEFUL-RUNS.md) say what each language's cache returned to each call.
// things.js draws a case as a story from these: the steps to its state, the call, what the model says, what each
// language returned, and the state machine with that call lit.
//
// read.js reads the maps and the run files (statefulOf); links.js keeps them as links.stateful[lib], with the groups
// of this file's groupsOf; this file has no DOM code and no GitHub reads.
(() => {
"use strict";

// ---------- reading ----------
// A run file of a fixed run (mode "fixed"), cut to what a case's story shows: the calls with what they returned,
// the order the checker found with each step's cell, and why it failed. Other runs are left out.
// A fixed run's file names its model ("LocalCmc"), which two caches share; its test is named after its cache, like
// "SynchronizedLocalCmc.3", as the case's run name is.
const cacheOf = json => (/^([A-Za-z]+)\.\d+$/.exec(String(json.test || "")) || [])[1] || json.component;
function compactRun(json, lang) {
  if (!json || json.schema !== 1 || json.mode !== "fixed" || !json.fixedCell) return null;
  return { lang, component: cacheOf(json), cell: json.fixedCell, passed: !!json.passed,
    calls: (json.calls || []).map(c => ({ id: c.id, op: c.op, key: c.input && c.input.identifier != null ? String(c.input.identifier) : "", result: String(c.result), error: !!c.error })),
    order: (json.order || []).map(s => ({ call: s.call, rule: s.rule || "", cell: s.cell || "" })),
    clockSteps: (json.clockSteps || []).length,
    failure: json.failure ? { message: String(json.failure.message || "").split("\n")[0], rejected: (json.failure.rejected || []).map(r => ({ call: r.call, rule: r.rule })) } : null };
}
// Each model rule of a component, from its run files: id -> {text, target, quote}.
function rulesOf(json, into = {}) {
  if (!json || !json.component) return into;
  const mine = into[cacheOf(json)] ??= {};
  for (const r of json.rules || []) mine[r.id] ??= { text: r.text || "", target: r.target || "", quote: r.quote || "" };
  return into;
}

// A test file's groups of cases, from its source: each test method that takes its cases from a method that picks the
// map's cells by their spec requirement, like
//   static List<CellCase> puts() { return cells(Set.of("put", "storm-put")); }
//   @KeyringTest(name = "[cmc] {0} {1}", inputs = "puts") void putCreatesAnEntry(...) { //# The CMC MUST ...
// -> [{method, rules: [rule id], quote}], or [] for a file that doesn't.
function groupsOf(text) {
  const src = String(text || ""), picks = new Map();
  for (const m of src.matchAll(/static\s+List<\w+>\s+(\w+)\(\)\s*\{\s*return\s+cells\(Set\.of\(([^)]*)\)\)/g))
    picks.set(m[1], [...m[2].matchAll(/"([^"]*)"/g)].map(x => x[1]));
  const out = [];
  for (const m of src.matchAll(/inputs\s*=\s*"(\w+)"\)\s*\n\s*void\s+(\w+)\(([^)]*)\)\s*\{([\s\S]*?)\n\s*\}/g)) {
    if (!picks.has(m[1])) continue;
    // The first quote the method cites is its spec requirement.
    const quote = (m[4].split(/\n\s*\/\/=\s*spec\//)[1] || "").split("\n").filter(l => /^\s*\/\/#/.test(l)).map(l => l.replace(/^\s*\/\/#\s?/, "")).join(" ").trim();
    out.push({ method: m[2], rules: picks.get(m[1]), quote });
  }
  return out;
}

// ---------- the cases ----------
// A case's run name, like "[cmc] StormTrackingCmc, no entry, in flight: get": its cache and its cell.
function cellOfName(name) {
  const m = /^\[[^\]]*\]\s+([A-Za-z]+),\s+(.*)$/.exec(String(name || ""));
  if (!m) return null;
  const at = m[2].lastIndexOf(": ");
  return at < 0 ? null : { component: m[1], cell: `${m[2].slice(0, at)} | ${m[2].slice(at + 2)}` };
}
const caseId = (t, component, cell) => `${t.id}#${component}#${cell}`;

// A language's result of a case, from the run's results for its input: {state, text, bug}.
function resultOf(r) {
  if (!r) return { state: "none", text: "didn't run" };
  if (r.fail) return { state: "bad", text: "fails" };
  const bug = Object.keys(r.bugs || {})[0];
  if (bug) return { state: "warn", text: "skipped for a known bug", bug };
  if (r.pass) return { state: "ok", text: "passes" };
  if (r.unsupported) return { state: "none", text: "not supported" };
  return { state: "none", text: "skipped" };
}

// The cases of a test, or null when it has none: [{id, component, cell (the map's), group, input, langs: {lang:
// {state, text, bug, run}}, state}]. A case is bad when a language fails it.
function casesOf(t, links) {
  const data = (links.stateful || {})[t.lib];
  if (!data || !data.maps || !(t.inputs || []).length) return null;
  const groups = (data.groups || {})[t.cls] || [];
  const runs = new Map((data.runs || []).map(r => [`${r.component}|${r.cell}|${r.lang}`, r]));
  const out = [];
  for (const input of t.inputs) {
    const at = cellOfName(input.name), map = at && data.maps[at.component];
    const cell = map && (map.cells || []).find(c => c.id === at.cell);
    if (!cell) continue;
    const rule = (cell.rules[0] || {}).id || "clock step";
    const langs = {};
    for (const l of Object.keys(input.results).filter(l => l !== "commons").sort()) langs[l] = { ...resultOf(input.results[l]), run: runs.get(`${at.component}|${at.cell}|${l}`) || null };
    const ls = Object.values(langs);
    out.push({ id: caseId(t, at.component, at.cell), lib: t.lib, component: at.component, cell, rule, group: groups.find(g => g.rules.includes(rule)) || null, input, langs,
      state: ls.some(x => x.state === "bad") ? "bad" : ls.some(x => x.state === "ok") ? "ok" : ls.some(x => x.state === "warn") ? "warn" : "none" });
  }
  return out.length ? out : null;
}

// ---------- one case's story ----------
// The key's state before each call of the path and after the case's call. A run's order names the cell of each call
// it fits, which starts with the state before it; a path that another cell starts with ends in that cell's state.
// The case's own state is its cell's. A state no run or map names is "".
function statesOf(c, data) {
  const cells = (data.maps[c.component] || {}).cells || [];
  const byPath = new Map(cells.map(x => [JSON.stringify(x.path), x.state]));
  const path = c.cell.path;
  const before = path.map((_, i) => byPath.get(JSON.stringify(path.slice(0, i))) || "");
  // The calls a run sent are the path's calls that aren't clock steps, then the case's call, in order.
  const sent = path.map((p, i) => p.op === "clock step" ? -1 : i).filter(i => i >= 0);
  for (const x of Object.values(c.langs)) for (const s of (x.run && x.run.order) || []) {
    const n = x.run.calls.findIndex(k => k.id === s.call), i = sent[n];
    if (i != null && !before[i] && s.cell) before[i] = s.cell.slice(0, s.cell.lastIndexOf(" | "));
  }
  const after = Array.isArray(c.cell.after) ? c.cell.after.join(" or ") : "";
  return { before, at: c.cell.state, after };
}

// What a call did, in a few words: "returned miss", "returned the entry", or "threw Throttling: timed out waiting …".
function returned(call) {
  if (!call) return "";
  const r = call.result;
  if (call.error) return P.cut(r.replace(/^threw\s+\w+:\s*/, "threw "), 110);
  if (/^Entry\[/.test(r)) return "returned the entry";
  return `returned ${r === "null" ? "ok" : P.cut(r, 60)}`;
}
// A spec quote as plain words: no list dash, no _emphasis_, a [link](#to) as its words.
const plainQuote = q => String(q || "").replace(/\s+/g, " ").replace(/^- /, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/(^|\W)_([^_]+)_(?=\W|$)/g, "$1$2").trim();

// The calls a case sends, as the test sends them, one line each with what the spec requires of it.
const CALL = {
  get: k => `cache.getCacheEntry("${k.key}");`,
  put: k => `cache.putCacheEntry("${k.key}", ${k.expiry === "fresh" ? "expires in an hour" : k.expiry === "grace" ? "expires inside the grace period" : "expired an hour ago"});`,
  delete: k => `cache.deleteCacheEntry("${k.key}");`,
  "update usage": k => `cache.updateUsageMetadata("${k.key}", 10 bytes);`,
};
const seconds = ms => `${Math.round(ms / 1000)} s`;
function callsCode(c, data) {
  const rules = (data.rules || {})[c.component] || {};
  const expect = k => (k.expect || []).map(id => (rules[id] || {}).text || id).join(" or ");
  const lines = [`cache = mpl.materialsCache(${c.component});`];
  const one = (k, last) => {
    if (k.op === "clock step") return lines.push(`clock.advance(${seconds(k.millis || 0)});`);
    const say = CALL[k.op] ? CALL[k.op](k) : `cache.${k.op}("${k.key}");`;
    const wait = k.millis ? ` the clock moves ${seconds(k.millis)} while it waits.` : "";
    lines.push(`${say}${" ".repeat(Math.max(1, 52 - say.length))}// ${last ? "the call this case checks: " : ""}${expect(k)}.${wait}`);
  };
  c.cell.path.forEach(k => one(k, false));
  one(c.cell.call, true);
  return lines.join("\n");
}

// The state machine of a case: the key's states in order, and the calls between them, the case's call last.
// -> {states, calls, mark} for things.js's item machine; mark is how the case's call did.
function machineOf(c, data) {
  const s = statesOf(c, data), states = ["a new cache"], calls = [];
  c.cell.path.forEach((k, i) => { if (i) states.push(s.before[i] || "?"); calls.push(k.text); });
  if (c.cell.path.length) states.push(s.at);
  else states[0] = s.at;
  calls.push(c.cell.call.text);
  // A map saved before cells had their states after doesn't say where the call goes: the last box says what the
  // model expects of the call instead.
  const rules = (data.rules || {})[c.component] || {};
  states.push(s.after || `the model expects: ${(c.cell.call.expect || []).map(id => (rules[id] || {}).text || id).join(" or ")}`);
  return { states, calls, mark: c.state === "bad" ? "fail" : c.state === "ok" ? "pass" : "skip" };
}

// The spec requirement a rule of the model checks: its rule in the links, when it is one.
const ruleOfModel = (links, r) => r && r.target && r.quote ? L.get(links, "rule", L.ruleId(String(r.target).split("#")[0], String(r.target).split("#")[1] || "", r.quote)) : null;

// A case's story as things.js items, in the order a reader follows it.
function storyOf(c, links) {
  const data = links.stateful[c.lib];
  const rules = (data.rules || {})[c.component] || {}, s = statesOf(c, data);
  const steps = c.cell.path.map((k, i) => ({ text: `${i + 1}. ${k.text}`, sub: s.before[i] ? `the key was: ${s.before[i]}` : "", state: "info" }));
  const model = rules[c.rule] || { text: (c.cell.rules[0] || {}).text || "the clock only moves" };
  const rule = ruleOfModel(links, model);
  // What each language's cache returned to the case's call, and what the checker said of it.
  const said = Object.entries(c.langs).map(([l, x]) => {
    const run = x.run, last = run && run.calls[run.calls.length - 1];
    // A run that failed before the case's call never sent it: its last call is a step of the path.
    const sentIt = run && run.calls.length === c.cell.path.filter(k => k.op !== "clock step").length + 1;
    const got = last ? `${sentIt ? "the call" : "a step before the call"} ${returned(last)}` : "";
    const text = `${l}: ${x.state === "bad" ? "fails" : x.state === "warn" ? "skipped for a known bug" : x.text}${got ? `; ${got}` : ""}`;
    return { text, sub: x.bug || "", state: x.state === "warn" ? "warn" : x.state,
      open: x.bug ? { kind: "bug", id: x.bug } : undefined };
  }).sort((a, b) => ORDER[a.state] - ORDER[b.state]);
  return [
    { text: "The steps to its state", sub: c.cell.path.length ? `from a new ${c.component} cache` : "none: a new cache is in this state", state: "info", children: steps.length ? steps : undefined },
    { text: `The call: ${c.cell.call.text}`, sub: `the key is: ${s.at}`, state: "info" },
    // The spec requirement is the model rule's own, else the one the test's method cites for its cases.
    { text: `The model says: ${model.text}`, sub: (q => q ? `the spec: “${P.cut(plainQuote(q), 220)}”` : "")(model.quote || (c.group || {}).quote), state: "info", ...(rule ? { open: { kind: "rule", id: rule.id } } : {}) },
    { text: "What each language returned", state: c.state === "bad" ? "bad" : "info", children: said },
    { text: "Its state machine", sub: "each box is the key's state, each arrow a call; the case's call is the last arrow", state: "info", machine: machineOf(c, data) },
    { text: "What the test sends", state: "info", code: callsCode(c, data), lang: "java" },
  ];
}
const ORDER = { bad: 0, warn: 1, none: 2, ok: 3, info: 4 };

// ---------- every case ----------
// Each cache's cases as one grid: a row per state, a column per kind of call, a cell per case that opens its story.
function gridsOf(cases, links) {
  const out = [];
  for (const comp of [...new Set(cases.map(c => c.component))]) {
    const mine = cases.filter(c => c.component === comp), map = links.stateful[mine[0].lib];
    const m = map.maps[comp], at = new Map(mine.map(c => [c.cell.id, c]));
    const ops = (m.operations || [...new Set(m.cells.map(c => c.operation))]).filter(o => mine.some(c => c.cell.operation === o));
    const states = (m.states || [...new Set(m.cells.map(c => c.state))]).filter(s => mine.some(c => c.cell.state === s));
    const cellText = c => { const ls = Object.entries(c.langs), bad = ls.filter(([, x]) => x.state === "bad").map(([l]) => l);
      if (bad.length) return `fails in ${andList(bad)}`;
      const ok = ls.filter(([, x]) => x.state === "ok").length, bug = ls.filter(([, x]) => x.state === "warn").length;
      return ok && bug ? `passes in ${ok}, known bug in ${bug}` : ok ? "passes" : bug ? "known bug" : "didn't run"; };
    const rows = states.map(s => ({ name: s, cells: ops.map(o => { const c = at.get(`${s} | ${o}`);
      return c ? { text: cellText(c), state: c.state === "bad" ? "bad" : c.state === "ok" ? "ok" : "none", open: { kind: "case", id: c.id } } : { text: "–", state: "none" }; }) }));
    const bad = mine.filter(c => c.state === "bad").length;
    out.push({ text: `${comp}: ${plural(mine.length, "case")}${bad ? `, ${bad} fail` : ""}`, heading: true, state: bad ? "bad" : "ok",
      children: [{ text: "", grid: { head: "State", across: "call", cols: ops, rows }, state: "info" }] });
  }
  return out;
}

const plural = (n, w) => `${n} ${n === 1 ? w : `${w}s`}`;
const andList = xs => xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;

// ---------- drawing ----------
// A case's state machine as SVG: its states left to right, wrapping, with an arrow per call. The last arrow, the
// case's call, is lit in its result's color. The extension's html.js and the web page draw it from here.
const esc = s => String(s ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
function wrapWords(text, width) {
  const out = [];
  let line = "";
  for (const w of String(text).split(/\s+/)) { if (line && (line + " " + w).length > width) { out.push(line); line = w; } else line = line ? `${line} ${w}` : w; }
  if (line) out.push(line);
  return out;
}
function machineSvg(m) {
  const W = 170, GAP = 150, PER = 4, H = 80, ROW = 150;
  const rows = Math.ceil(m.states.length / PER), width = Math.min(m.states.length, PER) * (W + GAP) - GAP + 20;
  const pos = m.states.map((_, i) => ({ x: 10 + (i % PER) * (W + GAP), y: 10 + Math.floor(i / PER) * ROW }));
  let h = `<svg class="casemachine" width="${width}" height="${rows * ROW}" viewBox="0 0 ${width} ${rows * ROW}">`
    + `<defs>${["dim", m.mark].map(k => `<marker id="cm-${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto"><path d="M0,0 L10,5 L0,10 z" class="head ${k}"/></marker>`).join("")}</defs>`;
  m.calls.forEach((text, i) => {
    const a = pos[i], b = pos[i + 1], lit = i === m.calls.length - 1, cls = lit ? `arrow lit ${m.mark}` : "arrow";
    const same = a.y === b.y;
    const [x1, y1, x2, y2] = same ? [a.x + W, a.y + H / 2, b.x, b.y + H / 2] : [a.x + W / 2, a.y + H, b.x + W / 2, b.y];
    const path = same ? `M${x1},${y1} L${x2},${y2}` : `M${x1},${y1} C${x1},${y1 + 40} ${x2},${y2 - 40} ${x2},${y2}`;
    h += `<g class="${cls}"><path d="${path}" marker-end="url(#cm-${lit ? m.mark : "dim"})"/>`;
    const lines = wrapWords(text, 22), lx = same ? (x1 + x2) / 2 : (x1 + x2) / 2, ly = same ? y1 - 8 - (lines.length - 1) * 13 : (y1 + y2) / 2;
    lines.forEach((l, k) => { h += `<text x="${Math.round(lx)}" y="${Math.round(ly + k * 13)}" text-anchor="middle">${esc(l)}</text>`; });
    h += `</g>`;
  });
  m.states.forEach((s, i) => {
    const p = pos[i], lines = wrapWords(s, 24).slice(0, 4), last = i === m.states.length - 1;
    h += `<g class="state${last ? ` end ${m.mark}` : ""}"><rect x="${p.x}" y="${p.y}" width="${W}" height="${H}" rx="4"/>`;
    lines.forEach((l, k) => { h += `<text x="${p.x + W / 2}" y="${p.y + H / 2 - (lines.length - 1) * 7 + 4 + k * 14}" text-anchor="middle">${esc(l)}</text>`; });
    h += `</g>`;
  });
  return h + `</svg>`;
}
// The style both draw it with, in the Kiro theme's colors, with plain ones for a page that has no theme.
const CSS = "svg.casemachine { display: block; max-width: 100%; height: auto; margin: 4px 0 8px; }"
  + " svg.casemachine text { font: 12px var(--vscode-font-family, system-ui, sans-serif); fill: var(--vscode-foreground, currentColor); }"
  + " svg.casemachine rect { fill: none; stroke: var(--vscode-descriptionForeground, #888); }"
  + " svg.casemachine .arrow path { stroke: var(--vscode-descriptionForeground, #888); stroke-width: 1.5; fill: none; } svg.casemachine .head.dim { fill: var(--vscode-descriptionForeground, #888); }"
  + " svg.casemachine .lit path { stroke-width: 3.5; } svg.casemachine .lit text { font-weight: 700; }"
  + " svg.casemachine .fail path, svg.casemachine .end.fail rect { stroke: var(--vscode-errorForeground, #f14c4c); } svg.casemachine .head.fail { fill: var(--vscode-errorForeground, #f14c4c); }"
  + " svg.casemachine .pass path, svg.casemachine .end.pass rect { stroke: var(--vscode-testing-iconPassed, #73c991); } svg.casemachine .head.pass { fill: var(--vscode-testing-iconPassed, #73c991); }"
  + " svg.casemachine .skip path, svg.casemachine .end.skip rect { stroke: var(--vscode-editorWarning-foreground, #cca700); } svg.casemachine .head.skip { fill: var(--vscode-editorWarning-foreground, #cca700); }";

const node = typeof module !== "undefined";
const L = node ? require("./links.js") : window.ChangeLinks;
// problems.js loads after this file in a page, so its cut is looked up when it is used.
const P = { cut: (s, n) => (node ? require("./problems.js") : window.ChangeProblems).cut(s, n) };
const ChangeCases = { plainQuote, compactRun, rulesOf, groupsOf, cellOfName, casesOf, statesOf, storyOf, gridsOf, callsCode, machineOf, machineSvg, CSS };
if (node) module.exports = ChangeCases;
else window.ChangeCases = ChangeCases;
})();
