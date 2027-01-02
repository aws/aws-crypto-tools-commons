// Tests of states.js, the state machine view of the Stateful runs page. Run: node --test test-servers/states.test.js
const test = require("node:test");
const assert = require("node:assert");
const St = require("./states.js");
const S = require("./stateful.js");

// A small map in the saved maps' shape: a local cache's cells with their states after.
const cell = (state, operation, after) => ({ id:`${state} | ${operation}`, state, operation, after, rules:[{ id:operation, text:`${operation} rule` }] });
const MAP = { schema:1, component:"LocalCmc", operations:["get", "put", "delete", "update usage", "clock step"],
  parts:{ parts:[{ name:"Callers", note:"", states:[], actions:["get"] }, { name:"Cache", note:"local", states:[], actions:["get"] },
    { name:"Test clock", note:"", states:[], actions:["clock step"] }],
  calls:[{ from:"Callers", to:"Cache", what:"get · put · delete · update usage" }, { from:"Test clock", to:"Cache", what:"clock step" }], faults:[] },
  states:["no entry", "fresh entry", "expired entry"],
  cells:[cell("no entry", "get", ["no entry"]), cell("no entry", "put", ["fresh entry"]), cell("fresh entry", "get", ["fresh entry"]),
    cell("fresh entry", "clock step", ["expired entry"]), cell("expired entry", "put", ["fresh entry"]), cell("fresh entry", "delete", ["no entry"])] };

// A run file: put a, get a, move the clock, put a; its order names each call's cell.
function runFile({ lang = "java-v1", passed = true, mode = "one-at-a-time", fixedCell = null, rejected = null } = {}) {
  const calls = [
    { id:"0.0", wave:0, lane:0, op:"Put", input:{ identifier:"a" }, result:"ok" },
    { id:"1.0", wave:1, lane:0, op:"Get", input:{ identifier:"a" }, result:"hit" },
    { id:"2.0", wave:2, lane:0, op:"Put", input:{ identifier:"a" }, result:"ok" },
    { id:"3.0", wave:3, lane:0, op:"Get", input:{ identifier:"a" }, result:"miss" }];
  const order = [{ call:"0.0", cell:"no entry | put", after:{} }, { call:"1.0", cell:"fresh entry | get", after:{} },
    { call:"2.0", cell:"expired entry | put", after:{} }];
  return S.parseRun({ schema:1, testClass:"CmcStatefulTest", test:"singleThreadedAsTimeMoves", language:lang, component:"LocalCmc", mode, fixedCell,
    passed, rules:[], calls, order, initial:{}, ...(rejected ? { failure:{ wave:3, rejected:[{ call:"3.0", rule:"hit" }] } } : {}) }, "r.json", "MPL");
}

test("the arrows come from each cell's states after, and a call that keeps the state is a loop", () => {
  const m = St.machine(MAP);
  assert.deepStrictEqual(m.arrows.map(a => `${a.from} -${a.op}-> ${a.to}`), ["no entry -put-> fresh entry",
    "fresh entry -clock step-> expired entry", "expired entry -put-> fresh entry", "fresh entry -delete-> no entry"]);
  assert.deepStrictEqual(m.loops.get("no entry").map(l => l.op), ["get"]);
  assert.strictEqual(m.start, "no entry");
  assert.strictEqual(m.old, false);
});

test("a map saved before cells had their states after draws no arrows and says it is old", () => {
  const m = St.machine({ ...MAP, cells:MAP.cells.map(({ after, ...c }) => c) });
  assert.deepStrictEqual(m.arrows, []);
  assert.strictEqual(m.old, true);
});

test("each cell's result is from the runs that sent it, per language", () => {
  const res = St.results(MAP, [runFile(), runFile({ lang:"rust-v1", passed:false, rejected:true })]);
  assert.strictEqual(St.resultText(res.get("no entry | put")), "passed in java and rust");
  // The rejected get of a after the expired put: the key is fresh by the map, so the get of a fresh entry failed in rust.
  assert.strictEqual(St.markOf(res.get("fresh entry | get")), "fail");
  assert.strictEqual(St.resultText(res.get("fresh entry | get")), "failed in rust, passed in java");
  assert.strictEqual(St.resultText(res.get("fresh entry | delete")), "no test ran it");
  assert.strictEqual(St.markOf(St.results(MAP, [runFile(), runFile({ lang:"rust-v1", passed:false, rejected:true })], "java").get("fresh entry | get")), "pass");
});

