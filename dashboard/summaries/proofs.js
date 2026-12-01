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
  return { proofs: { ...C.shareCell(crate.lines_checked, crate.lines_shipped,
    `${C.fmt(crate.lines_checked)} of ${C.fmt(crate.lines_shipped)} fn lines checked in ${impl.proofs}/src`), sub } };
}

const summary = { FILE, load, cells, runErrors };
if (typeof module !== "undefined") module.exports = summary;
else Checks.summaries.proofs = summary;
})();
