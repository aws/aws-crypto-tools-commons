// dashboard/summaries/conformance.js: the Smithy conformance reports each native implementation's CI uploads.
// Load it after ../test-servers/loader.js and ../checks.js.
(() => {
"use strict";

// data: {loading, error, crates: {lang: [{crate, result, open: [{id, message}]}] | null}}. A language's list is
// null while it loads, and [] when its CI uploaded no report.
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

function load(lib, source, onUpdate = () => {}) {
  const key = lib + "|" + source;
  if (loads.has(key)) return loads.get(key);
  const data = { loading: true, error: null, crates: {} };
  const impls = Checks.implementationsOf(lib).filter(i => i.conformance !== undefined);
  for (const i of impls) data.crates[i.lang] = null;
  const done = (async () => {
    await Promise.all(impls.map(async impl => {
      try {
        const arts = (await Promise.all(impl.conformance.map(name => Checks.artifactFor(impl.repo, name, source)))).filter(Boolean);
        data.crates[impl.lang] = await Promise.all(arts.map(async art => ({ crate: art.name.replace(/^smithy-conformance-/, ""), ...await readReport(impl.repo, art) })));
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

function cells(data, lang) {
  const crates = data && data.crates ? data.crates[lang] : undefined;
  if (crates === undefined) return { conformance: { state: "na", text: "—", title: "doesn't apply" } };
  if (crates === null) return { conformance: { state: "load", text: "" } };
  if (!crates.length) return { conformance: data.error ? { state: "err", text: "couldn't read", title: data.error } : { state: "none", text: "", title: "not set up" } };
  const failed = crates.filter(c => c.result === "FAIL" || c.open.length);
  const title = crates.map(c => `${c.crate}: ${c.result || "?"}${c.open.length ? `, ${Checks.plural(c.open.length, "open finding")}` : ""}`).join("\n");
  return { conformance: failed.length ? { state: "fail", text: `${failed.length} of ${crates.length} fail`, title } : { state: "pass", text: "pass", title } };
}

const summary = { load, cells };
if (typeof module !== "undefined") module.exports = summary;
else Checks.summaries.conformance = summary;
})();
