// dashboard/change/problems.js: what is wrong with one change, from links.js's links. A problem is a missing or
// bad link, of one of the kinds in KINDS. The same kinds apply to every change: a new kind of check adds one
// kind here, and no view changes.
//
// Each problem is {id, kind, thing, text, langs, codebase, pr, file, line, end, group, facts}:
//   thing    what it is about, {kind, id}: a rule, test, code line or file, known bug, or the change (things.js)
//   text     one short line from its kind's template, filled with real names
//   langs    the languages it is in, [] when it is in none
//   group    where it is, worked out from the change (groupOf): "merge", "spec", "new" or "existing"
//   facts    what the view and Ask Kiro show about it: [[name, value]]
//   url      for what only GitHub shows, like a PR's failed checks: where a click goes
(() => {
"use strict";
const node = typeof module !== "undefined";
const L = node ? require("./links.js") : window.ChangeLinks;

// The kinds, worst first. ask names the skill that helps, used only as "if you have it" (ask.js).
const KINDS = [
  { id: "merge", name: "Stops the merge", ask: "", steps: "Find out why this PR can't merge, and fix it if the fix is in its own code or CI." },
  { id: "fails", name: "A test fails", ask: "test-server-tests", steps: "Read the failure, find whether the test or the code is wrong, and fix the one that is." },
  { id: "spec", name: "Out of step with the spec", ask: "duvet-annotation-patterns", steps: "Make the code's and the tests' duvet quotes match the spec's new text, and add what the changed rule needs." },
  { id: "reach", name: "A test misses its rule's code", ask: "test-server-tests", steps: "Make the test run the code under the rule's annotation, or move the annotation to the code the rule is about." },
  { id: "no-code", name: "A rule has no code", ask: "duvet-annotation-patterns", steps: "Find the code that does what the rule says and annotate it, or write it." },
  { id: "no-test", name: "A rule has no test", ask: "test-server-tests", steps: "Write a test that checks the rule, with its duvet test annotation, in the test server tests or the language's own tests." },
  { id: "untested", name: "New code no test runs", ask: "test-server-tests", steps: "Write a test that runs these lines and checks what they do." },
  { id: "mutant", name: "A mutant no test catches", ask: "test-server-mutation-reasons", steps: "Write a test that fails on this mutant, or give the mutant a reason in the component's mutation reasons file." },
  { id: "bug", name: "A known bug skips tests", ask: "test-server-plugin", steps: "Fix the bug in the language's code, then take it out of the server's bug-config.json." },
  { id: "review", name: "To review", ask: "api-signature-proposals", steps: "Review what callers write with this API, and propose a better signature if there is one." },
];
const KIND = Object.fromEntries(KINDS.map(k => [k.id, k]));
const RANK = Object.fromEntries(KINDS.map((k, i) => [k.id, i]));

// The groups, in the order the change view shows them.
const GROUPS = [
  { id: "merge", name: "Before merging" },
  { id: "new", name: "In the new code" },
  { id: "existing", name: "Found in existing code" },
  { id: "spec", name: "In the spec" },
];

// ---------- words ----------
const quoteOf = q => String(q || "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim();
const cut = (s, n = 90) => s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : s;
const fileName = p => String(p).split("/").pop();
const lines = (a, b) => b && b !== a ? `lines ${a}–${b}` : `line ${a}`;
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const andList = xs => xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;

// ---------- finding them ----------
function problemsOf(links) {
  const out = [];
  const add = p => out.push({ langs: [], codebase: null, pr: null, file: null, line: 0, end: 0, facts: [], ...p, id: `${p.kind}|${p.thing.kind}|${p.thing.id}|${p.pr || ""}|${p.where || ""}` });
  const idx = L.indexOf(links);
  const testsDone = lib => !links.runs[lib] || links.runs[lib].state === "done";

  // 10. What stops a PR from merging.
  for (const p of links.prs) {
    const pr = { kind: "change", id: links.source };
    if (p.state !== "open") continue;
    if (p.draft) add({ kind: "merge", thing: pr, where: "draft", pr: p.id, url: p.url, text: `${p.name} is a draft` });
    if (p.mergeableState === "dirty") add({ kind: "merge", thing: pr, where: "conflicts", pr: p.id, url: p.url, text: `${p.name} has merge conflicts with ${p.base}` });
    if (p.waitsOn) add({ kind: "merge", thing: pr, where: "waits", pr: p.id, url: `https://github.com/${p.waitsOn.repo}/pull/${p.waitsOn.n}`,
      text: `${p.name} waits on ${L.short(p.waitsOn.repo)}#${p.waitsOn.n}, which isn't merged`, facts: [["Waits on", `${p.waitsOn.repo}#${p.waitsOn.n} ${p.waitsOn.title || ""}`.trim()]] });
    if (p.wait && p.wait.never) add({ kind: "merge", thing: pr, where: "no-ci", pr: p.id, url: `${p.url}/checks`, text: `${p.name}: ${p.wait.never}` });
    // GitHub blocks a merge it needs an approving review or a required check for, and doesn't say which.
    if (p.mergeableState === "blocked" && !((p.ci || {}).failed || []).length) add({ kind: "merge", thing: pr, where: "blocked", pr: p.id, url: p.url,
      text: `GitHub blocks ${p.name} from merging: it needs an approving review or a required check` });
    const failed = ((p.ci || {}).failed || []).filter(c => !/all-required/.test(c.name));
    if (failed.length) add({ kind: "merge", thing: pr, where: "checks", pr: p.id,
      url: `${p.url}/checks`, text: failed.length === 1 ? `${p.name}: the check ${cut(failed[0].name, 90)} failed`
        : `${p.name}: ${failed.length} checks failed, like ${cut(failed[0].name, 70)}`, facts: [["Failed checks", failed.map(c => `${c.name} ${c.url || ""}`.trim())]] });
  }
  if (links.stale.length) {
    const commons = links.prs[0];
    add({ kind: "merge", thing: { kind: "change", id: links.source }, where: "override", pr: commons.id, url: commons.url,
      text: `${commons.name}'s Test-Server-Override line names ${plural(links.stale.length, links.stale.every(s => s.merged) ? "merged PR" : "merged or closed PR")}: ${andList(links.stale.map(s => `${L.short(s.repo)}#${s.n}`))}`,
      facts: [["PRs to take out", links.stale.map(s => `${s.repo}#${s.n}`)]] });
  }

  // 3. A test that fails in a language. Only tests the change adds or edits, and any test in a language whose
  // code the change edits, are the change's.
  for (const t of links.tests) for (const [lang, r] of Object.entries(t.results)) {
    if (r.state !== "fail" || !(t.added || links.edited.has(L.libraryId(t.lib, lang)))) continue;
    add({ kind: "fails", thing: { kind: "test", id: t.id }, where: lang, langs: [lang], file: t.path, line: t.line,
      text: `${testName(t)} fails in ${lang}`, facts: [["Failure", cut(r.message || "", 400)]] });
  }

  // 4. A known bug that skips the change's tests, or that the change adds.
  for (const b of links.bugs) for (const lang of [...new Set([...Object.keys(b.langs), ...b.added.map(a => a.lang)])]) {
    const ids = b.langs[lang] || [];
    const mine = ids.filter(id => (idx.test.get(id) || {}).added);
    const added = b.added.some(a => a.lang === lang);
    if (!mine.length && !added) continue;
    add({ kind: "bug", thing: { kind: "bug", id: b.id }, where: lang, langs: [lang], pr: (b.added.find(a => a.lang === lang) || {}).pr || null,
      text: mine.length ? `Known bug ${b.id} skips ${plural(mine.length, "new test")} in ${lang}`
        : `${L.short(b.added.find(a => a.lang === lang).pr)} adds known bug ${b.id} to ${lang}`,
      facts: [["Bug", b.description], ["Tests it skips", mine.map(id => testName(idx.test.get(id)))]] });
  }

  // 1 and 2. A rule of the change's components with no code, or no test, in a language that has the component.
  for (const r of links.rules) {
    if (!r.mine || r.level === "MAY") continue;
    const rule = { kind: "rule", id: r.id }, quote = `“${cut(quoteOf(r.quote), 80)}”`;
    if (!r.tests.length && !Object.keys(r.exceptions).length) add({ kind: "no-test", thing: rule, where: "", text: `No test checks ${quote}` });
    for (const cbKey of (idx.component.get(r.component) || { codebases: [] }).codebases) {
      const cb = idx.codebase.get(cbKey);
      // A report built from another version of the spec doesn't have the rule: it can't lack code for it.
      if (!cb || cb.state !== "done" || r.exceptions[cbKey] || !r.inReport.includes(cbKey)) continue;
      const name = L.codebaseName(cb);
      if (!r.code[cbKey]) { add({ kind: "no-code", thing: rule, where: cbKey, codebase: cbKey, langs: cb.langs, text: `No ${name} code for ${quote}` }); continue; }
      if (!r.tests.length || !testsDone(cb.lib)) continue;
      const ran = r.tests.some(id => {
        const t = idx.test.get(id);
        if (t.kind === "local") return (r.local[cbKey] || []).some(a => `local|${a.repo}|${a.path}:${a.line}` === id);
        return cb.langs.some(l => t.results[l] && ["pass", "fail", "bug"].includes(t.results[l].state));
      });
      if (!ran) add({ kind: "no-test", thing: rule, where: cbKey, codebase: cbKey, langs: cb.langs, text: `No ${name} test runs ${quote}`,
        facts: [["Tests that cite it", r.tests.map(id => `${testName(idx.test.get(id))}: ${resultWords(idx.test.get(id), cb.langs)}`)]] });
    }
  }

  // 5 and 6. What each language PR's CI found on the lines it adds or edits.
  const kept = mergeAdjacent(links.findings.filter(f => f.kind === "line-not-run"));
  for (const f of kept) add({ kind: "untested", thing: { kind: "code", id: L.lineId(f.repo, f.file, f.line) }, where: `${f.line}-${f.end_line || f.line}`,
    langs: f.lang ? [f.lang] : [], pr: f.pr, file: f.file, line: f.line, end: f.end_line || f.line,
    text: `No test runs ${fileName(f.file)} ${lines(f.line, f.end_line)}` });
  for (const f of links.findings.filter(f => f.kind === "branch-not-taken")) {
    const m = /makes `(.+)` (true|false)/.exec(f.what || "");
    add({ kind: "untested", thing: { kind: "code", id: L.lineId(f.repo, f.file, f.line) }, where: `branch ${f.line} ${m ? m[1] + m[2] : f.what}`,
      langs: f.lang ? [f.lang] : [], pr: f.pr, file: f.file, line: f.line, end: f.end_line || f.line,
      text: m ? `No test makes \`${m[1]}\` ${m[2]} (${fileName(f.file)} line ${f.line})` : `${f.title} at ${fileName(f.file)} line ${f.line}` });
  }
  for (const f of links.findings.filter(f => f.kind === "mutant-survived" || f.kind === "mutant-no-coverage")) {
    const y = (f.evidence || {}).mutant || {};
    add({ kind: "mutant", thing: { kind: "code", id: L.lineId(f.repo, f.file, f.line) }, where: `${f.line} ${y.description || f.what}`,
      langs: f.lang ? [f.lang] : [], pr: f.pr, file: f.file, line: f.line, end: f.end_line || f.line,
      text: `No test catches \`${cut(y.description || f.what || "a change", 70)}\` at ${fileName(f.file)} line ${f.line}`, facts: [["Why", (f.why || []).join(" ")]] });
  }

  // 7. A test that cites a rule but never runs the code under the rule's annotation, in a language. Only the
  // change's tests, and the languages whose code it edits.
  const seen = new Set();
  for (const x of links.reach) {
    if (x.state !== "never-reaches") continue;
    const t = links.tests.find(t => t.path === x.path && t.line <= x.line && x.line <= (t.end || t.line))
      || links.tests.find(t => t.kind === "local" && t.path === x.path && t.line === x.line);
    if (!(t && t.added) && !x.langs.some(l => links.edited.has(L.libraryId(x.lib, l)))) continue;
    const key = `${x.codebase}|${x.path}:${x.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const cb = idx.codebase.get(x.codebase), name = cb ? L.codebaseName(cb) : x.codebase;
    add({ kind: "reach", thing: t ? { kind: "test", id: t.id } : { kind: "code", id: L.lineId(x.repo, x.path, x.line) }, where: key, codebase: x.codebase, langs: x.langs,
      file: x.path, line: x.line, text: `${t ? testName(t) : fileName(x.path) + " line " + x.line} never runs the ${name} code of “${cut(quoteOf(x.quote), 60)}”` });
  }
  for (const f of links.findings.filter(f => f.kind === "duvet-test-misses-code")) {
    const e = f.evidence || {}, tt = e.test || {}, key = `${f.lang}|${tt.path}:${tt.line}`;
    if (seen.has(key) || links.reach.some(x => x.path === tt.path && x.line === tt.line && x.langs.includes(f.lang))) continue;
    seen.add(key);
    add({ kind: "reach", thing: { kind: "code", id: L.lineId(tt.repository || f.repo, tt.path || f.file, tt.line || f.line) }, where: key, langs: f.lang ? [f.lang] : [],
      pr: f.pr, file: tt.path || f.file, line: tt.line || f.line, text: `${fileName(tt.path || f.file)} line ${tt.line || f.line} never runs the code of “${cut(quoteOf((e.requirement || {}).quote), 60)}”` });
  }

  // 8. Spec text the change edits: a changed rule with no code or tests yet, and code or tests that quote text the
  // change takes out.
  for (const f of links.files.filter(f => f.kind === "spec")) {
    for (const r of links.rules.filter(r => r.changedInSpec === f.id)) {
      const none = [!Object.keys(r.code).length && "no code", !r.tests.length && "no test"].filter(Boolean);
      if (none.length) add({ kind: "spec", thing: { kind: "rule", id: r.id }, where: "changed", file: f.path,
        text: `The changed rule “${cut(quoteOf(r.quote), 70)}” has ${andList(none)} yet` });
    }
    const gone = f.removed.map(s => L.letters(s)).filter(s => s.length >= 20 && !L.letters(f.added.join(" ")).includes(s));
    for (const r of links.rules) {
      const q = L.letters(r.quote);
      if (!f.path.endsWith(r.spec) || !gone.some(s => q.includes(s) || s.includes(q))) continue;
      const where = [...Object.keys(r.code), ...Object.keys(r.local)].map(k => idx.codebase.get(k)).filter(Boolean).map(L.codebaseName);
      if (where.length || r.tests.length) add({ kind: "spec", thing: { kind: "rule", id: r.id }, where: "old", file: f.path,
        text: `${where.length ? andList([...new Set(where)]) + " code" : "Tests"} still quote${where.length ? "" : ""} the old text “${cut(quoteOf(r.quote), 60)}”` });
    }
  }

  // 9. A new public API, and a difference from the Smithy model that a PR documents, to review.
  for (const f of links.findings.filter(f => /^api-/.test(f.kind) || f.kind === "conformance-documented")) {
    const at = f.file ? { kind: "code", id: L.lineId(f.repo, f.file, f.line || 1) } : { kind: "change", id: links.source };
    add({ kind: "review", thing: at, where: `${f.kind} ${f.what || f.title}`, langs: f.lang ? [f.lang] : [], pr: f.pr, file: f.file || null, line: f.line || 0,
      text: f.kind === "conformance-documented" ? `Review a documented difference from the Smithy model: ${cut(f.what || f.title, 80)}`
        : `Review ${cut((f.what || f.title).replace(/\.$/, ""), 90)}` });
  }

  for (const p of out) p.group = groupOf(p, links);
  return out.sort((a, b) => RANK[a.kind] - RANK[b.kind] || a.text.localeCompare(b.text));
}

// A finding of lines that no test runs, merged with the next one in the same file when it starts on the line
// after it ends: one problem for one block of lines.
function mergeAdjacent(fs) {
  const sorted = [...fs].sort((a, b) => a.pr.localeCompare(b.pr) || a.file.localeCompare(b.file) || a.line - b.line);
  const out = [];
  for (const f of sorted) {
    const last = out[out.length - 1];
    if (last && last.pr === f.pr && last.file === f.file && f.line <= (last.end_line || last.line) + 1) last.end_line = Math.max(last.end_line || last.line, f.end_line || f.line);
    else out.push({ ...f, end_line: f.end_line || f.line });
  }
  return out;
}

// A test's name for a reader: its class and its words.
const testName = t => !t ? "a test" : t.kind === "local" ? `${t.cls} test at line ${t.line}` : `${t.cls}: ${t.name}`;
// What a test did in the given languages, in a few words: "unsupported in go, java" or "passes".
function resultWords(t, langs) {
  const by = {};
  for (const l of langs) { const s = (t.results[l] || { state: "not run" }).state; (by[s] ??= []).push(l); }
  return Object.entries(by).map(([s, ls]) => `${STATE_WORDS[s] || s} in ${ls.join(", ")}`).join("; ");
}
const STATE_WORDS = { pass: "passes", fail: "fails", bug: "skipped for a known bug", unsupported: "not supported", skip: "skipped", "not run": "not run" };

// ---------- where a problem is ----------
// The group of a problem, from where its thing is relative to the change:
//   merge     what stops a PR from merging
//   spec      on spec text the change edits
//   new       on a file or line the change adds or edits, on code of a language the change edits, or on no
//             language at all, like a rule of the change's component that no test checks
//   existing  on a language whose code the change doesn't edit: what the change's tests found there
function groupOf(p, links) {
  if (p.kind === "merge") return "merge";
  if (p.kind === "spec") return "spec";
  // A rule's problem is in the new code when the change cites the rule, or edits a file with its annotation.
  if (p.thing.kind === "rule") {
    const r = L.get(links, "rule", p.thing.id), edited = new Set(links.files.map(f => f.id));
    const annotated = r && [...Object.entries(r.code), ...Object.entries(r.local)].some(([k, list]) => (!p.codebase || k === p.codebase)
      && list.some(a => edited.has(L.fileId(a.repo, a.path))));
    if (p.langs.length && !p.langs.some(l => links.edited.has(L.libraryId(libOf(p, links), l)))) return "existing";
    return r && (r.touched || annotated) ? "new" : "existing";
  }
  const f = p.file && links.files.find(x => x.path === p.file && (!p.pr || x.pr === p.pr));
  if (f && (p.kind !== "fails" && p.kind !== "reach" || f.kind !== "test server test")) return "new";
  if (!p.langs.length) return "new";
  const lib = libOf(p, links);
  return p.langs.some(l => links.edited.has(L.libraryId(lib, l))) ? "new" : "existing";
}
// The library a problem's languages are of.
function libOf(p, links) {
  if (p.codebase) return (L.get(links, "codebase", p.codebase) || {}).lib;
  if (p.thing.kind === "test") return (L.get(links, "test", p.thing.id) || {}).lib;
  if (p.thing.kind === "bug") return (L.get(links, "bug", p.thing.id) || {}).lib;
  const f = links.findings.find(x => x.file === p.file);
  return f ? f.lib : null;
}

// The groups that have problems, in order: [{id, name, problems}].
function groupsOf(problems) {
  return GROUPS.map(g => ({ ...g, problems: problems.filter(p => p.group === g.id) })).filter(g => g.problems.length);
}

// Problems of one kind on one component in one language, like twelve rules of the multi keyring with no Dafny
// test, read as one line. Other problems stay one line each. -> [{text, problems, thing}], where thing is
// what the line opens: the problem's own thing, or the component of a group of rules.
function linesOf(problems, links) {
  const out = [], byKey = new Map();
  for (const p of problems) {
    // The same thing stops several PRs, like "is a draft": one line that names them all.
    if (p.kind === "merge" && ["draft", "conflicts", "blocked"].includes(p.where)) {
      const key = `merge|${p.where}`;
      if (!byKey.has(key)) { const x = { key, merge: p.where, problems: [] }; byKey.set(key, x); out.push(x); }
      byKey.get(key).problems.push(p);
      continue;
    }
    if (p.kind === "bug") {
      const key = `bug|${p.thing.id}|${p.text.replace(/ in \S+$/, "")}`;
      if (!byKey.has(key)) { const x = { key, bug: true, problems: [] }; byKey.set(key, x); out.push(x); }
      byKey.get(key).problems.push(p);
      continue;
    }
    const r = p.thing.kind === "rule" && (p.kind === "no-code" || p.kind === "no-test") ? L.get(links, "rule", p.thing.id) : null;
    if (!r) { out.push({ text: p.text, problems: [p], thing: p.thing }); continue; }
    const key = `${p.kind}|${r.component}|${p.codebase || ""}`;
    if (!byKey.has(key)) { const x = { key, problems: [], component: r.component, codebase: p.codebase }; byKey.set(key, x); out.push(x); }
    byKey.get(key).problems.push(p);
  }
  for (const x of out) if (x.key) {
    if (x.problems.length === 1) { Object.assign(x, { text: x.problems[0].text, thing: x.problems[0].thing }); continue; }
    if (x.merge) {
      const names = x.problems.map(p => L.prName(L.get(links, "pr", p.pr) || { repo: p.pr, n: "" }));
      const every = x.problems.length === links.prs.filter(p => p.state === "open").length && names.length > 2;
      Object.assign(x, { thing: x.problems[0].thing, text: x.merge === "draft"
        ? every ? `All ${names.length} PRs are drafts` : `${andList(names)} are drafts`
        : x.merge === "blocked" ? `GitHub blocks ${andList(names)} from merging: they need an approving review or a required check`
        : `${andList(names)} have merge conflicts` });
      continue;
    }
    // One known bug in several languages: "Known bug b skips 9 new tests in go, java and net".
    if (x.bug) {
      const langs = x.problems.flatMap(p => p.langs);
      Object.assign(x, { text: x.problems[0].text.replace(/ (in|to) \S+$/, ` $1 ${andList(langs)}`), thing: x.problems[0].thing });
      continue;
    }
    const c = L.get(links, "component", x.component), cb = x.codebase && L.get(links, "codebase", x.codebase);
    const of = `${x.problems.length} rules of ${c ? c.title : x.component}`;
    const kind = x.problems[0].kind;
    x.text = kind === "no-code" ? `${of} have no ${L.codebaseName(cb)} code` : cb ? `${of} have no ${L.codebaseName(cb)} test` : `No test checks ${of}`;
    x.thing = { kind: "component", id: x.component };
  }
  return out;
}

// The change's first line: ready to merge, or not and why. ci names the PRs whose CI is still running.
function verdictOf(problems, links) {
  const running = links.prs.filter(p => p.state === "open" && p.wait && !p.wait.done && !p.wait.never).map(p => p.name);
  const n = problems.length;
  const ci = running.length ? `CI is still running on ${andList(running)}` : "";
  if (!n && !running.length) return { ready: true, text: "Ready to merge" };
  return { ready: false, text: n ? `Not ready: ${plural(n, "problem")}` : "Not ready yet", sub: ci };
}

const api = { KINDS, KIND, GROUPS, problemsOf, groupOf, groupsOf, linesOf, verdictOf, mergeAdjacent, testName, resultWords, quoteOf, cut };
if (node) module.exports = api;
else window.ChangeProblems = api;
})();
