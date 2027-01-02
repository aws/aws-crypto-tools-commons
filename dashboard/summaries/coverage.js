// dashboard/summaries/coverage.js: the lines and branch sides of a library's code that its test server and
// its own tests ran. Load it after ../test-servers/loader.js and ../checks.js.
(() => {
"use strict";
const node = typeof module !== "undefined";
const C = node ? require("../checks.js") : window.Checks;

// data, for one library and PR box value:
//   {lib, source, phase: "loading" | "done", step, run, servers: [language], covs: [cov], error, serverPhase, localOnlyError}
// run is the test server run (none for S3EC), servers the languages its server-config.json lists. serverPhase
// is "norun" when there is no run yet and "error" when it could not be read. Each cov is one language:
//   {language, repository, commit, server, serverBranches, local, pendingLocal, localMissing, localError, localOnly,
//    libPath, files, changedFiles}
// server and local.files are Map(file -> Map(line -> hits)); serverBranches and local.branches are
// Map(file -> Map(line -> Map(branch id -> times taken))). local is undefined while it loads and null when CI
// uploaded none. localOnly marks a language with no test server, counted from its own tests alone. files is
// what mergeFiles makes of them, inside the library's folder. When the PR box holds a PR in the language's
// repository, changedFiles is the same over only the lines that the PR adds or changes; else it is null.

// A file belongs to the test server, not the library, when its path has a test-server directory in it.
const isServerCode = f => /(^|\/)[\w-]*test-servers?\//.test(f);
const libraryPath = e => (e.libraryRepository.path || ".").replace(/^\.\/?|\/$/g, "");

// Per file: the line numbers either side instrumented, and which of them each side ran. A line or branch
// counts for both when either side ran it. Only files under path count, except folders another server
// claims (excluded); the test server's own code is kept, marked code, so a page can show it apart.
// changed, for a PR, is Checks.prChanges' Map: then only the files it changes count, and in each one only
// the lines it adds or changes. The other lines keep their hits and branches, for the code view.
// only, when given, lists the files and folders inside path that are this library's, for a library whose
// code is built into another's crate.
function mergeFiles(cov, path = "", excluded = [], changed = null, only = null) {
  const local = cov.local ? cov.local.files : new Map();
  const inside = (f, p) => f === p || f.startsWith(p + "/");
  const mine = f => !only || only.some(p => inside(f, path + "/" + p));
  const wanted = f => !excluded.some(p => inside(f, p)) && (!path || (inside(f, path) && mine(f)) || isServerCode(f)) && (!changed || changed.has(f));
  const names = new Set([...cov.server.keys(), ...local.keys()].filter(wanted));
  const serverBranches = cov.serverBranches || new Map();
  const localBranches = (cov.local && cov.local.branches) || new Map();
  return [...names].map(f => {
    // A file whose patch GitHub left out counts all of its lines.
    const lineSet = changed && changed.get(f);
    const counts = n => !lineSet || lineSet.has(n);
    const s = cov.server.get(f) || new Map(), l = local.get(f) || new Map();
    const lines = [...new Set([...s.keys(), ...l.keys()])].filter(counts);
    let sh = 0, lh = 0, bh = 0;
    for (const n of lines) {
      const a = s.get(n) > 0, b = l.get(n) > 0;
      sh += a; lh += b; bh += a || b;
    }
    // branchLines: line -> [branches taken, branches on the line].
    const sb = serverBranches.get(f) || new Map(), lb = localBranches.get(f) || new Map();
    const branchLines = new Map();
    let bt = 0, bs = 0, bl = 0, bb = 0;
    for (const n of new Set([...sb.keys(), ...lb.keys()])) {
      const a = sb.get(n) || new Map(), b = lb.get(n) || new Map();
      const ids = new Set([...a.keys(), ...b.keys()]);
      let taken = 0, ts = 0, tl = 0;
      for (const id of ids) {
        const x = a.get(id) > 0, y = b.get(id) > 0;
        ts += x; tl += y; taken += x || y;
      }
      branchLines.set(n, [taken, ids.size]);
      if (counts(n)) { bt += ids.size; bb += taken; bs += ts; bl += tl; }
    }
    return { f, total: lines.length, s: sh, l: lh, b: bh, bt, bs, bl, bb, branchLines, server: s, local: l, code: isServerCode(f),
      changed: lineSet || null };
  }).filter(x => x.total);
}

// Sums of mergeFiles' counts: total lines; lines the test server (s), local tests (l) and either (b) ran;
// branch sides (bt) and the sides each took (bs, bl, bb).
function totals(files) {
  const t = { total: 0, s: 0, l: 0, b: 0, bt: 0, bs: 0, bl: 0, bb: 0 };
  for (const x of files) for (const k in t) t[k] += x[k];
  return t;
}
// Whole percent, rounded down, as every page writes a share.
const pctText = C.pctText;

// Why a report can have no branch records.
const NO_BRANCH = {
  go: "Go's coverage counts blocks of statements, not branches. gobco measures branches, but only under go test, not in a built server.",
  net: "dotnet-coverage counts blocks, not branches.",
};
const noBranchTip = lang => NO_BRANCH[lang] || "This run's coverage report has no branch records.";

// ---------- reading GitHub ----------
// Every page of a list, not just the first 100.
async function ghAll(path, key) {
  const out = [];
  for (let page = 1; ; page++) {
    const got = (await ghJson(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`))[key] || [];
    out.push(...got);
    if (got.length < 100) return out;
  }
}

// Each server's coverage in the run's report artifacts: [{language, repository, commit, server, serverBranches}].
// The newest artifact wins when two report one language.
async function serverCoverage(product, run, progress) {
  const arts = await reportArtifacts(run.repo, run.databaseId, product);
  if (!arts.length) throw new Error(`run ${run.databaseId} has no ${product}-test-server-reports artifact`);
  const parts = await Promise.all(arts.map(art => cachedArtifact(run.repo, art, progress, reportCoverage, "cov3")));
  const out = [];
  for (const part of parts) for (const r of part)
    if (!out.some(x => x.language === r.meta.language)) out.push({ ...r.meta, server: r.server, serverBranches: r.serverBranches });
  return out;
}

// The newest local-coverage-* artifact of each name on a commit: the given run's own (a test server run
// inside the library's CI) plus every other run on that commit.
const artifactsAt = new Map();
function localArtifacts(repo, commit, run) {
  const key = repo + "@" + commit;
  if (!artifactsAt.has(key)) artifactsAt.set(key, (async () => {
    // The commit's runs and artifacts are Checks' one read of them, which the other checks share. A run that
    // isn't on the commit reads its own list.
    const [runs, onCommit] = await Promise.all([C.runsOnCommit(repo, commit), C.artifactsOnCommit(repo, commit)]);
    const ids = [...new Set([...(run && run.repo === repo ? [run.databaseId] : []), ...runs.map(r => r.id)])];
    const newest = new Map();
    const listOf = async id => runs.some(r => r.id === id) ? onCommit.filter(a => a.run === id) : ghAll(`repos/${repo}/actions/runs/${id}/artifacts`, "artifacts");
    for (const [id, arts] of await Promise.all(ids.map(async id => [id, await listOf(id)])))
      for (const a of arts) {
        if (!a.name.startsWith("local-coverage-") || a.expired) continue;
        const seen = newest.get(a.name);
        if (!seen || a.created_at > seen.created_at) newest.set(a.name, { ...a, runUrl: `https://github.com/${repo}/actions/runs/${id}` });
      }
    return newest;
  })());
  return artifactsAt.get(key);
}

// A repository whose CI measures its own tests only on pull requests has no local-coverage-* artifact on a main
// commit. For each name the commit lacks, this takes the artifact from the pull request that merged the
// commit, or else from the pull requests that merged the commits before it, newest first. Each artifact taken
// this way has pr, the pull request's number, and the page says that the local side comes from it.
const MERGED_PR_COMMITS = 10;
async function fromMergedPrs(repo, commit, newest, names) {
  const want = () => (names && names.length ? names.some(n => !newest.has(n)) : !newest.size);
  if (!want()) return newest;
  const out = new Map(newest);
  const commits = await ghJson(`repos/${repo}/commits?sha=${commit}&per_page=${MERGED_PR_COMMITS}`);
  for (const c of commits) {
    const prs = await ghJson(`repos/${repo}/commits/${c.sha}/pulls`);
    const pr = prs.find(p => p.merged_at && p.merge_commit_sha === c.sha);
    if (!pr) continue;
    for (const [name, a] of await localArtifacts(repo, pr.head.sha, null))
      if (!out.has(name)) out.set(name, { ...a, pr: pr.number });
    if (names && names.length ? names.every(n => out.has(n)) : out.size) break;
  }
  return out;
}

// The library's own test coverage for one language at a commit, from the artifacts Checks.IMPLEMENTATIONS
// names for it (every local-coverage-* one when it names none).
// -> {files, branches, from, at, artifacts, missing, prs}, with files null when none was found. prs lists the
// merged pull requests that fromMergedPrs took artifacts from. from is the run that
// uploaded the newest of the artifacts and at is when.
// impl, when given, takes in the coverage artifacts it doesn't list yet (Checks.discoverArtifacts).
async function localCoverageFor(repo, commit, run, names, progress, impl = null) {
  const newest = await fromMergedPrs(repo, commit, await localArtifacts(repo, commit, run), names);
  if (impl) C.discoverArtifacts(impl, [...newest.keys()]);
  const chosen = names && names.length ? names.filter(n => newest.has(n)).map(n => newest.get(n)) : [...newest.values()];
  const missing = names ? names.filter(n => !newest.has(n)) : [];
  if (!chosen.length) return { files: null, missing };
  const files = new Map(), branches = new Map();
  const parts = await Promise.all(chosen.map(a => cachedArtifact(repo, a, progress, async (zip, entries) => {
    const m = new Map(), b = new Map();
    for (const e of entries.filter(e => e.name.endsWith(".lcov"))) parseLcov(await zipText(zip, e), m, b);
    return { files: m, branches: b };
  }, "cov3")));
  for (const p of parts) { mergeLines(files, p.files); mergeBranches(branches, p.branches); }
  const newestArt = chosen.reduce((p, a) => a.created_at > p.created_at ? a : p);
  const prs = [...new Set(chosen.filter(a => a.pr).map(a => a.pr))].sort((a, b) => a - b);
  return { files, branches, from: newestArt.runUrl, at: newestArt.created_at, artifacts: chosen.map(a => a.name).sort(), missing, prs };
}

// The commit to read a language's local coverage at when it has no test server: for a PR box value, the head
// of the PR in its repository (Checks.prsFor also finds the PRs a commons PR's Test-Server-Override names);
// on main, the commit of the newest of its artifacts on the repository's default branch.
async function localOnlyCommit(impl, source) {
  if (source) {
    if (!C.parsePR(source)) return null;
    const pr = (await C.prsFor(source)).find(p => p.repo === impl.repo);
    return pr ? pr.pr.head.sha : null;
  }
  const arts = (await Promise.all(impl.coverage.map(name => C.artifactOnMain(impl.repo, name)))).filter(Boolean);
  const best = arts.sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  return best ? best.workflow_run.head_sha : null;
}

// The lines that the PR box's PR adds or changes, when it is a library's PR: {repo, lines: Checks.prChanges'
// Map}, else null. A commons PR changes tests, not code, so its pages count all of the libraries' lines.
async function changesFor(source) {
  if (!source || !C.parsePR(source)) return null;
  const [pr] = await C.prsFor(source);
  return pr.repo === C.COMMONS_REPO ? null : { repo: pr.repo, lines: await C.prChanges(pr) };
}

// The library's own tests can build the same code from another folder than the test server does, like the
// MPL's Rust (Dafny): its tests build AwsCryptographicMaterialProviders/runtimes/rust and its server builds
// releases/rust/mpl. Renaming a local file from that folder (from) to the server's (to) lets both count the
// same lines, but only when the server has no such file or its file has the same lines: the local build of
// the generated implementation_from_dafny.rs holds the test modules too, so its line 500 isn't the server's
// line 500. Such a file keeps its own name, which is outside the library's folder, so only the server's counts.
// server is the test server's Map(file -> Map(line -> hits)).
function moveLocal(got, from, to, server = new Map()) {
  const same = (f, v) => { const s = server.get(f); return !s || (s.size === v.size && [...v.keys()].every(n => s.has(n))); };
  const name = new Map([...got.files].map(([f, v]) => { const t = f.startsWith(from + "/") ? to + f.slice(from.length) : f; return [f, same(t, v) ? t : f]; }));
  got.files = new Map([...got.files].map(([f, v]) => [name.get(f), v]));
  got.branches = new Map([...got.branches].map(([f, v]) => [name.get(f) || f, v]));
}
// A language's files after its local coverage is read: c is a test server's coverage, impl its
// Checks.IMPLEMENTATIONS entry, claimed the folders another server of the repository counts, changed the PR's
// changed lines or null. The local tests' files move to the server's folder (localFrom), and the library's
// folder keeps its onlyIn parts and drops its notIn parts. Sets c.files and c.changedFiles.
function mergeFor(c, impl, claimed = [], changed = null) {
  if (c.local && impl.localFrom && !c.localMoved) { moveLocal(c.local, impl.localFrom, c.libPath, c.server); c.localMoved = true; }
  const not = [...claimed, ...(impl.notIn || []).map(p => c.libPath + "/" + p)];
  c.files = mergeFiles(c, c.libPath, not, null, impl.onlyIn);
  c.changedFiles = changed && mergeFiles(c, c.libPath, not, changed, impl.onlyIn);
}

// ---------- loading ----------
async function loadLibrary(data, onUpdate) {
  const lib = data.lib, source = data.source;
  await C.productsReady(source);
  const product = C.LIBRARY[lib].product;
  const note = msg => { data.step = msg; onUpdate(data); };
  // Without the PR's patches, the cells count all of the library's lines. The pages say when they could
  // not read the PR's files, from Checks.scopeFor, which reads the same list.
  const changes = await changesFor(source).catch(() => null);
  const changedIn = c => changes && changes.repo === c.repository ? changes.lines : null;
  try {
    if (product) {
      data.run = source ? await resolveRun(product, source) : await latestGreenRun(product);
      if (!data.run) throw Object.assign(new Error(`no successful ${product}-test-server.yml run on main`), { none: true });
      const ref = data.run.repo === COMMONS ? data.run.headSha : "main";
      const entries = JSON.parse(await ghRaw(COMMONS, `${product}/test-server/config/server-config.json`, ref)).entries;
      C.discoverLanguages(lib, entries);
      data.servers = entries.map(e => e.language);
      // The library is the part of its repository that server-config.json names (esdk/ in
      // aws-crypto-tools-rust, which also holds mpl/ and prim/). A folder another server claims is left out,
      // so the C++ shim under esdk/shims/ counts for rust-cpp and not for rust.
      const libPath = Object.fromEntries(entries.map(e => [e.language, libraryPath(e)]));
      const repoOf = e => e.libraryRepository.url.replace(/^.*github\.com[:/]/, "").replace(/\.git$/, "");
      const claimed = Object.fromEntries(entries.map(e => [e.language, entries
        .filter(o => o !== e && repoOf(o) === repoOf(e)).map(libraryPath)
        .filter(p => p && p !== libraryPath(e) && (!libraryPath(e) || p.startsWith(libraryPath(e) + "/")))]));
      const remerge = c => {
        c.libPath = libPath[c.language] || "";
        mergeFor(c, C.implementationOf(lib, c.language) || {}, claimed[c.language] || [], changedIn(c));
      };
      const list = await serverCoverage(product, data.run, note);
      data.covs = list.map(c => ({ ...c, local: undefined, pendingLocal: true }));
      data.covs.forEach(remerge);
      note("finding local test coverage…");
      await Promise.all(data.covs.map(async c => {
        const impl = C.implementationOf(lib, c.language);
        const got = await localCoverageFor(c.repository, c.commit, data.run, impl && impl.coverage, note, impl)
          .catch(err => ({ files: null, missing: [], error: String(err.message || err) }));
        c.local = got.files ? got : null; c.localMissing = got.missing; c.localError = got.error; c.pendingLocal = false;
        remerge(c); onUpdate(data);
      }));
    }
  } catch (err) {
    data.error = err.message || String(err);
    // No run yet is expected (CI still going, or nothing ran for this commit).
    data.serverPhase = err.none ? "norun" : "error";
  }
  // Languages with code and local coverage but no test server: their own tests alone.
  for (const impl of C.implementationsOf(lib).filter(i => i.coverage.length && !data.servers.includes(i.lang))) {
    try {
      const commit = await localOnlyCommit(impl, source);
      if (!commit) continue;
      const got = await localCoverageFor(impl.repo, commit, null, impl.coverage, note, impl);
      const c = { language: impl.lang, repository: impl.repo, commit, server: new Map(), serverBranches: new Map(),
        local: got.files ? got : null, localMissing: got.missing, localOnly: true };
      c.libPath = (impl.dirs || [""])[0].replace(/\/$/, "");
      const not = (impl.not || []).map(d => d.replace(/\/$/, ""));
      c.files = mergeFiles(c, c.libPath, not);
      c.changedFiles = changedIn(c) && mergeFiles(c, c.libPath, not, changedIn(c));
      data.covs.push(c);
    } catch (err) {
      // The language's cell says the read failed and why, not that there is no artifact.
      data.localOnlyError = String(err.message || err);
      (data.localOnlyErrors ??= {})[impl.lang] = data.localOnlyError;
    }
  }
  data.phase = "done";
  onUpdate(data);
  return data;
}

// One load per library and PR box value. onUpdate of a later call for the same pair sees updates too.
const loads = new Map();
function load(lib, source, onUpdate = () => {}) {
  const key = lib + "|" + source;
  if (!loads.has(key)) {
    const data = { lib, source, phase: "loading", step: "", run: null, servers: [], covs: [], error: null };
    const listeners = [];
    loads.set(key, { listeners, done: loadLibrary(data, d => listeners.forEach(f => f(d))) });
  }
  const entry = loads.get(key);
  entry.listeners.push(onUpdate);
  return entry.done;
}

// ---------- cells ----------
const covOf = (data, lang) => data && (data.covs || []).find(c => c.language === lang);
const both = cell => ({ lines: cell, branches: cell });
const LOADING = { state: "load", text: "" };

// lines: the share of the library's lines that the test server or the local tests ran. branches: the share
// of branch sides taken, or none when the coverage has no branch counts. The test server's own code is left out.
// For a PR in the language's repository, both count only the lines that the PR adds or changes.
function cells(data, lang) {
  if (!data) return both(LOADING);
  const impl = C.implementationOf(data.lib, lang), server = (data.servers || []).includes(lang);
  const cov = covOf(data, lang);
  if (cov) {
    const all = totals(cov.files.filter(x => !x.code));
    if (!all.total) return both({ state: "none", text: "", title: cov.localOnly
      ? `not set up: ${cov.local ? cov.local.artifacts.join(", ") + " has no lines" : "no local test coverage"} at ${cov.commit.slice(0, 7)}`
      : "not set up: the run covered none of the library's own files. The server may use a published package." });
    const t = cov.changedFiles ? totals(cov.changedFiles.filter(x => !x.code)) : all;
    const changed = cov.changedFiles ? "changed " : "";
    const noChanges = what => ({ state: "zero", text: "no changes", title: `This PR changes no ${what} that this coverage counts.` });
    if (!t.total) return { lines: noChanges("lines"), branches: noChanges("lines") };
    // The split between the test server and the local tests, of lines or of branch sides.
    const localLine = (s, l, of) => cov.localOnly ? "local tests only: no test server"
      : `test server ${pctText(s, of)} · local tests ${cov.pendingLocal ? "loading" : pctText(l, of)}`;
    const missing = !cov.pendingLocal && !cov.local ? `\nno local test coverage at ${cov.commit.slice(0, 7)}` : "";
    const lines = { ...C.shareCell(t.b, t.total, `${C.fmt(t.b)} of ${C.fmt(t.total)} ${changed}lines\n${localLine(t.s, t.l, t.total)}${missing}`),
      facts: { ...C.shareCell(t.b, t.total).facts, ran: t.b, of: t.total, unit: `${changed}lines` } };
    const branches = t.bt
      ? { ...C.shareCell(t.bb, t.bt, `${C.fmt(t.bb)} of ${C.fmt(t.bt)} ${changed}branch sides\n${localLine(t.bs, t.bl, t.bt)}${missing}`), facts: { ...C.shareCell(t.bb, t.bt).facts, ran: t.bb, of: t.bt, unit: `${changed}branch sides` } }
      : all.bt ? noChanges("branches")
      : NO_BRANCH[lang] ? { state: "cant", text: "–", title: NO_BRANCH[lang] }
      : { state: "none", text: "", title: `no branch counts: ${noBranchTip(lang)}` };
    return { lines, branches };
  }
  // A library with no code in a language leaves the cell empty, once its server list is known.
  if (!impl && !server) return both(data.phase === "done" || data.servers.length ? { state: "empty" } : LOADING);
  if (data.phase !== "done") return both(LOADING);
  if (data.serverPhase === "error") return both({ state: "err", text: "couldn't read", title: data.error, error: data.error });
  if (data.serverPhase === "norun") return both({ state: "none", text: "", title: "no run yet: " + data.error });
  if (server) return both({ state: "none", text: "", title: "not set up: this server wrote no coverage in this run" });
  if (!impl.coverage.length) return both({ state: "none", text: "", title: "not set up" });
  const failed = (data.localOnlyErrors || {})[lang];
  if (failed) return both({ state: "err", text: "couldn't read", title: failed, error: failed });
  return both({ state: "none", text: "", title: data.source
    ? `not set up: no local test coverage for this PR. Paste a PR in ${impl.repo} to see it.`
    : `not set up: no ${impl.coverage.join(" or ")} artifact on ${impl.repo} main yet` });
}

const summary = { load, cells, covOf, mergeFiles, moveLocal, mergeFor, totals, pctText, noBranchTip, isServerCode, libraryPath,
  serverCoverage, localArtifacts, localCoverageFor, localOnlyCommit };
if (node) module.exports = summary;
else C.summaries.coverage = summary;
})();
