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
// The cache model's state, as a run file saves it before the first call (initial) and after each call (order's
// after): each entry the model holds, the keys being fetched and since when, and the keys from newest used to
// oldest. A model that saves no state gives null. At most 12 keys are kept.
function modelState(m) {
  if (!m || typeof m !== "object" || !m.entries) return null;
  const keys = Object.keys(m.entries).slice(0, 12), inflight = m.inflight || {};
  return { entries: Object.fromEntries(keys.map(k => { const e = m.entries[k] || {};
      return [k, { put: String(e.put ?? ""), created: +e.creationTime || 0, expires: +e.expiryTime || 0, messages: +e.messagesUsed || 0, bytes: +e.bytesUsed || 0 }]; })),
    inflight: Object.fromEntries(Object.keys(inflight).slice(0, 12).map(k => [k, +(inflight[k] || {}).earliestMillis || 0])), recent: (m.recent || []).slice(0, 12).map(String) };
}
const orderStep = s => ({ call: s.call, rule: s.rule || "", cell: s.cell || "", ...(s.after ? { after: modelState(s.after) } : {}) });
// A run file of a fixed run (mode "fixed"), cut to what a case's story shows: the calls with what they returned,
// the order the checker found with each step's cell, and why it failed. Other runs are left out.
// A fixed run's file names its model ("LocalCmc"), which two caches share; its test is named after its cache, like
// "SynchronizedLocalCmc.3", as the case's run name is.
const cacheOf = json => (/^([A-Za-z]+)\.\d+$/.exec(String(json.test || "")) || [])[1] || json.component;
function compactRun(json, lang, file = "") {
  if (!json || json.schema !== 1 || json.mode !== "fixed" || !json.fixedCell) return null;
  return { lang, file, component: cacheOf(json), cell: json.fixedCell, passed: !!json.passed,
    calls: (json.calls || []).map(c => ({ id: c.id, op: c.op, key: c.input && c.input.identifier != null ? String(c.input.identifier) : "", result: String(c.result), error: !!c.error, clock: +c.clock || 0 })),
    order: (json.order || []).map(orderStep), initial: modelState(json.initial),
    clockSteps: (json.clockSteps || []).length,
    failure: json.failure ? { message: String(json.failure.message || "").split("\n")[0], rejected: (json.failure.rejected || []).map(r => ({ call: r.call, rule: r.rule })) } : null };
}
// A run file of a random run (mode "one-at-a-time" or "parallel"), like CmcStatefulTest's, cut to what its page
// shows: each call with what it returned, the order the checker found with each call's rule and cell, and why it
// failed. A random run's file names its test method, as a fixed run's doesn't.
const RANDOM = new Set(["one-at-a-time", "parallel"]);
function compactRandom(json, lang, file = "") {
  if (!json || json.schema !== 1 || !RANDOM.has(json.mode)) return null;
  const keyOf = c => c.input && c.input.identifier != null ? String(c.input.identifier) : "";
  return { lang, file, cls: String(json.testClass || "").split(".").pop(), test: String(json.test || ""), component: json.component || "", mode: json.mode,
    seed: String(json.seed ?? ""), passed: !!json.passed, waves: json.waves || 0, shrunk: json.shrunk ? { calls: json.shrunk.callsBefore || 0 } : null,
    calls: (json.calls || []).map(c => ({ id: c.id, wave: c.wave, lane: c.lane, part: c.part || "", op: c.op, key: keyOf(c), result: String(c.result), error: !!c.error, clock: +c.clock || 0 })),
    order: (json.order || []).map(orderStep), initial: modelState(json.initial),
    clockSteps: (json.clockSteps || []).map(s => ({ wave: s.wave })),
    failure: json.failure ? { wave: json.failure.wave, message: String(json.failure.message || "").split("\n")[0], rejected: (json.failure.rejected || []).map(r => ({ call: r.call, rule: r.rule })) } : null };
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
// The state of the case's key before each call of the path and after the case's call. A path that another cell
// starts with ends in that cell's state, which is its own key's: the map's cells all test one key. A run's order
// names the cell of each call it fits, which starts with the state of that call's key: it fills a step only when
// that call is on the case's key. The case's own state is its cell's. A state no run or map names is "", which the
// pages show as "not recorded".
function statesOf(c, data) {
  const cells = (data.maps[c.component] || {}).cells || [];
  const byPath = new Map(cells.map(x => [JSON.stringify(x.path), x.state]));
  const path = c.cell.path, key = c.cell.call.key;
  const before = path.map((_, i) => byPath.get(JSON.stringify(path.slice(0, i))) || "");
  // The calls a run sent are the path's calls that aren't clock steps, then the case's call, in order.
  const sent = path.map((p, i) => p.op === "clock step" ? -1 : i).filter(i => i >= 0);
  for (const x of Object.values(c.langs)) for (const s of (x.run && x.run.order) || []) {
    const n = x.run.calls.findIndex(k => k.id === s.call), i = sent[n];
    if (i != null && !before[i] && s.cell && path[i].key === key) before[i] = s.cell.slice(0, s.cell.lastIndexOf(" | "));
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

// The spec requirement a rule of the model checks: its rule in the links, when it is one.
const ruleOfModel = (links, r) => r && r.target && r.quote ? L.get(links, "rule", L.ruleId(String(r.target).split("#")[0], String(r.target).split("#")[1] || "", r.quote)) : null;

// A case's story as things.js items, in the order a reader follows it.
function storyOf(c, links) {
  const data = links.stateful[c.lib];
  const rules = (data.rules || {})[c.component] || {}, s = statesOf(c, data);
  const key = c.cell.call.key;
  const steps = c.cell.path.map((k, i) => ({ text: `${i + 1}. ${k.text}`, sub: `${key} was: ${s.before[i] || "not recorded"}`, state: "info" }));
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
    { text: `The call: ${c.cell.call.text}`, sub: `${key} is: ${s.at}`, state: "info" },
    // The spec requirement is the model rule's own, else the one the test's method cites for its cases.
    { text: `The model says: ${model.text}`, sub: (q => q ? `the spec: “${P.cut(plainQuote(q), 220)}”` : "")(model.quote || (c.group || {}).quote), state: "info", ...(rule ? { open: { kind: "rule", id: rule.id } } : {}) },
    { text: "What each language returned", state: c.state === "bad" ? "bad" : "info", children: said },
    { text: "Step through it", sub: "each call, what the model says the cache holds after it, and each key's state; the case's call is the last step", state: "info", walk: caseWalkOf(c, links) },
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

// ---------- random runs ----------
// A test that sends random calls and checks them against a model, like CmcStatefulTest, has a run file per method,
// mode and language. Its runs: [{id, lib, method, mode, lang, run (compactRandom's), state}], failing first, or
// null when it has none.
const MODE = { "one-at-a-time": "one call at a time", parallel: "each wave's calls at once" };
const runId = (t, method, mode, lang) => `${t.id}#run#${method}#${mode}#${lang}`;
function runsOf(t, links) {
  const data = (links.stateful || {})[t.lib];
  if (!data || !(data.randoms || []).length) return null;
  const methods = String(t.method || "").split(", ").filter(Boolean);
  const out = data.randoms.filter(r => r.cls === t.cls && methods.includes(r.test))
    .map(r => ({ id: runId(t, r.test, r.mode, r.lang), lib: t.lib, method: r.test, mode: r.mode, lang: r.lang, run: r, state: r.passed ? "ok" : "bad" }))
    .sort((a, b) => (a.state === "bad" ? 0 : 1) - (b.state === "bad" ? 0 : 1) || a.method.localeCompare(b.method)
      || Object.keys(MODE).indexOf(a.mode) - Object.keys(MODE).indexOf(b.mode) || a.lang.localeCompare(b.lang));
  return out.length ? out : null;
}
const OP = { Get: "get", Put: "put", Delete: "delete", UpdateUsage: "update the usage of" };
const callWords = c => `${OP[c.op] || c.op} ${c.key}`.trim();
const runWaves = r => [...new Set(r.calls.map(c => c.wave))].sort((a, b) => a - b);
// A run in a few words, for its heading and its grid cell.
const runResult = x => x.run.passed ? "passes" : `fails in wave ${(x.run.failure ? x.run.failure.wave : 0) + 1}`;

// A run's story as things.js items: what it sent, how it did, its calls to step through, then the rules it hit.
function runStoryOf(x, links) {
  const r = x.run, data = links.stateful[x.lib], rules = (data.rules || {})[r.component] || {};
  const waves = runWaves(r);
  // The rules the run hit, most first: each is a spec requirement's words, and opens it when it is one.
  const hits = new Map();
  for (const s of r.order) if (s.rule) hits.set(s.rule, (hits.get(s.rule) || 0) + 1);
  const hit = [...hits].sort((a, b) => b[1] - a[1]).map(([id, n]) => {
    const m = rules[id] || { text: id }, rule = ruleOfModel(links, m);
    return { text: m.text || id, sub: [plural(n, "call"), m.quote && `the spec: “${P.cut(plainQuote(m.quote), 160)}”`].filter(Boolean).join(" · "), state: "info", ...(rule ? { open: { kind: "rule", id: rule.id } } : {}) };
  });
  return [
    { text: `${plural(r.calls.length, "random call")} on a ${r.component} cache, ${MODE[r.mode] || r.mode}`, sub: [plural(waves.length, "wave"), `seed ${r.seed}`,
      r.shrunk && `cut down from ${r.shrunk.calls} calls to the fewest that still fail`].filter(Boolean).join(" · "), state: "info" },
    r.passed ? { text: `${x.lang}: passes`, sub: "every call's result fits the model, in an order the calls could have run in", state: "ok" }
      : { text: `${x.lang}: ${runResult(x)}`, sub: r.failure ? r.failure.message : "", state: "bad" },
    { text: "Step through it", sub: "each call in the order the checker found they ran in, the model rule it fits, and what the model says the cache holds after it", state: r.passed ? "info" : "bad", walk: runWalkOf(x, links) },
    { text: "The model rules it hit", state: "info", children: hit },
  ];
}
// A test's runs as one grid: a row per method and mode, a column per language, each cell opening its run.
function runsGridOf(runs) {
  const langs = [...new Set(runs.map(x => x.lang))].sort(), methods = new Set(runs.map(x => x.method));
  const rows = [...new Set(runs.map(x => `${x.method}|${x.mode}`))].map(k => { const [m, mode] = k.split("|");
    return { name: methods.size > 1 ? `${m}, ${MODE[mode] || mode}` : MODE[mode] || mode,
      cells: langs.map(l => { const x = runs.find(y => y.method === m && y.mode === mode && y.lang === l);
        return x ? { text: runResult(x), state: x.state, open: { kind: "srun", id: x.id } } : { text: "–", state: "none" }; }) }; });
  return { text: "", grid: { head: "Run", across: "language", cols: langs, rows }, state: "info" };
}

const plural = (n, w) => `${n} ${n === 1 ? w : `${w}s`}`;
const andList = xs => xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;

// ---------- drawing ----------
const esc = s => String(s ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
// ---------- the cache's entries and each key's state ----------
// A cache state's three parts, as the map names them: what the cache holds for the key ("fresh entry"), whether a
// caller is fetching it ("in flight, inside grace interval"), and whether the cache lets more fetches start ("fan-out
// has room"). A state of a cache without one of the parts has it empty.
const REGIONS = [["entry", "what the cache holds for the key: nothing, a fresh entry, one in its grace period, an expired one, or one the cache pushed out for newer keys"],
  ["fetch", "whether a caller is fetching the key now, and how long it has been fetching"],
  ["fan-out", "whether the cache lets another fetch start, as it caps how many run at once"]];
function regionsOf(state) {
  const segs = String(state || "").split(", ").filter(Boolean);
  const entry = segs.filter(x => /\bentry\b/.test(x)), fan = segs.filter(x => /^fan-out\b/.test(x));
  return { entry: entry.join(", "), "fan-out": fan.join(", "), fetch: segs.filter(x => !entry.includes(x) && !fan.includes(x)).join(", ") };
}
// Each part's values, in the order of the states they first show in.
function regionValues(states) {
  const out = { entry: [], fetch: [], "fan-out": [] };
  for (const s of states) for (const [k, v] of Object.entries(regionsOf(s))) if (v && !out[k].includes(v)) out[k].push(v);
  return out;
}
const stateOfCell = cell => cell ? cell.slice(0, cell.lastIndexOf(" | ")) : "";
const NTH = ["newest", "2nd newest", "3rd newest"];
const secs = x => `${(Math.round(x * 10) / 10).toFixed(1)} s`;
// The model's entries after a call, as rows: each key it holds or fetches, newest used first, with the cells that
// changed since the state before it, and each key it no longer holds. base is the run's first clock, in ms.
const STORE_COLS = ["holds", "stored at", "expires at", "usage", "being fetched", "last used"];
function storeOf(m, prev, base) {
  const rel = t => secs(t - base / 1000), keys = [...new Set([...m.recent, ...Object.keys(m.entries), ...Object.keys(m.inflight)])];
  const cellsOf = (x, k) => { const e = x.entries[k], at = x.recent.indexOf(k);
    return [e ? e.put : "–", e ? rel(e.created) : "–", e ? rel(e.expires) : "–", e ? `${plural(e.messages, "message")}, ${plural(e.bytes, "byte")}` : "–",
      x.inflight[k] ? `since ${secs((x.inflight[k] - base) / 1000)}` : "no", at < 0 ? "–" : NTH[at] || `${at + 1}th newest`]; };
  const rows = keys.map(k => { const now = cellsOf(m, k), was = prev && (prev.entries[k] || prev.inflight[k]) ? cellsOf(prev, k) : null;
    return { key: k, cells: now, changed: now.map((c, j) => !was || was[j] !== c ? j : -1).filter(j => j >= 0), added: !was }; });
  const gone = prev ? Object.keys(prev.entries).filter(k => !m.entries[k] && !m.inflight[k]) : [];
  return { rows, gone };
}
// One key's panel at a step: its state in three parts, from the last call on it whose state a run file names.
// hist: [{state, step}] of the key so far. A step that names no state for the key says so.
function keyPanel(k, hist, i, bad, steps) {
  const last = hist[hist.length - 1];
  const heading = !last ? `${k}: not recorded` : last.step === i ? `${k}'s state before this call` : `${k}'s state before step ${last.step + 1}; this step doesn't record it`;
  const moves = [];
  for (let j = 1; j < hist.length; j++) { const a = regionsOf(hist[j - 1].state), b = regionsOf(hist[j].state);
    for (const [r] of REGIONS) if (a[r] !== b[r]) moves.push(`by step ${hist[j].step + 1}, ${steps[hist[j].step]}: ${r} ${a[r] || "–"} → ${b[r] || "–"}`); }
  return { key: k, heading, now: last ? regionsOf(last.state) : null, been: hist.map(h => regionsOf(h.state)), bad: !!last && last.step === i && bad, moves: moves.slice(-5).reverse(), earlier: Math.max(0, moves.length - 5) };
}
// A stateful walk's steps with the model's entries and each key's state: order is [{c (the call, or null for a clock
// step), known: [[key, state]] (each key's state before the call, as a run file or the map names it), after (the
// model's state after it), bad}], make(item, i) gives a step's words. states are every state the component's map
// names, for the parts' values.
function storeSteps(order, run, states, make) {
  const base = (run.calls.find(c => c.clock) || {}).clock || 0, values = regionValues(states);
  const hist = new Map(), words = order.map(o => o.c ? callWords(o.c) : "the clock moves");
  let prev = run.initial || null, shown = null;
  return order.map((o, i) => {
    for (const [k, st] of o.known || []) if (k && st) (hist.get(k) || hist.set(k, []).get(k)).push({ state: st, step: i });
    let store = null;
    if (o.after) { store = { ...storeOf(o.after, prev, base), heading: "What the model says the cache holds after this call" }; prev = o.after; shown = { at: i, store }; }
    else if (shown) store = { rows: shown.store.rows.map(r => ({ ...r, changed: [], added: false })), gone: [], heading: `What the model says the cache holds after step ${shown.at + 1}: this step saves none` };
    const key = (o.c && o.c.key) || (order.slice(0, i).reverse().find(x => x.c && x.c.key) || { c: {} }).c.key || "";
    const keys = [...new Set([key, ...(store ? store.rows.map(r => r.key) : []), ...hist.keys()].filter(Boolean))];
    return { ...make(o, i), key, store, values, panels: keys.map(k => keyPanel(k, hist.get(k) || [], i, o.bad, words)) };
  });
}

// ---------- stepping through ----------
// A walk steps through a test run, a case or a stateful run one call at a time: Back, Next, Play, a slider and a dot
// per step (a click on a dot goes to its step). wireWalks makes it go; the page has every step drawn, the first shown.
// A test run's walk (audit.js walkOf) has flow: each step draws the run's graph with its call's arrow lit, the
// fields it sent and got, and on the right the picked part (audit.js partAt), which a click on a box changes; the
// steps are listed under it. A stateful walk's steps have store, the model's entries after the call, and panels,
// each key's state in its three parts; a click on a key's row picks it.
// w: {steps: [{text, returned, rule, quote, sub, state, parts, flow, store, values, panels, key}], flow?, run?, start?, groups?}
const WALK_MARK = { ok: "✅ ", bad: "❌ ", warn: "⚠ " };
const li = (mark, text, sub) => `<li>${mark ? `${mark} ` : ""}${text}${sub ? ` <span class="muted">· ${sub}</span>` : ""}</li>`;
const ul = xs => xs.length ? `<ul>${xs.join("")}</ul>` : "";
// The parts of a cache state as three columns of boxes: the key's value in each lit (red when its call went wrong),
// values it had before brighter than ones it never had.
function regionsSvg(values, p) {
  const cols = REGIONS.map(([r]) => r).filter(r => values[r].length), W = 250, BH = 24, GAP = 8, TOP = 22;
  const height = TOP + Math.max(1, ...cols.map(r => values[r].length)) * (BH + GAP) + 4;
  let h = `<svg class="regions" width="${cols.length * W}" height="${height}" viewBox="0 0 ${cols.length * W} ${height}">`;
  cols.forEach((r, ci) => {
    const x = ci * W, been = new Set(p.been.map(b => b[r]));
    h += `<text x="${x}" y="14" class="head">${esc(r)}</text>`;
    values[r].forEach((v, k) => { const on = p.now && p.now[r] === v, y = TOP + k * (BH + GAP);
      h += `<rect x="${x}" y="${y}" width="${W - 16}" height="${BH}" rx="5" class="${on ? `on${p.bad ? " bad" : ""}` : been.has(v) ? "been" : ""}"/><text x="${x + 7}" y="${y + 16}" class="${on ? "on" : been.has(v) ? "" : "dim"}">${esc(v.length > 36 ? `${v.slice(0, 35)}…` : v)}</text>`; });
  });
  return `${h}</svg>`;
}
function storeHtml(s, key) {
  if (!s) return `<p class="muted">The run file saves no model state for this call.</p>`;
  return `<p><b>${esc(s.heading)}</b></p><table class="store"><tr><th>key</th>${STORE_COLS.map(c => `<th>${esc(c)}</th>`).join("")}</tr>`
    + s.rows.map(r => `<tr data-store-key="${esc(r.key)}"${r.key === key ? ' class="here"' : ""}><td><a href="#">${esc(r.key)}</a>${r.added ? ' <span class="muted">· added</span>' : ""}</td>${r.cells.map((c, j) => `<td${r.changed.includes(j) && !r.added ? ' class="ch"' : ""}>${esc(c)}</td>`).join("")}</tr>`).join("")
    + s.gone.map(k => `<tr class="gone"><td>${esc(k)}</td><td colspan="${STORE_COLS.length}">the model no longer holds it</td></tr>`).join("")
    + (s.rows.length || s.gone.length ? "" : `<tr><td colspan="${STORE_COLS.length + 1}" class="muted">empty</td></tr>`)
    + `</table><p class="muted">● a value this call changed. Times are on the test's clock, from its first call. Click a key to see its state.</p>`;
}
function keyHtml(p, values, shown) {
  const regions = REGIONS.filter(([r]) => values[r].length);
  return `<div data-key-panel="${esc(p.key)}"${shown ? "" : " hidden"}><p><b>${esc(p.heading)}</b></p>${p.now ? regionsSvg(values, p) : ""}`
    + `<table class="store mean">${regions.map(([r, m]) => `<tr><td><b>${esc(r)}</b></td><td>${esc(m)}</td></tr>`).join("")}</table>`
    + (p.moves.length ? `<p class="muted">Its moves so far, newest first:</p>${ul(p.moves.map(m => li("", esc(m))))}${p.earlier ? `<p class="muted">${plural(p.earlier, "earlier move")}</p>` : ""}` : `<p class="muted">No move recorded yet.</p>`)
    + `</div>`;
}
// The picked part of a test run's flow at a step (audit.js partAt), as the right side shows it.
const CALL_MARK = { bad: "❌", here: "▸", done: "➖" };
function partHtml(x, id, shown) {
  if (!x) return "";
  return `<div data-flow-panel="${esc(id)}"${shown ? "" : " hidden"}><h3>${esc(x.title)} <a href="#" data-flow-unpick class="muted" hidden>· back to this step's part</a></h3><p>${esc(x.about)}</p>`
    + (x.props.length ? `<p><b>${x.path.length ? "What it holds" : "At this step"}</b></p>${ul(x.props.map(p => li(WALK_MARK[p.state] ? WALK_MARK[p.state].trim() : "", esc(p.text), p.sub ? esc(p.sub) : "")))}` : "")
    + (x.path.length ? `<p><b>The path its data took</b></p>${ul(x.path.map(p => p.reached ? li("✅", `${esc(p.name)}: ${esc(p.text)}`, `step ${p.step}${p.sub ? ` · ${esc(p.sub)}` : ""}`) : li("➖", `<span class="muted">${esc(p.name)}: not yet (step ${p.step})</span>`)))}` : "")
    + (x.calls.length ? `<p><b>Its calls so far</b></p>${ul(x.calls.map(c => li(CALL_MARK[c.state], c.state === "here" ? `<b>${esc(c.text)}</b>` : esc(c.text), esc(c.sub))))}` : "")
    + (x.later ? `<p class="muted">${plural(x.later, "more call")} later in the run</p>` : "") + `</div>`;
}
function walkStepHtml(w, s, i, shown = 0) {
  const lines = [s.rule && `The model says: ${esc(s.rule)}${s.quote ? ` <span class="muted">· the spec: “${esc(s.quote)}”</span>` : ""}`,
    ...(s.parts || []).map(p => `${esc(p.text)}${(p.lines || []).length ? `<ul>${p.lines.map(l => `<li>${esc(l)}</li>`).join("")}</ul>` : ""}`)].filter(Boolean);
  const head = `<p>${WALK_MARK[s.state] || ""}<b>${esc(s.text)}</b>${s.returned ? `: ${esc(s.returned)}` : ""}${s.sub ? ` <span class="muted">· ${esc(s.sub)}</span>` : ""}</p>`
    + (s.group ? `<p class="muted">Under “${esc(s.group)}”</p>` : "") + (lines.length ? `<ul>${lines.map(l => `<li>${l}</li>`).join("")}</ul>` : "");
  const attrs = `class="walkstep" data-walk-step data-main="${esc((s.flow || {}).main || "")}" data-key="${esc(s.key || "")}"${i !== shown ? " hidden" : ""}`;
  if (w.flow) {
    const A_ = A(), at = s.flow && !s.flow.end ? s.flow : null;
    const side = w.flow.parts.map(p => partHtml(A_.partAt(w.flow, w.run, p.id, i), p.id, p.id === s.flow.main)).join("");
    return `<div ${attrs}><div class="flowsplit"><div>${A_.flowSvg(w.flow, at || { end: true, main: "test", marks: {}, notes: {} })}${head}</div><div class="flowside">${side}</div></div></div>`;
  }
  if (s.panels) return `<div ${attrs}>${head}${storeHtml(s.store, s.key)}${s.panels.map(p => keyHtml(p, s.values, p.key === s.key)).join("")}</div>`;
  return `<div ${attrs}>${head}</div>`;
}
function walkHtml(w) {
  const n = w.steps.length, at = Math.max(0, Math.min(n - 1, w.start || 0));
  if (!n) return "";
  const bar = `<p class="walkbar"><a href="#" data-walk-go="-1">◀ Back</a> <a href="#" data-walk-go="1">Next ▶</a> <a href="#" data-walk-play>▶ Play</a> `
    + `<input type="range" min="0" max="${n - 1}" value="${at}" data-walk-range aria-label="Step"> <span data-walk-at>Step ${at + 1} of ${n}</span></p>`;
  const dots = `<p class="walkdots">${w.steps.map((s, i) => `<a href="#" class="dot ${esc(s.state || "info")}${i === at ? " here" : ""}" data-walk-to="${i}" title="${esc(`${i + 1}. ${s.text}`)}"></a>`).join("")}</p>`;
  // Every step in a list under the graph: a click goes to it.
  const list = w.flow ? `<p><b>Steps</b></p><ul class="walklist">${w.steps.map((s, i) => `<li data-walk-to="${i}"${i === at ? ' class="here"' : ""}>${WALK_MARK[s.state] || "➖ "}${esc(s.text)}${s.flow && !s.flow.end && (s.flow.sent || s.flow.got) ? ` <span class="muted">· ${esc([s.flow.sent && `sent ${s.flow.sent}`, s.flow.got && `got ${s.flow.got}`].filter(Boolean).join(" · "))}</span>` : ""}</li>`).join("")}</ul>` : "";
  const groups = w.groups ? `<p class="muted">The steps under each comment of the test:</p><ul class="walkgroups">${w.groups.map(g => `<li>${esc(g.text)}<ul>${g.steps.map(i => `<li><a href="#" data-walk-to="${i}">${esc(w.steps[i].text)}</a></li>`).join("")}</ul></li>`).join("")}</ul>` : "";
  return `<div class="walk" data-walk data-at="${at}">${bar}${dots}${w.steps.map((s, i) => walkStepHtml(w, s, i, at)).join("")}${list}${groups}</div>`;
}
// Makes every walk of doc step: one listener for the whole page, so a walk drawn later steps too. It is a function
// of doc alone, since Kiro's tab puts its source in the page's script. A walk keeps its picked part (data-part) and
// key (data-key) from step to step; with none picked, each step shows its own.
function wireWalks(doc) {
  const all = (el, q) => el && el.querySelectorAll ? [...el.querySelectorAll(q)] : [];
  const show = (w, i) => {
    const steps = all(w, "[data-walk-step]"), n = steps.length;
    i = Math.max(0, Math.min(n - 1, i));
    steps.forEach((s, k) => { s.hidden = k !== i; });
    w.dataset.at = String(i);
    const r = w.querySelector("[data-walk-range]");
    if (r) r.value = String(i);
    const at = w.querySelector("[data-walk-at]");
    if (at) at.textContent = `Step ${i + 1} of ${n}`;
    all(w, "[data-walk-to]").forEach(d => d.classList.toggle("here", Number(d.dataset.walkTo) === i));
    const step = steps[i];
    if (!step) return i;
    const main = step.dataset.main || "", part = w.dataset.part || main;
    all(step, "[data-flow-panel]").forEach(p => { p.hidden = p.dataset.flowPanel !== part; });
    all(step, "[data-flow-part]").forEach(b => b.classList.toggle("picked", b.dataset.flowPart === part));
    all(step, "[data-flow-unpick]").forEach(u => { u.hidden = part === main; });
    const key = w.dataset.key && all(step, "[data-key-panel]").some(p => p.dataset.keyPanel === w.dataset.key) ? w.dataset.key : step.dataset.key || "";
    all(step, "[data-key-panel]").forEach(p => { p.hidden = p.dataset.keyPanel !== key; });
    all(step, "[data-store-key]").forEach(t => t.classList.toggle("here", t.dataset.storeKey === key));
    return i;
  };
  const at = w => Number(w.dataset.at || 0), timers = new WeakMap();
  const stop = w => { clearInterval(timers.get(w)); timers.delete(w); const p = w.querySelector("[data-walk-play]"); if (p) p.textContent = "▶ Play"; };
  doc.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest("[data-walk-go], [data-walk-to], [data-walk-play], [data-flow-part], [data-flow-unpick], [data-store-key]"), w = t && t.closest("[data-walk]");
    if (!w) return;
    e.preventDefault();
    e.stopPropagation();
    if ("flowPart" in t.dataset) { w.dataset.part = t.dataset.flowPart; return show(w, at(w)); }
    if ("flowUnpick" in t.dataset) { delete w.dataset.part; return show(w, at(w)); }
    if ("storeKey" in t.dataset) { w.dataset.key = t.dataset.storeKey; return show(w, at(w)); }
    if ("walkPlay" in t.dataset) {
      if (timers.has(w)) return stop(w);
      if (at(w) >= all(w, "[data-walk-step]").length - 1) show(w, 0);
      t.textContent = "❚❚ Pause";
      return timers.set(w, setInterval(() => { const n = all(w, "[data-walk-step]").length; if (show(w, at(w) + 1) >= n - 1) stop(w); }, 900));
    }
    stop(w);
    if (t.dataset.walkGo) return show(w, at(w) + Number(t.dataset.walkGo));
    if (t.dataset.walkTo) return show(w, Number(t.dataset.walkTo));
  }, true);
  doc.addEventListener("input", e => { const r = e.target.closest && e.target.closest("[data-walk-range]"), w = r && r.closest("[data-walk]"); if (w) { stop(w); show(w, Number(r.value)); } });
  doc.addEventListener("keydown", e => {
    const w = e.target.closest && e.target.closest("[data-walk]");
    if (!w || (e.key !== "ArrowLeft" && e.key !== "ArrowRight") || e.target.matches("[data-walk-range]")) return;
    e.preventDefault();
    stop(w);
    show(w, at(w) + (e.key === "ArrowRight" ? 1 : -1));
  });
}

// A case's walk: each step of its path to its state, then its call, with the model's entries after each and each
// key's state. What each step returned is from a run of the case, a failing one first; the case's call shows each
// language's result. The case's key's state before each step is its cell's or the map's (statesOf); another key's
// is the run's, when its file names it.
function caseWalkOf(c, links) {
  const data = links.stateful[c.lib], rules = (data.rules || {})[c.component] || {}, s = statesOf(c, data), map = (data.maps || {})[c.component] || {};
  const words = k => (k.expect || []).map(id => (rules[id] || {}).text || id).join(" or ");
  const runs = Object.values(c.langs).map(x => x.run).filter(Boolean).sort((a, b) => Number(a.passed) - Number(b.passed)), run = runs[0];
  const ops = [...c.cell.path, c.cell.call], byId = new Map(((run && run.order) || []).map(o => [o.call, o])), key = c.cell.call.key;
  let n = 0;
  const order = ops.map((k, i) => {
    const call = k.op === "clock step" ? null : run ? run.calls[n++] || null : null, o = call ? byId.get(call.id) : null, last = i === ops.length - 1;
    const mine = last ? s.at : s.before[i];
    const known = [[key, mine], ...(o && o.cell && call.key !== key ? [[call.key, stateOfCell(o.cell)]] : [])];
    return { k, c: call || (k.op === "clock step" ? null : { key: k.key, op: k.op }), known, after: o ? o.after : null, bad: last && c.state === "bad", last, sent: !!call };
  });
  const model = rules[c.rule] || { text: (c.cell.rules[0] || {}).text || "" };
  const langs = Object.entries(c.langs).sort((a, b) => ORDER[a[1].state] - ORDER[b[1].state]).map(([l, x]) => `${l} ${x.state === "bad" ? "fails" : x.text}`).join(", ");
  const steps = storeSteps(order, run || { calls: [] }, map.states || [s.at, ...s.before].filter(Boolean), (o, i) => o.last
    ? { text: `${i + 1}. The call: ${o.k.text}`, returned: langs, rule: model.text, quote: model.quote ? P.cut(plainQuote(model.quote), 200) : "", state: c.state === "bad" ? "bad" : c.state === "ok" ? "ok" : "info" }
    : { text: `${i + 1}. ${o.k.text}`, returned: o.sent && o.c ? returned(o.c) : "", rule: words(o.k), state: "info" });
  return { steps };
}

// A run's walk: each call in the order the checker found, with the model's entries after it and each key's state.
function runWalkOf(x, links) {
  const r = x.run, data = links.stateful[x.lib], rules = (data.rules || {})[r.component] || {}, map = (data.maps || {})[r.component];
  const byId = new Map(r.calls.map(c => [c.id, c]));
  const order = r.order.map(s => ({ ...s, c: byId.get(s.call), bad: false }));
  if (r.failure) for (const j of r.failure.rejected || []) { const c = byId.get(j.call); if (c) order.push({ call: j.call, rule: j.rule, cell: "", c, bad: true }); }
  const items = order.filter(s => s.c).map(s => ({ ...s, known: [[s.c.key, stateOfCell(s.cell)]] }));
  const states = (map && map.states) || items.map(s => stateOfCell(s.cell)).filter(Boolean);
  const steps = storeSteps(items, r, states, (s, i) => { const m = rules[s.rule] || { text: s.rule };
    return { text: `${i + 1}. wave ${s.c.wave + 1}: ${callWords(s.c)}`, returned: returned(s.c), rule: s.bad ? `no order of the wave fits it: ${m.text}` : m.text,
      quote: m.quote ? P.cut(plainQuote(m.quote), 200) : "", state: s.bad ? "bad" : "ok" }; });
  return { steps, start: Math.max(0, steps.findIndex(s => s.state === "bad")) };
}

// The style both draw it with, in the Kiro theme's colors, with plain ones for a page that has no theme.
const FG = "var(--vscode-foreground, currentColor)", DIM = "var(--vscode-descriptionForeground, #888)", LINK = "var(--vscode-textLink-foreground, #3794ff)", ERR = "var(--vscode-errorForeground, #f14c4c)", OK = "var(--vscode-testing-iconPassed, #73c991)";
const CSS = ` .walk { margin: 4px 0 10px; } .walk .walkbar { display: flex; gap: 12px; align-items: center; margin: 4px 0; } .walk .walkbar input { flex: 1; max-width: 360px; }`
  + ` .walk .walkdots { display: flex; flex-wrap: wrap; gap: 3px; margin: 2px 0 6px; } .walk .dot { display: inline-block; width: 9px; height: 9px; border-radius: 2px; background: ${DIM}; opacity: 0.6; }`
  + ` .walk .dot.ok { background: ${OK}; } .walk .dot.bad { background: ${ERR}; } .walk .dot.here { opacity: 1; outline: 2px solid var(--vscode-focusBorder, #007fd4); outline-offset: 1px; }`
  + ` .walk .walkstep ul { margin: 2px 0 6px; } .walk ul.walkgroups { margin: 4px 0 8px; } .walk ul.walkgroups ul { margin: 0; }`
  + ` .walk ul.walklist { max-height: 300px; overflow-y: auto; } .walk ul.walklist li { cursor: pointer; } .walk ul.walklist li.here { font-weight: 700; }`
  + ` .walk .flowsplit { display: flex; gap: 24px; align-items: flex-start; } .walk .flowsplit > div:first-child { flex: 0 1 860px; min-width: 0; }`
  + ` .walk .flowside { flex: 1 1 380px; min-width: 300px; border-left: 1px solid var(--vscode-textSeparator-foreground, #444); padding-left: 18px; } .walk .flowside h3 { margin-top: 0; }`
  + ` .walk svg text { font: 12px var(--vscode-font-family, system-ui, sans-serif); fill: ${FG}; } .walk svg text.sub, .walk svg text.dim { fill: ${DIM}; } .walk svg text.head { font-weight: 600; }`
  + ` .walk svg rect { fill: none; stroke: ${DIM}; stroke-opacity: .5; } .walk svg rect.dashed { stroke-dasharray: 5 4; } .walk svg rect.on { stroke: ${LINK}; stroke-width: 2.5; stroke-opacity: 1; }`
  + ` .walk svg rect.bad, .walk svg rect.on.bad { stroke: ${ERR}; stroke-width: 2.5; stroke-opacity: 1; } .walk svg rect.been { stroke-opacity: .9; } .walk svg text.on { font-weight: 700; }`
  + ` .walk svg rect.pick { display: none; stroke: ${FG}; stroke-opacity: 1; stroke-width: 1.5; stroke-dasharray: 2 3; } .walk svg g.box.picked rect.pick { display: inline; } .walk svg g.box { cursor: pointer; }`
  + ` .walk svg text.mark { fill: ${LINK}; font-weight: 700; } .walk svg .arrow path { fill: none; stroke: ${DIM}; stroke-opacity: .6; stroke-width: 1.4; }`
  + ` .walk svg .arrow text { fill: ${DIM}; } .walk svg .arrow.lit path { stroke: ${LINK}; stroke-opacity: 1; stroke-width: 2.6; } .walk svg .arrow.lit text { fill: ${LINK}; font-weight: 700; }`
  + ` .walk svg .arrow.err path { stroke: ${ERR}; } .walk svg .arrow.err text { fill: ${ERR}; } .walk svg .head.dim { fill: ${DIM}; } .walk svg .head.lit { fill: ${LINK}; } .walk svg .head.err { fill: ${ERR}; }`
  + ` .walk svg { display: block; max-width: 100%; height: auto; margin: 4px 0 8px; }`
  + ` .walk table.store { border-collapse: collapse; margin: 4px 0; font-size: 12px; } .walk table.store td, .walk table.store th { padding: 2px 10px 2px 0; text-align: left; vertical-align: top; }`
  + ` .walk table.store tr[data-store-key] { cursor: pointer; } .walk table.store tr.here td:first-child { font-weight: 700; } .walk table.store td.ch { font-weight: 700; } .walk table.store td.ch::before { content: "● "; color: ${LINK}; }`
  + ` .walk table.store tr.gone td { color: ${DIM}; } .walk table.store tr.gone td:first-child { text-decoration: line-through; }`;
const node = typeof module !== "undefined";
const L = node ? require("./links.js") : window.ChangeLinks;
// problems.js loads after this file in a page, so its cut is looked up when it is used.
const P = { cut: (s, n) => (node ? require("./problems.js") : window.ChangeProblems).cut(s, n) };
// audit.js draws a test run's sequence diagram; it may load after this file in a page.
const A = () => node ? require("./audit.js") : window.ChangeAudit;
const ChangeCases = { plainQuote, compactRun, compactRandom, rulesOf, groupsOf, cellOfName, casesOf, statesOf, storyOf, gridsOf, callsCode,
  runsOf, runStoryOf, runsGridOf, runResult, caseWalkOf, runWalkOf, walkHtml, wireWalks, regionsOf, storeOf, callWords, MODE, CSS };
if (node) module.exports = ChangeCases;
else window.ChangeCases = ChangeCases;
})();
