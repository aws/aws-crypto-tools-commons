// dashboard/test-servers/states-view.js: the HTML of the State machine tab of the Stateful runs page, from
// states.js's model of a map and its runs. The page (stateful.html) reads the maps and runs and wires the clicks;
// this file only writes HTML, so states.test.js can check what it shows.
//
// Clicks the page wires: data-mcell (an arrow, a loop or a table cell: show its test), data-mlang (results in one
// language, or "" for the worst of every language), data-wpick / data-wback / data-wreset (walk it yourself),
// data-test-cls with data-test-name (open the test), data-open with data-step (open a run on Step through), and the
// slider #mslider and the run box #mrun (play a run).
(function () {
"use strict";
const St = typeof module !== "undefined" && module.exports ? require("./states.js") : window.States;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c]);
const plural = (n, w) => `${n} ${n === 1 ? w : `${w}s`}`;
// The largest state machine drawn as a graph; a bigger one is a table of states and calls.
const MAX_DRAWN = 8;

// The parts and calls graph. lit: the calls of the step being played, which are drawn thicker.
// Each call is colored by the worst result of the map's cells of the kinds of call it names.
function partsSvg(parts, lit = [], map = null, res = new Map()) {
  const l = St.partsLayout(parts), litSet = new Set(lit.map(c => `${c.from}|${c.to}`));
  const markOfCall = c => { const ops = c.what.split(" · "), marks = map ? map.cells.filter(x => ops.includes(x.operation)).map(x => St.markOf(res.get(x.id))) : [];
    return marks.includes("fail") ? "fail" : marks.includes("pass") ? "pass" : marks.includes("skip") ? "skip" : "none"; };
  let h = `<svg class="parts" width="${l.width}" height="${l.height + 30}" viewBox="0 0 ${l.width} ${l.height + 30}">`;
  h += `<defs><marker id="pa" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto"><path d="M0,0 L10,5 L0,10 z" class="head"/></marker></defs>`;
  for (const c of parts.calls) {
    const a = l.pos.get(c.from), b = l.pos.get(c.to), [x1, y1, x2, y2] = ends(a, b);
    h += `<g class="pcall ${markOfCall(c)}${litSet.has(`${c.from}|${c.to}`) ? " now" : ""}"><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" marker-end="url(#pa)"/>`
      + `<text x="${(x1 + x2) / 2}" y="${(y1 + y2) / 2 - 6}" text-anchor="middle">${esc(c.what)}</text></g>`;
  }
  for (const p of parts.parts) {
    const at = l.pos.get(p.name);
    const faults = parts.faults.filter(f => f.part === p.name);
    h += `<g class="part"><rect x="${at.x}" y="${at.y}" width="${at.w}" height="${at.h}" rx="4"/>`
      + `<text x="${at.x + at.w / 2}" y="${at.y + (p.note ? 20 : 28)}" text-anchor="middle">${esc(p.name)}</text>`
      + (p.note ? `<text class="note" x="${at.x + at.w / 2}" y="${at.y + 36}" text-anchor="middle">${esc(p.note)}</text>` : "")
      + (faults.length ? `<text class="fault" x="${at.x + at.w / 2}" y="${at.y + at.h + 16}" text-anchor="middle">faults: ${esc(faults.map(f => f.what + (f.modeled ? "" : " (not in the model yet)")).join(" · "))}</text>` : "")
      + `</g>`;
  }
  return h + `</svg>`;
}

// Where a line from box a to box b leaves a and meets b, on their edges.
function ends(a, b, off = 0) {
  const ax = a.x + a.w / 2, ay = a.y + a.h / 2, bx = b.x + b.w / 2, by = b.y + b.h / 2;
  const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1, nx = -dy / len * off, ny = dx / len * off;
  const cut = (box, sx, sy) => { const tx = Math.abs(sx) ? box.w / 2 / Math.abs(sx) : Infinity, ty = Math.abs(sy) ? box.h / 2 / Math.abs(sy) : Infinity; return Math.min(tx, ty); };
  const ta = cut(a, dx, dy), tb = cut(b, dx, dy);
  return [ax + dx * ta + nx, ay + dy * ta + ny, bx - dx * tb + nx, by - dy * tb + ny].map(Math.round);
}

// Where a line from the middle of box toward (tx, ty) leaves the box.
function edge(box, tx, ty) {
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2, dx = tx - cx, dy = ty - cy;
  const t = Math.min(dx ? box.w / 2 / Math.abs(dx) : Infinity, dy ? box.h / 2 / Math.abs(dy) : Infinity, 1);
  return [Math.round(cx + dx * t), Math.round(cy + dy * t)];
}

