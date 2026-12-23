// Run with: node --test dashboard/test-servers/stateful.test.js
// Tests what each tab of the Stateful runs page works out from run files (stateful.js), and draws the page's
// tabs from those runs with no GitHub token.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const S = require("./stateful.js");
const { zipOf } = require("../testing.js");

const read = f => fs.readFileSync(path.join(__dirname, f), "utf8");

const RULES = [
  { id:"put", text:"PutCacheEntry stores the entry", allowed:true, target:"spec/framework/cryptographic-materials-cache.md#put-cache-entry",
    quote:"The CMC MUST create a new cache entry for the specified cache ID." },
  { id:"hit", text:"the latest put, before its TTL: hit", allowed:true, target:"", quote:"" },
  { id:"miss-expired", text:"past TTL: miss", allowed:true, target:"", quote:"" },
  { id:"broken-not-latest-put", text:"a hit returns an entry that was never put", allowed:false, target:"", quote:"" },
];
const entry = put => `Entry[put=${put}, creationTime=1, expiryTime=2, messagesUsed=0, bytesUsed=0]`;
// A run on one server: wave 0 puts a, wave 1 has two callers that both get a. With fail set, the second get
// returns an entry nobody put, so the checker rejects it.
function runJson({ language = "rust-v1", mode = "parallel", passed = true, fail = false, shrunk = null, seed = "7",
  test = "stormTrackingCacheFollowsStormTrackingRules", secondResult = entry("p1") } = {}) {
  const calls = [
    { id:"0.0", wave:0, lane:0, op:"Put", input:{ identifier:"a", put:"p1" }, result:"ok", error:false, start:0, end:2, clock:1000, clockEnd:1000 },
    { id:"1.0", wave:1, lane:0, op:"Get", input:{ identifier:"a" }, result:entry("p1"), error:false, start:5, end:9, clock:2000, clockEnd:2000 },
    { id:"1.1", wave:1, lane:1, op:"Get", input:{ identifier:"a" }, result:fail ? entry("never") : secondResult, error:false, start:4, end:6, clock:2000, clockEnd:2000 },
  ];
  const s1 = { entries:{ a:{ put:"p1" } }, hitSincePut:[] }, s2 = { entries:{ a:{ put:"p1" } }, hitSincePut:["a"] };
  const order = fail
    ? [{ call:"0.0", rule:"put", after:s1 }, { call:"1.0", rule:"hit", after:s2 }]
    : [{ call:"0.0", rule:"put", after:s1 }, { call:"1.1", rule:"hit", after:s2 }, { call:"1.0", rule:"hit", after:s2 }];
  return { schema:1, testClass:"aws.CmcStatefulTest", test, language, component:"StormTrackingCmc", mode, seed,
    callsPerWave:2, waves:2, passed:passed && !fail, shrunk, rules:RULES, calls,
    clockSteps:[{ wave:1, at:7, clock:3000 }], initial:{ entries:{}, hitSincePut:[] }, order,
    failure:fail ? { wave:1, statesBefore:1, rejected:[{ call:"1.1", rule:"broken-not-latest-put" }], message:"no order" } : undefined };
}
const parse = (opts, file = "f.json", lib = "MPL") => S.parseRun(runJson(opts), file, lib);

test("a run's steps chain the model's states: each step's before is the step before's after", () => {
  const run = parse();
  assert.strictEqual(run.steps.length, 3);
  assert.deepStrictEqual(run.steps[0].before, { entries:{}, hitSincePut:[] });
  assert.strictEqual(run.steps[1].before, run.steps[0].after);
  assert.strictEqual(run.steps[1].rule.id, "hit");
  assert.strictEqual(run.stepOfCall.get("1.0"), 2);
  assert.strictEqual(run.lanes, 2);
  assert.strictEqual(run.lang, "rust");
  assert.strictEqual(S.parseRun({ ...runJson(), schema:2 }), null, "a file of another schema is skipped");
});

