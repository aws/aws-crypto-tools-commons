// dashboard/summaries/conformance.js: the Smithy conformance reports each native implementation's CI uploads.
// Load it after ../test-servers/loader.js and ../checks.js.
(() => {
"use strict";
const C = typeof Checks !== "undefined" ? Checks : require("../checks.js");

// data: {loading, error, crates: {lang: [{crate, result, open: [{id, message}], run, at, sha}] | null}}. A language's
// list is null while it loads, and [] when its CI uploaded no report. run is the URL of the CI run that uploaded
// the report, at is when it did, and sha is the commit that run tested.
const loads = new Map();

// One smithy-conformance-<crate> artifact: its report's result line and the findings nobody accepted or deferred.
async function readReport(repo, art) {
  return cachedArtifact(repo, art, () => {}, async (zip, entries) => {
    const md = entries.find(x => x.name.endsWith("report.md")), fj = entries.find(x => x.name.endsWith("findings.json"));
    const text = md ? await zipText(zip, md) : "";
    const findings = fj ? JSON.parse(await zipText(zip, fj)) : [];
    return { result: (text.match(/result: \*\*(\w+)\*\*/) || [])[1] || null,
      open: findings.filter(f => f.status !== "accepted" && f.status !== "deferred").map(f => ({ id: f.id, message: f.message })) };
  }, "conf1");
}

// The CI run that uploaded an artifact: artifactOnMain's artifacts name it in workflow_run, artifactsOnCommit's in run.
function runUrl(repo, art) {
  const id = (art.workflow_run && art.workflow_run.id) || art.run;
  return id ? `https://github.com/${repo}/actions/runs/${id}` : null;
}

function load(lib, source, onUpdate = () => {}) {
  const key = lib + "|" + source;
  if (loads.has(key)) return loads.get(key);
  const data = { loading: true, error: null, crates: {} };
  const impls = C.implementationsOf(lib).filter(i => i.conformance !== undefined);
  for (const i of impls) data.crates[i.lang] = null;
  const done = (async () => {
    await Promise.all(impls.map(async impl => {
      try {
        const arts = (await Promise.all(impl.conformance.map(name => C.artifactFor(impl.repo, name, source)))).filter(Boolean);
        data.crates[impl.lang] = await Promise.all(arts.map(async art => ({ crate: art.name.replace(/^smithy-conformance-/, ""),
          ...await readReport(impl.repo, art), run: runUrl(impl.repo, art), at: art.created_at,
          sha: (art.workflow_run && art.workflow_run.head_sha) || null })));
      } catch (e) {
        data.error = e.message || String(e);
        data.crates[impl.lang] = [];
      }
      onUpdate(data);
    }));
    data.loading = false;
    onUpdate(data);
    return data;
  })();
  loads.set(key, done);
  return done;
}

// One crate's result in the grid's words: "fail" when its report fails or a finding is still open, "pass"
// when it passes, and "couldn't read" when the report has no result line.
const resultOf = c => c.result === "FAIL" || c.open.length ? "fail" : c.result === "PASS" ? "pass" : "couldn't read";
// One crate's line in a cell's tooltip, like "esdk: fail, 1 open finding".
const crateTitle = c => `${c.crate}: ${resultOf(c)}${c.open.length ? `, ${C.plural(c.open.length, "open finding")}` : ""}`;
// One crate's result as a cell, the same state and word as the grid's cell.
const crateCell = c => {
  const r = resultOf(c);
  return { state: r === "pass" ? "pass" : r === "fail" ? "fail" : "err", text: r, title: crateTitle(c) };
};

function cells(data, lang) {
  const crates = data && data.crates ? data.crates[lang] : undefined;
  if (crates === undefined) return { conformance: { state: "na", text: "—", title: "doesn't apply" } };
  if (crates === null) return { conformance: { state: "load", text: "" } };
  if (!crates.length) return { conformance: data.error ? { state: "err", text: "couldn't read", title: data.error } : { state: "none", text: "", title: "not set up" } };
  const failed = crates.filter(c => resultOf(c) === "fail").length;
  const unread = crates.filter(c => resultOf(c) === "couldn't read").length;
  const title = crates.map(crateTitle).join("\n");
  if (failed) return { conformance: { state: "fail", text: `${failed} of ${crates.length} fail`, title } };
  if (unread) return { conformance: { state: "err", text: "couldn't read", title } };
  return { conformance: { state: "pass", text: "pass", title } };
}

// The libraries and languages the Smithy conformance page's grid shows: Checks.gridOf's, less the libraries
// none of whose shown code has a conformance check (DB-ESDK, S3EC), like the All checks page's rows.
function gridOf(scope, lib = "", lang = "") {
  const g = C.gridOf(scope, lib, lang);
  const libs = g.libs.filter(l => g.impls.some(i => i.lib === l && i.conformance !== undefined));
  const impls = g.impls.filter(i => libs.includes(i.lib));
  return { libs, langs: [...new Set(impls.map(i => i.lang))].sort(), impls };
}

const summary = { load, cells, gridOf, runUrl, resultOf, crateTitle, crateCell };
if (typeof module !== "undefined") module.exports = summary;
else Checks.summaries.conformance = summary;
})();
