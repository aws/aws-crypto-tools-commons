// dashboard/code/tree.js: what each check found in each file of one library's code in one language, and
// in each folder. The Code page draws its tree table and code pane from it, and All checks' code pane
// marks lines with it. The data is what the summaries in ../summaries/ already read: collect() takes d,
// the summaries' data for one library by summary id (d.coverage, d.mutation, d.duvet, d.proofs).
// Load it after ../checks.js and the summaries.
(() => {
"use strict";
const node = typeof module !== "undefined";
const C = node ? require("../checks.js") : window.Checks;
const S = node ? {
  coverage: require("../summaries/coverage.js"), mutation: require("../summaries/mutation.js"),
  duvet: require("../summaries/duvet.js"), proofs: require("../summaries/proofs.js"),
} : C.summaries;

// The columns of the tree, in order: id, name, and the All checks row whose cell for the whole code
// stands in for every file's cell while that row loads, is not set up, or could not be read.
const COLUMNS = [
  { id: "tests", name: "Test servers", row: "lines" },
  { id: "local", name: "Local tests", row: "lines" },
  { id: "lines", name: "Line coverage", row: "lines" },
  { id: "branches", name: "Branch coverage", row: "branches" },
  { id: "mutants", name: "Mutation testing", row: "mutants" },
  { id: "duvet", name: "Duvet", row: "duvet" },
  { id: "reach", name: "Duvet test reach", row: "reach" },
  { id: "proofs", name: "Proofs", row: "proofs" },
];
// The states in which a whole-code cell says the same for every file.
const WHOLE = new Set(["load", "none", "unread", "err", "na", "empty"]);

// The columns that can apply to one implementation: a check with no artifact named for it in
// Checks.IMPLEMENTATIONS can never have a result, so its column is left out. cov, once it is read, says
// whether the code has a test server.
function columnsOf(impl, cov = null) {
  const has = list => !!(list && list.length);
  return COLUMNS.filter(c => ({
    tests: has(impl.coverage) && !!C.LIBRARY[impl.lib].product && !(cov && cov.localOnly),
    local: has(impl.coverage), lines: has(impl.coverage), branches: has(impl.coverage),
    mutants: has(impl.mutation),
    duvet: !!impl.duvet && C.applies(C.ROW.duvet, impl),
    reach: has(impl.reach),
    proofs: impl.proofs !== undefined,
  })[c.id]);
}

// A duvet annotation's path is relative to the folder the report ran in; dir is that folder from the
// repository's root. "a/./b/../c" -> "a/c".
function repoPath(dir, file) {
  const out = [];
  for (const part of `${dir ? dir + "/" : ""}${file}`.split("/")) {
    if (part === "..") out.pop();
    else if (part && part !== ".") out.push(part);
  }
  return out.join("/");
}

// ---------- what each check found, by file ----------
// A file's or folder's counts:
//   cov     {total, s, l, b, bt, bs, bl, bb} as coverage's totals, or null when coverage counts none of its lines
//   mut     {killed, survived, uncovered}: its mutants, not counting unviable or unsampled ones
//   duvet   Map(requirement key -> done): the requirements whose code or implication annotation is in it
//   reach   Map(finding index -> ok): the reach findings whose implementation region is in it, that were checked
//   proofs  Verus's line counts by kind, or null
const emptyCounts = () => ({ cov: null, mut: { killed: 0, survived: 0, uncovered: 0 }, duvet: new Map(), reach: new Map(), proofs: null });
const COV_KEYS = ["total", "s", "l", "b", "bt", "bs", "bl", "bb"];
// Adds b's counts into a.
function addCounts(a, b) {
  if (b.cov) { a.cov = a.cov || Object.fromEntries(COV_KEYS.map(k => [k, 0])); for (const k of COV_KEYS) a.cov[k] += b.cov[k]; }
  for (const k in a.mut) a.mut[k] += b.mut[k];
  for (const [k, v] of b.duvet) a.duvet.set(k, v);
  for (const [k, v] of b.reach) a.reach.set(k, v);
  if (b.proofs) { a.proofs = a.proofs || {}; for (const [k, n] of Object.entries(b.proofs)) a.proofs[k] = (a.proofs[k] || 0) + n; }
  return a;
}

// Everything the checks found in the files of one implementation. d is the summaries' data for its library.
// changed, for a PR in the code's repository, is Checks.prChanges' Map: then only the files it changes are
// kept, and coverage counts only the lines it adds or changes (coverage's changedFiles).
// allFiles, when given, is every file path of the code's commit: each library file among them gets a row,
// even with no check's results.
// -> {files: Map(path -> file)}. Each file is {f, server, counts, cov, sides, mutants, allMutants, notes, regions, reach, proof}:
//   server      whether it is the test server's own code
//   cov         coverage's file, with every line's hits for the code pane; counts.cov counts only changed lines
//   sides       {server, local}: Map(line -> Map(branch id -> times taken)) for each side, or null
//   mutants     its mutants that survive or that no test covers
//   allMutants  those and the caught ones
//   notes       [{line, kind, text, done, tests}]: its duvet annotations, kind as the report's (C code, T test, I
//               implied, ...), done whether the requirement is done, and tests, on a code or implication
//               annotation, the test annotations of the same requirement: [{f, line}]
//   regions     [[first, last, ok, quote]]: the code under its implementation annotations that reach checked
//   reach       [{ok, quote, tests, line, end}]: the same as reach's findings, with the tests that should run it
//   proof       verification-status.json's file, or null
function collect(impl, d, changed = null, allFiles = null) {
  const files = new Map();
  const get = f => {
    if (!files.has(f)) files.set(f, { f, server: S.coverage.isServerCode(f), counts: emptyCounts(), cov: null, sides: null, mutants: [], allMutants: [], notes: [], regions: [], reach: [], proof: null });
    return files.get(f);
  };
  const mine = f => C.ownsFile(impl, f) && (!changed || changed.has(f));

  const cov = d.coverage && S.coverage.covOf(d.coverage, impl.lang);
  if (cov) {
    const all = new Map(cov.files.map(x => [x.f, x]));
    for (const x of (changed && cov.changedFiles) || cov.files) {
      if (!mine(x.f)) continue;
      const file = get(x.f);
      file.cov = all.get(x.f) || x;
      // Each branch side's count from the test server and from the local tests, which mergeFiles adds
      // up. lineMarks reads them on a line that has branch sides but no count of its own.
      file.sides = { server: (cov.serverBranches || new Map()).get(x.f) || new Map(), local: (cov.local && cov.local.branches && cov.local.branches.get(x.f)) || new Map() };
      file.counts.cov = Object.fromEntries(COV_KEYS.map(k => [k, x[k]]));
    }
  }

  const m = d.mutation && d.mutation.langs && d.mutation.langs[impl.lang];
  if (m && m.status === "done") for (const y of m.parts.flatMap(p => p.results.mutants || [])) {
    if (!y.file || !mine(y.file) || y.status === "not_sampled" || y.status === "unviable") continue;
    const file = get(y.file), k = y.status === "killed" || y.status === "timed_out" ? "killed" : y.status === "survived" ? "survived" : "uncovered";
    file.counts.mut[k]++;
    file.allMutants.push(y);
    if (k !== "killed") file.mutants.push(y);
  }

  // A code or implication annotation puts its file in the tree. The other kinds, like a test's, only mark
  // their lines in a file that is in it for another reason, so test files don't fill the tree.
  const col = d.duvet && (d.duvet.columns || []).find(c => c.langs.includes(impl.lang));
  const notes = [];
  if (col && col.state === "done") for (const [spec, sp] of Object.entries(col.specs)) for (const r of sp.reqs) {
    const key = `${spec}#${r.sec}|${r.q}`, done = S.duvet.isDone(S.duvet.state(r));
    const tests = r.ann.filter(([kind]) => kind === "T").map(([, src, line]) => ({ f: repoPath(col.dir, src), line }));
    for (const [kind, src, line] of r.ann) {
      const f = repoPath(col.dir, src);
      if (!mine(f)) continue;
      notes.push([f, { line, kind, text: `${spec}#${r.sec}: ${r.q}`, done, tests: kind === "C" || kind === "I" ? tests : [] }]);
      if (kind === "C" || kind === "I") get(f).counts.duvet.set(key, done);
    }
  }
  if (col && col.reach && col.reach.state === "done") (col.reach.findings || []).forEach((x, i) => {
    const ok = x.state === "ok";
    if (!ok && !S.duvet.REACH_BAD.has(x.state)) return;
    for (const at of x.implementations || []) {
      if (!at.path || !mine(at.path)) continue;
      const file = get(at.path);
      file.counts.reach.set(i, ok);
      const quote = (x.requirement || {}).quote || "";
      if (at.region) file.regions.push([at.region[0], at.region[1], ok, quote]);
      file.reach.push({ ok, quote, tests: x.tests || [], line: at.region ? at.region[0] : 0, end: at.region ? at.region[1] : 0 });
    }
  });

  const status = d.proofs && d.proofs.status;
  if (impl.proofs !== undefined && status) for (const p of status.files || []) {
    if (S.proofs.crateOfPath(p.path) !== impl.proofs || p.path.startsWith("verification/") || !mine(p.path)) continue;
    const file = get(p.path);
    file.proof = p;
    file.counts.proofs = { ...p.counts };
  }

  // A PR's changed files that no check found anything in are still its code.
  if (changed) for (const f of changed.keys()) if (mine(f) && C.isLibraryCode(f)) get(f);
  if (allFiles) for (const f of allFiles) if (mine(f) && C.isLibraryCode(f)) get(f);
  for (const [f, note] of notes) if (files.has(f)) files.get(f).notes.push(note);
  return { files };
}

// ---------- the tree ----------
// The folders and files under root, as a tree: {name, path, dirs: [folder], files: [file], counts}. A
// folder's counts sum its files'. A file outside root sits at the top with its whole path.
function buildTree(files, root = "") {
  const top = { name: root, path: root, dirs: new Map(), files: [] };
  for (const file of files) {
    const rel = root && file.f.startsWith(root + "/") ? file.f.slice(root.length + 1) : file.f;
    const parts = rel.split("/");
    let at = top;
    for (const part of parts.slice(0, -1)) {
      if (!at.dirs.has(part)) at.dirs.set(part, { name: part, path: at.path ? `${at.path}/${part}` : part, dirs: new Map(), files: [] });
      at = at.dirs.get(part);
    }
    at.files.push(file);
  }
  const finish = dir => {
    const dirs = [...dir.dirs.values()].map(finish);
    const counts = emptyCounts();
    for (const x of [...dirs, ...dir.files]) addCounts(counts, x.counts);
    // A folder that holds only one folder is shown as one row with it, like src/main/java/com/.
    if (dir !== top && dirs.length === 1 && !dir.files.length) return { ...dirs[0], name: `${dir.name}/${dirs[0].name}` };
    return { name: dir.name, path: dir.path, dirs, files: dir.files, counts };
  };
  return finish(top);
}
// The folder of a tree at path, or null. A folder shown as one row with the folder it holds has that
// folder's path.
function findDir(dir, path) {
  if (dir.path === path) return dir;
  for (const sub of dir.dirs) { const got = findDir(sub, path); if (got) return got; }
  return null;
}
// Every file in a folder and the folders under it.
const filesUnder = dir => [...dir.files, ...dir.dirs.flatMap(filesUnder)];
// Whether a click on a cell can explain it: "—", "none", and a cell that says the same for every file
// have nothing more to show.
const explains = cell => !!cell && !WHOLE.has(cell.state) && cell.text !== "—" && cell.text !== "none";
// Whether a cell finds something short of all good, or couldn't be read: the code pane names only these
// under a file's name.
const saysSomething = cell => !!cell && (cell.state === "err" || (explains(cell) && cell.state !== "pass"));
// Worst line coverage first; what coverage counts nothing in goes last, then by name.
const lineShare = x => x.counts.cov && x.counts.cov.total ? x.counts.cov.b / x.counts.cov.total : 2;
const byWorstLines = (a, b) => lineShare(a) - lineShare(b) || (a.name || a.f).localeCompare(b.name || b.f);

// ---------- cells ----------
const na = title => ({ state: "na", text: "—", title });
const none = title => ({ state: "zero", text: "none", title });
// The cells of one file or folder, by column id, in the words of each check's own cell. ctx:
//   pr         the PR box holds a PR, so reach and mutation results cover only its changes
//   changed    coverage counts only the lines the PR adds or changes
//   mutScope   the mutation results' scope: "changed" or "full"
//   whole      the cells of the whole code, by All checks row id
function cellsOf(counts, ctx) {
  const { cov, mut, duvet, reach, proofs } = counts;
  const lines = ctx.changed ? "changed lines" : "lines";
  const share = (n, of, what) => C.shareCell(n, of, `${C.fmt(n)} of ${C.fmt(of)} ${what}`);
  const noLines = na(`coverage counts no ${lines} in it`);
  const caught = mut.killed, bad = mut.survived + mut.uncovered;
  const mutTitle = `${C.fmt(caught)} caught, ${C.fmt(mut.survived)} survive, ${C.fmt(mut.uncovered)} not covered`;
  const reachOk = [...reach.values()].filter(Boolean).length, reachBad = reach.size - reachOk;
  const reachTitle = `${C.fmt(reachOk)} of ${C.plural(reach.size, "test annotation")} run their code`;
  const done = [...duvet.values()].filter(Boolean).length;
  const shipped = proofs ? S.proofs.SHIPPED.reduce((t, k) => t + (proofs[k] || 0), 0) : 0;
  const checked = proofs ? S.proofs.CHECKED.reduce((t, k) => t + (proofs[k] || 0), 0) : 0;
  const out = {
    tests: cov ? share(cov.s, cov.total, `${lines} the test server ran`) : noLines,
    local: cov ? share(cov.l, cov.total, `${lines} the local tests ran`) : noLines,
    lines: cov ? share(cov.b, cov.total, lines) : noLines,
    branches: cov && cov.bt ? share(cov.bb, cov.bt, ctx.changed ? "changed branch sides" : "branch sides") : na("no branch sides"),
    mutants: !caught && !bad ? none("no mutants in it")
      : ctx.mutScope === "changed" ? (bad ? C.valued({ state: "fail", text: `${C.fmt(bad)} survive`, title: mutTitle }, bad, "survive") : { state: "pass", text: "all caught", title: mutTitle })
      : C.shareCell(caught, caught + bad, mutTitle),
    duvet: duvet.size ? C.valued({ ...C.shareCell(done, duvet.size, `${C.fmt(done)} of ${C.plural(duvet.size, "requirement")} cited here done`),
      text: `${C.fmt(done)} of ${C.fmt(duvet.size)}` }, done, `of ${C.fmt(duvet.size)}`) : none("no requirement cites it"),
    reach: !reach.size ? none("no test annotation's code is in it")
      : !ctx.pr ? C.shareCell(reachOk, reach.size, reachTitle)
      : reachBad ? C.valued({ state: "fail", text: `${C.fmt(reachBad)} not reached`, title: reachTitle }, reachBad, "not reached") : { state: "pass", text: "all reached", title: reachTitle },
    proofs: !proofs ? na("Verus checks nothing in it") : !shipped ? na("no shipped fn lines")
      : C.shareCell(checked, shipped, `${C.fmt(checked)} of ${C.fmt(shipped)} fn lines checked`),
  };
  // While a check loads, or when it has nothing, each file says what the whole code's cell says.
  for (const c of COLUMNS) {
    const w = ctx.whole && ctx.whole[c.row];
    if (w && WHOLE.has(w.state)) out[c.id] = w;
  }
  return out;
}

// ---------- the marks on each line ----------
// What each check found on each line of one file, for the code pane: Map(line -> marks), where marks is
// {server, local, run, br: [taken, of], fromSides, mutants, allMutants, notes, reach, proof}. run is true or
// false on a line that coverage counts. reach is false on a line of code that a test annotation's test
// never runs.
// Rust's coverage keeps no line counts for code a macro rewrites, like the body of an #[async_trait] fn,
// but it keeps the branch sides on its lines. On such a line, fromSides is {server, local}: how many times
// each one took a side. A test ran the line when it took one of its sides, so server, local and run come
// from those counts.
function lineMarks(file) {
  const out = new Map();
  const at = n => out.get(n) || out.set(n, { mutants: [], allMutants: [], notes: [] }).get(n);
  const x = file.cov;
  if (x) {
    for (const n of new Set([...x.server.keys(), ...x.local.keys()])) {
      const m = at(n);
      m.server = x.server.get(n) > 0; m.local = x.local.get(n) > 0; m.run = m.server || m.local;
    }
    const taken = sides => sides ? [...sides.values()].reduce((t, k) => t + k, 0) : 0;
    for (const [n, br] of x.branchLines) {
      const m = at(n);
      m.br = br;
      if (m.run !== undefined || !file.sides) continue;
      m.fromSides = { server: taken(file.sides.server.get(n)), local: taken(file.sides.local.get(n)) };
      m.server = m.fromSides.server > 0; m.local = m.fromSides.local > 0; m.run = m.server || m.local;
    }
  }
  for (const y of file.mutants) at(y.line).mutants.push(y);
  for (const y of file.allMutants || []) at(y.line).allMutants.push(y);
  for (const note of file.notes) at(note.line).notes.push(note);
  for (const [a, b, ok, quote] of file.regions) for (let n = a; n <= b; n++) {
    const m = at(n);
    if (!ok) { m.reach = false; m.reachWhy = quote; } else if (m.reach === undefined) m.reach = true;
  }
  if (file.proof) for (const [a, b, kind] of file.proof.runs || []) for (let n = a; n <= b; n++) at(n).proof = kind;
  return out;
}

const Tree = { COLUMNS, columnsOf, repoPath, collect, buildTree, findDir, filesUnder, explains, saysSomething, addCounts, emptyCounts, byWorstLines, cellsOf, lineMarks };
if (node) module.exports = Tree;
else window.CodeTree = Tree;
})();
