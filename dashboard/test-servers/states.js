// dashboard/test-servers/states.js: the state machine view of the Stateful runs page. Everything it draws comes
// from a saved transition map (CmcCells in the MPL tests, through tests-support's Walk and Parts) and the run
// files (StatefulRunLog): the parts and calls graph from the map's parts, the state machine's arrows from each
// cell's state before and its states after, and each arrow's result from the runs that sent that call in that
// state. This file has no DOM code, so states.test.js can test it in node; stateful.html draws it.
(function () {
"use strict";

// The kind of call of a run file's op, in the map's words.
const OP_WORD = { Put:"put", Get:"get", GetOrFetch:"get", Delete:"delete", UpdateUsage:"update usage" };
const opWord = op => OP_WORD[op] || String(op || "").toLowerCase();
const keyOf = call => call && call.input && call.input.identifier != null ? String(call.input.identifier) : "";
const splitCell = id => { const at = String(id).lastIndexOf(" | "); return [id.slice(0, at), id.slice(at + 3)]; };

// The state machine of a map: each state, the arrows between states, and the calls that leave a state as it was.
// An arrow is one cell and one of its states after: {from, to, op, cell}. A map from before cells had their
// states after has no arrows, and old says so.
function machine(map) {
  const states = [...map.states], arrows = [], loops = new Map(states.map(s => [s, []]));
  let old = false;
  for (const c of map.cells) {
    if (!Array.isArray(c.after)) { old = true; continue; }
    for (const to of c.after) {
      if (!loops.has(to)) { loops.set(to, []); states.push(to); }
      if (to === c.state) loops.get(c.state).push({ op:c.operation, cell:c.id });
      else arrows.push({ from:c.state, to, op:c.operation, cell:c.id });
    }
  }
  return { start:states[0], states, arrows, loops, old, operations:map.operations || [] };
}

// The cache a run file is of. Its file names the model it was checked against ("LocalCmc"), and two caches share
// that model, so the test's name wins. A fixed run (CmcTransitionTest) is named after its cache, like
// "SynchronizedLocalCmc.3". A stateful test's name starts with the MPL's CacheType it makes, like
// "multiThreadedCacheFollowsLocalCmcRules", and each CacheType is one cache's map.
const CACHE_OF_TYPE = { singleThreaded:"LocalCmc", multiThreaded:"SynchronizedLocalCmc", stormTracking:"StormTrackingCmc", default:"DefaultCmc", no:"NoCache" };
function componentOf(run) {
  const m = run.mode === "fixed" && /^([A-Za-z]+)\.\d+$/.exec(String(run.test || ""));
  if (m) return m[1];
  const type = /^([a-z]+(?:[A-Z][a-z]+)??)Cache[A-Z]/.exec(String(run.test || ""));
  return (type && CACHE_OF_TYPE[type[1]]) || run.component;
}

// The tests a known bug skipped, from the JUnit reports next to the run files. A CmcTransitionTest case is named
// "[cmc] <cache>, <state>: <call> <server>" and its skip message "KNOWN BUG <id> — declared for <server>".
// -> [{component, cell, lang, bug}]
function skipOfCase(name, message, langOf = l => l.replace(/-v\d+$/, "")) {
  const bug = /KNOWN BUG (\S+)/.exec(String(message || ""));
  const m = /^\[\w+\] ([A-Za-z]+), (.+): (.+) (\S+)$/.exec(String(name || ""));
  return bug && m ? { component:m[1], cell:`${m[2]} | ${m[3]}`, lang:langOf(m[4]), bug:bug[1] } : null;
}
function skipsInJunit(xml, langOf) {
  const out = [], re = /<testcase name="([^"]*)"[^>]*>\s*<skipped message="([^"]*)"/g;
  const un = s => s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  for (let m; (m = re.exec(xml));) { const s = skipOfCase(un(m[1]), un(m[2]), langOf); if (s) out.push(s); }
  return out;
}

// What the runs say about each cell of a map: Map(cell id -> {pass: Set(lang), fail: Set(lang), skip: Map(lang ->
// known bug id), runs}). runs are stateful.js parseRun's. A step of a run's order hit the cell it names, and passed,
// since the order holds only calls that fit the model. A clock step's cell (clockCells) passed when its run did. A
// call the checker rejected failed, in the cell of its key's state after the order. A fixed run (CmcTransitionTest)
// that failed failed its own cell, unless a known bug skipped that test (skips, skipsInJunit's).
function results(map, runs, lang = "", skips = []) {
  const out = new Map(map.cells.map(c => [c.id, { pass:new Set(), fail:new Set(), skip:new Map(), runs:[] }]));
  for (const s of skips) {
    if (s.component !== map.component || (lang && s.lang !== lang) || !out.has(s.cell)) continue;
    out.get(s.cell).skip.set(s.lang, s.bug);
  }
  const skipped = (cell, l) => out.has(cell) && out.get(cell).skip.has(l);
  const hit = (id, run, step, ok) => {
    const r = out.get(id);
    if (!r) return;
    (ok ? r.pass : r.fail).add(run.lang);
    if (!r.runs.some(x => x.key === run.key)) r.runs.push({ key:run.key, step:Math.max(0, step), lang:run.lang, passed:ok, test:run.test, testClass:run.testClass, fixedCell:run.fixedCell || null });
  };
  for (const run of runs) {
    if (componentOf(run) !== map.component || (lang && run.lang !== lang)) continue;
    const failedFixed = run.mode === "fixed" && !run.passed && run.fixedCell;
    // A known bug skipped this test: its file says it failed, and JUnit says it was skipped.
    if (failedFixed && skipped(run.fixedCell, run.lang)) continue;
    for (const s of run.steps) if (s.cell && !(failedFixed && s.cell === run.fixedCell)) hit(s.cell, run, s.index, true);
    for (const c of run.clockCells || []) if (!(failedFixed && c === run.fixedCell)) hit(c, run, 0, !!run.passed || c !== run.fixedCell);
    if (failedFixed) hit(run.fixedCell, run, run.steps.length - 1, false);
    // A fixed run that passed passed its own cell, even a clock step that moves no key's entry.
    else if (run.mode === "fixed" && run.passed && run.fixedCell) hit(run.fixedCell, run, run.steps.length - 1, true);
    if (run.failure) {
      const at = keyStates(map, run.steps);
      for (const r of run.failure.rejected) {
        const state = at.get(keyOf(r.call)) || map.states[0];
        hit(`${state} | ${opWord(r.call && r.call.op)}`, run, run.steps.length - 1, false);
      }
    }
  }
  return out;
}

// One cell's result: "fail" when a run failed it, "pass" when runs passed it, "skip" when only known bugs skipped
// it, "none" when no run sent it.
const markOf = r => !r ? "none" : r.fail.size ? "fail" : r.pass.size ? "pass" : r.skip && r.skip.size ? "skip" : "none";
const MARK = { pass:"✅", fail:"❌", skip:"⚠", none:"➖" };
// A cell's result in words, like "passed in java and rust, skipped in go for known bug x" or "no test ran it".
function resultText(r) {
  const and = xs => xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
  const skip = r && r.skip ? r.skip : new Map();
  if (!r || (!r.fail.size && !r.pass.size && !skip.size)) return "no test ran it";
  const fail = [...r.fail].sort(), pass = [...r.pass].filter(l => !r.fail.has(l)).sort();
  const byBug = new Map();
  for (const [l, bug] of [...skip].sort()) if (!r.fail.has(l) && !r.pass.has(l)) (byBug.get(bug) || byBug.set(bug, []).get(bug)).push(l);
  return [fail.length ? `failed in ${and(fail)}` : "", pass.length ? `passed in ${and(pass)}` : "",
    ...[...byBug].map(([bug, ls]) => `skipped in ${and(ls)} for known bug ${bug}`)].filter(Boolean).join(", ");
}

// Each key's state after steps, by the map: the state its next call found, or for its last call, the cell's state
// after when the cell has one.
function keyStates(map, steps) {
  const cells = new Map(map.cells.map(c => [c.id, c])), at = new Map();
  for (const s of steps) {
    const key = keyOf(s.call);
    if (!s.cell || !key) continue;
    const c = cells.get(s.cell), after = c && Array.isArray(c.after) && c.after.length === 1 ? c.after[0] : null;
    at.set(key, after || splitCell(s.cell)[0]);
  }
  return at;
}

// A run, step by step, for the slider: each step's call, its cell and arrow, the rule it matched, and every key's
// state after it. A key's state after a step is the map's state after its cell. A cell with more than one state
// after, like a get that may hit or miss, takes the state the key's next call found in the run.
function replay(map, run) {
  const cells = new Map(map.cells.map(c => [c.id, c]));
  const next = new Map(), nextOfKey = [], steps = run.steps;
  for (let i = steps.length - 1; i >= 0; i--) {
    const key = keyOf(steps[i].call);
    if (!key || !steps[i].cell) continue;
    nextOfKey[i] = next.get(key);
    next.set(key, i);
  }
  const keys = new Map(), out = [];
  steps.forEach((s, i) => {
    const key = keyOf(s.call);
    let from = null, op = s.call ? opWord(s.call.op) : "", to = null;
    if (s.cell) {
      [from, op] = splitCell(s.cell);
      const n = nextOfKey[i] != null ? steps[nextOfKey[i]] : null;
      const c = cells.get(s.cell);
      // The map's state after, when the cell has one; else the state the key's next call found.
      to = c && Array.isArray(c.after) && c.after.length === 1 ? c.after[0] : n ? splitCell(n.cell)[0] : null;
      if (key) keys.set(key, to || from);
    }
    out.push({ index:s.index, key, op, from, to, cell:s.cell, rule:s.rule ? s.rule.text : "", keys:new Map(keys) });
  });
  return out;
}

// Walk it yourself: the calls out of a state, each with where it goes and what the runs say about it.
function choices(map, res, state) {
  return map.cells.filter(c => c.state === state).map(c => ({ op:c.operation, cell:c.id, after:Array.isArray(c.after) ? c.after : [],
    mark:markOf(res.get(c.id)), text:resultText(res.get(c.id)), rules:(c.rules || []).map(r => r.text) }));
}

// A walk from the start: picks are the cells picked, in order. Each step says where it went and how the runs did.
// A pick whose state after has more than one outcome goes to the first; the next pick may name another.
function walk(map, res, picks) {
  const m = machine(map), cells = new Map(map.cells.map(c => [c.id, c]));
  let at = m.start;
  const steps = [];
  for (const id of picks) {
    const c = cells.get(id);
    if (!c || c.state !== at) break;
    const r = res.get(id);
    steps.push({ from:at, op:c.operation, cell:id, to:(c.after || [at])[0], mark:markOf(r), text:resultText(r) });
    at = (c.after || [at])[0];
  }
  return { at, steps };
}

// ---------- layout ----------
// The state machine's boxes on an oval, the start at the left and the rest in the order the walk found them, so
// the arrows between them curve across the middle.
function layout(m, { boxW = 220, boxH = 52 } = {}) {
  const n = m.states.length, rx = Math.min(460, 140 + 70 * n), ry = Math.round(rx * 0.5), pad = 40;
  const cx = pad + boxW / 2 + rx, cy = pad + boxH / 2 + ry, pos = new Map();
  m.states.forEach((s, i) => {
    const t = Math.PI + 2 * Math.PI * i / Math.max(1, n);
    pos.set(s, { x:Math.round(cx + rx * Math.cos(t) - boxW / 2), y:Math.round(cy + ry * Math.sin(t) - boxH / 2), w:boxW, h:boxH });
  });
  return { pos, width:2 * cx, height:2 * cy };
}

// The parts graph: each part by how far it is from the first part nobody calls. Another part nobody calls, like
// a test clock, sits to the right of the part it calls.
function partsLayout(parts, { colW = 380, rowH = 90, boxW = 180, boxH = 46 } = {}) {
  const names = parts.parts.map(p => p.name), depth = new Map();
  const called = new Set(parts.calls.map(c => c.to));
  const sources = names.filter(n => !called.has(n));
  const queue = sources.slice(0, 1);
  for (const n of queue) depth.set(n, 0);
  while (queue.length) {
    const n = queue.shift();
    for (const c of parts.calls) if (c.from === n && !depth.has(c.to)) { depth.set(c.to, depth.get(n) + 1); queue.push(c.to); }
  }
  const rows = new Map(), pos = new Map();
  const place = (n, d, row) => { pos.set(n, { x:20 + d * colW, y:20 + row * rowH, w:boxW, h:boxH }); rows.set(d, Math.max(rows.get(d) || 0, row + 1)); };
  for (const n of names) if (depth.has(n)) place(n, depth.get(n), rows.get(depth.get(n)) || 0);
  for (const n of names) {
    if (depth.has(n)) continue;
    const to = parts.calls.find(c => c.from === n && pos.has(c.to)), at = to ? pos.get(to.to) : null;
    const d = at ? (at.x - 20) / colW + 1 : 0, row = at ? (at.y - 20) / rowH : rows.get(0) || 0;
    depth.set(n, d);
    place(n, d, [...pos.values()].some(p => p.x === 20 + d * colW && p.y === 20 + row * rowH) ? rows.get(d) || 0 : row);
  }
  const width = 40 + (Math.max(...depth.values(), 0) + 1) * colW, height = 40 + Math.max(...rows.values(), 1) * rowH;
  return { pos, width, height };
}

// The calls of the parts graph that a step of a run goes through: each call whose words name the step's kind of call.
const callsOfStep = (parts, op) => parts.calls.filter(c => c.what.split(" · ").includes(op));

// A run file's test, as the page's link from a test's page names it: its class and its test.
// testClass may be the short name ("CmcStatefulTest") or the full one; test is the exact method name.
function runsOfTest(runs, testClass, test) {
  const ofClass = c => !testClass || c === testClass || String(c).endsWith(`.${testClass}`);
  return runs.filter(r => ofClass(r.testClass) && (!test || r.test === test));
}

const States = { opWord, keyOf, componentOf, skipOfCase, skipsInJunit, machine, results, markOf, MARK, resultText, keyStates, replay, choices, walk, layout, partsLayout, callsOfStep, runsOfTest };
if (typeof module !== "undefined" && module.exports) module.exports = States;
else window.States = States;
})();
