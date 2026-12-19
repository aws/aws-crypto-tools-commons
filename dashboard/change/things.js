// dashboard/change/things.js: the kinds of things a reader can open, what each is related to, and the two views'
// models, which the web page (view.js) and Kiro (the extension's thing.js) only draw.
// Lucas calls each kind an index: a small piece of information that leads to everything related to it.
// To add a kind, add one entry to KINDS; to add a relation, add one entry to a kind's relations.
// The view of one thing is the same for every kind: what it is, its problems, then one section per relation.
// The change view's folds are the change kind's relations, so a relation added there is a new fold.
//
// A kind is {id, name, kindName, list, key, find, title, quote, within, relations}:
//   list, key  the list in the links that holds things of the kind, and the field that is their id; find(links, id)
//              is used instead for a kind that isn't one list, like a line of code
//   title      its first line, which says what it is; quote is a rule's text, on a line of its own; kindName(x),
//              when given, names the kind above the title in place of name, like "Local test"
//   within     whether a problem is the thing's: on it, or on something inside it, like a rule of a component
//   relations  [{id, name, fold, when, label, items}]: items(x, links, problems) answers the related things, each
//              {text, sub, state, open, children}. state is "bad", "warn", "ci" (CI is still running), "ok",
//              "none" (not measured) or "info" (a fact, neither good nor bad). open is what a click opens:
//              {kind, id} for another thing, {code: {repo, sha, path, line}}, or {url}. children nest items, like
//              a PR's folders and files. fold is "look" (the items that need a look show, and the rest fold) or
//              "all". when(x, links) says whether the relation applies, and label(items, x, links) names its fold.
(() => {
"use strict";
const node = typeof module !== "undefined";
const L = node ? require("./links.js") : window.ChangeLinks;
const P = node ? require("./problems.js") : window.ChangeProblems;
const C = node ? require("../checks.js") : window.Checks;

const fileName = p => String(p).split("/").pop();
const { plural, andList } = P;
const quote = r => `“${P.cut(P.quoteOf(r.quote), 110)}”`;
const code = (repo, sha, path, line) => ({ code: { repo, sha, path, line } });
const LOOK = new Set(["bad", "warn", "ci"]);

// ---------- results ----------
// A test's result in one language, in words and a state.
function resultOf(t, l) {
  const r = t.results[l];
  if (!r) return { words: "not run", state: "none" };
  const bugs = Object.entries(r.bugRuns || {}).map(([id, n]) => `${plural(n, "run")} skipped for ${id}`);
  if (r.state === "fail") return { words: `fails in ${plural(r.fail, "run")}`, state: "bad" };
  if (r.state === "pass") return { words: `passes${r.pass > 1 ? ` (${plural(r.pass, "run")})` : ""}${bugs.length ? `, ${bugs.join(", ")}` : ""}`, state: "ok" };
  if (r.state === "bug") return { words: `skipped for ${andList(r.bugs)}`, state: "warn", bug: r.bugs[0] };
  if (r.state === "unsupported") return { words: "not supported", state: "warn" };
  return { words: `skipped${r.why && r.why.length ? `: ${P.cut(r.why[0], 80)}` : ""}`, state: "warn" };
}
// The results of a test in each language, one item per language.
function resultItems(t, links) {
  const run = links.runs[t.lib] || {};
  if (t.kind === "local") return (t.langs || []).map(l => ({ text: `${l}: a local test, which only ${l}'s own CI runs`, state: "info", open: code(t.repo, t.sha, t.path, t.line) }));
  if (run.state && run.state !== "done") return [{ text: run.state === "ci" ? "CI is still running" : `No results: ${run.why || "no run yet"}`, state: run.state === "ci" ? "ci" : "none" }];
  if (t.unitTest) { const x = resultOf(t, "commons"); return [{ text: `Unit test, with no test server: ${x.words}`, state: x.state }]; }
  const langs = [...new Set([...(run.langs || []), ...Object.keys(t.results)])].filter(l => l !== "commons").sort();
  return langs.map(l => { const x = resultOf(t, l); return { text: `${l}: ${x.words}`, state: x.state, sub: (t.results[l] || {}).message ? P.cut(t.results[l].message, 200) : "",
    open: x.bug ? { kind: "bug", id: x.bug } : undefined }; });
}
// "passes in rust; not supported in go, java" for a test.
function summaryOf(t) {
  if (t.unitTest) return `unit test, ${resultOf(t, "commons").words}`;
  const by = {};
  for (const l of Object.keys(t.results)) (by[P.STATE_WORDS[t.results[l].state]] ??= []).push(l);
  return Object.entries(by).map(([w, ls]) => `${w} in ${ls.sort().join(", ")}`).join("; ") || "not run yet";
}
// A test as one item. It needs a look when it fails, runs in no language, or cites no rule, as problems.js says.
function testItem(t, links) {
  const rs = Object.values(t.results), run = links.runs[t.lib] || {};
  const fail = rs.some(r => r.state === "fail"), nowhere = t.kind !== "local" && rs.length && !rs.some(r => r.ran) && !P.byContract(t);
  const noRule = P.citesNoRule(t);
  const words = t.kind === "local" ? `a local ${(t.langs || []).join(", ")} test` : run.state === "ci" ? "CI is still running" : summaryOf(t);
  return { text: P.testName(t), sub: [noRule && "cites no rule", nowhere && "runs in no language", words].filter(Boolean).join(" · "),
    state: fail || nowhere ? "bad" : noRule ? "warn" : run.state === "ci" ? "ci" : rs.some(r => r.ran) || t.kind === "local" ? "ok" : "none",
    open: { kind: "test", id: t.id } };
}

// ---------- each language's code of a rule or a component ----------
// The duvet reports that a component's library reads: every report of a library whose spec folders hold the
// component, and every report that reads its spec.
function codebasesOf(links, component) {
  const folder = component.split("/")[0], c = L.get(links, "component", component) || { readers: [] };
  return links.codebases.filter(cb => c.readers.includes(cb.key) || (C.LIBRARY[cb.lib] || { specs: [] }).specs.includes(folder));
}
// One report's row for a rule: whether its annotations cite the rule, and how the rule's tests do in its languages.
function ruleRow(r, cb, links) {
  const name = L.codebaseName(cb), edits = cb.langs.some(l => links.edited.has(L.libraryId(cb.lib, l)));
  const tail = cb.from === "main" ? " (from main)" : "";
  if (cb.state !== "done") return { text: `${name}: not measured: ${cb.state === "ci" ? "CI is still running" : `no duvet report${cb.why ? `, ${cb.why}` : ""}`}`, state: cb.state === "ci" ? "ci" : "none" };
  if (!r.inReport.includes(cb.key)) return { text: `${name}: its duvet report doesn't read this spec`, state: edits ? "bad" : "none" };
  if (!P.hasComponent(links, cb, r.component)) return { text: `${name}: no annotation cites any rule of this spec, and none of its tests runs there`, state: "info",
    open: { kind: "library", id: L.libraryId(cb.lib, cb.langs[0]) } };
  const at = (r.code[cb.key] || [])[0];
  const cited = r.exceptions[cb.key] ? `an exception: ${P.cut(r.exceptions[cb.key][0].why || "no reason given", 80)}` : at ? `annotation at ${fileName(at.path)} line ${at.line}` : "no annotation cites it";
  const tests = r.tests.map(id => L.get(links, "test", id)).filter(Boolean);
  // Each language's tests in one of these ways, with its words and its state.
  const WAYS = { local: ["a local test cites it", "ok"], fail: ["a test fails", "bad"], bug: ["its tests skip for a known bug", "warn"],
    unsupported: ["its tests aren't supported", "warn"], none: ["no test runs it", "bad"] };
  const by = {};
  for (const l of cb.langs) {
    const ran = tests.filter(t => (t.results[l] || {}).ran);
    const way = tests.some(t => t.kind === "local" && (t.langs || []).includes(l)) ? "local" : ran.some(t => t.results[l].state === "fail") ? "fail"
      : ran.length ? `ran:${ran.length}` : tests.some(t => (t.results[l] || {}).state === "bug") ? "bug"
      : tests.some(t => (t.results[l] || {}).state === "unsupported") ? "unsupported" : "none";
    (by[way] ??= []).push(l);
  }
  const wordsOf = way => WAYS[way] ? WAYS[way][0] : `${plural(+way.split(":")[1], "test")} ${way === "ran:1" ? "runs" : "run"} it`;
  const entries = Object.entries(by);
  const testWords = entries.length === 1 ? wordsOf(entries[0][0]) : entries.map(([w, ls]) => `${wordsOf(w)} in ${ls.join(", ")}`).join("; ");
  const states = entries.map(([w]) => WAYS[w] ? WAYS[w][1] : "ok");
  const bad = (!at && !r.exceptions[cb.key]) || states.includes("bad");
  const warn = states.includes("warn");
  return { text: `${name}: ${cited} · ${testWords}${tail}`, state: r.exceptions[cb.key] ? "info" : bad ? "bad" : warn ? "warn" : "ok",
    open: at ? code(at.repo, at.sha, at.path, at.line) : { kind: "library", id: L.libraryId(cb.lib, cb.langs[0]) } };
}
// The rule a line of code is for: the rule whose annotation is nearest above it in the same file. An annotation sits
// just above the code it cites, so past RULE_REACH lines below it a line is taken to be in other code, for no rule.
const RULE_REACH = 40;
function rulesAt(links, repo, path, line) {
  const out = [];
  for (const r of links.rules) for (const [key, list] of Object.entries(r.code)) for (const a of list) {
    if (a.repo !== repo || a.path !== path || (line && (a.line > line || line - a.line > RULE_REACH))) continue;
    out.push({ rule: r, at: a, key, d: line ? line - a.line : 0 });
  }
  const best = line ? out.filter(x => x.d === Math.min(...out.map(y => y.d))) : out;
  return [...new Map(best.map(x => [x.rule.id, x])).values()];
}
// The findings of the change's CI on lines that a rule's annotations are nearest above.
const findingsUnder = (links, r) => links.findings.filter(f => f.file && /^(line-not-run|mutant)/.test(f.kind) && rulesAt(links, f.repo, f.file, f.line).some(x => x.rule.id === r.id));
const findingItem = f => ({ text: f.kind === "line-not-run" ? `No test runs ${fileName(f.file)} line ${f.line}${f.end_line && f.end_line !== f.line ? `–${f.end_line}` : ""}`
  : `No test catches \`${((f.evidence || {}).mutant || {}).description || f.what}\` at ${fileName(f.file)} line ${f.line}`, state: "bad", open: { kind: "code", id: L.lineId(f.repo, f.file, f.line) } });
// A rule as one item, with its own problems' words under it.
const ruleItem = (r, problems) => {
  const mine = problems.filter(p => p.thing.kind === "rule" && p.thing.id === r.id);
  return { text: quote(r), sub: [`${r.spec.split("/").pop()}#${r.section}`, ...mine.map(P.shortOf)].join(" · "),
    state: mine.some(p => P.KIND[p.kind].severity === "bad") ? "bad" : mine.length ? "warn" : r.touched ? "ok" : "info", open: { kind: "rule", id: r.id } };
};
const prUrl = (links, id) => (L.get(links, "pr", id) || {}).url || `https://github.com/${id.replace("#", "/pull/")}`;
// A code line's id, "repo|path:line" -> {repo, path, line}; a file's id, "repo|path" -> line 0.
function codeAt(id) {
  const bar = id.indexOf("|"), repo = id.slice(0, bar), rest = id.slice(bar + 1), m = rest.match(/^(.*):(\d+)$/);
  return m ? { repo, path: m[1], line: +m[2] } : { repo, path: rest, line: 0 };
}
const shaOf = (links, repo) => { const p = links.prs.find(p => p.repo === repo); return p ? p.sha : "HEAD"; };
// Whether a file is code that tests can run: library code, tests, or a test server's code.
const isCode = path => /\.(rs|java|kt|py|js|mjs|ts|go|cs|c|h|cc|cpp|hpp|dfy)$/.test(path);
// A language's own CI runs its tests, so a line's tests are measured in the languages whose server wrote per-test coverage.
function lineTests(x, links) {
  if (!x.line) return [];
  const on = links.testsOnLine[L.lineId(x.repo, x.path, x.line)] || [];
  const lib = (links.libraries.find(l => l.repo === x.repo && C.ownsFile(C.implementationOf(l.lib, l.lang) || {}, x.path)) || {}).lib;
  const langs = lib ? links.libraries.filter(l => l.lib === lib && l.repo === x.repo).map(l => l.lang) : [];
  const items = on.map(o => ({ ...testItem(L.get(links, "test", o.test), links), sub: `in ${o.lang}` }));
  for (const l of langs) if (!on.some(o => o.lang === l))
    items.push((links.measured[lib] || []).includes(l) ? { text: `${l}: no test server test runs it`, state: "bad" } : { text: `${l}: not measured`, state: "none" });
  return items.length ? items : [{ text: "Not measured", state: "none" }];
}
// The PRs of the change, each with its checks: GitHub's required checks first, then the failed ones that aren't.
const prItem = p => {
  const ci = p.ci || {}, other = (ci.failed || []).filter(c => !c.required);
  return { text: `${p.name}: ${p.title}`, state: "info", open: { url: p.url },
    sub: [p.state !== "open" && p.state, p.draft && "draft", p.waitsOn && `waits on ${L.prName(p.waitsOn)}`, other.length && `${plural(other.length, "check")} that ${other.length === 1 ? "isn't" : "aren't"} required failed`].filter(Boolean).join(" · "),
    children: other.length ? other.map(c => ({ text: c.name, sub: "failed, not required", state: "info", open: { url: c.url || `${p.url}/checks` } })) : undefined };
};

// ---------- the kinds ----------
const KINDS = [
  { id: "change", name: "Change",
    find: (links, id) => links.source === id || !id ? { id: links.source } : null,
    title: (x, links) => `The change: ${plural(links.prs.length, "PR")} in ${plural(new Set(links.prs.map(p => p.repo)).size, "repository", "repositories")}`,
    within: () => true,
    relations: [
      { id: "prs", name: "PRs", fold: "all", label: items => `${plural(items.length, "PR")} in this change`, items: (x, links) => links.prs.map(p => ({ ...prItem(p), open: { kind: "pr", id: p.id } })) },
      { id: "files", name: "Files", fold: "all", items: (x, links, ps) => filesTree(links, ps),
        label: (items, x, links) => { const specs = links.files.filter(f => f.kind === "spec").length;
          return `Files: ${links.files.length} in ${plural(new Set(links.files.map(f => f.repo)).size, "repository", "repositories")} · ${specs ? `${plural(specs, "spec file")}` : "no spec text changed"}`; } },
      { id: "components", name: "Components", fold: "all", label: items => `Components: ${items.length}`,
        items: (x, links) => links.components.filter(c => c.mine).map(c => ({ text: c.title, sub: c.id, state: "info", open: { kind: "component", id: c.id } })) },
      { id: "rules", name: "Rules", fold: "all", label: items => `Rules its tests or code cite: ${items.length}`,
        items: (x, links, ps) => links.rules.filter(r => r.touched).map(r => ruleItem(r, ps)) },
      { id: "tests", name: "Tests", fold: "all", label: items => `Tests it adds or edits: ${items.length}`,
        items: (x, links) => links.tests.filter(t => t.added).map(t => testItem(t, links)) },
      { id: "libraries", name: "Libraries", fold: "all", label: items => `Libraries: ${items.length}`,
        items: (x, links) => links.libraries.map(l => ({ text: `${l.lib} ${l.lang}`, state: "info", open: { kind: "library", id: l.id },
          sub: [l.from === "main" ? "from main" : L.short(l.pr || ""), l.edited && "the change edits its code"].filter(Boolean).join(" · ") })) },
    ] },
  { id: "component", name: "Component", list: "components",
    title: c => `${c.title}: the spec file ${c.id}`,
    within: (p, c, links) => p.fields.component === c.id || (p.thing.kind === "component" && p.thing.id === c.id)
      || (p.thing.kind === "rule" && (L.get(links, "rule", p.thing.id) || {}).component === c.id)
      || (p.thing.kind === "test" && (L.get(links, "test", p.thing.id) || { rules: [] }).rules.some(id => (L.get(links, "rule", id) || {}).component === c.id)),
    relations: [
      { id: "langs", name: "In each language", items: (c, links) => codebasesOf(links, c.id).map(cb => {
        const name = L.codebaseName(cb);
        if (cb.state !== "done") return { text: `${name}: not measured: no duvet report`, state: "none" };
        if (!c.readers.includes(cb.key)) return { text: `${name}: its duvet report doesn't read this spec`, state: cb.langs.some(l => links.edited.has(L.libraryId(cb.lib, l))) ? "bad" : "none",
          open: { kind: "library", id: L.libraryId(cb.lib, cb.langs[0]) } };
        const rs = c.rules.map(id => L.get(links, "rule", id)).filter(r => r.inReport.includes(cb.key));
        const cited = rs.filter(r => r.code[cb.key] || r.exceptions[cb.key]).length;
        const ran = rs.filter(r => r.tests.some(id => { const t = L.get(links, "test", id); return t.kind === "local" ? (r.local[cb.key] || []).length : cb.langs.some(l => (t.results[l] || {}).ran); })).length;
        return { text: `${name}: annotations cite ${cited} of ${plural(rs.length, "rule")} · tests run ${ran}`, state: cited === rs.length && ran === rs.length ? "ok" : "info",
          open: { kind: "library", id: L.libraryId(cb.lib, cb.langs[0]) } };
      }) },
      { id: "rules", name: "Its rules", items: (c, links, ps) => c.rules.map(id => ruleItem(L.get(links, "rule", id), ps)) },
      { id: "tests", name: "Its tests", items: (c, links) => links.tests.filter(t => t.rules.some(id => (L.get(links, "rule", id) || {}).component === c.id)).map(t => testItem(t, links)) },
      { id: "bugs", name: "Known bugs", items: (c, links) => links.bugs.filter(b => b.tests.some(id => (L.get(links, "test", id) || { rules: [] }).rules.some(r => (L.get(links, "rule", r) || {}).component === c.id)))
        .map(b => ({ text: b.id, sub: Object.keys(b.langs).join(", "), state: "warn", open: { kind: "bug", id: b.id } })) },
    ] },
  { id: "rule", name: "Rule", list: "rules",
    title: r => `${r.level ? `${r.level} rule` : "Rule"} in ${r.spec}#${r.section}`, quote: r => quote(r),
    within: (p, r) => p.thing.kind === "rule" && p.thing.id === r.id,
    relations: [
      { id: "langs", name: "In each language", items: (r, links) => codebasesOf(links, r.component).map(cb => ruleRow(r, cb, links)) },
      { id: "tests", name: "Tests that cite it", items: (r, links) => { const ts = r.tests.map(id => L.get(links, "test", id)).filter(Boolean);
        return ts.length ? ts.map(t => testItem(t, links)) : [{ text: "No test cites it", state: r.touched ? "bad" : "info" }]; } },
      { id: "untested", name: "Lines and mutants no test catches under its annotations", items: (r, links) => findingsUnder(links, r).map(findingItem) },
    ] },
  { id: "test", name: "Test", list: "tests",
    kindName: t => t.kind === "local" ? "Local test" : t.kind === "fuzz" ? "Fuzz test" : t.unitTest ? "Unit test" : "Test server test",
    title: t => P.testName(t),
    within: (p, t) => p.thing.kind === "test" && p.thing.id === t.id,
    relations: [
      { id: "source", name: "Its code", items: t => t.path ? [{ text: `${fileName(t.path)} line ${t.line}`, sub: t.methods > 1 ? `${t.methods} methods: ${P.cut(t.method, 120)}` : t.method, state: "info",
        open: code(t.repo, t.sha, t.path, t.line) }] : [{ text: "Its source wasn't found in commons", state: "none" }] },
      { id: "rules", name: "Rules it cites", items: (t, links, ps) => t.rules.length ? t.rules.map(id => ruleItem(L.get(links, "rule", id), ps))
        : [{ text: "It cites no rule", state: t.added ? "warn" : "info" }] },
      { id: "results", name: "Result in each language", items: (t, links) => resultItems(t, links) },
      { id: "lines", name: "Lines it runs in each language", when: t => t.kind !== "local" && !t.unitTest, items: (t, links) => (links.runs[t.lib] || { langs: [] }).langs.map(l => {
        const at = (t.lines || {})[l];
        if (!at) return { text: `${l}: not measured`, state: "none", sub: (links.measured[t.lib] || []).includes(l) ? "this test ran no measured line" : "this language's server writes no per-test coverage" };
        const files = Object.entries(at.files).filter(([, ls]) => ls.length);
        return { text: `${l}: ${plural(files.reduce((n, [, ls]) => n + ls.length, 0), "line")} in ${plural(files.length, "file")}`, state: "info",
          sub: files.slice(0, 3).map(([p]) => fileName(p)).join(", "), open: files[0] ? code(at.repo, at.sha, files[0][0], Math.min(...files[0][1])) : undefined };
      }) },
    ] },
  { id: "code", name: "Code",
    find: (links, id) => ({ id, ...codeAt(id) }),
    title: x => x.line ? `${x.path} line ${x.line}, in ${L.short(x.repo)}` : `${x.path}, in ${L.short(x.repo)}`,
    within: (p, x, links) => p.file === x.path && (!p.pr || (L.get(links, "pr", p.pr) || {}).repo === x.repo) && (!x.line || (p.line <= x.line && x.line <= (p.end || p.line))),
    relations: [
      { id: "open", name: "The code", items: (x, links) => [{ text: x.line ? `Open ${fileName(x.path)} at line ${x.line}` : `Open ${fileName(x.path)}`, state: "info",
        open: code(x.repo, shaOf(links, x.repo), x.path, x.line || 1) }] },
      { id: "change", name: "What the change does to it", items: (x, links) => links.files.filter(f => f.repo === x.repo && f.path === x.path).map(f => ({
        text: `${L.short(f.pr)} ${f.status === "added" ? "adds this file" : `edits ${plural((f.lines || []).length, "line")}`}`, sub: x.line ? (L.changedAt(f, x.line) ? "including this line" : "not this line") : "",
        state: "info", open: { url: `${prUrl(links, f.pr)}/files` } })) },
      { id: "tests", name: "Tests that run it", when: x => isCode(x.path) && !!x.line, items: (x, links) => lineTests(x, links) },
      { id: "rules", name: "The rule it is for", when: x => isCode(x.path), items: (x, links, ps) => rulesAt(links, x.repo, x.path, x.line).map(o => ruleItem(o.rule, ps)) },
      { id: "findings", name: "Mutants and lines no test catches", when: x => isCode(x.path), items: (x, links) => links.findings.filter(f => f.repo === x.repo && f.file === x.path && (!x.line || f.line === x.line)
        && /^(line-not-run|mutant)/.test(f.kind)).map(findingItem) },
    ] },
  { id: "bug", name: "Known bug", list: "bugs",
    title: b => `Known bug ${b.id}${b.description ? `: ${P.cut(b.description, 160)}` : ""}`,
    within: (p, b) => p.thing.kind === "bug" && p.thing.id === b.id,
    relations: [
      { id: "langs", name: "Languages", items: b => Object.entries(b.langs).map(([l, ids]) => ({ text: `${l}: skips runs of ${plural(ids.length, "test")}`, state: "warn",
        open: { kind: "library", id: L.libraryId(b.lib, l) } })) },
      { id: "tests", name: "Tests it skips", items: (b, links) => b.tests.map(id => testItem(L.get(links, "test", id), links)) },
      { id: "code", name: "Where it is declared", items: (b, links) => b.configs.map(c => ({ text: `${c.lang}: ${c.path}`, sub: L.short(c.repo), state: "info",
        open: code(c.repo, shaOf(links, c.repo), c.path, 1) })) },
      { id: "prs", name: "PRs that add or fix it", items: (b, links) => [...b.added.map(a => ({ ...a, words: "adds it" })), ...b.removed.map(a => ({ ...a, words: "fixes it" }))]
        .map(a => ({ text: `${L.short(a.pr)} ${a.words} in ${a.lang}`, state: a.words === "fixes it" ? "ok" : "info", open: { url: prUrl(links, a.pr) } })) },
    ] },
  { id: "library", name: "Library",
    find: (links, id) => L.get(links, "library", id) || (() => { const [lib, lang] = id.split("|"); return lib && lang ? { id, lib, lang, from: "main", codebase: (L.codebaseOf(links, lib, lang) || {}).key || null } : null; })(),
    title: x => `${x.lib} in ${x.lang}${x.from === "main" ? " (from main)" : x.pr ? `, from ${L.short(x.pr)}` : ""}`,
    within: (p, x) => p.lib === x.lib && p.langs.includes(x.lang),
    relations: [
      { id: "components", name: "Components and their rules", items: (x, links) => {
        const cb = L.get(links, "codebase", x.codebase);
        if (!cb) return [{ text: "No duvet report", state: "none" }];
        if (cb.state !== "done") return [{ text: cb.state === "ci" ? "CI is still running" : `No duvet report: ${cb.why || "none yet"}`, state: cb.state === "ci" ? "ci" : "none" }];
        return links.components.filter(c => c.mine || c.codebases.includes(cb.key)).map(c => {
          if (!c.readers.includes(cb.key)) return { text: c.title, sub: "its duvet report doesn't read this spec", state: x.edited ? "bad" : "none", open: { kind: "component", id: c.id } };
          const rs = c.rules.map(id => L.get(links, "rule", id)).filter(r => r.inReport.includes(cb.key));
          const cited = rs.filter(r => r.code[cb.key] || r.exceptions[cb.key]).length;
          const ran = rs.filter(r => r.tests.some(id => { const t = L.get(links, "test", id); return t.kind === "local" ? (r.local[cb.key] || []).length : (t.results[x.lang] || {}).ran; })).length;
          return { text: c.title, sub: `annotations cite ${cited} of ${plural(rs.length, "rule")} · tests run ${ran}`, state: c.mine ? (cited === rs.length && ran === rs.length ? "ok" : "warn") : "info",
            open: { kind: "component", id: c.id } };
        });
      } },
      { id: "results", name: "Test server results", items: (x, links) => {
        const run = links.runs[x.lib];
        if (!run) return [{ text: "No test server", state: "info" }];
        if (run.state !== "done") return [{ text: run.state === "ci" ? "CI is still running" : `No run: ${run.why || "none yet"}`, state: run.state === "ci" ? "ci" : "none" }];
        const by = { pass: 0, fail: 0, bug: 0, unsupported: 0, skip: 0 };
        for (const t of links.tests.filter(t => t.lib === x.lib)) { const r = t.results[x.lang]; if (r) by[r.state] += t.methods; }
        const words = [[by.pass, "pass"], [by.fail, "fail"], [by.bug, "skipped for known bugs"], [by.unsupported, "not supported"], [by.skip, "skipped"]].filter(([n]) => n);
        return [{ text: words.map(([n, w]) => `${n} ${w}`).join(", ") || "no test ran", state: by.fail ? "bad" : "info", open: run.url ? { url: run.url } : undefined,
          sub: (run.from || {})[x.lang] ? `built from ${run.from[x.lang]}` : "" }];
      } },
      { id: "failing", name: "Tests that fail", items: (x, links) => links.tests.filter(t => t.lib === x.lib && (t.results[x.lang] || {}).state === "fail").map(t => testItem(t, links)) },
      { id: "bugs", name: "Known bugs", items: (x, links) => links.bugs.filter(b => b.lib === x.lib && b.langs[x.lang]).map(b => ({ text: b.id, sub: `skips runs of ${plural(b.langs[x.lang].length, "test")}`,
        state: "warn", open: { kind: "bug", id: b.id } })) },
      { id: "coverage", name: "Lines the change adds that no test runs", items: (x, links) => links.findings.filter(f => f.lib === x.lib && f.lang === x.lang && f.kind === "line-not-run").map(findingItem) },
      { id: "unmeasured", name: "Not measured", items: (x, links) => links.unmeasured.filter(u => u.lib === x.lib && (!u.lang || u.lang.split(", ").includes(x.lang)))
        .map(u => ({ text: P.unmeasuredWords(u, links), state: "none", open: { kind: "unmeasured", id: u.id } })) },
    ] },
  { id: "pr", name: "PR", list: "prs",
    title: p => `${p.name}: ${p.title}`,
    within: (q, p) => q.pr === p.id,
    relations: [
      { id: "github", name: "On GitHub", items: p => [{ text: `Open ${p.name} on GitHub`, state: "info", open: { url: p.url } }] },
      { id: "checks", name: "Its checks", items: p => {
        const ci = p.ci || {};
        if (ci.error) return [{ text: `Couldn't read its checks: ${ci.error}`, state: "none", open: { url: `${p.url}/checks` } }];
        const required = (ci.required || []).map(c => ({ text: c.name, sub: `required · ${c.conclusion.toLowerCase()}`, state: c.conclusion === "SUCCESS" ? "ok" : c.conclusion === "RUNNING" ? "ci" : "bad", open: { url: c.url || `${p.url}/checks` } }));
        const other = (ci.failed || []).filter(c => !c.required).map(c => ({ text: c.name, sub: "failed, not required", state: "info", open: { url: c.url || `${p.url}/checks` } }));
        return [...required, ...other, ...(!required.length ? [{ text: "GitHub requires no check on this PR's base branch", state: "info" }] : [])];
      } },
      { id: "files", name: "Files it adds or edits", items: (p, links, ps) => (filesTree({ ...links, prs: [p] }, ps)[0] || { children: [] }).children },
    ] },
  { id: "unmeasured", name: "Not measured", list: "unmeasured",
    title: u => `Not measured: ${u.kind === "findings" ? `${L.short(u.pr)}'s lines no test runs and mutants` : `${u.lib} ${u.lang || ""} ${u.kind}`.replace(/\s+/g, " ").trim()}`,
    within: (p, u) => p.thing.kind === "unmeasured" && p.thing.id === u.id,
    relations: [
      { id: "why", name: "Why", items: u => [{ text: u.why || (u.state === "ci" ? "CI is still running" : "No data yet"), state: u.state === "ci" ? "ci" : "none", open: u.url ? { url: u.url } : u.pr ? { url: `https://github.com/${u.pr.replace("#", "/pull/")}/checks` } : undefined }] },
    ] },
];
const KIND = Object.fromEntries(KINDS.map(k => [k.id, k]));
const findThing = (links, kind, id) => {
  const k = KIND[kind];
  if (!k) return null;
  return k.find ? k.find(links, id) : L.get(links, kind, id, k.list, k.key || "id");
};
// The change's rule with these words in this spec: the same words, else one that holds the other, like a rule
// sentence of a Markdown paragraph or a duvet report's requirement. null when the change has none.
function ruleByText(links, spec, section, quote) {
  const q = L.letters(quote), same = r => r.spec === spec && (!section || r.section.toLowerCase() === String(section).toLowerCase());
  return q ? links.rules.find(r => same(r) && L.letters(r.quote) === q)
    || links.rules.find(r => r.spec === spec && (L.letters(r.quote).includes(q) || q.includes(L.letters(r.quote)))) || null : null;
}
// The change's test that a test server run of class cls named name is a run of. null when the change has none.
const testByRun = (links, cls, name) => links.tests.find(t => t.cls === cls && t.kind !== "local" && L.namesRun(t.name, name)) || null;

// ---------- the change's files, as a tree ----------
// Each PR, then each folder, then each file. A file's sub says what it is, and its other links show only when
// they lead somewhere: its problems when it has some, and a line's tests when a test runs a line it changes.
function filesTree(links, problems) {
  return links.prs.filter(p => links.files.some(f => f.pr === p.id)).map(p => {
    const fs = links.files.filter(f => f.pr === p.id), dirs = new Map();
    for (const f of fs) { const d = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : "."; (dirs.get(d) || dirs.set(d, []).get(d)).push(f); }
    const fileItem = f => {
      const own = problems.filter(x => x.file === f.path && x.pr === f.pr).length;
      const tested = (f.lines || []).find(n => links.testsOnLine[L.lineId(f.repo, f.path, n)]);
      return { text: fileName(f.path), state: own ? "bad" : "info", open: { ...code(f.repo, f.sha, f.path, tested || (f.lines || [])[0] || 1), marks: f.lines || [] },
        sub: [f.status === "added" ? "new" : `${plural((f.lines || []).length, "line")} changed`, f.kind, own && plural(own, "problem")].filter(Boolean).join(" · "),
        children: [own && { text: `Its ${plural(own, "problem")}`, state: "bad", open: { kind: "code", id: f.id } },
          tested && { text: `Line ${tested}: the tests that run it, and its rule`, state: "info", open: { kind: "code", id: L.lineId(f.repo, f.path, tested) } }].filter(Boolean) };
    };
    const children = dirs.size === 1 ? [...dirs.values()][0].map(fileItem)
      : [...dirs].sort().map(([d, list]) => ({ text: `${d}/`, state: list.some(f => problems.some(x => x.file === f.path && x.pr === f.pr)) ? "bad" : "info", folder: true, children: list.map(fileItem) }));
    return { text: p.name, sub: plural(fs.length, "file"), state: "info", children, folder: true };
  });
}

// ---------- folds ----------
// One relation's items as the views show them: {shown, more}. With fold "look", the items that need a look show,
// and the rest fold under one line; a short list of nothing to look at shows whole. With "all", every item
// shows, what needs a look first. more is {label, mark, items}: mark is ✓ only when every item under it is ok,
// – when one is not measured, else ·.
function foldOf(items, mode = "look") {
  const rank = { bad: 0, warn: 1, ci: 2, ok: 3, info: 4, none: 5 };
  const sorted = [...items].sort((a, b) => rank[a.state] - rank[b.state]);
  const look = sorted.filter(i => LOOK.has(i.state)), rest = sorted.filter(i => !LOOK.has(i.state));
  if (mode === "all" || (!look.length && rest.length <= 3)) return { shown: sorted, more: null };
  const none = rest.filter(i => i.state === "none").length, ok = rest.every(i => i.state === "ok");
  const n = rest.length, prefix = look.length ? `${n} more` : `${n}`;
  const label = ok ? `${prefix}, all fine` : none ? `${prefix}: ${none} not measured` : `${prefix}, nothing that needs a look`;
  return { shown: look, more: rest.length ? { label, mark: ok ? "✓" : none ? "–" : "·", items: rest } : null };
}
const lookCount = items => items.reduce((n, i) => n + (LOOK.has(i.state) ? 1 : 0) + (i.children ? lookCount(i.children) : 0), 0);

// ---------- the views' models ----------
// A problem line as both views draw it: its words, its severity, what a click opens, and its Ask Kiro id.
const lineModel = x => ({ text: x.text, severity: x.severity, kind: x.kind, open: x.url && (x.thing.kind === "change" || x.thing.kind === "unmeasured") ? { url: x.url } : x.thing, ask: x.id });

// View 2, one thing: {kind, name, title, quote, ask, status, problems, sections}, or null when the links have no
// such thing. status is "problems", "fine" (every item below is known and fine) or "unknown", with its words.
function viewOf(links, problems, kind, id) {
  const k = KIND[kind];
  const x = k && findThing(links, kind, id);
  if (!x) return null;
  const mine = problems.filter(p => k.within(p, x, links));
  const lines = P.linesOf(mine, links).map(l => l.problems.length === 1 && l.problems[0].thing.kind === kind && l.problems[0].thing.id === id
    ? { ...l, text: P.shortOf(l.problems[0]) } : l).map(lineModel);
  const sections = k.relations.filter(r => !r.when || r.when(x, links)).map(r => {
    const items = (r.items(x, links, problems) || []).filter(Boolean);
    return { id: r.id, name: r.name, badge: lookCount(items), ...foldOf(items, r.fold) };
  }).filter(s => s.shown.length || s.more);
  const all = sections.flatMap(s => [...s.shown, ...(s.more ? s.more.items : [])]);
  const status = lines.length ? { state: "problems", words: `${plural(lines.length, "problem")}` }
    : all.some(i => LOOK.has(i.state)) ? { state: "unknown", words: "No problems of its own. What it is related to has some, below." }
    : all.some(i => i.state === "none") ? { state: "unknown", words: "No problems found, but some of it is not measured." }
    : { state: "fine", words: "No problems. Everything below is known and fine." };
  return { kind, name: k.kindName ? k.kindName(x) : k.name, title: k.title(x, links), quote: k.quote ? k.quote(x) : "", ask: `${kind}|${id}`, status, problems: lines, sections, thing: x };
}

// View 1, the change: {verdict, groups, old, folds}. groups are the problem groups that have lines, each
// {id, name, lines}. old are the grey lines of old gaps in the change's components, which aren't problems.
// folds are the change kind's relations, each {id, label, shown, more}.
function changeOf(links, problems) {
  const groups = P.groupsOf(problems).map(g => ({ id: g.id, name: g.name, counts: g.counts, lines: P.linesOf(g.problems, links).map(lineModel) }));
  const old = P.oldGapsOf(links).map(o => ({ text: o.text, severity: "old", open: o.thing, ask: o.id }));
  const x = KIND.change.find(links, links.source);
  // A relation with nothing in it has no fold: a count of 0 says nothing.
  const folds = KIND.change.relations.filter(r => !r.when || r.when(x, links)).map(r => {
    const items = r.items(x, links, problems);
    return items.length ? { id: r.id, label: r.label ? r.label(items, x, links) : `${r.name}: ${items.length}`, badge: lookCount(items), ...foldOf(items, r.fold) } : null;
  }).filter(Boolean);
  return { verdict: P.verdictOf(problems, links), groups, old, folds };
}

const api = { KINDS, KIND, viewOf, changeOf, foldOf, findThing, ruleByText, testByRun, rulesAt, codeAt, summaryOf, testItem, ruleRow, resultItems, RULE_REACH };
if (node) module.exports = api;
else window.ChangeThings = api;
})();
