// dashboard/summaries/proofs.js: docs/verification-status.json from aws-crypto-tools-rust, written by
// `cargo xtask verification-status`. Verus checks native Rust only, so only code with a proofs crate in
// Checks.IMPLEMENTATIONS gets a cell; every other language's cell is "doesn't apply".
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

function load(lib, source = "", onUpdate = () => {}) {
  const key = lib + "|" + source;
  if (loads.has(key)) return loads.get(key);
  const data = { lib, source, loading: true, error: null, ref: null, pr: null, status: null };
  const done = (async () => {
    try { Object.assign(data, await readStatus(source)); }
    catch (e) { data.error = e.message || String(e); }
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
  if (impl.proofs === undefined) return { proofs: { state: "na", text: "—", title: "doesn't apply" } };
  if (data.error) return { proofs: { state: "err", text: "couldn't read", title: data.error } };
  if (data.loading && !data.status) return { proofs: { state: "load", text: "" } };
  const status = data.status;
  const crate = status && (status.crates || []).find(c => c.name === impl.proofs);
  if (!crate) return { proofs: { state: "none", text: "", title: "not set up" } };
  const count = (status.counts || []).find(c => c.name === impl.proofs);
  const sub = `${C.fmt(crate.fns_checked)} of ${C.fmt(crate.fns_shipped)} fns`;
  if (count && !count.runs) return { proofs: { state: "err", text: "couldn't read", title: count.unavailable || "" } };
  const errors = count ? runErrors(count) : 0;
  if (errors) return { proofs: { state: "fail", text: C.plural(errors, "error"), sub,
    title: `${C.plural(errors, "Verus error")} in ${impl.proofs}` } };
  return { proofs: { ...C.shareCell(crate.lines_checked, crate.lines_shipped, cellTitle(status, crate)), sub } };
}

const summary = { FILE, load, cells, runErrors, MARKS, NOT_PROVEN, KINDS, CHECKED, SHIPPED, crateOfPath, claimsOf, kindTotals };
if (typeof module !== "undefined") module.exports = summary;
else Checks.summaries.proofs = summary;
})();