test("the coverage map counts each rule per server, and says never reached for a rule no run matched", () => {
  const runs = [parse(), parse({ language:"go-v1", fail:true }), parse({ language:"go-v1", shrunk:{ from:"f.json", tries:1, callsBefore:3 } }, "s.json")];
  const cov = S.coverage(runs);
  assert.deepStrictEqual(cov.langs, ["go", "rust"]);
  const rows = Object.fromEntries(cov.groups[0].rows.map(r => [r.rule.id, r]));
  const ran = cov.groups[0].ran;
  assert.deepStrictEqual(S.coverageCell(rows.hit, ran, "rust"), { state:"pass", text:"2 times" });
  // The shrunk run is the failed run cut down, so it is not counted again.
  assert.deepStrictEqual(S.coverageCell(rows.hit, ran, "go"), { state:"pass", text:"1 time" });
  assert.deepStrictEqual(S.coverageCell(rows["miss-expired"], ran, "rust"), { state:"fail", text:"never reached" });
  assert.deepStrictEqual(S.coverageCell(rows["broken-not-latest-put"], ran, "go"), { state:"fail", text:"broken 1 time" });
  assert.deepStrictEqual(S.coverageCell(rows["broken-not-latest-put"], ran, "rust"), { state:"pass", text:"never broken" });
  assert.deepStrictEqual(S.coverageCell(rows.hit, ran, "java"), { state:"zero", text:"not run" });
  // Rules a call may match come before the rules a call may break.
  assert.strictEqual(cov.groups[0].rows[cov.groups[0].rows.length - 1].rule.allowed, false);
  assert.deepStrictEqual(S.neverReached(cov).map(n => [n.rule.id, n.langs]), [["miss-expired", ["go", "rust"]]]);
});

test("the timeline's order line goes through each call's bar, never back in time", () => {
  const run = parse();
  const t = S.timeline(run, { width:1000 });
  assert.strictEqual(t.bars.length, 3);
  assert.strictEqual(t.to, 9);
  let last = -Infinity;
  for (const p of t.order) {
    const bar = t.bars.find(b => b.step === p.step);
    assert.ok(p.x >= bar.x - 1e-9 && p.x <= bar.x + bar.w + 1e-9, "the point is on its call's bar");
    assert.ok(p.x >= last, "the line never goes back in time");
    last = p.x;
  }
  assert.strictEqual(t.steps[0].x, 7 / 9 * 1000);
  const w1 = S.waveRange(run, 1);
  assert.strictEqual(w1.wave, 1);
  assert.ok(w1[0] < 4 && w1[0] > 2 && w1[1] > 9, "wave 1's calls run from 4 to 9 ms");
  // Zoomed to wave 1, the put of wave 0 is left of the view.
  assert.ok(S.timeline(run, { from:4, to:9, width:1000 }).bars[0].x < 0);
});

test("a failed run's failing wave is marked on the timeline, and its rejected call names the rule it breaks", () => {
  const run = parse({ fail:true });
  const t = S.timeline(run);
  assert.deepStrictEqual(t.bands.map(b => b.failed), [false, true]);
  assert.strictEqual(run.failure.rejected[0].call.id, "1.1");
  assert.strictEqual(run.failure.rejected[0].rule.text, "a hit returns an entry that was never put");
  assert.strictEqual(t.bars.find(b => b.call.id === "1.1").step, null, "a rejected call has no step");
});

test("results are words two servers can compare, and data keys are numbered by first use", () => {
  assert.strictEqual(S.resultText({ result:entry("wave 2 call 3") }), "hit wave 2 call 3");
  assert.strictEqual(S.resultText({ result:"miss" }), "miss");
  assert.strictEqual(S.resultText({ result:"threw InFlightTTLExceeded: waited", error:true }), "threw InFlightTTLExceeded");
  const keys = new Map(), k1 = "ab".repeat(20), k2 = "cd".repeat(20);
  assert.deepStrictEqual([k1, k2, k1, "sha256:0123456789ab"].map(r => S.resultText({ result:r }, keys)),
    ["data key #1", "data key #2", "data key #1", "data key #3"]);
  assert.strictEqual(S.keyText(k2, keys), "data key #2");
  assert.strictEqual(S.keyText("a", keys), "a");
  assert.strictEqual(S.opText({ op:"UpdateUsage", input:{ identifier:"b", bytesUsed:5 } }), "update b +5 bytes");
  assert.strictEqual(S.opText({ op:"Encrypt", input:{ client:"first", length:40 } }), "encrypt first 40B");
});