test("a fixed run that failed fails its own cell", () => {
  const res = St.results(MAP, [runFile({ mode:"fixed", passed:false, fixedCell:"expired entry | put" })]);
  assert.strictEqual(St.markOf(res.get("expired entry | put")), "fail");
  assert.strictEqual(St.markOf(res.get("no entry | put")), "pass");
});

test("a replay gives each key's state after each step, from the map", () => {
  const steps = St.replay(MAP, runFile());
  assert.deepStrictEqual(steps.map(s => `${s.from} -${s.op}-> ${s.to}`), ["no entry -put-> fresh entry",
    "fresh entry -get-> fresh entry", "expired entry -put-> fresh entry"]);
  assert.strictEqual(steps[1].keys.get("a"), "fresh entry");
});

test("a replay takes the run's next call on the key when the cell has more than one state after", () => {
  const map = { ...MAP, cells:MAP.cells.map(c => c.id === "fresh entry | get" ? { ...c, after:["fresh entry", "expired entry"] } : c) };
  assert.strictEqual(St.replay(map, runFile())[1].to, "expired entry");
});

test("walk it yourself goes from the start along the picked cells and says how the runs did", () => {
  const res = St.results(MAP, [runFile()]);
  const w = St.walk(MAP, res, ["no entry | put", "fresh entry | delete", "fresh entry | get"]);
  assert.deepStrictEqual(w.steps.map(s => [s.to, s.mark]), [["fresh entry", "pass"], ["no entry", "none"]]);
  assert.strictEqual(w.at, "no entry");
  assert.deepStrictEqual(St.choices(MAP, res, "fresh entry").map(c => c.op), ["get", "clock step", "delete"]);
});

test("a step's calls in the parts graph are the calls that name its kind of call", () => {
  assert.deepStrictEqual(St.callsOfStep(MAP.parts, "clock step").map(c => c.from), ["Test clock"]);
  assert.deepStrictEqual(St.callsOfStep(MAP.parts, "put").map(c => c.from), ["Callers"]);
});

test("the layout puts the start at the left and gives each state its own place", () => {
  const l = St.layout(St.machine(MAP));
  const xs = [...l.pos.values()];
  assert.strictEqual(Math.min(...xs.map(p => p.x)), l.pos.get("no entry").x);
  assert.strictEqual(new Set(xs.map(p => `${p.x},${p.y}`)).size, 3);
  assert.ok(xs.every(p => p.x >= 0 && p.y >= 0 && p.x + p.w <= l.width && p.y + p.h <= l.height));
});

test("the parts graph goes left to right from the callers, and a clock sits right of what it calls", () => {
  const p = St.partsLayout(MAP.parts);
  assert.ok(p.pos.get("Cache").x > p.pos.get("Callers").x);
  assert.ok(p.pos.get("Test clock").x > p.pos.get("Cache").x);
  assert.strictEqual(p.pos.get("Test clock").y, p.pos.get("Cache").y);
});

test("a test's runs are the runs of its class and test", () => {
  const runs = [runFile(), { ...runFile(), testClass:"CmcTransitionTest" }];
  assert.strictEqual(St.runsOfTest(runs, "CmcStatefulTest", "singleThreadedAsTimeMoves").length, 1);
});

// ---------- the tab's HTML (states-view.js) ----------
const V = require("./states-view.js");

test("the tab draws the parts graph, an arrow per state after with its result, and the test of a picked call", () => {
  const h = V.tabHtml({ map:MAP, runs:[runFile()], lang:"", langs:["java"], picked:"no entry | put", step:0, picks:[] });
  assert.match(h, /<svg class="parts"/);
  assert.match(h, /class="lab pass" data-mcell="no entry \| put">put</);
  assert.match(h, /class="lab none" data-mcell="fresh entry \| delete">delete</);
  assert.match(h, /data-test-cls="CmcStatefulTest" data-test-name="singleThreadedAsTimeMoves"/);
  assert.match(h, /LocalCmc · 3 of 6 calls tested/);
});

test("a map with more states than the graph holds is a table of states and calls", () => {
  const states = Array.from({ length:V.MAX_DRAWN + 1 }, (_, i) => `s${i}`);
  const map = { ...MAP, states, cells:states.map((s, i) => cell(s, "get", [states[(i + 1) % states.length]])) };
  const h = V.tabHtml({ map, runs:[], lang:"", langs:[], step:0, picks:[] });
  assert.match(h, /class="grid machine-table"/);
  assert.doesNotMatch(h, /<svg class="machine"/);
});

