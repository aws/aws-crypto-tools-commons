#!/usr/bin/env node
// Adds one day to the dashboard's history: one row per library and language of what every check shows on
// main today, and one row per library ("all") of that library's daily test server run. The Health page
// (dashboard/health/) draws its graphs from this file. The daily workflow, dashboard-history.yml, runs it and
// commits the file to the dashboard-history branch.
//
//   node dashboard_history.js <history.json>                 today's numbers
//   node dashboard_history.js <history.json> --backfill 90   also each of the last 90 days, from the reports
//                                                            GitHub still keeps
//
// The numbers come from the dashboard's own code: this script runs dashboard/test-servers/loader.js,
// checks.js and the check summaries (dashboard/summaries/) in Node, as the extension's sandbox.js does, so a
// day's row holds what All checks showed that day. GITHUB_TOKEN reads GitHub.
//
// A back-filled day has what a test server run's report and jobs hold (tests, build and start times) and what git
// history holds (known bugs and unsupported features). Line, branch and mutation coverage and spec
// requirements are only on the days the daily job ran, because GitHub keeps only the newest of those reports.
"use strict";
const fs = require("fs");
const path = require("path");

const DASHBOARD = path.join(__dirname, "..", "..", "dashboard");
const SCRIPTS = ["test-servers/loader.js", "checks.js", "summaries/tests.js", "summaries/coverage.js",
  "summaries/mutation.js", "summaries/duvet.js"];
// Bump when a row's shape changes, so the page can tell old rows from new.
const VERSION = 1;
// The newest failing tests kept per library and day, which flakyOf compares day to day.
const MAX_FAILING = 300;

