// dashboard/components/compare.js: one component, such as the AWS KMS keyring, in every implementation.
// The Components page draws it, All checks draws a PR that is about a component with summaryOf, and the
// Mutation testing page draws its not caught mutants with reasonTable.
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
const C = node ? require("../checks.js") : window.Checks, Checks0 = C;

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
  // A language with no test server for this library can never have this check: "–", not a check to set up.
  if (impl.noTestServer) return { state: "cant", text: "–", title: impl.noTestServer };
  if (!tests || tests.state === "load") return { state: "load", text: "" };
  if (tests.state === "err") return { state: "err", text: "couldn't read", title: tests.error, error: tests.error };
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
      ? { state: "cant", text: "–", title: NO_BRANCHES[impl.lang] }
      : { state: "zero", text: "no branches", title: `${where}\nThe coverage reports have no branch records for this code.` };
  return { lines, branches };
}

const NOT_CAUGHT = new Set(["survived", "not_covered"]);
function mutationCell(impl, mutation) {
  if (!impl.mutation || !impl.mutation.length) {
    return { state: "none", title: `No mutation testing of this code in ${impl.lang} yet` };
  }
  if (!mutation || mutation.status === "load") return { state: "load", text: "" };
  if (mutation.status === "err") return { state: "err", text: "couldn't read", title: mutation.error, error: mutation.error };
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
  return C.subKind({ ...cell, sub: `${C.fmt(notCaught)} not caught`, facts: { ...cell.facts, caught, notCaught, notCovered: 0, reasons: [...reasons].sort((a, b) => b[1] - a[1]) } }, "not caught");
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
        const title = rowOf(m, whys);
        const x = row(title, whys.get(title) || "");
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
// The row of reasonRows that a not caught mutant counts in: its reason when its run's reasons list has it,
// else No reason yet. whys holds the titles of the run's reasons.
const rowOf = (m, whys) => whys.has(m.reason) ? m.reason : C.summaries.mutation.NO_REASON;

// The not caught mutants of one implementation's result that count in one of reasonRows' rows:
// [{part, mutants}], leaving out the parts with none.
function rowMutants(result, title) {
  return result.parts.map(p => {
    const whys = new Set(((p.results.reasons || {}).list || []).map(x => x.title));
    return { part: p, mutants: (p.results.mutants || []).filter(m => NOT_CAUGHT.has(m.status) && rowOf(m, whys) === title) };
  }).filter(x => x.mutants.length);
}

// One component's not caught mutants for the Mutation testing page: a row per reason, a column per language.
// Languages whose counts match in every row share a column. lib, when set, keeps only that library's
// implementations.
//   cols       [[impl]]: each column's implementations, in language order. Only those with a not caught
//              mutant, or a stale entry, have a column.
//   rows       reasonRows' rows, each with cells: its count in each column
//   stale      each column's entries in the reasons file whose mutant is caught now, or gone
//   totals     each column's not caught mutants
//   noReason   [{impl, n}]: the implementations with n mutants that have no reason yet
//   allCaught  [{impl, n}]: the implementations whose tests catch each of their n mutants
//   reading    the implementations whose results are still being read
//   errors     [{impl, error}]: the ones that couldn't be read
//   none       the ones with no mutation results here
function reasonTable(comp, data, lib = "") {
  const impls = comp.implementations.filter(i => !i.missing && i.mutation && i.mutation.length && (!lib || i.lib === lib))
    .sort((a, b) => a.lang.localeCompare(b.lang));
  const key = i => i.lib + "|" + i.lang, result = i => data.mutation[key(i)];
  const { rows } = reasonRows({ ...comp, implementations: impls }, data);
  const done = impls.filter(i => (result(i) || {}).status === "done");
  const staleOf = i => result(i).parts.reduce((n, p) => n + ((p.results.reasons || {}).stale || []).length, 0);
  const counts = i => String([...rows.map(r => r.n[key(i)] || 0), staleOf(i)]);
  const cols = [];
  for (const i of done.filter(i => rows.some(r => r.n[key(i)]) || staleOf(i))) {
    const col = cols.find(c => counts(c[0]) === counts(i));
    col ? col.push(i) : cols.push([i]);
  }
  const status = s => impls.filter(i => (result(i) || { status: "load" }).status === s);
  const caught = i => (result(i).counts.killed || 0) + (result(i).counts.timed_out || 0);
  return {
    cols,
    rows: rows.map(r => ({ ...r, cells: cols.map(c => r.n[key(c[0])] || 0) })),
    stale: cols.map(c => staleOf(c[0])),
    totals: cols.map(c => rows.reduce((n, r) => n + (r.n[key(c[0])] || 0), 0)),
    noReason: done.filter(i => rows[0].n[key(i)]).map(i => ({ impl: i, n: rows[0].n[key(i)] })),
    allCaught: done.filter(i => !cols.some(c => c.includes(i)) && caught(i)).map(i => ({ impl: i, n: caught(i) })),
    reading: status("load"),
    errors: status("err").map(i => ({ impl: i, error: result(i).error })),
    none: status("none"),
  };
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

// ---------- a PR's summary on All checks ----------
// All checks shows a PR that is about a component as one block: a row per check and a column per language.

// The lines a patch adds, without their "+".
const addedText = patch => String(patch || "").split("\n").filter(l => l.startsWith("+") && !l.startsWith("+++")).map(l => l.slice(1));

// The components that a commons PR in the PR box is about, from components.json's config. A commons PR
// is about a component when it adds the component's test server feature to a feature-set.json, adds tests
// of that feature, or changes the component's mutation reasons file. The PRs that its Test-Server-Override
// line names don't count: they are what its tests run on.
async function componentsOf(config, source) {
  const [p] = await C.prsFor(source);
  if (!p || p.repo !== C.COMMONS_REPO) return [];
  const files = await C.prFiles(p);
  return config.components.filter(comp => files.some(f => {
    const name = f.filename;
    if (/\/test-server\/config\/mutation-reasons\//.test(name) && name.endsWith(`/${comp.id}.json`)) return true;
    const feature = comp.feature && `"${comp.feature}"`;
    return !!feature && /\/test-server\/(config\/feature-set\.json$|tests\/)/.test(name) && addedText(f.patch).some(l => l.includes(feature));
  }));
}

// The spec files that a PR's added duvet annotations cite, under each of the spec's folder names.
function specsOf(files) {
  const out = new Set();
  for (const f of files || []) for (const l of String(f.patch || "").split("\n")) {
    const m = l.match(/^\+.*\/\/=\s*(?:spec|specification|aws-encryption-sdk-specification)\/([\w./-]+\.md)(?:#|\s*$)/);
    if (m) out.add(m[1]);
  }
  return [...out].sort();
}
// A spec file's name in title case, like "Multi-Keyring", until its duvet reports give its title.
const specTitle = spec => String(spec).split("/").pop().replace(/\.md$/, "").split("-").map(w => w && w[0].toUpperCase() + w.slice(1)).join("-");
// The components of a change, which every view reads: [comp]. On main, every component of components.json.
// On a PR, the spec files that its added duvet annotations cite, and those of the open commons PR that its
// Test-Server-Override line names; the components whose tests or reasons that commons PR changes
// (componentsOf); and for a language PR, those whose code it changes in its own repository. A spec with an
// entry in components.json takes that entry. Any other is {id, name, spec, implementations: [], fromSpec: true}.
// gh reads GitHub's JSON: loader.js's ghJson by default. Checks and about (componentsOf) can be replaced too.
async function componentsForChange(config, source, { gh = path => ghJson(path), Checks: C = Checks0, about = componentsOf } = {}) {
  if (!source) return config.components;
  const p = C.parsePR(source);
  if (!p) return [];
  const isCommons = p.repo === C.COMMONS_REPO;
  let commons = isCommons ? source : "";
  // A language PR whose description can't be read is still about its own code.
  if (!isCommons) commons = await (async () => {
    const named = C.overridesOf((await gh(`repos/${p.repo}/pulls/${p.n}`)).body).find(o => o.repo === C.COMMONS_REPO);
    const j = named && await gh(`repos/${named.repo}/pulls/${named.n}`);
    return j && !j.merged_at && j.state !== "closed" ? `#${named.n}` : "";
  })().catch(() => "");
  const named = commons ? await about(config, commons) : [];
  const commonsFiles = commons ? await C.prFiles(C.parsePR(commons)) : [];
  const ownFiles = isCommons ? [] : await C.prFiles(p);
  const specs = specsOf([...commonsFiles, ...ownFiles]);
  const files = ownFiles.map(f => f.filename), repo = p.repo.toLowerCase();
  // An implementation's files are paths, or folders that end in "/".
  const changes = c => !isCommons && c.implementations.some(i => String((C.implementationOf(i.lib, i.lang) || {}).repo).toLowerCase() === repo
    && (i.files || []).some(f => files.some(x => x === f || (f.endsWith("/") && x.startsWith(f)))));
  const listed = config.components.filter(c => changes(c) || named.some(n => n.id === c.id) || specs.includes(c.spec));
  const bare = specs.filter(s => !listed.some(c => c.spec === s)).map(spec => ({ id: spec, name: specTitle(spec), spec, implementations: [], fromSpec: true }));
  return [...listed, ...bare.sort((x, y) => x.name.localeCompare(y.name))];
}

// The component's tests on one server: the tests summary's featureTotals, or null when the run has no
// such server or isn't read.
function featureOn(comp, impl, tests) {
  if (!tests || tests.state !== "done" || !tests.servers[impl.lang]) return null;
  const S = C.summaries.tests;
  return S.featureTotals(tests.results, S.featuresOf(tests.decl, tests.results).byFeature[comp.feature] || [], comp.feature, impl.lang);
}
const signed = (n, words) => `${n > 0 ? "+" : "−"}${C.fmt(Math.abs(n))} ${words}`;
// How many more or fewer runs pass than on the parent, like "14 more than main".
const moreThan = (n, label) => `${C.fmt(Math.abs(n))} ${n > 0 ? "more" : "fewer"} than ${label}`;
const bugWords = n => Math.abs(n) === 1 ? "known bug" : "known bugs";
// What moreThan counts, without the number: "more than main".
const moreKind = (n, label) => `${n > 0 ? "more" : "fewer"} than ${label}`;

// The component's tests on one server, against the parent's. When the parent ran none of them, the whole
// count is new, like "114 new runs pass". Otherwise the second line says what changed, or "same as main".
// Known bugs go on the second line. A cell that failed or has nothing to show is testsCell's.
function testsChange(comp, impl, tests, parentTests, label = "main") {
  const cell = testsCell(comp, impl, tests);
  // A cell where the feature is off has no runs to compare.
  if (!["pass", "warn"].includes(cell.state) || cell.off || !parentTests || parentTests.state !== "done") return cell;
  const now = featureOn(comp, impl, tests), was = featureOn(comp, impl, parentTests) || { t: [0, 0], bugs: [] };
  const [p] = now.t, [wp, wf] = was.t, bugs = now.bugs.length - was.bugs.length;
  const title = `${cell.title}\n${label}: ${C.countsText([[wp, "passed"], [wf, "failed"]]) || "none ran"}`;
  // The count is of runs, since a pair test runs once per pair of languages; its known bugs skip some of them.
  if (!wp && !wf) return C.subKind(C.valued({ ...cell, text: `${C.fmt(p)} new ${p === 1 ? "run passes" : "runs pass"}`, sub: now.bugs.length ? `${C.fmt(now.bugs.length)} ${bugWords(now.bugs.length)} ${now.bugs.length === 1 ? "skips" : "skip"} some runs` : "",
    title: `${title}\n${C.fmt(p)} new: runs of the component's tests that pass here and that ${label} doesn't have. A pair test runs once for each pair of languages.` }, p, p === 1 ? "new run passes" : "new runs pass", false, true), "known bugs skip some runs");
  if (p === wp && !bugs) return { ...cell, same: true, sub: `same as ${label}`, title };
  return C.subKind({ ...cell, sub: p !== wp ? moreThan(p - wp, label) : signed(bugs, bugWords(bugs)), title }, p !== wp ? moreKind(p - wp, label) : "known bugs");
}

// A server's other tests: its totals without the component's own tests. null when either isn't read.
function otherOn(comp, impl, tests) {
  const s = tests && tests.state === "done" && tests.servers[impl.lang];
  const f = s && featureOn(comp, impl, tests);
  return f ? { p: s.t[0] - f.t[0], f: s.t[1] - f.t[1], bugs: s.bugs.filter(b => !f.bugs.includes(b)).length } : null;
}
// The other tests on one server, against the parent's. null when there is nothing to compare.
function otherCell(comp, impl, tests, parentTests, label = "main") {
  const now = otherOn(comp, impl, tests), was = otherOn(comp, impl, parentTests);
  if (!now || !was) return null;
  const title = `${impl.lang}: the tests that aren't the ${comp.name}'s\nthis PR: ${C.countsText([[now.p, "passed"], [now.f, "failed"]])}`
    + `\n${label}: ${C.countsText([[was.p, "passed"], [was.f, "failed"]])}`;
  const sub = now.p !== was.p ? moreThan(now.p - was.p, label) : now.bugs !== was.bugs ? signed(now.bugs - was.bugs, bugWords(now.bugs - was.bugs)) : `same as ${label}`;
  const kind = now.p !== was.p ? moreKind(now.p - was.p, label) : now.bugs !== was.bugs ? "known bugs" : "";
  if (now.f) return C.subKind(C.valued({ state: "fail", text: `${C.fmt(now.f)} failed`, sub, title, n: now.p }, now.f, "failed"), kind);
  const same = now.p === was.p && now.f === was.f && now.bugs === was.bugs;
  return C.subKind(C.valued({ state: now.bugs ? "warn" : "pass", text: `${C.fmt(now.p)} passed`, sub, same, title, n: now.p }, now.p, "passed"), kind);
}

// The not caught mutants that no reason in the component's reasons file explains.
function noReasonCell(mutation) {
  if (!mutation || mutation.status === "load") return { state: "load", text: "" };
  if (mutation.status !== "done") return { state: "none", text: "" };
  let n = 0, all = 0;
  for (const p of mutation.parts) {
    const known = new Set(((p.results.reasons || {}).list || []).map(x => x.title));
    for (const m of p.results.mutants || []) if (NOT_CAUGHT.has(m.status)) { all++; if (!known.has(m.reason)) n++; }
  }
  // A mutant with no reason yet is a reason to write, not a failing test: a light amber, with its unit in the words.
  // Mutants with no reason are a thing to fix, as the change's list says (❌): the cell fails.
  if (n) return C.valued({ state: "fail", text: `${C.fmt(n)} no reason`, title: `${C.fmt(n)} of the ${C.fmt(all)} mutants that no test catches have no reason yet`, n, facts: { noReason: n, notCaught: all } }, n);
  return C.valued({ state: "pass", text: "0", title: all ? `Each of the ${C.fmt(all)} mutants that no test catches has a reason` : "Every mutant is caught", n }, 0);
}

// The rows of a PR's component block, in order. page is the check page that a cell opens, and params
// go with it, like the reason whose mutants the Mutation testing page opens.
const SUMMARY_ROWS = [
  { id: "tests", label: "Test servers", page: "test-servers", lines: 2 },
  { id: "other", label: "Other tests", page: "test-servers", depth: 1, lines: 2 },
  // run: the row's numbers come from the commons test server run, so a cell says whose run when it isn't the PR's.
  { id: "mutants", label: "Mutation testing", page: "mutation", run: true },
  { id: "noReason", label: "No reason yet", page: "mutation", depth: 1, params: { reason: "No reason yet" } },
  { id: "lines", label: "Line coverage", page: "line-coverage", run: true },
  { id: "branches", label: "Branch coverage", page: "branch-coverage", run: true },
];
// A cell with nothing to show: no check, no code, not read, or a coverage report with no line of the code.
const NOTHING = new Set(["none", "na", "empty", "unread"]);
const nothing = c => !c || NOTHING.has(c.state) || (c.state === "zero" && /^no (lines|branches)$/.test(c.text || ""));

// One component's block for a PR on All checks, against its parent: {comp, impls, rows, added, noReason,
// others}. data and parentData are load's on the PR and on its parent, and label names the parent, like
// "main" or "#179". scope is the "library|language" keys of the code the PR is about (Checks.prScope's
// all), or null for all of it.
//   impls     the implementations in the scope with something to show, in components.json's order
//   rows      [{...SUMMARY_ROWS entry, cells}], one cell per implementation, without a row that has
//             nothing to show. Other tests shows only when they differ from the parent's on some server.
//   added     [{impl, n}]: how many of the component's tests pass on each server that the parent's don't
//   noReason  [{impl, n}]: the mutants with no reason yet, on each implementation that has some
//   others    {lib: {same, n, langs}}: whether every server's other tests match the parent's, how many
//             pass on each server when that is one number, and the servers. A library whose servers
//             aren't all read is left out.
function summaryOf(comp, data, parentData, label = "main", scope = null) {
  const impls = comp.implementations.filter(i => !i.missing && (!scope || scope.has(i.lib + "|" + i.lang)))
    .map(i => ({ ...i, repo: (C.implementationOf(i.lib, i.lang) || {}).repo }));
  const cols = impls.map(impl => {
    const base = data ? rowCells(comp, impl, data) : {};
    const tests = data && data.tests[impl.lib], parentTests = parentData && parentData.tests[impl.lib];
    const mutation = data && data.mutation[impl.lib + "|" + impl.lang];
    const load = { state: "load", text: "" };
    return { impl, cells: {
      tests: data ? testsChange(comp, impl, tests, parentTests, label) : load,
      other: impl.noTestServer || !data ? null : otherCell(comp, impl, tests, parentTests, label),
      mutants: base.mutants ? { ...base.mutants, sub: "" } : load,
      noReason: data && impl.mutation && impl.mutation.length ? noReasonCell(mutation) : { state: "none", text: "" },
      lines: base.lines || load,
      branches: base.branches || load,
    } };
  }).filter(col => !Object.values(col.cells).every(nothing));
  const rows = SUMMARY_ROWS.map(r => ({ ...r, cells: cols.map(col => col.cells[r.id] || { state: "none", text: "" }) }))
    .filter(r => r.id === "other" ? r.cells.some(c => c.state !== "none" && !c.same) : !r.cells.every(nothing));
  const added = cols.filter(col => !col.impl.noTestServer).flatMap(col => {
    const now = featureOn(comp, col.impl, data && data.tests[col.impl.lib]), was = featureOn(comp, col.impl, parentData && parentData.tests[col.impl.lib]);
    const n = now && parentData && parentData.tests[col.impl.lib] && parentData.tests[col.impl.lib].state === "done" ? now.t[0] - (was ? was.t[0] : 0) : 0;
    return n > 0 ? [{ impl: col.impl, n }] : [];
  });
  const noReason = cols.filter(col => col.cells.noReason.n).map(col => ({ impl: col.impl, n: col.cells.noReason.n }));
  const others = {};
  for (const lib of new Set(cols.filter(col => !col.impl.noTestServer).map(col => col.impl.lib))) {
    const mine = cols.filter(col => col.impl.lib === lib && !col.impl.noTestServer);
    const cells = mine.map(col => col.cells.other);
    if (cells.some(c => !c)) continue;
    const ns = new Set(cells.map(c => c.n));
    others[lib] = { same: cells.every(c => c.same), n: ns.size === 1 ? [...ns][0] : null, langs: mine.map(col => col.impl.lang) };
  }
  return { comp, impls: cols.map(col => col.impl), rows, added, noReason, others };
}

// The words for the other tests that match the parent's, from summaryOf's others, like
// ["the 1,211 other MPL tests on every server"] or ["the other ESDK tests on rust"].
const sameTestsWords = others => Object.entries(others).filter(([, o]) => o.same)
  .map(([lib, o]) => `the ${o.n ? C.fmt(o.n) + " " : ""}other ${lib} tests on ${o.langs.length > 1 ? "every server" : o.langs[0]}`);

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
// {"lib|lang": result}}. onUpdate(data) is called as parts arrive. testsOnly reads only the tests, which is
// all that All checks compares with a PR's parent. mutationOnly reads only the mutation results, which is
// all that the Mutation testing page shows.
function load(comp, source, onUpdate = () => {}, { testsOnly = false, mutationOnly = false } = {}) {
  const data = { tests: {}, coverage: {}, mutation: {} };
  const tell = () => onUpdate(data);
  const impls = comp.implementations.filter(i => !i.missing)
    .map(i => ({ ...i, repo: (C.implementationOf(i.lib, i.lang) || {}).repo }));
  const libs = mutationOnly ? [] : [...new Set(impls.map(i => i.lib))];
  const jobs = [];
  for (const lib of libs) {
    jobs.push(C.summaries.tests.load(lib, source, d => { data.tests[lib] = d; tell(); }).then(d => { data.tests[lib] = d; tell(); }));
    if (testsOnly) continue;
    jobs.push(C.summaries.coverage.load(lib, source, d => { data.coverage[lib] = d; tell(); }).then(d => { data.coverage[lib] = d; tell(); }));
  }
  for (const impl of impls.filter(i => !testsOnly && i.mutation && i.mutation.length && i.repo)) {
    const key = impl.lib + "|" + impl.lang;
    data.mutation[key] = { status: "load" };
    jobs.push(loadMutation(impl, source).then(r => { data.mutation[key] = r; tell(); },
      e => { data.mutation[key] = { status: "err", error: e.message || String(e) }; tell(); }));
  }
  return Promise.allSettled(jobs).then(() => data);
}

const api = { COLUMNS, NO_BRANCHES, inFiles, scopeStats, scopeOf, forComponent, testsCell, coverageCells, mutationCell, reasonRows,
  rowMutants, reasonTable, duvetCell, rowCells, load, addedText, componentsOf, componentsForChange, specsOf, featureOn, testsChange, otherCell, noReasonCell, SUMMARY_ROWS, summaryOf,
  sameTestsWords };
if (node) module.exports = api;
else window.Compare = api;
})();