test("the played step lights its arrow and its call in the parts graph", () => {
  const h = V.tabHtml({ map:MAP, runs:[runFile()], lang:"", langs:[], step:0, picks:[], testClass:"CmcStatefulTest", test:"singleThreadedAsTimeMoves" });
  assert.match(h, /<g class="arrow pass now">/);
  assert.match(h, /<g class="pcall pass now">/);
  // No run moved the clock, so the clock's call to the cache is not run.
  assert.match(h, /<g class="pcall none">.*clock step/);
  assert.match(h, /Play a run: single threaded as time moves/);
});

test("an old map draws no walk and no arrows, and says its runs are too old", () => {
  const h = V.tabHtml({ map:{ ...MAP, cells:MAP.cells.map(({ after, ...c }) => c) }, runs:[runFile()], lang:"", langs:[], step:0, picks:[] });
  assert.match(h, /runs are older than the state machine view/);
  assert.doesNotMatch(h, /Walk it yourself|data-wpick|<svg/);
});

test("a test's runs match its method exactly, and its class by short or full name", () => {
  const full = { ...runFile(), testClass:"aws.x.CmcStatefulTest" }, longer = { ...full, test:"singleThreadedAsTimeMovesFast" };
  assert.deepStrictEqual(St.runsOfTest([full, longer], "CmcStatefulTest", "singleThreadedAsTimeMoves"), [full]);
});

test("a fixed run is of the cache its test names, not the model its file names", () => {
  const r = { ...runFile({ mode:"fixed", fixedCell:"no entry | put" }), test:"SynchronizedLocalCmc.3" };
  assert.strictEqual(St.componentOf(r), "SynchronizedLocalCmc");
  assert.strictEqual(St.markOf(St.results({ ...MAP, component:"SynchronizedLocalCmc" }, [r]).get("no entry | put")), "pass");
});

test("a stateful test's runs are of the cache its name makes, not the model its file names", () => {
  const r = { ...runFile({ mode:"parallel" }), test:"multiThreadedCacheFollowsLocalCmcRulesAsTimeMoves" };
  assert.strictEqual(St.componentOf(r), "SynchronizedLocalCmc");
  assert.strictEqual(St.componentOf({ ...r, test:"noCacheNeverReturnsAnEntry" }), "NoCache");
  assert.strictEqual(St.markOf(St.results(MAP, [r]).get("no entry | put")), "none");
});

test("a fixed test that passed passes its own cell, even a clock step that moves no entry", () => {
  const r = { ...runFile({ lang:"rust-v1", mode:"fixed", fixedCell:"fresh entry | clock step" }), test:"LocalCmc.4", steps:[], clockCells:[] };
  assert.strictEqual(St.resultText(St.results(MAP, [r]).get("fresh entry | clock step")), "passed in rust");
});

test("a run's clock step cells pass with the run", () => {
  const r = { ...runFile(), clockCells:["fresh entry | clock step"] };
  assert.strictEqual(St.markOf(St.results(MAP, [r]).get("fresh entry | clock step")), "pass");
});

test("a fixed test a known bug skipped is a skip with its bug id, not a failure", () => {
  const xml = `<testcase name="[cmc] LocalCmc, no entry: put rust-v1" classname="x"><skipped message="KNOWN BUG rust-bug &#8212; declared for rust-v1"/></testcase>`;
  const skips = St.skipsInJunit(xml);
  assert.deepStrictEqual(skips, [{ component:"LocalCmc", cell:"no entry | put", lang:"rust", bug:"rust-bug" }]);
  const failed = { ...runFile({ lang:"rust-v1", mode:"fixed", fixedCell:"no entry | put", passed:false }), test:"LocalCmc.1", steps:[] };
  const r = St.results(MAP, [failed], "", skips).get("no entry | put");
  assert.strictEqual(St.markOf(r), "skip");
  assert.strictEqual(St.resultText(r), "skipped in rust for known bug rust-bug");
});

test("a call's transition tests fold into one line with their servers", () => {
  const runs = ["java-v1", "rust-v1"].map(lang => ({ ...runFile({ lang, mode:"fixed", fixedCell:"no entry | put" }), test:"LocalCmc.1", key:lang }));
  const h = V.detailHtml(MAP, St.results(MAP, runs), "no entry | put");
  assert.match(h, /the test of no entry \| put<\/a> · 2 runs, all pass · /);
  assert.doesNotMatch(h.replace(/<[^>]*>/g, ""), /LocalCmc\.1/);
});
