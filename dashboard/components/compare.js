// dashboard/components/compare.js: one component, such as the AWS KMS keyring, in every implementation.
// Load it after ../test-servers/loader.js, ../checks.js and the summaries for tests, coverage and mutation.
//
// components.json lists each component and, per implementation, the code that is the component there.
// Every number on the page counts only that code:
//   - Test servers: the runs of the component's test server feature on that implementation's server.
//   - Line and branch coverage: the lines of the component's code that the test server or the library's own
//     tests ran. The code is the lines of the functions its mutation run mutated (the results' scope_lines),
//     or else the files components.json lists.
//   - Mutation testing: the component's own mutation run, with its not caught mutants by reason.
(() => {
"use strict";
const node = typeof module !== "undefined";
const C = node ? require("../checks.js") : window.Checks;

// The columns, in order, and the check page each one opens.
const COLUMNS = [
  { id: "tests", name: "Test servers", page: "test-servers" },
  { id: "lines", name: "Line coverage", page: "line-coverage" },
  { id: "branches", name: "Branch coverage", page: "branch-coverage" },
  { id: "mutants", name: "Mutation testing", page: "mutation" },
  { id: "duvet", name: "Duvet", page: "duvet" },
];

// Why a coverage report has no branch records, for the languages whose tool counts none.
const NO_BRANCHES = {
  go: "Go's coverage counts blocks of statements, not branches.",
  net: "dotnet-coverage counts blocks, not branches.",
};

// Whether a file is in a scope: a listed path, or under a listed folder (one that ends in /).
const inFiles = (files, f) => files.some(p => p.endsWith("/") ? f.startsWith(p) : f === p);

// The component's lines and branch sides in one language's coverage (coverage.js's cov), and how many of
// them the test server or the local tests ran. scope is {lines: {file: [line]}} or {files: [path]}.
function scopeStats(cov, scope) {
  const local = (cov.local && cov.local.files) || new Map();
  const serverBranches = cov.serverBranches || new Map(), localBranches = (cov.local && cov.local.branches) || new Map();
  const wanted = scope.lines ? f => f in scope.lines : f => inFiles(scope.files, f);
  const names = new Set([...cov.server.keys(), ...local.keys()].filter(wanted));
  const out = { files: names.size, lines: 0, hit: 0, branches: 0, taken: 0 };
  for (const f of names) {
    const only = scope.lines ? new Set(scope.lines[f]) : null;
    const s = cov.server.get(f) || new Map(), l = local.get(f) || new Map();
    for (const n of new Set([...s.keys(), ...l.keys()])) {
      if (only && !only.has(n)) continue;
      out.lines++;
      out.hit += (s.get(n) > 0 || l.get(n) > 0) ? 1 : 0;
    }
    const sb = serverBranches.get(f) || new Map(), lb = localBranches.get(f) || new Map();
    for (const n of new Set([...sb.keys(), ...lb.keys()])) {
      if (only && !only.has(n)) continue;
      const a = sb.get(n) || new Map(), b = lb.get(n) || new Map();
      for (const id of new Set([...a.keys(), ...b.keys()])) {
        out.branches++;
        out.taken += (a.get(id) > 0 || b.get(id) > 0) ? 1 : 0;
      }
    }
  }
  return out;
}

// The scope of one implementation: the mutated functions' lines when its mutation results have them,
// else its files, else null with the reason.
function scopeOf(impl, mutation) {
  const parts = (mutation && mutation.parts) || [];
  const lines = {};
  for (const p of parts) for (const [f, ns] of Object.entries((p.results.summary || {}).scope_lines || {})) {
    lines[f] = [...new Set([...(lines[f] || []), ...ns])];
  }
  if (Object.keys(lines).length) return { lines, what: "the lines of the functions its mutation run mutated" };
  if (impl.files && impl.files.length) return { files: impl.files, what: impl.files.join(", ") };
  return { none: impl.unscoped || "components.json names none of its code" };
}

// ---------- cells ----------
function testsCell(comp, impl, tests) {
  if (impl.noTestServer) return { state: "none", title: impl.noTestServer };
  if (!tests || tests.state === "load") return { state: "load", text: "" };
  if (tests.state === "err") return { state: "err", text: "couldn't read", title: tests.error };
  if (tests.state !== "done" || !tests.servers[impl.lang]) return { state: "none", title: tests.reason || `${impl.lang} is not in this run` };
  const S = C.summaries.tests;
  const cases = S.featuresOf(tests.decl, tests.results).byFeature[comp.feature] || [];
  if (!cases.length) return { state: "zero", text: "none ran", title: `No test of the ${comp.feature} feature ran` };
  return S.casesCell(S.featureTotals(tests.results, cases, comp.feature, impl.lang), impl.lang, impl.lib,
    `${comp.name} on ${impl.lang}`);
}

function coverageCells(impl, cov, scope, coverage) {
  if (scope.none) {
    const cell = { state: "unread", text: "", title: scope.none };
    return { lines: cell, branches: cell };
  }
  if (!coverage || coverage.phase !== "done") return { lines: { state: "load", text: "" }, branches: { state: "load", text: "" } };
  if (!cov) {
    const cell = { state: "none", title: coverage.error || `No coverage of ${impl.lang} was read` };
    return { lines: cell, branches: cell };
  }
  const st = scopeStats(cov, scope);
  const where = `Counts ${scope.what}.`;
  if (!st.lines) {
    const cell = { state: "zero", text: "no lines", title: `${where}\nNo coverage report has a line of this code.` };
    return { lines: cell, branches: cell };
  }
  const lines = C.shareCell(st.hit, st.lines, `${C.fmt(st.hit)} of ${C.fmt(st.lines)} lines ran\n${where}`);
  const branches = st.branches
    ? C.shareCell(st.taken, st.branches, `${C.fmt(st.taken)} of ${C.fmt(st.branches)} branch sides ran\n${where}`)
    : NO_BRANCHES[impl.lang]
      ? { state: "none", title: NO_BRANCHES[impl.lang] }
      : { state: "zero", text: "no branches", title: `${where}\nThe coverage reports have no branch records for this code.` };
  return { lines, branches };
}

const NOT_CAUGHT = new Set(["survived", "not_covered"]);
function mutationCell(impl, mutation) {
  if (!impl.mutation || !impl.mutation.length) {
    return { state: "none", title: `No mutation testing of this code in ${impl.lang} yet` };
  }
  if (!mutation || mutation.status === "load") return { state: "load", text: "" };
  if (mutation.status === "err") return { state: "err", text: "couldn't read", title: mutation.error };
  if (mutation.status === "none") return { state: "none", title: mutation.why };
  const n = mutation.counts;
  const caught = (n.killed || 0) + (n.timed_out || 0), notCaught = (n.survived || 0) + (n.not_covered || 0);
  const reasons = new Map();
  for (const p of mutation.parts) for (const m of p.results.mutants || []) {
    if (NOT_CAUGHT.has(m.status)) reasons.set(m.reason || "No reason yet", (reasons.get(m.reason || "No reason yet") || 0) + 1);
  }
  const byReason = [...reasons].sort((a, b) => b[1] - a[1]).map(([r, k]) => `${k} ${r}`).join("\n");
  const cell = C.shareCell(caught, caught + notCaught,
    `${C.fmt(caught)} caught, ${C.fmt(notCaught)} not caught` + (byReason ? `\nNot caught, by reason:\n${byReason}` : "")
    + (mutation.changed ? "\nOnly the lines this PR changes were mutated." : ""));
  return { ...cell, sub: `${C.fmt(notCaught)} not caught` };
}

// The not caught mutants of every implementation, by the reason that no test catches them: {impls, rows}.
// impls: the implementations with a not caught mutant, in components.json's order.
// rows: No reason yet, then each reason with the most mutants first.
// Each row is {title, why, n, total}, where n counts the row's mutants per "lib|lang".
// A reason is one row in every language: the reasons files use one title for one reason.
function reasonRows(comp, data) {
  const M = C.summaries.mutation;
  const rows = new Map();
  const row = (title, why) => rows.get(title) || rows.set(title, { title, why, n: {}, total: 0 }).get(title);
  row(M.NO_REASON, "");
  const impls = [];
  for (const impl of comp.implementations) {
    const key = impl.lib + "|" + impl.lang, r = data.mutation[key];
    if (!r || r.status !== "done") continue;
    let any = false;
    for (const p of r.parts) {
      const whys = new Map(((p.results.reasons || {}).list || []).map(x => [x.title, x.why]));
      for (const m of p.results.mutants || []) {
        if (!NOT_CAUGHT.has(m.status)) continue;
        const x = whys.has(m.reason) ? row(m.reason, whys.get(m.reason)) : row(M.NO_REASON, "");
        x.n[key] = (x.n[key] || 0) + 1;
        x.total++;
        any = true;
      }
    }
    if (any) impls.push(impl);
  }
  const [none, ...reasons] = rows.values();
  reasons.sort((a, b) => b.total - a.total || a.title.localeCompare(b.title));
  return { impls, rows: [none, ...reasons] };
}

function duvetCell(comp, impl) {
  const dafny = (C.implementationOf(impl.lib, impl.lang) || {}).dafny;
  if (dafny) return { state: "gen", text: "from Dafny", title: `The Dafny code's duvet report covers ${comp.spec}` };
  return { state: "unread", text: "", title: `The Duvet page shows ${comp.spec} for this code. This page doesn't count it yet.` };
}

// One row's cells: {tests, lines, branches, mutants, duvet}. data is load's.
function rowCells(comp, impl, data) {
  if (impl.missing) {
    const cell = { state: "empty", title: impl.missing };
    return Object.fromEntries(COLUMNS.map(c => [c.id, cell]));
  }
  const mutation = data.mutation[impl.lib + "|" + impl.lang];
  const coverage = data.coverage[impl.lib];
  const cov = coverage && (coverage.covs || []).find(c => c.language === impl.lang);
  return { tests: testsCell(comp, impl, data.tests[impl.lib]), ...coverageCells(impl, cov, scopeOf(impl, mutation), coverage),
    mutants: mutationCell(impl, mutation), duvet: duvetCell(comp, impl) };
}

// ---------- loading ----------
async function readResults(repo, art) {
  return cachedArtifact(repo, art, () => {}, async (zip, entries) => {
    const file = entries.find(e => e.name.endsWith("results.json"));
    return file ? JSON.parse(await zipText(zip, file)) : null;
  }, "mut1");
}

// A whole library's results, with no scope_lines, keep only the mutants in the component's files.
function forComponent(impl, results) {
  if ((results.summary || {}).scope_lines || !impl.files || !impl.files.length) return results;
  return { ...results, mutants: (results.mutants || []).filter(m => inFiles(impl.files, m.file)) };
}

async function loadMutation(impl, source) {
  const arts = (await Promise.all(impl.mutation.map(name => C.artifactFor(impl.repo, name, source)))).filter(Boolean);
  const read = (await Promise.all(arts.map(async art => ({ art, results: await readResults(impl.repo, art) })))).filter(p => p.results);
  const parts = (await C.summaries.mutation.withReasons(read, source)).map(p => ({ ...p, results: forComponent(impl, p.results) }));
  if (!parts.length) return { status: "none", why: source ? "No mutation results on this PR yet" : "No mutation results on main yet" };
  const changed = parts.some(p => C.summaries.mutation.scopeOf(p.results.summary || {}) === "changed");
  return { status: "done", parts, changed, counts: C.summaries.mutation.tally(parts) };
}

// Reads what the page needs for one component: {tests: {lib: data}, coverage: {lib: data}, mutation:
// {"lib|lang": result}}. onUpdate(data) is called as parts arrive.
function load(comp, source, onUpdate = () => {}) {
  const data = { tests: {}, coverage: {}, mutation: {} };
  const tell = () => onUpdate(data);
  const impls = comp.implementations.filter(i => !i.missing)
    .map(i => ({ ...i, repo: (C.implementationOf(i.lib, i.lang) || {}).repo }));
  const libs = [...new Set(impls.map(i => i.lib))];
  const jobs = [];
  for (const lib of libs) {
    jobs.push(C.summaries.tests.load(lib, source, d => { data.tests[lib] = d; tell(); }).then(d => { data.tests[lib] = d; tell(); }));
    jobs.push(C.summaries.coverage.load(lib, source, d => { data.coverage[lib] = d; tell(); }).then(d => { data.coverage[lib] = d; tell(); }));
  }
  for (const impl of impls.filter(i => i.mutation && i.mutation.length && i.repo)) {
    const key = impl.lib + "|" + impl.lang;
    data.mutation[key] = { status: "load" };
    jobs.push(loadMutation(impl, source).then(r => { data.mutation[key] = r; tell(); },
      e => { data.mutation[key] = { status: "err", error: e.message || String(e) }; tell(); }));
  }
  return Promise.allSettled(jobs).then(() => data);
}

const api = { COLUMNS, NO_BRANCHES, inFiles, scopeStats, scopeOf, forComponent, testsCell, coverageCells, mutationCell, reasonRows,
  duvetCell, rowCells, load };
if (node) module.exports = api;
else window.Compare = api;
})();
