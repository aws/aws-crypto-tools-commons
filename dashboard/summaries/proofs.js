// dashboard/summaries/proofs.js: docs/verification-status.json from aws-crypto-tools-rust, written by
// `cargo xtask verification-status`, for the native Rust code Verus checks (a proofs crate in
// Checks.IMPLEMENTATIONS), and the Dafny verification jobs in CI for code built from Dafny (proofsCi).
// Other code's cell says "no check".
// Load it after ../test-servers/loader.js and ../checks.js.
(() => {
"use strict";
const C = typeof Checks !== "undefined" ? Checks : require("../checks.js");
const FILE = "docs/verification-status.json";

// data: {lib, source, loading, error, ref, pr, status}.
//   ref     the commit or branch the file was read at: the default branch for main, the Rust PR's head for a PR
//   pr      the aws-crypto-tools-rust pull request for a PR box value, or null (main, or no Rust PR in it)
//   status  the parsed status file, or null while loading, when the ref has none, or when there is no Rust PR
// One file serves every library, so the file is read once per source and each library gets its own data.
const files = new Map(), loads = new Map();

function readStatus(source) {
  if (!files.has(source)) files.set(source, (async () => {
    let ref, pr = null;
    if (!source) ref = await C.defaultBranch(C.REPO_RUST);
    else {
      pr = (await C.prsFor(source)).find(p => p.repo === C.REPO_RUST) || null;
      if (!pr) return { ref: null, pr: null, status: null };
      ref = pr.pr.head.sha;
    }
    try {
      return { ref, pr, status: JSON.parse(await ghRaw(C.REPO_RUST, FILE, ref)) };
    } catch (e) {
      if (/GitHub 404/.test(e.message || "")) return { ref, pr, status: null };
      throw e;
    }
  })());
  return files.get(source);
}

// ---------- Dafny ----------
// Code built from Dafny is proven by Dafny verification in its repository's CI. Its result is the jobs whose
// names match impl.proofsJob in the newest finished run of impl.proofsCi on the default branch, or for a PR in
// that repository, in the runs on the PR's head. {state, run, jobs, failed}, where state is pass, fail or ci
// (still running) and run is {url, at, file}; or null when no run has those jobs.
const dafnyReads = new Map();
const RUNS_LOOKED_AT = 5;
function readDafny(impl, source) {
  const key = `${impl.repo}|${impl.proofsJob}|${source}`;
  if (!dafnyReads.has(key)) dafnyReads.set(key, (async () => {
    const pr = source ? (await C.prsFor(source)).find(p => p.repo === impl.repo) : null;
    const runs = pr
      ? (await ghJson(`repos/${impl.repo}/actions/runs?head_sha=${pr.pr.head.sha}&per_page=30`)).workflow_runs
      : (await ghJson(`repos/${impl.repo}/actions/workflows/${impl.proofsCi}/runs?branch=${await C.defaultBranch(impl.repo)}&status=completed&per_page=${RUNS_LOOKED_AT}`)).workflow_runs;
    const job = new RegExp(impl.proofsJob);
    for (const r of runs.slice(0, pr ? runs.length : RUNS_LOOKED_AT)) {
      const jobs = (await C.pages(`repos/${impl.repo}/actions/runs/${r.id}/jobs?filter=latest`, "jobs", 3)).filter(j => job.test(j.name));
      if (!jobs.length) continue;
      const failed = jobs.filter(j => j.status === "completed" && !["success", "skipped"].includes(j.conclusion)).length;
      const state = jobs.some(j => j.status !== "completed") ? "ci" : failed ? "fail" : "pass";
      return { state, jobs: jobs.length, failed, run: { url: r.html_url, at: r.created_at, file: (r.path || "").split("/").pop() } };
    }
    return null;
  })());
  return dafnyReads.get(key);
}
const DAFNY_NOTE = "Dafny's checks don't cover this language's hand-written parts, like its AWS SDK calls.";
function dafnyCell(d) {
  if (d === undefined) return { state: "load", text: "" };
  if (d === null) return { state: "none", text: "", title: "No recent run has Dafny verification jobs." };
  if (d.error) return { state: "err", text: "couldn't read", title: d.error, error: d.error };
  const title = `${d.failed ? `${C.fmt(d.failed)} of ` : ""}${C.plural(d.jobs, "Dafny verification job")} ${d.failed ? "failed" : d.state === "ci" ? "running" : "passed"} in ${d.run.file}.\n${DAFNY_NOTE}`;
  if (d.state === "ci") return { state: "ci", text: "", sub: "from Dafny", title };
  return { state: d.state, text: d.state === "pass" ? "verified" : "failed", sub: "from Dafny", title };
}

function load(lib, source = "", onUpdate = () => {}) {
  const key = lib + "|" + source;
  if (loads.has(key)) return loads.get(key);
  const data = { lib, source, loading: true, error: null, ref: null, pr: null, status: null, dafny: {} };
  const done = (async () => {
    const dafny = C.implementationsOf(lib).filter(i => i.dafny && i.proofsCi).map(async i => {
      try { data.dafny[i.lang] = await readDafny(i, source); }
      catch (e) { data.dafny[i.lang] = { error: e.message || String(e) }; }
      onUpdate(data);
    });
    try { Object.assign(data, await readStatus(source)); }
    catch (e) { data.error = e.message || String(e); }
    await Promise.all(dafny);
    data.loading = false;
    onUpdate(data);
    return data;
  })();
  loads.set(key, done);
  return done;
}

// The Verus errors over all of one crate's runs.
const runErrors = count => (count.runs || []).reduce((a, r) => a + (r.errors || 0), 0);

// The words for what Verus checks, the same in the cell's tooltip and on the Proofs page.
// A claim in docs/verification-claims.toml is proven about the code that ships, proven on a model of it
// (a copy in verification/), or assumed; a threat that no claim names is not proven.
const MARKS = { proven: "proven", model: "on a model", assumed: "assumed" };
const NOT_PROVEN = "not proven";
// What Verus checks on each fn line. Lines of the first four kinds ship; "checked" lines are proven or
// no panic only, and the cell's share is checked lines over shipped lines.
const KINDS = { proven: "proven", no_panic: "no panic only", trusted: "trusted", unverified: "not checked",
  ghost: "spec and proof", verus_item: "types in verus!" };
const CHECKED = ["proven", "no_panic"], SHIPPED = ["proven", "no_panic", "trusted", "unverified"];
// The crate a path is in; a model in verification/ is a model of ESDK code.
const crateOfPath = path => { const c = path.split("/")[0]; return c === "verification" ? "esdk" : c; };
// The claims about the code of a set of crates. An assumed claim names no code, so it is every crate's.
const claimsOf = (status, crates) => (status.claims || []).filter(c => !c.places.length || c.places.some(p => crates.has(crateOfPath(p.path))));
// Each kind's line count over the files of a set of crates.
function kindTotals(files) {
  const t = {};
  for (const f of files) for (const [k, n] of Object.entries(f.counts || {})) t[k] = (t[k] || 0) + n;
  return t;
}
// The cell's tooltip: its main number, what the shipped lines are, and how many claims each mark has.
function cellTitle(status, crate) {
  const kinds = kindTotals((status.files || []).filter(f => crateOfPath(f.path) === crate.name && !f.path.startsWith("verification/")));
  const claims = claimsOf(status, new Set([crate.name]));
  return `${C.fmt(crate.lines_checked)} of ${C.fmt(crate.lines_shipped)} fn lines checked in ${crate.name}/src`
    + `\n${SHIPPED.map(k => `${C.fmt(kinds[k] || 0)} ${KINDS[k]}`).join(" · ")}`
    + (claims.length ? `\nclaims: ${Object.keys(MARKS).map(m => `${C.fmt(claims.filter(c => c.mark === m).length)} ${MARKS[m]}`).join(" · ")}` : "");
}

function cells(data, lang) {
  const impl = data && C.implementationOf(data.lib, lang);
  if (!impl) return { proofs: { state: "empty" } };
  if (impl.dafny && impl.proofsCi) return { proofs: dafnyCell((data.dafny || {})[lang]) };
  if (impl.proofs === undefined) return { proofs: { state: "none", text: "", title: "Nothing proves this code." } };
  if (data.error) return { proofs: { state: "err", text: "couldn't read", title: data.error, error: data.error } };
  if (data.loading && !data.status) return { proofs: { state: "load", text: "" } };
  const status = data.status;
  const crate = status && (status.crates || []).find(c => c.name === impl.proofs);
  if (!crate) return { proofs: { state: "none", text: "", title: `No Verus proofs of ${impl.proofs} yet.` } };
  const count = (status.counts || []).find(c => c.name === impl.proofs);
  const sub = `${C.fmt(crate.fns_checked)} of ${C.fmt(crate.fns_shipped)} fns`;
  if (count && !count.runs) return { proofs: { state: "err", text: "couldn't read", title: count.unavailable || "", error: count.unavailable || "" } };
  const errors = count ? runErrors(count) : 0;
  if (errors) return { proofs: C.valued({ state: "fail", text: C.plural(errors, "error"), sub,
    title: `${C.plural(errors, "Verus error")} in ${impl.proofs}` }, errors, errors === 1 ? "error" : "errors") };
  return { proofs: { ...C.shareCell(crate.lines_checked, crate.lines_shipped, cellTitle(status, crate)), sub } };
}

const summary = { FILE, load, cells, readDafny, dafnyCell, DAFNY_NOTE, runErrors, MARKS, NOT_PROVEN, KINDS, CHECKED, SHIPPED, crateOfPath, claimsOf, kindTotals };
if (typeof module !== "undefined") module.exports = summary;
else Checks.summaries.proofs = summary;
})();
