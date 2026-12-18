// dashboard/test-servers/stateful.js: reads the stateful test runs out of a test server report, and works out what
// each tab of the Stateful runs page draws. The page (stateful.html) draws it; this file has no DOM code, so
// stateful.test.js can test it in node.
//
// Each run file is one run of one stateful test on one server, written by StatefulRunLog in commons
// tests-support. test-server-common/tests-support/STATEFUL-RUNS.md describes its fields.
(function () {
"use strict";

const SCHEMA = 1;
// A report zip holds the files as .../test-results/stateful-runs/<server label>/<file>.json.
const RUN_FILE = /(?:^|\/)stateful-runs\/([^/]+)\/([^/]+\.json)$/;
const langOf = label => String(label).replace(/-v\d+$/, "");

// One run file's JSON, with what the tabs look up: the calls by id, and each step of the order with the model's
// state before and after it. A file of another schema is null.
function parseRun(json, file = "", lib = "") {
  if (!json || json.schema !== SCHEMA) return null;
  const callById = new Map(json.calls.map(c => [c.id, c]));
  const ruleById = new Map(json.rules.map(r => [r.id, r]));
  let before = json.initial;
  const steps = json.order.map((s, i) => {
    const step = { index:i, call:callById.get(s.call), rule:ruleById.get(s.rule) || null, cell:s.cell || null, before, after:s.after };
    before = s.after;
    return step;
  });
  const stepOfCall = new Map(steps.map(s => [s.call && s.call.id, s.index]));
  const failure = json.failure ? { ...json.failure,
    rejected:json.failure.rejected.map(r => ({ call:callById.get(r.call), rule:ruleById.get(r.rule) || null })) } : null;
  const lanes = json.calls.reduce((n, c) => Math.max(n, c.lane + 1), 0);
  return { key:`${lib}/${json.language}/${file}`, file, lib, label:json.language, lang:langOf(json.language),
    testClass:json.testClass, test:json.test, component:json.component, mode:json.mode, seed:json.seed,
    passed:json.passed, shrunk:json.shrunk, rules:json.rules, ruleById, calls:json.calls, callById,
    clockSteps:json.clockSteps || [], steps, stepOfCall, failure, lanes, waves:json.waves, callsPerWave:json.callsPerWave,
    fixedCell:json.fixedCell || null, clockCells:json.clockCells || [], overlaps:json.overlaps || [] };
}

// ---------- input space ----------
// What one run tells the Input space view, small enough to keep for many runs: which cells it hit, and where.
// cells: cell id -> the first step of the order that hit it, or -1 for a clock step's cell.
function cellsOfRun(run) {
  const cells = new Map();
  for (const s of run.steps) if (s.cell && !cells.has(s.cell)) cells.set(s.cell, s.index);
  for (const c of run.clockCells) if (!cells.has(c)) cells.set(c, -1);
  const overlaps = new Map();
  for (const o of run.overlaps) if (!overlaps.has(o.cell)) overlaps.set(o.cell, run.stepOfCall.get(o.calls[0]) ?? 0);
  return { key:run.key, component:run.component, lang:run.lang, fixed:run.mode === "fixed", fixedCell:run.fixedCell,
    passed:run.passed, cells, overlaps };
}

// One cache type on one server: the map's cells, each with how often the fixed tests and the random runs hit it.
// map is a saved transition map (CmcCells in the MPL tests); hits are cellsOfRun's, of every run to count.
// -> {states, operations, cells: Map(id -> {cell, fixed, fixedPassed, random, at}), fixedHit, randomHit, total}
// at is {key, step}: a run that hit the cell, the fixed test's run first.
function inputSpace(map, hits, lang) {
  const cells = new Map(map.cells.map(c => [c.id, { cell:c, fixed:0, fixedPassed:0, random:0, at:null }]));
  for (const h of hits) {
    if (h.component !== map.component || h.lang !== lang) continue;
    for (const [id, step] of h.cells) {
      const c = cells.get(id);
      if (!c) continue;
      if (h.fixed) {
        c.fixed++;
        if (h.passed && h.fixedCell === id) c.fixedPassed++;
        if (h.fixedCell === id || !c.at) c.at = { key:h.key, step:Math.max(0, step) };
      } else {
        c.random++;
        if (!c.at) c.at = { key:h.key, step:Math.max(0, step) };
      }
    }
  }
  const all = [...cells.values()];
  return { states:map.states, operations:map.operations, cells, total:all.length,
    fixedHit:all.filter(c => c.fixedPassed).length, randomHit:all.filter(c => c.random).length };
}

// The words and color of an input space cell. Every cell says something.
function inputCell(c) {
  if (!c) return { state:"na", text:"can't be reached" };
  const fixed = c.fixedPassed ? "fixed test passed" : c.fixed ? "fixed test failed" : "no fixed test ran";
  const random = c.random ? `${c.random} random run${c.random === 1 ? "" : "s"}` : "no random run";
  const state = !c.fixedPassed && c.fixed ? "fail" : c.random ? "pass" : c.fixedPassed ? "part" : "fail";
  return { state, text:fixed, sub:random, f:c.random ? Math.min(1, 0.3 + Math.log10(1 + c.random) / 2) : 0.15 };
}

// The overlap cells of one cache type on one server: state x pair of calls, counting the parallel runs that hit each.
function overlapSpace(hits, component, lang, states, operations) {
  const pairs = [];
  operations.forEach((a, i) => operations.slice(i).forEach(b => pairs.push(a + " + " + b)));
  const cells = new Map();
  for (const h of hits) {
    if (h.component !== component || h.lang !== lang || h.fixed) continue;
    for (const [id, step] of h.overlaps) {
      const c = cells.get(id) || cells.set(id, { count:0, at:{ key:h.key, step } }).get(id);
      c.count++;
    }
  }
  const rows = [...new Set([...states, ...[...cells.keys()].map(id => id.split(" | ")[0])])];
  return { rows, pairs, cells, hit:cells.size };
}

// Random-run coverage over time: runs is [{at, hits}], oldest first. Each point is the share of the map's cells that
// some random run up to then hit.
function coverageOverTime(map, runs, lang) {
  const seen = new Set(), ids = new Set(map.cells.map(c => c.id)), out = [];
  for (const r of runs) {
    for (const h of r.hits) {
      if (h.fixed || h.component !== map.component || h.lang !== lang) continue;
      for (const id of h.cells.keys()) if (ids.has(id)) seen.add(id);
    }
    out.push({ at:r.at, url:r.url, hit:seen.size, total:ids.size });
  }
  return out;
}

// Every run in one report zip. entries and text are loader.js's zipEntries and zipText.
async function runsInZip(zip, entries, text, lib) {
  const out = [];
  for (const e of entries) {
    const m = e.name.match(RUN_FILE);
    if (!m) continue;
    const run = parseRun(JSON.parse(await text(zip, e)), m[2], lib);
    if (run) out.push(run);
  }
  return out;
}

// What one run is, in a few words: the test, the server, and how it ran.
const MODE_TEXT = { "one-at-a-time":"one at a time", "parallel":"parallel" };
function runTitle(run) {
  return `${run.test} · ${run.lang} · ${MODE_TEXT[run.mode] || run.mode}${run.shrunk ? " · shrunk" : ""}${run.passed ? "" : " · failed"}`;
}
const sortRuns = runs => [...runs].sort((a, b) => a.test.localeCompare(b.test) || a.lang.localeCompare(b.lang)
  || a.mode.localeCompare(b.mode) || (a.shrunk ? 1 : 0) - (b.shrunk ? 1 : 0));

// How many calls the driver sent in a run. A test can split one call into two, like a get and then a put on a
// miss, and those two are one call of the driver.
const driverCalls = run => new Set(run.calls.map(c => c.wave + "." + c.lane)).size;

// ---------- coverage map ----------
// A row per model rule, grouped by component, a column per server. Each cell counts the calls that matched the rule,
// across every run, and keeps where: [{run, step}] for a call in an order, [{run, call}] for a call a failed run
// rejected. A rule that is allowed counts the calls in an order. A rule that is not allowed counts rejected calls.
function coverage(runs) {
  const langs = [...new Set(runs.map(r => r.lang))].sort();
  const groups = new Map();
  for (const run of runs) {
    if (run.shrunk) continue;
    let g = groups.get(run.component);
    if (!g) groups.set(run.component, g = { component:run.component, rules:new Map(), ran:new Set() });
    g.ran.add(run.lang);
    for (const rule of run.rules) if (!g.rules.has(rule.id)) g.rules.set(rule.id, { rule, at:{} });
    for (const step of run.steps) {
      if (!step.rule) continue;
      const row = g.rules.get(step.rule.id);
      if (row) (row.at[run.lang] ??= []).push({ run, step:step.index });
    }
    for (const r of run.failure ? run.failure.rejected : []) {
      const row = r.rule && g.rules.get(r.rule.id);
      if (row) (row.at[run.lang] ??= []).push({ run, call:r.call && r.call.id });
    }
  }
  const out = [...groups.values()].sort((a, b) => a.component.localeCompare(b.component)).map(g => ({
    component:g.component, ran:g.ran,
    rows:[...g.rules.values()].sort((a, b) => (b.rule.allowed ? 1 : 0) - (a.rule.allowed ? 1 : 0)),
  }));
  return { langs, groups:out };
}

// A coverage map cell: {state, text}. state picks the dashboard's cell color, and text always says it in words.
function coverageCell(row, ran, lang) {
  if (!ran.has(lang)) return { state:"zero", text:"not run" };
  const n = (row.at[lang] || []).length;
  if (row.rule.allowed) return n ? { state:"pass", text:`${n} time${n === 1 ? "" : "s"}` } : { state:"fail", text:"never reached" };
  return n ? { state:"fail", text:`broken ${n} time${n === 1 ? "" : "s"}` } : { state:"pass", text:"never broken" };
}

// The rules that a server ran the component on and no run reached: [{component, rule, langs}].
function neverReached(cov) {
  const out = [];
  for (const g of cov.groups) for (const row of g.rows) {
    if (!row.rule.allowed) continue;
    const langs = [...g.ran].filter(l => !(row.at[l] || []).length).sort();
    if (langs.length) out.push({ component:g.component, rule:row.rule, langs });
  }
  return out;
}

// ---------- timeline ----------
// Where each call's bar goes: {call, x, w, lane, step}, with x and w in pixels for a view of [from, to] ms over
// width px. The order line goes through the bars in the checker's order. Each point is at the latest of the
// call's start and the point before it, which is never after the call's end, because the order keeps real time.
function timeline(run, { from = 0, to = null, width = 1000 } = {}) {
  const end = to ?? Math.max(1, ...run.calls.map(c => c.end), ...run.clockSteps.map(s => s.at));
  const span = Math.max(1e-6, end - from), px = t => ((t - from) / span) * width;
  const bars = run.calls.map(c => ({ call:c, lane:c.lane, x:px(c.start), w:Math.max(2, px(c.end) - px(c.start)),
    step:run.stepOfCall.has(c.id) ? run.stepOfCall.get(c.id) : null }));
  let t = -Infinity;
  const order = run.steps.filter(s => s.call).map(s => {
    t = Math.min(Math.max(t, s.call.start), s.call.end);
    return { x:px(t), lane:s.call.lane, step:s.index };
  });
  const waves = [];
  for (const c of run.calls) {
    const w = waves[c.wave] ??= { wave:c.wave, start:c.start, end:c.end };
    w.start = Math.min(w.start, c.start); w.end = Math.max(w.end, c.end);
  }
  const bands = waves.filter(Boolean).map(w => ({ ...w, x:px(w.start), w:Math.max(2, px(w.end) - px(w.start)),
    failed:!!run.failure && run.failure.wave === w.wave }));
  const steps = run.clockSteps.map(s => ({ ...s, x:px(s.at) }));
  return { bars, order, bands, steps, from, to:end };
}

// The real time [from, to] that one wave's calls ran in, with a little room on each side, and its wave number.
function waveRange(run, wave) {
  const calls = run.calls.filter(c => c.wave === wave);
  if (!calls.length) return null;
  const start = Math.min(...calls.map(c => c.start)), end = Math.max(...calls.map(c => c.end)), pad = (end - start) * 0.03 + 0.01;
  return Object.assign([Math.max(0, start - pad), end + pad], { wave });
}

// A call in a few words, like "get a", "put a: wave 2 call 3" or "encrypt first, 40 bytes".
function opText(call) {
  const i = call.input || {}, op = String(call.op || "").replace(/^GetOrFetch$/, "Get");
  const id = i.identifier != null ? " " + i.identifier : "";
  switch (op) {
    case "Put": return `put${id}`;
    case "Get": return `get${id}`;
    case "Delete": return `delete${id}`;
    case "UpdateUsage": return `update${id} +${i.bytesUsed} bytes`;
    case "Encrypt": return `encrypt ${i.client} ${i.length}B`;
    default: return op.toLowerCase() + id;
  }
}

// A message's encrypted data keys: the hex, or the run file's short name for it, sha256:<12 hex digits>.
const DATA_KEY = /^(?:[0-9a-f]{32,}|sha256:[0-9a-f]{12})$/;

// What a call returned, in a word or two that two servers can compare: "miss", "hit <put>", "ok", "threw <error>",
// or for a data key, "data key #n" by the order this run first used it, since each server makes its own keys.
function resultText(call, keys = null) {
  const r = String(call.result);
  if (call.error) return "threw " + (r.match(/^threw (\w+)/) || [, "an error"])[1];
  const hit = r.match(/^Entry\[put=(.*?), creationTime=/);
  if (hit) return "hit " + hit[1];
  if (r === "miss" || r === "ok" || r === "null") return r === "null" ? "ok" : r;
  if (keys && DATA_KEY.test(r)) {
    if (!keys.has(r)) keys.set(r, keys.size + 1);
    return "data key #" + keys.get(r);
  }
  return r.length > 40 ? r.slice(0, 40) + "…" : r;
}

// The words of every call of a run, with data keys numbered across the run.
function resultsOf(run) {
  const keys = new Map(), out = new Map();
  for (const c of [...run.calls].sort((a, b) => a.start - b.start)) out.set(c.id, resultText(c, keys));
  out.keys = keys;
  return out;
}
// A state's map key in words: a data key by its number in the run, anything else as it is.
const keyText = (key, keys) => keys && keys.has(key) ? "data key #" + keys.get(key) : key;

// ---------- step through ----------
// What a step changed, as the keys of the state that differ: top-level keys, and "key.sub" inside a map.
// {added, removed, changed}: each a Set of those keys.
function stateDiff(before, after) {
  const added = new Set(), removed = new Set(), changed = new Set();
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const walk = (a, b, prefix, depth) => {
    const ka = a && typeof a === "object" && !Array.isArray(a) ? Object.keys(a) : null;
    const kb = b && typeof b === "object" && !Array.isArray(b) ? Object.keys(b) : null;
    if (!ka || !kb || depth > 1) { if (!same(a, b)) changed.add(prefix); return; }
    for (const k of new Set([...ka, ...kb])) {
      const p = prefix ? prefix + "." + k : k;
      if (!(k in a)) added.add(p);
      else if (!(k in b)) removed.add(p);
      else if (!same(a[k], b[k])) walk(a[k], b[k], p, depth + 1);
    }
  };
  walk(before || {}, after || {}, "", 0);
  return { added, removed, changed };
}

// ---------- compare languages ----------
// The runs of one test and mode, one per server, with their calls lined up: a row per call of the driver
// (wave, lane, and part of a split call), and a cell per server with what the call did there. A row is marked
// when two servers' results differ. Calls are the same on every server when the seed is, so the rows line up.
function compare(runs) {
  const keyOf = c => `${c.wave}.${c.lane}${c.part ? "." + c.part : ""}`;
  const rows = new Map();
  for (const run of runs) {
    const results = resultsOf(run);
    for (const c of run.calls) {
      const k = keyOf(c);
      const row = rows.get(k) || rows.set(k, { key:k, wave:c.wave, lane:c.lane, part:c.part || "", op:opText(c), cells:{} }).get(k);
      row.cells[run.lang] = { call:c, text:results.get(c.id), step:run.stepOfCall.get(c.id) };
    }
  }
  const langs = runs.map(r => r.lang);
  const out = [...rows.values()].sort((a, b) => a.wave - b.wave || a.lane - b.lane || a.part.localeCompare(b.part));
  for (const row of out) {
    const texts = langs.map(l => row.cells[l] ? row.cells[l].text : "not sent");
    row.differs = new Set(texts).size > 1;
  }
  const seeds = [...new Set(runs.map(r => r.seed))];
  return { langs, rows:out, seeds, differing:out.filter(r => r.differs).length };
}

// The tests that ran on more than one server in the same mode: [{test, mode, runs}], for the Compare tab's picker.
function comparable(runs) {
  const m = new Map();
  for (const r of runs) {
    if (r.shrunk) continue;
    const k = r.testClass + "#" + r.test + "|" + r.mode;
    (m.get(k) || m.set(k, { test:r.test, testClass:r.testClass, mode:r.mode, runs:[] }).get(k)).runs.push(r);
  }
  return [...m.values()].map(x => ({ ...x, key:x.testClass + "#" + x.test + "|" + x.mode,
    runs:x.runs.sort((a, b) => a.lang.localeCompare(b.lang)) }))
    .sort((a, b) => a.test.localeCompare(b.test) || a.mode.localeCompare(b.mode));
}

// ---------- smallest failure ----------
// Each failed run that is not itself shrunk, with its shrunk run when shrinking found one: [{full, shrunk}].
function failures(runs) {
  return sortRuns(runs.filter(r => !r.passed && !r.shrunk)).map(full => ({ full,
    shrunk:runs.find(r => r.shrunk && r.shrunk.from === full.file && r.label === full.label && r.lib === full.lib) || null }));
}

const Stateful = { SCHEMA, RUN_FILE, langOf, parseRun, driverCalls, cellsOfRun, inputSpace, inputCell, overlapSpace, coverageOverTime, runsInZip, runTitle, sortRuns, coverage, coverageCell, neverReached,
  timeline, waveRange, opText, resultText, resultsOf, keyText, DATA_KEY, stateDiff, compare, comparable, failures };
if (typeof module !== "undefined") module.exports = Stateful;
else window.Stateful = Stateful;
})();
