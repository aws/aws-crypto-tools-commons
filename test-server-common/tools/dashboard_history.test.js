// Run with: node --test test-server-common/tools/dashboard_history.test.js
// Tests how the daily history counts a run, made-up results only. Each case's r row is per language:
// [passed, failed, not supported, skipped by the other server, skipped].
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const H = require("./dashboard_history.js");

const results = {
  langs: ["java", "rust", "(none)"],
  built: [{ component: "library:java", commit: "a" }, { component: "library:rust", commit: "b" }],
  cases: [
    { c: "RawAesTest", n: "roundTrip", r: [[4, 0, 0, 0, 0], [4, 0, 0, 0, 0], [0, 0, 0, 0, 0]] },
    // Skipped in rust only because java lacks a feature: still passes in rust.
    { c: "RawAesTest", n: "pairs", r: [[2, 0, 0, 0, 0], [2, 0, 0, 1, 0], [0, 0, 0, 0, 0]] },
    { c: "KmsTest", n: "discovery", r: [[1, 0, 0, 0, 0], [0, 1, 0, 0, 0], [0, 0, 0, 0, 0]] },
    { c: "KmsTest", n: "mrk", r: [[0, 0, 3, 0, 0], [3, 0, 0, 0, 0], [0, 0, 0, 0, 0]] },
  ],
};

test("each language's tests that ran, of all the library's tests, and its passed and failed runs", () => {
  assert.deepStrictEqual(H.testsByLanguage(results), {
    java: { ran: 3, of: 4, passed: 7, failed: 0 },
    rust: { ran: 4, of: 4, passed: 9, failed: 1 },
  });
});

test("a test passes in every language when no language failed or lacks its feature", () => {
  assert.deepStrictEqual(H.everyLanguage(results), { n: 2, of: 4 });
});

test("a test is flaky when its result changed from the day before and both days built the same code", () => {
  const now = { built: H.builtOf(results), failing: H.failingOf(results) };
  assert.deepStrictEqual(now.failing, ["KmsTest.discovery rust"]);
  assert.deepStrictEqual(H.flakyOf({ built: now.built, failing: [] }, now), ["KmsTest.discovery rust"]);
  assert.deepStrictEqual(H.flakyOf({ built: "other code", failing: [] }, now), []);
  assert.deepStrictEqual(H.flakyOf(undefined, now), []);
});

test("a server's build time comes from the step that built it, and its start time from the step that runs the tests", () => {
  const steps = [{ name: "Build the java and c servers", conclusion: "success", started_at: "2026-12-21T07:27:00Z" },
    { name: "Run the test suite", conclusion: "success", started_at: "2026-12-21T07:28:00Z" }];
  const at = (t, lang, what, s) => `2026-12-21T07:${t}.5Z [launch-timing] ${lang} | ${what} | ${s}s`;
  const log = [
    at("27:40", "java", "server start (spawn to TCP ready)", "40.0"), at("27:40", "java", "TOTAL build + launch", "70.0"),
    at("27:40", "all", "launch stage (every server reachable)", "70.0"),
    // The test run: java and rust were built already, and old has no earlier build step.
    at("28:10", "java", "server start (spawn to TCP ready)", "6.0"), at("28:10", "java", "TOTAL build + launch", "6.1"),
    at("28:10", "rust", "server start (spawn to TCP ready)", "0.5"), at("28:10", "rust", "TOTAL build + launch", "0.5"),
    at("28:10", "old", "server start (spawn to TCP ready)", "1.0"), at("28:10", "old", "TOTAL build + launch", "31.0")].join("\n");
  assert.deepStrictEqual(H.timingsOf(steps, log, { rust: 120.5 }), {
    java: { build: 70, start: 6 }, rust: { build: 120.5, start: 0.5 }, old: { build: 31, start: 1 } });
  assert.deepStrictEqual(H.timingsOf([], "", { go: 50 }), { go: { build: 50, start: null } });
});

test("a day run twice keeps one row per library and language, and the newest numbers", () => {
  const day = n => ({ date: "2026-12-01", library: "MPL", language: "java", tests: { ran: n, of: 10 } });
  let h = H.mergeInto({}, [day(3)], [{ date: "2026-12-01", repo: "aws/x", n: 1, title: "t" }]);
  h = H.mergeInto(h, [day(5), { date: "2026-11-30", library: "MPL", language: "all" }], [{ date: "2026-12-01", repo: "aws/x", n: 1, title: "t" }]);
  assert.deepStrictEqual(h.rows.map(r => [r.date, r.language, r.tests && r.tests.ran]), [["2026-11-30", "all", undefined], ["2026-12-01", "java", 5]]);
  assert.strictEqual(h.merges.length, 1);
  assert.strictEqual(H.dayBefore(h, "MPL", "2026-12-01").date, "2026-11-30");
});