test("a step's change is the keys that it added, removed or changed", () => {
  const d = S.stateDiff({ entries:{ a:{ put:"p1" }, b:{ put:"p2" } }, hits:[] },
    { entries:{ a:{ put:"p3" }, c:{ put:"p4" } }, hits:["a"] });
  assert.deepStrictEqual([...d.changed].sort(), ["entries.a", "hits"]);
  assert.deepStrictEqual([...d.added], ["entries.c"]);
  assert.deepStrictEqual([...d.removed], ["entries.b"]);
  assert.strictEqual(S.stateDiff({ a:1 }, { a:1 }).changed.size, 0);
});

test("compare lines up each server's calls and marks the calls whose results differ", () => {
  const cmp = S.compare([parse(), parse({ language:"go-v1", secondResult:"miss" })]);
  assert.deepStrictEqual(cmp.langs, ["rust", "go"]);
  assert.deepStrictEqual(cmp.rows.map(r => r.key), ["0.0", "1.0", "1.1"]);
  assert.deepStrictEqual(cmp.rows.map(r => r.differs), [false, false, true]);
  assert.strictEqual(cmp.rows[2].cells.go.text, "miss");
  assert.strictEqual(cmp.differing, 1);
  assert.deepStrictEqual(cmp.seeds, ["7"]);
  const tests = S.comparable([parse(), parse({ language:"go-v1" }), parse({ mode:"one-at-a-time" })]);
  assert.deepStrictEqual(tests.map(t => [t.mode, t.runs.length]), [["one-at-a-time", 1], ["parallel", 2]]);
});

test("each failed run is paired with its shrunk run", () => {
  const full = parse({ fail:true }, "T.m.parallel.json");
  const small = parse({ fail:true, shrunk:{ from:"T.m.parallel.json", tries:4, callsBefore:9 } }, "T.m.parallel-shrunk.json");
  const lone = parse({ language:"go-v1", fail:true }, "T.m.parallel.json");
  const fails = S.failures([parse(), full, small, lone]);
  assert.strictEqual(fails.length, 2);
  assert.strictEqual(fails.find(f => f.full === full).shrunk, small);
  assert.strictEqual(fails.find(f => f.full === lone).shrunk, null, "a run on another server does not take it");
});

test("the run files are read out of a report zip", async () => {
  const loader = new Function("localStorage", "sessionStorage", "location", "history",
    read("loader.js") + "\nreturn { zipEntries, zipText };")({ getItem:() => "" }, { getItem:() => null }, { search:"" }, {});
  const zip = zipOf({
    "mpl/test-server/tests/build/test-results/stateful-runs/rust-v1/T.m.parallel.json": JSON.stringify(runJson()),
    "mpl/test-server/tests/build/test-results/TEST-x.xml": "<testsuite/>",
  });
  const runs = await S.runsInZip(zip, loader.zipEntries(zip), loader.zipText, "MPL");
  assert.strictEqual(runs.length, 1);
  assert.strictEqual(runs[0].key, "MPL/rust-v1/T.m.parallel.json");
});

// The page's script with no GitHub token, so it loads nothing, with DATA filled in by the test.
function page() {
  const el = () => ({ innerHTML:"", value:"", dataset:{}, style:{}, addEventListener() {}, focus() {} });
  const els = {};
  const storage = { getItem:() => null, setItem() {}, removeItem() {} };
  const doc = { getElementById:id => els[id] || (els[id] = el()), addEventListener() {} };
  const inline = read("stateful.html").split("<script>")[1].split("</script>")[0];
  const code = read("loader.js") + "\n" + read("../checks.js") + "\nconst Checks = window.Checks;\nwindow.Stateful = Stateful;\n" + inline
    + "\nreturn { ui, DATA, draw, emptyHtml, coverageHtml, stepHtml, compareHtml, smallestHtml, timelineHtml, stateHtml, spaceHtml,"
    + " MAPS, HISTORY, machineHtml, loaded: () => { spaceKey = ui.source; }, els:document };";
  return new Function("window", "document", "location", "localStorage", "sessionStorage", "history", "Stateful", code)(
    {}, doc, { search:"", origin:"http://x", hash:"" }, storage, storage, { replaceState() {} }, S);
}

