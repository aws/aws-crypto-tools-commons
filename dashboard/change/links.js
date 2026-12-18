// dashboard/change/links.js: what CI already knows about one change, joined up. A change is a commons PR and
// the language PRs that its Test-Server-Override line names (read.js finds them). From every PR of the change,
// this joins each spec rule to the code that implements it in each language, each rule to the tests that cite
// it, each test to its result in each language, and each file the change adds or edits to the problems on it.
//
// build(inputs) takes what read.js read from GitHub, as plain data, so a test can make it by hand:
//   source     the PR box value the change was read for, like "#101"
//   prs        [{repo, n, title, url, state, draft, mergeableState, base, head, sha, defaultBranch, waitsOn,
//              files, ci, wait, findings}]. state is "open", "merged" or "closed". waitsOn is {repo, n} of the
//              open PR whose head branch is this PR's base branch, or null. files is GitHub's list as
//              [{path, status, patch}]. ci is Checks.ciOf's {failed: [{name, url}], running, total}, or null while
//              it is read. wait is Checks.ciDone's {done, waiting, never}, or null. findings is the PR's
//              pr-findings list (test-server-common/tools/pr_findings.py), null when CI wrote none.
//   stale      the PRs that the Override line names that are merged or closed: [{repo, n, merged}]
//   codebases  one per duvet report of a library: summaries/duvet.js's columns, as {key, label, lib, langs,
//              repo, dir, from, state, why, ref, specs, base, reach}. from is "pr" when the change has a PR in
//              the repository, else "main". base is the report of the PR's parent, or null.
//   runs       by library, the test server run: {state, why, url, repo, sha, langs, cases, bugCatalog,
//              servers}. state is "done", "ci" (CI still running), "none" or "err". cases and langs are
//              loader.js's; servers is [{language, repo, bugPath, bugs, unsupported}].
//   sources    the commons test files that the run's tests are in: [{repo, sha, path, text}]
//   fuzz       by library, the fuzz run: {state, why, url, cases: [{cls, method, lang, st, msg}]}
//   coverage   by library, the run's per-test coverage: {rows: [{cls, name, lang, repo, sha, files: {path: [line]}}]}
// It answers the links: {source, prs, stale, files, codebases, rules, components, tests, bugs, libraries,
// findings, edited, notes}. Every list holds plain objects with an id, so a view can look any of them up.
(() => {
"use strict";
const node = typeof module !== "undefined";
const C = node ? require("../checks.js") : window.Checks;

// ---------- names ----------
// The names the team says for each repository, like "rust#211" for aws/aws-crypto-tools-rust#211.
const NAMES = { "aws-crypto-tools-commons": "commons", "aws-crypto-tools-rust": "rust", "aws-cryptographic-material-providers-library": "MPL",
  "aws-encryption-sdk": "ESDK", "aws-encryption-sdk-javascript": "ESDK-JS", "aws-encryption-sdk-java": "ESDK-Java", "aws-encryption-sdk-python": "ESDK-Python",
  "aws-encryption-sdk-c": "ESDK-C", "aws-database-encryption-sdk-dynamodb": "DB-ESDK", "aws-crypto-tools-java": "java" };
// A repository's short name, and "rust#211" for a PR's id or {repo, n}.
const short = repo => { const r = String(repo).split("#")[0].split("/").pop(); const n = String(repo).split("#")[1]; return (NAMES[r] || r) + (n ? "#" + n : ""); };
const prId = p => `${p.repo}#${p.n}`;
const prName = p => `${short(p.repo)}#${p.n}`;
// The letters and digits of a text, lower case, without markdown links: how two quotes of a rule compare.
const letters = s => String(s || "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").toLowerCase().replace(/[^a-z0-9]+/g, "");
const SPEC_PREFIX = /^(spec|specification|aws-encryption-sdk-specification)\//;
const specOf = target => String(target).replace(SPEC_PREFIX, "");
// A rule's id: its spec file, its section and its quote's letters. The same rule in two reports has one id.
const ruleId = (spec, sec, quote) => `${specOf(spec)}#${String(sec).toLowerCase()}|${letters(quote)}`;
const fileId = (repo, path) => `${repo}|${path}`;
const lineId = (repo, path, line) => `${repo}|${path}:${line}`;
const libraryId = (lib, lang) => `${lib}|${lang}`;
const repoPath = (dir, file) => {
  const out = [];
  for (const part of `${dir ? dir + "/" : ""}${file}`.split("/")) part === ".." ? out.pop() : part && part !== "." && out.push(part);
  return out.join("/");
};

// ---------- the files a PR adds or edits ----------
// What a changed file is, for the views: a spec, a test server test (in commons), a test, library code that a
// language ships, the test server's own code or config, or something else, like CI.
function fileKind(repo, path) {
  if (/\.md$/.test(path) && /(^|\/)(spec|specification|aws-encryption-sdk-specification|specs)\//.test(path)) return "spec";
  if (repo === C.COMMONS_REPO && /\/test-server\/tests\//.test(path)) return "test server test";
  if (C.isLibraryCode(path)) return "library";
  if (/(^|\/)tests?\/|_test\.\w+$|\.test\.\w+$|Test\.java$/.test(path)) return "test";
  if (/test-server/.test(path)) return "test server";
  return "other";
}
// The changed files of every PR: [{id, repo, path, pr, status, kind, lines, removed, lib, lang}]. lines are the
// line numbers the PR adds or edits in its version of the file, and removed the lines it takes out, as text.
// lib and lang name the library code it belongs to, when it does.
function filesOf(prs) {
  const out = [];
  for (const p of prs) for (const f of p.files || []) {
    const impl = C.IMPLEMENTATIONS.find(i => i.repo === p.repo && C.ownsFile(i, f.path) && (!i.dirs || i.dirs.some(d => f.path.startsWith(d))));
    const removed = String(f.patch || "").split("\n").filter(l => l.startsWith("-") && !l.startsWith("---")).map(l => l.slice(1));
    out.push({ id: fileId(p.repo, f.path), repo: p.repo, path: f.path, pr: prId(p), sha: p.sha, status: f.status, kind: fileKind(p.repo, f.path),
      lines: typeof f.patch === "string" ? [...C.addedLines(f.patch)] : null, added: typeof f.patch === "string" ? addedText(f.patch) : [],
      removed, lib: impl ? impl.lib : null, lang: impl ? impl.lang : null });
  }
  return out;
}
const addedText = patch => String(patch).split("\n").filter(l => l.startsWith("+") && !l.startsWith("+++")).map(l => l.slice(1));
// The library code that the change edits: Set of "lib|lang". Every language built from one Dafny repository
// shares its code, so a change to that code edits all of them.
function editedOf(files) {
  const out = new Set();
  for (const f of files) if (f.kind === "library") {
    const impl = C.implementationOf(f.lib, f.lang);
    for (const i of C.IMPLEMENTATIONS) if (i === impl || (impl && impl.dafny && i.dafny && i.repo === impl.repo && i.lib === impl.lib)) out.add(libraryId(i.lib, i.lang));
  }
  return out;
}
const changedAt = (file, line) => !!file && (file.lines === null || file.lines.includes(line));

// ---------- test server tests in commons ----------
// The tests in one commons Java test file: [{cls, method, name, line, end, rules: [{target, quote}]}]. name is
// the display name pattern that JUnit writes each run under: the name in its @KeyringTest, @ParameterizedTest
// or @DisplayName, else "[features] method" for a @KeyringTest or the method's name. rules are its duvet test
// annotations: "//= spec/...#section", "//= type=test" and "//# quote" lines inside the method.
// The line that declares a file's class or interface, past its comments.
const DECLARATION = /^\s*(?:(?:public|protected|private|abstract|final|static|sealed)\s+)*(class|interface|enum|record)\s+(\w+)/m;
const TEST_ANNOTATION = /^\s*@(\w*Test|TestFactory|TestTemplate)\b(?:\(([^)]*)\))?/;
const METHOD = /^\s*(?:(?:public|protected|private|static|default|final|synchronized)\s+)*(?:<[^>]+>\s+)?[\w<>[\],.\s]+?\s+(\w+)\s*\(/;
function testsInSource(text) {
  const lines = String(text).split("\n");
  const decl = String(text).match(DECLARATION) || [];
  const cls = decl[2] || "", iface = decl[1] === "interface";
  const feature = (String(text).match(/@KeyringFeature\(\{?([^)}]*)\}?\)/) || [])[1];
  const features = feature ? [...feature.matchAll(/"([^"]+)"/g)].map(m => m[1]) : [];
  const out = [];
  let pending = null, cur = null;
  for (let k = 0; k < lines.length; k++) {
    let t = lines[k];
    // An annotation's arguments can go on over several lines: join them until its brackets close.
    if (/^\s*@\w*Test\w*\s*\(/.test(t)) {
      const at = k;
      while (k + 1 < lines.length && (t.match(/\(/g) || []).length > (t.match(/\)/g) || []).length) t += " " + lines[++k].trim();
      if (k > at) t = t.replace(/\s+/g, " ");
    }
    const ann = t.match(TEST_ANNOTATION);
    if (ann) {
      const named = t.match(/\bname\s*=\s*"((?:[^"\\]|\\.)*)"/);
      pending = { kind: ann[1], name: named ? named[1] : null, line: k + 1 };
      continue;
    }
    const display = t.match(/^\s*@DisplayName\(\s*"((?:[^"\\]|\\.)*)"/);
    if (display && pending) { pending.name = pending.name || display[1]; continue; }
    if (pending && /^\s*@/.test(t)) continue;
    const m = pending && t.match(METHOD);
    if (m) {
      if (cur) cur.end = pending.line - 1;
      const name = pending.name || (pending.kind === "KeyringTest" && features.length ? `[${features.join(", ")}] ${m[1]}` : m[1]);
      out.push(cur = { cls, iface, method: m[1], name, line: k + 1, end: lines.length, rules: [] });
      pending = null;
      continue;
    }
    const target = cur && t.match(/^\s*\/\/=\s*(spec\/\S+|specification\/\S+)\s*$/);
    if (target) { cur.rules.push({ target: target[1], quote: "", test: false }); continue; }
    const last = cur && cur.rules[cur.rules.length - 1];
    if (last && /^\s*\/\/=\s*type=test\s*$/.test(t)) last.test = true;
    else if (last && /^\s*\/\/#/.test(t)) last.quote += " " + t.replace(/^\s*\/\/#\s?/, "");
  }
  for (const x of out) x.rules = x.rules.filter(r => r.test).map(r => ({ target: r.target, quote: r.quote.trim() }));
  // Methods whose runs share one name pattern, like "[cmc] {0} {1}", can't be told apart in the report, so
  // they are one test.
  const merged = [];
  for (const x of out) {
    const same = merged.find(y => y.name === x.name && /\{\d+\}/.test(x.name));
    if (same) {
      same.method += `, ${x.method}`; same.end = Math.max(same.end, x.end); same.rules.push(...x.rules);
      // Its name says its methods, since the pattern alone, like "[cmc]", says nothing.
      const methods = same.method.split(", ");
      same.label = `${same.name.replace(/\s*\{\d+\}/g, "").trim()} ${methods[0]} and ${methods.length - 1} more`;
    }
    else merged.push(x);
  }
  return merged;
}
// Whether a run's display name is one run of a test whose name pattern is name: {0} and the like stand for
// any words.
function namesRun(pattern, caseName) {
  // The last argument, the language server, ends each name, and the report reads it off: "{0} round trip {1}"
  // runs as "discovery round trip".
  pattern = pattern.replace(/\s*\{\d+\}\s*$/, "");
  // A contract's default method names no features, and runs under the features of the class that
  // implements it: "encryptsAndDecrypts" runs as "[raw-aes] encryptsAndDecrypts".
  const any = pattern.startsWith("[") ? "" : "(?:\\[[^\\]]*\\] )?";
  const re = "^" + any + pattern.split(/\{\d+\}/).map(s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*?") + "$";
  const name = caseName.trim().replace(/\(\)$/, "");
  return new RegExp(re).test(name) || name === pattern.replace(/\s*\{\d+\}\s*/g, " ").trim();
}

// ---------- test results ----------
// A run whose display name left a pattern's argument unfilled, like "... go-v1->rust-v1 {1}", ends in no
// language for the report, which counts it under "(none)". Its name still says the languages, so its counts
// move to them.
const PAIR_END = /\s+(?:ref:)?([a-z][a-z-]*?)-v\d+(?:->([a-z][a-z-]*?)-v\d+)?(?:\s+\{\d+\})+$/;
function ownLanguages(c, langs) {
  const none = langs.indexOf("(none)"), m = c.n.match(PAIR_END);
  if (none < 0 || !m || !c.r[none].some(Boolean)) return c;
  const r = c.r.map(x => [...x]), why = {};
  for (const l of new Set([m[1], m[2]].filter(Boolean))) {
    const k = langs.indexOf(l);
    if (k >= 0) r[k] = r[k].map((v, i) => v + c.r[none][i]);
  }
  r[none] = [0, 0, 0, 0, 0];
  for (const [w, by] of Object.entries(c.why || {})) {
    why[w] = { ...by };
    if (by["(none)"]) for (const l of [m[1], m[2]].filter(Boolean)) why[w][l] = (why[w][l] || 0) + by["(none)"];
  }
  return { ...c, n: c.n.slice(0, m.index), r, why };
}
// One run's counts in one language, [passed, failed, not supported, skipped by the other server, skipped], as
// one result: fail, bug (skipped for a known bug, with its id), pass, unsupported or skip. Failing comes first.
const KNOWN_BUG = "KNOWN BUG ";
function resultOf(counts, why, lang) {
  const [p, f, gated, , other] = counts;
  const bugs = Object.entries(why || {}).filter(([w, by]) => w.startsWith(KNOWN_BUG) && by[lang]).map(([w]) => w.slice(KNOWN_BUG.length));
  if (f) return { state: "fail", runs: f };
  if (bugs.length) return { state: "bug", bugs, runs: other };
  if (p) return { state: "pass", runs: p };
  if (gated) return { state: "unsupported", runs: gated };
  if (other) return { state: "skip", runs: other, why: Object.keys(why || {}).filter(w => (why[w] || {})[lang]).join("; ") };
  return null;
}
// Two results of one test in one language as one: a failure wins, then a known bug, then a pass.
const ORDER = ["fail", "bug", "pass", "skip", "unsupported"];
function worse(a, b) {
  if (!a) return b;
  if (!b) return a;
  const [x, y] = ORDER.indexOf(a.state) <= ORDER.indexOf(b.state) ? [a, b] : [b, a];
  return { ...x, runs: (x.runs || 0) + (x.state === y.state ? y.runs || 0 : 0), bugs: [...new Set([...(x.bugs || []), ...(y.state === "bug" ? y.bugs : [])])],
    message: x.message || y.message };
}

// ---------- building ----------
function build(inputs) {
  const prs = (inputs.prs || []).map(p => ({ ...p, id: prId(p), name: prName(p) }));
  const files = filesOf(prs);
  const fileAt = new Map(files.map(f => [f.id, f]));
  const edited = editedOf(files);
  const notes = [];

  // ---- the libraries: one per language of each library the change is about ----
  const libraries = new Map();
  const libraryOf = (lib, lang) => {
    const id = libraryId(lib, lang);
    if (!libraries.has(id)) {
      const impl = C.implementationOf(lib, lang);
      const pr = impl && prs.find(p => p.repo === impl.repo);
      libraries.set(id, { id, lib, lang, repo: impl ? impl.repo : "", from: pr ? "pr" : "main", pr: pr ? pr.id : null, edited: edited.has(id) });
    }
    return libraries.get(id);
  };

  // ---- rules and the code that implements them ----
  const rules = new Map(), components = new Map();
  const codebases = (inputs.codebases || []).map(c => ({ ...c, from: c.from || "pr" }));
  // Two reports can be built from two versions of a spec, which can word a rule a little differently. A
  // quote that holds the other's words, in the same section, is the same rule.
  const bySection = new Map();
  const ruleOf = (spec, r, title) => {
    let id = ruleId(spec, r.sec, r.q);
    const sectionKey = `${specOf(spec)}#${String(r.sec).toLowerCase()}`, q = letters(r.q);
    if (!rules.has(id) && q) {
      const twin = (bySection.get(sectionKey) || []).find(x => { const o = letters(x.quote); return o && (o.includes(q) || q.includes(o)); });
      if (twin) id = twin.id;
    }
    if (!rules.has(id)) {
      const component = specOf(spec);
      rules.set(id, { id, spec: component, section: r.sec, quote: r.q, level: r.lvl || "", component,
        code: {}, local: {}, exceptions: {}, tests: [], codebases: new Set(), inReport: new Set(), changedInSpec: false, touched: false });
      (bySection.get(sectionKey) || bySection.set(sectionKey, []).get(sectionKey)).push(rules.get(id));
      if (!components.has(component)) components.set(component, { id: component, title: title || component, rules: [], codebases: new Set() });
      components.get(component).rules.push(id);
    }
    if (title && components.get(specOf(spec)).title === specOf(spec)) components.get(specOf(spec)).title = title;
    return rules.get(id);
  };
  for (const cb of codebases) {
    if (cb.state !== "done") continue;
    for (const [spec, sp] of Object.entries(cb.specs || {})) for (const r of sp.reqs) {
      const rule = ruleOf(spec, r, sp.title);
      rule.inReport.add(cb.key);
      for (const [kind, src, line, why] of r.ann) {
        const generated = /(^|\/)build\/test-server-duvet\//.test(src);
        const path = repoPath(cb.dir, src);
        const at = { codebase: cb.key, repo: cb.repo, sha: cb.ref, path, line };
        if (kind === "C" || kind === "I") (rule.code[cb.key] ??= []).push({ ...at, implied: kind === "I" });
        else if (kind === "T" && !generated) (rule.local[cb.key] ??= []).push(at);
        else if (kind === "E") (rule.exceptions[cb.key] ??= []).push({ ...at, why });
        if (kind !== "T" || !generated) { rule.codebases.add(cb.key); components.get(rule.component).codebases.add(cb.key); }
      }
    }
    for (const lang of cb.langs) libraryOf(cb.lib, lang);
  }

  // ---- test server tests: their source in commons, and their results ----
  const tests = new Map();
  // Each run's class and name -> the test it is a run of.
  const caseTest = new Map();
  const sourceTests = (inputs.sources || []).flatMap(s => testsInSource(s.text).map(t => ({ ...t, repo: s.repo, sha: s.sha, path: s.path })));
  // Each test class's interfaces, whose default methods are its tests too.
  const parents = new Map((inputs.sources || []).map(s => {
    const m = String(s.text).match(/^\s*(?:(?:public|abstract|final)\s+)*class\s+(\w+)[^{]*?\bimplements\s+([\w\s,<>]+?)\s*\{/m);
    return m ? [m[1], m[2].split(",").map(x => x.replace(/<.*$/, "").trim())] : [null, []];
  }));
  const testOf = (product, lib, t, kind = "test server") => {
    const id = `${product}|${t.cls}|${t.method || t.name}`;
    if (!tests.has(id)) {
      const file = t.path ? fileAt.get(fileId(t.repo, t.path)) : null;
      const added = !!file && (file.status === "added" || (file.lines || []).some(n => n >= t.line - 3 && n <= (t.end || t.line)));
      tests.set(id, { id, kind, product, lib, cls: t.cls, method: t.method || "", name: t.label || (t.name || t.method || "").replace(/\s*\{\d+\}/g, "").trim(),
        repo: t.repo || null, sha: t.sha || null, path: t.path || null, line: t.line || 0, end: t.end || 0, added, rules: [], results: {}, runs: 0 });
    }
    return tests.get(id);
  };
  for (const [lib, run] of Object.entries(inputs.runs || {})) {
    const product = (C.LIBRARY[lib] || {}).product || lib.toLowerCase();
    if (run.state !== "done") { notes.push({ lib, kind: "tests", state: run.state, why: run.why || "", url: run.url || "" }); continue; }
    const mine = sourceTests.filter(t => t.path && t.path.startsWith(product + "/"));
    // A run's case belongs to the test of its class whose name pattern it fits; a contract's default
    // methods, like KeyringContract's, are in their interface's file.
    for (const c0 of run.cases) {
      const c = ownLanguages(c0, run.langs);
      const t = mine.find(t => t.cls === c.c && namesRun(t.name, c.n))
        || mine.find(t => (parents.get(c.c) || []).includes(t.cls) && namesRun(t.name, c.n)) || { cls: c.c, method: "", name: c.n };
      const test = testOf(product, lib, t.cls === c.c ? t : { ...t, cls: c.c });
      caseTest.set(`${c.c}\u0000${c.n}`, test.id);
      if (!test.path && t.path) Object.assign(test, { repo: t.repo, sha: t.sha, path: t.path, line: t.line, end: t.end });
      test.runs++;
      run.langs.forEach((l, li) => {
        // A test that runs no language server, like a check of the test's own model, has its result under
        // "commons".
        if (l === "(none)" && run.langs.length > 1 && c.r.some((x, k) => k !== li && x.some(Boolean))) return;
        const r = resultOf(c.r[li], c.why, l === "(none)" ? "(none)" : l);
        if (r && l === "(none)") { test.results.commons = worse(test.results.commons, r); return; }
        if (!r) return;
        if (r.state === "fail") r.message = (c.err || {})[l] || "";
        test.results[l] = worse(test.results[l], r);
      });
    }
    // A test whose file is in the change but that no run ran yet.
    // A contract's tests run under the classes that implement it, so its own file names no test.
    for (const t of mine) if (fileAt.has(fileId(t.repo, t.path)) && !t.iface) testOf(product, lib, t);
    for (const t of tests.values()) if (t.lib === lib && !t.path) {
      const s = mine.find(x => x.cls === t.cls && namesRun(x.name, t.name));
      if (s) Object.assign(t, { repo: s.repo, sha: s.sha, path: s.path, line: s.line, end: s.end });
    }
  }
  for (const t of tests.values()) {
    const s = sourceTests.find(x => x.path === t.path && x.line === t.line);
    for (const a of s ? s.rules : []) {
      const target = specOf(a.target), at = target.lastIndexOf("#");
      const spec = target.slice(0, at), sec = target.slice(at + 1).toLowerCase(), q = letters(a.quote);
      const rule = [...rules.values()].find(r => r.spec === spec && r.section.toLowerCase() === sec && q && (letters(r.quote).includes(q) || q.includes(letters(r.quote))));
      if (rule) { if (!t.rules.includes(rule.id)) t.rules.push(rule.id); if (!rule.tests.includes(t.id)) rule.tests.push(t.id); }
      else (t.unknownRules ??= []).push(a.target);
    }
  }
  // The lines each test ran, in each language, from the run's per-test coverage: test.lines[lang] is
  // {repo, sha, files: {path: [line]}}. A language with none says "not measured".
  const linesAt = new Map();
  for (const [lib, cov] of Object.entries(inputs.coverage || {})) for (const row of cov.rows || []) {
    const id = caseTest.get(`${row.cls}\u0000${row.name}`);
    const t = id && tests.get(id);
    if (!t) continue;
    const at = (t.lines ??= {})[row.lang] ??= { repo: row.repo, sha: row.sha, files: {} };
    for (const [path, ls] of Object.entries(row.files || {})) {
      const into = at.files[path] ??= [];
      for (const n of ls) if (!into.includes(n)) into.push(n);
      for (const n of ls) {
        const k = lineId(row.repo, path, n);
        const list = linesAt.get(k) || linesAt.set(k, []).get(k);
        if (!list.some(x => x.test === t.id && x.lang === row.lang)) list.push({ test: t.id, lang: row.lang });
      }
    }
  }
  // Fuzz cases are tests too: one per class and method, with a result in each language.
  for (const [lib, f] of Object.entries(inputs.fuzz || {})) {
    if (f.state !== "done") { notes.push({ lib, kind: "fuzz", state: f.state, why: f.why || "", url: f.url || "" }); continue; }
    const product = (C.LIBRARY[lib] || {}).product || lib.toLowerCase();
    for (const c of f.cases) {
      const t = testOf(product, lib, { cls: c.cls.split(".").pop(), method: `fuzz ${c.method}`, name: `fuzz: ${c.method}` }, "fuzz");
      t.runs++;
      const r = c.st === "fail" ? { state: "fail", runs: 1, message: c.msg } : c.st === "pass" ? { state: "pass", runs: 1 }
        : /KNOWN BUG (\S+?)(?::|\s|$)/.test(c.msg) ? { state: "bug", runs: 1, bugs: [c.msg.match(/KNOWN BUG (\S+?)(?::|\s|$)/)[1]] } : { state: "skip", runs: 1, why: c.msg };
      t.results[c.lang] = worse(t.results[c.lang], r);
    }
  }
  // Local tests: a language's own test annotations, one test per annotation.
  for (const r of rules.values()) for (const [key, list] of Object.entries(r.local)) for (const a of list) {
    const cb = codebases.find(c => c.key === key);
    const id = `local|${a.repo}|${a.path}:${a.line}`;
    if (!tests.has(id)) {
      const file = fileAt.get(fileId(a.repo, a.path));
      tests.set(id, { id, kind: "local", product: null, lib: cb.lib, cls: a.path.split("/").pop(), method: "", name: `${a.path.split("/").pop()} line ${a.line}`,
        repo: a.repo, sha: a.sha, path: a.path, line: a.line, end: a.line, added: changedAt(file, a.line), rules: [], results: {}, langs: cb.langs, runs: 0 });
    }
    const t = tests.get(id);
    if (!t.rules.includes(r.id)) t.rules.push(r.id);
    if (!r.tests.includes(id)) r.tests.push(id);
  }

  // ---- known bugs: the tests each one skips, and the PRs that add or remove it ----
  const bugs = new Map();
  const bugOf = (id, lib) => bugs.get(id) || bugs.set(id, { id, lib, description: "", langs: {}, added: [], removed: [], tests: [] }).get(id);
  for (const [lib, run] of Object.entries(inputs.runs || {})) {
    if (run.state !== "done") continue;
    for (const [id, b] of Object.entries(run.bugCatalog || {})) if (bugs.has(id) || (run.servers || []).some(s => (s.bugs || []).includes(id))) bugOf(id, lib).description = b.description || "";
    for (const s of run.servers || []) for (const id of s.bugs || []) {
      const b = bugOf(id, lib);
      b.description ||= ((run.bugCatalog || {})[id] || {}).description || "";
      (b.langs[s.language] ??= []);
      b.configs = [...(b.configs || []), { lang: s.language, repo: s.repo, path: s.bugPath }];
    }
    // A bug that a PR's bug-config.json puts in is one the PR adds; one that it takes out is one the PR fixes.
    for (const s of run.servers || []) for (const f of files.filter(x => x.repo === s.repo && x.path === s.bugPath)) {
      const ids = list => new Set(list.flatMap(l => [...l.matchAll(/"([\w-]+)"/g)].map(m => m[1])));
      const was = ids(f.removed), now = ids(f.added);
      for (const id of now) if (!was.has(id)) bugOf(id, lib).added.push({ pr: f.pr, lang: s.language });
      for (const id of was) if (!now.has(id)) bugOf(id, lib).removed.push({ pr: f.pr, lang: s.language });
    }
    for (const b of bugs.values()) if (b.lib === lib) b.description ||= ((run.bugCatalog || {})[b.id] || {}).description || "";
  }
  for (const t of tests.values()) for (const [l, r] of Object.entries(t.results)) for (const id of r.state === "bug" ? r.bugs : []) {
    const b = bugOf(id, t.lib);
    (b.langs[l] ??= []).includes(t.id) || b.langs[l].push(t.id);
    b.tests.includes(t.id) || b.tests.push(t.id);
  }

  // ---- which rules the change is about ----
  // A rule is the change's when a test the change adds or edits cites it, when code the change adds or edits
  // carries its annotation, or when the change edits its spec text. The change is about every rule of the
  // components (spec files) of those rules, so a rule of the component that nothing tests shows too.
  const touched = new Set();
  for (const t of tests.values()) if (t.added) t.rules.forEach(id => touched.add(id));
  for (const r of rules.values()) for (const list of [...Object.values(r.code), ...Object.values(r.local)]) for (const a of list)
    if (changedAt(fileAt.get(fileId(a.repo, a.path)), a.line) && fileAt.has(fileId(a.repo, a.path))) touched.add(r.id);
  for (const f of files.filter(f => f.kind === "spec")) {
    const added = letters(f.added.join(" "));
    for (const r of rules.values()) if (f.path.endsWith(r.spec) && letters(r.quote) && added.includes(letters(r.quote))) { r.changedInSpec = f.id; touched.add(r.id); }
  }
  const mine = new Set([...touched].map(id => rules.get(id).component));
  for (const r of rules.values()) { r.mine = mine.has(r.component); r.touched = touched.has(r.id); }
  for (const c of components.values()) c.mine = mine.has(c.id);

  // ---- the findings that each language PR's CI wrote ----
  const findings = [];
  for (const p of prs) for (const f of p.findings || []) {
    const impl = C.IMPLEMENTATIONS.find(i => i.repo === p.repo && f.file && C.ownsFile(i, f.file) && (!i.dirs || i.dirs.some(d => f.file.startsWith(d))));
    findings.push({ ...f, pr: p.id, repo: p.repo, sha: p.sha, lib: impl ? impl.lib : null, lang: impl ? impl.lang : null });
  }
  // Duvet test reach: a test annotation whose test never runs the code under its rule's annotation.
  const reach = [];
  for (const cb of codebases) if (cb.reach && cb.reach.state === "done") for (const x of cb.reach.findings || []) {
    if (x.state !== "never-reaches" && x.state !== "no-region") continue;
    const t = x.test_annotation || {};
    reach.push({ codebase: cb.key, lib: cb.lib, langs: cb.langs, from: cb.from, state: x.state, repo: t.repository || cb.repo, sha: t.commit || cb.ref,
      path: t.path || "", line: t.line || 0, target: (x.requirement || {}).target || "", quote: (x.requirement || {}).quote || "", regions: x.regions || [] });
  }

  return { source: inputs.source || "", prs, stale: inputs.stale || [], files, codebases, edited,
    rules: [...rules.values()].map(r => ({ ...r, codebases: [...r.codebases], inReport: [...r.inReport] })),
    components: [...components.values()].map(c => ({ ...c, codebases: [...c.codebases] })),
    measured: Object.fromEntries(Object.entries(inputs.coverage || {}).map(([lib, c]) => [lib, [...new Set((c.rows || []).map(r => r.lang))]])),
    testsOnLine: Object.fromEntries(linesAt), tests: [...tests.values()], bugs: [...bugs.values()], libraries: [...libraries.values()], findings, reach, notes,
    runs: Object.fromEntries(Object.entries(inputs.runs || {}).map(([lib, r]) => [lib, { state: r.state, why: r.why || "", url: r.url || "", langs: (r.langs || []).filter(l => l !== "(none)") }])) };
}

// ---------- looking things up ----------
// An index of the links by id, made once per links object.
const INDEX = new WeakMap();
function indexOf(links) {
  if (!INDEX.has(links)) INDEX.set(links, {
    rule: new Map(links.rules.map(r => [r.id, r])), test: new Map(links.tests.map(t => [t.id, t])),
    bug: new Map(links.bugs.map(b => [b.id, b])), component: new Map(links.components.map(c => [c.id, c])),
    library: new Map(links.libraries.map(l => [l.id, l])), file: new Map(links.files.map(f => [f.id, f])),
    pr: new Map(links.prs.map(p => [p.id, p])), codebase: new Map(links.codebases.map(c => [c.key, c])),
  });
  return INDEX.get(links);
}
const get = (links, kind, id) => (indexOf(links)[kind] || new Map()).get(id) || null;
// The duvet report that one language's library reads: its own, or its Dafny repository's.
const codebaseOf = (links, lib, lang) => links.codebases.find(c => c.lib === lib && c.langs.includes(lang)) || null;
// A codebase's name for a reader: "rust", or "Dafny (go, java, net, python, rust-dafny)".
const codebaseName = cb => cb.label === "dafny" ? `Dafny (${cb.langs.join(", ")})` : cb.label;

const Links = { build, testsInSource, namesRun, resultOf, worse, filesOf, fileKind, editedOf, letters, ruleId, fileId, lineId, libraryId,
  repoPath, specOf, prId, prName, short, indexOf, get, codebaseOf, codebaseName, changedAt };
if (node) module.exports = Links;
else window.ChangeLinks = Links;
})();
