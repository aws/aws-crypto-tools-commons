// dashboard/change/things.js: the kinds of things a reader can open, and what each one is related to. Lucas
// calls each kind an index: a small piece of information that leads to everything related to it. The view of
// one thing (view.js) is the same for every kind: its first line, its problems, then one section per relation,
// in the order KINDS lists them. To add a kind, add one entry here; to add a relation, add one entry to a
// kind's relations. Neither needs view code.
//
// A kind is {id, name, find(links, id), title(x, links), sub(x, links), owns(problem, x, links), relations}:
//   find     the thing with that id, or null
//   title    its first line, which says what it is
//   owns     whether a problem is the thing's: on it, or on something inside it, like a rule of a component
//   relations [{id, name, items(x, links)}]: each item is {text, state, open, sub}. state is "bad", "warn",
//            "ok", "ci" (CI is still running), "none" (nothing to show, like "not measured") or "info". open
//            is what a click opens: {kind, id} for another thing, or {code: {repo, sha, path, line}}, or
//            {url}. The view shows bad, warn and ci items first and folds the rest.
(() => {
"use strict";
const node = typeof module !== "undefined";
const L = node ? require("./links.js") : window.ChangeLinks;
const P = node ? require("./problems.js") : window.ChangeProblems;

const fileName = p => String(p).split("/").pop();
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const quote = r => `“${P.cut(P.quoteOf(r.quote), 110)}”`;
const code = (repo, sha, path, line) => ({ code: { repo, sha, path, line } });
const RESULT = { pass: ["ok", "passes"], fail: ["bad", "fails"], bug: ["warn", "skipped for a known bug"], unsupported: ["none", "not supported"],
  skip: ["none", "skipped"] };

// ---------- shared pieces ----------
// The results of a test in each language, one item per language.
function resultItems(t, links) {
  const run = links.runs[t.lib] || {};
  const langs = t.kind === "local" ? t.langs || [] : [...new Set([...(run.langs || []), ...Object.keys(t.results)])];
  if (t.kind !== "local" && run.state && run.state !== "done") return [{ text: run.state === "ci" ? "CI running" : `No results: ${run.why || "no run yet"}`, state: run.state === "ci" ? "ci" : "none" }];
  if (t.kind === "local") return langs.map(l => ({ text: `${l}: a ${l} test, run by ${l}'s own CI`, state: "info", open: code(t.repo, t.sha, t.path, t.line) }));
  return langs.sort().map(l => {
    const r = t.results[l];
    if (!r) return { text: `${l}: not run`, state: "none" };
    const [state, words] = RESULT[r.state] || ["info", r.state];
    const bugs = r.state === "bug" ? r.bugs : [];
    return { text: `${l}: ${words}${bugs.length ? ` (${bugs.join(", ")})` : ""}`, state, sub: r.state === "fail" ? P.cut(r.message || "", 200) : "",
      open: bugs.length === 1 ? { kind: "bug", id: bugs[0] } : undefined };
  });
}
// A test as one item: its name and how it does across languages.
function testItem(t, links) {
  const rs = Object.values(t.results), fail = rs.some(r => r.state === "fail"), bug = rs.some(r => r.state === "bug");
  const run = links.runs[t.lib] || {};
  const words = t.kind === "local" ? `${t.langs ? t.langs.join(", ") : ""} test` : run.state === "ci" ? "CI running" : summaryOf(t);
  // A test the change adds that cites no rule can't say what it checks.
  const noRule = t.added && !t.rules.length;
  return { text: `${P.testName(t)}`, sub: noRule ? `cites no rule · ${words}` : words,
    state: fail ? "bad" : bug || noRule ? "warn" : run.state === "ci" ? "ci" : rs.some(r => r.state === "pass") || t.kind === "local" ? "ok" : "none",
    open: { kind: "test", id: t.id } };
}
// "passes in rust; not supported in go, java" for a test.
function summaryOf(t) {
  const by = {};
  for (const [l, r] of Object.entries(t.results)) (by[(RESULT[r.state] || [0, r.state])[1]] ??= []).push(l);
  return Object.entries(by).map(([w, ls]) => `${w} in ${ls.sort().join(", ")}`).join("; ") || "not run yet";
}
// The rule a code line is for: the rule whose code annotation is on the line, or the nearest one above it in
// the same file, within 40 lines.
function rulesAt(links, repo, path, line) {
  const out = [];
  for (const r of links.rules) for (const [key, list] of Object.entries(r.code)) for (const a of list) {
    if (a.repo !== repo || a.path !== path || (line && (a.line > line || line - a.line > 40))) continue;
    out.push({ rule: r, at: a, key, d: line ? line - a.line : 0 });
  }
  const best = line ? out.filter(x => x.d === Math.min(...out.map(y => y.d))) : out;
  return [...new Map(best.map(x => [x.rule.id, x])).values()];
}
// The findings of the change's CI on lines under a rule's code annotations: lines no test runs and mutants.
function findingsUnder(links, r) {
  const ats = Object.values(r.code).flat();
  return links.findings.filter(f => f.file && ats.some(a => a.repo === f.repo && a.path === f.file && f.line >= a.line && f.line - a.line <= 40)
    && rulesAt(links, f.repo, f.file, f.line).some(x => x.rule.id === r.id));
}
const findingItem = f => ({ text: f.kind === "line-not-run" ? `No test runs ${fileName(f.file)} line ${f.line}${f.end_line && f.end_line !== f.line ? `–${f.end_line}` : ""}`
  : f.kind.startsWith("mutant") ? `No test catches \`${((f.evidence || {}).mutant || {}).description || f.what}\` at ${fileName(f.file)} line ${f.line}`
  : `${f.title}: ${fileName(f.file)} line ${f.line}`, state: "bad", open: { kind: "code", id: L.lineId(f.repo, f.file, f.line) } });
const ruleItem = (r, links, problems) => {
  const mine = problems.filter(p => p.thing.kind === "rule" && p.thing.id === r.id);
  return { text: quote(r), sub: mine.length ? mine.map(p => p.text.replace(/ “.*$/, "")).join("; ") : "", state: mine.length ? "bad" : "ok", open: { kind: "rule", id: r.id } };
};
const prItem = p => ({ text: `${p.name}: ${p.title}`, sub: [p.state !== "open" && p.state, p.draft && "draft"].filter(Boolean).join(", "), state: "info", open: { url: p.url } });
const prUrl = (links, id) => (L.get(links, "pr", id) || {}).url || `https://github.com/${id.replace("#", "/pull/")}`;
// A code line's id, "repo|path:line" -> {repo, path, line}; a file's id, "repo|path" -> line 0.
function codeAt(id) {
  const bar = id.indexOf("|"), repo = id.slice(0, bar), rest = id.slice(bar + 1), m = rest.match(/^(.*):(\d+)$/);
  return m ? { repo, path: m[1], line: +m[2] } : { repo, path: rest, line: 0 };
}
const shaOf = (links, repo) => { const p = links.prs.find(p => p.repo === repo); return p ? p.sha : "HEAD"; };

// ---------- the kinds ----------
const KINDS = [
  { id: "change", name: "Change",
    find: (links, id) => links.source === id || !id ? { id: links.source } : null,
    title: (x, links) => `The change: ${plural(links.prs.length, "PR")} in ${plural(new Set(links.prs.map(p => p.repo)).size, "repository", "repositories")}`,
    owns: () => true,
    relations: [
      { id: "prs", name: "PRs", items: (x, links) => links.prs.map(prItem) },
      { id: "rules", name: "Rules it is about", items: (x, links, ps) => links.rules.filter(r => r.touched).map(r => ruleItem(r, links, ps)) },
      { id: "tests", name: "Tests it adds or edits", items: (x, links) => links.tests.filter(t => t.added).map(t => testItem(t, links)) },
      { id: "files", name: "Files it adds or edits", items: (x, links) => links.files.map(f => ({ text: `${L.short(f.repo)}: ${f.path}`, sub: f.kind, state: "info",
        open: { kind: "code", id: f.id } })) },
    ] },
  { id: "component", name: "Component",
    find: (links, id) => L.get(links, "component", id),
    title: c => `${c.title}: the spec file ${c.id}`,
    owns: (p, c, links) => (p.thing.kind === "rule" && (L.get(links, "rule", p.thing.id) || {}).component === c.id) || (p.thing.kind === "component" && p.thing.id === c.id)
      || (p.thing.kind === "test" && (L.get(links, "test", p.thing.id) || { rules: [] }).rules.some(id => (L.get(links, "rule", id) || {}).component === c.id)),
    relations: [
      { id: "rules", name: "Its rules", items: (c, links, ps) => c.rules.map(id => ruleItem(L.get(links, "rule", id), links, ps)) },
      { id: "libraries", name: "Libraries that have it", items: (c, links) => c.codebases.map(k => L.get(links, "codebase", k)).filter(Boolean).flatMap(cb => cb.langs.map(l => {
        const n = c.rules.filter(id => (L.get(links, "rule", id).code || {})[cb.key]).length;
        return { text: `${cb.lib} ${l}: code cites ${n} of ${plural(c.rules.length, "rule")}${cb.from === "main" ? " (from main)" : ""}`, state: n === c.rules.length ? "ok" : "warn",
          open: { kind: "library", id: L.libraryId(cb.lib, l) } };
      })) },
      { id: "tests", name: "Its tests", items: (c, links) => links.tests.filter(t => t.rules.some(id => (L.get(links, "rule", id) || {}).component === c.id)).map(t => testItem(t, links)) },
      { id: "bugs", name: "Known bugs", items: (c, links) => links.bugs.filter(b => b.tests.some(id => (L.get(links, "test", id) || { rules: [] }).rules.some(r => (L.get(links, "rule", r) || {}).component === c.id)))
        .map(b => ({ text: b.id, sub: Object.keys(b.langs).join(", "), state: "warn", open: { kind: "bug", id: b.id } })) },
    ] },
  { id: "rule", name: "Rule",
    find: (links, id) => L.get(links, "rule", id),
    title: r => `${r.level ? r.level + " rule" : "Rule"} in ${r.spec}#${r.section}: ${quote(r)}`,
    owns: (p, r) => p.thing.kind === "rule" && p.thing.id === r.id,
    relations: [
      // Each language at a glance: its code, and whether a test runs the rule in it. Missing pieces come first.
      { id: "langs", name: "In each language", items: (r, links) => {
        const c = L.get(links, "component", r.component) || { codebases: [] };
        const tests = r.tests.map(id => L.get(links, "test", id)).filter(Boolean);
        return [...new Set([...c.codebases, ...Object.keys(r.code)])].map(k => L.get(links, "codebase", k)).filter(Boolean).flatMap(cb => cb.langs.map(l => {
          const has = !!r.code[cb.key] || !!r.exceptions[cb.key], inReport = r.inReport.includes(cb.key);
          const ran = tests.filter(t => t.kind === "local" ? (t.langs || []).includes(l) : ["pass", "fail", "bug"].includes((t.results[l] || {}).state));
          const failed = ran.filter(t => t.kind !== "local" && (t.results[l] || {}).state === "fail");
          const run = links.runs[cb.lib] || {};
          const testWords = failed.length ? `${plural(failed.length, "test")} fail` : ran.length ? `${plural(ran.length, "test")} run it`
            : run.state === "ci" ? "CI running" : "no test runs it";
          const words = r.exceptions[cb.key] ? "an exception" : !inReport ? "its report reads another version of the spec" : `${has ? "code" : "no code"} · ${testWords}`;
          const state = r.exceptions[cb.key] || !inReport ? "none" : !has || failed.length ? "bad" : !ran.length ? (run.state === "ci" ? "ci" : "bad") : "ok";
          return { text: `${l}: ${words}`, state, open: { kind: "library", id: L.libraryId(cb.lib, l) } };
        }));
      } },
      { id: "code", name: "Code in each language", items: (r, links) => {
        const c = L.get(links, "component", r.component) || { codebases: [] };
        return [...new Set([...c.codebases, ...Object.keys(r.code)])].map(k => L.get(links, "codebase", k)).filter(Boolean).map(cb => {
          const at = (r.code[cb.key] || [])[0], name = L.codebaseName(cb);
          if (r.exceptions[cb.key]) return { text: `${name}: an exception: ${r.exceptions[cb.key][0].why || "no reason given"}`, state: "info" };
          if (!at) return { text: `${name}: no code cites it`, state: r.inReport.includes(cb.key) ? "bad" : "none",
            sub: r.inReport.includes(cb.key) ? "" : "its duvet report reads another version of this spec" };
          return { text: `${name}: ${fileName(at.path)} line ${at.line}${at.implied ? " (true by how the code is built)" : ""}`, state: "ok",
            sub: cb.from === "main" ? "from main" : "", open: code(at.repo, at.sha, at.path, at.line) };
        });
      } },
      { id: "tests", name: "Tests that check it", items: (r, links) => {
        const ts = r.tests.map(id => L.get(links, "test", id)).filter(Boolean);
        return ts.length ? ts.map(t => testItem(t, links)) : [{ text: "No test cites it", state: "bad" }];
      } },
      { id: "untested", name: "Lines and mutants no test catches under its code", items: (r, links) => findingsUnder(links, r).map(findingItem) },
    ] },
  { id: "test", name: "Test",
    find: (links, id) => L.get(links, "test", id),
    title: t => `${t.kind === "local" ? "Local test" : t.kind === "fuzz" ? "Fuzz test" : "Test server test"}: ${P.testName(t)}`,
    owns: (p, t) => p.thing.kind === "test" && p.thing.id === t.id,
    relations: [
      { id: "source", name: "Its code", items: t => t.path ? [{ text: `${fileName(t.path)} line ${t.line}`, sub: t.method && t.method !== t.name ? t.method : "", state: "info",
        open: code(t.repo, t.sha, t.path, t.line) }] : [{ text: "Its source wasn't found in commons", state: "none" }] },
      { id: "rules", name: "Rules it cites", items: (t, links, ps) => t.rules.length ? t.rules.map(id => ruleItem(L.get(links, "rule", id), links, ps))
        : [{ text: "It cites no rule", state: t.added ? "warn" : "none" }] },
      { id: "results", name: "Result in each language", items: (t, links) => resultItems(t, links) },
      { id: "lines", name: "Lines it runs in each language", items: (t, links) => {
        const run = links.runs[t.lib] || {};
        if (t.kind === "local") return [{ text: "Not measured for local tests", state: "none" }];
        return (run.langs || []).map(l => {
          const at = (t.lines || {})[l];
          if (!at) return { text: `${l}: not measured`, state: "none", sub: (links.measured[t.lib] || []).includes(l) ? "this test ran no measured line" : "this language's server writes no per-test coverage" };
          const files = Object.entries(at.files).filter(([, ls]) => ls.length);
          return { text: `${l}: ${plural(files.reduce((n, [, ls]) => n + ls.length, 0), "line")} in ${plural(files.length, "file")}`, state: "info",
            sub: files.slice(0, 3).map(([p]) => fileName(p)).join(", "), open: files[0] ? code(at.repo, at.sha, files[0][0], Math.min(...files[0][1])) : undefined };
        });
      } },
    ] },
  { id: "code", name: "Code",
    find: (links, id) => ({ id, ...codeAt(id) }),
    title: x => x.line ? `${x.path} line ${x.line}, in ${L.short(x.repo)}` : `${x.path}, in ${L.short(x.repo)}`,
    owns: (p, x) => p.file === x.path && (!x.line || (p.line <= x.line && x.line <= (p.end || p.line))),
    relations: [
      { id: "open", name: "The code", items: (x, links) => [{ text: x.line ? `Open ${fileName(x.path)} at line ${x.line}` : `Open ${fileName(x.path)}`, state: "info",
        open: code(x.repo, shaOf(links, x.repo), x.path, x.line || 1) }] },
      { id: "change", name: "What the change does to it", items: (x, links) => links.files.filter(f => f.repo === x.repo && f.path === x.path).map(f => ({
        text: `${L.short(f.pr)} ${f.status === "added" ? "adds this file" : `edits ${plural((f.lines || []).length, "line")}`}`, sub: x.line ? (L.changedAt(f, x.line) ? "including this line" : "not this line") : "",
        state: "info", open: { url: `${prUrl(links, f.pr)}/files` } })) },
      { id: "tests", name: "Tests that run it", items: (x, links) => {
        if (!x.line) return [];
        const on = links.testsOnLine[L.lineId(x.repo, x.path, x.line)] || [];
        if (!on.length) return [{ text: Object.values(links.measured).flat().length ? "No test server test runs it, or it isn't measured" : "Not measured", state: "none" }];
        return on.map(o => ({ ...testItem(L.get(links, "test", o.test), links), sub: `in ${o.lang}` }));
      } },
      { id: "rules", name: "The rule it is for", items: (x, links, ps) => rulesAt(links, x.repo, x.path, x.line).map(o => ruleItem(o.rule, links, ps)) },
      { id: "findings", name: "Mutants and lines no test catches", items: (x, links) => links.findings.filter(f => f.repo === x.repo && f.file === x.path && (!x.line || f.line === x.line)
        && /^(line-not-run|mutant)/.test(f.kind)).map(findingItem) },
    ] },
  { id: "bug", name: "Known bug",
    find: (links, id) => L.get(links, "bug", id),
    title: b => `Known bug ${b.id}${b.description ? `: ${P.cut(b.description, 160)}` : ""}`,
    owns: (p, b) => p.thing.kind === "bug" && p.thing.id === b.id,
    relations: [
      { id: "langs", name: "Languages", items: b => Object.entries(b.langs).map(([l, ids]) => ({ text: `${l}: skips ${plural(ids.length, "test")}`, state: "warn",
        open: { kind: "library", id: L.libraryId(b.lib, l) } })) },
      { id: "tests", name: "Tests it skips", items: (b, links) => b.tests.map(id => testItem(L.get(links, "test", id), links)) },
      { id: "code", name: "Where it is declared", items: (b, links) => (b.configs || []).map(c => ({ text: `${c.lang}: ${c.path}`, sub: L.short(c.repo), state: "info",
        open: code(c.repo, shaOf(links, c.repo), c.path, 1) })) },
      { id: "prs", name: "PRs that add or fix it", items: (b, links) => [...b.added.map(a => ({ ...a, words: "adds it" })), ...b.removed.map(a => ({ ...a, words: "fixes it" }))]
        .map(a => ({ text: `${L.short(a.pr)} ${a.words} in ${a.lang}`, state: a.words === "fixes it" ? "ok" : "info", open: { url: prUrl(links, a.pr) } })) },
    ] },
  { id: "library", name: "Library",
    find: (links, id) => L.get(links, "library", id) || (() => { const [lib, lang] = id.split("|"); return lib && lang ? { id, lib, lang, from: "main" } : null; })(),
    title: x => `${x.lib} in ${x.lang}${x.from === "main" ? " (from main)" : x.pr ? `, from ${L.short(x.pr)}` : ""}`,
    owns: (p, x, links) => p.langs.includes(x.lang) && (!p.codebase || (L.get(links, "codebase", p.codebase) || {}).lib === x.lib),
    relations: [
      { id: "components", name: "Components and their rules", items: (x, links) => {
        const cb = L.codebaseOf(links, x.lib, x.lang);
        if (!cb) return [{ text: "No duvet report", state: "none" }];
        if (cb.state !== "done") return [{ text: cb.state === "ci" ? "CI running" : `No duvet report: ${cb.why || "none yet"}`, state: cb.state === "ci" ? "ci" : "none" }];
        return links.components.filter(c => c.mine || c.codebases.includes(cb.key)).filter(c => c.codebases.includes(cb.key)).map(c => {
          const rs = c.rules.map(id => L.get(links, "rule", id)).filter(r => r.inReport.includes(cb.key));
          const coded = rs.filter(r => r.code[cb.key] || r.exceptions[cb.key]).length;
          const tested = rs.filter(r => r.tests.some(id => { const t = L.get(links, "test", id); return t.kind === "local" ? (r.local[cb.key] || []).length : ["pass", "fail", "bug"].includes((t.results[x.lang] || {}).state); })).length;
          return { text: c.title, sub: `code cites ${coded} of ${rs.length} rules · tests check ${tested}`, state: coded === rs.length && tested === rs.length ? "ok" : c.mine ? "warn" : "info",
            open: { kind: "component", id: c.id } };
        }).sort((a, b) => (a.state === "ok") - (b.state === "ok"));
      } },
      { id: "results", name: "Test server results", items: (x, links) => {
        const run = links.runs[x.lib];
        if (!run) return [{ text: "No test server", state: "none" }];
        if (run.state !== "done") return [{ text: run.state === "ci" ? "CI running" : `No run: ${run.why || "none yet"}`, state: run.state === "ci" ? "ci" : "none" }];
        const by = { pass: 0, fail: 0, bug: 0, unsupported: 0, skip: 0 };
        for (const t of links.tests.filter(t => t.lib === x.lib)) { const r = t.results[x.lang]; if (r) by[r.state]++; }
        return [{ text: `${by.pass} tests pass, ${by.fail} fail, ${by.bug} skipped for known bugs, ${by.unsupported} not supported`, state: by.fail ? "bad" : by.bug ? "warn" : "ok",
          url: run.url }];
      } },
      { id: "failing", name: "Tests that fail", items: (x, links) => links.tests.filter(t => t.lib === x.lib && (t.results[x.lang] || {}).state === "fail").map(t => testItem(t, links)) },
      { id: "bugs", name: "Known bugs", items: (x, links) => links.bugs.filter(b => b.lib === x.lib && b.langs[x.lang]).map(b => ({ text: b.id, sub: `skips ${plural(b.langs[x.lang].length, "test")}`,
        state: "warn", open: { kind: "bug", id: b.id } })) },
      { id: "coverage", name: "Lines the change adds that no test runs", items: (x, links) => links.findings.filter(f => f.lib === x.lib && f.lang === x.lang && f.kind === "line-not-run").map(findingItem) },
    ] },
];
const KIND = Object.fromEntries(KINDS.map(k => [k.id, k]));

// One thing, ready to draw: {kind, id, name, title, problems, lines, sections}. lines are the problems as
// the change view reads them (problems.js linesOf), and each section is {id, name, items, bad}, with the
// items that need a look first. null when the links have no such thing.
function viewOf(links, problems, kind, id) {
  const k = KIND[kind];
  const x = k && k.find(links, id);
  if (!x) return null;
  const mine = problems.filter(p => k.owns(p, x, links));
  const rank = { bad: 0, warn: 1, ci: 2, info: 3, ok: 4, none: 5 };
  const sections = k.relations.map(r => {
    const items = (r.items(x, links, problems) || []).filter(Boolean).sort((a, b) => rank[a.state] - rank[b.state]);
    return { id: r.id, name: r.name, items, bad: items.filter(i => ["bad", "warn", "ci"].includes(i.state)).length };
  });
  return { kind, id, name: k.name, title: k.title(x, links), problems: mine, lines: P.linesOf(mine, links), sections, thing: x };
}

const api = { KINDS, KIND, viewOf, rulesAt, codeAt, summaryOf, testItem };
if (node) module.exports = api;
else window.ChangeThings = api;
})();