test("a run's rows: the library's row, and a row for each server with its known bugs and times", () => {
  const rows = H.runRows("MPL", "2026-12-01", { id: 1, conclusion: "success", minutes: 40 }, results,
    { java: { build: 60, start: 5 } }, { java: { bugs: ["b-1"], unsupported: ["mrk"] }, go: { bugs: [], unsupported: [] } }, null);
  assert.deepStrictEqual(rows.map(r => r.language), ["all", "go", "java", "rust"]);
  assert.deepStrictEqual(rows[2], { date: "2026-12-01", library: "MPL", language: "java", tests: { ran: 3, of: 4, passed: 7, failed: 0 },
    bugs: ["b-1"], unsupported: ["mrk"], build: 60, start: 5 });
  assert.strictEqual(rows[1].tests, null);
});

test("the counts in a check's cell, as the summaries write them", () => {
  assert.deepStrictEqual(H.cellCounts("lines", { state: "part", facts: { ran: 5, of: 9 } }), { ran: 5, of: 9 });
  assert.deepStrictEqual(H.cellCounts("mutants", { state: "part", facts: { caught: 3, notCaught: 1, notCovered: 2 } }), { caught: 3, of: 6 });
  assert.deepStrictEqual(H.cellCounts("duvet", { state: "part", facts: { share: { n: 4, of: 8 } } }), { covered: 4, of: 8 });
  assert.strictEqual(H.cellCounts("lines", { state: "err", facts: { ran: 1, of: 2 } }), null);
});

test("the dashboard's own code runs in Node, with GitHub a stand-in", async () => {
  const fetch = async url => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ url }), text: async () => "", clone() { return this; } });
  const D = H.dashboardCode("t", path.join(__dirname, "..", "..", "dashboard"), fetch);
  assert.ok(D.Checks.LIBRARIES.length > 0);
  assert.ok(D.Checks.summaries.tests && D.Checks.summaries.coverage && D.Checks.summaries.mutation && D.Checks.summaries.duvet);
  assert.strictEqual((await D.ghJson("repos/x")).url, "https://api.github.com/repos/x");
});

test("a run that ran no test keeps its result and has no test counts, so a graph shows a gap and not 0", () => {
  const rows = H.runRows("MPL", "2026-12-02", { id: 2, conclusion: "failure" }, { langs: ["java"], cases: [] }, {}, { java: { bugs: [], unsupported: [] } }, null);
  assert.deepStrictEqual(rows.map(r => [r.language, r.tests]), [["all", null], ["java", null]]);
  assert.strictEqual(rows[0].run.conclusion, "failure");
});

test("a server's known bugs are read at the commit the run built it from, else on the branch server-config.json named", async () => {
  const entry = (language, ref) => ({ language, configPath: "test-server", serverLocation: { url: `https://github.com/aws/${language}`, ref } });
  const files = { "aws/x:mpl/test-server/config/server-config.json@c0": { entries: [entry("java", "master"), entry("python", "dev"), entry("go", "gone")] },
    "aws/java:test-server/bug-config.json@j1": ["b-java"], "aws/python:test-server/bug-config.json@p1": ["b-python"] };
  const commits = { "aws/x:": [{ sha: "c0", commit: { committer: { date: "2026-12-01T00:00:00Z" } } }],
    "aws/python:dev": [{ sha: "p1", commit: { committer: { date: "2026-12-01T00:00:00Z" } } }] };
  const D = { COMMONS: "aws/x",
    ghJson: async url => { const [, repo, ref] = url.match(/repos\/(.+?)\/commits\?.*?(?:&sha=([^&]*))?&per_page/);
      const got = commits[`${repo}:${ref || ""}`]; if (!got) throw new Error("404"); return got; },
    ghRaw: async (repo, file, ref) => { const f = files[`${repo}:${file}@${ref}`]; if (!f) throw new Error("404"); return JSON.stringify(f); } };
  const got = await H.declaredOn(D, "mpl", "2026-12-02", [{ component: "server:java", commit: "j1" }]);
  assert.deepStrictEqual(got, { java: { bugs: ["b-java"], unsupported: [] }, python: { bugs: ["b-python"], unsupported: [] },
    go: { bugs: null, unsupported: null } });
});
