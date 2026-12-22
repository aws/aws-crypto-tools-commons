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

// The pages join each run's mutants with the reasons file at the PR's commons commit (reasonsRef).
// So an edit to a reasons file shows on the next page load, with no new mutation run.

// The row for the not caught mutants that no reason lists.
const NO_REASON = "No reason yet";

// The commons path of the reasons file that a run read, or null.
// An example: mpl/test-server/config/mutation-reasons/aws-kms-keyring.json.
// reasons.py writes the path it was given, which starts with the folder where CI checked out commons.
function reasonsFile(results) {
  const file = String(((results || {}).reasons || {}).file || "");
  const m = file.match(/[\w.-]+\/test-server\/config\/mutation-reasons\/[\w.-]+\.json$/);
  return m ? m[0] : null;
}

// The join in test-server-common/tools/mutation/reasons.py.
// Keep the two the same, so a page and `reasons.py --check` agree.
// Each not caught mutant that an entry lists gets the entry's reason and note.
// Each entry explains one mutant.
// An entry that matches no not caught mutant is stale: its mutant is caught now, or gone.
function joinReasons(results, file, path = "") {
  const lang = (results.summary || {}).language;
  const reasons = file.languages ? ((file.languages[lang] || {}).reasons || []) : (file.reasons || []);
  const key = (f, line, change) => JSON.stringify([f, line, change]);
  const entries = new Map();
  for (const r of reasons) for (const e of r.mutants || []) {
    const k = key(e.file, e.line, e.change);
    if (!entries.has(k)) entries.set(k, []);
    entries.get(k).push([r.title, e]);
  }
  const mutants = (results.mutants || []).map(({ reason, note, ...m }) => {
    const left = entries.get(key(m.file, m.line, m.description));
    if (NOT_CAUGHT.has(m.status) && left && left.length) {
      const [title, e] = left.shift();
      m.reason = title;
      if (e.note) m.note = e.note;
    }
    return m;
  });
  const statuses = new Map();
  for (const m of mutants) {
    const k = key(m.file, m.line, m.description);
    if (!statuses.has(k)) statuses.set(k, []);
    statuses.get(k).push(m.status);
  }
  const stale = [];
  for (const [k, left] of entries) for (const [title, e] of left) {
    stale.push({ ...e, reason: title, now: (statuses.get(k) || []).some(s => !NOT_CAUGHT.has(s)) ? "caught" : "gone" });
  }
  return { ...results, mutants, reasons: { component: file.component || "", name: file.name || "", file: path,
    list: reasons.map(r => ({ title: r.title, why: r.why })), stale } };
}

// The commons commit whose reasons files a page shows:
// a commons PR's head,
// the head of the commons PR that a PR in another repository names in its Test-Server-Override line,
// else main.
const reasonRefs = new Map();
function reasonsRef(source) {
  if (!reasonRefs.has(source)) reasonRefs.set(source, (async () => {
    const [mine] = await C.prsFor(source);
    if (!mine) return "main";
    if (mine.repo === C.COMMONS_REPO) return mine.pr.head.sha;
    const over = C.overridesOf(mine.pr.body).find(p => p.repo === C.COMMONS_REPO);
    return over ? (await ghJson(`repos/${C.COMMONS_REPO}/pulls/${over.n}`)).head.sha : "main";
  })());
  return reasonRefs.get(source);
}
// A reasons file at a commons commit, or null when it can't be read there.
const reasonFiles = new Map();
function readReasons(ref, path) {
  const k = ref + ":" + path;
  if (!reasonFiles.has(k)) reasonFiles.set(k, ghRaw(C.COMMONS_REPO, path, ref).then(JSON.parse).catch(() => null));
  return reasonFiles.get(k);
}
// Each part, joined with its run's reasons file at the source's commons commit.
// A part keeps the reasons that its run added when the run read no reasons file,
// or when the file can't be read at that commit.
async function withReasons(parts, source) {
  const ref = await reasonsRef(source).catch(() => null);
  if (!ref) return parts;
  return Promise.all(parts.map(async p => {
    const path = reasonsFile(p.results);
    const file = path && await readReasons(ref, path);
    return file ? { ...p, results: joinReasons(p.results, file, path) } : p;
  }));
}