// The state machine as a graph: a box per state with the calls that keep it, an arrow per state after.
// picked: the cell whose test is shown. now: the cell of the step being played.
function machineSvg(m, res, { picked = "", now = "" } = {}) {
  const l = St.layout(m);
  let h = `<svg class="machine" width="${l.width}" height="${l.height}" viewBox="0 0 ${l.width} ${l.height}">`;
  h += `<defs>${["pass", "fail", "skip", "none"].map(k => `<marker id="m-${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto"><path d="M0,0 L10,5 L0,10 z" class="head ${k}"/></marker>`).join("")}</defs>`;
  const pairs = new Set(m.arrows.map(a => `${a.from}|${a.to}`));
  const byPair = new Map();
  for (const a of m.arrows) { const k = `${a.from}|${a.to}`; (byPair.get(k) || byPair.set(k, []).get(k)).push(a); }
  for (const [k, as] of byPair) {
    const [from, to] = k.split("|");
    // Each arrow bows to its left, so the arrows of two states, one each way, sit apart.
    const a0 = l.pos.get(from), b0 = l.pos.get(to);
    const ax = a0.x + a0.w / 2, ay = a0.y + a0.h / 2, bx = b0.x + b0.w / 2, by = b0.y + b0.h / 2;
    const len = Math.hypot(bx - ax, by - ay) || 1, bow = pairs.has(`${to}|${from}`) ? 0.22 : 0.12;
    const qx = (ax + bx) / 2 + (by - ay) / len * len * bow, qy = (ay + by) / 2 - (bx - ax) / len * len * bow;
    const [x1, y1] = edge(a0, qx, qy), [x2, y2] = edge(b0, qx, qy);
    const marks = as.map(a => St.markOf(res.get(a.cell)));
    const worst = marks.includes("fail") ? "fail" : marks.includes("none") ? "none" : marks.includes("skip") ? "skip" : "pass";
    const on = as.some(a => a.cell === now) ? " now" : as.some(a => a.cell === picked) ? " picked" : "";
    h += `<g class="arrow ${worst}${on}"><path d="M${x1},${y1} Q${Math.round(qx)},${Math.round(qy)} ${x2},${y2}" marker-end="url(#m-${worst})"/>`;
    // The labels sit at the middle of the curve.
    const lx = Math.round((x1 + 2 * qx + x2) / 4), ly = Math.round((y1 + 2 * qy + y2) / 4);
    let dy = 4 - (as.length - 1) * 7;
    for (const a of as) {
      h += `<text x="${lx}" y="${ly + dy}" text-anchor="middle" class="lab ${St.markOf(res.get(a.cell))}" data-mcell="${esc(a.cell)}">${esc(a.op)}</text>`;
      dy += 14;
    }
    h += `</g>`;
  }
  for (const s of m.states) {
    const at = l.pos.get(s), loops = m.loops.get(s) || [];
    const isNow = loops.some(x => x.cell === now);
    h += `<g class="state${s === m.start ? " start" : ""}"><rect x="${at.x}" y="${at.y}" width="${at.w}" height="${at.h}" rx="4"/>`
      + `<text x="${at.x + at.w / 2}" y="${at.y + 20}" text-anchor="middle">${esc(s)}</text>`;
    if (loops.length) {
      h += `<text class="loops" x="${at.x + at.w / 2}" y="${at.y + 38}" text-anchor="middle">↻ ${loops.map(x =>
        `<tspan class="lab ${St.markOf(res.get(x.cell))}${x.cell === now && isNow ? " now" : ""}${x.cell === picked ? " picked" : ""}" data-mcell="${esc(x.cell)}">${esc(x.op)}</tspan>`).join(" · ")}</text>`;
    }
    h += `</g>`;
  }
  return h + `</svg>`;
}

// The state machine as a table, for a model with too many states to draw: a row per state, a column per kind of
// call, each cell the state it goes to and how the runs did.
function machineTable(map, m, res, { picked = "", now = "" } = {}) {
  const cells = new Map(map.cells.map(c => [c.id, c]));
  let h = `<table class="grid machine-table"><thead><tr><th>State</th>${m.operations.map(o => `<th>${esc(o)}</th>`).join("")}</tr></thead><tbody>`;
  for (const s of m.states) {
    h += `<tr><th class="rule">${esc(s)}</th>`;
    for (const op of m.operations) {
      const c = cells.get(`${s} | ${op}`);
      if (!c) { h += `<td class="faint">–</td>`; continue; }
      const mark = St.markOf(res.get(c.id)), to = Array.isArray(c.after) ? c.after.map(a => a === s ? "↻" : `→ ${a}`).join(" or ") : "";
      h += `<td class="lab ${mark}${c.id === now ? " now" : ""}${c.id === picked ? " picked" : ""}" data-mcell="${esc(c.id)}" title="${esc(`${s} | ${op}: ${St.resultText(res.get(c.id))}`)}">${St.MARK[mark]} ${esc(to)}</td>`;
    }
    h += `</tr>`;
  }
  return h + `</tbody></table>`;
}