// ---------- the dashboard's code in Node ----------
// The browser parts the scripts use, as stand-ins: storage in memory, an IndexedDB that keeps what the
// scripts cache for this run, and elements no one reads. fetch is Node's, so the scripts call GitHub
// themselves, with the token from localStorage as on the web page.
function dashboardCode(token, root = DASHBOARD, fetchImpl = globalThis.fetch) {
  const store = new Map(), later = f => setTimeout(f, 0);
  const indexedDB = { open() {
    const req = {}, db = { createObjectStore() {}, transaction() {
      const t = {};
      t.objectStore = () => ({ get(k) { const q = {}; later(() => { q.result = store.get(k); q.onsuccess && q.onsuccess(); }); return q; },
        put(v, k) { store.set(k, v); later(() => t.oncomplete && t.oncomplete()); } });
      return t;
    } };
    later(() => { req.result = db; req.onsuccess && req.onsuccess(); });
    return req;
  } };
  const storage = init => { const m = new Map(init); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
  const el = () => ({ innerHTML: "", value: "", dataset: {}, style: {}, addEventListener() {}, querySelector: () => null });
  const win = { postMessage() {} };
  win.parent = win;
  const document = { getElementById: el, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, currentScript: { src: "http://x/summaries/x.js" } };
  // Each script's top-level functions, like loadProduct, are names in one shared scope, as in a page.
  let code = "";
  for (const src of SCRIPTS) code += fs.readFileSync(path.join(root, src), "utf8") + "\n" + (src === "checks.js" ? "const Checks = window.Checks;\n" : "");
  code += "return { Checks: window.Checks, loadProduct, PRODUCTS, ghJson, ghRaw, COMMONS };";
  return new Function("window", "document", "fetch", "location", "localStorage", "sessionStorage", "history", "indexedDB", "module", code)(
    win, document, fetchImpl, { search: "", origin: "http://x", hash: "", pathname: "/index.html" },
    storage([["github-dashboard-token", token]]), storage([]), { replaceState() {} }, indexedDB, undefined);
}

// ---------- counting ----------
// A case's counts in one language, r: [passed, failed, not supported, skipped by the other server, skipped].
// It ran when it passed or failed somewhere in that language.
const ran = r => r[0] + r[1] > 0;
// It passes in a language when it passed and nothing failed or was skipped there. A skip because the other
// server of a pair lacks a feature is about that server, so it doesn't count against this one.
const passes = r => r[0] > 0 && r[1] === 0 && r[2] === 0 && r[4] === 0;

// Per language of a run's results (loader.js's fetchResults): the tests that ran, of all the library's
// tests, and the runs that passed and failed. A test runs once per server pair, so runs are more than tests.
function testsByLanguage(results) {
  const out = {};
  results.langs.forEach((l, i) => {
    if (l === "(none)") return;
    let n = 0, passed = 0, failed = 0;
    for (const c of results.cases) { const r = c.r[i]; if (ran(r)) n++; passed += r[0]; failed += r[1]; }
    out[l] = { ran: n, of: results.cases.length, passed, failed };
  });
  return out;
}

// The tests that pass in every language of the run.
function everyLanguage(results) {
  const idx = results.langs.map((l, i) => l === "(none)" ? -1 : i).filter(i => i >= 0);
  return { n: results.cases.filter(c => idx.every(i => passes(c.r[i]))).length, of: results.cases.length };
}

// The tests that failed in some language, as "Class.test language", sorted, at most MAX_FAILING.
function failingOf(results) {
  const out = [];
  for (const c of results.cases) results.langs.forEach((l, i) => { if (c.r[i][1]) out.push(`${c.c}.${c.n} ${l}`); });
  return out.sort().slice(0, MAX_FAILING);
}

// What each component of a run was built from (the resolution record's commits), as one string. Two runs
// with the same one ran the same code, so a test that passed in one and failed in the other is flaky.
const builtOf = results => (results.built || []).map(c => `${c.component}@${c.commit}`).sort().join(" ");

// The tests whose result changed from the library's day before, when both days built the same code.
function flakyOf(before, now) {
  if (!before || !before.built || before.built !== now.built) return [];
  const a = new Set(before.failing || []), b = new Set(now.failing || []);
  return [...new Set([...a, ...b])].filter(t => a.has(t) !== b.has(t)).sort();
}

// Each server's build and start times in seconds in one run. The step that runs the tests starts every
// server, but most were built before it, so its own times are close to 0 for them. A server is built in one of:
// - a "prebuild (<language>)" job, of this run or of an earlier one whose artifact this run fetched. Its time
//   is that job's step "Build the <language> server and check it starts" (prebuilt: {language: seconds}),
//   so a reused server shows the time of the build it came from.
// - an earlier step of the test job, like ESDK's "Build the java, python, javascript, and c servers ...".
// - the step that runs the tests, in runs from before the prebuild jobs.
// The test job's log says how long each step took to build and start each server
// ("2026-12-21T07:28:09Z [launch-timing] java | TOTAL build + launch | 11.1s"). Each line belongs to the step
// of the test job (steps, from the jobs API) that was running at its time. The step that runs the tests is
// the last one with such lines, and gives start. build is the time from the start of the build until the
// server first answered, so it includes that first start.
function timingsOf(steps, log, prebuilt = {}) {
  const ran = steps.filter(s => s.conclusion !== "skipped" && s.started_at).map(s => Date.parse(s.started_at));
  const byStep = new Map();
  for (const m of log.matchAll(/^(\S+Z) \[launch-timing\] (\S+) \| (.+?) \| ([\d.]+)s\s*$/gm)) {
    if (m[2] === "all") continue;
    // Step times are whole seconds.
    const at = Math.floor(Date.parse(m[1]) / 1000) * 1000;
    const step = ran.reduce((got, s, i) => s <= at ? i : got, -1);
    const o = ((byStep.get(step) || byStep.set(step, {}).get(step))[m[2]] ??= {});
    if (m[3] === "TOTAL build + launch") o.total = +m[4];
    if (m[3].startsWith("server start")) o.start = +m[4];
  }
  const order = [...byStep.keys()].sort((a, b) => a - b);
  const test = byStep.get(order.pop()) || {};
  const out = {};
  for (const l of new Set([...Object.keys(test), ...Object.keys(prebuilt)])) {
    const start = test[l] && test[l].start !== undefined ? test[l].start : null;
    const earlier = order.map(i => byStep.get(i)[l]).filter(o => o && o.total !== undefined).pop();
    const total = prebuilt[l] ?? (earlier || test[l] || {}).total;
    out[l] = { build: total === undefined ? null : total, start };
  }
  return out;
}

// A known bug's id, from a bug-config.json entry: an id, or an object with one.
const bugIds = list => (Array.isArray(list) ? list : list && list.bugs || []).map(b => typeof b === "string" ? b : b && (b.id || b.bugId)).filter(Boolean).sort();

// The day of an ISO time, in UTC.
const dayOf = iso => iso.slice(0, 10);

// Puts rows and merges into the history: a row of the same day, library and language replaces the old one,
// so running a day twice gives one row. Rows stay sorted by day.
function mergeInto(history, rows, merges = []) {
  const key = r => `${r.date}|${r.library}|${r.language}`;
  const byKey = new Map((history.rows || []).map(r => [key(r), r]));
  for (const r of rows) byKey.set(key(r), { ...byKey.get(key(r)), ...r });
  const mKey = m => `${m.repo}#${m.n}`;
  const mByKey = new Map((history.merges || []).map(m => [mKey(m), m]));
  for (const m of merges) mByKey.set(mKey(m), m);
  return { version: VERSION,
    about: "One row per day, library and language of what the dashboard's checks showed on main. Written by test-server-common/tools/dashboard_history.js.",
    rows: [...byKey.values()].sort((a, b) => a.date.localeCompare(b.date) || a.library.localeCompare(b.library) || a.language.localeCompare(b.language)),
    merges: [...mByKey.values()].sort((a, b) => a.date.localeCompare(b.date) || mKey(a).localeCompare(mKey(b))) };
}
// The library's "all" row on the newest day before date.
const dayBefore = (history, lib, date) => (history.rows || []).filter(r => r.library === lib && r.language === "all" && r.date < date).pop();

// The counts one check's cell carries (checks.js cellHtml's facts), or null when it has none.
function cellCounts(row, cell) {
  const f = cell && cell.facts;
  if (!f || cell.state === "load" || cell.state === "err") return null;
  if (row === "lines" || row === "branches") return f.ran !== undefined ? { ran: f.ran, of: f.of } : null;
  if (row === "mutants") return f.caught !== undefined ? { caught: f.caught, of: f.caught + f.notCaught + f.notCovered } : null;
  if (row === "duvet") return f.share ? { covered: f.share.n, of: f.share.of } : null;
  return null;
}

// ---------- reading GitHub ----------
// A run's jobs, with their steps' times. Each run is read once.
const jobLists = new Map();
function jobsOf(D, repo, runId) {
  const key = `${repo}:${runId}`;
  if (!jobLists.has(key)) jobLists.set(key, D.ghJson(`repos/${repo}/actions/runs/${runId}/jobs?per_page=100`).then(j => j.jobs || []));
  return jobLists.get(key);
}

// The seconds of the step that built a prebuilt server: the "Build the <language> server" step of the
// "prebuild (<language>)" job of the run that made the artifact. null when GitHub no longer has it.
const builds = new Map();
function prebuildSeconds(D, repo, artifact, language) {
  const key = `${repo}:${artifact}`;
  if (!builds.has(key)) builds.set(key, (async () => {
    const art = await D.ghJson(`repos/${repo}/actions/artifacts/${artifact}`);
    const job = (await jobsOf(D, repo, art.workflow_run.id)).find(j => j.name.endsWith(`prebuild (${language})`));
    const step = job && job.steps.find(s => s.name.startsWith(`Build the ${language} server`) && s.conclusion === "success");
    return step ? (Date.parse(step.completed_at) - Date.parse(step.started_at)) / 1000 : null;
  })().catch(() => null));
  return builds.get(key);
}

// A run's server timings (timingsOf), from its test job's steps and log, and from the prebuild jobs of the
// servers it fetched ("rust: aws/aws-crypto-tools-commons artifact 123" in the log).
async function runTimings(D, run, token, fetchImpl = globalThis.fetch) {
  const job = (await jobsOf(D, run.repo, run.databaseId)).find(j => /every server/.test(j.name));
  if (!job) return {};
  const res = await fetchImpl(`https://api.github.com/repos/${run.repo}/actions/jobs/${job.id}/logs`, { headers: { Authorization: "Bearer " + token } });
  const log = res.ok ? await res.text() : "";
  const prebuilt = {};
  for (const m of log.matchAll(/^\S+Z (\S+): (\S+\/\S+) artifact (\d+)\s*$/gm)) {
    const s = await prebuildSeconds(D, m[2], m[3], m[1]);
    if (s !== null) prebuilt[m[1]] = s;
  }
  return timingsOf(job.steps || [], log, prebuilt);
}

// The newest finished run of a product's test server on commons main, with how it ended and how long it took.
async function newestRun(D, product) {
  const r = (await D.ghJson(`repos/${D.COMMONS}/actions/workflows/${product}-test-server.yml/runs?branch=main&status=completed&per_page=1`)).workflow_runs[0];
  return r && runOf(r);
}
const runOf = r => ({ id: r.id, url: r.html_url, sha: r.head_sha, conclusion: r.conclusion, event: r.event,
  minutes: r.run_started_at && r.updated_at ? Math.round((Date.parse(r.updated_at) - Date.parse(r.run_started_at)) / 6e4) : null });

// The pull requests merged into each repository since a day, as merges the graphs label.
async function mergesSince(D, repos, since) {
  const out = [];
  for (const repo of repos) {
    for (let page = 1; page <= 3; page++) {
      const got = await D.ghJson(`search/issues?q=${encodeURIComponent(`repo:${repo} is:pr is:merged merged:>=${since}`)}&per_page=100&page=${page}`).catch(() => ({ items: [] }));
      for (const i of got.items || []) {
        const at = (i.pull_request && i.pull_request.merged_at) || i.closed_at;
        if (at) out.push({ date: dayOf(at), repo, n: i.number, title: i.title, url: i.html_url });
      }
      if ((got.items || []).length < 100) break;
    }
  }
  return out;
}

// The file at the newest commit of a branch (ref, or the default branch) on or before the end of a day,
// parsed. null when the file wasn't there; undefined when the branch's commits can't be read, as when the
// branch was deleted. Each branch's commits of a path are read once.
const commitLists = new Map();
async function fileOn(D, repo, file, date, ref = "") {
  const key = `${repo}:${ref}:${file}`;
  if (!commitLists.has(key)) commitLists.set(key, D.ghJson(`repos/${repo}/commits?path=${encodeURIComponent(file)}${ref ? `&sha=${encodeURIComponent(ref)}` : ""}&per_page=100`).catch(() => null));
  const list = await commitLists.get(key);
  if (!list) return undefined;
  const c = list.find(x => dayOf(x.commit.committer.date) <= date);
  return c ? D.ghRaw(repo, file, c.sha).then(JSON.parse, () => null) : null;
}

const repoSlug = url => url.match(/github\.com[:/](.+?)(?:\.git)?$/)[1];

// Each server's known bugs and unsupported features on a day: {lang: {bugs, unsupported}}. A server's files
// are read at the commit the day's run built it from (built: [{component: "server:java", commit}]), else at
// the newest commit that day of the branch server-config.json named, since a server may have lived on a
// feature branch. null when neither can be read, so the graphs show a gap and not 0.
async function declaredOn(D, product, date, built = []) {
  const servers = (await fileOn(D, D.COMMONS, `${product}/test-server/config/server-config.json`, date)) || { entries: [] };
  const builtAt = new Map(built.map(c => [c.component, c.commit]));
  const out = {};
  await Promise.all(servers.entries.map(async e => {
    const repo = repoSlug(e.serverLocation.url), commit = builtAt.get(`server:${e.language}`);
    const read = file => commit ? D.ghRaw(repo, file, commit).then(JSON.parse, () => null) : fileOn(D, repo, file, date, e.serverLocation.ref || "");
    const [bugs, features] = await Promise.all([read(`${e.configPath}/bug-config.json`), read(`${e.configPath}/feature-config.json`)]);
    out[e.language] = { bugs: bugs === undefined ? null : bugIds(bugs),
      unsupported: features === undefined ? null : ((features && features.unsupportedFeatures) || []).slice().sort() };
  }));
  return out;
}

// ---------- one day ----------
// The rows of one library's test server run: its "all" row and the test server part of each language's row.
// A run that failed before it ran any test has no cases: its day keeps the run and the declarations, and no
// test counts, so the graphs show a gap and not a drop to 0.
function runRows(lib, date, run, results, timings, declared, before) {
  if (!results.cases.length) results = { ...results, langs: [] };
  const all = { date, library: lib, language: "all", run, tests: results.cases.length ? everyLanguage(results) : null,
    failing: failingOf(results), built: builtOf(results) };
  all.flaky = flakyOf(before, all);
  const tests = testsByLanguage(results);
  const langs = new Set([...Object.keys(tests), ...Object.keys(declared)]);
  return [all, ...[...langs].sort().map(language => ({ date, library: lib, language, tests: tests[language] || null,
    bugs: (declared[language] || {}).bugs ?? null, unsupported: (declared[language] || {}).unsupported ?? null,
    build: (timings[language] || {}).build ?? null, start: (timings[language] || {}).start ?? null }))];
}

// Today's rows: every check of every library on main, from the summaries, as All checks reads them.
async function today(D, token, history, date) {
  const C = D.Checks, rows = [];
  for (const lib of C.LIBRARIES) {
    const product = lib.product;
    const byLang = {};
    const at = lang => byLang[lang] ??= { date, library: lib.name, language: lang };
    if (product) {
      try {
        const t = await C.summaries.tests.load(lib.name, "");
        if (t.state === "done") {
          const declared = Object.fromEntries((t.decl.servers || []).map(s => [s.language, { bugs: bugIds(s.bugs), unsupported: (s.unsupported || []).slice().sort() }]));
          // The tests summary reads the newest run that passed. The day's row is about the newest run, as a
          // back-filled day is, so a run that failed shows its failing tests. A failed run with no report
          // keeps its result and no test counts.
          const last = await newestRun(D, product).catch(() => null);
          let results = t.results, timingsRun = t.run;
          if (last && last.id !== t.run.databaseId) {
            results = await D.loadProduct(lib.name, () => {}, String(last.id)).then(got => got.results, () => ({ cases: [], langs: [] }));
            timingsRun = { repo: D.COMMONS, databaseId: last.id };
          }
          const timings = await runTimings(D, timingsRun, token).catch(() => ({}));
          for (const r of runRows(lib.name, date, last, results, timings, declared, dayBefore(history, lib.name, date))) {
            if (r.language === "all") rows.push(r);
            else Object.assign(at(r.language), r);
          }
        }
      } catch (e) { console.error(`${lib.name} tests: ${e.message}`); }
    }
    for (const [id, rowIds] of [["coverage", ["lines", "branches"]], ["mutation", ["mutants"]], ["duvet", ["duvet"]]]) {
      let data = null;
      try {
        const got = await C.summaries[id].load(lib.name, "", d => { data = d; });
        if (got && typeof got === "object") data = got;
      } catch (e) { console.error(`${lib.name} ${id}: ${e.message}`); continue; }
      for (const impl of C.implementationsOf(lib.name)) {
        const cells = C.summaries[id].cells(data, impl.lang) || {};
        for (const row of rowIds) {
          const n = cellCounts(row, cells[row]);
          if (n) at(impl.lang)[row === "duvet" ? "spec" : row] = n;
        }
      }
    }
    rows.push(...Object.values(byLang));
  }
  return rows;
}

// The rows of each of the last `days` days from the test server runs GitHub still has reports of: the last
// finished run of each day on main.
async function backfill(D, token, history, days, now = new Date()) {
  const since = new Date(now.getTime() - days * 864e5).toISOString().slice(0, 10);
  const rows = [];
  for (const [lib, product] of Object.entries(D.PRODUCTS)) {
    const runs = [];
    for (let page = 1; page <= 5; page++) {
      const got = (await D.ghJson(`repos/${D.COMMONS}/actions/workflows/${product}-test-server.yml/runs?branch=main&status=completed&created=>=${since}&per_page=100&page=${page}`)).workflow_runs;
      runs.push(...got);
      if (got.length < 100) break;
    }
    const lastOfDay = new Map();
    for (const r of runs.sort((a, b) => a.created_at.localeCompare(b.created_at))) lastOfDay.set(dayOf(r.created_at), r);
    let before = null;
    for (const [date, r] of lastOfDay) {
      try {
        const { results } = await D.loadProduct(lib, () => {}, String(r.id));
        const timings = await runTimings(D, { repo: D.COMMONS, databaseId: r.id }, token).catch(() => ({}));
        const declared = await declaredOn(D, product, date, results.built || []);
        const got = runRows(lib, date, runOf(r), results, timings, declared, before || dayBefore(history, lib, date));
        before = got[0];
        rows.push(...got);
      } catch (e) { console.error(`${lib} ${date}: ${e.message}`); }
    }
  }
  return rows;
}

async function main(argv) {
  const file = argv[0];
  const token = process.env.GITHUB_TOKEN;
  if (!file || !token) throw new Error("usage: GITHUB_TOKEN=... node dashboard_history.js <history.json> [--backfill DAYS]");
  const D = dashboardCode(token);
  let history = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  const date = new Date().toISOString().slice(0, 10);
  const back = argv.indexOf("--backfill");
  const days = back >= 0 ? +argv[back + 1] : 0;
  if (days) history = mergeInto(history, await backfill(D, token, history, days));
  history = mergeInto(history, await today(D, token, history, date));
  const repos = [D.COMMONS, ...new Set(D.Checks.IMPLEMENTATIONS.map(i => i.repo))];
  const since = days ? new Date(Date.now() - days * 864e5).toISOString().slice(0, 10) : date;
  history = mergeInto(history, [], await mergesSince(D, repos, since));
  fs.writeFileSync(file, JSON.stringify(history) + "\n");
  console.log(`${file}: ${history.rows.length} rows, ${history.merges.length} merges`);
}

if (require.main === module) main(process.argv.slice(2)).catch(e => { console.error(e); process.exit(1); });

module.exports = { dashboardCode, testsByLanguage, everyLanguage, failingOf, builtOf, flakyOf, timingsOf, bugIds, mergeInto,
  dayBefore, cellCounts, runRows, declaredOn, today, backfill, VERSION };