// The reason one language has no results: its CI does not upload any, the PR has nothing in its
// repository, or no run uploaded them yet.
async function noneWhy(impl, source) {
  if (!impl.mutation.length) return "not set up";
  if (source && !(await C.prsFor(source)).some(p => p.repo === impl.repo)) return "not in this PR";
  return source ? "no run yet" : "not set up";
}

// A component's name from its mutation artifact's, like "raw AES keyring" from mutation-results-mpl-java-raw-aes-keyring.
const componentOf = (name, impl) => name.replace(/^mutation-results-[^-]+-/, "")
  .replace(new RegExp(`^${impl.lang.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-`), "")
  .split("-").map(w => /^(aes|rsa|kms|ecdh|hmac|cmm|aws)$/.test(w) ? w.toUpperCase() : w).join(" ");

function load(lib, source, onUpdate = () => {}) {
  const key = lib + "|" + source;
  if (loads.has(key)) return loads.get(key);
  const data = { lib, source, loading: true, langs: {} };
  const impls = C.implementationsOf(lib).filter(i => i.mutation !== undefined);
  for (const i of impls) data.langs[i.lang] = { status: "load" };
  const done = (async () => {
    await Promise.all(impls.map(async impl => {
      try {
        await C.discoverFor(impl, source);
        const read = names => Promise.all(names.map(name => C.artifactFor(impl.repo, name, source)));
        let arts = (await read(impl.mutation)).filter(Boolean), only = [];
        // A run of the whole library mutates every component too, so the components' runs count only without one.
        // Then the cell says which components it counts, so one keyring's score isn't read as the library's.
        if (!arts.length) {
          const names = impl.componentMutation || [], found = await read(names);
          only = names.filter((n, k) => found[k]).map(n => componentOf(n, impl));
          arts = found.filter(Boolean);
        }
        const parts = await withReasons((await Promise.all(arts.map(async art => ({ art, results: await readResults(impl.repo, art) }))))
          .filter(p => p.results), source);
        data.langs[impl.lang] = parts.length
          ? { status: "done", repo: impl.repo, parts, counts: tally(parts),
            scope: parts.some(p => scopeOf(p.results.summary || {}) === "changed") ? "changed" : "full", ...(only.length ? { only } : {}) }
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
  if (r.status === "err") return { mutants: { state: "err", text: "couldn't read", title: r.error, error: r.error } };
  if (r.status === "none") return { mutants: { state: "none", text: "", title: r.why || "not set up" } };
  const n = r.counts;
  const killed = (n.killed || 0) + (n.timed_out || 0), survived = n.survived || 0, uncovered = n.not_covered || 0;
  const only = !r.only ? "" : r.only.length === 1 ? `Only the ${r.only[0]}'s mutants: there is no run of the whole library yet.`
    : `Only these components' mutants: ${r.only.join(", ")}. There is no run of the whole library yet.`;
  const title = `${only ? `${only} ` : ""}${C.fmt(killed)} caught, ${C.fmt(survived)} survive, ${C.fmt(uncovered)} not covered`;
  // only is a fact of its own too, so a page that draws the counts its own way still says what they count.
  const facts = { caught: killed, notCaught: survived, notCovered: uncovered, reasons: [], ...(only ? { only } : {}) };
  if (r.scope === "changed") {
    if (survived + uncovered) return { mutants: C.valued({ state: "fail", text: `${C.fmt(survived + uncovered)} survive`, title, facts }, survived + uncovered, "survive") };
    if (killed) return { mutants: { state: "pass", text: "all caught", title, facts } };
    return { mutants: { state: "zero", text: "no changes", title, facts } };
  }
  return { mutants: (c => ({ ...c, facts: { ...c.facts, ...facts } }))(C.shareCell(killed, killed + survived + uncovered, title)) };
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

const summary = { load, cells, tally, scopeOf, wholeRun, word, byReason, NO_REASON, reasonsFile, joinReasons, withReasons };
if (typeof module !== "undefined") module.exports = Object.assign(summary, { componentOf });
else Checks.summaries.mutation = summary;
})();
