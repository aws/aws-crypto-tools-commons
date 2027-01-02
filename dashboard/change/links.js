// dashboard/change/links.js: what CI already knows about one change, joined up.
// A change is a commons PR, the language PRs its Test-Server-Override line names, and the open PRs that name it.
// It joins each spec rule to its code in each language, to the tests that cite it, and to their results.
//
// build(inputs) takes what read.js read from GitHub, as plain data, so a test can write it by hand:
//   source      the PR box value the change was read for, like "#101".
//   prs         [{repo, n, title, url, state, draft, mergeableState, review, base, head, sha, defaultBranch, waitsOn,
//               named, files, ci, wait, findings, checked}].
//               state is "open", "merged" or "closed".
//               named says the commons PR's Override line names it, so the test server run built it.
//               waitsOn is {repo, n} of the open PR whose head branch is this PR's base branch, or null.
//               Its conflicted is {repo, n, title} of the first PR down the stack with merge conflicts, or null.
//               files is GitHub's list, as [{path, status, patch}].
//               ci is read.js's {failed, cancelled, running, total, required, error}.
//               wait is Checks.ciDone's {done, waiting, never}, or null.
//               findings is the PR's pr-findings list, null when CI wrote none; checked is what its checks read.
//               talk is its conversation, oldest first: [{who, kind: "review" | "comment", state, body, url, at}],
//               or null when it couldn't be read.
//   stale       the PRs the Override line names that are merged or closed: [{repo, n, merged}].
//   above       the PRs built on top of a PR of the change, which aren't in it: [{repo, n, on: {repo, n}}].
//   codebases   one per duvet report: {key, label, lib, langs, repo, dir, from, state, why, ref, specs, base, reach}.
//   runs        by library, the test server run: {state, why, url, repo, sha, langs, cases, built, bugCatalog, servers}.
//   sources     the commons test files of the run's tests: [{repo, sha, path, text}].
//   fuzz        by library, the fuzz run: {state, why, url, cases}.
//   coverage    by library, the per-test coverage: {rows: [{cls, name, lang, repo, sha, files}]}.
//   readErrors  the reads that failed: [{what, why, lib, pr}].
//   mutation    the Problems panel's mutation results, passed through.
//   mutantSources  the files that mutants no test catches are in, at the commits their runs tested: [{repo, sha,
//               path, text}]. links.mutantSources has their lines by "repo|sha|path".
//   proofs, examples  by library, the Proofs and Examples checks' data (summaries/proofs.js, examples.js load).
//   checkSources   the files a check's page shows code of, each at the commit its check read: the code under the
//               change's components' duvet annotations, the code duvet test reach looks at, and the files the PRs'
//               findings are on: [{repo, sha, path, text}]. links.checkSources has their lines by "repo|sha|path".
//   sources     the commons test files of the runs' tests (read.js sourcesOf): [{repo, sha, path, text}].
//               links.testSources has their lines by "repo|sha|path", so a test's page shows it in its file.
// It answers {source, prs, stale, files, codebases, edited, rules, components, tests, bugs, libraries, findings,
// reach, unmeasured, measured, testsOnLine, runs, declared, mutation}.
// Every list holds plain objects with an id, so a view can look any of them up with get().
(() => {
"use strict";
const node = typeof module !== "undefined";
const C = node ? require("../checks.js") : window.Checks;
const D = node ? require("../summaries/duvet.js") : window.Checks.summaries.duvet;

// ---------- names ----------
// A repository's short name, and "rust#211" for a PR's id or {repo, n}: checks.js shortName.
const short = C.shortName;
const prId = p => `${p.repo}#${p.n}`;
const prName = p => `${short(p.repo)}#${p.n}`;
const L_REPO = id => String(id).split("#")[0];
// The letters and digits of a text, without markdown links: how two quotes of a rule compare. Case counts:
// "The [ciphertext] MUST be" and "the [ciphertext] MUST be" are two rules of one section.
const letters = s => String(s || "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[^A-Za-z0-9]+/g, "");
// Of the rules whose letters hold q's or are held in q's, the one nearest q's length: so "If all Encrypt calls
// succeed, OnEncrypt MUST output" picks that rule, not a shorter "MUST output" beside it.
const closest = (rules, q) => {
  if (!q) return null;
  const hits = rules.filter(r => { const o = letters(r.quote); return o && (o.includes(q) || q.includes(o)); });
  return hits.sort((a, b) => Math.abs(letters(a.quote).length - q.length) - Math.abs(letters(b.quote).length - q.length))[0] || null;
};
const SPEC_PREFIX = /^(spec|specification|aws-encryption-sdk-specification)\//;
const specOf = target => String(target).replace(SPEC_PREFIX, "");
// A rule's id: its spec file, its section and its quote's letters. The same rule in two reports has one id.
const ruleId = (spec, sec, quote) => `${specOf(spec)}#${String(sec).toLowerCase()}|${letters(quote)}`;
const fileId = (repo, path) => `${repo}|${path}`;
const lineId = (repo, path, line) => `${repo}|${path}:${line}`;
// How alike two quotes are: the share of their words that both have, from 0 to 1.
const wordsOf = s => new Set(String(s).toLowerCase().match(/[a-z0-9-]+/g) || []);
const overlap = (a, b) => { const x = wordsOf(a), y = wordsOf(b); const both = [...x].filter(w => y.has(w)).length; return both / Math.max(x.size, y.size, 1); };
// Two quotes this alike, in one section, are one rule in two versions of the spec.
const REWORDED = 0.85;
// The lines of code in library files that were read, by "repo|path", by checks.js codeLines: the same rule the
// changed lines use, so a const or use line is no code in either.
// Each is [line, indent], so a view can tell where the code under an annotation ends: where the indent drops below its first line's.
const codeLinesOf = sources => Object.fromEntries((sources || []).map(f => {
  const lines = String(f.text).split("\n"), code = C.codeLines(f.text, f.path);
  return [`${f.repo}|${f.path}`, [...code].map(k => [k, lines[k - 1].match(/^\s*/)[0].length])];
}));
// Each library file's whole text as lines, by "repo|path", so a view can read code the change's patch doesn't show.
const sourcesOf = sources => Object.fromEntries((sources || []).map(f => [`${f.repo}|${f.path}`, String(f.text).split("\n")]));
// A test file the test server's duvet build writes, from the commons test it copies, not a language's own test.
const generatedTest = src => /(^|\/)build\/test-server-duvet\//.test(src);
const libraryId = (lib, lang) => `${lib}|${lang}`;
const repoPath = (dir, file) => {
  const out = [];
  for (const part of `${dir ? dir + "/" : ""}${file}`.split("/")) part === ".." ? out.pop() : part && part !== "." && out.push(part);
  return out.join("/");
};

// The test methods of a language's own test file: [{name, line}], where line is the method's first line.
// A Rust fn or a Java or C# method is a test when a test attribute sits above it, with only attributes, comments
// and blank lines between: a line of code, like the end of the test above, stops the look up.
const LOCAL_TEST = [
  [/\.dfy$/, /^\s*method\s+\{:test\}\s+(\w+)/],
  [/\.py$/, /^\s*(?:async\s+)?def\s+(test\w*)/],
  [/\.go$/, /^func\s+(Test\w+)\s*\(/],
  [/\.[cm]?[jt]s$/, /^\s*(?:it|test)\(\s*['"`]([^'"`]+)/],
  [/\.rs$/, /^\s*(?:pub\s+)?(?:async\s+)?fn\s+(\w+)/, /#\[(?:[\w:]+::)?test\b/],
  // null: a Java or C# method, by METHOD below.
  [/\.(java|cs)$/, null, /@\w*Test\b|\[(Fact|Theory|Test|TestMethod)\b/],
];
const CODE_END = /[{};]\s*$/, NOT_CODE = /^\s*(\/\/|\/\*|\*|#\[|@|\[)/;
const marked = (lines, i, mark) => {
  for (let n = i - 1; n >= Math.max(0, i - 10); n--) {
    if (mark.test(lines[n])) return true;
    if (CODE_END.test(lines[n]) && !NOT_CODE.test(lines[n])) return false;
  }
  return false;
};
function localTestsIn(text, path) {
  const kind = LOCAL_TEST.find(([file]) => file.test(path));
  if (!kind) return [];
  const [, head, mark] = kind, lines = String(text).split("\n"), out = [];
  lines.forEach((l, i) => {
    const m = (head || METHOD).exec(l);
    if (m && (!mark || marked(lines, i, mark))) out.push({ name: m[1], line: i + 1 });
  });
  return out.map((t, i) => ({ ...t, end: i + 1 < out.length ? out[i + 1].line - 1 : lines.length }));
}
// The test an annotation at a line belongs to: the next test, when only comments, attributes or blank lines
// sit between them, or else the last test that starts above it. With none, null.
function localTestAt(text, path, line) {
  const tests = localTestsIn(text, path), lines = String(text).split("\n");
  const next = tests.find(t => t.line > line);
  if (next && lines.slice(line, next.line - 1).every(l => /^\s*($|\/\/|#|@|\[|\*|\/\*)/.test(l))) return next;
  return [...tests].reverse().find(t => t.line <= line) || null;
}

// ---------- the files a PR adds or edits ----------
// What a changed file is, for the views: a spec, a test server test (in commons), a test, library code that a
// language ships, the test server's own code or config, or something else, like CI.
// Library code is a source file that an implementation's code folders hold.
function fileKind(repo, path, impl) {
  if (/\.md$/.test(path) && (C.SPEC_REPOS.includes(repo) || /(^|\/)(spec|specification|aws-encryption-sdk-specification|specs)\//.test(path))) return "spec";
  if (repo === C.COMMONS_REPO && /\/test-server\/tests\//.test(path)) return "test server test";
  if (impl && C.isLibraryCode(path)) return "library";
  if (/(^|\/)tests?\/|_test\.\w+$|\.test\.\w+$|Test\.java$/.test(path)) return "test";
  if (/test-server/.test(path)) return "test server";
  return "other";
}
// The changed files of every PR: [{id, repo, path, pr, status, kind, lines, code, removed, lib, lang}]. lines are the
// line numbers the PR adds or edits in its version of the file, code those of them that aren't blank or only a
// comment, and removed the lines it takes out, as text.
// lib and lang name the library code it belongs to, when it does.
function filesOf(prs) {
  const out = [];
  for (const p of prs) for (const f of p.files || []) {
    const impl = C.IMPLEMENTATIONS.find(i => i.repo === p.repo && C.ownsFile(i, f.path) && (!i.dirs || i.dirs.some(d => f.path.startsWith(d))));
    const removed = String(f.patch || "").split("\n").filter(l => l.startsWith("-") && !l.startsWith("---")).map(l => l.slice(1));
    out.push({ id: fileId(p.repo, f.path), repo: p.repo, path: f.path, pr: prId(p), sha: p.sha, status: f.status, kind: fileKind(p.repo, f.path, impl),
      lines: typeof f.patch === "string" ? [...C.addedLines(f.patch)] : null, code: typeof f.patch === "string" ? [...C.addedCode(f.patch, f.path)] : null, added: typeof f.patch === "string" ? addedText(f.patch) : [],
      text: typeof f.patch === "string" ? newSideOf(f.patch) : {}, removed, lib: impl ? impl.lib : null, lang: impl ? impl.lang : null,
      // GitHub's counts of the lines it adds and removes; a patch's own lines when GitHub sent none.
      adds: Number.isInteger(f.additions) ? f.additions : typeof f.patch === "string" ? C.addedLines(f.patch).size : null,
      drops: Number.isInteger(f.deletions) ? f.deletions : typeof f.patch === "string" ? removed.length : null,
      // Whether the reader marked it viewed on GitHub, or null when that wasn't read.
      viewed: typeof f.viewed === "boolean" ? f.viewed : null });
  }
  return out;
}
const addedText = patch => String(patch).split("\n").filter(l => l.startsWith("+") && !l.startsWith("+++")).map(l => l.slice(1));
// The lines of the PR's version of a file that its patch shows, added or unchanged: {line number: text}.
function newSideOf(patch) {
  const out = {};
  let n = 0;
  for (const l of String(patch).split("\n")) {
    const h = l.match(/^@@ -\d+(?:,\d+)? \+(\d+)/);
    if (h) { n = +h[1]; continue; }
    if (n && (l.startsWith("+") || l.startsWith(" "))) out[n++] = l.slice(1);
  }
  return out;
}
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
// The tests in one commons Java test file: [{cls, iface, method, name, line, start, end, spans, methods, rules}].
// name is the display name pattern that JUnit writes each run under: the name in its @KeyringTest,
// @ParameterizedTest or @DisplayName, else "[features] method" for a @KeyringTest, else the method's name.
// line is the test annotation's line, start the method's line, and end the line of the method's closing brace.
// rules are its duvet test annotations: "//= spec/...#section", "//= type=test" and "//# quote" lines in the method.
// The line that declares a file's class or interface, past its comments.
const DECLARATION = /^\s*(?:(?:public|protected|private|abstract|final|static|sealed)\s+)*(class|interface|enum|record)\s+(\w+)/m;
const TEST_ANNOTATION = /^\s*@(\w*Test|TestFactory|TestTemplate)\b/;
const METHOD = /^\s*(?:(?:public|protected|private|static|default|final|synchronized)\s+)*(?:<[^>]+>\s+)?[\w<>[\],.\s]+?\s+(\w+)\s*\(/;
// A line of Java without its strings, characters and // comment, so its brackets can be counted.
const bare = t => t.replace(/"(?:\\.|[^"\\])*"/g, '""').replace(/'(?:\\.|[^'\\])'/g, "''").replace(/\/\/.*$/, "");
const count = (t, ch) => t.split(ch).length - 1;
function testsInSource(text) {
  const lines = String(text).split("\n");
  const decl = String(text).match(DECLARATION) || [];
  const cls = decl[2] || "", iface = decl[1] === "interface";
  const feature = (String(text).match(/@KeyringFeature\(\{?([^)}]*)\}?\)/) || [])[1];
  const features = feature ? [...feature.matchAll(/"([^"]+)"/g)].map(m => m[1]) : [];
  // An annotation's arguments can go on over several lines: k's annotation joined until its brackets close,
  // and the line after it.
  const joined = k => {
    let t = lines[k], j = k;
    while (j + 1 < lines.length && count(bare(t), "(") > count(bare(t), ")")) t += " " + lines[++j].trim();
    return [t.replace(/\s+/g, " "), j + 1];
  };
  const out = [];
  for (let k = 0; k < lines.length; k++) {
    const ann = lines[k].match(TEST_ANNOTATION);
    if (!ann) continue;
    let [t, j] = joined(k);
    const named = t.match(/\bname\s*=\s*"((?:[^"\\]|\\.)*)"/);
    let name = named ? named[1] : null;
    // The method's other annotations, like @DisplayName, come before it.
    while (j < lines.length && /^\s*@/.test(lines[j])) {
      const [u, next] = joined(j);
      const display = u.match(/^\s*@DisplayName\(\s*"((?:[^"\\]|\\.)*)"/);
      if (display && !name) name = display[1];
      j = next;
    }
    const m = j < lines.length && lines[j].match(METHOD);
    if (!m) continue;
    // The method ends where its body's brackets close.
    let depth = 0, opened = false, end = j;
    for (let q = j; q < lines.length; q++) {
      const b = bare(lines[q]);
      depth += count(b, "{") - count(b, "}");
      if (count(b, "{")) opened = true;
      end = q;
      if (opened && depth <= 0) break;
      if (!opened && /;\s*$/.test(b)) break;
    }
    name = name || (ann[1] === "KeyringTest" && features.length ? `[${features.join(", ")}] ${m[1]}` : m[1]);
    out.push({ cls, iface, method: m[1], name, line: k + 1, start: j + 1, end: end + 1, spans: [{ line: k + 1, end: end + 1 }], methods: 1,
      features, rules: testAnnotations(lines, j, end), body: lines.slice(k, end + 1).join("\n") });
    k = end;
  }
  // A test that checks its calls against a model class of the same file, like `Checker.check(new LocalCmcModel(…))`,
  // cites the rules that the model's annotations cite, and those of the classes the model extends.
  const models = modelsIn(lines, cls);
  const rulesOf = (name, seen = new Set()) => {
    const x = models.get(name);
    if (!x || seen.has(name)) return [];
    seen.add(name);
    return [...x.rules, ...rulesOf(x.parent, seen)];
  };
  for (const t of out) {
    const body = t.spans.map(sp => lines.slice(sp.line - 1, sp.end).map(bare).join("\n")).join("\n");
    for (const name of models.keys()) if (new RegExp(`\\b${name}\\b`).test(body)) t.rules.push(...rulesOf(name));
  }
  // Methods whose runs share one name pattern, like "[cmc] {0} {1}", can't be told apart in the report, so
  // they are one test of several methods.
  const merged = [];
  for (const x of out) {
    const same = merged.find(y => y.name === x.name && /\{\d+\}/.test(x.name));
    if (!same) { merged.push(x); continue; }
    same.method += `, ${x.method}`; same.spans.push(...x.spans); same.rules.push(...x.rules); same.methods++;
    same.end = Math.max(same.end, x.end);
    // Its name is the pattern's words; a pattern of no words, like "[cmc]", names its first method.
    const first = same.method.split(", ")[0];
    const words = nameOf(same.name).replace(/^\[[^\]]*\]\s*/, "");
    // "CmcTransitionTest: putCreatesAnEntry and 13 more" read as 14 failures, so it names how many methods.
    same.label = words ? words : `${same.name.replace(/\s*\{\d+\}/g, "").trim()} ${first} and ${same.methods - 1} more method${same.methods === 2 ? "" : "s"}`;
  }
  return merged;
}
// The duvet test annotations in lines from..to: [{target, quote}], from "//= spec/...#section", "//= type=test"
// and "//# quote" lines.
function testAnnotations(lines, from, to) {
  const rules = [];
  for (let q = from; q <= to; q++) {
    const target = lines[q].match(/^\s*\/\/=\s*(spec\/\S+|specification\/\S+)\s*$/);
    if (target) { rules.push({ target: target[1], quote: "", test: false }); continue; }
    const last = rules[rules.length - 1];
    if (last && /^\s*\/\/=\s*type=test\s*$/.test(lines[q])) last.test = true;
    else if (last && /^\s*\/\/#/.test(lines[q])) last.quote += " " + lines[q].replace(/^\s*\/\/#\s?/, "");
  }
  return rules.filter(r => r.test).map(r => ({ target: r.target, quote: r.quote.trim() }));
}
// The classes in a test file other than its own, each with the test annotations in its body and the class it
// extends: Map name -> {parent, rules}.
const NESTED = /^\s*(?:(?:public|protected|private|abstract|final|static|sealed)\s+)*(?:class|record)\s+(\w+)(?:<[^>]*>)?(?:\([^)]*\))?(?:\s+extends\s+(\w+))?/;
function modelsIn(lines, own) {
  const out = new Map();
  for (let k = 0; k < lines.length; k++) {
    const m = lines[k].match(NESTED);
    if (!m || m[1] === own) continue;
    let depth = 0, opened = false, end = k;
    for (let q = k; q < lines.length; q++) {
      const b = bare(lines[q]);
      depth += count(b, "{") - count(b, "}");
      if (count(b, "{")) opened = true;
      end = q;
      if (opened && depth <= 0) break;
    }
    const rules = testAnnotations(lines, k, end);
    if (rules.length || m[2]) out.set(m[1], { parent: m[2] || "", rules });
  }
  return out;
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

// A name pattern as words: its last arguments, the language servers, go, and an argument inside the name
// reads "…", so "the saved map of {0} is current" is "the saved map of … is current".
// A last word that leads into those arguments goes too, with its comma: "must be a key ARN, not {0} {1}" is "must
// be a key ARN". The words are lower case, so "Appendix A" keeps its A.
const LEADS = /,?\s+(not|a|an|the|of|with|without|for|to|and|or|is|than|by|from|in|on|as|at|like)$/;
const nameOf = pattern => { const p = String(pattern), head = p.replace(/(\s*\{\d+\})+\s*$/, "").replace(/\s+$/, "");
  return (head !== p ? head.replace(LEADS, "") : head).replace(/\{\d+\}/g, "…").replace(/\s+/g, " ").trim(); };

// ---------- test results ----------
// A run whose display name left a pattern's argument unfilled, like "... go-v1->rust-v1 {1}", ends in no
// language for the report, which counts it under "(none)". Its name still says the languages, so its counts
// move to them, each counted once. A pass, a failure or a gated run is each language's. A skip whose reason
// names a language, like a known bug declared for go, is that language's own skip, and the other side's
// "skipped because of the other side"; a skip that names neither is both languages' own.
// lead is the first language of the pair, the one that encrypts.
const PAIR_END = /\s+(?:ref:)?([a-z][a-z-]*?)-v\d+(?:->([a-z][a-z-]*?)-v\d+)?(?:\s+\{\d+\})+$/;
function ownLanguages(c, langs) {
  const none = langs.indexOf("(none)"), m = c.n.match(PAIR_END);
  if (none < 0 || !m || !c.r[none].some(Boolean)) return c;
  const pair = [...new Set([m[1], m[2]].filter(Boolean))];
  const r = c.r.map(x => [...x]), [p, f, gated, other, skip] = c.r[none];
  const skips = other + skip;
  const named = pair.filter(l => Object.values(c.why || {}).some(by => by[l]));
  for (const l of pair) {
    const k = langs.indexOf(l);
    if (k < 0) continue;
    const own = !named.length || named.includes(l);
    r[k] = [r[k][0] + p, r[k][1] + f, r[k][2] + gated, r[k][3] + (own ? 0 : skips), r[k][4] + (own ? skips : 0)];
  }
  r[none] = [0, 0, 0, 0, 0];
  const why = {};
  for (const [w, by] of Object.entries(c.why || {})) {
    why[w] = { ...by };
    if (why[w]["(none)"]) { for (const l of (named.length ? named : pair)) why[w][l] = (why[w][l] || 0) + why[w]["(none)"]; delete why[w]["(none)"]; }
  }
  const lead = m[2] ? { [m[1]]: [p, p + f + gated + skips] } : null;
  return { ...c, n: c.n.slice(0, m.index), r, why, lead };
}
// The runs each language led in, from a pair case: {lang: [passed, runs]}. null for a case that isn't a pair.
function leadOf(c) {
  if (c.lead) return c.lead;
  const pairs = Object.entries(c.p || {});
  if (!pairs.length) return null;
  const out = {};
  for (const [k, [p, f, g, o]] of pairs) { const a = k.split(">")[0]; const x = out[a] ??= [0, 0]; x[0] += p; x[1] += p + f + g + o; }
  return out;
}
// One case's runs in one language, from the report's [passed, failed, not supported, skipped by the other
// server, skipped], as counts: {pass, fail, unsupported, bug, contract, partner, skip, bugs: {id: runs}, contracts}.
// partner counts the runs the other side of a pair skipped, like a decrypt after an encrypt that hit a known bug.
// A skip for a known bug counts under bug and its id, and one for a contract exception (a contract test that
// the component's override turns off) under contract with its reason; another skip counts under skip. null
// when the language ran nothing.
const KNOWN_BUG = "KNOWN BUG ";
// The test server writes "CONTRACT EXCEPTION: <reason>". Runs from before it did wrote "<component> contract
// exception: <reason>", which is read too, for any component.
const CONTRACT = /^(?:CONTRACT EXCEPTION|[\w -]*\bcontract exception): /i;
// Drop the spec section a reason starts with, like "multi-keyring.md#onencrypt: ": the rule it names says it.
const dropSection = s => String(s).replace(/^[\w./-]+\.md#[\w-]+:\s*/, "");
function resultOf(counts, why, lang) {
  const [p, f, gated, partner, other] = counts;
  const bugs = {}, contracts = [];
  let contract = 0;
  for (const [w, by] of Object.entries(why || {})) {
    if (!by[lang]) continue;
    if (w.startsWith(KNOWN_BUG)) bugs[w.slice(KNOWN_BUG.length)] = by[lang];
    else if (CONTRACT.test(w)) { contract += by[lang]; contracts.push(dropSection(w.replace(CONTRACT, ""))); }
  }
  const bugRuns = Object.values(bugs).reduce((a, b) => a + b, 0);
  if (!p && !f && !gated && !other && !partner) return null;
  const bug = Math.min(bugRuns, other), con = Math.min(contract, other - bug);
  // The log's reason tally can count more skips than the runs that skipped, like 10 for 9, so each bug's count is
  // capped by the skips too.
  for (const id of Object.keys(bugs)) bugs[id] = Math.min(bugs[id], other);
  return { pass: p, fail: f, unsupported: gated, bug, contract: con, partner, skip: Math.max(other - bug - con, 0), bugs, contracts,
    why: Object.keys(why || {}).filter(w => !w.startsWith(KNOWN_BUG) && !CONTRACT.test(w) && (why[w] || {})[lang]) };
}
// Two results of one test in one language as one: their counts added up.
const COUNTS = ["pass", "fail", "unsupported", "bug", "contract", "partner", "skip"];
function worse(a, b) {
  if (!a) return b;
  if (!b) return a;
  const out = { bugs: { ...a.bugs }, why: [...new Set([...(a.why || []), ...(b.why || [])])], contracts: [...new Set([...(a.contracts || []), ...(b.contracts || [])])],
    message: a.message || b.message };
  for (const k of COUNTS) out[k] = (a[k] || 0) + (b[k] || 0);
  for (const [id, n] of Object.entries(b.bugs || {})) out.bugs[id] = (out.bugs[id] || 0) + n;
  if (a.lead || b.lead) out.lead = [(a.lead || [0, 0])[0] + (b.lead || [0, 0])[0], (a.lead || [0, 0])[1] + (b.lead || [0, 0])[1]];
  return out;
}
// What a result says on its own. state is fail when a run failed, pass when every run passed, mixed when some
// passed and others didn't run, else bug, unsupported, contract or skip by what most runs did. runs is every
// run, and ran whether any passed or failed.
function stateOfResult(r) {
  const runs = COUNTS.reduce((n, k) => n + (r[k] || 0), 0);
  const rest = [["bug", r.bug], ["unsupported", r.unsupported], ["contract", r.contract], ["partner", r.partner], ["skip", r.skip]].sort((a, b) => b[1] - a[1]);
  const state = r.fail ? "fail" : r.pass === runs ? "pass" : r.pass ? "mixed" : rest[0][1] ? rest[0][0] : "skip";
  // A language that led runs of a pair test and passed none of them ran it only on the other side.
  const onlyFollows = !!r.lead && r.lead[1] > 0 && r.lead[0] === 0;
  return { ...r, runs, state, ran: !!(r.pass || r.fail), onlyFollows, bugs: Object.keys(r.bugs || {}), bugRuns: r.bugs || {} };
}
// Whether a run built a language from PR id, or from nothing the links know of (a run with no record).
const builtFrom = (run, lang, id) => !run || !run.built || !run.built[lang] || !run.built[lang].pr || run.built[lang].pr === id;

// ---------- building ----------
function build(inputs) {
  const prs = (inputs.prs || []).map(p => ({ ...p, id: prId(p), name: prName(p) }));
  const files = filesOf(prs);
  const fileAt = new Map(files.map(f => [f.id, f]));
  const edited = editedOf(files);
  // What wasn't read, so a view says "not measured" and never "fine": [{id, kind, lib, lang, pr, what, state, why, url}].
  // kind is tests, fuzz, duvet, findings, lines, unbuilt (a PR whose tests the run didn't build) or read (a read
  // that failed, of what); state is ci (CI still running), none or err.
  const unmeasured = [];
  const note = x => unmeasured.push({ lib: "", lang: "", pr: "", why: "", url: "", what: "", ...x, id: `${x.kind}|${x.lib || ""}|${x.lang || ""}|${x.pr || ""}${x.what ? `|${x.what}` : ""}` });

  // What read.js couldn't read, which makes every count below a floor.
  // feeds says what reads the data: "problems" (a problem kind, so every count is a floor), "views" (only view
  // 2), or "none" (an older copy that a newer one replaced, which is said in the tooltip of nothing).
  for (const e of inputs.readErrors || []) if (e.feeds !== "none")
    note({ kind: "read", lib: e.lib || "", lang: (e.langs || []).join(", "), pr: e.pr || "", what: e.what, state: "err", why: e.why, raw: e.raw || e.why, url: e.url || "", feeds: e.feeds || "problems", rate: !!e.rate, none: !!e.none });

  // ---- rules, the code that cites them, and the components (spec files) they are in ----
  const rules = new Map(), components = new Map();
  const codebases = (inputs.codebases || []).map(c => ({ ...c, from: c.from || "pr" }));
  // Two reports can be built from two versions of a spec, which can word a rule a little differently. A
  // quote that holds the other's words, in the same section, is the same rule.
  const bySection = new Map();
  const componentOf = (spec, title) => {
    const id = specOf(spec);
    if (!components.has(id)) components.set(id, { id, title: title || id, rules: [], codebases: new Set(), readers: new Set() });
    const c = components.get(id);
    if (title && c.title === id) c.title = title;
    return c;
  };
  // A twin is a rule of another report: two rules one report holds side by side are two rules.
  const ruleOf = (spec, r, title, report) => {
    let id = ruleId(spec, r.sec, r.q);
    const sectionKey = `${specOf(spec)}#${String(r.sec).toLowerCase()}`, q = letters(r.q);
    if (!rules.has(id) && q) {
      const twin = closest((bySection.get(sectionKey) || []).filter(x => !x.inReport.has(report)), q);
      if (twin) id = twin.id;
    }
    const component = componentOf(spec, title);
    if (!rules.has(id)) {
      rules.set(id, { id, spec: component.id, section: r.sec, quote: r.q, level: r.lvl || "", component: component.id,
        code: {}, local: {}, exceptions: {}, tests: [], codebases: new Set(), inReport: new Set(), changedInSpec: false, touched: false });
      (bySection.get(sectionKey) || bySection.set(sectionKey, []).get(sectionKey)).push(rules.get(id));
      component.rules.push(id);
    }
    return rules.get(id);
  };
  // The words a test or finding quotes a rule in, when they differ from the report's: rule.reworded.
  const reword = (rule, q) => { const w = String(q || "").trim(); if (w && !(rule.reworded ??= []).includes(w)) rule.reworded.push(w); };
  for (const cb of codebases) {
    if (cb.state !== "done") continue;
    for (const [spec, sp] of Object.entries(cb.specs || {})) {
      // A report that lists a spec but read none of its rules doesn't read it.
      if (sp.reqs.length) componentOf(spec, sp.title).readers.add(cb.key);
      for (const r of sp.reqs) {
        const rule = ruleOf(spec, r, sp.title, cb.key);
        rule.inReport.add(cb.key);
        rule.heading ??= (sp.headings || {})[r.sec];
        if (r.ann.length) rule.asIs = true;
        for (const [kind, src, line, why] of r.ann) {
          const generated = generatedTest(src);
          const path = repoPath(cb.dir, src);
          const at = { codebase: cb.key, repo: cb.repo, sha: cb.ref, path, line };
          if (kind === "C" || kind === "I") (rule.code[cb.key] ??= []).push({ ...at, implied: kind === "I" });
          else if (kind === "T" && !generated) (rule.local[cb.key] ??= []).push(at);
          else if (kind === "E") (rule.exceptions[cb.key] ??= []).push({ ...at, why });
          if (kind !== "T" || !generated) { rule.codebases.add(cb.key); components.get(rule.component).codebases.add(cb.key); }
        }
      }
    }
  }

  // A report with no text for a spec still says which sections its code annotations cite. Each rule of that spec
  // gets them as sectionCode[codebase]: [] when no code annotation of that report cites its section.
  for (const cb of codebases) {
    if (cb.state !== "done") continue;
    for (const [spec, secs] of Object.entries(cb.sections || {})) for (const r of rules.values()) {
      if (r.spec !== specOf(spec)) continue;
      r.sectionCode ??= {};
      r.sectionCode[cb.key] = (secs[String(r.section).toLowerCase()] || []).map(([kind, src, line]) =>
        ({ codebase: cb.key, repo: cb.repo, sha: cb.ref, path: repoPath(cb.dir, src), line, kind }));
    }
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
  // A test is the change's when its file is new, or a line the change adds or edits is inside one of its methods.
  const addedTest = t => {
    const file = t.path ? fileAt.get(fileId(t.repo, t.path)) : null;
    return !!file && (file.status === "added" || file.lines === null || (t.spans || []).some(s => file.lines.some(n => n >= s.line && n <= s.end)));
  };
  // A test is new when its file is, or the change adds the line of its test annotation; else an edit of an old test.
  const newTest = t => {
    const file = t.path ? fileAt.get(fileId(t.repo, t.path)) : null;
    return !!file && (file.status === "added" || file.lines === null || (t.spans || []).some(s => file.lines.includes(s.line)));
  };
  const testOf = (product, lib, t, kind = "test server") => {
    const id = `${product}|${t.cls}|${t.method || t.name}`;
    if (!tests.has(id)) tests.set(id, { id, kind, product, lib, cls: t.cls, method: t.method || "", methods: t.methods || 1,
      name: t.label || nameOf(t.name || t.method || ""), repo: t.repo || null, sha: t.sha || null, path: t.path || null,
      line: t.start || t.line || 0, end: t.end || 0, added: addedTest(t), isNew: newTest(t), features: t.features || [], rules: [], results: {}, runs: 0, unitTest: false });
    return tests.get(id);
  };
  const runs = {};
  for (const [lib, run] of Object.entries(inputs.runs || {})) {
    const product = (C.LIBRARY[lib] || {}).product || lib.toLowerCase();
    // Which PR, or main, each language's results come from: the code the run built it from. The run builds a
    // repository from the PR that the commons PR's Override line names there, at the commit the run recorded,
    // which can be older than the PR's head; a repository the line names no PR in is built from main.
    const from = {}, built = {};
    for (const b of run.built || []) {
      const pr = prs.find(p => p.repo === b.repo && (p.sha === b.commit || p.head === b.ref)) || prs.find(p => p.repo === b.repo && p.named);
      from[b.lang] = pr ? pr.name : "main";
      built[b.lang] = { pr: pr ? pr.id : "", commit: b.commit || "", head: !!pr && pr.sha === b.commit };
    }
    runs[lib] = { state: run.state, why: run.why || "", url: run.url || "", langs: (run.langs || []).filter(l => l !== "(none)"), from, built,
      repo: run.repo || "", sha: run.sha || "", id: run.id || 0, at: run.at || "", conclusion: run.conclusion || "", branch: run.branch || "" };
    // A second PR of the change in a repository the run built from another PR: its tests didn't run.
    // A PR under the built PR in its stack is built with it.
    for (const p of prs) {
      const langs = Object.keys(built).filter(l => built[l].pr && built[l].pr !== p.id && (L_REPO(built[l].pr) === p.repo) && !(p.over || []).includes(built[l].pr));
      if (!langs.length || Object.values(built).some(x => x.pr === p.id)) continue;
      // One line per PR, whichever libraries the runs built.
      const by = prName(prs.find(q => q.id === built[langs[0]].pr));
      const had = unmeasured.find(u => u.kind === "unbuilt" && u.pr === p.id);
      if (had) { had.langs = [...new Set([...had.langs, ...langs])]; had.lang = had.langs.join(", "); had.why = `${had.lang} results are from ${by}`; }
      else note({ kind: "unbuilt", pr: p.id, lang: langs.join(", "), langs, state: "none", why: `${langs.join(", ")} results are from ${by}` });
    }
    if (run.state !== "done") { note({ kind: "tests", lib, state: run.state, why: run.why, url: run.url }); continue; }
    const mine = sourceTests.filter(t => t.path && t.path.startsWith(product + "/"));
    // A run's case belongs to the test of its class whose name pattern it fits; a contract's default
    // methods, like KeyringContract's, are in their interface's file.
    for (const c0 of run.cases) {
      const c = ownLanguages(c0, run.langs);
      const t = mine.find(t => t.cls === c.c && namesRun(t.name, c.n))
        || mine.find(t => (parents.get(c.c) || []).includes(t.cls) && namesRun(t.name, c.n)) || { cls: c.c, method: "", name: c.n };
      const test = testOf(product, lib, t.cls === c.c ? t : { ...t, cls: c.c });
      caseTest.set(`${c.c}\u0000${c.n}`, test.id);
      if (!test.path && t.path) Object.assign(test, { repo: t.repo, sha: t.sha, path: t.path, line: t.start || t.line, end: t.end, features: t.features || [] });
      test.runs++;
      run.langs.forEach((l, li) => {
        // A run of no language server, like a check of the tests' own model, is a unit test of commons.
        if (l === "(none)") {
          if (c.r.some((x, k) => k !== li && x.some(Boolean))) return;
          const r = resultOf(c.r[li], c.why, l);
          if (r) { test.unitTest = true; test.results.commons = worse(test.results.commons, r); }
          return;
        }
        const r = resultOf(c.r[li], c.why, l);
        if (!r) return;
        if (r.fail) r.message = (c.err || {})[l] || "";
        // Each run name is one input of the test, like a key ID kind or an algorithm suite: its result in each language.
        const input = (test.inputs ??= []).find(x => x.name === c.n) || (test.inputs.push({ name: c.n, results: {}, pairs: c.pair ? c.p || {} : null }), test.inputs[test.inputs.length - 1]);
        input.results[l] = r;
        const lead = leadOf(c);
        if (lead) r.lead = lead[l] || [0, 0];
        test.results[l] = worse(test.results[l], r);
      });
    }
    // A test whose file is in the change, though no run ran it yet. A contract's tests run under the classes
    // that implement it, so its own file names no test.
    for (const t of mine) if (fileAt.has(fileId(t.repo, t.path)) && !t.iface) testOf(product, lib, t);
    for (const t of tests.values()) if (t.lib === lib && !t.path) {
      const s = mine.find(x => x.cls === t.cls && namesRun(x.name, t.name));
      if (s) Object.assign(t, { repo: s.repo, sha: s.sha, path: s.path, line: s.start, end: s.end, added: addedTest(s), isNew: newTest(s) });
    }
  }
  for (const t of tests.values()) {
    const s = sourceTests.find(x => x.path === t.path && x.start === t.line);
    // Its source, from its annotation to its last line. A test of a shared contract, like KeyringContract, is in the
    // contract's file; a class that overrides the contract's method has its own source there too.
    if (s) { t.body = s.body; t.bodyLine = s.line; if (s.iface) t.contract = s.cls; }
    // A test that calls its contract's method, like `KeyringContract.super.encryptsAndDecrypts(mpl)`, overrides it.
    const sup = s && !s.iface && (s.body.match(/\b(\w+)\.super\.(\w+)\(/) || null);
    const base = sup && sourceTests.find(x => x.iface && x.cls === sup[1] && x.method === sup[2]);
    if (base) Object.assign(t, { contract: base.cls, contractAt: { repo: base.repo, sha: base.sha, path: base.path, line: base.start }, contractBody: base.body });
    if (s && s.iface) { const own = sourceTests.find(x => x.cls === t.cls && !x.iface && x.method === s.method); if (own) t.overrides = { repo: own.repo, sha: own.sha, path: own.path, line: own.start }; }
    for (const a of s ? s.rules : []) {
      const target = specOf(a.target), at = target.lastIndexOf("#");
      const spec = target.slice(0, at), sec = target.slice(at + 1).toLowerCase(), q = letters(a.quote);
      const here = [...rules.values()].filter(r => r.spec === spec && r.section.toLowerCase() === sec);
      // A test can quote a newer version of the spec than a report holds, like "SHA-384" where the report says
      // "SHA-512": the rule of its section whose words are nearly all the same is that rule, reworded.
      const exact = closest(here, q);
      const near = !exact && q ? here.map(r => [r, overlap(r.quote, a.quote)]).filter(([, n]) => n >= REWORDED).sort((x, y) => y[1] - x[1])[0] : null;
      const rule = exact || (near && near[0]);
      if (rule) { if (!t.rules.includes(rule.id)) t.rules.push(rule.id); if (!rule.tests.includes(t.id)) rule.tests.push(t.id); if (exact) rule.asIs = true; else { (t.reworded ??= []).push(rule.id); reword(rule, a.quote); } }
      // A rule that a spec PR of the change adds is in no report until a library's duvet report reads that PR.
      else if (q && files.some(f => f.kind === "spec" && f.path.endsWith(spec) && letters(f.added.join(" ")).includes(q)))
        (t.specRules ??= []).push({ target: a.target, quote: a.quote || "" });
      else {
        (t.unknownRules ??= []).push(a.target); (t.unknownQuotes ??= []).push(a.quote || "");
        // A report read the spec, so the words are known to be no rule of it.
        if ([...rules.values()].some(r => r.spec === spec)) t.notRules = (t.notRules || 0) + 1;
      }
    }
  }
  // The lines each test ran, in each language, from the run's per-test coverage: test.lines[lang] is
  // {repo, sha, files: {path: [line]}}. A language with none is "not measured".
  const linesAt = new Map(), measured = {};
  const unreadLines = {};
  // The lines each language's line coverage counts, by file: counted[lang][repo|path] is [line], when it was read.
  const counted = {};
  for (const [lib, cov] of Object.entries(inputs.coverage || {})) {
    measured[lib] = [...new Set((cov.rows || []).map(r => r.lang))];
    unreadLines[lib] = cov.unread || [];
    for (const c of cov.counted || []) for (const [path, ls] of Object.entries(c.files)) ((counted[c.lang] ??= {})[lineId(c.repo, path, "").slice(0, -1)] = ls);
    for (const row of cov.rows || []) {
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
  }
  // Each test's run files (read.js statefulOf, audit.js compactRun), on the test whose run they are.
  for (const [lib, rs] of Object.entries(inputs.testRuns || {})) for (const r of rs) {
    const id = caseTest.get(`${r.cls}\u0000${r.name}`), t = id && tests.get(id);
    if (t) (t.testRuns ??= []).push({ ...r, lib });
  }
  // Fuzz cases are tests too: one per class and method, with a result in each language. No fuzz run is not a
  // gap, since fuzz runs only when CI asks for it; a run still going, or one that couldn't be read, is.
  for (const [lib, f] of Object.entries(inputs.fuzz || {})) {
    if (f.state !== "done") { if (f.state !== "none") note({ kind: "fuzz", lib, state: f.state, why: f.why, url: f.url }); continue; }
    const product = (C.LIBRARY[lib] || {}).product || lib.toLowerCase();
    for (const c of f.cases) {
      const t = testOf(product, lib, { cls: c.cls.split(".").pop(), method: `fuzz ${c.method}`, name: `fuzz: ${c.method}` }, "fuzz");
      t.runs++;
      const bug = c.st === "skip" && c.bug;
      t.results[c.lang] = worse(t.results[c.lang], { pass: c.st === "pass" ? 1 : 0, fail: c.st === "fail" ? 1 : 0, unsupported: 0,
        bug: bug ? 1 : 0, skip: c.st === "skip" && !bug ? 1 : 0, bugs: bug ? { [c.bug]: 1 } : {}, message: c.st === "fail" ? c.msg : "" });
    }
  }
  // Local tests: a language's own tests, one per test method its test annotations sit in. When the file
  // couldn't be read, or no test method holds the annotation, the annotation stands for its test.
  const localText = new Map((inputs.localSources || []).map(f => [`${f.repo}|${f.sha}|${f.path}`, f.text]));
  for (const r of rules.values()) for (const [key, list] of Object.entries(r.local)) for (const a of list) {
    const cb = codebases.find(c => c.key === key);
    const text = localText.get(`${a.repo}|${a.sha}|${a.path}`);
    const m = text != null ? localTestAt(text, a.path, a.line) : null;
    const at = m || { name: `the test annotation at line ${a.line}`, line: a.line, end: a.line };
    const id = `local|${a.repo}|${a.path}:${at.line}`;
    if (!tests.has(id)) {
      const file = fileAt.get(fileId(a.repo, a.path));
      const changed = file && (file.lines === null || file.lines.some(n => at.line <= n && n <= at.end));
      tests.set(id, { id, kind: "local", product: null, lib: cb.lib, cls: a.path.split("/").pop(), method: m ? m.name : "", methods: 1, name: at.name,
        repo: a.repo, sha: a.sha, path: a.path, line: at.line, end: at.end, annotations: [], added: !!changed, isNew: !!file && (file.status === "added" || !!changed), rules: [], results: {}, langs: cb.langs, runs: 0 });
    }
    const t = tests.get(id);
    if (!t.annotations.includes(a.line)) t.annotations.push(a.line);
    if (!t.rules.includes(r.id)) t.rules.push(r.id);
    if (!r.tests.includes(id)) r.tests.push(id);
  }
  for (const t of tests.values()) for (const l of Object.keys(t.results)) t.results[l] = stateOfResult(t.results[l]);

  // ---- known bugs: the tests each one skips, and the PRs that add or remove it ----
  const bugs = new Map(), declared = [];
  const bugOf = (id, lib) => bugs.get(id) || bugs.set(id, { id, lib, description: "", langs: {}, added: [], removed: [], tests: [], configs: [] }).get(id);
  for (const [lib, run] of Object.entries(inputs.runs || {})) {
    if (run.state !== "done") continue;
    for (const s of run.servers || []) for (const id of s.bugs || []) {
      const b = bugOf(id, lib);
      b.langs[s.language] ??= [];
      b.configs.push({ lang: s.language, repo: s.repo, path: s.bugPath });
    }
    for (const b of bugs.values()) if (b.lib === lib) b.description ||= ((run.bugCatalog || {})[b.id] || {}).description || "";
  }
  // Each PR's bug-config.json and feature-config.json at its head and base (read.js configs): a bug its head
  // declares and its base doesn't is one the PR adds; one its base declares and its head doesn't, one it takes
  // out. A feature its head marks unsupported and its base doesn't is a decision of the change, not a gap.
  // Only a PR the run built a language from counts for that language.
  for (const c of inputs.configs || []) {
    if (!builtFrom(runs[c.lib], c.lang, c.pr)) continue;
    if (c.bugs) {
      const was = new Set(c.bugs.base), now = new Set(c.bugs.head);
      for (const id of now) if (!was.has(id)) bugOf(id, c.lib).added.push({ pr: c.pr, lang: c.lang });
      for (const id of was) if (!now.has(id)) bugOf(id, c.lib).removed.push({ pr: c.pr, lang: c.lang });
    }
    if (c.unsupported) for (const feature of c.unsupported.head) if (!c.unsupported.base.includes(feature)) declared.push({ lib: c.lib, lang: c.lang, feature, pr: c.pr });
  }
  // A PR of the change that the run didn't build, in the repository of a PR that adds a bug, which edits a file
  // that PR edits and doesn't declare the bug at its head: it may fix the bug.
  for (const b of bugs.values()) for (const a of b.added) {
    const byA = new Set(files.filter(f => f.pr === a.pr).map(f => f.path));
    for (const c of (inputs.configs || []).filter(c => c.pr !== a.pr && L_REPO(c.pr) === L_REPO(a.pr) && c.lang === a.lang && c.bugs && !c.bugs.head.includes(b.id))) {
      const both = files.filter(f => f.pr === c.pr && byA.has(f.path) && f.kind === "library").map(f => f.path);
      if (both.length && !(b.mayFix ||= []).some(x => x.pr === c.pr)) b.mayFix.push({ pr: c.pr, files: both });
    }
  }
  for (const t of tests.values()) for (const [l, r] of Object.entries(t.results)) for (const id of r.bugs) {
    const b = bugOf(id, t.lib);
    (b.langs[l] ??= []).includes(t.id) || b.langs[l].push(t.id);
    b.tests.includes(t.id) || b.tests.push(t.id);
  }
  // Every list of a bug's languages reads them in one order.
  for (const b of bugs.values()) b.langs = Object.fromEntries(Object.entries(b.langs).sort(([a], [c]) => a.localeCompare(c)));

  // ---- which rules the change is about ----
  // A rule is the change's (touched) when a test the change adds or edits cites it, when code the change adds or
  // edits carries its annotation, or when the change edits its spec text. A component is the change's (mine)
  // when one of its rules is; its other rules are old, and only its own view lists them.
  const touched = new Set();
  for (const t of tests.values()) if (t.added) t.rules.forEach(id => touched.add(id));
  for (const r of rules.values()) for (const list of [...Object.values(r.code), ...Object.values(r.local)]) for (const a of list)
    if (fileAt.has(fileId(a.repo, a.path)) && changedAt(fileAt.get(fileId(a.repo, a.path)), a.line)) touched.add(r.id);
  for (const f of files.filter(f => f.kind === "spec")) {
    const added = letters(f.added.join(" "));
    for (const r of rules.values()) if (f.path.endsWith(r.spec) && letters(r.quote) && added.includes(letters(r.quote))) { r.changedInSpec = f.id; touched.add(r.id); }
  }
  const mine = new Set([...touched].map(id => rules.get(id).component));
  for (const r of rules.values()) { r.mine = mine.has(r.component); r.touched = touched.has(r.id); }
  for (const c of components.values()) c.mine = mine.has(c.id);

  // ---- the libraries: each language's code that the change edits, or that has a component of the change ----
  const libraries = new Map();
  const libraryOf = (lib, lang) => {
    const id = libraryId(lib, lang);
    if (!libraries.has(id)) {
      const impl = C.implementationOf(lib, lang);
      const pr = impl && prs.find(p => p.repo === impl.repo);
      const cb = codebases.find(c => c.lib === lib && c.langs.includes(lang));
      // Every PR of the change that edits this library's code, else the PR of its repository.
      const editing = [...new Set(files.filter(f => f.kind === "library" && f.lib === lib && f.lang === lang).map(f => f.pr))];
      libraries.set(id, { id, lib, lang, repo: impl ? impl.repo : "", from: pr ? "pr" : "main", pr: pr ? pr.id : null, prs: editing.length ? editing : pr ? [pr.id] : [],
        edited: edited.has(id), codebase: cb ? cb.key : null });
    }
    return libraries.get(id);
  };
  for (const k of edited) { const [lib, lang] = k.split("|"); libraryOf(lib, lang); }
  for (const cb of codebases) {
    const reads = [...components.values()].some(c => c.mine && c.readers.has(cb.key));
    const edits = cb.langs.some(l => edited.has(libraryId(cb.lib, l)));
    if (reads || edits) for (const l of cb.langs) libraryOf(cb.lib, l);
  }
  // A library the change edits whose duvet report wasn't read is not measured.
  for (const cb of codebases) if (cb.state !== "done" && cb.langs.some(l => edited.has(libraryId(cb.lib, l))))
    note({ kind: "duvet", lib: cb.lib, lang: cb.langs.join(", "), state: cb.state, why: cb.why });

  // ---- the findings that each language PR's CI wrote ----
  const findings = [];
  for (const p of prs) {
    if (p.findings === null && p.repo !== C.COMMONS_REPO && files.some(f => f.pr === p.id && f.kind === "library"))
      note({ kind: "findings", pr: p.id, state: p.wait && !p.wait.done && !p.wait.never ? "ci" : "none", why: "its CI wrote no pr-findings for its head" });
    for (const f of p.findings || []) {
      const impl = C.IMPLEMENTATIONS.find(i => i.repo === p.repo && f.file && C.ownsFile(i, f.file) && (!i.dirs || i.dirs.some(d => f.file.startsWith(d))));
      findings.push({ ...f, pr: p.id, repo: p.repo, sha: p.sha, lib: impl ? impl.lib : null, lang: impl ? impl.lang : null });
    }
  }
  // A language the change edits whose test server run wrote no per-test coverage: which lines each test runs is
  // not measured there.
  for (const lib of Object.keys(inputs.coverage || {})) for (const k of edited) {
    const [l, lang] = k.split("|");
    // A language whose coverage read failed has its own "couldn't read" line.
    if (l === lib && (runs[lib] || {}).state === "done" && runs[lib].langs.includes(lang) && !measured[lib].includes(lang) && !(inputs.coverage[lib].unread || []).includes(lang))
      note({ kind: "lines", lib, lang, state: "none", why: `the ${lang} test server wrote no per-test coverage` });
  }
  // Duvet test reach: whether each test annotation's test runs the code under its rule's annotation, in the
  // words of summaries/duvet.js reachOf, so the grid, view 1 and every tab read a finding the same way.
  // rule is the change's rule the finding is about, matched as ruleOf matches a twin, or by nearly the same words, or "".
  const reach = [];
  // A finding whose quote is in nearly the same words as a rule of its section is about that rule, as a test's
  // annotation is.
  const ruleOfFinding = (target, q) => {
    const [spec, sec = ""] = String(target).split("#"), id = ruleId(spec, sec, q);
    if (rules.has(id)) { rules.get(id).asIs = true; return id; }
    const here = bySection.get(`${specOf(spec)}#${sec.toLowerCase()}`) || [];
    const l = letters(q), twin = closest(here, l);
    if (twin) { twin.asIs = true; return twin.id; }
    const near = l ? here.map(r => [r, overlap(r.quote, q)]).filter(([, n]) => n >= REWORDED).sort((x, y) => y[1] - x[1])[0] : null;
    if (near) reword(near[0], q);
    return near ? near[0].id : "";
  };
  for (const cb of codebases) if (cb.reach && cb.reach.state === "done") for (const x of cb.reach.findings || []) {
    const verdict = D.reachOf(x);
    if (verdict === "not-checked") continue;
    const t = x.test_annotation || {}, req = x.requirement || {}, hit = x.hit || null;
    reach.push({ codebase: cb.key, lib: cb.lib, langs: cb.langs, from: cb.from, state: x.state, verdict, repo: t.repository || cb.repo, sha: t.commit || cb.ref,
      path: t.path || "", line: t.line || 0, target: req.target || "", quote: req.quote || "", rule: ruleOfFinding(req.target || "", req.quote || ""),
      regions: x.regions || (x.implementations || []).map(i => ({ path: i.path, line: i.line, region: i.region })), hit: hit && { path: hit.path, line: hit.line },
      codeRepo: cb.repo, codeSha: cb.reach.commit || cb.ref, why: verdict === "cant-check" ? C.blindWhy(cb.lib, cb.langs[0]) : "" });
  }

  // A rule that the change's tests, findings and annotations quote only in other words, like "SHA-384" where a
  // report says "SHA-512", is the change's words. The report's words are rule.reportQuote, by the reports
  // rule.inReport names.
  for (const r of rules.values()) if ((r.reworded || []).length && !r.asIs)
    Object.assign(r, { reportQuote: r.quote, quote: r.reworded[0], reworded: r.reworded.slice(1) });

  return { source: inputs.source || "", prs, stale: inputs.stale || [], above: inputs.above || [], files, codebases, edited,
    rules: [...rules.values()].map(r => ({ ...r, codebases: [...r.codebases], inReport: [...r.inReport] })),
    components: [...components.values()].map(c => ({ ...c, codebases: [...c.codebases], readers: [...c.readers] })),
    measured, unreadLines, counted, codeLines: codeLinesOf(inputs.libSources), sources: sourcesOf(inputs.libSources), testsOnLine: Object.fromEntries(linesAt), tests: [...tests.values()], bugs: [...bugs.values()], libraries: [...libraries.values()],
    findings, reach, unmeasured, runs, declared, mutation: inputs.mutation || [],
    mutantSources: Object.fromEntries((inputs.mutantSources || []).map(f => [`${f.repo}|${f.sha}|${f.path}`, String(f.text).split("\n")])),
    // The Proofs and Examples checks' reads, by library, passed through: summaries/proofs.js and examples.js data.
    proofs: inputs.proofs || {}, examples: inputs.examples || {},
    // The transition maps and fixed run files of the tests whose cases are a map's cells (read.js statefulOf), by library.
    stateful: inputs.stateful || {},
    // Every test's run files, by library, for the page of a whole test server run.
    testRuns: inputs.testRuns || {},
    checkSources: Object.fromEntries((inputs.checkSources || []).map(f => [`${f.repo}|${f.sha}|${f.path}`, String(f.text).split("\n")])),
    testSources: Object.fromEntries((inputs.sources || []).map(f => [`${f.repo}|${f.sha}|${f.path}`, String(f.text).split("\n")])),
    // While read.js still reads the checks: {left}, how many haven't ended. The first line then says "so far".
    ...(inputs.reading ? { reading: inputs.reading } : {}) };
}

// ---------- looking things up ----------
// Each kind of thing's list in the links and the field that is its id. A kind that things.js adds names its
// own list, so looking it up needs no entry here.
const LISTS = { rule: ["rules", "id"], test: ["tests", "id"], bug: ["bugs", "id"], component: ["components", "id"], library: ["libraries", "id"],
  file: ["files", "id"], pr: ["prs", "id"], codebase: ["codebases", "key"], unmeasured: ["unmeasured", "id"] };
const INDEX = new WeakMap();
// The thing of kind with id: list names its list in the links ("rules") and key its id field, for a kind not in LISTS.
function get(links, kind, id, list = null, key = "id") {
  if (!INDEX.has(links)) INDEX.set(links, new Map());
  const by = INDEX.get(links), [name, field] = list ? [list, key] : LISTS[kind] || [];
  if (!name || !links[name]) return null;
  if (!by.has(name)) by.set(name, new Map(links[name].map(x => [x[field], x])));
  return by.get(name).get(id) || null;
}
// The duvet report that one language's library reads: its own, or its Dafny repository's.
const codebaseOf = (links, lib, lang) => links.codebases.find(c => c.lib === lib && c.langs.includes(lang)) || null;
// A codebase's name for a reader: "rust", or "Dafny" for the report that every Dafny-built language shares.
// codebaseLangs names those languages once, for a tooltip or the library's view.
const codebaseName = cb => cb.label === "dafny" ? "Dafny" : cb.label;
const codebaseLangs = cb => cb.label === "dafny" ? `Dafny builds ${cb.langs.join(", ")}` : "";
// What GitHub says a check did, by its conclusion: failed, or was cancelled. Both block a required check.
const CHECK_FAILED = ["FAILURE", "TIMED_OUT", "STARTUP_FAILURE", "ACTION_REQUIRED", "ERROR"], CHECK_CANCELLED = ["CANCELLED"];

const Links = { dropSection, build, testsInSource, namesRun, resultOf, ownLanguages, leadOf, worse, stateOfResult, filesOf, fileKind, editedOf, letters, closest, ruleId, fileId, lineId, libraryId,
  repoPath, localTestsIn, localTestAt, specOf, prId, prName, short, get, LISTS, codebaseOf, codebaseName, codebaseLangs, changedAt, nameOf, generatedTest, overlap, REWORDED, CHECK_FAILED, CHECK_CANCELLED, COUNTS };
if (node) module.exports = Links;
else window.ChangeLinks = Links;
})();
