// dashboard/summaries/duvet.js: the duvet reports and duvet test reach reports each implementation's CI uploads.
// Load it after ../test-servers/loader.js and ../checks.js.
// A duvet report is duvet's HTML report, which carries its whole result as JSON in one script tag. A test
// reach report is the JSON test-server-common/tools/duvet_test_reach.py writes: one finding per test
// annotation, saying whether that test runs the code under the requirement's implementation annotation.
(() => {
"use strict";
const C = typeof Checks !== "undefined" ? Checks : require("../checks.js");

// data: {lib, source, loading, error, prs, columns}.
//   prs      for a PR, the pull requests Checks.prsFor found: [{repo, n, url, title}]
//   columns  one entry per duvet report of the library, in language order. The languages built from one
//            Dafny repository read that repository's one report, so they share one entry:
//     {key, label, langs, repo, dir, folders, artifact, state, why, specs, branch, ref, created, run, n, url, base, reach}
//     key      the entry's id: the language, or "<repo>|dafny"; label is the language, or "dafny"
//     folders  the spec folders the entry counts (the implementation's duvetSpecs, else its library's specs)
//     artifact the duvet report's artifact name, or null when the code has none yet
//     state    load, none, done or err; why is the reason for none or the error for err
//     specs    the report's requirements by spec (see parseReport); branch, ref, created and run say where
//              the report is from. For a PR, n and url name the PR, and base is its parent's report to compare
//              with (Checks.parentOf: main, or the PR it is stacked on), and baseLabel the parent's name.
//     reach    null when the code has no reach check, else {state, why, findings, mode, repository, commit,
//              created, run}: created and run are when the first report's artifact was made and its CI run
// A library with no spec folders (Primitives) has no entries.
const loads = new Map();

const TYPE = { CITATION: "C", TEST: "T", IMPLICATION: "I", EXCEPTION: "E", TODO: "D" };
// spec/, specification/ and aws-encryption-sdk-specification/ all name the same spec.
const SPEC_PREFIX = /^(spec|specification|aws-encryption-sdk-specification)\//;

// The result JSON in one duvet HTML report -> {spec: {title, reqs: [{sec, lvl, q, ann}]}}, keeping only the
// specs in the given folders. Each annotation is [kind, file, line, why]: kind is C code, T test,
// I implied, E exception or D todo, and why is the comment of an exception, implication or todo.
function parseReport(html, folders) {
  const m = html.match(/<script type="application\/json" id=result>([\s\S]*?)<\/script>/);
  if (!m) throw new Error("no result JSON in the report");
  const j = JSON.parse(m[1]), A = j.annotations, specs = {};
  for (const [path, sp] of Object.entries(j.specifications)) {
    const k = path.replace(SPEC_PREFIX, "");
    if (!folders.includes(k.split("/")[0])) continue;
    // headings holds each section's heading by its anchor, like "OnEncrypt" for onencrypt.
    const headings = Object.fromEntries((sp.sections || []).filter(s => s.id && s.title).map(s => [s.id, s.title]));
    specs[k] = { title: sp.title, headings, reqs: sp.requirements.map(r => {
      const a = A[r], st = j.statuses[r] || {};
      const ann = (st.related || []).map(i => A[i]).filter(x => (x.type || "CITATION") !== "SPEC").map(x => {
        const t = TYPE[x.type || "CITATION"] || "C";
        return [t, x.source, x.line || 0, "EID".includes(t) ? (x.comment || "").split(/\s+/).join(" ").slice(0, 240) : ""];
      });
      return { sec: a.target_section, lvl: a.level || "", q: (a.comment || "").split(/\s+/).join(" ").trim(), ann };
    }) };
  }
  return specs;
}
// The specs whose annotations a report holds but whose text it doesn't, so its annotations match no rule:
// {spec: how many annotations cite it}.
function textlessOf(html, folders) {
  const m = html.match(/<script type="application\/json" id=result>([\s\S]*?)<\/script>/);
  if (!m) return {};
  const j = JSON.parse(m[1]), out = {};
  const read = new Set(Object.entries(j.specifications).filter(([, sp]) => sp.requirements.length).map(([path]) => path.replace(SPEC_PREFIX, "")));
  for (const a of j.annotations) {
    if ((a.type || "CITATION") === "SPEC" || !a.target_path) continue;
    const k = a.target_path.replace(SPEC_PREFIX, "");
    if (folders.includes(k.split("/")[0]) && !read.has(k)) out[k] = (out[k] || 0) + 1;
  }
  return out;
}
// What a language's duvet test reach reports say, joined: {findings, mode, skipped, skippedNamed}.
// Newer reports name the test annotations they skip, and in changed mode count only the changed ones;
// skippedNamed holds only when every report does.
const reachOfReports = reports => ({ findings: reports.flatMap(r => r.findings || []), errors: reports.flatMap(r => r.errors || []), mode: reports[0].mode, skipped: skippedOf(reports),
  skippedNamed: reports.every(r => Array.isArray(r.skipped_annotations)) });
// The code annotations of those specs, by section: {spec: {section: [[kind, file, line]]}}, kind C, I or E as
// parseReport's. With no text, an annotation can't be matched to a rule, but its section is known.
function textlessSectionsOf(html, folders) {
  const m = html.match(/<script type="application\/json" id=result>([\s\S]*?)<\/script>/);
  if (!m) return {};
  const j = JSON.parse(m[1]), out = {}, textless = textlessOf(html, folders);
  for (const a of j.annotations) {
    const t = TYPE[a.type || "CITATION"];
    if (!a.target_path || !"CIE".includes(t)) continue;
    const k = a.target_path.replace(SPEC_PREFIX, "");
    if (k in textless) ((out[k] ??= {})[String(a.target_section || "").toLowerCase()] ??= []).push([t, a.source, a.line || 0]);
  }
  return out;
}

// What one requirement still needs: done (code and a test, or an implication), exception, part (code or a
// test only), todo or missing. na when the report does not have it.
function state(r) {
  if (!r) return "na";
  const k = new Set(r.ann.map(a => a[0]));
  if (k.has("E")) return "exception";
  if (k.has("I") || (k.has("C") && k.has("T"))) return "done";
  return k.has("C") || k.has("T") ? "part" : k.has("D") ? "todo" : "missing";
}
// An exception counts as done.
const isDone = st => st === "done" || st === "exception";

// How well one requirement's annotations fit together. The ideal is code and a test, an implication, or an
// exception. More than one code or test annotation is fine but worth a note. Two kinds that say opposite
// things (implied and also tested, skipped and also built) are conflicts. A data-format requirement may
// have two code annotations: one that reads the bytes and one that writes them.
function lint(s, r) {
  if (!r) return { conflicts: [], notes: [] };
  const n = k => r.ann.filter(a => a[0] === k).length;
  const Cn = n("C"), T = n("T"), I = n("I"), E = n("E"), D = n("D");
  const conflicts = [], notes = [];
  if (I && T) conflicts.push("implied and tested: a test means it is not implied, so cite it as code");
  if (I && Cn) conflicts.push("implied and also cited as code: pick one");
  if (I && E) conflicts.push("implied and an exception: it cannot be done and skipped");
  if (E && (Cn || T)) conflicts.push("an exception, but also cited as code or a test");
  if (D && (Cn || T || I || E)) conflicts.push("a todo next to other annotations: the todo is stale");
  const codeLimit = s.startsWith("data-format/") ? 2 : 1;
  if (Cn > codeLimit) notes.push(`${Cn} code annotations`);
  if (I > 1) notes.push(`${I} implications`);
  if (E > 1) notes.push(`${E} exceptions`);
  if (T >= 10) notes.push(`${T} tests`);
  return { conflicts, notes };
}

// The requirements of a report: n of them, done, done by exception, and with conflicts. keep(r) picks the
// requirements to count (the page's MUST only); only, when given, counts one spec.
function count(specs, keep = () => true, only = null) {
  const out = { n: 0, done: 0, exc: 0, conflicts: 0 };
  for (const [s, sp] of Object.entries(specs || {})) {
    if (only && s !== only) continue;
    for (const r of sp.reqs) {
      if (!keep(r)) continue;
      const st = state(r);
      out.n++;
      if (isDone(st)) out.done++;
      if (st === "exception") out.exc++;
      if (lint(s, r).conflicts.length) out.conflicts++;
    }
  }
  return out;
}

// Test reach, from a finding's state: "reached" (ok), "not-reached" (never-reaches: the test runs none of the code
// under the rule's annotation), "cant-check" (no-region: the coverage counts no line of that code, so nobody knows),
// or "not-checked" (not-run, no-coverage). Every view reads a finding through reachOf, so they say the same.
const REACH = { ok: "reached", "never-reaches": "not-reached", "no-region": "cant-check" };
const reachOf = f => REACH[(f || {}).state] || "not-checked";
const REACH_BAD = new Set(["never-reaches"]);
// Why the coverage of a language counts no line of a rule's code: its implementation's coverageBlind, else plain words.
const blindWhy = C.blindWhy;
// The reach findings by reachOf: {reached, "not-reached", "cant-check", "not-checked"}, each a count.
function reachCounts(findings) {
  const n = { reached: 0, "not-reached": 0, "cant-check": 0, "not-checked": 0 };
  for (const f of findings || []) n[reachOf(f)]++;
  return n;
}

const cell = {
  load: () => ({ state: "load", text: "" }),
  none: why => ({ state: "none", text: "", title: why || "not set up" }),
  err: why => ({ state: "err", text: "couldn't read", title: why, error: why }),
  na: () => ({ state: "na", text: "—", title: "doesn't apply" }),
};
// A cell for an entry that is not loaded, or null when it is.
const notLoaded = x => x.state === "load" ? cell.load() : x.state === "err" ? cell.err(x.why) : x.state === "none" ? cell.none(x.why) : null;

// The Duvet cell of one entry: the share of its requirements done. keep and only are as for count, so the
// page can draw one spec, or MUST only, the same way.
function duvetCell(col, keep, only) {
  const waiting = notLoaded(col);
  if (waiting) return waiting;
  const t = count(col.specs, keep, only), was = col.base ? count(col.base.specs, keep, only) : null;
  // A report that cites none of the library's spec, like the ESDK Dafny one, which reads only framework/.
  if (!t.n && keep === undefined && only === undefined) return cell.none("not set up: its duvet report has none of this spec");
  const title = [`${C.fmt(t.done)} of ${C.fmt(t.n)} requirements done`, t.exc ? `${C.fmt(t.exc)} by exception` : "",
    t.conflicts ? `${C.plural(t.conflicts, "conflicting annotation")}` : "", was ? `${col.baseLabel || "main"}: ${C.fmt(was.done)} of ${C.fmt(was.n)}` : ""]
    .filter(Boolean).join("\n");
  return C.shareCell(t.done, t.n, title);
}

// The Duvet test reach cell of one entry. On main, the share of checked test annotations that run their
// code. A PR's report checks only the annotations the PR changed, so it says how many don't.
// A report's error, as duvet_test_reach.py writes it: [side, file, line, end, why], said as "file:line: why".
const errorWords = e => Array.isArray(e) ? `${e[1]}:${e[2]}: ${e[4]}` : String(e);
function reachCell(col, pr) {
  if (!col.reach) return cell.na();
  const waiting = notLoaded(col.reach);
  if (waiting) return waiting;
  // A report's errors are test annotations no test can run, like one inside a /* */ comment: they miss their code too.
  const errors = col.reach.errors || [];
  const n = reachCounts(col.reach.findings), ok = n.reached, bad = n["not-reached"] + errors.length, cant = n["cant-check"];
  // A test annotation whose code the coverage can't see is neither reached nor not reached: it is counted apart.
  // Test annotations whose rule no code annotation of this language cites have no code to check, so they are
  // said, not counted as not reached. An older report counts them over every test, not only the ones it checked
  // for a PR: on a PR, that count is only in the tooltip. Such a skip has no code to check, and the change view
  // names each rule of the change that no code annotation cites, so it leaves nothing unknown here.
  const none = ((col.reach.skipped || {})["no implementation annotation"]) || 0;
  const whole = col.reach.mode === "changed" && !col.reach.skippedNamed;
  const noCode = none && !(pr && whole) ? `${C.fmt(none)} cite a spec requirement no code annotates` : "";
  const title = [ok + bad ? `${C.fmt(ok)} of ${C.plural(ok + bad, "checked test annotation")} run their code` : "",
    errors.length ? `${C.plural(errors.length, "test annotation")} no test runs, like ${errorWords(errors[0])}` : "",
    cant ? `${C.plural(cant, "test annotation")} can't be checked: ${col.reach.blind}` : "",
    none ? `${C.plural(none, "test annotation")}${whole ? " of every test, not only this change's," : ""} cite a spec requirement that no ${col.label || "code"} annotation cites, so there is no code to check` : ""].filter(Boolean).join("\n");
  const sub = [cant && `${C.fmt(cant)} can't check`, noCode].filter(Boolean).join(" · ");
  // Short, to fit the cell: the row is Duvet test reach, so "reached" says they run their code. The title says it in full.
  // On a PR this is the pass case, where no checked test annotation missed: "all 8 reached", so the 13 that can't be
  // checked, its second line, don't read as misses.
  const ran = pr && cant && ok > 1 ? `all ${C.fmt(ok)} reached` : `${C.fmt(ok)} reached`;
  // A second line that is one count says what it counts.
  const kinds = { [`${C.fmt(cant)} can't check`]: "can't check", [noCode]: "cite a spec requirement no code annotates", [ran]: "reached" };
  const kinded = cell => kinds[cell.sub] ? C.subKind(cell, kinds[cell.sub]) : cell;
  // Test annotations with no code to check, and nothing else, are what the check found: a light amber, not "–".
  const orphans = () => C.valued({ state: "warn", text: `${C.plural(none, "test")}, no code`, title }, none, "tests, no code");
  if (!pr) return kinded(ok + bad ? { ...C.shareCell(ok, ok + bad, title), sub } : cant ? C.valued({ state: "cant", text: `${C.fmt(cant)} can't check`, sub: noCode, title }, cant, "can't check") : none ? orphans() : C.shareCell(0, 0, title));
  if (bad) return kinded(C.valued({ state: "fail", text: `${C.fmt(bad)} miss their code`, sub, title }, bad, "miss their code"));
  // Some reached and none missed: that passes, and the ones nobody can check are its second line.
  if (ok) return kinded(C.valued({ state: "pass", text: ran, sub, title }, ok, "reached"));
  if (cant) return kinded(C.valued({ state: "cant", text: `${C.fmt(cant)} can't check`, sub: noCode, title }, cant, "can't check"));
  return { state: "zero", text: "no changes", title };
}

// The library's entries, before anything loads. Code with no spec folder is outside duvet.
const foldersOf = impl => impl.duvetSpecs || C.LIBRARY[impl.lib].specs;
function columnsOf(lib) {
  const out = [];
  for (const impl of C.implementationsOf(lib)) {
    if (!foldersOf(impl).length) continue;
    const dafny = !!(impl.dafny && impl.duvet);
    const same = dafny && out.find(c => c.key === impl.repo + "|dafny");
    if (same) { same.langs.push(impl.lang); continue; }
    out.push({ key: dafny ? impl.repo + "|dafny" : impl.lang, label: dafny ? "dafny" : impl.lang, langs: [impl.lang],
      repo: impl.repo, dir: impl.duvetDir || "", folders: foldersOf(impl), artifact: impl.duvet || null,
      state: impl.duvet ? "load" : "none", why: "", reachNames: impl.reach || null,
      reach: impl.reach === undefined ? null : { state: impl.reach.length ? "load" : "none", why: impl.reachWhy || "" } });
  }
  return out;
}

// The test annotations reach didn't check, by why, summed over a language's reports: {why: n}.
const skippedOf = reports => { const out = {}; for (const r of reports) for (const [k, n] of Object.entries(r.skipped || {})) out[k] = (out[k] || 0) + n; return out; };
async function readDuvet(col, art) {
  const { specs, textless, sections } = await cachedArtifact(col.repo, art, () => {}, async (zip, entries) => {
    const e = entries.find(x => x.name.endsWith(".html"));
    if (!e) throw new Error("the artifact has no HTML report");
    const html = await zipText(zip, e);
    return { specs: parseReport(html, col.folders), textless: textlessOf(html, col.folders), sections: textlessSectionsOf(html, col.folders) };
  }, `duvet5:${col.folders.join(",")}`);
  const run = art.workflow_run;
  return { specs, textless, sections: sections || {}, branch: run.head_branch, ref: run.head_sha, created: art.created_at,
    run: `https://github.com/${col.repo}/actions/runs/${run.id}` };
}
const readJson = (repo, art) => cachedArtifact(repo, art, () => {}, async (zip, entries) => {
  const e = entries.find(x => x.name.endsWith(".json"));
  return e ? JSON.parse(await zipText(zip, e)) : null;
}, "reach2");

// Why an entry has no report: for a PR, none of the PRs is in its repository, or no run uploaded it yet.
const noneWhy = (col, source, prs) => !source ? "not set up" : prs.some(p => p.repo === col.repo) ? "no run yet" : "not in this PR";

function load(lib, source = "", onUpdate = () => {}) {
  const key = lib + "|" + source;
  let entry = loads.get(key);
  if (entry) {
    entry.listeners.add(onUpdate);
    onUpdate(entry.data);
    return entry.done;
  }
  const data = { lib, source, loading: true, error: null, prs: [], columns: columnsOf(lib) };
  const listeners = new Set([onUpdate]);
  onUpdate(data);
  const tell = () => listeners.forEach(f => f(data));
  const done = (async () => {
    let prs = [];
    try {
      if (source) prs = await C.prsFor(source);
      data.prs = prs.map(p => ({ repo: p.repo, n: p.n, url: p.pr.html_url, title: p.pr.title }));
    } catch (e) {
      data.error = e.message || String(e);
      for (const c of data.columns) {
        if (c.state === "load") Object.assign(c, { state: "err", why: data.error });
        if (c.reach && c.reach.state === "load") Object.assign(c.reach, { state: "err", why: data.error });
      }
    }
    tell();
    await Promise.all(data.columns.flatMap(col => [
      (async () => {
        if (col.state !== "load") return;
        try {
          const art = await C.artifactFor(col.repo, col.artifact, source);
          if (!art) Object.assign(col, { state: "none", why: noneWhy(col, source, prs) });
          else {
            Object.assign(col, await readDuvet(col, art));
            const pr = source && prs.find(p => p.repo === col.repo);
            if (pr) {
              Object.assign(col, { n: pr.n, url: pr.pr.html_url });
              // The parent's report (main, or the PR this one is stacked on) shows what the PR changed.
              // Without it the PR's report still counts.
              try {
                const parent = await C.parentOf(source);
                const main = await C.artifactFor(col.repo, col.artifact, parent ? parent.source : "");
                col.base = main ? await readDuvet(col, main) : null;
                col.baseLabel = C.labelOf(parent);
              } catch (e) { col.base = null; }
            }
            col.state = "done";
          }
        } catch (e) {
          Object.assign(col, { state: "err", why: e.message || String(e) });
        }
        tell();
      })(),
      (async () => {
        if (!col.reach) return;
        // reachNames is the impl's own list, so a reach artifact CI uploaded that the list lacks joins it here.
        await C.discoverFor(C.implementationOf(lib, col.langs[0]), source);
        if (col.reach.state === "none" && col.reachNames.length) col.reach = { state: "load", why: "" };
        if (col.reach.state !== "load") return;
        try {
          const arts = (await Promise.all(col.reachNames.map(n => C.artifactFor(col.repo, n, source)))).filter(Boolean);
          const reports = (await Promise.all(arts.map(a => readJson(col.repo, a)))).filter(Boolean);
          col.reach = reports.length
            ? { state: "done", ...reachOfReports(reports),
              repository: reports[0].repository, commit: reports[0].commit, created: arts[0].created_at, blind: blindWhy(lib, col.langs[0]),
              run: `https://github.com/${col.repo}/actions/runs/${arts[0].workflow_run ? arts[0].workflow_run.id : arts[0].run}` }
            : { state: "none", why: noneWhy(col, source, prs) };
        } catch (e) {
          col.reach = { state: "err", why: e.message || String(e) };
        }
        tell();
      })(),
    ]));
    data.loading = false;
    tell();
    return data;
  })();
  loads.set(key, { data, listeners, done });
  return done;
}

// The duvet and reach rows of one language of the library.
function cells(data, lang) {
  const impl = data && data.lib ? C.implementationOf(data.lib, lang) : null;
  if (!impl) return { duvet: { state: "empty" }, reach: { state: "empty" } };
  const col = (data.columns || []).find(c => c.langs.includes(lang));
  if (!col) return { duvet: cell.na(), reach: cell.na() };
  return { duvet: fromDafny(duvetCell(col), col), reach: reachCell(col, !!data.source) };
}
// Whether the data has a whole-library result for lang's row: false when its test reach report checked
// only a PR's changed annotations, or there is none; null while it loads. A duvet report always covers the
// whole spec. With "All code", a PR's cell is main's when this is false (Checks.prCellOf).
function wholeRun(data, lang, row) {
  const col = row === "reach" && data && (data.columns || []).find(c => c.langs.includes(lang));
  if (!col || !col.reach) return true;
  if (col.reach.state === "done") return col.reach.mode !== "changed";
  return col.reach.state === "none" ? false : null;
}
// Code built from Dafny shows the Dafny code's report, which doesn't cover its hand-written parts.
const DAFNY_NOTE = "From the Dafny code's duvet report. It doesn't cover this language's hand-written parts, like its AWS SDK calls.";
const fromDafny = (c, col) => !col.key.endsWith("|dafny") || !["pass", "part", "zero", "fail"].includes(c.state) ? c
  : { ...c, sub: "from Dafny", title: `${c.title ? c.title + "\n" : ""}${DAFNY_NOTE}` };

const summary = { load, skippedOf, reachOfReports, cells, parseReport, textlessOf, textlessSectionsOf, state, isDone, lint, count, duvetCell, reachCell, columnsOf, wholeRun, REACH_BAD, reachOf, reachCounts, blindWhy };
if (typeof module !== "undefined") module.exports = summary;
else Checks.summaries.duvet = summary;
})();
