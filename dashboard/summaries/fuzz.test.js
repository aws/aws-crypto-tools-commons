// Run with: node --test dashboard/summaries/fuzz.test.js
// The fuzz summary's cells come from hand-built data.
// Its load runs against a stand-in GitHub, with loader.js and checks.js loaded the way a page loads them.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { zipOf } = require("../testing.js");

const read = f => fs.readFileSync(path.join(__dirname, f), "utf8");
// Node has no IndexedDB. The last declaration of a function wins, so these replace loader.js's.
const cache = "\nconst __cache = new Map(); async function cacheGet(k) { return __cache.get(k); } async function cachePut(k, v) { __cache.set(k, v); }";
const PAGE = read("../test-servers/loader.js") + "\n" + read("../checks.js") + "\n" + read("fuzz.js") + cache + "\nreturn Checks.summaries.fuzz;";

// A fresh copy of the summary that reads GitHub from replies, keyed by API path. It also returns the paths it asked for.
function open(replies = {}) {
  const asked = [];
  const fetch = async url => {
    const p = url.replace("https://api.github.com/", "");
    asked.push(p);
    const reply = replies[p];
    return { ok: reply !== undefined, status: reply === undefined ? 404 : 200, json: async () => structuredClone(reply),
      text: async () => JSON.stringify(reply) || "", arrayBuffer: async () => reply };
  };
  const storage = () => { const m = new Map([["github-dashboard-token", "t"]]); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
  // checks.js puts Checks on window, and fuzz.js reads it as a global, so window is the global object.
  const fuzz = new Function("window", "fetch", "location", "localStorage", "sessionStorage", "history", PAGE)(
    globalThis, fetch, { search: "" }, storage(), storage(), { replaceState() {} });
  return { fuzz, asked };
}

// One random testcase as the summary reads it from JUnit.
const kase = (st, ...labels) => ({ cls: "T", name: `n fuzz 0 seed=1: x ${labels.join("->")}`, method: "n", labels, st, msg: "" });
const done = (lib, cases) => ({ lib, phase: "done", fuzz: { lib, logged: true, entries: [], cases, langs: [...new Set(cases.flatMap(c => c.labels.map(l => l.replace(/-v\d+$/, ""))))].sort() } });

// The tooltip of a cell that ran, with the same lines as the test servers cell.
const tip = (where, p, f, bug, other, bugs = []) => `${where}\n${[[p, "passed"], [f, "failed"], [bug, "skipped for a known bug"], [other, "skipped for another reason"]].filter(([n]) => n).map(([n, w]) => `${n} ${w}`).join(" · ")}`
  + (bugs.length ? `\nKnown bugs: ${bugs.join(", ")}` : "");
// A cell without its facts, which one test checks on their own.
const bare = ({ facts, ...cell }) => cell;
// A case that a known bug skipped, with the message the test servers write for it.
const bugged = (id, ...labels) => ({ ...kase("skip", ...labels), msg: `KNOWN BUG ${id} — declared for ${labels[0]}` });

test("a server's cell counts the random cases it took part in, on either side of a pair", () => {
  const { fuzz } = open();
  const data = done("MPL", [kase("pass", "rust-v1"), kase("pass", "rust-v1", "java-v1"), kase("fail", "java-v1", "go-v1"), kase("skip", "python-v1")]);
  assert.deepStrictEqual(bare(fuzz.cells(data, "rust").fuzz), { state: "pass", text: "2 passed", title: tip("rust in MPL", 2, 0, 0, 0) });
  assert.deepStrictEqual(bare(fuzz.cells(data, "java").fuzz), { state: "fail", text: "1 failed", title: tip("java in MPL", 1, 1, 0, 0) });
  // Every case python took part in was skipped.
  assert.deepStrictEqual(bare(fuzz.cells(data, "python").fuzz), { state: "zero", text: "none ran", title: tip("python in MPL", 0, 0, 0, 1) });
  // net has MPL code but ran no fuzz case; the C ESDK has no MPL code at all.
  assert.deepStrictEqual(fuzz.cells(data, "net").fuzz, { state: "none", text: "", title: "not set up" });
  assert.deepStrictEqual(fuzz.cells(data, "c").fuzz, { state: "empty" });
});

test("a done run's counts for a server are worked out once, however often the page draws its cell", () => {
  const { fuzz } = open();
  let reads = 0;
  // Each case counts how often its servers are read.
  const counted = c => { const labels = c.labels; return Object.defineProperty(c, "labels", { get: () => { reads++; return labels; } }); };
  const data = done("MPL", [kase("pass", "rust-v1"), kase("fail", "java-v1", "rust-v1")]);
  data.fuzz.cases = data.fuzz.cases.map(counted);
  const first = fuzz.cells(data, "rust").fuzz;
  const once = reads;
  for (let i = 0; i < 5; i++) assert.deepStrictEqual(fuzz.cells(data, "rust").fuzz, first);
  assert.strictEqual(reads, once);
});

test("a cell with cases a known bug skipped is amber and counts the distinct bugs; a failure stays red", () => {
  const { fuzz } = open();
  const data = done("MPL", [kase("pass", "rust-v1"), bugged("b1", "rust-v1"), bugged("b1", "rust-v1"), bugged("b2", "rust-v1"), kase("skip", "rust-v1"),
    kase("pass", "java-v1"), kase("fail", "java-v1"), bugged("b3", "java-v1")]);
  assert.deepStrictEqual(bare(fuzz.cells(data, "rust").fuzz), { state: "warn", text: "1 passed", sub: "2 known bugs", title: tip("rust in MPL", 1, 0, 3, 1, ["b1", "b2"]) });
  assert.deepStrictEqual(fuzz.cells(data, "rust").fuzz.facts, { passed: 1, failed: 0, bugSkips: 3, bugs: ["b1", "b2"], unsupported: 0, other: 1,
    value: { n: 1, unit: "passed", pct: false }, subKind: { sub: "2 known bugs", kind: "known bugs" } });
  assert.deepStrictEqual(bare(fuzz.cells(data, "java").fuzz), { state: "fail", text: "1 failed", sub: "1 known bug", title: tip("java in MPL", 1, 1, 1, 0, ["b3"]) });
});

test("a family's cell is the Fuzz cell over the cases that ran the family's values", () => {
  const { fuzz } = open();
  const a = kase("pass", "rust-v1"), b = bugged("b1", "rust-v1");
  const data = done("MPL", [a, b]);
  data.fuzz.entries = [{ family: "Arns", cases: [a] }, { family: "Arns", cases: [a] }, { family: "Keys", cases: [b] }];
  assert.deepStrictEqual(fuzz.familiesOf(data), ["Arns", "Keys"]);
  // A case two values of the family share counts once.
  assert.deepStrictEqual(bare(fuzz.familyCell(data, "Arns", "rust")), { state: "pass", text: "1 passed", title: tip("rust in MPL, Arns", 1, 0, 0, 0) });
  assert.deepStrictEqual(bare(fuzz.familyCell(data, "Keys", "rust")), { state: "zero", text: "none ran", title: tip("rust in MPL, Keys", 0, 0, 1, 0, ["b1"]) });
  // Until the reports are read, a family's cell loads like the Fuzz cell.
  assert.deepStrictEqual(fuzz.familyCell({ lib: "MPL", phase: "loading" }, "Arns", "rust"), { state: "load", text: "" });
});

test("a cell says when the reports are loading, still running, unreadable, missing, or can't exist", () => {
  const { fuzz } = open();
  assert.deepStrictEqual(fuzz.cells(undefined, "rust").fuzz, { state: "load", text: "" });
  assert.deepStrictEqual(fuzz.cells({ lib: "MPL", phase: "loading" }, "rust").fuzz, { state: "load", text: "" });
  assert.deepStrictEqual(fuzz.cells({ lib: "MPL", phase: "running" }, "rust").fuzz,
    { state: "ci", text: "", title: "The CI run that uploads fuzz results is still going." });
  assert.deepStrictEqual(fuzz.cells({ lib: "MPL", phase: "error", error: "GitHub 500" }, "rust").fuzz, { state: "err", text: "couldn't read", title: "GitHub 500", error: "GitHub 500" });
  assert.deepStrictEqual(fuzz.cells({ lib: "MPL", phase: "none", reason: "no fuzz run yet" }, "rust").fuzz, { state: "none", text: "", title: "no fuzz run yet" });
  assert.deepStrictEqual(fuzz.cells({ lib: "MPL", phase: "done", fuzz: { logged: false, cases: [], langs: [] } }, "rust").fuzz, { state: "none", text: "", title: "fuzzing was off" });
  // S3EC has code in go, but no test server to fuzz.
  assert.deepStrictEqual(fuzz.cells({ lib: "S3EC", phase: "none", reason: "no test server" }, "go").fuzz, { state: "none", text: "", title: "not set up: no test server" });
});

test("a testcase that a newer zip of the run already has is a rerun, and counts once", () => {
  const { fuzz } = open();
  const a = kase("pass", "rust-v1"), b = { ...kase("fail", "rust-v1"), name: a.name.replace("x", "y") };
  const got = fuzz.combine("MPL", [{ log: null, cases: [a] }, { log: null, cases: [{ ...a, st: "fail" }, b] }]);
  assert.deepStrictEqual(fuzz.tally(got.cases, "rust"), [1, 1, 0]);
});

// ---------- load ----------
const RUST = "aws/aws-crypto-tools-rust", SHA = "f".repeat(40);
const LOG = JSON.stringify({ family: "KmsFixtures", list: "validKeyIds", index: 0, what: "x", name: "fuzz 0 seed=7: empty ARN", seed: 7, test: "a.KeyringTest", value: "", length: 0 });
const JUNIT = `<testsuite><testcase classname="a.KeyringTest" name="encrypts fuzz 0 seed=7: empty ARN rust-v1-&gt;java-v1"/>
<testcase classname="a.KeyringTest" name="decrypts fuzz 0 seed=7: empty ARN rust-v1"><failure message="bad"/></testcase>
<testcase classname="a.KeyringTest" name="a plain test rust-v1"/></testsuite>`;
const artifact = (id, name, run) => ({ id, name, expired: false, size_in_bytes: 10, created_at: `2026-11-30T00:00:0${id}Z`, workflow_run: { id: run } });

test("on a PR, the fuzz reports come from any workflow on the head commit", async () => {
  const runs = { workflow_runs: [{ id: 10, name: "CI", status: "completed" }, { id: 11, name: "Coverage", status: "completed" }] };
  const { fuzz, asked } = open({
    [`repos/${RUST}/pulls/179`]: { head: { sha: SHA }, html_url: `https://github.com/${RUST}/pull/179`, body: "" },
    [`repos/${RUST}/actions/runs?head_sha=${SHA}&per_page=100&page=1`]: runs,
    [`repos/${RUST}/actions/runs?head_sha=${SHA}&per_page=100`]: runs,
    [`repos/${RUST}/actions/runs/10/artifacts?per_page=100&page=1`]: { artifacts: [artifact(1, "mpl-test-server-fuzz-reports", 10)] },
    [`repos/${RUST}/actions/runs/11/artifacts?per_page=100&page=1`]: { artifacts: [artifact(2, "local-coverage-mpl", 11)] },
    [`repos/${RUST}/actions/artifacts/1/zip`]: zipOf({ "test-results/fuzz-log.jsonl": LOG + "\n", "test-results/TEST-a.KeyringTest.xml": JUNIT }),
  });
  const first = fuzz.load("MPL", `${RUST}#179`);
  assert.strictEqual(fuzz.load("MPL", `${RUST}#179`), first, "a second call while loading gets the same promise");
  const data = await first;
  assert.strictEqual(data.phase, "done");
  assert.deepStrictEqual(data.place.pr, { repo: RUST, n: 179, sha: SHA, url: `https://github.com/${RUST}/pull/179` });
  // The plain test is not a random case; both random cases ran the logged value.
  assert.strictEqual(data.fuzz.entries[0].cases.length, 2);
  assert.deepStrictEqual(bare(fuzz.cells(data, "rust").fuzz), { state: "fail", text: "1 failed", title: tip("rust in MPL", 1, 1, 0, 0) });
  assert.deepStrictEqual(bare(fuzz.cells(data, "java").fuzz), { state: "pass", text: "1 passed", title: tip("java in MPL", 1, 0, 0, 0) });
  // The detail's head links the run that uploaded the reports and the commit it ran.
  assert.deepStrictEqual(data.commit, { repo: RUST, sha: SHA });
  assert.strictEqual(data.run.url, `https://github.com/${RUST}/actions/runs/10`);
  // No library's load asks for the fuzz workflow's runs on a PR.
  assert.ok(!asked.some(p => p.includes("test-server-fuzz.yml")));
  // ESDK shares the PR's lookups and finds no report of its own.
  const esdk = await fuzz.load("ESDK", `${RUST}#179`);
  assert.deepStrictEqual(fuzz.cells(esdk, "rust").fuzz, { state: "none", text: "", title: "no esdk-test-server-fuzz-reports" });
});

test("on main, the newest finished fuzz run on commons main is read, and no run leaves bare stripes", async () => {
  const runsOnMain = "repos/aws/aws-crypto-tools-commons/actions/workflows/test-server-fuzz.yml/runs?branch=main&per_page=30";
  const none = open({ [runsOnMain]: { workflow_runs: [] } });
  const data = await none.fuzz.load("MPL", "");
  assert.deepStrictEqual(none.fuzz.cells(data, "rust").fuzz, { state: "none", text: "", title: "no fuzz run yet" });

  const run = (id, status) => ({ id, status, conclusion: status === "completed" ? "success" : null, head_sha: SHA, created_at: "2026-11-30T00:00:00Z",
    html_url: "u", head_branch: "main", name: "Fuzz", path: ".github/workflows/test-server-fuzz.yml" });
  const one = open({
    [runsOnMain]: { workflow_runs: [run(21, "in_progress"), run(20, "completed")] },
    "repos/aws/aws-crypto-tools-commons/actions/runs/20/artifacts?per_page=100&page=1": { artifacts: [artifact(3, "mpl-test-server-fuzz-reports", 20)] },
    "repos/aws/aws-crypto-tools-commons/actions/artifacts/3/zip": zipOf({ "test-results/fuzz-log.jsonl": LOG + "\n", "test-results/TEST-a.KeyringTest.xml": JUNIT }),
  });
  const got = await one.fuzz.load("MPL", "");
  assert.strictEqual(got.place.run.databaseId, 20);
  assert.strictEqual(got.place.run.note, "a newer fuzz run is still going");
  assert.deepStrictEqual(one.fuzz.cells(got, "rust").fuzz.text, "1 failed");
});

test("on a PR with no report yet, only a run of the workflow that uploads the reports is still running", async () => {
  const COMMONS = "aws/aws-crypto-tools-commons";
  const runs = { workflow_runs: [{ id: 30, name: "API examples usage", path: ".github/workflows/api-examples-usage.yml", status: "in_progress" }] };
  const replies = withRun => ({
    [`repos/${COMMONS}/pulls/89`]: { head: { sha: SHA }, html_url: `https://github.com/${COMMONS}/pull/89`, body: "" },
    [`repos/${COMMONS}/actions/runs?head_sha=${SHA}&per_page=100&page=1`]: withRun ? { workflow_runs: [...runs.workflow_runs,
      { id: 31, name: "Fuzz", path: ".github/workflows/test-server-fuzz.yml", status: "in_progress" }] } : runs,
    [`repos/${COMMONS}/actions/runs/30/artifacts?per_page=100&page=1`]: { artifacts: [] },
    [`repos/${COMMONS}/actions/runs/31/artifacts?per_page=100&page=1`]: { artifacts: [] },
    [`repos/${COMMONS}/actions/artifacts?name=mpl-test-server-fuzz-reports&per_page=1`]: { artifacts: [artifact(4, "mpl-test-server-fuzz-reports", 40)] },
    [`repos/${COMMONS}/actions/runs/40`]: { id: 40, path: ".github/workflows/test-server-fuzz.yml" },
  });
  // The customer code search can take an hour, and uploads no fuzz reports.
  const search = open(replies(false));
  assert.strictEqual((await search.fuzz.load("MPL", "#89")).phase, "none");
  const fuzzing = open(replies(true));
  assert.strictEqual((await fuzzing.fuzz.load("MPL", "#89")).phase, "running");
});

test("a skip says why in words, and the reasons group by cause", () => {
  const { fuzz } = open();
  const skip = (msg, ...labels) => ({ ...kase("skip", ...labels), msg });
  const cases = [
    skip("feature-gated skip: feature=multi unsupported by [rust-v1]", "rust-v1"),
    skip("feature-gated skip: feature=raw-rsa unsupported by [rust-v1, java-v1]", "java-v1", "rust-v1"),
    skip("encryptor restricts frame length 84 (python-v4): Frame size must be a multiple of 128", "python-v4", "rust-v1"),
    skip("encryptor restricts frame length 5377 (python-v4): Frame size must be a multiple of 128", "python-v4", "rust-v1"),
    skip("KNOWN BUG some-bug — declared for rust-v1", "rust-v1"),
  ];
  assert.deepStrictEqual(cases.map(c => fuzz.skipOf(c)), [
    { kind: "unsupported", why: "rust doesn't support multi" },
    { kind: "unsupported", why: "java and rust don't support raw-rsa" },
    { kind: "other", why: "the python encryptor doesn't allow this frame length" },
    { kind: "other", why: "the python encryptor doesn't allow this frame length" },
    { kind: "bug", why: "known bug some-bug" },
  ]);
  assert.deepStrictEqual(fuzz.skipsOf(cases, "rust").map(s => [s.why, s.n])[0], ["the python encryptor doesn't allow this frame length", 2]);
  assert.match(fuzz.casesCell(cases, "rust", "rust in ESDK").title, /2 not supported · 2 skipped for another reason/);
});