test("every tab draws words for a passing run, a failed run and its shrunk run", () => {
  const p = page();
  const full = parse({ fail:true }, "T.m.parallel.json");
  const small = parse({ fail:true, shrunk:{ from:"T.m.parallel.json", tries:4, callsBefore:3 } }, "T.m.parallel-shrunk.json");
  const runs = [parse(), parse({ language:"go-v1" }), full, small];
  p.DATA.MPL = { phase:"done", runs };
  const cov = p.coverageHtml(runs);
  assert.match(cov, /never reached/);
  assert.match(cov, /The CMC MUST create a new cache entry/);
  assert.match(cov, /data-spec="spec\/framework\/cryptographic-materials-cache.md#put-cache-entry"/);
  assert.match(cov, /no spec requirement says this/);
  p.ui.run = runs[0].key; p.ui.step = 1;
  const step = p.stepHtml(runs[0]);
  assert.match(step, /Step 2 of 3/);
  assert.match(step, /the latest put, before its TTL: hit/);
  assert.match(step, /<span class="mark changed">changed<\/span>/, "the hit changes hitSincePut");
  assert.match(step, /class="bar sel"/, "the step's bar is outlined on the timeline");
  const tl = p.timelineHtml(full, true);
  assert.match(tl, /class="band failed"/);
  assert.match(tl, /class="bar rejected/);
  assert.match(tl, /Wave 1: no one-at-a-time order/);
  const smallest = p.smallestHtml(runs);
  assert.strictEqual(p.ui.run, small.key, "the Smallest failure tab opens the shrunk run first");
  assert.match(smallest, /Open the full run \(3 calls\)/);
  assert.match(smallest, /3 calls of 3/);
  assert.match(p.compareHtml(runs), /Every server gave every call the same result|differ/);
  assert.match(p.stateHtml({ entries:{} }, { entries:{} }), /none/, "an empty map says none, not a blank");
});

test("with no stateful tests, the page says so in words", () => {
  const p = page();
  for (const lib of ["MPL", "ESDK"]) p.DATA[lib] = { phase:"done", runs:[] };
  assert.match(p.emptyHtml(), /No stateful tests yet/);
  delete p.DATA.ESDK;
  assert.match(p.emptyHtml(), /Reading the stateful runs/);
});

// A transition map of one cache type with three cells, and run files that hit some of them.
const MAP = { schema:1, component:"StormTrackingCmc", operations:["get", "put"], states:["no entry", "fresh entry"],
  cells:[
    { id:"no entry | get", state:"no entry", operation:"get", rules:[{ id:"storm-miss-no-entry", text:"no entry put: miss" }],
      path:[], call:{ op:"get", key:"a", expect:["storm-miss-no-entry"], text:"get a" } },
    { id:"no entry | put", state:"no entry", operation:"put", rules:[{ id:"storm-put", text:"put" }],
      path:[], call:{ op:"put", key:"a", expect:["storm-put"], text:"put a" } },
    { id:"fresh entry | get", state:"fresh entry", operation:"get", rules:[{ id:"storm-hit", text:"hit" }],
      path:[{ op:"put", key:"a", text:"put a" }], call:{ op:"get", key:"a", expect:["storm-hit"], text:"get a" } },
  ] };
// A run of the map's component whose steps hit the cells given, and whose calls 1.0 and 1.1 overlapped on "no entry".
function cellRun({ mode = "parallel", cells = [], fixedCell, language = "rust-v1", passed = true, file = mode + ".json" } = {}) {
  const json = runJson({ language, mode });
  json.component = "StormTrackingCmc";
  json.passed = passed;
  json.order = json.order.map((s, i) => ({ ...s, cell:cells[i] }));
  json.overlaps = mode === "parallel" ? [{ cell:"no entry | get + get", calls:["1.0", "1.1"] }] : [];
  json.clockCells = [];
  if (fixedCell) json.fixedCell = fixedCell;
  return S.parseRun(json, file, "MPL");
}

test("the input space counts the cells that fixed tests passed and random runs hit, for one server", () => {
  const fixed = cellRun({ mode:"fixed", cells:["no entry | put", "fresh entry | get"], fixedCell:"fresh entry | get", file:"f1.json" });
  const failed = cellRun({ mode:"fixed", cells:["no entry | get"], fixedCell:"no entry | get", passed:false, file:"f2.json" });
  const random = cellRun({ cells:["no entry | put", "fresh entry | get", "fresh entry | get"] });
  const other = cellRun({ cells:["no entry | get"], language:"go-v1" });
  const space = S.inputSpace(MAP, [fixed, failed, random, other].map(S.cellsOfRun), "rust");
  assert.strictEqual(space.total, 3);
  assert.strictEqual(space.fixedHit, 1, "only the passing fixed test of its own cell counts");
  assert.strictEqual(space.randomHit, 2);
  assert.deepStrictEqual(space.cells.get("fresh entry | get").at, { key:fixed.key, step:1 }, "a cell opens its fixed test first");
  assert.deepStrictEqual(S.inputCell(space.cells.get("no entry | get")), { state:"fail", text:"fixed test failed", sub:"no random run", f:0.15 });
  assert.strictEqual(S.inputCell(space.cells.get("fresh entry | get")).state, "pass");
  assert.deepStrictEqual(S.inputCell(undefined), { state:"na", text:"can't be reached" });
});

test("overlap cells count the parallel runs that had two calls on one key at the same time", () => {
  const hits = [cellRun({}), cellRun({ file:"b.json" }), cellRun({ mode:"one-at-a-time" })].map(S.cellsOfRun);
  const o = S.overlapSpace(hits, "StormTrackingCmc", "rust", MAP.states, MAP.operations);
  assert.deepStrictEqual(o.pairs, ["get + get", "get + put", "put + put"]);
  assert.strictEqual(o.cells.get("no entry | get + get").count, 2);
  assert.strictEqual(o.hit, 1);
});

test("random-run coverage over time counts every cell any run up to then hit", () => {
  const day = cells => ({ at:"2026-12-18T00:00:00Z", hits:[S.cellsOfRun(cellRun({ cells }))] });
  const points = S.coverageOverTime(MAP, [day(["no entry | get"]), day(["no entry | put"]), day([])], "rust");
  assert.deepStrictEqual(points.map(p => p.hit), [1, 2, 2]);
  assert.strictEqual(points[0].total, 3);
});

test("the Input space view draws words in every cell and links each hit cell to a run", () => {
  const p = page();
  const random = cellRun({ cells:["no entry | put", "fresh entry | get"] });
  p.DATA.MPL = { phase:"done", runs:[random], run:{ repo:"aws/aws-crypto-tools-commons", headSha:"0".repeat(40), branch:"b" } };
  p.loaded();
  p.MAPS.StormTrackingCmc = MAP;
  p.HISTORY.MPL = Object.assign([{ at:"2026-12-18T00:00:00Z", hits:[S.cellsOfRun(random)] }], { branch:"b" });
  const h = p.spaceHtml([random]);
  assert.match(h, /random runs<\/b> hit 2 \(66%\)/);
  assert.match(h, /no fixed test ran/);
  assert.match(h, /data-open="MPL\/rust-v1\/parallel.json" data-step="1"/);
  assert.match(h, /Calls that overlapped/);
  assert.match(h, /not seen/);
  assert.match(h, /66%<\/text>/, "the line's point says its share");
  assert.doesNotMatch(h, /<span class="cell[^"]*"[^>]*><\/span>/, "no cell is blank");
});

test("a branch with no saved map says it has none yet, not that the map couldn't be read", () => {
  const p = page();
  p.DATA.MPL = { phase:"done", runs:[parse()] };
  p.loaded();
  p.ui.mComponent = "LocalCmc"; p.ui.component = "LocalCmc";
  p.MAPS.LocalCmc = { missing:true };
  assert.match(p.machineHtml([]), /This branch has no saved map of LocalCmc yet/);
  assert.match(p.spaceHtml([]), /This branch has no saved map of LocalCmc's cells yet/);
  assert.doesNotMatch(p.machineHtml([]), /Couldn't read/);
});