// A test's name in plain words: "multiThreadedCacheFollowsLocalCmcRules" -> "multi threaded cache follows local CMC rules".
const words = t => String(t || "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/\bcmc\b/g, "CMC");
// A run in a few words: a transition test by the call it checks, a random run by its test and how it ran.
const runName = r => r.mode === "fixed" || r.fixedCell ? `the test of ${r.fixedCell || r.test}` : words(r.test);

// What a click on an arrow shows: the call, the spec requirements it checks, how the runs did, and their tests.
// The transition tests of the call fold into one line, since they are one case per server.
function detailHtml(map, res, id) {
  const c = map.cells.find(x => x.id === id);
  if (!c) return `<p class="sub">Click an arrow or a call to see its test.</p>`;
  const r = res.get(id);
  const to = Array.isArray(c.after) ? c.after.map(a => a === c.state ? "stays " + a : a).join(" or ") : "";
  let h = `<h3>${esc(c.state)} · ${esc(c.operation)}${to ? ` → ${esc(to)}` : ""}</h3>`;
  h += `<p>${St.MARK[St.markOf(r)]} ${esc(St.resultText(r))}</p>`;
  if ((c.rules || []).length) h += `<p class="sub">It checks: ${c.rules.map(x => esc(x.text)).join(" · ")}</p>`;
  const tests = new Map();
  for (const x of (r && r.runs) || []) { const k = x.fixedCell ? "fixed" : `${x.testClass}|${x.test}`; (tests.get(k) || tests.set(k, []).get(k)).push(x); }
  if (!tests.size) return h + `<p class="sub">No run sent this call.</p>`;
  const line = xs => { const bad = xs.filter(x => !x.passed).length;
    return `${bad ? "❌" : "✅"} <a href="#" data-test-cls="${esc(xs[0].testClass)}" data-test-name="${esc(xs[0].test)}">${esc(runName(xs[0]))}</a>`
      + ` · ${xs.length === 1 ? "" : `${xs.length} runs, ${bad ? `${bad} fail` : "all pass"} · `}${xs.map(x => `<a href="#" data-open="${esc(x.key)}" data-step="${x.step}">${esc(x.lang)}</a>`).join(" · ")}`; };
  return h + `<ul>${[...tests.values()].map(xs => `<li>${line(xs)}</li>`).join("")}</ul>`;
}

// Play a run: the run box, the slider, and the step's call with every key's state after it.
function replayHtml(map, runs, runKey, step) {
  if (!runs.length) return `<p class="sub">No run of this cache to play.</p>`;
  const run = runs.find(r => r.key === runKey) || runs[0];
  const steps = St.replay(map, run), i = Math.max(0, Math.min(steps.length - 1, step || 0)), s = steps[i];
  let h = `<p><select id="mrun">${runs.map(r => `<option value="${esc(r.key)}"${r === run ? " selected" : ""}>${esc(`${runName(r)} · ${r.lang} · ${r.mode === "fixed" ? "one call" : r.mode.replace(/-/g, " ")}${r.passed ? "" : " · failed"}`)}</option>`).join("")}</select></p>`;
  if (!s) return h + `<p class="sub">This run has no calls.</p>`;
  h += `<p class="stepbar"><button data-mmove="-1">◀</button> <input type="range" id="mslider" min="0" max="${steps.length - 1}" value="${i}"> <button data-mmove="1">▶</button> step ${i + 1} of ${steps.length}</p>`;
  h += `<p><strong>${esc(s.op)}${s.key ? ` ${esc(s.key)}` : ""}</strong>${s.from ? `: ${esc(s.from)} → ${esc(s.to || "?")}` : ""}${s.rule ? ` <span class="sub">· ${esc(s.rule)}</span>` : ""}</p>`;
  h += `<ul>${[...s.keys].map(([k, v]) => `<li>${k === s.key ? "<strong>" : ""}${esc(k)}: ${esc(v)}${k === s.key ? "</strong>" : ""}</li>`).join("")}</ul>`;
  if (!run.passed && i === steps.length - 1 && run.failure) h += `<p>❌ After this step, no order fits the model: ${esc(run.failure.message || "")}</p>`;
  return h;
}

// Walk it yourself: the steps so far, each with how the runs did, then the calls out of where the walk is.
function walkHtml(map, res, picks) {
  const w = St.walk(map, res, picks);
  let h = `<p class="sub">Start at ${esc(St.machine(map).start)} and pick the next call. Each step says whether a test ran it.</p>`;
  if (w.steps.length) h += `<ol>${w.steps.map(s => `<li>${St.MARK[s.mark]} ${esc(s.from)} · <strong>${esc(s.op)}</strong> → ${esc(s.to)} <span class="sub">· ${esc(s.text)}</span></li>`).join("")}</ol>`;
  h += `<p>Now: <strong>${esc(w.at)}</strong>. Next: ${St.choices(map, res, w.at).map(c => `<a href="#" data-wpick="${esc(c.cell)}" title="${esc(c.text)}">${St.MARK[c.mark]} ${esc(c.op)}</a>`).join(" · ")}`;
  if (w.steps.length) h += ` · <a href="#" data-wback>Back one</a> · <a href="#" data-wreset>Start again</a>`;
  return h + `</p>`;
}

// The whole tab. o: {map, runs (of every component), skips (States.skipsInJunit's), lang, langs, picked, runKey,
// step, picks, testClass, test, newer (where the view works, for a map with no states after)}.
function tabHtml(o) {
  const { map } = o;
  const runs = o.runs.filter(r => St.componentOf(r) === map.component);
  const res = St.results(map, runs, o.lang, o.skips || []), m = St.machine(map);
  const tested = map.cells.filter(c => ["pass", "fail"].includes(St.markOf(res.get(c.id)))).length, failed = map.cells.filter(c => St.markOf(res.get(c.id)) === "fail").length;
  // A map saved before cells had their state after can't say where a call goes, so nothing is drawn from it.
  if (m.old) return `<p>➖ This PR's runs are older than the state machine view, so it can't draw them.`
    + (o.newer ? ` It works from ${o.newer} on.` : "") + `</p>`;
  let h = `<p>Results in: ${[["", "worst of every language"], ...o.langs.map(l => [l, l])].map(([l, t]) => l === o.lang ? `<strong>${esc(t)}</strong>` : `<a href="#" data-mlang="${esc(l)}">${esc(t)}</a>`).join(" · ")}</p>`;
  // The run being played, so its call shows on both graphs.
  const own = o.testClass ? St.runsOfTest(runs, o.testClass, o.test) : runs;
  const played = own.find(r => r.key === o.runKey) || own[0];
  const steps = played ? St.replay(map, played) : [];
  const now = steps[Math.max(0, Math.min(steps.length - 1, o.step || 0))];
  if (map.parts) {
    h += `<h2>Parts and calls</h2>` + partsSvg(map.parts, now ? St.callsOfStep(map.parts, now.op) : [], map, res);
    const notYet = (map.parts.faults || []).filter(f => !f.modeled);
    if (notYet.length) h += `<p>➖ No test makes ${esc([...new Set(notYet.map(f => f.part))].join(" or "))} fail or slow down yet. The tests only send the cache's own calls.</p>`;
  }
  h += `<h2>${esc(map.component)} · ${tested} of ${plural(map.cells.length, "call")} tested${failed ? ` · ${failed} fail` : ""}</h2>`;
  h += m.states.length <= MAX_DRAWN ? machineSvg(m, res, { picked:o.picked, now:now && now.cell }) : machineTable(map, m, res, { picked:o.picked, now:now && now.cell });
  h += `<p class="sub">✅ a run passed it · ❌ a run failed it · ⚠ a known bug skipped it · ➖ no test ran it · ↻ calls that leave the key in the same state</p>`;
  h += `<div id="mdetail">${detailHtml(map, res, o.picked)}</div>`;
  h += `<h2>Play a run${o.test ? `: ${esc(words(o.test))}` : ""}</h2>`;
  if (o.testClass && !own.length) h += `<p class="sub">No run file of this test is of ${esc(map.component)}. Pick another cache above, or play every run.</p>` + replayHtml(map, runs, o.runKey, o.step);
  else h += replayHtml(map, own, played && played.key, o.step);
  h += `<h2>Walk it yourself</h2>` + walkHtml(map, res, o.picks || []);
  return h;
}

const StatesView = { words, runName, partsSvg, machineSvg, machineTable, detailHtml, replayHtml, walkHtml, tabHtml, MAX_DRAWN };
if (typeof module !== "undefined" && module.exports) module.exports = StatesView;
else window.StatesView = StatesView;
})();
