// dashboard/summaries/mutation.js: the mutation results.json files each implementation's CI uploads.
// Load it after ../test-servers/loader.js and ../checks.js.
// A results.json has the shape test-server-common/tools/mutation/results.py writes. Its summary.scope
// says what was mutated: "changed" is a pull request's changed lines, "full" is the whole library.
(() => {
"use strict";
const C = typeof Checks !== "undefined" ? Checks : require("../checks.js");

// data: {lib, source, loading, langs}. langs[lang] is one language's result, for each language whose code
// has mutation testing (the mutation field of Checks.IMPLEMENTATIONS):
//   {status: "load"}                  still loading
//   {status: "none", why}             no results; why is the cell's tooltip
//   {status: "err", error}            could not be read
//   {status: "done", repo, scope, counts, parts: [{art, results}]}
// counts holds the mutants of every part by status, leaving out not_sampled. art is GitHub's artifact.
const loads = new Map();

// Tallies the mutants of one or more results.json files.
function tally(parts) {
  const counts = {};
  for (const p of parts) for (const m of p.results.mutants || []) if (m.status !== "not_sampled") counts[m.status] = (counts[m.status] || 0) + 1;
  return counts;
}
const scopeOf = s => s.scope || (s.flags && s.flags.changed_since ? "changed" : "full");

async function readResults(repo, art) {
  return cachedArtifact(repo, art, () => {}, async (zip, entries) => {
    const file = entries.find(e => e.name.endsWith("results.json"));
    return file ? JSON.parse(await zipText(zip, file)) : null;
  }, "mut1");
}

// The reason one language has no results: its CI does not upload any, the PR has nothing in its
// repository, or no run uploaded them yet.
async function noneWhy(impl, source) {
  if (!impl.mutation.length) return "not set up";
  if (source && !(await C.prsFor(source)).some(p => p.repo === impl.repo)) return "not in this PR";
  return source ? "no run yet" : "not set up";
}

function load(lib, source, onUpdate = () => {}) {
  const key = lib + "|" + source;
  if (loads.has(key)) return loads.get(key);
  const data = { lib, source, loading: true, langs: {} };
  const impls = C.implementationsOf(lib).filter(i => i.mutation !== undefined);
  for (const i of impls) data.langs[i.lang] = { status: "load" };
  const done = (async () => {
    await Promise.all(impls.map(async impl => {
      try {
        const read = names => Promise.all(names.map(name => C.artifactFor(impl.repo, name, source)));
        let arts = (await read(impl.mutation)).filter(Boolean);
        // A run of the whole library mutates every component too, so the components' runs count only without one.
        if (!arts.length) arts = (await read(impl.componentMutation || [])).filter(Boolean);
        const parts = (await Promise.all(arts.map(async art => ({ art, results: await readResults(impl.repo, art) }))))
          .filter(p => p.results);
        data.langs[impl.lang] = parts.length
          ? { status: "done", repo: impl.repo, parts, counts: tally(parts),
            scope: parts.some(p => scopeOf(p.results.summary || {}) === "changed") ? "changed" : "full" }
          : { status: "none", why: await noneWhy(impl, source) };
      } catch (e) {
        data.langs[impl.lang] = { status: "err", error: e.message || String(e) };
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

// The mutants row of one language. Mutants that are unviable or not sampled are not counted.
function cells(data, lang) {
  const impl = data && data.lib ? C.implementationOf(data.lib, lang) : null;
  if (!impl) return { mutants: { state: "empty" } };
  if (impl.mutation === undefined) return { mutants: { state: "na", text: "—", title: "doesn't apply" } };
  const r = data.langs && data.langs[lang];
  if (!r || r.status === "load") return { mutants: data.loading === false ? { state: "none", text: "", title: "not set up" } : { state: "load", text: "" } };
  if (r.status === "err") return { mutants: { state: "err", text: "couldn't read", title: r.error } };
  if (r.status === "none") return { mutants: { state: "none", text: "", title: r.why || "not set up" } };
  const n = r.counts;
  const killed = (n.killed || 0) + (n.timed_out || 0), survived = n.survived || 0, uncovered = n.not_covered || 0;
  const title = `${C.fmt(killed)} caught, ${C.fmt(survived)} survive, ${C.fmt(uncovered)} not covered`;
  if (r.scope === "changed") {
    if (survived + uncovered) return { mutants: { state: "fail", text: `${C.fmt(survived + uncovered)} survive`, title } };
    if (killed) return { mutants: { state: "pass", text: "all caught", title } };
    return { mutants: { state: "zero", text: "no changes", title } };
  }
  return { mutants: C.shareCell(killed, killed + survived + uncovered, title) };
}

// Whether the data has a run of the whole library for lang: false when the run mutated only a PR's
// changed lines, or there is no run; null while it loads or after an error. With "All code", a PR's cell
// is main's run when this is false (Checks.prCellOf).
function wholeRun(data, lang) {
  const r = data && data.langs && data.langs[lang];
  if (!r) return null;
  if (r.status === "done") return r.scope === "full";
  return r.status === "none" ? false : null;
}

// The word for a mutant's status in results.json, the same word the cells' tooltips use. A mutant that
// timed out is caught: a test hung on it.
const WORDS = { killed: "caught", timed_out: "caught", survived: "survive", unviable: "unviable", not_covered: "not covered" };
const word = status => WORDS[status] || String(status).replace(/_/g, " ");

// The not caught mutants of one results.json, grouped by the reason that no test catches them, or null
// when the run has no reasons. test-server-common/tools/mutation/reasons.py adds a "reason" to each
// mutant that the component's reasons file lists, and the file's reasons and stale entries to the results.
// none: the not caught mutants with no reason. stale: entries whose mutant is now caught, or gone.
// sort "count" puts the reasons with the most mutants first; "reason" sorts them by title.
const NOT_CAUGHT = new Set(["survived", "not_covered"]);
function byReason(results, sort = "count") {
  const r = results && results.reasons;
  if (!r) return null;
  const notCaught = (results.mutants || []).filter(m => NOT_CAUGHT.has(m.status));
  const groups = (r.list || []).map(x => ({ ...x, mutants: notCaught.filter(m => m.reason === x.title) }));
  groups.sort(sort === "reason" ? (a, b) => a.title.localeCompare(b.title)
    : (a, b) => b.mutants.length - a.mutants.length || a.title.localeCompare(b.title));
  const known = new Set(groups.map(g => g.title));
  return { name: r.name || r.component || "", notCaught: notCaught.length, groups,
    none: notCaught.filter(m => !known.has(m.reason)), stale: r.stale || [] };
}

const summary = { load, cells, tally, scopeOf, wholeRun, word, byReason };
if (typeof module !== "undefined") module.exports = summary;
else Checks.summaries.mutation = summary;
})();
