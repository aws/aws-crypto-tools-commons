// dashboard/change/things.js: the kinds of things a reader can open, what each is related to, and the two views'
// models, which the web page (view.js) and Kiro (the extension's thing.js) only draw.
// Lucas calls each kind an index: a small piece of information that leads to everything related to it.
// The kinds go into kinds.js's registry, which problems.js reads too. To add a kind, add one entry with
// ChangeKinds.add (with its problem kinds, when it has some); to add a relation, add one entry to a kind's relations.
// The view of one thing is the same for every kind: what it is, its code, why it matters, its problems, then one
// section per relation.
// The change view's folds are the change kind's relations, so a relation added there is a new fold.
//
// A kind is {id, name, kindName, list, key, find, title, quote, within, relations}:
//   list, key  the list in the links that holds things of the kind, and the field that is their id; find(links, id)
//              is used instead for a kind that isn't one list, like a line of code
//   title      its first line, which says what it is; quote is a rule's text, on a line of its own; kindName(x),
//              when given, names the kind above the title in place of name, like "Local test"; short(x), when
//              given, names it in fewer words, like a tab's title "Component Multi-Keyring"
//   code, why  code(x, links) answers its code as items, each in the file view (view); why(x, links, problems) says
//              in one or two plain sentences why it matters, from the links alone. The page shows both after
//              what it is and before what it links to.
//   within     whether a problem is the thing's: on it, or on something inside it. When not given, a problem is the
//              thing's when it is on the thing, or on a thing whose componentsOf holds it
//   componentsOf(x, links)  the components a thing is part of, like a rule's or a test's, which a component's
//              view and its problems read
//   relations  [{id, name, fold, when, label, icon, actions, panel, items}]: items(x, links, problems) answers the related things, each
//              {text, sub, state, open, children}. state is "bad", "warn", "ci" (CI is still running), "ok",
//              "none" (not measured) or "info" (a fact, neither good nor bad). open is what a click opens:
//              {kind, id} for another thing, {code: {repo, sha, path, line}}, or {url}. children nest items, like
//              a PR's folders and files. fold is "look" (the items that need a look show, and the rest fold) or
//              "all". when(x, links) says whether the relation applies, and label(items, x, links) names its fold.
//              On the change, icon is the fold's icon in Kiro, and actions puts the change's buttons (Squash and
//              merge all, Ask Kiro to review all) under the fold. panel, a number, puts the relation in Kiro's
//              bottom panel, in that order, under the cursor's test or line.
//   edit       on an item, a view or a title: where the item's text lives, so Kiro can edit it in place (the
//              extension's edit.js reads it; the web page doesn't). value is the text as the file has it, which
//              can differ from the words shown. A text in a file is {value, file: {repo, sha, path}, how, line,
//              end, key}: how is "comment" (the comment lines line to end), "lines" (code, line to end),
//              "contract" (a @ContractException reason in line to end), "json" (a "key": "value" string) or
//              "rename" (every "value" string in files, and in commons' Java). A PR's title or description is
//              {value, pr, field}. An item's codeEdit is the same for its code, and a view's titleEdit for its h1.
(() => {
"use strict";
const node = typeof module !== "undefined";
const L = node ? require("./links.js") : window.ChangeLinks;
const P = node ? require("./problems.js") : window.ChangeProblems;
const C = node ? require("../checks.js") : window.Checks;
const K = node ? require("./kinds.js") : window.ChangeKinds;
// cases.js and audit.js load after this file in a page, so they are looked up when they are used.
const Cases = () => node ? require("./cases.js") : window.ChangeCases;
const Audit = () => node ? require("./audit.js") : window.ChangeAudit;

const fileName = p => String(p).split("/").pop();
// A test that checks a run of calls against a model (tests-support's Stateful or Checker), so it writes run files.
const { plural, andList } = P;
const quote = r => `“${P.cut(P.quoteOf(r.quote), 110)}”`;
// A rule's whole text, for its own view. A quote that stops at its keyword or a colon, like "This set of keys
// MUST", goes on in the spec, as a list under it, so it ends in "…": its title names the section to read.
const fullQuote = r => { const q = P.quoteOf(r.quote); return `“${q}${/(MUST|SHOULD|MAY|NOT|REQUIRED|:)$/.test(q.trim()) ? " …" : ""}”`; };
const code = (repo, sha, path, line) => ({ code: { repo, sha, path, line } });
const LOOK = new Set(["bad", "warn", "ci"]);

// ---------- results ----------
// A pair test's words in a language, which start with its pairs, like "rust encrypts, rust decrypts: passes"; "" when it has none.
const pairsOf = (t, l, links) => (t.results[l] || {}).partner && links ? pairWords(t, l, links, true) || "" : "";
// A test's result in one language, in words and a state: ok when every run passed, or when every run it could
// run passed and the rest skipped only because the pair's other side can't run them. A run that a PR of the
// change marks unsupported, or a contract exception, is by design, so it reads as a fact (info).
// named is false for a list of tests, whose rows are short: the test's tab names the bug.
// full keeps a known bug's whole name, for a test's own tab; a list cuts it.
// pair is true when the words are a pair test's, which name their languages already.
function resultOf(t, l, links, opts = {}) {
  const x = resultOfRuns(t, l, links, opts);
  return pairsOf(t, l, links) ? { ...x, pair: true } : x;
}
function resultOfRuns(t, l, links, { named = true, full = false } = {}) {
  const r = t.results[l];
  if (!r) return { words: "not run", state: "none" };
  // A pair test's runs where the other side skipped say which sides: "rust encrypts, rust decrypts: passes; skipped with go".
  // One known bug is named by what it is, so the row says why it skips without a click.
  const ids = Object.keys(r.bugRuns || {}).filter(k => r.bugRuns[k]), b = named && links && ids.length === 1 && (links.bugs || []).find(x => x.id === ids[0]);
  const bugWords = b && b.description ? b.description.replace(/\.$/, "") : "";
  const words = pairsOf(t, l, links) || P.runWords(r, full ? bugWords : P.cut(bugWords, 90));
  if (r.fail) return { words, state: "bad" };
  if (r.pass === r.runs) return { words, state: "ok" };
  if (r.pass && r.partner && !r.bug && r.pass + r.partner >= r.runs) return { words, state: "ok" };
  const bug = r.bugs[0];
  if (!r.pass && r.contract === r.runs) return { words, state: "info" };
  if (!r.pass && r.unsupported === r.runs && links && (links.declared || []).some(d => d.lang === l && t.features.includes(d.feature)))
    // The PR's mark is why it isn't supported, so the words are the mark alone: "MPL#1979 marks it unsupported".
    return { words: `${L.short((links.declared.find(d => d.lang === l && t.features.includes(d.feature))).pr)} marks it unsupported`, state: "info" };
  // A known bug is listed once, under Found in existing code, so its skips here are a fact, not a second ⚠.
  // So are the runs a pair's other side skipped, which are its own skips, listed there too.
  if ((bug || r.partner) && (r.bug || 0) + (r.pass || 0) + (r.contract || 0) + (r.partner || 0) >= r.runs) return { words, state: "info", bug };
  return { words, state: "warn", bug };
}
// The results of a test in each language, one item per language.
function resultItems(t, links) {
  const run = links.runs[t.lib] || {};
  if (t.kind === "local") return (t.langs || []).map(l => ({ text: `${l}: a local test, which only ${l}'s own CI runs`, state: "info", open: code(t.repo, t.sha, t.path, t.line) }));
  if (run.state && run.state !== "done") return [{ text: run.state === "ci" ? "CI is still running" : `No results: ${run.why || "no run yet"}`, state: run.state === "ci" ? "ci" : "none" }];
  if (t.unitTest) { const x = resultOf(t, "commons", links); return [{ text: `Unit test, with no test server: ${x.words}`, state: x.state }]; }
  const langs = [...new Set([...(run.langs || []), ...Object.keys(t.results)])].filter(l => l !== "commons").sort();
  // A contract exception is one fact for every language.
  // Its reason shows under What it does, from the test's @ContractException, so it isn't said again here.
  if (P.byContract(t)) return [{ text: `Every language skips it: this component turns this shared test off${t.body && /@ContractException/.test(t.body) ? "" : `: ${(Object.values(t.results)[0].contracts || [])[0] || ""}`}`, state: "info" }];
  // A pair test that passes every run in every language is one item that counts the runs the way its list row
  // does: each run is a pair, so a language's own count, like 11 of 36, is the runs it is one side of.
  const led = pairRuns(t), ran = langs.filter(l => t.results[l]);
  // Languages with the same words, and no failure message of their own, share one item: the words are said once.
  const out = led ? [{ langs: ran, words: `passes all ${led} runs, one for each pair of languages`, pair: "", state: "ok", sub: "" }] : [], same = new Map();
  for (const l of led ? langs.filter(l => !t.results[l]) : langs) {
    const x = resultOf(t, l, links, { full: true }), pair = (t.results[l] || {}).partner ? pairWords(t, l, links) : "", msg = (t.results[l] || {}).message;
    const key = !pair && !msg && `${x.state}|${x.words}|${x.bug || ""}`;
    if (key && same.has(key)) { same.get(key).langs.push(l); continue; }
    const i = { langs: [l], words: x.words, pair, state: x.state, sub: msg ? P.cut(msg, 200) : "", open: x.bug ? { kind: "bug", id: x.bug } : undefined };
    if (key) same.set(key, i);
    out.push(i);
  }
  // Each language's run opens its own page; languages that share a row each get one under it, named by the
  // language alone and with no mark, since the row says their words and their mark.
  const runOf = l => ({ kind: "run", id: `${t.id}|${l}` });
  return out.map(({ langs, words, pair, ...i }) => ({ ...i, text: pair || `${P.andList(langs)}: ${words}`, open: i.open || runOf(langs[0]),
    ...(langs.length > 1 ? { children: langs.map(l => ({ text: l, open: runOf(l) })) } : {}) }));
}
// One test's runs in one language, by "<test id>|<language>": what they did, where they ran, and the entry the
// test server run's reports gave.
function runPageOf(links, id) {
  const at = String(id).lastIndexOf("|"), t = L.get(links, "test", String(id).slice(0, at)), lang = String(id).slice(at + 1);
  if (!t || !lang) return null;
  return { id, test: t, lang, result: t.results[lang] || null, run: links.runs[t.lib] || {} };
}
// A pair test's runs in one language, by the other side: "rust encrypts, rust decrypts: passes. rust with go and java: skipped,
// because those don't support the multi feature (MPL#1978)". A pair's counts are [passed, failed, not supported,
// skipped]. "" when the test has no pairs.
function pairWords(t, l, links, short = false) {
  const sum = {};
  for (const i of t.inputs || []) for (const [k, v] of Object.entries(i.pairs || {})) {
    const [a, b] = k.split(">");
    if (a !== l && b !== l) continue;
    const o = a === l ? b : a, x = sum[o] || (sum[o] = [0, 0, 0, 0]);
    v.forEach((n, j) => { x[j] += n || 0; });
  }
  if (!Object.keys(sum).length) return "";
  const others = Object.keys(sum).filter(o => o !== l);
  const how = x => x[1] ? (x[0] ? `${x[0]} pass, ${x[1]} fail` : "fails") : x[0] && !x[2] && !x[3] ? "passes" : x[0] ? "passes some runs" : "skipped";
  const parts = [];
  if (sum[l]) parts.push(`${l} encrypts, ${l} decrypts: ${how(sum[l])}`);
  const by = new Map();
  for (const o of Object.keys(sum).filter(o => o !== l).sort()) {
    const w = how(sum[o]), r = t.results[o] || {}, partner = w === "skipped" && !!r.unsupported && r.unsupported === r.runs;
    const why = w !== "skipped" ? "" : partner
      ? (() => { const d = (links.declared || []).find(d => d.lang === o && (t.features || []).includes(d.feature)); const f = d ? d.feature : (t.features || [])[0];
          return `because those don't support the ${f ? `${f} feature` : "test"}${d ? ` (${L.short(d.pr)})` : ""}`; })()
      : Object.keys(r.bugRuns || {}).length ? `because a known bug skips the other side (${Object.keys(r.bugRuns).join(", ")})` : "because the other side skipped";
    const k = `${w}|${why}`;
    (by.get(k) || by.set(k, { w, why, partner, langs: [] }).get(k)).langs.push(o);
  }
  if (short) {
    // Pairs skipped because the other language doesn't support the test are said on that language's own words.
    const own = sum[l] ? [`${l} encrypts, ${l} decrypts: ${how(sum[l])}`] : [], with_ = [...by.values()].filter(x => !own.length || !x.partner);
    return [...own, ...with_.map(x => `${x.w} with ${x.langs.length === others.length && others.length > 2 ? `the ${others.length} other languages` : P.andList(x.langs)}`)].join("; ");
  }
  // A pair skipped because the other language doesn't support the test is said on that language's own row.
  for (const x of by.values()) if (!x.partner) parts.push(`${l} with ${P.andList(x.langs)}: ${x.w}${x.why ? `, ${x.why}` : ""}`);
  return parts.join(". ");
}
// A pair test that passes every run: how many runs it has, or 0. Each run is a pair of languages, which each
// language counts, so the count is of the runs each language led, not one language's.
function pairRuns(t, omit = new Set()) {
  const rs = Object.keys(t.results).filter(l => !omit.has(l)).map(l => t.results[l]);
  const led = rs.reduce((n, r) => n + ((r.lead || [])[0] || 0), 0);
  return rs.length > 1 && rs.every(r => r.lead && r.runs && r.pass === r.runs) && led < rs.reduce((n, r) => n + r.runs, 0) ? led : 0;
}
// "passes in rust; not supported in go, java" for a test, with each language's counts when its runs differ.
// omit holds the languages whose words a fold has already said once, above its tests.
// only is the one language every test of the list runs in, which its first line names, so it isn't said again.
function summaryOf(t, links, omit = new Set(), only = "") {
  if (t.unitTest) return `unit test, ${resultOf(t, "commons", links).words}`;
  if (P.byContract(t)) return "skipped in every language: this component turns this shared test off";
  const langs = Object.keys(t.results).filter(l => !omit.has(l)), led = pairRuns(t, omit);
  if (led) return `passes all ${led} runs, one for each pair of languages`;
  const by = {};
  // A language a PR of the change marks unsupported is counted: the test's tab names the PR, in each language.
  const pairs = new Set();
  for (const l of Object.keys(t.results).filter(l => !omit.has(l))) {
    const pr = declaredBy(t, l, links), x = pr ? { words: `${L.short(pr)} marks it unsupported` } : resultOf(t, l, links, { named: false });
    if (x.pair) pairs.add(x.words);
    (by[x.words] ??= []).push(l);
  }
  // A pair's words name their language already, like "rust encrypts, rust decrypts: passes".
  // One result in every language, of three or more, is said once: "passes in every language".
  const all = !omit.size && Object.keys(by).length === 1 && langs.length > 2;
  // Then every language ran the same runs, and passed them all: the count says nothing a list of tests needs.
  if (all && Object.values(t.results).every(r => r.runs && r.pass === r.runs && !r.partner)) return "passes in every language";
  // Each result starts with its languages: "rust: passes 5 runs; go, java, net: 3 of 5 runs pass, …". Its run
  // counts are each language's own.
  if (all) return `${Object.keys(by)[0]} in every language`;
  return Object.entries(by).map(([w, ls]) => only && ls.length === 1 && ls[0] === only ? w
    : ls.length === 1 && pairs.has(w) ? w
    : `${andList(ls.sort())}: ${w}`).join("; ")
    || (omit.size ? "the change marks it unsupported, as said above" : "not run yet");
}
// The PR of the change that marks a test unsupported in a language, or "".
const declaredBy = (t, l, links) => { const r = t.results[l];
  const d = r && !r.pass && r.unsupported === r.runs && (links.declared || []).find(d => d.lang === l && t.features.includes(d.feature));
  return d ? d.pr : ""; };
// Tests as items, where a PR of the change that marks several of them unsupported is said once, in a first line.
function testItems(tests, links) {
  const by = new Map();
  for (const t of tests) for (const l of Object.keys(t.results)) { const pr = declaredBy(t, l, links);
    if (pr) { const x = by.get(pr) || by.set(pr, { tests: new Set(), langs: new Set() }).get(pr); x.tests.add(t.id); x.langs.add(l); } }
  const said = [...by].filter(([, x]) => x.tests.size > 1);
  const omitOf = t => new Set(Object.keys(t.results).filter(l => said.some(([pr]) => declaredBy(t, l, links) === pr)));
  // When every test left runs in one language, the first line says it, and each test says only how it does.
  const left = [...new Set(tests.flatMap(t => Object.keys(t.results).filter(l => !omitOf(t).has(l))))];
  const only = said.length === 1 && left.length === 1 ? left[0] : "";
  const head = said.map(([pr, x]) => ({ text: `${L.short(pr)} marks ${x.tests.size === tests.length ? `all ${x.tests.size}` : `${x.tests.size} of these`} tests unsupported in ${andList([...x.langs].sort())}${only ? `, so they run only in ${only}` : ""}`,
    state: "info", head: true, open: { url: prUrl(links, pr) } }));
  return [...head, ...tests.map(t => testItem(t, links, omitOf(t), only))];
}
// A test as one item. It needs a look when it fails, runs in no language, or cites no rule, as problems.js says.
function testItem(t, links, omit = new Set(), only = "") {
  const rs = Object.values(t.results), run = links.runs[t.lib] || {};
  const fail = rs.some(r => r.state === "fail"), nowhere = t.kind !== "local" && rs.length && !rs.some(r => r.ran) && !P.byContract(t);
  // A test whose every annotation quotes text that is no rule cites no rule either.
  const noRule = P.citesNoRule(t) || (t.added && !t.rules.length && (t.unknownRules || []).length > 0);
  const words = t.kind === "local" ? `a local test in ${andList(t.langs || [])}` : run.state === "ci" ? "CI is still running" : summaryOf(t, links, omit, only);
  // ok only when every run in every language passed; a language whose runs differ needs a look. A known bug that
  // skips it somewhere needs a look too: ⚠, and first in a list with the other tests that need one.
  const results = Object.keys(t.results).map(l => resultOf(t, l, links)), states = results.map(x => x.state);
  const bugged = results.some(x => x.bug);
  // One that quotes text that is no rule is counted under Not measured, not in "N new tests cite no rule", so it says so apart.
  // parts are the sub's words one by one, so a list can say the ones every test shares once (hoisted).
  // keys name each part, so a list whose title says a part, like "8 new tests cite no rule", drops it by key (hoisted).
  const named = [[noRule && (P.citesNoRule(t) ? "cites no spec requirement" : "quotes no spec requirement's text"), P.citesNoRule(t) ? "noRule" : "quotesOnly"], [nowhere && "runs in no language", "nowhere"], [words, "result"]].filter(([w]) => w);
  const parts = named.map(([w]) => w);
  return { text: P.testName(t), bug: bugged, parts, keys: named.map(([, k]) => k), sub: parts.join(" · "),
    state: fail || nowhere ? "bad" : noRule ? "warn" : run.state === "ci" ? "ci" : t.kind === "local" ? "ok"
      : states.includes("warn") || bugged ? "warn" : states.includes("ok") ? "ok" : states.length && states.every(x => x === "info") ? "info" : "none",
    open: { kind: "test", id: t.id } };
}

// Tests as a list, each once, the ones that need a look first. The rules they cite are in the Rules tab.
// When every test is of one class, like AwsKmsKeyringTest, the list leaves the class out of each name.
function testList(tests, links) {
  const rank = { bad: 0, warn: 1, ci: 2, info: 3, ok: 4, none: 5, old: 6 };
  const items = testItems(tests, links).map((i, n) => ({ i, n })).sort((a, b) => (a.i.head ? -1 : 0) - (b.i.head ? -1 : 0) || rank[a.i.state] - rank[b.i.state] || a.n - b.n).map(x => x.i);
  return hoisted(items, tests);
}
// Items that all say the same words, like "cites no rule · passes in rust" under each of 7 tests, say them once,
// in a first line, and each item keeps only its own words. When every test is of one class, like CachingCmmTest,
// the items leave the class out of each name.
// Only a list of tests says its shared words that way. says names the keys of the parts that the tab's title
// already says, like "noRule" under "12 new tests cite no rule": no row says them again.
function hoisted(items, tests, says = []) {
  const rows = items.filter(i => !i.head);
  if (rows.length < 2 || !rows.every(r => r.open && r.open.kind === "test")) return items;
  // An item that carries its parts, as a test's does, is never split; another's sub is.
  const parts = i => (i.parts || String(i.sub || "").split(" · ").filter(Boolean)).filter((w, k) => !says.includes((i.keys || [])[k]));
  const shared = parts(rows[0]).filter(w => rows.every(r => parts(r).includes(w)));
  const classes = new Set(tests.map(t => t.cls)), prefix = classes.size === 1 ? `${[...classes][0]}: ` : "";
  // A result most of them say, like "passes in every language" under 33 of 39 tests, is said once too, and each
  // item with another result keeps it. Only a row's last part, its result, is said once this way. Every row has a
  // result, so a row without the usual one shows its own. A part like "cites no rule" stays on its rows.
  const counts = new Map();
  for (const r of rows) { const w = parts(r).slice(-1)[0]; if (w && !shared.includes(w)) counts.set(w, (counts.get(w) || 0) + 1); }
  const [most, n] = [...counts].sort((a, b) => b[1] - a[1])[0] || ["", 0];
  const usual = n >= 3 && n * 2 > rows.length ? most : "";
  const out = items.map(i => i.head ? i : { ...i, text: prefix && i.text.startsWith(prefix) ? i.text.slice(prefix.length) : i.text,
    parts: undefined, keys: undefined, sub: parts(i).filter(w => !shared.includes(w) && w !== usual).join(" · ") });
  const heads = [shared.length && { text: `Same for every test below: ${shared.join(" · ")}`, state: "info", head: true },
    usual && { text: `${usual}, unless a row says otherwise`, state: "info", head: true }].filter(Boolean);
  return [...heads, ...out];
}

// What a PR does to a file's lines, both sides as GitHub counts them, like "adds 85 lines, removes 77".
function changeWords(f) {
  const adds = f.adds != null ? f.adds : (f.lines || []).length, drops = f.drops || 0;
  return [adds && `adds ${plural(adds, "line")}`, drops && `removes ${adds ? drops : plural(drops, "line")}`].filter(Boolean).join(", ") || "changes no line";
}

// A rule's section as the spec's heading says it, like "OnEncrypt". A report too old to hold headings gives
// only the anchor, so its words stand in: "get-encryption-materials" is "Get encryption materials".
const sectionName = r => r.heading || String(r.section).replace(/-/g, " ").replace(/^./, c => c.toUpperCase());

// ---------- a test, for a reader who hasn't read its Java ----------
const isNote = l => /^\s*\/\/[=#]/.test(l);
// A plain comment's words; an empty "//", which joins duvet annotations, is none.
const commentOf = l => { const m = l.match(/^\s*\/\/\s?(.*)$/); return m && m[1].trim() ? m[1] : m ? "" : undefined; };
// Each side of a test, as its own comment says it, like "child keyring's OnEncrypt fails: fails". A side is a run of
// statements between blank lines; one with no comment of its own says so, with its first line, so the gap shows.
// A test that only calls its contract's method takes the contract's sides. A contract with no comment that the
// change doesn't edit isn't the change's to fix, so it is one plain row. links is the change, when known.
function scenarioItems(t, links = null) {
  // The statements inside the method's braces, past its annotations and comments.
  const own = String(t.body || "").split("\n"), open0 = own.findIndex(l => /\{\s*$/.test(l));
  const useContract = t.contractBody && own.slice(open0 + 1, -1).filter(l => l.trim() && commentOf(l) === undefined).length <= 1;
  const lines = useContract ? t.contractBody.split("\n") : own, at = useContract ? t.contractAt : { repo: t.repo, sha: t.sha, path: t.path, line: t.bodyLine || t.line };
  const open = k => code(at.repo, at.sha, at.path, at.line + k);
  const first = lines.findIndex(l => /\{\s*$/.test(l)), body = lines.map((l, k) => [l, k]).slice(first + 1, -1);
  const blocks = [[]];
  // A block that starts with a duvet annotation checks the side above it, so it is part of that side.
  for (const x of body) {
    if (!x[0].trim()) { if (blocks[blocks.length - 1].length) blocks.push([]); continue; }
    const cur = blocks[blocks.length - 1];
    if (!cur.length && isNote(x[0]) && blocks.length > 1) { blocks.pop(); blocks[blocks.length - 1].push(x); } else cur.push(x);
  }
  // A block that starts with an assertion checks the side above it.
  for (let k = blocks.length - 1; k > 0; k--) { const first = blocks[k].find(([l]) => commentOf(l) === undefined);
    if (first && /^\s*(assert|verify|expect)/.test(first[0]) && blocks[k - 1].some(([l]) => commentOf(l) === undefined)) blocks.splice(k - 1, 2, [...blocks[k - 1], ...blocks[k]]); }
  // A comment with a blank line under it still names the side that follows it.
  for (let k = blocks.length - 2; k >= 0; k--) if (!blocks[k].some(([l]) => commentOf(l) === undefined) && blocks[k].some(([l]) => commentOf(l)))
    blocks.splice(k, 2, [...blocks[k], ...blocks[k + 1]]);
  const out = [];
  // A test that overrides a contract method with code of its own: its "scenario: outcome" comments say what it does,
  // and its other statements, like the keyring it builds, are not sides.
  const override = !!t.contractBody && !useContract;
  const sides = blocks.filter(b => b.some(([l]) => !isNote(l) && commentOf(l) === undefined));
  const firstSide = sides.findIndex(b => b.some(([l]) => !isNote(l) && commentOf(l)));
  const missing = [];
  sides.forEach((b, k) => {
    const notes = b.filter(([l]) => !isNote(l) && commentOf(l));
    const stmt = b.find(([l]) => commentOf(l) === undefined);
    // Each "<scenario>: <outcome>" comment is a row of its own; a comment line with no colon goes on the one above.
    const rows = [];
    // A comment line goes on the row above only while that row's scenario hasn't reached its colon.
    for (const [l, k] of notes) { const w = commentOf(l).trim(), last = rows[rows.length - 1];
      if (last && !last.text.includes(": ")) { last.text += ` ${w}`; last.end = k; } else rows.push({ text: w, k, end: k }); }
    if (notes.length) out.push(...rows.map(r => ({ text: r.text, state: "info", open: open(r.k), edit: commentEdit(r.text, at, r.k, r.end) })));
    // Code before the first commented side sets the sides up and isn't a side. A later side with no comment is
    // counted, and said once below.
    else if (!override && firstSide >= 0 && firstSide < k) missing.push(stmt);
  });
  // A test whose code has no "scenario: outcome" comment at all is one row, which opens its code.
  const none = !out.length && sides.length;
  if (none && useContract && links && !links.files.some(f => f.repo === at.repo && f.path === at.path))
    return [{ text: `Runs the shared test “${spaced(t.method)}”`, state: "info", open: open(0) }];
  if (none && (override || useContract || firstSide < 0)) return [...(useContract ? [{ text: `From ${t.contract}'s ${t.method}`, state: "info", head: true, open: open(0) }] : []),
    { text: useContract ? `${t.contract}'s ${t.method} has no "scenario: outcome" comment` : override ? `It overrides ${t.contract}'s ${t.method} with code that has no "scenario: outcome" comment`
      : `Its code has no "scenario: outcome" comment`, state: "warn", open: open(0) }];
  if (missing.length) out.push({ text: `${plural(missing.length, "side")} ${missing.length === 1 ? "has" : "have"} no "scenario: outcome" comment`, sub: missing[0][0].trim(), state: "warn", open: open(missing[0][1]) });
  if (useContract) out.unshift({ text: `From ${t.contract}'s ${t.method}`, state: "info", head: true, open: open(0) });
  // An empty body is a test that doesn't apply here, when a @ContractException says why.
  const why = String(t.body || "").match(/@ContractException\(\s*reason\s*=\s*((?:"(?:[^"\\]|\\.)*"\s*\+?\s*)+)/);
  if (!out.length && why) { const reason = [...why[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(m => m[1].replace(/\\(.)/g, "$1")).join("");
    return [{ text: `It doesn't apply here: ${L.dropSection(reason)}`, state: "info", open: open(0),
      edit: { value: reason, file: fileOf(t), how: "contract", line: t.bodyLine || t.line, end: (t.bodyLine || t.line) + own.length - 1 } }]; }
  return out.length ? out : [{ text: "Its body is empty", state: "warn", open: open(0) }];
}
// Where an item's text is, for editing it in place (KINDS' edit). at is {repo, sha, path, line}; the comment is the
// lines from k to end under at.line.
const fileOf = x => ({ repo: x.repo, sha: x.sha || "", path: x.path });
const commentEdit = (value, at, k, end) => at && at.path ? { value, file: fileOf(at), how: "comment", line: at.line + k, end: at.line + end } : undefined;
// A method's code, from its first line, as an edit of those lines.
const linesEdit = (value, at) => at && at.path && value ? { value, file: fileOf(at), how: "lines", line: at.line, end: at.line + String(value).split("\n").length - 1 } : undefined;
// A known bug's library's bug-list.json in commons, or null for a library with no test server.
const bugList = b => { const product = ((C.LIBRARY || {})[b.lib] || {}).product; return product ? { repo: C.COMMONS_REPO, sha: "", path: `${product}/test-server/config/bug-list.json` } : null; };
// ---------- mutation reasons ----------
// In Node, compare.js reads the mutation summary from Checks.summaries, as a page's script tags give it.
const cmpOf = () => {
  if (!node) return window.Compare;
  C.summaries = C.summaries || {};
  if (!C.summaries.mutation) C.summaries.mutation = require("../summaries/mutation.js");
  return require("../components/compare.js");
};
const NO_REASON = "No reason yet";
// A component's mutation run, from the links: {comp, data}, or null.
const mutationOf = (links, compId) => (links.mutation || []).find(x => x.comp && (x.comp.spec || x.comp.id) === compId && x.data && x.data.mutation) || null;
// A component's not caught mutants by reason: [{title, why, n, total}], No reason yet first, only those with mutants.
function reasonRowsOf(links, compId) {
  const cmp = cmpOf(), m = mutationOf(links, compId);
  return cmp && m ? cmp.reasonRows(m.comp, m.data).rows.filter(r => r.total) : [];
}
// One reason of a component, id "<component>|<title>": its why, and each of its not caught mutants in each language,
// with the repository and commit its run read.
function reasonOf(links, id) {
  const at = id.indexOf("|"), compId = id.slice(0, at), title = id.slice(at + 1);
  const cmp = cmpOf(), m = mutationOf(links, compId);
  const row = cmp && m && cmp.reasonRows(m.comp, m.data).rows.find(r => r.title === title);
  if (!row) return null;
  const mutants = [];
  // The reasons file a run read, in commons, where the reason's title and why are written.
  const reasonsFile = ((C.summaries || {}).mutation || {}).reasonsFile || (() => null);
  let file = null;
  for (const impl of m.comp.implementations || []) {
    const r = m.data.mutation[`${impl.lib}|${impl.lang}`];
    if (!r || r.status !== "done") continue;
    const repo = (C.implementationOf(impl.lib, impl.lang) || {}).repo || "";
    for (const part of r.parts || []) file ||= reasonsFile(part.results);
    for (const { part, mutants: ms } of cmp.rowMutants(r, title)) {
      const sha = (part.results.summary || {}).commit || ((part.art || {}).workflow_run || {}).head_sha || "";
      for (const x of ms) mutants.push({ ...x, lang: impl.lang, lib: impl.lib, repo, sha, page: mutantId(compId, impl, x) });
    }
  }
  return { id, comp: compId, compName: m.comp.name || compId, title, why: row.why, mutants, file };
}
// A mutant's page id: its component, library, language, file and line, and its change, then its column, as one line
// can have two mutants of the same change, like two `!` deleted.
const mutantId = (compId, impl, m) => [compId, impl.lib, impl.lang, `${m.file}:${m.line}`, encodeURIComponent(m.description || m.kind || ""), ...(m.column != null ? [m.column] : [])].join("|");
// The JUnit id in a mutant's killed_by, like "[class:a.b.AwsKmsKeyringTest]/[test-template:kmsKeyIdMustBeValid(...)]",
// as the change's test it names, or null.
const killerOf = (links, k) => { const j = String(k).match(/\[class:(?:[\w$]+\.)*([\w$]+)\]\/\[[\w-]+:([\w$]+)/);
  return j ? links.tests.find(t => t.cls === j[1] && String(t.method).split(", ").includes(j[2])) || null : null; };
// One mutant, by mutantId: the entry its run wrote, with where it is and which run and artifact it came from.
function mutantOf(links, id) {
  const [compId, lib, lang, at, desc, col] = String(id).split("|");
  const m = mutationOf(links, compId), r = m && m.data.mutation[`${lib}|${lang}`];
  if (!r || r.status !== "done" || !at) return null;
  const file = at.slice(0, at.lastIndexOf(":")), line = +at.slice(at.lastIndexOf(":") + 1), description = decodeURIComponent(desc || "");
  const repo = (C.implementationOf(lib, lang) || {}).repo || "";
  // cmpOf loads the mutation summary, in Node too, whose reasonsFile is the file a run read its reasons from.
  cmpOf();
  const reasonsFile = ((C.summaries || {}).mutation || {}).reasonsFile || (() => null);
  for (const part of r.parts || []) {
    const whys = new Map(((part.results.reasons || {}).list || []).map(x => [x.title, x.why]));
    const x = (part.results.mutants || []).find(y => y.file === file && y.line === line && (y.description || y.kind || "") === description && (col === undefined || String(y.column) === col));
    if (!x) continue;
    const art = part.art || {}, run = (art.workflow_run || {}).id;
    const sha = (part.results.summary || {}).commit || (art.workflow_run || {}).head_sha || "";
    return { id, entry: x, ...x, comp: compId, compName: m.comp.name || compId, lib, lang, repo, sha, reason: whys.has(x.reason) ? x.reason : NO_REASON, why: whys.get(x.reason) || "", reasonsFile: reasonsFile(part.results),
      runUrl: repo && run ? `https://github.com/${repo}/actions/runs/${run}` : "", artifact: art.name || "", artifactUrl: repo && run && art.id ? `https://github.com/${repo}/actions/runs/${run}/artifacts/${art.id}` : "" };
  }
  return null;
}
// The lines around a mutant's line, its own line marked, when the change read the file: "" when it didn't.
function aroundOf(links, x, n = 3) {
  const lines = (links.sources || {})[`${x.repo}|${x.file}`];
  if (!lines || !x.line) return "";
  const from = Math.max(1, x.line - n), to = Math.min(lines.length, x.line + n);
  return lines.slice(from - 1, to).map((l, i) => `${String(from + i).padStart(4)} ${from + i === x.line ? "▶" : " "} ${l}`).join("\n");
}

// The mutants a test caught, from the mutation results' killed_by: a JUnit id like
// "[class:a.b.AwsKmsKeyringTest]/[test-template:kmsKeyIdMustBeValid(...)]" names its class and method.
function killsOf(t, links) {
  const out = [];
  for (const { comp, data } of links.mutation || []) for (const [key, r] of Object.entries((data || {}).mutation || {})) {
    if (!r || r.status !== "done") continue;
    const lang = key.split("|")[1], impl = (comp.implementations || []).find(i => `${i.lib}|${i.lang}` === key);
    for (const p of r.parts || []) for (const m of (p.results || {}).mutants || []) {
      if (m.status !== "killed") continue;
      const mine = [].concat(m.killed_by || []).some(k => { const j = String(k).match(/\[class:(?:[\w$]+\.)*([\w$]+)\]\/\[[\w-]+:([\w$]+)/); return j && j[1] === t.cls && t.method.split(", ").includes(j[2]); });
      if (!mine) continue;
      const repo = impl ? (C.implementationOf(impl.lib, impl.lang) || {}).repo : "", sha = (p.results.summary || {}).commit || ((p.art || {}).workflow_run || {}).head_sha || "";
      const text = `\`${m.description || m.kind || "a change"}\` at ${fileName(m.file)}:${m.line}`;
      if (!out.some(x => x.lang === lang && x.text === text)) out.push({ lang, text, state: "ok", open: impl ? { kind: "mutant", id: mutantId(comp.spec || comp.id, impl, m) } : repo ? code(repo, sha, m.file, m.line) : undefined });
    }
  }
  return out;
}
// The mutants a test caught as one row per language, "go: 10 mutants caught", which opens to the list.
function killItems(t, links) {
  const by = new Map();
  for (const { lang, ...m } of killsOf(t, links)) (by.get(lang) || by.set(lang, []).get(lang)).push(m);
  // Languages with the same count share a row: "go, java and net: 2 mutants caught each". Under it is each mutant,
  // which opens its own page.
  const byCount = new Map();
  for (const [lang, ms] of [...by].sort(([a], [b]) => a.localeCompare(b))) (byCount.get(ms.length) || byCount.set(ms.length, []).get(ms.length)).push(lang);
  return [...byCount].map(([n, langs]) => ({ text: `${andList(langs)}: ${plural(n, "mutant")} caught${langs.length > 1 ? " each" : ""}`, state: "ok",
    children: langs.flatMap(l => by.get(l).map(m => ({ ...m, text: langs.length > 1 ? `${l}: ${m.text}` : m.text }))) }));
}
// A cell of the inputs grid: what one input did in one language.
function cellOf(r, links) {
  if (!r) return { text: "–", state: "none" };
  if (r.fail) return { text: "fails", state: "bad", tip: r.message || "" };
  const runs = ["pass", "fail", "unsupported", "bug", "contract", "partner", "skip"].reduce((n, k) => n + (r[k] || 0), 0);
  if (r.pass && r.pass === runs) return { text: "passes", state: "ok" };
  const bug = Object.keys(r.bugs || {})[0];
  // A known bug is to look at, as on the test file's grid; its name is the cell's tip, and its tab opens from the cell.
  if (bug) return { text: "known bug", state: "warn", tip: bug, bug, open: { kind: "bug", id: bug } };
  if (r.unsupported) return { text: "not supported", state: "info" };
  if (r.contract) return { text: "doesn't apply", state: "info" };
  if (r.partner) return { text: "skipped by its pair", state: "info" };
  return { text: r.pass ? `${r.pass} of ${runs} pass` : "skipped", state: "warn" };
}
// The test's inputs, each run name a row, as a grid with one column per language. Rows that pass in every language
// are one line. A pair input, encrypted in one language and decrypted in another, counts its pairs.
function inputItems(t, links) {
  const langs = [...new Set(t.inputs.flatMap(i => Object.keys(i.results)))].filter(l => l !== "commons").sort();
  // An input's name past the words every input's name starts with, which are the test's own.
  const bare = i => i.name.replace(/^\[[^\]]*\]\s*/, "") || i.name, names = t.inputs.map(i => bare(i).split(" "));
  let same = 0;
  while (names.length > 1 && names.every(w => w.length > same + 1 && w[same] === names[0][same])) same++;
  const label = i => bare(i).split(" ").slice(same).join(" ");
  // Each input opens its own page, with each language's result and the report's entry.
  const rows = t.inputs.map((i, n) => { const cells = langs.map(l => cellOf(i.results[l], links));
    return { name: label(i), cells, open: { kind: "input", id: `${t.id}|${n}` },
    pairs: i.pairs ? (() => { const ps = Object.values(i.pairs); return `${ps.filter(p => p[0] && !p[1]).length} of ${plural(ps.length, "pair")} pass`; })() : "" }; });
  // One grid: the page says the inputs to look at first and folds the ones that pass everywhere (html.js gridHtml).
  const items = [{ text: plural(rows.length, "input"), state: rows.some(r => r.cells.some(c => c.state === "bad")) ? "bad" : "info", grid: { cols: langs, rows } }];
  return items;
}
// Whether the test runs the code under each rule it cites, in each language. The language's duvet test reach report
// answers when it has a finding for the test's annotation of the rule (links.reach, read through summaries/duvet.js
// reachOf, as the grid and view 1 read it). Else, where per-test coverage was read, this works it out the same way:
// a line it ran under the rule's annotation. The rules whose code a language's coverage can't see are one item.
function reachItems(t, links) {
  const out = [], blind = new Map(), skipped = new Map();
  const cant = (l, r, why, open) => { const b = blind.get(l) || blind.set(l, { why, rules: [] }).get(l); b.rules.push({ text: quote(r), state: "none", open: { kind: "rule", id: r.id }, code: undefined, at: open, id: r.id }); };
  // The rules reach didn't check in a language, by reason, so a reason is said once over its rules.
  const skip = (l, r, why) => { const k = `${l}|${why}`, b = skipped.get(k) || skipped.set(k, { l, why, rules: [] }).get(k); b.rules.push(r); };
  const findingOf = (r, l) => (links.reach || []).find(x => x.rule === r.id && x.langs.includes(l) && x.path === t.path && t.line <= x.line && x.line <= (t.end || t.line));
  const langs = [...new Set([...Object.keys(t.lines || {}), ...(links.reach || []).filter(x => x.path === t.path && t.line <= x.line && x.line <= (t.end || t.line)).flatMap(x => x.langs)])];
  // Two cited rules whose cut quotes read the same start with their sections.
  const cut = r => P.cut(P.quoteOf(r.quote), 60), cited = t.rules.map(id => L.get(links, "rule", id)).filter(Boolean);
  const name = r => cited.some(o => o !== r && cut(o) === cut(r)) ? `${sectionName(r)}: “${cut(r)}”` : `“${cut(r)}”`;
  // The languages whose duvet test reach checked one of this test's annotations, which can say which it didn't check.
  const checked = new Set((links.reach || []).filter(x => x.path === t.path && t.line <= x.line && x.line <= (t.end || t.line)).flatMap(x => x.langs));
  // Why reach has no finding for a rule in a language: no code of it to check, or the change edits neither the
  // annotation nor its code, and on a PR reach checks only those.
  // A reach run over every annotation, like main's, skips none for being unchanged, so it gives no reason it knows.
  const unchecked = (r, l) => { const cb = L.codebaseOf(links, t.lib, l), sec = cb && (r.sectionCode || {})[cb.key], code = cb ? r.code[cb.key] || [] : [];
    return sec && !sec.length ? `no ${l} annotation cites its section, so there is no code to check`
      : cb && !sec && !code.length ? `no ${l} annotation cites it, so there is no code to check`
      : code.length && code.every(a => a.implied) ? `its ${l} annotation is an implication, which has no code to check`
      : cb && cb.reach && cb.reach.mode === "changed" ? "this change edits neither its annotation nor its code, and reach checks only those"
      : ""; };
  for (const id of t.rules) {
    const r = L.get(links, "rule", id);
    if (!r) continue;
    for (const l of langs) {
      const x = findingOf(r, l);
      if (!x && checked.has(l) && !(t.lines || {})[l]) { skip(l, r, unchecked(r, l)); continue; }
      if (x) {
        const reg = (x.regions || [])[0] || {};
        // Reach names the annotation's line; the row links the first line of code under it, which the test ran.
        const hitAt = x.hit ? firstCode(links, x.codeRepo, x.hit.path, x.hit.line) : 0;
        if (x.verdict === "reached") out.push({ text: `${l}: reaches its code for ${name(r)}`, sub: x.hit ? `${fileName(x.hit.path)} line ${hitAt}` : "", state: "ok",
          open: x.hit ? code(x.codeRepo, x.codeSha, x.hit.path, hitAt) : { kind: "rule", id: r.id }, reached: { l, r, file: x.hit ? fileName(x.hit.path) : "", line: hitAt } });
        else if (x.verdict === "cant-check") cant(l, r, x.why, reg.path ? code(x.codeRepo, x.codeSha, reg.path, (reg.region || [reg.line])[0]) : null);
        else out.push({ text: `${l}: doesn't reach its code for ${name(r)}`, sub: reg.path ? `its code is at ${fileName(reg.path)}:${(reg.region || [reg.line])[0]}` : "", state: "warn",
          open: reg.path ? code(x.codeRepo, x.codeSha, reg.path, (reg.region || [reg.line])[0]) : { kind: "rule", id: r.id } });
        continue;
      }
      const at = (t.lines || {})[l];
      if (!at) continue;
      const notes = Object.values(r.code).flat().filter(a => a.repo === at.repo);
      // No annotation of the rule is read in that language's code, so nothing says where its code is.
      if (!notes.length) { skip(l, r, unchecked(r, l)); continue; }
      const a = notes[0], counts = ((links.counted || {})[l] || {})[`${a.repo}|${a.path}`];
      const ran = at.files[a.path] || [];
      // The rule's code: from the first line the coverage counts below its annotation to the next annotation below
      // that line, so stacked annotations over one block of code all reach it. With no count, the nearest annotation.
      // With the file's source, the code is its lines from the first below the annotation while their indent is no less.
      const source = (links.codeLines || {})[`${a.repo}|${a.path}`];
      const top = source && source.find(([n]) => n > a.line);
      const block = top && (() => { const out = []; for (const [n, ind] of source.filter(([n]) => n >= top[0])) { if (ind < top[1]) break; out.push(n); } return out; })();
      const first = top ? top[0] : counts && counts.find(n => n > a.line && n - a.line <= RULE_REACH);
      const next = first && Math.min(...links.rules.flatMap(x => Object.values(x.code).flat()).filter(y => y.repo === a.repo && y.path === a.path && y.line > first).map(y => y.line), first + RULE_REACH);
      const inCode = n => n >= first && n < next && (!block || block.includes(n));
      const n0 = first ? ran.find(inCode) : null;
      const hit = n0 ? [a.path, n0] : !counts && !source ? Object.entries(at.files).flatMap(([p, ls]) => ls.map(n => [p, n])).find(([p, n]) => rulesAt(links, at.repo, p, n).some(x => x.rule.id === id)) : null;
      // The coverage can't tell when it counts no line of that code.
      if (!hit && counts && (!first || !counts.some(inCode))) { cant(l, r, C.blindWhy(t.lib, l), code(a.repo, a.sha, a.path, first || a.line)); continue; }
      out.push(hit ? { text: `${l}: reaches its code for ${name(r)} at ${fileName(hit[0])}:${hit[1]}`, state: "ok", open: code(at.repo, at.sha, hit[0], hit[1]), reached: { l, r, file: fileName(hit[0]), line: hit[1] } }
        : { text: `${l}: doesn't reach its code for ${name(r)}`, sub: `annotation at ${fileName(a.path)}:${a.line}`, state: "warn", open: code(a.repo, a.sha, a.path, a.line) });
    }
  }
  // A language that reaches the code of several rules says so once. Under it is one row per line it reached, in
  // file and line order, with the rules reached there. Stacked annotations over one line share its row.
  const byPlace = (x, y) => x.file.localeCompare(y.file) || x.line - y.line;
  const allOf = n => n === 2 ? "both spec requirements" : `all ${n} spec requirements`;
  for (const l of langs) {
    const ok = out.filter(i => i.reached && i.reached.l === l);
    if (ok.length < 2) continue;
    const all = ok.length === cited.length ? allOf(ok.length) : plural(ok.length, "spec requirement");
    const places = [];
    for (const x of ok.map(i => ({ ...i.reached, open: i.open })).sort(byPlace)) {
      const p = x.file && places.find(p => p.file === x.file && p.line === x.line);
      if (p) p.rules.push(x.r); else places.push({ ...x, rules: [x.r] });
    }
    out.splice(out.indexOf(ok[0]), 0, { text: `${l}: reaches the code of ${all} it cites`, state: "ok",
      children: places.map(x => ({ text: x.file ? `${x.file} line ${x.line}` : name(x.r),
        sub: !x.file ? "" : x.rules.length === ok.length ? allOf(ok.length) : x.rules.map(name).join(" · "), state: "ok", open: x.open })) });
    for (const i of ok) out.splice(out.indexOf(i), 1);
  }
  for (const i of out) delete i.reached;
  // A reason is said once, over the rules it is for, which open from under it.
  for (const b of skipped.values()) out.push({ text: b.rules.length === 1 ? `${b.l}: can't check its code for ${name(b.rules[0])}` : `${b.l}: can't check the code of ${plural(b.rules.length, "spec requirement")} it cites`,
    sub: b.why || "its run has no finding for this test's annotation of it", state: "none", rules: b.rules.map(r => r.id), open: b.rules.length === 1 ? { kind: "rule", id: b.rules[0].id } : undefined,
    children: b.rules.length > 1 ? b.rules.map(r => ({ text: name(r), state: "none", open: { kind: "rule", id: r.id } })) : undefined });
  // Said once per language, with its cause. What it checks lists the rules, so several aren't listed again here.
  for (const [l, b] of blind) out.push({ text: b.rules.length === 1 ? `${l}: can't check whether it reaches its code for ${b.rules[0].text}` : `${l}: can't check whether it reaches the code of ${plural(b.rules.length, "spec requirement")} it cites`,
    sub: `because ${b.why}`, state: "none", rules: b.rules.map(r => r.id), open: b.rules.length === 1 ? b.rules[0].at || b.rules[0].open : undefined });
  return out;
}

// ---------- each language's code of a rule or a component ----------
// Whether view 1 says that the change's new code in a language cites no spec rule.
const unreadIn = (ps, cb) => ps.some(p => p.kind === "component-unread" && p.codebase === cb.key);
// The duvet reports that a component's library reads: every report of a library whose spec folders hold the
// component, and every report that reads its spec.
function codebasesOf(links, component) {
  const folder = component.split("/")[0], c = L.get(links, "component", component) || { readers: [] };
  return links.codebases.filter(cb => c.readers.includes(cb.key) || (C.LIBRARY[cb.lib] || { specs: [] }).specs.includes(folder));
}
// Why a report can't match its annotations of a spec to rules: it has them but not the spec's text. "" when it can.
function textlessWhy(cb, spec) {
  const hit = Object.entries(cb.textless || {}).find(([k]) => L.specOf(k) === spec);
  return hit ? `its duvet report has no text for this spec, so the ${plural(hit[1], "annotation")} it reads, in code and tests, can't be matched to spec requirements` : "";
}
// A report's row for a spec it holds annotations of but no text for: not measured, never "no annotation cites it".
function textlessRow(cb, spec) {
  const why = textlessWhy(cb, spec);
  return why ? { text: `${L.codebaseName(cb)}: not measured`, sub: why, state: "none" } : null;
}
// A rule's row from the sections that a report's code annotations cite, for a report with no text for the rule's
// spec: whether any cites the rule's section. null when the report holds no annotation of the spec.
// Whether every annotation of a list is an exception.
const onlyExceptions = list => list.every(a => a.kind === "E");
// Whether a report with no text for the rule's spec has annotations in its section, each for another of its rules.
const othersOnly = (r, cb, links) => { const list = (r.sectionCode || {})[cb.key] || [];
  return list.length > 0 && !onlyExceptions(list) && list.every(a => a.kind === "E" || ownersOf(links, r, a)); };
function sectionRow(r, cb, links) {
  const list = (r.sectionCode || {})[cb.key];
  if (!list) return null;
  const name = L.codebaseName(cb), old = !P.editsComponent(links, cb, r.component);
  if (!list.length) return { text: `${name}: no annotation in its section${old ? " (an old gap)" : ""}`, state: old ? "old" : "bad",
    sub: "", open: { kind: "library", id: L.libraryId(cb.lib, cb.langs[0]) } };
  // Every annotation of the section is for another of its rules: no annotation cites this one.
  const unknown = list.filter(a => a.kind !== "E" && !ownersOf(links, r, a)), exOnly = onlyExceptions(list);
  if (othersOnly(r, cb, links)) return { text: `${name}: no annotation cites it${old ? " (an old gap)" : ""}`, state: old ? "old" : "bad",
    sub: `no annotation of #${r.section} quotes it`, open: code(list[0].repo, list[0].sha, list[0].path, list[0].line) };
  const at = unknown[0] || list[0];
  return { text: `${name}: can't tell if its ${exOnly ? "exception" : "annotation"} at ${fileName(at.path)} line ${at.line} is for this spec requirement or another of its section`, state: "info",
    sub: "", open: code(at.repo, at.sha, at.path, at.line) };
}
// A component's row for a report with no text for its spec: how many of its sections the report's code
// annotations cite, and how many of its rules a test runs the code of, as duvet test reach found. Rules and
// sections are each counted out of their own total. null when the report holds no annotation of the spec.
function sectionsRow(c, cb, links) {
  const rs = c.rules.map(id => L.get(links, "rule", id)).filter(r => r && (r.sectionCode || {})[cb.key]);
  if (!rs.length) return null;
  const secs = [...new Set(rs.map(r => r.section))], cited = secs.filter(s => rs.some(r => r.section === s && r.sectionCode[cb.key].length)).length;
  // Reach that checked only a PR's changed annotations says nothing of the rules it didn't check, so the count is
  // of the rules it checked, as testedWords says. A MAY rule needs no test, so it isn't counted.
  const seen = (links.reach || []).filter(x => x.codebase === cb.key), gap = c.rules.map(id => L.get(links, "rule", id)).filter(r => r && P.gapRule(r));
  const checked = gap.filter(r => seen.some(x => x.rule === r.id));
  const reached = checked.filter(r => seen.some(x => x.rule === r.id && x.verdict === "reached")).length;
  const of = checked.length === gap.length ? `of its ${plural(gap.length, "spec requirement")}` : `of the ${checked.length} checked`;
  const words = `annotations cite ${cited} of its ${plural(secs.length, "section")}${reached ? ` · a test runs the code of ${reached} ${of}` : ""}`;
  return { text: `${L.codebaseName(cb)}: ${words}`, words, sub: "", state: "info", open: { kind: "library", id: L.libraryId(cb.lib, cb.langs[0]) } };
}
// A rule's row from duvet test reach alone, for a report that has no text for the rule's spec: reach still names the
// annotation and whether each test that cites the rule runs its code. null when reach checked no test of the rule.
function reachRow(r, cb, links) {
  const seen = (links.reach || []).filter(x => x.codebase === cb.key && x.rule === r.id);
  if (!seen.length) return null;
  const at = (seen.find(x => (x.regions || []).length) || { regions: [] }).regions[0];
  const n = v => seen.filter(x => x.verdict === v).length, ok = n("reached"), miss = n("not-reached"), cant = n("cant-check");
  const words = [ok && WAYS_OF_TESTS.reached.words(ok), miss && `${plural(miss, "test annotation")} of it never ${miss === 1 ? "reaches" : "reach"} its code`,
    cant && `coverage can't see the code under ${cant === 1 ? "1 test's" : `${cant} tests'`} annotation`].filter(Boolean).join("; ");
  return { text: `${L.codebaseName(cb)}: ${at ? `annotation at ${fileName(at.path)} line ${at.line}` : "an annotation"} · ${words}`, sub: "from duvet test reach",
    state: miss ? "bad" : ok ? "ok" : "info", open: at ? code(cb.repo, seen[0].codeSha, at.path, at.line) : { kind: "library", id: L.libraryId(cb.lib, cb.langs[0]) } };
}
// How many of a report's rules have a test that runs in its languages, and, when duvet test reach read the report,
// how many have a test known to run the rule's code: {words, all}. all is true when every rule has both.
function testedWords(cb, rs, ran, links) {
  // Reach that checked only a PR's changed annotations says nothing of the rules it didn't check.
  const seen = (links.reach || []).filter(x => x.codebase === cb.key), checked = rs.filter(r => seen.some(x => x.rule === r.id));
  // Both counts are of the same rules: "annotations cite 50 of 51 rules · tests that run cite all 51".
  const tested = `tests that run cite ${ran === rs.length && ran > 1 ? `all ${ran}` : ran}`;
  if (!checked.length) return { words: tested, all: ran === rs.length, missed: 0, cant: 0 };
  const known = checked.filter(r => seen.some(x => x.rule === r.id && x.verdict === "reached")).length;
  const cant = checked.filter(r => !seen.some(x => x.rule === r.id && x.verdict === "reached") && seen.some(x => x.rule === r.id && x.verdict === "cant-check")).length;
  // Say so when every rule reach didn't check is an implication, which has no code to run.
  const notes = r => (r.code || {})[cb.key] || [];
  const implied = rs.filter(r => !checked.includes(r) && notes(r).length && notes(r).every(a => a.implied || a.kind === "I")).length;
  const why = implied && implied === rs.length - checked.length ? ` (${implied === 1 ? "the other is an implication" : `the other ${implied} are implications`}, with no code to run)` : "";
  return { words: `${tested} · a test runs the code of ${known} ${checked.length === rs.length ? "of them" : `of the ${checked.length} checked${why}`}${cant ? `, and coverage can't see the code of ${cant}` : ""}`, all: ran === rs.length && known === rs.length,
    missed: checked.length - known - cant, cant };
}
// A component's line for one language: the one count that needs a look, the first of these, else that all are fine.
// The full counts go in its tooltip (tip).
function langLook(name, n, cited, ran, t) {
  if (cited < n) return `${name}: ${n - cited} of ${plural(n, "spec requirement")} ${n - cited === 1 ? "has" : "have"} no annotation`;
  if (ran < n) return `${name}: ${n - ran} of ${plural(n, "spec requirement")} ${n - ran === 1 ? "has" : "have"} no test that runs`;
  if (t.missed) return `${name}: no test runs the code of ${plural(t.missed, "spec requirement")}`;
  if (t.cant) return `${name}: coverage can't see the code of ${plural(t.cant, "spec requirement")}`;
  return `${name}: all ${plural(n, "spec requirement")} cited and tested`;
}
// How a rule's tests do in one language, with the words and state of its row. A tick only when a test is known
// to run the rule's code, or runs and reach can't say it misses. A test whose code coverage can't see is grey.
// It counts the tests that cite the rule. The panel on a line counts the tests that run that line, a different number.
const spaced = P.spaced;
const runWords = n => `${plural(n, "test")} that ${n === 1 ? "cites" : "cite"} it ${n === 1 ? "runs" : "run"}`;
// one is the words after "its test" when one test cites the rule and its languages differ: "its test skips for a
// known bug in go, and runs in java". A way with no one form makes the row say each language's words whole.
// On a PR, duvet test reach records the lines of a test only when the test cites a rule whose annotation the
// PR's diff touches. Every page says it in these words.
const UNRECORDED = "the lines a test runs are recorded only for the tests that cite a spec requirement whose annotation this change edits";
const WAYS_OF_TESTS = {
  local: { words: () => "a local test cites it", state: "ok" },
  fail: { words: () => "a test fails", state: "bad" },
  bug: { words: n => n === 1 ? "its test skips for a known bug" : "its tests skip for a known bug", state: "warn", one: "skips for a known bug" },
  unsupported: { words: n => n === 1 ? "its test isn't supported" : "its tests aren't supported", state: "warn", one: "isn't supported" },
  // pr is the PR of the change that marks the tests unsupported, as the test's tab names it.
  declared: { words: (n, pr) => `${pr || "the change"} marks ${n === 1 ? "its test" : "its tests"} unsupported`, state: "info" },
  // n is how many tests cite the rule: none of them ran, or no test cites it at all.
  none: { words: n => n ? `${plural(n, "test")} ${n === 1 ? "cites" : "cite"} it; none ran` : "no test cites it", state: "bad" },
  ran: { words: runWords, state: "ok", one: "runs" },
  // Reach counts test annotations, which can be more than the tests: a test can cite a rule twice.
  reached: { words: n => `${plural(n, "test annotation")} of it ${n === 1 ? "reaches" : "reach"} its code`, state: "ok" },
  // why is the reason a fold of such rows can say once (foldOf).
  cant: { words: n => `${runWords(n)}; coverage can't see its code`, state: "info", why: "coverage can't see its code" },
  // The tests ran, but on a PR the run records each test's lines only for the rules the change edits, so whether
  // they reach its code is unknown. The test's tab says the same.
  unrecorded: { words: n => `${runWords(n)}; ${UNRECORDED}`, state: "none", why: UNRECORDED, one: `runs {in}; ${UNRECORDED}` },
  // An implication's code is right by how it is built: it has no lines for a test to run.
  implied: { words: n => `${runWords(n)}; an implication has no code to run`, state: "ok", one: "runs {in}; an implication has no code to run" },
  misses: { words: n => n === 1 ? "its test never runs its code" : "its tests never run its code", state: "bad", one: "never runs its code" },
};
// One report's row for a rule: whether its annotations cite the rule, and how the rule's tests do in its languages.
function ruleRow(r, cb, links) {
  const name = L.codebaseName(cb), edits = cb.langs.some(l => links.edited.has(L.libraryId(cb.lib, l)));
  const tail = cb.from === "main" ? " (from main)" : "";
  if (cb.state !== "done") return { text: `${name}: not measured: ${cb.state === "ci" ? "CI is still running" : `no duvet report${cb.why ? `, ${cb.why}` : ""}`}`, state: cb.state === "ci" ? "ci" : "none" };
  // A library that has nothing of the component, like java-native for a keyring it doesn't have, gets no row.
  if (!P.hasComponent(links, cb, r.component)) return null;
  // A report with no text for the rule's spec still has the rule's annotation when its `//#` lines quote the rule.
  const own = r.inReport.includes(cb.key) ? [] : quotedIn(r, cb, links);
  if (!r.inReport.includes(cb.key) && !own.length) return reachRow(r, cb, links) || sectionRow(r, cb, links) || textlessRow(cb, r.spec) || { text: `${name}: no annotation cites any spec requirement of this spec`, state: edits ? "bad" : "none" };
  const at = own[0] || (r.code[cb.key] || [])[0];
  // An implication says the code is right by how it is built, so it has no code of its own for a test to run.
  const cited = r.exceptions[cb.key] ? `an exception: ${P.cut(r.exceptions[cb.key][0].why || "no reason given", 80)}` : at ? `${at.implied || at.kind === "I" ? "implication" : "annotation"} at ${fileName(at.path)} line ${at.line}` : "no annotation cites it";
  const tests = r.tests.map(id => L.get(links, "test", id)).filter(Boolean);
  // Duvet test reach says whether a test runs the code under the rule's annotation.
  const reach = (links.reach || []).filter(x => x.codebase === cb.key && x.rule === r.id);
  const reached = reach.filter(x => x.verdict === "reached").length;
  const reachWay = n => !reach.length ? ["ran", n] : reached ? ["reached", reached] : reach.some(x => x.verdict === "cant-check") ? ["cant", n] : ["misses", n];
  const by = {};
  for (const l of cb.langs) {
    const ran = tests.filter(t => P.ranHere(t.results[l]));
    // A known bug that skips a test of the rule breaks the rule here, even when another of its tests passes.
    const bugged = tests.some(t => (t.results[l] || {}).bug);
    // A bug skips some runs of a test that ran ("p"), or whole tests that never ran (their count).
    const skipped = tests.filter(t => (t.results[l] || {}).bug && !P.ranHere(t.results[l])).length;
    const how = !ran.length || !bugged ? 0 : skipped || "p";
    // On a PR, a run that records lines only for some tests may have none for these, so reach has no word on them.
    const unrecorded = !reach.length && ran.length && changedOnly(links, cb.lib, l) && ran.every(t => !(t.lines || {})[l]);
    const implied = !reach.length && ran.length && at && (at.implied || at.kind === "I");
    const [way, n] = tests.some(t => t.kind === "local" && (t.langs || []).includes(l)) ? ["local", 0] : ran.some(t => t.results[l].state === "fail") ? ["fail", 0]
      : implied ? ["implied", ran.length] : unrecorded ? ["unrecorded", ran.length] : ran.length ? reachWay(ran.length) : bugged ? ["bug", tests.length]
      : tests.some(t => (t.results[l] || {}).state === "unsupported") ? [P.declaredFor(links, tests, cb) ? "declared" : "unsupported", tests.length] : ["none", tests.length];
    (by[`${way}:${n}:${how}`] ??= []).push(l);
  }
  const skipWords = (b, n) => b === "p" ? `; a known bug skips some of ${n === 1 ? "its" : "their"} runs`
    : +b === 1 ? "; a known bug skips its other test" : +b ? `; a known bug skips its other ${b} tests` : "";
  const decl = P.declaredFor(links, tests, cb);
  const wordsOf = k => { const [w, n, b] = k.split(":"); return `${WAYS_OF_TESTS[w].words(+n, decl && L.short(decl.pr))}${skipWords(b, +n)}`; };
  const entries = Object.entries(by);
  // A rule one test cites says "its test" once: "its test skips for a known bug in go, and runs in java". A way
  // with more words after it, like an implication's, puts its languages at {in}.
  const oneOf = k => k.split(":")[2] === "0" && WAYS_OF_TESTS[k.split(":")[0]].one;
  const one = tests.length === 1 && entries.length > 1 && entries.every(([w]) => oneOf(w));
  const testWords = entries.length === 1 ? wordsOf(entries[0][0])
    : one ? `its test ${entries.map(([w, ls]) => oneOf(w).includes("{in}") ? oneOf(w).replace("{in}", `in ${andList(ls)}`) : `${oneOf(w)} in ${andList(ls)}`).join(", and ")}`
    : entries.map(([w, ls]) => `${wordsOf(w)} in ${andList(ls)}`).join("; ");
  const states = entries.map(([w]) => w.split(":")[2] !== "0" ? "warn" : WAYS_OF_TESTS[w.split(":")[0]].state);
  // A missing annotation in code the change doesn't edit is an old gap, grey.
  const old = !at && !r.exceptions[cb.key] && !P.editsComponent(links, cb, r.component);
  const bad = (!at && !r.exceptions[cb.key] && !old) || states.includes("bad");
  const warn = states.includes("warn");
  const whys = [...new Set(entries.map(([w]) => WAYS_OF_TESTS[w.split(":")[0]].why || ""))];
  return { text: `${name}: ${cited}${old ? " (an old gap)" : ""} · ${testWords}${tail}`, why: whys.length === 1 ? whys[0] : "", state: r.exceptions[cb.key] ? "info" : bad ? "bad" : warn ? "warn" : old ? "old" : states.includes("none") ? "none" : states.includes("info") ? "info" : "ok",
    open: at ? code(at.repo, at.sha, at.path, at.line) : { kind: "library", id: L.libraryId(cb.lib, cb.langs[0]) } };
}
// A file's line n, from the change's patch or the library file's whole text; undefined when neither has it.
function textAt(links, repo, path) {
  const patch = (links.files.find(f => f.repo === repo && f.path === path && f.text) || {}).text || {}, whole = (links.sources || {})[`${repo}|${path}`];
  return n => n in patch ? patch[n] : whole && n >= 1 && n <= whole.length ? whole[n - 1] : undefined;
}
// A `*` starts a comment line only as a block comment's "* " or "*/", not a deref like `*count += 1;`.
const ANNOTATION = /^\s*\/\/[=#]/, COMMENT = /^\s*(\/\/|\/\*|\*(\s|\/|$)|#(?!\[))/;
// How many braces a line of code opens, less those it closes, past its strings and its // comment.
const braces = t => { const c = t.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)'/g, "").replace(/\/\/.*$/, "");
  return (c.match(/\{/g) || []).length - (c.match(/\}/g) || []).length; };
// The last line of code an annotation at line at is for: its statement, the code right under it up to a blank
// line, a comment or the next annotation. Inside a block that code opens, like an if's, a blank line or a comment
// doesn't end it: the block's own lines are its code. Comments between the annotation and its code are skipped.
// When the file's text isn't known that far, RULE_REACH lines below the annotation.
const RULE_REACH = 40;
const reachEnd = (links, repo, path, at) => reachEndIn(textAt(links, repo, path), at);
// The same, with line(n) the file's line n, or undefined past what is known.
function reachEndIn(line, at) {
  let code = false, depth = 0;
  for (let n = at + 1; n <= at + RULE_REACH; n++) {
    const t = line(n);
    if (t === undefined) return at + RULE_REACH;
    if (ANNOTATION.test(t)) { if (code) return n - 1; continue; }
    if (!t.trim() || COMMENT.test(t)) { if (code && depth <= 0) return n - 1; continue; }
    // The brace that closes the annotated block ends its code. An else after it is the next branch, which a
    // spec requirement of its own annotates, so the else's line isn't this one's.
    if (code && depth === 1 && /^\s*\}/.test(t)) return /^\s*\}\s*\S/.test(t) ? n - 1 : n;
    code = true;
    depth += braces(t);
  }
  return at + RULE_REACH;
}
// The first line of code under an annotation at line at, past its //# lines and comments; at when the file's
// text isn't known.
function firstCode(links, repo, path, at) {
  const line = textAt(links, repo, path);
  for (let n = at + 1; n <= at + RULE_REACH; n++) { const t = line(n); if (t === undefined) return at; if (t.trim() && !COMMENT.test(t)) return n; }
  return at;
}
// Whether the annotation at line a.line in its file covers line: line is at or below it and in its statement.
const covers = (links, a, line) => a.line <= line && line <= reachEnd(links, a.repo, a.path, a.line);
// The rule a line of code is for: the rule whose annotation or exception is nearest above it in the same file,
// when the line is in the code right under that annotation.
function rulesAt(links, repo, path, line) {
  const out = [];
  // An exception sits above the code it skips the rule for, as an annotation does above the code it cites.
  for (const r of links.rules) for (const [key, list] of [...Object.entries(r.code), ...Object.entries(r.exceptions || {})]) for (const a of list) {
    if (a.repo !== repo || a.path !== path || (line && (a.line > line || line - a.line > RULE_REACH))) continue;
    out.push({ rule: r, at: a, key, d: line ? line - a.line : 0 });
  }
  // The nearest annotation above the line, and the annotations stacked above it with no code between, like three
  // rules cited over one if.
  const top = line && out.length ? Math.min(...out.map(y => y.d)) : 0, near = line ? out.find(x => x.d === top) : null;
  // Stacked means every line between them is a comment, as duvet joins annotations with "//". Line n is text[n - 1].
  const text = (links.sources || {})[`${repo}|${path}`];
  const stacked = x => x.d === top || (!!text && x.at.line < near.at.line
    && text.slice(x.at.line, near.at.line - 1).every(l => /^\s*\/\//.test(l)));
  const best = line ? out.filter(stacked) : out;
  const kept = !line ? best : near && covers(links, near.at, line) ? best : [];
  return [...new Map(kept.map(x => [x.rule.id, x])).values()];
}
// The same for a duvet report with no text for a rule's spec: the rules of the section whose annotation is nearest
// above the line. That report can't say which of the section's rules the annotation is for. When the annotation's
// `//#` lines can be read, the rule is the one they quote: {rules, quoted: true}. Else every rule of the section:
// {rules, quoted: false}.
function sectionRulesAt(links, repo, path, line) {
  const out = [];
  for (const r of links.rules) for (const list of Object.values(r.sectionCode || {})) for (const a of list) {
    if (a.repo !== repo || a.path !== path || (line && (a.line > line || line - a.line > RULE_REACH))) continue;
    out.push({ rule: r, at: a.line, d: line ? line - a.line : 0 });
  }
  const near = line ? out.filter(x => x.d === Math.min(...out.map(y => y.d))) : out;
  const best = line && near.length && !covers(links, { repo, path, line: near[0].at }, line) ? [] : near;
  const rules = [...new Map(best.map(x => [x.rule.id, x.rule])).values()];
  const own = line && rules.length ? ownersOf(links, rules[0], { repo, path, line: best[0].at }) : null;
  return own ? { rules: own, quoted: true } : { rules, quoted: false };
}
const flat = s => String(s).replace(/\s+/g, " ").trim();
// Whether an annotation's `//#` words hold the rule's whole text. A block of two rules quotes both whole.
const quotes = (said, r) => { const q = flat(P.quoteOf(r.quote)); return !!q && said.includes(q); };
// The words of the `//#` lines of the annotation at line at, from the change's patch or the file's whole text, with
// its markdown links taken out as the rule's text has them. "" when the block can't be read to its end, since a
// block cut short can match rules it doesn't quote.
function quotedAt(links, repo, path, at) {
  const line = textAt(links, repo, path), words = [];
  for (let n = at; n < at + 40; n++) {
    const t = line(n);
    if (t === undefined) return "";
    const q = t.match(/^\s*\/\/#\s?(.*)$/);
    if (q) words.push(q[1]);
    else if (words.length) return flat(P.quoteOf(words.join(" ")));
    else if (!/^\s*\/\/=/.test(t)) return "";
  }
  return "";
}
// The rules of its section that an annotation, of a report with no text for the spec, is for: those its `//#` lines
// quote whole, else the one they quote in other words, like "SHA-384" where a report says "SHA-512".
// null when its lines can't be read or are like no rule of the section.
function ownersOf(links, r, a) {
  const said = quotedAt(links, a.repo, a.path, a.line);
  if (!said) return null;
  const here = links.rules.filter(x => x.spec === r.spec && x.section === r.section), exact = here.filter(x => quotes(said, x));
  if (exact.length) return exact;
  const near = here.map(x => [x, L.overlap(P.quoteOf(x.quote), said)]).filter(([, n]) => n >= L.REWORDED).sort((x, y) => y[1] - x[1])[0];
  return near ? [near[0]] : null;
}
// The duvet reports that word a rule as its quote says, like "MPL#1979's Dafny duvet report".
const reportsOf = (r, links) => {
  const names = (r.inReport || []).map(k => links.codebases.find(c => c.key === k)).filter(Boolean)
    .map(cb => { const pr = links.prs.find(p => p.sha === cb.ref); return `${pr ? `${pr.name}'s` : cb.from === "main" ? "main's" : "the"} ${L.codebaseName(cb)} duvet report`; });
  return names.length ? andList(names) : "a duvet report";
};
// The annotations of a report with no text for the rule's spec that are for the rule.
const quotedIn = (r, cb, links) => ((r.sectionCode || {})[cb.key] || []).filter(a => (a.kind === "C" || a.kind === "I") && (ownersOf(links, r, a) || []).includes(r));
// The findings of the change's CI on lines that a rule's annotations are nearest above.
const findingsUnder = (links, r) => links.findings.filter(f => f.file && /^(line-not-run|mutant)/.test(f.kind) && rulesAt(links, f.repo, f.file, f.line).some(x => x.rule.id === r.id));
const findingItem = f => ({ text: f.kind === "line-not-run" ? `No test runs ${fileName(f.file)} ${f.end_line && f.end_line !== f.line ? `lines ${f.line}–${f.end_line}` : `line ${f.line}`}`
  : `No test catches \`${((f.evidence || {}).mutant || {}).description || f.what}\` at ${fileName(f.file)} line ${f.line}`, state: "bad", open: { kind: "code", id: L.lineId(f.repo, f.file, f.line) } });
// A rule as one item, with its own problems' words under it.
// Problems that aren't things to fix (old gaps, what the change decides, what CI checked) don't count.
// An acknowledged problem is off the reader's plate, so no tab says it as one.
const NOT_FIXES = new Set(["old", "decided", "checked", "state", "acked"]);
// Two rules of one spec that read the same as far as a line shows, like a hierarchical keyring's OnEncrypt and
// OnDecrypt rules, start with their sections.
const sameStart = (r, links) => !!links && links.rules.some(x => x.id !== r.id && x.spec === r.spec && x.section !== r.section && quote(x) === quote(r));
// The reports of the languages a test ran in, so its rules say how those languages do; null when it ran in none.
const ranIn = (t, links) => { const here = cb => cb.langs.some(l => t.kind === "local" ? (t.langs || []).includes(l) : P.ranHere(t.results[l]));
  return links.codebases.some(here) ? here : null; };
// keep(cb), when given, narrows the rule to some languages' reports, like a rust file's tab to rust's.
const ruleItem = (r, problems, links = null, keep = null) => {
  const kept = links && keep ? codebasesOf(links, r.component).filter(keep) : null, langs = kept && kept.flatMap(cb => cb.langs);
  const mine = problems.filter(p => p.thing.kind === "rule" && p.thing.id === r.id && !NOT_FIXES.has(p.group) && (!langs || !(p.langs || []).length || p.langs.some(l => langs.includes(l))));
  // A tick only when every language's row of the rule's own tab is one.
  const rows = links && !mine.length ? (kept || codebasesOf(links, r.component)).map(cb => { const x = ruleRow(r, cb, links); return x && { ...x, lang: L.codebaseName(cb) }; }).filter(Boolean) : [];
  // A rule some language's row can't call fine is grey (➖), never unmarked: its reason is beside it.
  const rowState = !rows.length ? "info" : rows.some(x => LOOK.has(x.state) || x.state === "bad") ? "warn" : rows.every(x => x.state === "ok") ? "ok" : "none";
  // A mark that isn't a tick says the language rows it is from, each with its reason: "Dafny: …". A ⚠ is from the
  // rows that need a look; a grey mark from every row that isn't fine. The fine languages are on the rule's own tab.
  const look = x => LOOK.has(x.state) || x.state === "bad", notFine = rows.some(look) ? rows.filter(look) : rows.filter(x => x.state !== "ok");
  const why = rowState !== "ok" && !mine.length && notFine.length ? notFine.map(x => x.text).join(" · ") : "";
  // reason is the words after its section: what is wrong, or which language's row its mark is from.
  const reason = [...mine.map(P.shortOf), why].filter(Boolean).join(" · ");
  // The one reason every row that isn't fine gives, as a field, so a fold of rule items can say it once.
  const whys = [...new Set(notFine.map(x => x.why || ""))], because = !mine.length && rowState === "none" && whys.length === 1 ? whys[0] : "";
  return { text: sameStart(r, links) ? `${sectionName(r)}: ${quote(r)}` : quote(r), sub: reason || `${r.spec.split("/").pop()}#${r.section}`, reason, why: because,
    state: mine.some(p => P.KIND[p.kind].severity === "bad") ? "bad" : mine.length ? "warn" : links ? (!r.touched && rowState === "warn" ? "info" : rowState) : r.touched ? "ok" : "info", open: { kind: "rule", id: r.id } };
};
// A spec requirement's one mark, the same on every page that lists it (the component's list, the spec page):
// its list item's state.
const ruleMark = (links, problems, id) => { const r = L.get(links, "rule", id); return r ? ruleItem(r, problems, links).state : ""; };
const prUrl = (links, id) => (L.get(links, "pr", id) || {}).url || `https://github.com/${id.replace("#", "/pull/")}`;
// A code line's id, "repo|path:line" -> {repo, path, line}; a file's id, "repo|path" -> line 0.
function codeAt(id) {
  const bar = id.indexOf("|"), repo = id.slice(0, bar), rest = id.slice(bar + 1), m = rest.match(/^(.*):(\d+)$/);
  return m ? { repo, path: m[1], line: +m[2] } : { repo, path: rest, line: 0 };
}
const shaOf = (links, repo) => { const p = links.prs.find(p => p.repo === repo); return p ? p.sha : "HEAD"; };
// Whether a file is code that tests can run: library code, tests, or a test server's code.
const isCode = path => /\.(rs|java|kt|py|js|mjs|ts|go|cs|c|h|cc|cpp|hpp|dfy)$/.test(path);
// The rules a line is for: those whose annotation is nearest above it, else those its section's `//#` lines quote,
// as the line's "Rules it is for" says.
function lineRules(links, x) {
  const near = rulesAt(links, x.repo, x.path, x.line).map(o => o.rule);
  if (near.length) return near;
  const bySection = sectionRulesAt(links, x.repo, x.path, x.line);
  return bySection.quoted ? bySection.rules : [];
}
// A language's own CI runs its tests, so a line's tests are measured in the languages whose server wrote per-test coverage.
function lineTests(x, links) {
  if (!x.line) return [];
  const on = links.testsOnLine[L.lineId(x.repo, x.path, x.line)] || [];
  const lib = (links.libraries.find(l => l.repo === x.repo && C.ownsFile(C.implementationOf(l.lib, l.lang) || {}, x.path)) || {}).lib;
  const langs = lib ? links.libraries.filter(l => l.lib === lib && l.repo === x.repo).map(l => l.lang) : [];
  // The tests that run the line, one row each; a language with many of them is one row, which opens to them.
  const MANY = 2, items = [];
  for (const lang of [...new Set(on.map(o => o.lang))]) {
    // Each row is marked by its result in this language, which its words say.
    // A test that fails in another language says so on its row, and is red.
    const mine = on.filter(o => o.lang === lang), many = mine.length > MANY;
    // Under a head that says "in rust", a row doesn't say it again.
    const rows = mine.map(o => { const t = L.get(links, "test", o.test), res = resultOf(t, o.lang, links);
      const fails = Object.keys(t.results).filter(l => l !== o.lang && t.results[l].state === "fail").sort();
      return { ...testItem(t, links), sub: [res.pair || many ? res.words : `runs it in ${o.lang} · ${res.words}`, fails.length && `fails in ${andList(fails)}`].filter(Boolean).join(" · "), state: fails.length ? "bad" : res.state }; });
    if (!many) items.push(...rows);
    else {
      const ok = rows.filter(r => r.state === "ok").length, look = rows.filter(r => LOOK.has(r.state)).length;
      items.push({ text: `${plural(rows.length, "test")} run this line in ${lang}`, sub: ok === rows.length ? "all pass" : look ? `${ok} pass, ${look} need a look` : `${ok} pass, ${rows.length - ok} skip for a known bug or by design`,
        state: look ? rows.map(r => r.state).find(st => st === "bad") || "warn" : ok === rows.length ? "ok" : "info", children: rows });
    }
    // A test that cites the line's rule, ran here, and has no lines recorded at all: the run didn't record it, so
    // the list above can't hold it. Its tab links this line, so the panel says where it went.
    const unrecorded = [...new Set(lineRules(links, x).flatMap(r => r.tests))].map(id => L.get(links, "test", id))
      .filter(t => t && t.kind !== "local" && P.ranHere(t.results[lang]) && !(t.lines || {})[lang] && !mine.some(o => o.test === t.id));
    if (unrecorded.length) items.push({ text: `${plural(unrecorded.length, "more test")} ${unrecorded.length === 1 ? "cites" : "cite"} this line's spec requirement`, cites: true,
      sub: `this ${lang} run didn't record ${unrecorded.length === 1 ? "its" : "their"} lines`, state: "none", lang, children: unrecorded.map(t => ({ ...testItem(t, links), cites: true })) });
  }
  // The tests that pass in a language and cite the rule whose annotation is nearest above the line: the rule's
  // view says they run it, so a line their coverage misses is a gap in the coverage, not in the tests.
  const reach = l => rulesAt(links, x.repo, x.path, x.line).flatMap(o => o.rule.tests).map(id => L.get(links, "test", id))
    .filter(t => t && P.ranHere(t.results[l]) && !t.results[l].fail);
  // Per-test coverage records only the lines a test ran, so a line it doesn't record can be a comment. The line is
  // red only where the CI of its PR says no test runs it, the same finding view 1 counts.
  const unrun = links.findings.some(f => f.kind === "line-not-run" && f.repo === x.repo && f.file === x.path && f.line <= x.line && x.line <= (f.end_line || f.line));
  for (const l of langs) if (!on.some(o => o.lang === l)) {
    const why = notMeasured(links, lib, l);
    if (why) { items.push({ text: `${l}: not measured`, sub: why.one, state: "none", lang: l, words: "not measured", unmeasured: why.one }); continue; }
    // A line the language's line coverage doesn't count is no code to it: per-test coverage can't say a test ran it.
    const counts = ((links.counted || {})[l] || {})[`${x.repo}|${x.path}`];
    // The implementation's coverageBlind says what code its coverage can't see, like rust's #[async_trait] methods.
    const blind = (C.implementationOf(lib, l) || {}).coverageBlind;
    // The file's text, when it was read, says whether the line is code, so the row names the one cause that holds.
    const src = (links.codeLines || {})[`${x.repo}|${x.path}`], isCode = src ? src.some(([n]) => n === x.line) : null;
    // isCode goes with the row, so a reader of it needn't guess from the line's text.
    if (counts && !counts.includes(x.line)) { items.push(isCode === false ? { text: `${l}: nothing on this line for a test to run`, sub: "like a comment, a brace, or a line such as use or const that runs nothing", uncounted: true, isCode, lang: l, state: "none" }
      : isCode && blind ? { text: `${l}: no test is known to run this line`, uncounted: true, isCode, lang: l, state: "none", sub: blind, blind }
      : { text: `${l}: its coverage counts no code on this line`, uncounted: true, isCode, lang: l, state: "none", blind,
        sub: blind ? `a comment or blank line, or code it can't see: ${blind}` : "a comment or blank line, or code the coverage can't see" });
      // The tests that cite the rule this line is for are the ones that should run it.
      for (const t of reach(l)) if (!items.some(i => i.open && i.open.id === t.id)) items.push({ ...testItem(t, links), cites: true, sub: `cites its spec requirement · ${summaryOf(t, links)}` });
      continue; }
    const near = reach(l);
    items.push(unrun && !near.length ? { text: `${l}: no test runs it`, sub: "its PR's CI says so too", state: "bad", lang: l, words: "no test runs it" }
      : { text: `${l}: nothing records which tests run this line`, state: "none", lang: l, words: "nothing records which tests run this line",
        sub: near.length ? `${plural(near.length, "test")} that ${near.length === 1 ? "cites" : "cite"} its spec requirement ${near.length === 1 ? "passes" : "pass"} in ${l}` : "" });
  }
  // A line of no library's code, with no test on it, has nothing to say.
  return items;
}
// A changed file's lines, as runs of lines that the same tests run: "Lines 90–95: 3 tests run them". A line no
// item covers is one per-test coverage doesn't record, like a comment; the last item counts them.
function fileLines(x, links) {
  const f = links.files.find(f => f.repo === x.repo && f.path === x.path);
  if (!f) return [];
  const prefix = L.lineId(x.repo, x.path, "");
  const covered = Object.keys(links.testsOnLine).filter(k => k.startsWith(prefix)).map(k => +k.slice(prefix.length));
  const changed = new Set(f.lines || []), code = new Set(f.code || []);
  // The lines a test server test runs, and the lines the change changes.
  const lines = [...new Set([...covered, ...changed])].sort((a, b) => a - b);
  const runs = [], why = new Set();
  let quiet = 0;
  for (const n of lines) {
    const items = lineTests({ repo: x.repo, path: x.path, line: n }, links);
    for (const i of items) if (i.unmeasured) why.add(`${i.lang}: ${i.unmeasured}`);
    // A test that only cites the rule of a line its coverage can't see isn't known to run it.
    // A language with many tests on the line is one item with the tests under it.
    const tests = items.flatMap(i => i.children || [i]).filter(i => i.open && i.open.kind === "test" && !i.cites).map(i => i.open.id);
    // Red when a language runs it in no test, not when a test that runs it fails: the test's own row says that.
    const bad = items.some(i => !i.children && !(i.open && i.open.kind === "test") && i.state === "bad");
    // A comment or blank line is no code that a coverage tool could see.
    const blind = !tests.length && items.some(i => i.uncounted) && isCode(x.path) && code.has(n) ? items.find(i => i.uncounted).lang : "";
    if (!tests.length && !bad && !(blind && changed.has(n))) { if (changed.has(n)) quiet++; continue; }
    const key = `${bad}|${changed.has(n)}|${blind}|${[...new Set(tests)].sort().join(",")}`, last = runs[runs.length - 1];
    if (last && last.key === key && last.to === n - 1) last.to = n; else runs.push({ key, from: n, to: n, tests: new Set(tests).size, bad, blind, changed: changed.has(n) });
  }
  const out = runs.map(r => { const one = r.from === r.to;
    return { text: one ? `Line ${r.from}` : `Lines ${r.from}–${r.to}`, state: r.bad ? "bad" : r.blind ? "none" : r.changed ? "ok" : "info", open: { kind: "code", id: L.lineId(x.repo, x.path, r.from) },
      sub: [r.changed && "changed", r.tests && `${plural(r.tests, "test")} ${r.tests === 1 ? "runs" : "run"} ${one ? "it" : "them"}`, r.bad && `no test runs ${one ? "it" : "them"} in a language`,
        r.blind && `${r.blind}'s coverage can't see ${one ? "it" : "them"}, so no test is known to run ${one ? "it" : "them"}`].filter(Boolean).join(" · ") }; });
  // Lines no item covers: not measured, when a language's per-test coverage wasn't there to read; else lines it records nothing for.
  if (quiet && why.size) out.push({ text: `${plural(quiet, "changed line")}: not measured`, sub: [...why].join("; "), state: "none" });
  else if (quiet) out.push({ text: `${plural(quiet, "changed line")} that no test server test's coverage records`, sub: "comments, blank lines, or code that no recorded test runs", state: "none" });
  // A count of tests is low where the coverage holds only some tests.
  const lib = (links.libraries.find(l => l.repo === x.repo && C.ownsFile(C.implementationOf(l.lib, l.lang) || {}, x.path)) || {}).lib;
  const partial = lib ? [...new Set(links.libraries.filter(l => l.lib === lib && l.repo === x.repo && changedOnly(links, lib, l.lang)).map(l => l.lang))] : [];
  if (partial.length && out.length) out.push({ text: `${andList(partial)}: ${UNRECORDED}`, sub: "so other tests may run these lines too", state: "info" });
  return out;
}
// Why a language's lines aren't measured for a library, or "" when its per-test coverage was read.
// {key, one, many}: key is "unread" or "none", and one and many its words for one language and for several. null
// when it was read. A failed read says why, from the read's own error.
function notMeasured(links, lib, l) {
  if (((links.unreadLines || {})[lib] || []).includes(l)) {
    const e = links.unmeasured.find(u => u.kind === "read" && u.lib === lib && String(u.lang).split(", ").includes(l));
    const why = e && e.why ? `: ${e.why}` : "";
    return { key: "unread", one: `couldn't read which lines it runs${why}`, many: `couldn't read which lines they run${why}` };
  }
  return (links.measured[lib] || []).includes(l) ? null
    : { key: "none", one: "its test server doesn't record which lines each test runs", many: "their test servers don't record which lines each test runs" };
}
// The PRs of the change, each with its checks: GitHub's required checks first, then the failed ones that aren't.
// The checks that failed and that GitHub doesn't require, as one line that opens them on GitHub, or null.
const otherFailed = p => { const n = ((p.ci || {}).failed || []).filter(c => !c.required).length;
  return n ? { text: `${plural(n, "check")} that ${n === 1 ? "isn't" : "aren't"} required failed`, state: "info", open: { url: `${p.url}/checks` } } : null; };
const prItem = p => ({ text: `${p.name}: ${p.title}`, state: "info", open: { url: p.url },
  // The change's state line says what a PR merges after and which PRs are drafts, so its row doesn't.
  // Its failed checks that aren't required are a count on its row, as they aren't things to fix; its tab lists them.
  sub: [p.state !== "open" && p.state, otherFailed(p) && otherFailed(p).text].filter(Boolean).join(" · ") });

// The name of the section that lists what a view 1 line is about: "The tests", "The PRs", or "The things".
const ABOUT = { test: "The tests", pr: "The PRs", change: "The PRs", rule: "The spec requirements", bug: "The known bugs", component: "The components", code: "The code", unmeasured: "What isn't measured" };
const aboutName = ps => { const ks = new Set(ps.map(p => p.thing.kind === "change" && !p.pr ? "other" : p.thing.kind)); return ks.size === 1 && ABOUT[[...ks][0]] || "The things"; };

// Whether a language's per-test coverage comes from a duvet test reach run that ran only the tests citing a
// changed annotation, as rust's does on a PR.
const changedOnly = (links, lib, lang) => links.codebases.some(cb => cb.lib === lib && cb.langs.includes(lang) && cb.reach && cb.reach.state === "done" && cb.reach.mode === "changed");
// The languages where the lines a test runs aren't known, one item per reason, like "go, java and net: their test
// servers write no per-test coverage".
function unmeasuredLines(t, links) {
  const by = new Map();
  // Only the languages that ran the test: where it didn't run, its results already say so.
  for (const l of (links.runs[t.lib] || { langs: [] }).langs.filter(l => l !== "(none)" && !(t.lines || {})[l] && P.ranHere(t.results[l]))) {
    const why = notMeasured(links, t.lib, l), cb = L.codebaseOf(links, t.lib, l);
    // Reach records lines only for tests whose rules have code to reach; an implication has none.
    const implied = cb && t.rules.length && t.rules.every(id => { const r = L.get(links, "rule", id), c = r ? r.code[cb.key] || [] : [];
      return c.length && c.every(a => a.implied); });
    // On a PR, reach records lines only for tests whose rule's annotation the change edits. A test that cites no
    // rule is never one of them. One that does links its rule's code, which is what it would run.
    const pr = !why && !implied && changedOnly(links, t.lib, l);
    const words = why ? [why.one, why.many] : implied
      ? Array(2).fill("each spec requirement it cites is an implication here, with no code to run")
      : pr ? Array(2).fill(UNRECORDED)
      : ["its", "their"].map(w => `${w} record of the lines each test runs has none for this test`);
    // A report with no text for the spec has the rule's annotation where its //# lines quote it (quotedIn).
    const code = pr && cb ? t.rules.map(id => L.get(links, "rule", id)).filter(Boolean)
      .flatMap(r => (r.code[cb.key] || quotedIn(r, cb, links)).filter(a => !a.implied && a.kind !== "I")) : [];
    const k = words[0];
    const x = by.get(k) || by.set(k, { words, langs: [], code: [] }).get(k);
    x.langs.push(l);
    for (const a of code) if (!x.code.some(b => b.path === a.path && b.line === a.line)) x.code.push(a);
  }
  return [...by.values()].map(x => ({ text: `${andList(x.langs)}: ${x.words[x.langs.length > 1 ? 1 : 0]}`, state: "none",
    children: x.code.length ? x.code.map(a => firstCode(links, a.repo, a.path, a.line)).map((n, i) => ({ a: x.code[i], n }))
      .map(({ a, n }) => ({ text: `Spec requirement's code: ${fileName(a.path)} line ${n}`, state: "info", open: { kind: "code", id: L.lineId(a.repo, a.path, n) } })) : undefined }));
}

// The comment above a test, like its /** … */ block, as one line of words: "" when it has none. links.files holds
// the file's lines by number; the test's bodyLine is its annotation's first line.
function docOf(t, links) { return (docLines(t, links) || { words: "" }).words; }
// The comment above a test: its words and its lines, from, to; null when the change didn't read its file.
function docLines(t, links) {
  const f = links.files.find(x => x.repo === t.repo && x.path === t.path), text = f && f.text;
  if (!text || !t.bodyLine) return null;
  const out = [];
  let n = t.bodyLine - 1;
  for (; n > 0; n--) {
    const l = String(text[n] == null ? "" : text[n]).trim();
    if (!/^(\/\*\*?|\*\/?|\/\/)/.test(l) || /^\/\/[=#]/.test(l)) break;
    out.unshift(l.replace(/^(\/\*\*?|\*\/|\*|\/\/)\s?/, "").replace(/\*\/$/, "").trim());
  }
  return { words: out.filter(Boolean).join(" "), from: n + 1, to: t.bodyLine - 1 };
}
const docEdit = (t, links) => { const d = docLines(t, links); return d && d.words ? { value: d.words, file: fileOf(t), how: "comment", line: d.from, end: d.to } : undefined; };

// ---------- a test file ----------
// One test's result in one language as a cell: {text, state, tip, open}, the shape every grid's cells have
// (cellOf). A known bug opens its tab; bug is its id.
function resultPill(t, l, links) {
  const r = t.results[l];
  if (!r) return { text: "not run", state: "none" };
  const x = resultOfRuns(t, l, links, { named: false });
  if (x.state === "bad") return { text: "fails", state: "bad", tip: r.message || "" };
  if (x.state === "ok") return { text: "passes", state: "ok" };
  if (x.bug) return { text: "known bug", state: "warn", tip: x.bug, bug: x.bug, open: { kind: "bug", id: x.bug } };
  if (r.unsupported === r.runs) return { text: "not supported", state: "none" };
  if (r.contract === r.runs) return { text: "doesn't apply", state: "none", tip: (r.contracts || [])[0] || "" };
  return { text: x.state === "warn" ? "skipped" : "passes some", state: x.state === "warn" ? "warn" : "none" };
}
const testFileLangs = (x, links) => [...new Set(x.tests.flatMap(t => [...((links.runs[t.lib] || {}).langs || []), ...Object.keys(t.results)]))]
  .filter(l => l !== "commons" && l !== "(none)").sort();
// "14 tests · 12 new · 1 fails · 2 with a known bug", or "50 new tests · 4 with a known bug".
function testFileCounts(x, links) {
  const langs = testFileLangs(x, links), cells = x.tests.map(t => langs.map(l => resultPill(t, l, links)));
  const fails = cells.filter(cs => cs.some(c => c.state === "bad")).length, bugs = cells.filter(cs => cs.some(c => c.bug)).length;
  // "50 new tests" when every test is new, else "14 tests · 12 new".
  const added = x.tests.filter(t => t.added).length, every = added === x.tests.length;
  return [every ? plural(added, "new test") : plural(x.tests.length, "test"), !every && added && `${added} new`,
    fails && `${fails} ${fails === 1 ? "fails" : "fail"}`, bugs && `${bugs} with a known bug`].filter(Boolean).join(" · ");
}
// The languages that don't support any test of the file, which get no column: a line per PR that marks them
// unsupported, like "MPL#1978 marks all 12 tests unsupported in go, java and net", or one line when no PR does.
// A test that doesn't apply in any language, like a shared test the file turns off, decides no column.
function offLangs(x, links) {
  const langs = testFileLangs(x, links);
  const runs = x.tests.filter(t => !langs.every(l => resultPill(t, l, links).text === "doesn't apply"));
  const off = runs.length ? langs.filter(l => runs.every(t => resultPill(t, l, links).text === "not supported")) : [];
  const by = new Map();
  for (const l of off) { const prs = [...new Set(runs.map(t => declaredBy(t, l, links)))], k = prs.length === 1 ? prs[0] || "" : "";
    (by.get(k) || by.set(k, []).get(k)).push(l); }
  const all = runs.length === x.tests.length ? "all " : "";
  const items = [...by].map(([pr, ls]) => ({ text: pr ? `${L.short(pr)} marks ${all}${plural(runs.length, "test")} unsupported in ${andList(ls)}` : `Not supported in ${andList(ls)}`,
    state: "info", ...(pr ? { open: { url: prUrl(links, pr) } } : {}) }));
  return { off, items };
}
// The file's tests as grids, one per spec section their rules are in. Sections with failures come first, then known
// bugs, then spec order. Tests that cite no rule come last. A grid has a row per test and a column per language that
// supports any of them, with failures and known bugs first. A row that passes in every column is one cell. A row with a known bug, or that no language runs,
// says why under its name (note). A row opens the test's tab; row is the test's id, so the page can mark the test
// the cursor is in.
function testFileGrid(x, links) {
  const { off, items } = offLangs(x, links), langs = testFileLangs(x, links).filter(l => !off.includes(l));
  const rank = cs => cs.some(c => c.state === "bad") ? 0 : cs.some(c => c.state === "warn") ? 1 : 2;
  const order = r => r ? links.rules.indexOf(r) : Infinity;
  const by = new Map();
  for (const t of x.tests) {
    const r = t.rules.map(id => L.get(links, "rule", id)).find(Boolean), name = r ? sectionName(r) : "Cites no spec requirement";
    // Two specs may name one section "PutCacheEntry" and "Put Cache Entry": one group, under the name with spaces.
    const key = name.toLowerCase().replace(/[^a-z0-9]/g, "");
    const g = by.get(key) || by.set(key, { tests: [], at: order(r), name }).get(key);
    if (/\s/.test(name) && !/\s/.test(g.name)) g.name = name;
    g.tests.push(t); g.at = Math.min(g.at, order(r));
  }
  const nameOf = t => { const n = String(t.name).replace(/^\[[^\]]*\]\s*/, ""); return /\s/.test(n) ? n : spaced(n); };
  const groups = [...by.values()].map(g => { const sec = g.name;
    const rows = g.tests.map(t => { const cells = langs.map(l => resultPill(t, l, links));
      const bugs = [...new Set(cells.filter(c => c.bug).map(c => c.bug))].map(id => (L.get(links, "bug", id) || {}).description || id);
      const why = [...new Set(cells.filter(c => c.text === "doesn't apply" && c.tip).map(c => c.tip))];
      const note = bugs.length ? `Known bug: ${bugs.map(b => P.cut(String(b).replace(/\.$/, ""), 110)).join("; ")}` : why.length && cells.every(c => c.text === "doesn't apply") ? `Doesn't apply: ${why[0]}` : "";
      const all = cells.length > 1 && cells.every(c => c.state === "ok") ? { text: `passes in all ${cells.length}`, state: "ok" } : null;
      return { t, cells, all, note }; })
      .sort((a, b) => rank(a.cells) - rank(b.cells) || (a.t.line - b.t.line));
    return { sec, rows, at: g.at, rank: Math.min(...rows.map(r => rank(r.cells))) };
  }).sort((a, b) => a.rank - b.rank || a.at - b.at);
  return [...items, ...groups.map(g => ({ text: g.sec, sub: plural(g.rows.length, "test"), state: g.rank === 0 ? "bad" : g.rank === 1 ? "warn" : "info",
    grid: { head: "Test", cols: langs, rows: g.rows.map(({ t, cells, all, note }) => ({ name: nameOf(t), open: { kind: "test", id: t.id }, row: t.id, cells, ...(all ? { all } : {}), ...(note ? { note } : {}) })) } }))];
}

// ---------- a PR's page for a reviewer ----------
// A reviewer opens a PR whose checks all pass and wants to know what it does. Its page says first, in one line
// each, what is wrong, or one line that nothing is. Then what it does: each part of it, like its tests or the
// servers it adds, with what that part reaches. Then the walk: each spec requirement it touches, that
// requirement's code in its file, the tests that run it, and each test's results by language. Every row opens
// its own page, and results that pass stay on the page as links (keep), so a reader can follow any of them.

// The PR's lines that are wrong: its required checks that failed, and its other checks that failed, one line
// each. With none, and no problem of the PR's own (which the page lists above its sections), one line says so.
function prWrong(p, links, ps) {
  const ci = p.ci || {}, out = [];
  for (const c of (ci.required || []).filter(c => !["SUCCESS", "RUNNING", "SKIPPED", "NEUTRAL"].includes(c.conclusion)))
    out.push({ text: `Required check ${c.name} failed`, state: "bad", open: { url: c.url || `${p.url}/checks` } });
  const other = (ci.failed || []).filter(c => !c.required);
  if (other.length) out.push({ text: `${plural(other.length, "check")} that ${other.length === 1 ? "isn't" : "aren't"} required failed: ${andList(other.map(c => c.name))}`, state: "warn", open: { url: `${p.url}/checks` } });
  // Its tests that fail, or that run in no language, like one a known bug skips everywhere, one line each.
  const tests = prTests(p, links).filter(t => Object.keys(t.results).length).map(t => [t, testItem(t, links)]);
  for (const [t, i] of tests.filter(([, i]) => i.state === "bad"))
    out.push({ text: `${P.testName(t)}: ${Object.values(t.results).some(r => r.fail) ? "fails" : "runs in no language"}`, sub: (i.parts || []).filter(w => w !== "runs in no language").join(" · "), state: "bad", open: i.open });
  const own = ps.filter(q => q.pr === p.id && !NOT_FIXES.has(q.group));
  if (!out.length && !own.length) {
    const ok = tests.filter(([, i]) => i.state === "ok").length, bugged = tests.filter(([, i]) => i.bug).length;
    const said = [(ci.required || []).length ? `its ${plural(ci.required.length, "required check")} pass` : "no check failed",
      tests.length && `${ok} of its ${plural(tests.length, "test")} pass in every language they run in`, bugged && `${bugged} skip somewhere for a known bug`].filter(Boolean).join(" · ");
    out.push({ text: "Nothing is wrong", sub: said, state: "ok", keep: true, open: { url: `${p.url}/checks` } });
  }
  return out;
}
// The tests in the PR's own files that it adds or edits.
const prTests = (p, links) => { const paths = new Set(links.files.filter(f => f.pr === p.id).map(f => f.path));
  return links.tests.filter(t => t.repo === p.repo && paths.has(t.path) && t.added); };
// The languages of servers the PR adds to a test server's server-config.json: each "language" its added lines name.
const prServers = (p, links) => [...new Set(links.files.filter(f => f.pr === p.id && /server-config\.json$/.test(f.path))
  .flatMap(f => (f.added || []).map(l => (String(l).match(/"language"\s*:\s*"([^"]+)"/) || [])[1]).filter(Boolean)))];
// The library a server-config.json is of: its product's library, like S3EC for s3ec/test-server/config.
const serverLib = (p, links) => { const f = links.files.find(f => f.pr === p.id && /server-config\.json$/.test(f.path));
  const product = f ? f.path.split("/")[0] : "", lib = Object.keys(links.runs).find(k => k.toLowerCase() === product.toLowerCase());
  return lib || ""; };
// The spec requirements the PR touches: the ones its tests cite, the ones whose annotations are in its files and
// the ones whose spec text it changes. In spec order.
function prRules(p, links) {
  const paths = new Set(links.files.filter(f => f.pr === p.id).map(f => f.path)), ids = new Set(links.files.filter(f => f.pr === p.id).map(f => f.id));
  const mine = new Set(prTests(p, links).flatMap(t => t.rules));
  return links.rules.filter(r => mine.has(r.id) || (r.touched && (ids.has(r.changedInSpec)
    || [...Object.values(r.code), ...Object.values(r.local || {})].some(list => list.some(a => a.repo === p.repo && paths.has(a.path))))));
}
// What the PR does, part by part: its files by what they are (fileGroupsOf), each with what it reaches, then each
// server it adds. Every part opens its page: its tests' file, its library, its spec, else its diff.
const PART_FILES = 4;
function prParts(p, links, ps) {
  const groups = filesOfPr(links, p, ps).groups, tests = prTests(p, links), rules = prRules(p, links);
  const langs = [...new Set(tests.flatMap(t => Object.keys(t.results).filter(l => P.ranHere(t.results[l]))))].filter(l => l !== "commons").sort();
  const libs = [...new Set(links.files.filter(f => f.pr === p.id && f.kind === "library" && f.lib).map(f => `${f.lib}|${f.lang}`))];
  const comps = [...new Set(rules.map(r => r.component))].map(id => L.get(links, "component", id)).filter(Boolean);
  const diff = { diff: { pr: p.id } };
  const reach = {
    tests: () => [tests.length && plural(tests.length, "test", "tests"), rules.length && `cite ${plural(rules.length, "spec requirement")}`, langs.length && `run in ${andList(langs.map(C.langName))}`].filter(Boolean).join(", "),
    library: () => libs.length ? `${andList(libs.map(k => k.replace("|", " ")))} code${comps.length ? ` of ${andList(comps.map(c => c.title))}` : ""}` : "",
    spec: () => comps.length ? `the spec of ${andList(comps.map(c => c.title))}` : "",
  };
  const openOf = g => g.id === "tests" && g.children.length === 1 ? g.children[0].open
    : g.id === "library" && libs.length ? { kind: "library", id: libs[0] }
    : g.id === "spec" && comps.length ? { kind: "component", id: comps[0].id } : diff;
  const out = groups.map(g => ({ text: g.text, sub: [g.children.length <= PART_FILES && plural(g.children.length, "file"), (reach[g.id] || (() => ""))()].filter(Boolean).join(" · "), state: g.state === "bad" ? "bad" : "info",
    // A part of many files folds them under one line, so the parts read as a short map.
    open: openOf(g), keep: true, children: g.children, ...(g.children.length > PART_FILES ? { foldKids: plural(g.children.length, "file") } : {}) }));
  const lib = serverLib(p, links), run = links.runs[lib] || {};
  for (const l of prServers(p, links)) {
    const ran = links.tests.filter(t => t.lib === lib && P.ranHere(t.results[l]));
    out.push({ text: `The ${l} server it adds`, sub: ran.length ? `${plural(ran.length, "test")} ran in it` : run.state === "done" ? "no test ran in it" : "its test server run isn't read",
      state: ran.some(t => t.results[l].fail) ? "bad" : ran.length ? "info" : "warn", keep: true, open: { kind: "cell", id: `tests|${lib}|${l}` } });
  }
  return out;
}
// A test under the walk: the test, then its results by language, each opening its run, never folded.
// Its results say what its grey words would, so it has none; languages that share a result are one row, which
// opens the first one's run, and the run's page names the rest.
const walkTest = (t, links) => ({ ...testItem(t, links), sub: "", keep: true, children: resultItems(t, links).map(({ children, ...i }) => ({ ...i, keep: true })) });
// The walk: each spec requirement the PR touches, its code in its file, the tests that run it and their results.
// The code is the PR's own library's when it edits one, else the first library whose annotation cites it. The
// tests are the PR's own when it has some, else every test of the change that cites it. Then the PR's tests that
// cite no spec requirement, and each server it adds with the tests that ran in it.
function prWalk(p, links) {
  const mine = prTests(p, links), libs = links.files.filter(f => f.pr === p.id && f.kind === "library" && f.lib).map(f => L.codebaseOf(links, f.lib, f.lang)).filter(Boolean);
  const cbOf = r => libs.find(cb => (r.code[cb.key] || []).length) || links.codebases.find(cb => (r.code[cb.key] || []).length) || libs[0] || null;
  const out = byNeed(links, prRules(p, links).map(r => {
    const own = mine.filter(t => t.rules.includes(r.id)), tests = own.length ? own : r.tests.map(id => L.get(links, "test", id)).filter(Boolean);
    const ts = tests.map(t => walkTest(t, links)), state = ts.length ? worst(ts.map(t => t.state)) : "warn";
    const cb = cbOf(r), under = cb ? ruleCode(links, r, cb, ts) : [{ text: "No library's duvet report holds its code", state: "none", children: ts }];
    return ruleHeading(r, state, ts.length ? plural(ts.length, "test") : "no test cites it", under); }));
  const none = mine.filter(t => !t.rules.length);
  if (none.length) { const ts = none.map(t => walkTest(t, links));
    out.push({ heading: true, state: worst(ts.map(t => t.state)), text: "Tests that cite no spec requirement", sub: plural(ts.length, "test"), children: ts }); }
  const lib = serverLib(p, links);
  for (const l of prServers(p, links)) {
    // Each test, then its result in that server's language, which opens that run.
    const ts = links.tests.filter(t => t.lib === lib && t.results[l]).map(t => { const r = testResult(t, l);
      return { text: r.text, state: r.state, open: r.open, keep: true, children: [{ text: `${l}: ${P.runWords(t.results[l])}`, state: r.state, keep: true, open: { kind: "run", id: `${t.id}|${l}` } }] }; });
    out.push({ heading: true, state: ts.length ? worst(ts.map(t => t.state)) : "warn", text: `The ${l} server it adds`, sub: ts.length ? plural(ts.length, "test") + " ran in it" : "no test ran in it",
      open: { kind: "cell", id: `tests|${lib}|${l}` }, children: ts }); }
  return out;
}

// ---------- the kinds ----------
const KINDS = [
  { id: "change", name: "Change",
    find: (links, id) => links.source === id || !id ? { id: links.source } : null,
    title: (x, links) => `The change: ${plural(links.prs.length, "PR")} in ${plural(new Set(links.prs.map(p => p.repo)).size, "repository", "repositories")}`,
    within: () => true,
    relations: [
      // Each PR, and under it its files, by folder when it has many.
      // Its badge counts the change's things to fix, as the first line does, not the PRs they are on.
      { id: "prs", name: "PRs", fold: "all", icon: "git-pull-request", actions: true, badge: (items, x, links, ps) => (n => n ? `${n} to fix` : "")(fixLinesOf(links, ps).length), label: (items, x, links) => items.length === 1 ? "The PR in this change" : `${plural(items.length, "PR")} in this change, with their ${plural(links.files.length, "file")}`,
        items: (x, links, ps) => { const fixes = fixLinesOf(links, ps);
          return links.prs.map(p => { const files = filesOfPr(links, p, ps), mine = fixes.filter(l => l.prs ? p.id in l.prs : l.pr === p.id);
          // A PR with a thing to fix, like merge conflicts, is red and says how many, as its row in the side bar does.
          return { ...prItem(p), state: mine.length ? "bad" : "info", sub: [files.n && plural(files.n, "file"), mine.length && `${plural(mine.length, "thing")} to fix`, prItem(p).sub].filter(Boolean).join(" · "),
            open: { kind: "pr", id: p.id }, children: files.groups }; }); } },
      { id: "components", name: "Components", fold: "all", icon: "symbol-namespace", label: () => "Components",
        items: (x, links) => links.components.filter(c => c.mine).map(c => ({ text: c.title, sub: c.id, state: "info", open: { kind: "component", id: c.id } })) },
      // Its tests are a tab of their own, which the change's first links open.
      { id: "libraries", name: "Libraries", fold: "all", icon: "library", label: () => "Libraries",
        // A library the change neither edits nor runs any of its components in says nothing about the change.
        items: (x, links) => links.libraries.filter(l => l.edited || links.components.some(c => c.mine && (L.codebaseOf(links, l.lib, l.lang) || {}).key
          && P.hasComponent(links, L.codebaseOf(links, l.lib, l.lang), c.id) && (c.codebases.includes(L.codebaseOf(links, l.lib, l.lang).key)
          || links.tests.some(t => (t.results[l.lang] || {}).ran && t.lib === l.lib))))
          .map(l => ({ text: `${l.lib} ${l.lang}`, lib: l.lib, lang: l.lang, state: "info", open: { kind: "library", id: l.id }, edited: !!l.edited,
          sub: [l.from === "main" ? "from main" : L.short(l.pr || ""), l.edited && "the change edits its code"].filter(Boolean).join(" · ") }))
          // One line per library: its languages by where each is built from, like "rust (rust#211, the change edits its code);
          // go, java and net (MPL#1978)". It opens the tab of the language whose code the change edits, else its first.
          .reduce((out, i) => { const x = out.find(o => o.text === i.lib) || (out.push({ text: i.lib, state: "info", open: i.open, by: new Map() }), out[out.length - 1]);
            (x.by.get(i.sub) || x.by.set(i.sub, []).get(i.sub)).push(i.lang);
            if (i.edited && !x.edited) Object.assign(x, { open: i.open, edited: true });
            x.sub = [...x.by].map(([sub, langs]) => `${andList(langs)}${sub ? ` (${sub})` : ""}`).join("; ");
            return out; }, []).map(({ by, edited, ...x }) => x) },
    ] },
  { id: "component", name: "Component", list: "components",
    title: c => `${c.title}: the spec file ${c.id}`, short: c => c.title,
    componentsOf: c => [c.id],
    code: (c, links) => componentCode(c, links), why: (c, links) => componentWhy(c, links),
    within: (p, c, links) => p.fields.component === c.id || componentsOfThing(links, p.thing).includes(c.id),
    relations: [
      { id: "langs", name: "Languages", items: (c, links, ps) => codebasesOf(links, c.id).map(cb => {
        const name = L.codebaseName(cb);
        if (cb.state !== "done") return { text: `${name}: not measured: no duvet report`, state: "none" };
        if (!P.hasComponent(links, cb, c.id)) return null;
        if (!c.readers.includes(cb.key)) return sectionsRow(c, cb, links) || textlessRow(cb, c.id) || { text: `${name}: no annotation cites any of its spec requirements`, state: unreadIn(ps, cb) ? "bad" : "old",
          open: { kind: "library", id: L.libraryId(cb.lib, cb.langs[0]) } };
        const rs = c.rules.map(id => L.get(links, "rule", id)).filter(r => r.inReport.includes(cb.key));
        const cited = rs.filter(r => r.code[cb.key] || r.exceptions[cb.key]).length;
        const ran = rs.filter(r => r.tests.some(id => { const t = L.get(links, "test", id); return t.kind === "local" ? (r.local[cb.key] || []).length : cb.langs.some(l => P.ranHere(t.results[l])); })).length;
        const t = testedWords(cb, rs, ran, links);
        const ok = cited === rs.length && t.all;
        return { text: langLook(name, rs.length, cited, ran, t), tip: `annotations cite ${cited} of ${plural(rs.length, "spec requirement")} · ${t.words}`, state: ok ? "ok" : "warn",
          open: { kind: "library", id: L.libraryId(cb.lib, cb.langs[0]) } };
      }) },
      { id: "rules", name: "Spec requirements", items: (c, links, ps) => c.rules.map(id => L.get(links, "rule", id)).filter(r => r.touched).map(r => ruleItem(r, ps, links)) },
      // Its other rules with a gap: the old gaps, shown, since a click on an old-gaps line opens them here.
      { id: "old", name: "Gaps from before this change", fold: "all", open: true, items: (c, links) => {
        // The languages a rule misses an annotation in: a report that has its text and no annotation of it, or a
        // report with no text for its spec whose annotations don't cite its section. One list both picks the
        // rules and says what each misses.
        const cbs = codebasesOf(links, c.id).filter(cb => cb.state === "done" && P.hasComponent(links, cb, c.id));
        const missing = r => [...cbs.filter(cb => r.inReport.includes(cb.key) && !r.code[cb.key] && !r.exceptions[cb.key]).map(cb => `no ${L.codebaseName(cb)} annotation`),
          ...cbs.filter(cb => ((r.sectionCode || {})[cb.key] || [0]).length === 0).map(cb => `no ${L.codebaseName(cb)} annotation in its section`),
          // A report with no text for the spec, whose annotations in the rule's section are each for another rule.
          ...cbs.filter(cb => !r.inReport.includes(cb.key) && !r.exceptions[cb.key] && othersOnly(r, cb, links) && !quotedIn(r, cb, links).length
            && !(links.reach || []).some(x => x.codebase === cb.key && x.rule === r.id)).map(cb => `no ${L.codebaseName(cb)} annotation`)];
        const untested = r => !r.tests.length && !Object.keys(r.exceptions).length;
        return c.rules.map(id => L.get(links, "rule", id)).filter(r => !r.touched && P.gapRule(r) && (untested(r) || missing(r).length))
          .map(r => ({ text: quote(r), sub: [`${r.spec.split("/").pop()}#${r.section}`, !r.tests.length && "no test cites it", ...missing(r),
            ...cbs.filter(cb => r.exceptions[cb.key]).map(cb => `${L.codebaseName(cb)} marks it an exception`)].filter(Boolean).join(" · "),
            state: "old", open: { kind: "rule", id: r.id } }));
      } },
      // Its tests: the tests that cite its rules, and the other tests in their files.
      { id: "tests", name: "Tests", items: (c, links) => {
        const citing = links.tests.filter(t => t.rules.some(id => (L.get(links, "rule", id) || {}).component === c.id));
        const files = new Set(citing.filter(t => t.kind !== "local").map(t => t.path).filter(Boolean));
        return testList(links.tests.filter(t => citing.includes(t) || (t.kind !== "local" && files.has(t.path))), links);
      } },
      // Its not caught mutants by reason; each reason opens its own page, with every mutant and the code around it.
      { id: "reasons", name: "Mutants no test catches, by reason", when: (c, links) => reasonRowsOf(links, c.id).length > 0, items: (c, links) => reasonRowsOf(links, c.id).map(r => ({
        text: r.title, sub: Object.entries(r.n).map(([k, n]) => `${k.split("|")[1]} ${n}`).join(", "), state: r.title === NO_REASON ? "warn" : "info", open: { kind: "reason", id: `${c.id}|${r.title}` } })) },
      { id: "bugs", name: "Known bugs", items: (c, links) => links.bugs.filter(b => b.tests.some(id => (L.get(links, "test", id) || { rules: [] }).rules.some(r => (L.get(links, "rule", r) || {}).component === c.id)))
        // Named by what it does, as the bug's tab and view 1 name it.
        .map(b => ({ text: P.cut((b.description || b.id).replace(/\.$/, ""), 110), sub: andList(Object.keys(b.langs)), state: "warn", open: { kind: "bug", id: b.id } })) },
    ] },
  { id: "rule", name: "Spec requirement", list: "rules",
    title: r => `${r.level ? `${r.level} spec requirement` : "Spec requirement"} in ${r.spec}#${r.section}`, quote: r => fullQuote(r),
    componentsOf: r => [r.component],
    code: (r, links) => ruleNodeCode(r, links), why: (r, links) => ruleWhy(r, links),
    relations: [
      // A duvet report can pin an older spec than the change quotes, like "SHA-512" where the change says "SHA-384".
      { id: "reworded", name: "Other wording", open: true,
        items: (r, links) => [
          // It says what differs, like "says “SHA-512” where the words above say “SHA-384”": that can be another rule.
          ...(r.reportQuote ? [{ text: `“${P.cut(r.reportQuote, 300)}”`, sub: `${reportsOf(r, links)}'s words${wordsApart(r.reportQuote, P.quoteOf(r.quote))}; the change's tests and code quote the words above`, state: "warn" }] : []),
          // With the report's words in their own row, the words above are the change's own.
          ...(r.reworded || []).map(q => ({ text: `“${P.cut(q, 300)}”`, sub: r.reportQuote ? "another test or finding of the change quotes it this way"
            : `a test or finding of the change quotes it this way; the words above are ${reportsOf(r, links)}'s`, state: "info" }))] },
      { id: "langs", name: "Languages", open: true, items: (r, links) => codebasesOf(links, r.component).map(cb => ruleRow(r, cb, links)) },
      { id: "tests", name: "Tests", open: true, items: (r, links) => { const ts = r.tests.map(id => L.get(links, "test", id)).filter(Boolean);
        // The heading says what the list is, so an empty one says only "None".
        return ts.length ? testItems(ts, links) : [{ text: "None", state: r.touched ? "bad" : "info" }]; } },
      { id: "untested", name: "Its code that no test checks", items: (r, links) => findingsUnder(links, r).map(findingItem) },
    ] },
  // A test file, like AwsKmsKeyringTest.java: its id is "<repo>|<path>". follows names the kind of its rows: the
  // page marks the row of the test the cursor is in, and a row's link also moves an editor of the file to it.
  { id: "testfile", name: "Test file", follows: "test",
    find: (links, id) => { const { repo, path } = codeAt(String(id)), tests = links.tests.filter(t => t.repo === repo && t.path === path);
      return tests.length ? { id, repo, path, tests } : null; },
    title: (x, links) => { const comps = [...new Set(x.tests.flatMap(t => t.rules.map(r => (L.get(links, "rule", r) || {}).component)).filter(Boolean))]
        .map(c => (L.get(links, "component", c) || {}).title).filter(Boolean);
      const pr = (links.files.find(f => f.repo === x.repo && f.path === x.path) || {}).pr;
      return [comps.length === 1 && `${comps[0]} tests`, fileName(x.path), pr && L.short(pr)].filter(Boolean).join(" · "); },
    tab: x => fileName(x.path),
    within: (p, x) => p.file === x.path && p.thing.kind === "test",
    relations: [
      { id: "grid", name: (x, links) => `Tests · ${testFileCounts(x, links)}`, ordered: true, items: (x, links) => testFileGrid(x, links) },
      { id: "uncited", name: "Spec requirements no test here cites", fold: "all", items: (x, links, ps) => { const cited = new Set(x.tests.flatMap(t => t.rules));
        const comps = new Set([...cited].map(r => (L.get(links, "rule", r) || {}).component).filter(Boolean));
        return links.rules.filter(r => comps.has(r.component) && !cited.has(r.id) && P.gapRule(r)).map(r => ruleItem(r, ps, links)); } },
      { id: "helpers", name: "Helper code it uses", items: (x, links) => { const body = x.tests.map(t => t.body || "").join("\n");
        return links.files.filter(f => f.repo === x.repo && f.path !== x.path && FILE_GROUPS.find(g => g.id === "helpers").is(f, links) && !testsIn(links, f).length
          && new RegExp(`\\b${fileName(f.path).replace(/\.\w+$/, "")}\\b`).test(body))
          .map(f => ({ text: fileName(f.path), sub: f.path.slice(0, f.path.lastIndexOf("/")), state: "info", open: code(f.repo, shaOf(links, f.repo), f.path, 1) })); } },
    ] },
  { id: "test", name: "Test", list: "tests",
    kindName: t => t.kind === "local" ? "Local test" : t.kind === "fuzz" ? "Fuzz test" : t.unitTest ? "Unit test" : "Test server test",
    title: t => P.testName(t),
    // Its tab is named by the test alone, in words: the page's heading names its class.
    tab: t => { const n = String(t.name).replace(/^\[[^\]]*\]\s*/, ""); return /\s/.test(n) ? n : spaced(n); },
    componentsOf: (t, links) => t.rules.map(id => (L.get(links, "rule", id) || {}).component).filter(Boolean),
    code: (t, links) => testCode(t, links), why: (t, links) => testWhy(t, links),
    relations: [
      // What its runs say of it, and what they don't record yet.
      { id: "signals", name: "Is this test any good", open: true, fold: "ordered", when: t => t.kind !== "local" && !t.unitTest, items: (t, links) => testSignals(t, links) },
      // A test that sends one cell of a transition map per case (cases.js), like CmcTransitionTest, starts with a
      // case's story: the one that fails, else its first. Then every case, a grid per cache, each cell its story.
      { id: "story", name: (t, links) => casesOf(t, links).some(c => c.state === "bad") ? "What fails" : "One case", open: true, when: (t, links) => !!casesOf(t, links),
        items: (t, links) => { const cs = casesOf(t, links), bad = cs.filter(c => c.state === "bad"), first = bad[0] || cs[0];
          return [caseHeading(first, links), ...(bad.length > 1 ? [{ text: `${plural(bad.length - 1, "more case")} ${bad.length === 2 ? "fails" : "fail"}`, state: "bad",
            children: bad.slice(1).map(c => ({ text: caseName(c), sub: caseChecks(c), state: "bad", open: { kind: "case", id: c.id } })) }] : [])]; } },
      // A test of several methods whose runs share one name, like CmcTransitionTest's 14: each method opens its own
      // page, with only its cases.
      { id: "methods", name: "Its methods", open: true, when: (t, links) => t.methods > 1 && !!casesOf(t, links), items: (t, links) => methodsOf(t, links).map(m => ({
        text: spaced(m.method), sub: [plural(m.cases.length, "case"), m.bad && `${m.bad} ${m.bad === 1 ? "fails" : "fail"}`, m.group && m.group.quote && `it checks “${P.cut(Cases().plainQuote(m.group.quote), 120)}”`].filter(Boolean).join(" · "),
        state: m.bad ? "bad" : m.cases.length ? "ok" : "none", open: { kind: "tmethod", id: m.id } })) },
      { id: "cases", name: "Every case", open: true, when: (t, links) => !!casesOf(t, links), items: (t, links) => Cases().gridsOf(casesOf(t, links), links) },
      // A test that sends random calls checked against a model, like CmcStatefulTest: one run to step through (one
      // that fails, else the first), then every run, a row per mode and a column per language.
      { id: "onerun", name: (t, links) => randomRunsOf(t, links).some(x => x.state === "bad") ? "What fails" : "One run", open: true, when: (t, links) => !!randomRunsOf(t, links),
        items: (t, links) => [runHeading(randomRunsOf(t, links)[0], t, links)] },
      { id: "runs", name: "Every run", open: true, when: (t, links) => !!randomRunsOf(t, links), items: (t, links) => { const rs = randomRunsOf(t, links), bad = rs.filter(x => x.state === "bad").length;
        return [{ text: `${plural(rs.length, "run")}${bad ? `, ${bad} ${bad === 1 ? "fails" : "fail"}` : ", every one passes"}`, sub: "a row per mode, a column per language; each opens its run to step through", heading: true, state: bad ? "bad" : "ok", children: [Cases().runsGridOf(rs)] }]; } },
      // Every test's runs, from its run files (audit.js): one to step through message by message, the failing one
      // first, then each run, a row per input and a column per language or pair.
      { id: "audit", name: t => auditsOf(t).some(r => r.result === "failed") ? "A failing run, message by message" : "One run, message by message", open: true,
        when: t => auditsOf(t).length > 0, items: (t, links) => [auditHeading(auditsOf(t)[0], links, t)] },
      { id: "audits", name: "Every run", open: true, when: t => auditsOf(t).length > 0, items: (t, links) => auditGrid(t, links) },
      // A new test that cites no rule, or quotes only text that is no rule, says so once, under its Problems.
      { id: "rules", name: "Spec requirements", panel: 1, open: true, fold: "all", when: t => !P.citesNoRule(t) && !P.quotesOnly(t), items: (t, links, ps) => t.rules.length ? (unseen => t.rules.map(id => { const i = ruleItem(L.get(links, "rule", id), ps, links, ranIn(t, links));
        // A rule whose code reach didn't or can't check for this test is ➖, as What it runs says, and why is said there.
        const state = i.state === "ok" && unseen.has(id) ? "none" : i.state;
        // A rule this test alone cites, whose mark is from how its tests do, has that said by the Result below.
        const r = L.get(links, "rule", id), alone = r.tests.length === 1 && r.tests[0] === t.id && state === "warn" && !ps.some(p => p.thing.kind === "rule" && p.thing.id === id);
        // Lines run says once why a test's lines weren't recorded, so the rule's row doesn't say it again.
        const reason = i.why === UNRECORDED ? i.reason.split(`; ${UNRECORDED}`).join("") : i.reason;
        return { ...i, state, sub: state === "ok" || unseen.has(id) || alone ? "" : reason }; }))(new Set(reachItems(t, links).filter(x => x.state === "none").flatMap(x => x.rules || [])))
        : (t.unknownRules || []).length ? [{ text: t.unknownRules.length === 1 && (t.unknownQuotes || [])[0] ? `It quotes “${P.cut(P.quoteOf(t.unknownQuotes[0]), 110)}”, which is no spec requirement`
          : `Its ${plural(t.unknownRules.length, "test annotation")} quote text that is no spec requirement`, state: t.added ? "warn" : "info" }]
        : [{ text: "It cites no spec requirement", state: "info" }] },
      // The section is "What it does" when a row isn't from the test's comments, like the contract method it runs.
      // A test that cites no spec rule often says why in the comment above it: that comment, in its own words.
      { id: "comment", name: "Comment", open: true, when: (t, links) => (P.citesNoRule(t) || P.quotesOnly(t)) && !!docOf(t, links), items: (t, links) => [{ text: docOf(t, links), state: "info", edit: docEdit(t, links) }] },
      { id: "scenarios", name: "Steps", open: true, fold: "all", ordered: true, when: t => !!t.body, items: (t, links) => scenarioItems(t, links) },
      // Its code and its shared test's are above, in their files; here are the calls a case sends and its file's tests.
      { id: "source", name: "Its file", open: true, items: (t, links) => t.path ? [
        // A case's real calls, which the test's code sends through a helper.
        ...(casesOf(t, links) ? (c => [{ text: `The calls it sends for ${caseName(c)}`, state: "info", code: Cases().callsCode(c, links.stateful[c.lib]), lang: "java" }])(
          casesOf(t, links).find(c => c.state === "bad") || casesOf(t, links)[0]) : []),
        { text: `Every test in ${fileName(t.path)}`, state: "info", open: { kind: "testfile", id: `${t.repo}|${t.path}` } },
        ...(t.contract && !t.contractAt ? [{ text: `It is ${t.contract}'s shared test, run for ${t.cls}`, state: "info", open: code(t.repo, t.sha, t.path, t.line) }] : [])]
        : [{ text: "Its source wasn't found in commons", state: "none" }] },
      // A test of one input has nothing to show here that its results don't.
      { id: "inputs", name: "Inputs", open: true, when: (t, links) => (t.inputs || []).length > 1 && !casesOf(t, links), items: (t, links) => inputItems(t, links) },
      { id: "results", name: "Results", panel: 2, open: true, fold: "all", items: (t, links) => resultItems(t, links) },
      { id: "lines", name: "Lines it runs", panel: 3, open: true, fold: "all", when: t => t.kind !== "local" && !t.unitTest, items: (t, links) => [...reachItems(t, links), ...unmeasuredLines(t, links), ...(links.runs[t.lib] || { langs: [] }).langs.filter(l => l !== "(none)").map(l => {
        const at = (t.lines || {})[l];
        if (!at) return null;
        // Library lines only: the test server's own code isn't what the test checks. Files the change edits come first.
        const edits = p => links.files.some(f => f.repo === at.repo && f.path === p);
        const files = Object.entries(at.files).filter(([p, ls]) => ls.length && !/(^|\/)test-server(-control)?\//.test(p)).sort(([p], [q]) => (edits(q) ? 1 : 0) - (edits(p) ? 1 : 0));
        // Each file the change edits is one row: how many of its lines the test runs, and how many of those the
        // change changes. It opens the first changed line the test runs.
        const row = ([p, ls]) => { const changed = new Set((links.files.find(f => f.repo === at.repo && f.path === p) || {}).lines || []), mineRun = ls.filter(n => changed.has(n));
          // A file the change adds is all changed lines, so the row says it is new, not "162 of them changed".
          const added = (links.files.find(f => f.repo === at.repo && f.path === p) || {}).status === "added";
          return { text: `${fileName(p)}: runs ${plural(ls.length, "line")}${added ? " of this new file" : mineRun.length ? `, ${mineRun.length} of them changed` : ", none of them changed"}`, state: "info",
            open: code(at.repo, at.sha, p, Math.min(...(mineRun.length ? mineRun : ls))) }; };
        const mine = files.filter(([p]) => edits(p));
        // The files the change edits are its rows, each with its lines.
        return { text: mine.length ? `${l}: runs ${plural(mine.length, "file")} the change edits` : `${l}: runs ${plural(files.length, "library file")}, and the change edits none`,
          state: "info", children: mine.map(row) };
      })] },
      // Only when the mutation results name the test that caught each mutant.
      { id: "kills", name: "Mutants it catches", open: true, fold: "all", when: (t, links) => killsOf(t, links).length > 0, items: (t, links) => killItems(t, links) },
    ] },
  { id: "code", name: "Code",
    find: (links, id) => ({ id, ...codeAt(id) }),
    title: x => x.line ? `${x.path} line ${x.line}, in ${L.short(x.repo)}` : `${x.path}, in ${L.short(x.repo)}`,
    within: (p, x, links) => p.file === x.path && (!p.pr || (L.get(links, "pr", p.pr) || {}).repo === x.repo) && (!x.line || (p.line <= x.line && x.line <= (p.end || p.line))),
    code: (x, links) => lineCode(x, links), why: (x, links) => lineWhy(x, links),
    relations: [
      { id: "change", name: "Changes", items: (x, links) => links.files.filter(f => f.repo === x.repo && f.path === x.path).map(f => ({
        // The fact, like "rust#179: adds 12 lines"; on a line the PR changes, "rust#179: changes this line".
        text: `${L.short(f.pr)}: ${x.line && L.changedAt(f, x.line) ? "changes this line" : f.status === "added" ? "new file" : changeWords(f)}`, sub: "",
        // Kiro opens the file's diff in its diff view; the web page opens the PR's files on GitHub.
        state: "info", open: { url: `${prUrl(links, f.pr)}/files`, diff: { pr: f.pr, file: f.path } } })) },
      { id: "lines", name: "Lines", open: true, fold: "all", when: x => isCode(x.path) && !x.line, items: (x, links) => fileLines(x, links) },
      { id: "tests", name: "Tests", panel: 2, open: true, when: x => isCode(x.path) && !!x.line, items: (x, links) => lineTests(x, links) },
      { id: "rules", name: "Spec requirements", panel: 1, when: x => isCode(x.path), items: (x, links, ps) => {
        // Only the reports that read this file's code: a rust file's rules say how rust does.
        const here = cb => cb.repo === x.repo && (!cb.dir || x.path.startsWith(`${cb.dir}/`));
        const item = r => ruleItem(r, ps, links, links.codebases.some(here) ? here : null);
        const rs = rulesAt(links, x.repo, x.path, x.line).map(o => item(o.rule));
        if (rs.length) return rs;
        // A rule its `//#` lines quote is the line's rule. Else each rule of the section, with why said once.
        const bySection = sectionRulesAt(links, x.repo, x.path, x.line);
        if (bySection.quoted) return bySection.rules.map(item);
        if (bySection.rules.length) return [{ text: x.line ? "Every spec requirement of the annotation's section, since the annotation doesn't say which one"
          : "The spec requirements of the sections its annotations cite", state: "info", head: true },
          ...bySection.rules.map(item)];
        // Duvet test reach names the code under each annotation it checked, so it can name a line's rule where the
        // duvet report can't.
        const inRegion = r => r.path === x.path && (r.region ? r.region[0] <= x.line && x.line <= r.region[r.region.length - 1] : r.line === x.line);
        const reached = (links.reach || []).filter(f => f.codeRepo === x.repo && x.line && ((f.regions || []).some(inRegion) || (f.hit && f.hit.path === x.path && f.hit.line === x.line)));
        const byReach = [...new Map(reached.map(f => [f.rule || `${f.target}|${f.quote}`, f])).values()]
          .map(f => f.rule && L.get(links, "rule", f.rule) ? item(L.get(links, "rule", f.rule))
            : { text: `“${P.cut(P.quoteOf(f.quote), 110)}”`, sub: `${String(f.target).replace(/^spec\//, "").split("/").pop()} · from duvet test reach`, state: "info" });
        if (byReach.length) return byReach;
        // A line above every annotation of the file, or in a file with none, is for no rule anyone can name.
        return [];
      } },
      // A line of a test file: the test it is in. A line outside every test, like an import or a helper, says so
      // and opens the next test below it, so the panel isn't only a header.
      { id: "test", name: "Test", panel: 2, ordered: true, when: (x, links) => !!x.line && links.tests.some(t => t.repo === x.repo && t.path === x.path), items: (x, links) => {
        const ts = links.tests.filter(t => t.repo === x.repo && t.path === x.path).sort((a, b) => a.line - b.line);
        const at = ts.find(t => t.line <= x.line && x.line <= (t.end || t.line));
        if (at) return [testItem(at, links)];
        const next = ts.find(t => t.line > x.line);
        // A line outside every test opens the file's page, with all its tests.
        const file = { id: `${x.repo}|${x.path}`, repo: x.repo, path: x.path, tests: ts };
        return [{ text: `Every test in ${fileName(x.path)}`, sub: testFileCounts(file, links), state: "info", open: { kind: "testfile", id: file.id } }, ...(next ? [(i => ({ ...i, sub: [i.sub, `the next test, at line ${next.line}`].filter(Boolean).join(" · ") }))(testItem(next, links))] : [])]; } },
      { id: "findings", name: "What no test checks here", panel: 3, when: x => isCode(x.path), items: (x, links) => links.findings.filter(f => f.repo === x.repo && f.file === x.path && (!x.line || f.line === x.line)
        && /^(line-not-run|mutant)/.test(f.kind)).map(findingItem) },
    ] },
  // One input of a test: its result in each language, its pairs, and the report's entry.
  { id: "input", name: "Input",
    find: (links, id) => { const at = String(id).lastIndexOf("|"), t = L.get(links, "test", String(id).slice(0, at)), i = t && (t.inputs || [])[+String(id).slice(at + 1)];
      return i ? { id, test: t, input: i } : null; },
    title: x => `${P.testName(x.test)}: ${x.input.name.replace(/^\[[^\]]*\]\s*/, "") || x.input.name}`,
    within: () => false,
    relations: [
      { id: "results", name: "Results", open: true, items: (x, links) => Object.keys(x.input.results).filter(l => l !== "commons").sort().map(l => {
        const c = cellOf(x.input.results[l], links);
        return { text: `${l}: ${c.text}`, sub: c.tip || "", state: c.state, open: c.open || { kind: "run", id: `${x.test.id}|${l}` } };
      }) },
      { id: "pairs", name: "Pairs", fold: "all", when: x => !!x.input.pairs, items: x => Object.entries(x.input.pairs).map(([k, v]) => {
        const [a, b] = k.split(">");
        return { text: `${a} encrypts, ${b} decrypts: ${v[0] ? "passes" : v[1] ? "fails" : v[2] ? "not supported" : "skipped"}`, state: v[0] ? "ok" : v[1] ? "bad" : "info" };
      }) },
      { id: "evidence", name: "Evidence", open: true, items: x => [{ text: "What the run's reports say", sub: "counted from the run's JUnit reports", state: "info", code: JSON.stringify(x.input.results, null, 2) },
        { text: `The test: ${P.testName(x.test)}`, state: "info", open: { kind: "test", id: x.test.id } }] },
    ] },
  // One test's runs in one language.
  { id: "run", name: "Run",
    find: (links, id) => runPageOf(links, id),
    title: x => `${P.testName(x.test)} in ${x.lang}`,
    within: () => false,
    relations: [
      { id: "result", name: "Result", open: true, items: (x, links) => {
        if (!x.result) return [{ text: `It didn't run in ${x.lang}`, sub: x.run.why || "", state: "none" }];
        const w = resultOf(x.test, x.lang, links, { full: true }), r = x.result;
        const counts = ["pass", "fail", "bug", "unsupported", "contract", "partner", "skip"].filter(k => r[k]).map(k => `${r[k]} ${{ pass: "passed", fail: "failed", bug: "skipped for a known bug", unsupported: "not supported", contract: "off for this component", partner: "skipped by its pair", skip: "skipped" }[k]}`);
        return [{ text: w.words, sub: counts.join(" · "), state: w.state }, ...(r.message ? [{ text: "Its failure", state: "bad", code: String(r.message) }] : []),
          ...Object.keys(r.bugs || {}).map(b => ({ text: `Known bug: ${b}`, state: "info", open: { kind: "bug", id: b } })),
          { text: `The test: ${P.testName(x.test)}`, state: "info", open: { kind: "test", id: x.test.id } }];
      } },
      { id: "where", name: "Where it ran", open: true, items: x => {
        const b = (x.run.built || {})[x.lang];
        return [b ? { text: b.pr ? `Built from ${L.short(b.pr)}` : "Built from main", sub: b.commit ? `at ${String(b.commit).slice(0, 7)}${b.pr && !b.head ? ", not its head" : ""}` : "", state: "info", ...(b.pr ? { open: { kind: "pr", id: b.pr } } : {}) }
          : { text: `No record of which code ${x.lang} was built from`, state: "none" },
          x.run.state === "done" ? { text: "The test server run", sub: "every test it ran, and each run's messages", state: "info", open: { kind: "cirun", id: x.test.lib } }
            : x.run.url ? { text: "The test server run", sub: x.run.state || "", state: "info", open: { url: x.run.url } } : { text: "No test server run was read", sub: x.run.why || "", state: "none" }];
      } },
      { id: "audits", name: "Its runs, message by message", open: true, when: x => auditsOf(x.test).some(r => langsOfRun(r).includes(x.lang)),
        items: (x, links) => auditsOf(x.test).filter(r => langsOfRun(r).includes(x.lang)).map(r => auditItem(r)) },
      { id: "evidence", name: "Evidence", open: true, items: x => [x.result
        ? { text: "What the run's reports say", sub: "counted from the run's JUnit reports", state: "info", code: JSON.stringify(x.result, null, 2), open: { kind: "cirun", id: x.test.lib } }
        : { text: "No report entry", sub: "the run's reports have no result for this test in this language", state: "none" }] },
    ] },
  // A mutation reason of a component: what it says, then each mutant it explains, with the lines around it.
  { id: "reason", name: "Mutation reason",
    find: (links, id) => reasonOf(links, String(id)),
    title: x => `${x.title}: ${plural(x.mutants.length, "mutant")} no test catches`,
    // Its title and why are strings of its reasons file, the same in every language's list.
    titleEdit: x => x.file && x.title !== NO_REASON ? { value: x.title, file: { repo: C.COMMONS_REPO, sha: "", path: x.file }, how: "json", key: "title" } : undefined,
    within: () => false,
    relations: [
      { id: "why", name: "Why", open: true, items: x => [
        { text: x.why || (x.title === NO_REASON ? "Nobody wrote a reason for these yet. Each needs a test that catches it, or a reason in the component's mutation reasons file." : "This reason has no why sentence."), state: x.why ? "info" : "warn",
          edit: x.why && x.file ? { value: x.why, file: { repo: C.COMMONS_REPO, sha: "", path: x.file }, how: "json", key: "why" } : undefined },
        { text: `${x.compName}: its component page`, state: "info", open: { kind: "component", id: x.comp } }] },
      // Two mutants of the same change on one line are told apart by their column, like AwsKmsUtils.go:203:12.
      { id: "mutants", name: "Mutants", open: true, fold: "all", items: (x, links) => x.mutants.map((m, k, all) => ({
        text: `${m.lang}: \`${m.description || m.kind || "a change"}\` at ${fileName(m.file)}:${m.line}${m.column != null && all.some(o => o !== m && o.lang === m.lang && o.file === m.file && o.line === m.line && o.description === m.description) ? `:${m.column}` : ""}`,
        sub: m.status === "not_covered" ? "no test runs this line" : "tests run this line, and none fails with the change",
        state: "warn", code: aroundOf(links, m), open: { kind: "mutant", id: m.page } })) },
    ] },
  // One mutant: the code around it, what the tests did to it, and the entry its run wrote, with the run.
  { id: "mutant", name: "Mutant",
    find: (links, id) => mutantOf(links, id),
    title: x => `${x.lang}: \`${x.description || x.kind || "a change"}\` at ${fileName(x.file)}:${x.line}`,
    within: () => false,
    relations: [
      { id: "code", name: "Code", open: true, items: (x, links) => [{ text: `Open ${fileName(x.file)} at line ${x.line}`, sub: x.file, state: "info", code: aroundOf(links, x, 5),
        open: x.repo ? code(x.repo, x.sha, x.file, x.line) : undefined }] },
      { id: "result", name: "What the tests did", open: true, items: (x, links) => x.status === "killed"
        ? [].concat(x.killed_by || []).map(k => { const t = killerOf(links, k); return { text: t ? `${P.testName(t)} catches it` : `${k} catches it`, state: "ok", open: t ? { kind: "test", id: t.id } : undefined }; })
        : [{ text: x.status === "not_covered" ? "No test runs this line" : "Tests run this line, and none fails with the change", state: "warn" },
          // Its reason's title is a string of the reasons file, as on the reason's page.
          { text: `Reason: ${x.reason}`, sub: x.why, state: x.reason === NO_REASON ? "warn" : "info", open: { kind: "reason", id: `${x.comp}|${x.reason}` },
            edit: x.reasonsFile && x.reason !== NO_REASON ? { value: x.reason, file: { repo: C.COMMONS_REPO, sha: "", path: x.reasonsFile }, how: "json", key: "title" } : undefined }] },
      { id: "evidence", name: "Evidence", open: true, items: x => [
        { text: "The entry its run wrote", sub: x.artifact ? `in the ${x.artifact} artifact` : "no artifact name was read", state: "info", code: JSON.stringify(x.entry, null, 2), ...(x.artifactUrl ? { open: { url: x.artifactUrl } } : {}) },
        x.runUrl ? { text: "Its CI run", sub: x.sha ? `at ${String(x.sha).slice(0, 7)}` : "", state: "info", open: { url: x.runUrl } } : { text: "No CI run was read for it", state: "none" }] },
    ] },
  { id: "bug", name: "Known bug", list: "bugs",
    // Its title says what it does; its id, which bug-config.json names it by, comes after.
    title: b => b.description || b.id, short: b => b.description || b.id, tab: b => b.id,
    // Its description is in its library's bug-list.json in commons, under bugs.<id>; its id is there, in each
    // server's bug-config.json and in the tests that skip for it.
    titleEdit: b => b.description && bugList(b) ? { value: b.description, file: bugList(b), how: "json", key: "description", at: ["bugs", b.id] } : undefined,
    // Its Languages rows say what view 1's lines about it say, one language each, so it lists no problems again.
    within: () => false,
    code: (b, links) => bugCode(b, links), why: (b, links) => bugWhy(b, links),
    relations: [
      // Languages where it skips the same runs share one row, which opens the first one's library. Tests it skips
      // names each test, so a row counts them: "skips 4 of 10 runs of 2 tests". With one test, its row there says
      // only its name, as this row already says where it skips.
      { id: "id", name: "Id", items: b => [{ text: b.id, state: "info", edit: { value: b.id, how: "rename", files: [bugList(b), ...b.configs.map(c => ({ repo: c.repo, sha: "", path: c.path }))].filter(Boolean), grep: C.COMMONS_REPO } }] },
      { id: "langs", name: "Languages", items: (b, links) => { const by = new Map();
        const count = skips => { const k = skips.reduce((n, x) => n + x.k, 0), n = skips.reduce((m, x) => m + x.n, 0);
          return k === n && n === skips.length ? `skips ${plural(n, "test")}` : `skips ${k === n ? `all ${plural(n, "run")}` : `${k} of ${plural(n, "run")}`} of ${plural(skips.length, "test")}`; };
        for (const l of Object.keys(b.langs)) { const skips = P.bugSkips(links, b, l), w = skips.length ? count(skips) : "declared, and it skips no run of the tests read";
          (by.get(w) || by.set(w, { w, warn: skips.length > 0, langs: [] }).get(w)).langs.push(l); }
        return [...by.values()].map(x => ({ text: `${P.andList(x.langs)}: ${x.w}`, state: x.warn ? "warn" : "info", open: { kind: "library", id: L.libraryId(b.lib, x.langs[0]) } })); } },
      { id: "tests", name: "Skipped tests", items: (b, links) => b.tests.map(id => L.get(links, "test", id)).filter(Boolean).map((t, _, ts) => ({ ...testItem(t, links),
        sub: ts.length === 1 ? "" : (() => { const by = new Map(); for (const l of Object.keys(b.langs)) { const k = ((t.results[l] || {}).bugRuns || {})[b.id]; if (k) { const w = k === t.results[l].runs ? (k === 1 ? "it" : `all ${k} runs`) : `${k} of ${plural(t.results[l].runs, "run")}`; (by.get(w) || by.set(w, []).get(w)).push(l); } }
          return [...by].map(([w, ls]) => `skips ${w} in ${P.andList(ls)}`).join(" · "); })() })) },
      // A row names its repository only when the configs are in more than one.
      { id: "code", name: "Where it is declared", items: (b, links) => b.configs.map(c => ({ text: `${c.lang}: ${c.path}`, sub: new Set(b.configs.map(x => x.repo)).size > 1 ? L.short(c.repo) : "", state: "info",
        open: code(c.repo, shaOf(links, c.repo), c.path, 1) })) },
      // A PR that removes the bug from its config fixes it. A PR of the change that edits the same code, and whose
      // config doesn't declare the bug, is named too: it may be the fix, as its title can say.
      { id: "prs", name: "PRs", items: (b, links) => {
        const langs = (list, pr) => andList([...new Set(list.filter(a => a.pr === pr).map(a => a.lang))].sort());
        const prs = list => [...new Set(list.map(a => a.pr))];
        return [...prs(b.added).map(pr => ({ pr, words: `adds it in ${langs(b.added, pr)}` })), ...prs(b.removed).map(pr => ({ pr, words: `fixes it in ${langs(b.removed, pr)}`, fix: true })),
          ...(b.mayFix || []).filter(m => !b.removed.some(a => a.pr === m.pr)).map(m => ({ pr: m.pr, words: `edits the same code, ${andList(m.files.map(fileName))}, and doesn't declare it`, fix: true }))]
          .map(a => ({ text: `${L.short(a.pr)} ${a.words}`, sub: (L.get(links, "pr", a.pr) || {}).title || "", state: a.fix ? "ok" : "info", open: { url: prUrl(links, a.pr) } })); } },
    ] },
  { id: "library", name: "Library",
    find: (links, id) => L.get(links, "library", id) || (() => { const [lib, lang] = id.split("|"); return lib && lang ? { id, lib, lang, from: "main", codebase: (L.codebaseOf(links, lib, lang) || {}).key || null } : null; })(),
    title: x => `${x.lib} ${x.lang}${x.from === "main" ? " · main" : (x.prs || []).length ? ` · ${andList(x.prs.map(L.short))}` : x.pr ? ` · ${L.short(x.pr)}` : ""}`,
    // What isn't measured has its own section below, so it isn't a problem line too.
    within: (p, x) => p.lib === x.lib && p.langs.includes(x.lang) && p.kind !== "unmeasured",
    code: (x, links) => libFiles(x, links).slice(0, CODE_VIEWS).map(f => changedItem(links, f)), why: (x, links) => libraryWhy(x, links),
    relations: [
      { id: "components", name: "Components", items: (x, links, ps) => {
        const cb = L.get(links, "codebase", x.codebase);
        if (!cb) return [{ text: "No duvet report", state: "none" }];
        if (cb.state !== "done") return [{ text: cb.state === "ci" ? "CI is still running" : `No duvet report: ${cb.why || "none yet"}`, state: cb.state === "ci" ? "ci" : "none" }];
        // The change's own components first, then the ones whose annotated code the change's files edit here.
        const edited = new Set(links.files.filter(f => f.repo === cb.repo).map(f => f.path));
        const editsHere = c => c.rules.some(id => ((L.get(links, "rule", id) || { code: {} }).code[cb.key] || []).some(a => edited.has(a.path)));
        // Library code that a PR of another commit edits, like a PR stacked on the one whose report this is, isn't
        // in that report, so no component can be named for it.
        const named = links.components.filter(c => c.mine || editsHere(c));
        const elsewhere = links.files.filter(f => f.repo === cb.repo && f.kind === "library" && f.lib === cb.lib && cb.langs.includes(f.lang) && f.sha !== cb.ref
          && !named.some(c => c.rules.some(id => ((L.get(links, "rule", id) || { code: {} }).code[cb.key] || []).some(a => a.path === f.path))));
        const reportPr = (links.prs.find(p => p.sha === cb.ref) || {}).name;
        const unnamed = [...new Set(elsewhere.map(f => f.pr))].map(pr => ({ text: `${L.short(pr)}'s library code: ${plural(elsewhere.filter(f => f.pr === pr).length, "file")}`,
          state: "none", open: { kind: "pr", id: pr },
          sub: `this tab reads ${reportPr ? `${reportPr}'s` : "another commit's"} duvet report, which doesn't hold ${L.short(pr)}'s code, so its components can't be named` }));
        return [...named.sort((a, b) => (b.mine ? 1 : 0) - (a.mine ? 1 : 0)).map(c => {
          // The words of view 1: red only where view 1 says the change's new code cites no spec rule.
          // A report with no text for the spec matches its annotations by section, as the component's tab does.
          const tw = textlessWhy(cb, c.id), secs = tw && sectionsRow(c, cb, links);
          if (secs) return { text: c.title, sub: secs.words, state: "info", open: { kind: "component", id: c.id } };
          if (!c.readers.includes(cb.key)) return { text: c.title, sub: tw || `no ${L.codebaseName(cb)} annotation cites any of its spec requirements`, state: tw ? "none" : c.mine && unreadIn(ps, cb) ? "bad" : "old", open: { kind: "component", id: c.id } };
          const rs = c.rules.map(id => L.get(links, "rule", id)).filter(r => r.inReport.includes(cb.key));
          const cited = rs.filter(r => r.code[cb.key] || r.exceptions[cb.key]).length;
          const ran = rs.filter(r => r.tests.some(id => { const t = L.get(links, "test", id); return t.kind === "local" ? (r.local[cb.key] || []).length : (t.results[x.lang] || {}).ran; })).length;
          const t = testedWords(cb, rs, ran, links);
          return { text: c.title, sub: `annotations cite ${cited} of ${plural(rs.length, "spec requirement")} · ${t.words}`, state: c.mine && cited === rs.length && t.all ? "ok" : "info",
            open: { kind: "component", id: c.id } };
        }), ...unnamed];
      } },
      { id: "results", name: "Results", items: (x, links) => {
        const run = links.runs[x.lib];
        if (!run) return [{ text: "No test server", state: "info" }];
        if (run.state !== "done") return [{ text: run.state === "ci" ? "CI is still running" : `No run: ${run.why || "none yet"}`, state: run.state === "ci" ? "ci" : "none" }];
        // Runs, the same unit every view counts a known bug's skips in.
        // partner counts a pair's runs that the other language skipped, so a language's runs add up to its JUnit's.
        const by = { pass: 0, fail: 0, bug: 0, unsupported: 0, contract: 0, partner: 0, skip: 0 };
        const offs = [];
        for (const t of links.tests.filter(t => t.lib === x.lib)) { const r = t.results[x.lang]; if (r) for (const k of Object.keys(by)) by[k] += r[k] || 0; if (r && r.contract) offs.push(t); }
        const total = Object.values(by).reduce((a, b) => a + b, 0);
        // This tab is a library's, so a contract skip names the test class that turns the shared test off.
        const classes = [...new Set(offs.map(t => t.cls))];
        const off = offs.length === 1 ? `skip because ${offs[0].cls} turns off the shared test “${P.testName(offs[0]).slice(offs[0].cls.length + 2)}”`
          : `skip because ${andList(classes)} ${classes.length === 1 ? "turns" : "turn"} off ${offs.length} shared tests`;
        const words = [[by.fail, "fail"], [by.bug, "skip for known bugs"], [by.unsupported, "not supported"], [by.contract, off], [by.partner, "skip because the other language of their pair can't run them"], [by.skip, "skipped"]].filter(([n]) => n);
        const b = (run.built || {})[x.lang];
        const from = !b ? "" : b.pr ? `built from ${L.short(b.pr)}${b.head ? "" : ` at ${b.commit.slice(0, 7)}, not its head ${((L.get(links, "pr", b.pr) || {}).sha || "").slice(0, 7)}`}` : `built from main at ${b.commit.slice(0, 7)}`;
        return [{ text: total ? `${C.fmt(by.pass)} of ${C.fmt(total)} ${total === 1 ? "run" : "runs"} pass${words.length ? `, ${words.map(([n, w]) => `${C.fmt(n)} ${w}`).join(", ")}` : ""}` : "no test ran",
          state: by.fail ? "bad" : "info", open: { kind: "cirun", id: x.lib }, sub: from }];
      } },
      { id: "failing", name: "Failing tests", items: (x, links) => links.tests.filter(t => t.lib === x.lib && (t.results[x.lang] || {}).state === "fail").map(t => testItem(t, links)) },
      // A bug the change's problems name is under Problems, so it isn't listed again. The bugs of components outside
      // the change fold under one row, as facts. Each is named by what it does, as its tab is.
      { id: "bugs", name: "Known bugs", items: (x, links) => {
        const ours = b => b.tests.some(id => (L.get(links, "test", id) || { rules: [] }).rules.some(r => ((L.get(links, "component", (L.get(links, "rule", r) || {}).component) || {}).mine)));
        const inProblems = b => P.bugSkips(links, b, x.lang, true).length > 0 || b.added.some(a => a.lang === x.lang);
        const row = b => { const skips = P.bugSkips(links, b, x.lang);
          return { text: b.description || b.id, sub: skips.length ? `skips ${P.skipsWords(skips)}` : "declared, and it skips no run of the tests read", state: skips.length && ours(b) ? "warn" : "info", open: { kind: "bug", id: b.id } }; };
        const all = links.bugs.filter(b => b.lib === x.lib && b.langs[x.lang] && !inProblems(b)), other = all.filter(b => !ours(b));
        return [...all.filter(ours).map(row), ...(other.length ? [{ text: `${plural(other.length, "known bug")} of components outside the change`, state: "info", folder: true, children: other.map(row) }] : [])];
      } },
      { id: "coverage", name: "Lines no test runs", items: (x, links) => links.findings.filter(f => f.lib === x.lib && f.lang === x.lang && f.kind === "line-not-run").map(findingItem) },
      // Only its own: a read of another language's data, like rust's per-test coverage, isn't listed under net.
      { id: "unmeasured", name: "Not measured", items: (x, links) => links.unmeasured.filter(u => u.lib === x.lib && (u.lang ? u.lang.split(", ").includes(x.lang) : u.kind !== "read"))
        .map(u => ({ text: P.unmeasuredWords(u, links), state: "none", open: { kind: "unmeasured", id: u.id } })) },
    ] },
  // A line of view 1 that holds several problems, like "5 new tests cite no rule": the things it is about.
  { id: "line", name: "Line", kindName: () => "",
    find: (links, id, problems) => {
      for (const g of P.groupsOf(problems)) { const l = P.linesOf(g.problems, links).find(x => x.id === id); if (l) return { id, line: l }; }
      return null;
    },
    title: x => x.line.text,
    within: () => false,
    relations: [
      // Lines of code in the order of the file, by their first line.
      { id: "items", name: x => aboutName(x.line.problems), fold: "all", open: true, items: (x, links) => hoisted([...x.line.problems].sort((a, b) => (a.file || "").localeCompare(b.file || "") || (a.line || 0) - (b.line || 0)).map((p, k, all) => {
        const t = p.thing.kind === "test" && L.get(links, "test", p.thing.id);
        // A line of test annotations, like reach's, is one row per test, naming each rule its annotations cite.
        if (t && p.fields.quote) {
          const mine = all.filter(o => o.thing.kind === "test" && o.thing.id === t.id);
          if (mine[0] !== p) return null;
          const it = testItem(t, links), quotes = [...new Set(mine.map(o => o.fields.quote).filter(Boolean))];
          // A test that cites no rule quotes text that is no rule: its own part says so, with the text.
          const first = p.kind === "no-rule" ? [`quotes “${andList(quotes)}”, which is no spec requirement`, "quotesOnly"] : [`cites ${andList(quotes)}`, "quote"];
          const keep = it.parts.map((w, k) => [w, it.keys[k]]).filter(([, k]) => k !== first[1]);
          const parts = [first[0], ...keep.map(([w]) => w)];
          return { ...it, parts, keys: [first[1], ...keep.map(([, k]) => k)], sub: parts.join(" · ") };
        }
        if (t) return testItem(t, links);
        const pr = p.pr && L.get(links, "pr", p.pr);
        // A row whose words name its PR, like "(in rust#180)" from its inPr field, has said where it is, so it
        // doesn't add the language.
        const text = p.thing.kind === "change" && pr ? `${pr.name}: ${pr.title}` : P.shortOf(p);
        return { text, sub: p.thing.kind === "change" || (pr && p.fields.inPr === pr.name) ? "" : andList(p.langs || []), state: P.KIND[p.kind].severity,
          open: p.url && p.thing.kind === "change" ? { url: p.url } : p.thing };
      }).filter(Boolean), x.line.problems.filter(p => p.thing.kind === "test").map(p => L.get(links, "test", p.thing.id)).filter(Boolean), P.KIND[x.line.problems[0].kind].says || []) },
    ] },
  { id: "pr", name: "PR", list: "prs",
    title: p => `${p.name}: ${p.title}`,
    titleEdit: p => p.state === "open" ? { value: p.title, pr: p.id, field: "title" } : undefined,
    within: (q, p) => q.pr === p.id,
    code: (p, links) => prCode(p, links), why: (p, links) => prWhy(p, links),
    relations: [
      // What the PR is now: draft or ready, its base, its review and whether it merges cleanly, then its diff.
      // A row that needs the reader acts on itself (acts): a review that is waited on has the review's actions, a branch
      // behind its base has Update from base, merge conflicts have Fix with Kiro. Each act is a PR action of the Kiro
      // extension's practions.js, or the id of the change's line that Fix with Kiro fixes.
      // For a reviewer: what is wrong, what the PR does part by part, then the walk from each spec requirement to
      // its code, its tests and their results.
      { id: "wrong", name: "What's wrong", fold: "ordered", items: (p, links, ps) => prWrong(p, links, ps) },
      { id: "parts", name: "What it does", fold: "ordered", when: (p, links) => links.files.some(f => f.pr === p.id), items: (p, links, ps) => prParts(p, links, ps) },
      { id: "walk", name: (p, links) => prRules(p, links).length ? "From each spec requirement to its results" : "What ran it", fold: "ordered", when: (p, links) => prRules(p, links).length > 0 || prTests(p, links).length > 0 || prServers(p, links).length > 0,
        items: (p, links) => prWalk(p, links) },
      { id: "summary", name: "Summary", items: (p, links, ps) => {
        const review = { APPROVED: ["Approved", "ok"], CHANGES_REQUESTED: ["Changes requested", "bad"], REVIEW_REQUIRED: ["Waiting for a review", "warn"] }[p.review] || [p.review ? p.review.toLowerCase() : "No review needed", "info"];
        const merge = { dirty: ["Has merge conflicts", "bad"], behind: ["Behind its base branch", "warn"], blocked: ["Blocked by a required check or review", "warn"], clean: ["Merges cleanly", "ok"], unstable: ["Merges, with checks failing that aren't required", "warn"] }[p.mergeableState];
        const open = p.state === "open", act = (action, label) => ({ action, label, pr: p.id });
        // GitHub asks no review of a PR on another PR's branch yet, but it will once that PR merges, as the PR list says
        // (prListOf), unless the default branch's rules ask none (reviewLater false).
        const later = open && !p.review && p.waitsOn && p.reviewLater !== false;
        if (later) review.splice(0, 2, `Needs a review once ${L.short(`${p.waitsOn.repo}#${p.waitsOn.n}`)} merges`, "warn");
        const reviewActs = open && (p.review === "REVIEW_REQUIRED" || later) ? [act("approve", "Approve"), act("approveComment", "Approve with comment"), act("requestChanges", "Request changes"), act("comment", "Comment"), act("reviewers", "Request reviewers")] : [];
        // Fix with Kiro fixes a line of view 1 by its id: the line that holds this PR's conflicts.
        const conflict = P.linesOf((ps || []).filter(x => x.kind === "merge-conflicts" && x.group !== "acked"), links).find(l => l.problems.some(q => q.pr === p.id));
        const mergeActs = !open ? [] : p.mergeableState === "behind" ? [act("update", "Update from base")] : p.mergeableState === "dirty" && conflict ? [{ fix: conflict.id, label: "Fix with Kiro" }] : [];
        return [
          { text: p.state === "merged" ? "Merged" : p.state === "closed" ? "Closed" : p.draft ? "Draft" : "Ready for review", sub: p.author ? `by ${p.author}` : "", state: p.draft || p.state !== "open" ? "info" : "ok" },
          { text: `Base: ${p.base || "?"}`, sub: p.waitsOn ? `merges after ${L.short(`${p.waitsOn.repo}#${p.waitsOn.n}`)}` : "", state: "info", ...(p.waitsOn ? { open: prOpen(links, p.waitsOn) } : {}) },
          { text: review[0], state: review[1], open: { url: p.url }, ...(reviewActs.length ? { acts: reviewActs } : {}) },
          ...(merge ? [{ text: merge[0], state: merge[1], open: { url: p.url }, ...(mergeActs.length ? { acts: mergeActs } : {}) }] : []),
          { text: "Open the diff", sub: `every file ${p.name} changes`, state: "info", open: { diff: { pr: p.id } } },
          { text: `Open ${p.name} on GitHub`, state: "info", open: { url: p.url } }];
      } },
      // Its description, which GitHub shows on top of the PR. Only an open PR's can be edited here.
      { id: "body", name: "Description", when: p => typeof p.body === "string", items: p => [{ text: p.body.trim() ? "" : "It has no description", state: "info",
        code: p.body, wrap: true, codeEdit: p.state === "open" ? { value: p.body, pr: p.id, field: "body" } : undefined }] },
      { id: "checks", name: "Checks", items: p => {
        const ci = p.ci || {};
        if (ci.error) return [{ text: `Couldn't read its checks: ${C.whyOf(ci.error)}`, state: "none", open: { url: `${p.url}/checks` } }];
        const required = (ci.required || []).map(c => ({ text: c.name, sub: `${c.on ? `required on ${c.on}` : "required"} · ${c.conclusion.toLowerCase()}`, state: c.conclusion === "SUCCESS" ? "ok" : c.conclusion === "RUNNING" ? "ci" : "bad", open: { url: c.url || `${p.url}/checks` } }));
        const other = otherFailed(p) ? [otherFailed(p)] : [];
        return [...required, ...other, ...(!required.length ? [{ text: "GitHub requires no check on this PR's base branch", state: "info" }] : [])];
      } },
      // Its files are under What it does, by part.
      // Its reviews and comments, oldest first; each opens on GitHub.
      { id: "talk", name: "Conversation", fold: "ordered", items: p => p.talk === null ? [{ text: "Couldn't read its reviews and comments", state: "none", open: { url: p.url } }]
        : !(p.talk || []).length ? [{ text: "No reviews or comments yet", state: "info" }]
        : p.talk.map(t => ({ text: t.kind === "review" ? `${t.who} ${{ APPROVED: "approved", CHANGES_REQUESTED: "asked for changes", COMMENTED: "reviewed", DISMISSED: "had a review dismissed" }[t.state] || t.state.toLowerCase()}` : `${t.who} commented`,
          sub: [String(t.at).slice(0, 10), P.cut(String(t.body).replace(/\s+/g, " ").trim(), 160)].filter(Boolean).join(" · "),
          state: t.state === "APPROVED" ? "ok" : t.state === "CHANGES_REQUESTED" ? "bad" : "info", open: { url: t.url || p.url } })) },
    ] },
  // A list of tests: the tests the change adds or edits ("change"), the tests of a library's test server feature
  // ("feature|MPL|multi") or of a whole library ("lib|MPL"). Each test once, the ones that need a look first.
  { id: "tests", name: "Tests",
    find: (links, id) => { const [how, lib, f] = String(id).split("|");
      const tests = how === "change" ? links.tests.filter(t => t.added) : how === "feature" ? links.tests.filter(t => t.lib === lib && (t.features || []).includes(f))
        : how === "lib" ? links.tests.filter(t => t.lib === lib && t.kind !== "local") : null;
      return tests && { id, how, lib, feature: f, tests }; },
    short: x => x.how === "change" ? "of the change" : "",
    title: x => x.how === "change" ? `The change's tests: ${x.tests.length}` : x.how === "feature" ? `${x.lib} tests of the ${x.feature} feature: ${x.tests.length}` : `Every ${x.lib} test server test: ${x.tests.length}`,
    within: () => false,
    relations: [
      { id: "each", name: "Tests", fold: "all", items: (x, links) => testList(x.tests, links) },
    ] },
  // A list of rules: the rules the change's tests or code cite ("change"), or every rule of a spec ("component|<spec>").
  { id: "rules", name: "Spec requirements",
    find: (links, id) => { const at = String(id).indexOf("|"), how = at < 0 ? id : id.slice(0, at), c = at < 0 ? "" : id.slice(at + 1);
      const comp = how === "component" && (L.get(links, "component", c) || L.get(links, "component", L.specOf(c)));
      const rules = how === "change" ? links.rules.filter(r => r.touched) : comp ? comp.rules.map(r => L.get(links, "rule", r)).filter(Boolean) : null;
      return rules && { id, how, component: comp || null, rules }; },
    short: x => x.how === "change" ? "the change cites" : "",
    title: x => x.how === "change" ? `Every spec requirement the change's tests or code cite: ${x.rules.length}` : `Every spec requirement of ${x.component.title}: ${x.rules.length}`,
    within: () => false,
    relations: [
      { id: "component", name: "Spec", when: x => !!x.component, items: x => [{ text: `${x.component.title}: the spec file ${x.component.id}`, state: "info", open: { kind: "component", id: x.component.id } }] },
      { id: "rules", name: "Spec requirements", fold: "all", items: (x, links, ps) => {
        // Two specs can have a section of the same name, like OnDecrypt: a section is of its spec, and with more than
        // one spec its name says which, like "Multi-Keyring: OnDecrypt".
        const by = new Map(), key = r => `${r.spec}#${r.section}`;
        for (const r of x.rules) (by.get(key(r)) || by.set(key(r), []).get(key(r))).push(r);
        const specs = new Set(x.rules.map(r => r.spec));
        const nameOf = r => specs.size > 1 ? `${(L.get(links, "component", r.component) || {}).title || r.spec.split("/").pop()}: ${sectionName(r)}` : sectionName(r);
        // A section is named by its heading, not its slug.
        // Under its section's heading, a rule row says neither the section's name nor its slug again.
        const inSection = r => { const i = ruleItem(r, ps, links), slug = `${r.spec.split("/").pop()}#${r.section}`;
          return { ...i, text: quote(r), sub: String(i.sub || "").split(" · ").filter(w => w && w !== slug).join(" · ") }; };
        return by.size === 1 ? x.rules.map(r => ruleItem(r, ps, links)) : [...by].map(([sec, rs]) => ({ text: nameOf(rs[0]), sub: plural(rs.length, "spec requirement"), state: "info", folder: true, expand: true, children: rs.map(inSection) }));
      } },
    ] },
  { id: "unmeasured", name: "Not measured", list: "unmeasured",
    // The tab names its kind, Not measured, before the title, so the title doesn't.
    title: u => (UNMEASURED_TITLE[u.kind] || (x => `${x.lib} ${x.lang || ""} ${x.kind}`))(u).replace(/\s+/g, " ").trim(),
    relations: [
      // A PR the run didn't build says why in its line already ("rust results are from rust#179").
      { id: "why", name: "Why", when: u => u.kind !== "unbuilt", items: u => [{ text: u.why || (u.state === "ci" ? "CI is still running" : "No data yet"), state: u.state === "ci" ? "ci" : "none", open: u.url ? { url: u.url } : u.pr ? { url: `https://github.com/${u.pr.replace("#", "/pull/")}/checks` } : undefined }] },
      // A PR the run didn't build: its own CI's checks are what tested its code.
      { id: "pr", name: "PR", when: u => u.kind === "unbuilt" && !!u.pr, items: u => [{ text: L.short(u.pr), sub: "its tab shows what its own CI checked", state: "info", open: { kind: "pr", id: u.pr } }] },
    ] },
];
// A Not measured tab's title, by what wasn't measured, in the words view 1 uses.
const UNMEASURED_TITLE = {
  findings: u => `${L.short(u.pr)}'s lines no test runs and mutants`,
  unbuilt: u => `${L.short(u.pr)} isn't in the commons test server run`,
  tests: u => `the ${u.lib} test server run`,
  duvet: u => `the ${u.lib} ${u.lang || ""} duvet report`,
  lines: u => `the ${u.lib} ${u.lang || ""} lines each test runs`,
  read: () => "what couldn't be read",
  fuzz: u => `the ${u.lib} ${u.lang || ""} fuzz run`,
};
// One check of one library in one language, the cell of the checks grid: what needs a look first and open, then
// the rest folded. id is "<check>|<library>|<language>", like "tests|MPL|rust" (checks.js ROWS ids). A test server
// cell lists its tests: the failing ones, the ones a known bug skips, then the rest under one fold. Another check's
// cell lists the change's problems that check found there.
const CELL_PROBLEMS = { duvet: ["rule-no-test", "rule-no-run", "rule-unsupported", "rule-not-run-here", "rule-no-cite", "no-rule", "component-unread"],
  reach: ["reach", "reach-cant"], lines: ["untested"], branches: ["untested"], mutants: ["mutant", "no-reason"], conformance: ["review-smithy"] };
const cellTests = (x, links, pick) => links.tests.filter(t => t.lib === x.lib && t.results[x.lang] && pick(t.results[x.lang]))
  .sort((a, b) => P.testName(a).localeCompare(P.testName(b)));
const cellTest = (t, x, links, state, sub) => ({ text: P.testName(t), sub, state, open: { kind: "test", id: t.id } });
// A mutation testing cell's mutants: every mutant of the change's components in its library and language, each
// {comp, repo, sha, m, reasoned, why}, m being the run's record ({file, line, description, status, reason,
// killed_by, tests_run}), repo and sha what the run tested, and reasoned whether the component's reasons file
// explains it, with why its why sentence. null when no component of the change has a run there.
const MUTANT_NOT_CAUGHT = new Set(["survived", "not_covered"]);
function cellMutants(x, links) {
  let out = null;
  for (const { comp, data } of links.mutation || []) {
    const r = ((data || {}).mutation || {})[`${x.lib}|${x.lang}`];
    if (!r || r.status !== "done") continue;
    out = out || [];
    for (const p of r.parts || []) {
      const res = p.results || {}, at = res.summary || {}, whys = new Map(((res.reasons || {}).list || []).map(z => [z.title, z.why || ""]));
      for (const m of res.mutants || []) if (m.status !== "not_sampled")
        out.push({ comp, repo: at.repository || r.repo || "", sha: at.commit || "", m, reasoned: whys.has(m.reason), why: whys.get(m.reason) || "" });
    }
  }
  return out;
}
const compName = (c, links) => (L.get(links, "component", c.spec) || {}).title || c.name || c.id;
// A file's lines at the commit its mutation run tested, or at the change's read when that is all there is.
const mutantText = (links, { repo, sha, m }) => (links.mutantSources || {})[`${repo}|${sha}|${m.file}`] || (links.sources || {})[`${repo}|${m.file}`] || null;
// The duvet annotations of a file: [{line, target, quote}], line being its //= line. A //= line that names a key,
// like type=test, belongs to the block above it.
function annotationsIn(text) {
  const out = [];
  text.forEach((t, i) => {
    const at = t.match(/^\s*\/\/=\s*(\S+)/);
    if (at && !/^[\w-]+=/.test(at[1])) out.push({ line: i + 1, target: at[1], words: [] });
    const q = t.match(/^\s*\/\/#\s?(.*)$/);
    if (q && out.length && ANNOTATION.test(text[i - 1] || "")) out[out.length - 1].words.push(q[1]);
  });
  return out.map(b => ({ line: b.line, target: b.target, quote: flat(P.quoteOf(b.words.join(" "))) })).filter(b => b.quote);
}
// The spec requirements a mutant's line is for: [{key, rule, target, quote}], rule being the change's spec
// requirement when it is one of them. The duvet report's own annotations come first (rulesAt); else the
// annotations in the file the run tested whose code the line is in (reachEndIn), each matched to a spec
// requirement by its words.
function mutantRules(links, y, text) {
  const own = rulesAt(links, y.repo, y.m.file, y.m.line).map(o => ({ key: o.rule.id, rule: o.rule }));
  if (own.length || !text) return own;
  const line = n => n >= 1 && n <= text.length ? text[n - 1] : undefined;
  const here = annotationsIn(text).filter(b => b.line <= y.m.line && y.m.line <= reachEndIn(line, b.line));
  return [...new Map(here.map(b => {
    const rule = links.rules.find(r => { const q = flat(P.quoteOf(r.quote)); return q && (q === b.quote || (b.quote.length > 20 && q.includes(b.quote))); });
    return rule ? [rule.id, { key: rule.id, rule }] : [`${b.target}|${b.quote}`, { key: `${b.target}|${b.quote}`, target: b.target, quote: b.quote }];
  })).values()];
}
// The mutants as their lines: [{repo, sha, file, line, mutants, all, text}], mutants the ones of ms on the line and
// all every mutant of the run on it, caught or not, so a line says which tests catch its other changes.
function mutantLines(ms, every, links) {
  const key = y => `${y.repo}|${y.sha}|${y.m.file}|${y.m.line}`, out = new Map();
  for (const y of ms) (out.get(key(y)) || out.set(key(y), { repo: y.repo, sha: y.sha, file: y.m.file, line: y.m.line, comp: y.comp, mutants: [], all: [], text: mutantText(links, y) }).get(key(y))).mutants.push(y);
  for (const y of every) { const l = out.get(key(y)); if (l) l.all.push(y); }
  return [...out.values()];
}
const notRun = l => l.mutants.every(y => y.m.status === "not_covered");
// The tests that run a line: from the change's per-test coverage when it has the line, else from the mutation run,
// which counts the tests it ran on each mutant and names the one that caught each caught one.
function mutantLineTests(l, links) {
  if (notRun(l)) return { words: "No test runs it", tests: [] };
  const on = (links.testsOnLine[L.lineId(l.repo, l.file, l.line)] || []).map(o => L.get(links, "test", o.test)).filter(Boolean);
  const caught = l.all.filter(y => y.m.status === "killed");
  const killers = [...new Map(caught.flatMap(y => [].concat(y.m.killed_by || []).map(k => [k, { t: killerOf(links, k), k, y }]))).values()];
  const ran = Math.max(0, ...l.mutants.map(y => y.m.tests_run || 0));
  const n = on.length || ran;
  const words = n ? `${plural(n, "test")} ${n === 1 ? "runs" : "run"} it, and none fails on ${l.mutants.length === 1 ? "this mutant" : "these mutants"}` : "Tests run it, and none fails on these mutants";
  const tests = [...new Map([...on.map(t => [t.id, { text: P.testName(t), sub: "runs this line", state: "info", open: { kind: "test", id: t.id } }]),
    ...killers.map(({ t, k, y }) => [t ? t.id : k, { text: t ? P.testName(t) : String(k).replace(/^.*\[class:(?:[\w$]+\.)*([\w$]+)\]\/\[[\w-]+:([\w$]+).*$/, "$1.$2"),
      sub: `runs this line, and catches \`${y.m.description || "a change"}\` on it`, state: "info", ...(t ? { open: { kind: "test", id: t.id } } : {}) }])]).values()];
  return { words, tests };
}
// One line with mutants no test catches: where it is, its mutants on one line, the line in its file, and the tests
// that run it. It opens the line's own page.
function mutantLineItem(l, links, state) {
  // The same change at several places on the line, like each && of it, is one name with how many.
  const t = mutantLineTests(l, links), seen = new Map();
  for (const y of l.mutants) { const d = y.m.description || y.m.kind || "a change"; seen.set(d, (seen.get(d) || 0) + 1); }
  const ds = [...seen].map(([d, n]) => `\`${d}\`${n > 1 ? ` at ${n} places` : ""}`);
  return { text: `${fileName(l.file)} line ${l.line}: ${t.words.charAt(0).toLowerCase()}${t.words.slice(1)}`, state,
    sub: `${plural(l.mutants.length, "mutant")} no test catches: ${ds.join(", ")}`,
    ...(l.text ? { view: { lines: l.text, line: l.line, end: l.line } } : l.mutants[0].m.source_line ? { code: l.mutants[0].m.source_line } : {}),
    ...(l.repo ? { open: { kind: "code", id: L.lineId(l.repo, l.file, l.line) } } : {}),
    children: t.tests };
}
// Lines no test runs first, then by file and line.
const byLine = (a, b) => (notRun(b) - notRun(a)) || a.file.localeCompare(b.file) || a.line - b.line;
// The mutants as the star walks to them: one heading per spec requirement, each line of code under it, the lines
// no test runs first, and the lines no spec requirement is for in their own group at the end.
function mutantsByRule(ms, every, links, state) {
  const groups = new Map(), none = [];
  for (const l of mutantLines(ms, every, links)) {
    const rs = mutantRules(links, l.mutants[0], l.text);
    if (!rs.length) none.push(l);
    for (const r of rs) (groups.get(r.key) || groups.set(r.key, { r, lines: [] }).get(r.key)).lines.push(l);
  }
  const count = ls => ls.reduce((n, l) => n + l.mutants.length, 0);
  const lineWords = ls => `${plural(ls.length, "line")}, ${plural(count(ls), "mutant")} no test catches`;
  // Spec requirements whose annotations stack over the same lines, like three over one return, are one heading:
  // the first, then the others under it.
  const same = new Map();
  for (const g of groups.values()) { const k = g.lines.map(l => `${l.file}:${l.line}`).sort().join(" "); (same.get(k) || same.set(k, []).get(k)).push(g); }
  const words = r => r.rule ? quote(r.rule) : `“${P.cut(r.quote, 110)}”`;
  const out = [...same.values()].map(gs => { const { r, lines } = gs[0], also = gs.slice(1).map(g => words(g.r));
    return { heading: true, state, lines: lines.sort(byLine), text: words(r),
      sub: [`${String(r.rule ? r.rule.spec || "" : r.target).split("/").pop()} · ${lineWords(lines)}`, also.length && `the same ${lines.length === 1 ? "line is" : "lines are"} for ${also.join(" and ")}`].filter(Boolean).join(" · "),
      ...(r.rule ? { open: { kind: "rule", id: r.rule.id } } : {}) }; })
    .sort((a, b) => (a.lines.some(notRun) ? 0 : 1) - (b.lines.some(notRun) ? 0 : 1) || byLine(a.lines[0], b.lines[0]))
    .map(({ lines, ...g }) => ({ ...g, children: lines.map(l => mutantLineItem(l, links, state)) }));
  if (none.length) out.push({ heading: true, state, text: "No spec requirement", sub: `No duvet annotation is above these lines · ${lineWords(none)}`,
    children: none.sort(byLine).map(l => mutantLineItem(l, links, state)) });
  return out;
}
// ---------- a check's page: the walk ----------
// Every check's page walks the way the spec page does: a heading for each spec requirement, its code in a short
// view of its file, the tests that run that code under it, and each test's result in the page's language. What
// needs a look comes first; what is fine still shows, so a reader can see what the check looked at.

// A file's lines at a commit, from what the change's read has: the file at that commit, else the library file the
// read has at the commit its tests ran. null when it has neither.
const linesAt = (links, repo, sha, path) => (links.checkSources || {})[`${repo}|${sha}|${path}`] || (links.mutantSources || {})[`${repo}|${sha}|${path}`]
  || (links.sources || {})[`${repo}|${path}`] || null;
// The duvet report of the cell's library that covers its language, like the MPL's Dafny one for Go.
const cellCodebase = (x, links) => links.codebases.find(c => c.lib === x.lib && (c.langs || []).includes(x.lang)) || null;
const WALK_RANK = { bad: 0, warn: 1, ci: 2, none: 3, old: 4, info: 5, ok: 6 };
const worst = states => states.reduce((a, b) => (WALK_RANK[b] ?? 9) < (WALK_RANK[a] ?? 9) ? b : a, "ok");
// A test's result in one language, as an item under the code it runs. sub, when given, goes before the result.
function testResult(t, lang, sub = "") {
  const r = t.results[lang];
  const state = !r ? "none" : r.fail ? "bad" : (r.bugs || []).length ? "warn" : P.ranHere(r) ? "ok" : "none";
  return { text: P.testName(t), state, sub: [sub, r ? P.runWords(r) : `doesn't run in ${C.langName(lang)}`].filter(Boolean).join(" · "), open: { kind: "test", id: t.id } };
}
// Code at line `line` of a file as an item: where it is, then the code in its file, lit from line to end (else to
// the end of the code under an annotation there). With no text for the file, it is its place alone.
function codeItem(links, { repo, sha, path, line, end }, { text = "", sub = "", state = "info", children = [] } = {}) {
  const lines = linesAt(links, repo, sha, path);
  const last = end || (lines ? reachEndIn(n => n >= 1 && n <= lines.length ? lines[n - 1] : undefined, line) : line);
  return { text: text || `${fileName(path)} line ${line}${last > line ? `-${last}` : ""}`, sub, state,
    ...(lines ? { view: { lines, line, end: Math.min(last, lines.length) } } : {}), open: code(repo, sha, path, line), children };
}
// A spec requirement as a heading over its items, its spec and section in grey.
const ruleHeading = (r, state, more, children) => ({ heading: true, state, text: quote(r),
  sub: [`${fileName(r.spec)} · ${r.heading || r.section}`, more].filter(Boolean).join(" · "), open: { kind: "rule", id: r.id }, children });
// Headings, what needs a look first, then in spec order.
const byNeed = (links, hs) => { const at = new Map(links.rules.map((r, i) => [r.id, i]));
  return hs.sort((a, b) => WALK_RANK[a.state] - WALK_RANK[b.state] || (at.get((a.open || {}).id) ?? 1e9) - (at.get((b.open || {}).id) ?? 1e9)); };
// A spec requirement's code in a codebase: its annotations, each its code in its file, the first with children under it.
// With none, a line that says so, the children under it.
function ruleCode(links, r, cb, children, state = "info") {
  const at = cb ? r.code[cb.key] || [] : [], ex = cb ? (r.exceptions || {})[cb.key] : null;
  if (ex && ex.length) return [codeItem(links, ex[0], { sub: `an exception: ${P.cut(ex[0].why || "no reason given", 90)}`, state, children })];
  // A report with no text for the spec has its annotations by section: the nearest one of the section.
  const near = !at.length && cb ? ((r.sectionCode || {})[cb.key] || [])[0] : null;
  if (near) return [codeItem(links, near, { sub: "an annotation of its section; the report can't say which of the section's spec requirements it is for", state, children })];
  if (!at.length) return [{ text: cb ? `No ${L.codebaseName(cb)} annotation cites it` : "No duvet report covers this language", state: "none", children }];
  return at.map((a, i) => codeItem(links, a, { sub: a.implied || a.kind === "I" ? "an implication: right by how it is built" : "", state, children: i ? [] : children }));
}

// ---------- a node's code and why it matters ----------
// Every node's page reads as the spec page does: what it is, its code in the file view, why it matters, then the
// nodes it links to. A kind's code(x, links) answers its code as items with a view; why(x, links, problems)
// answers one or two plain sentences made from the links, never words Kiro wrote.

// A file's lines at a commit: a check's, a mutant's or a test's read, else the file at any commit the read has
// (a line's id has no commit), else a file the change adds, whose patch is the whole file. null when none has it.
function wholeOf(links, repo, sha, path) {
  const maps = [links.checkSources, links.mutantSources, links.testSources].map(m => m || {});
  const exact = sha && (linesAt(links, repo, sha, path) || (links.testSources || {})[`${repo}|${sha}|${path}`]);
  if (exact) return exact;
  for (const m of maps) for (const k of Object.keys(m)) if (k.startsWith(`${repo}|`) && k.endsWith(`|${path}`)) return m[k];
  if ((links.sources || {})[`${repo}|${path}`]) return links.sources[`${repo}|${path}`];
  const f = links.files.find(f => f.repo === repo && f.path === path && f.status === "added" && f.text);
  if (!f) return null;
  const last = Math.max(0, ...Object.keys(f.text).map(Number));
  return Array.from({ length: last }, (_, i) => f.text[i + 1] ?? "");
}
// A run of numbers as [[from, to]]: the lines a PR changes, which the file view marks.
const rangesOf = ns => [...new Set(ns)].sort((a, b) => a - b).reduce((out, n) => {
  const last = out[out.length - 1]; if (last && n === last[1] + 1) last[1] = n; else out.push([n, n]); return out; }, []);
// Lines line to end of a file as an item in the file view, else its place alone (with code, a block of it).
function viewItem(links, { repo, sha, path, line, end }, { text = "", sub = "", state = "info", added = [], code: block = "", codeEdit } = {}) {
  const lines = wholeOf(links, repo, sha, path);
  const last = Math.max(line, end || line);
  const view = lines && line >= 1 && line <= lines.length ? { lines, line, end: Math.min(last, lines.length), added } : null;
  return { text: text || `${fileName(path)} line ${line}${last > line ? `–${last}` : ""}`, sub, state, open: code(repo, sha, path, line),
    ...(view ? { view } : block ? { code: block, lang: "java" } : {}), ...(codeEdit ? { codeEdit } : {}) };
}
// A file a PR changes, its first run of changed lines lit (at most LIT_RUN of them), its other changed lines marked.
const LIT_RUN = 8;
function changedItem(links, f, text = "") {
  const ns = (f.lines || []).filter(n => n >= 1), runs = rangesOf(ns), [first, last] = runs[0] || [1, 1];
  return viewItem(links, { repo: f.repo, sha: f.sha || shaOf(links, f.repo), path: f.path, line: first, end: Math.min(last, first + LIT_RUN - 1) }, { text: text || `${fileName(f.path)}: ${f.status === "added" ? "a new file" : changeWords(f)}`,
    sub: f.path.slice(0, f.path.lastIndexOf("/")), added: rangesOf(ns) });
}
const CODE_VIEWS = 6;
// What a level asks of every library, in plain words.
const LEVEL_WORDS = { MUST: "Every library must do this.", "MUST NOT": "Every library must not do this.", SHOULD: "Every library should do this.", "SHOULD NOT": "Every library should not do this.", MAY: "A library may do this." };
// The languages a test passes in, fails in, and skips for a known bug in.
function runsOf(t) {
  const ls = Object.keys(t.results || {}).sort();
  return { pass: ls.filter(l => P.ranHere(t.results[l]) && !t.results[l].fail), fail: ls.filter(l => t.results[l].fail), skip: ls.filter(l => !P.ranHere(t.results[l]) && (t.results[l].bugs || []).length) };
}
function runSentence(t) {
  if (t.kind === "local") return `It is ${andList(t.langs || [])}'s own test, which only that library's CI runs.`;
  const r = runsOf(t);
  return [r.fail.length && `It fails in ${andList(r.fail)}.`, r.pass.length ? `It passes in ${andList(r.pass)}.` : !r.fail.length && "It ran in no language.",
    r.skip.length && `It skips ${andList(r.skip)} for a known bug.`].filter(Boolean).join(" ");
}
const compTitle = (links, id) => (L.get(links, "component", id) || {}).title || fileName(id);
const testWhy = (t, links) => {
  const rs = t.rules.map(id => L.get(links, "rule", id)).filter(Boolean), comps = [...new Set(rs.map(r => compTitle(links, r.component)))];
  const alone = rs.filter(r => r.tests.length === 1).length;
  const what = !rs.length ? "It cites no spec requirement, so no spec says what it must check."
    : `It checks ${rs.length === 1 ? "one spec requirement" : plural(rs.length, "spec requirement")} of the ${andList(comps)}.${alone ? ` It is the only test of ${rs.length === 1 ? "it" : alone === rs.length ? "all of them" : `${alone} of them`}.` : ""}`;
  return `${what} ${runSentence(t)}`;
};
const testCode = (t, links) => {
  if (!t.path) return [];
  // A body's last lines can be blank: the view lights its code alone.
  const trim = b => String(b || "").replace(/\s+$/, ""), size = b => trim(b).split("\n").length;
  const line = t.bodyLine || t.line, end = t.body ? line + size(t.body) - 1 : t.end || line;
  return [viewItem(links, { repo: t.repo, sha: t.sha, path: t.path, line, end }, { code: t.body || "", codeEdit: linesEdit(trim(t.body), { ...fileOf(t), line }) }),
    ...(t.contractAt ? [viewItem(links, { ...t.contractAt, end: t.contractAt.line + size(t.contractBody) - 1 },
      { text: `The shared test it runs: ${fileName(t.contractAt.path)} line ${t.contractAt.line}`, code: t.contractBody || "", codeEdit: linesEdit(trim(t.contractBody), t.contractAt) })] : [])];
};
// A spec requirement's code: each language's annotation of it, in its file.
const ruleNodeCode = (r, links) => codebasesOf(links, r.component).filter(cb => cb.state === "done").flatMap(cb => {
  const ex = (r.exceptions || {})[cb.key] || [], at = r.code[cb.key] || [], a = at[0] || ex[0];
  if (!a) return [];
  return [codeItem(links, a, { text: `${L.codebaseName(cb)}: ${fileName(a.path)} line ${a.line}`, sub: ex.length && !at.length ? `an exception: ${P.cut(ex[0].why || "no reason given", 90)}` : a.implied || a.kind === "I" ? "an implication: right by how it is built" : "" })];
});
const ruleWhy = (r, links) => {
  const cbs = codebasesOf(links, r.component).filter(cb => cb.state === "done"), cited = cbs.filter(cb => (r.code[cb.key] || []).length).map(L.codebaseName);
  return [LEVEL_WORDS[r.level] || "The spec says this.", cited.length ? `The ${andList(cited)} code cites it.` : "No library's code cites it.",
    r.tests.length ? `${plural(r.tests.length, "test")} ${r.tests.length === 1 ? "checks" : "check"} it.` : "No test checks it."].join(" ");
};
const lineCode = (x, links) => x.line ? [viewItem(links, { repo: x.repo, sha: shaOf(links, x.repo), path: x.path, line: x.line }, { text: `${fileName(x.path)} line ${x.line}` })]
  : (f => f ? [changedItem(links, f)] : [viewItem(links, { repo: x.repo, sha: shaOf(links, x.repo), path: x.path, line: 1 }, { text: fileName(x.path) })])(links.files.find(f => f.repo === x.repo && f.path === x.path));
const lineWhy = (x, links) => {
  const rs = lineRules(links, x), on = links.testsOnLine[L.lineId(x.repo, x.path, x.line)] || [], tests = new Set(on.map(o => o.test)), langs = [...new Set(on.map(o => o.lang))].sort();
  const unrun = links.findings.some(f => f.kind === "line-not-run" && f.repo === x.repo && f.file === x.path && f.line <= x.line && x.line <= (f.end_line || f.line));
  const what = !x.line ? "" : rs.length === 1 ? `It is the code for ${quote(rs[0])}.` : rs.length ? `It is the code for ${plural(rs.length, "spec requirement")}.` : "No spec requirement names this code.";
  const run = !x.line || !isCode(x.path) ? "" : tests.size ? `${plural(tests.size, "test")} ${tests.size === 1 ? "runs" : "run"} it in ${andList(langs)}.` : unrun ? "No test runs it." : "Nothing records which tests run it.";
  return [what, run].filter(Boolean).join(" ");
};
// A component's code: in each language, the file that holds most of its annotations, at the first one.
const componentCode = (c, links) => codebasesOf(links, c.id).filter(cb => cb.state === "done").flatMap(cb => {
  const ats = c.rules.flatMap(id => ((L.get(links, "rule", id) || { code: {} }).code[cb.key] || []));
  if (!ats.length) return [];
  const n = new Map(); for (const a of ats) n.set(a.path, (n.get(a.path) || 0) + 1);
  const top = [...n].sort((a, b) => b[1] - a[1])[0][0], first = ats.filter(a => a.path === top).sort((a, b) => a.line - b.line)[0];
  return [codeItem(links, first, { text: `${L.codebaseName(cb)}: ${fileName(top)}`, sub: `${plural(n.get(top), "annotation")} of its spec requirements${n.size > 1 ? `, and ${ats.length - n.get(top)} more in ${plural(n.size - 1, "other file")}` : ""}` })];
});
const componentWhy = (c, links) => {
  const touched = c.rules.filter(id => (L.get(links, "rule", id) || {}).touched).length;
  const tests = links.tests.filter(t => t.rules.some(id => (L.get(links, "rule", id) || {}).component === c.id)).length;
  return `It is the spec of the ${c.title}: ${plural(c.rules.length, "spec requirement")}. The change touches ${touched === c.rules.length ? "all" : touched} of them${tests ? `, and ${plural(tests, "test")} cite them` : ""}.`;
};
// A known bug's code: the line of each test that skips for it, like `.unlessKnownBug("its-id")`. Tests that skip
// through one shared line, like a helper's, share its view, which names them.
const bugCode = (b, links) => { const at = new Map();
  for (const t of b.tests.map(id => L.get(links, "test", id)).filter(t => t && t.path)) {
    const lines = wholeOf(links, t.repo, t.sha, t.path);
    if (!lines) continue;
    const has = n => lines[n - 1] && lines[n - 1].includes(`"${b.id}"`);
    let n = 0; for (let k = t.line || 1; k <= Math.min(lines.length, t.end || lines.length); k++) if (has(k)) { n = k; break; }
    if (!n) n = lines.findIndex((l, i) => has(i + 1)) + 1;
    if (!n) continue;
    const k = `${t.repo}|${t.path}|${n}`; (at.get(k) || at.set(k, { t, n, tests: [] }).get(k)).tests.push(t);
  }
  return [...at.values()].slice(0, CODE_VIEWS).map(({ t, n, tests }) => viewItem(links, { repo: t.repo, sha: t.sha, path: t.path, line: n },
    { text: tests.length === 1 ? `${P.testName(t)}: ${fileName(t.path)} line ${n}` : `${fileName(t.path)} line ${n}`, sub: tests.length > 1 ? `${plural(tests.length, "test")} skip through this line` : "" })); };
const bugWhy = (b, links) => {
  const skips = Object.keys(b.langs).filter(l => P.bugSkips(links, b, l).length).sort(), n = b.tests.length;
  const prs = [...new Set(b.added.map(a => a.pr))].map(L.short), fixes = [...new Set(b.removed.map(a => a.pr))].map(L.short);
  return [skips.length ? `${plural(n, "test")} ${n === 1 ? "skips" : "skip"} ${andList(skips)} for it, so ${n === 1 ? "it doesn't check" : "they don't check"} ${skips.length === 1 ? "that library" : "those libraries"}.`
    : "No test read skips for it.", prs.length && `${andList(prs)} ${prs.length === 1 ? "adds" : "add"} it.`, fixes.length && `${andList(fixes)} ${fixes.length === 1 ? "fixes" : "fix"} it.`].filter(Boolean).join(" ");
};
const libFiles = (x, links) => links.files.filter(f => f.kind === "library" && f.lib === x.lib && f.lang === x.lang && isCode(f.path));
const libraryWhy = (x, links) => {
  const fs = libFiles(x, links), ran = links.tests.filter(t => t.lib === x.lib && P.ranHere((t.results || {})[x.lang])).length;
  return [fs.length ? `The change edits ${plural(fs.length, "file")} of its code.` : "The change edits none of its code.", ran ? `${plural(ran, "test")} ran in it.` : "No test of the change ran in it."].join(" ");
};
// A PR's code: its files of code, library code first, each at its first changed line.
const prFiles = (p, links) => links.files.filter(f => f.pr === p.id && isCode(f.path) && !L.generatedTest(f.path)).sort((a, b) => (b.kind === "library" ? 1 : 0) - (a.kind === "library" ? 1 : 0));
const prCode = (p, links) => { const fs = prFiles(p, links);
  return [...fs.slice(0, CODE_VIEWS).map(f => changedItem(links, f)),
    ...(fs.length > CODE_VIEWS ? [{ text: `${plural(fs.length - CODE_VIEWS, "more file")} of code`, sub: "What it does lists every file", state: "info", open: { diff: { pr: p.id } } }] : [])]; };
const prWhy = (p, links) => {
  const added = prTests(p, links).filter(t => t.added), rs = prRules(p, links), lib = links.files.filter(f => f.pr === p.id && f.kind === "library");
  return [added.length && `It adds or edits ${plural(added.length, "test")}${rs.length ? ` that check ${plural(rs.length, "spec requirement")}` : ""}.`,
    lib.length && `It changes ${plural(lib.length, "file")} of library code.`, !added.length && !lib.length && (fs => {
      const parts = FILE_GROUPS.filter(g => fs.some(f => FILE_GROUPS.find(h => h.is(f, links)) === g)).map(g => g.name.toLowerCase());
      return `It changes ${plural(fs.length, "file")}: ${andList(parts)}.`; })(links.files.filter(f => f.pr === p.id))].filter(Boolean).join(" ");
};

// Test servers: each spec requirement its tests cite, its code, then those tests and their results here. Tests
// that cite none are their own group at the end.
function testsWalk(x, links) {
  const cb = cellCodebase(x, links), by = new Map(), none = [];
  // Fuzz cases are the Fuzz check's.
  for (const t of cellTests(x, links, () => true).filter(t => t.kind !== "fuzz")) {
    const rs = t.rules.map(id => L.get(links, "rule", id)).filter(Boolean);
    if (!rs.length) none.push(t);
    for (const r of rs) (by.get(r.id) || by.set(r.id, { r, tests: [] }).get(r.id)).tests.push(t);
  }
  const out = byNeed(links, [...by.values()].map(({ r, tests }) => { const ts = tests.map(t => testResult(t, x.lang)), state = worst(ts.map(t => t.state));
    return ruleHeading(r, state, plural(tests.length, "test"), ruleCode(links, r, cb, ts)); }));
  if (none.length) { const items = byClass(none, x.lang);
    out.push({ heading: true, state: worst(items.map(i => i.state)), text: "No spec requirement", sub: `These tests cite no spec requirement · ${plural(none.length, "test")}`, children: items }); }
  return out;
}
// Tests as items by their class, when there are more than a few: a class's tests that need a look, then up to
// CLASS_SHOWN more, and how many pass. A change of test vectors runs thousands of tests that cite no spec
// requirement, and the page names each class rather than each test.
const CLASS_SHOWN = 20;
function byClass(tests, lang) {
  const items = tests.map(t => testResult(t, lang));
  if (items.length <= 8) return items;
  const by = new Map();
  tests.forEach((t, i) => (by.get(t.cls) || by.set(t.cls, []).get(t.cls)).push(items[i]));
  return [...by].map(([cls, list]) => { const look = list.filter(i => LOOK.has(i.state)), rest = list.filter(i => !LOOK.has(i.state)), passing = list.filter(i => i.state === "ok").length;
    return { text: cls, state: worst(list.map(i => i.state)), sub: `${plural(list.length, "test")}${passing === list.length ? ", every one passes" : `, ${passing} pass`}`,
      children: [...look, ...rest.slice(0, CLASS_SHOWN)] }; }).sort((a, b) => WALK_RANK[a.state] - WALK_RANK[b.state] || a.text.localeCompare(b.text));
}
// Fuzz: each fuzz target, with each of its cases' results here. A fuzz case cites no spec requirement.
function fuzzWalk(x, links) {
  const ts = links.tests.filter(t => t.kind === "fuzz" && t.lib === x.lib && t.results[x.lang]);
  if (!ts.length) return [{ text: "No fuzz run here", sub: "fuzz runs only when CI asks for it", state: "none" }];
  const by = new Map();
  for (const t of ts) (by.get(t.cls) || by.set(t.cls, []).get(t.cls)).push(t);
  return [...by].map(([cls, list]) => { const items = list.map(t => testResult(t, x.lang));
    return { heading: true, state: worst(items.map(i => i.state)), text: cls, sub: plural(list.length, "fuzz case"), children: items }; })
    .sort((a, b) => WALK_RANK[a.state] - WALK_RANK[b.state]);
}
// Duvet: each spec requirement of the change's components in this report, its annotation's code, then the tests
// that cite it and their results here.
function duvetWalk(x, links) {
  const cb = cellCodebase(x, links);
  if (!cb) return [{ text: `No duvet report covers ${C.langName(x.lang)}`, state: "none" }];
  // A spec requirement of the change is this library's when a duvet report of the library has it.
  const ours = r => [...r.inReport, ...Object.keys(r.code)].some(k => k.startsWith(`${x.lib}|`));
  const hs = links.rules.filter(r => r.mine && ours(r)).map(r => {
    const row = ruleRow(r, cb, links);
    if (!row) return null;
    const ts = r.tests.map(id => L.get(links, "test", id)).filter(Boolean).filter(t => t.results[x.lang] || t.kind === "local");
    const kids = ts.map(t => t.kind === "local" ? { text: P.testName(t), sub: "a local test cites it", state: "ok", open: { kind: "test", id: t.id } } : testResult(t, x.lang));
    if (!ts.length) kids.push({ text: "No test cites it", state: row.state === "ok" ? "info" : row.state });
    // The row's words past its report's name, less the annotation's place, which the code under it shows.
    const words = String(row.text).replace(/^[^:]*:\s*/, "").replace(/^(annotation|implication) at \S+ line \d+ · /, "");
    return ruleHeading(r, row.state, words, ruleCode(links, r, cb, kids));
  }).filter(Boolean);
  return hs.length ? byNeed(links, hs) : [{ text: "None of the change's spec requirements is in this duvet report", state: "none" }];
}
// Duvet test reach: each spec requirement a test cites, the code under its annotation that the test must run,
// then the test and whether it runs that code.
const REACH_WORDS = { reached: "runs this code", missed: "never runs this code", "cant-check": "coverage can't see this code" };
function reachWalk(x, links) {
  const cb = cellCodebase(x, links), rs = (links.reach || []).filter(y => cb && y.codebase === cb.key);
  if (!rs.length) return [{ text: "No duvet test reach here", sub: cb && cb.reach && cb.reach.why ? cb.reach.why : "no reach report for this language", state: "none" }];
  const by = new Map();
  for (const y of rs) (by.get(y.rule) || by.set(y.rule, []).get(y.rule)).push(y);
  return byNeed(links, [...by].map(([id, ys]) => {
    const r = L.get(links, "rule", id) || { id, spec: String(ys[0].target).replace(/^spec\//, "").split("#")[0], section: String(ys[0].target).split("#")[1] || "", quote: ys[0].quote };
    // Tests that must run the same code share its one view.
    const kids = [], byCode = new Map();
    for (const y of ys) {
      const state = y.verdict === "reached" ? "ok" : y.verdict === "cant-check" ? "none" : "bad";
      // The test whose code holds the test annotation, else the annotation's place.
      const t = links.tests.find(z => z.repo === y.repo && z.path === y.path && z.line <= y.line && y.line <= (z.end || z.line));
      const words = `${t ? "" : "the test here "}${REACH_WORDS[y.verdict] || y.verdict}${y.why ? ` · ${y.why}` : ""}`;
      const test = t ? { text: P.testName(t), sub: words, state, open: { kind: "test", id: t.id } }
        : { text: `${fileName(y.path)} line ${y.line}`, sub: words, state, ...(y.path ? { open: code(y.repo, y.sha, y.path, y.line) } : {}) };
      for (const g of y.regions || []) {
        const at = { repo: y.codeRepo, sha: y.codeSha, path: g.path, line: (g.region || [g.line])[0], end: (g.region || [])[1] }, k = `${at.path}|${at.line}|${at.end}`;
        const had = byCode.get(k);
        if (had) { had.children.push(test); had.state = worst([had.state, state]); continue; }
        byCode.set(k, kids[kids.push(codeItem(links, at, { state, children: [test] })) - 1]);
      }
      if (!(y.regions || []).length) kids.push(test);
    }
    return ruleHeading(r, worst(kids.map(k => k.state)), plural(ys.length, "test annotation"), kids);
  }));
}

// Line and branch coverage: the library code the change edits in this language, each block of changed lines in
// its file under the spec requirement it is for, with the tests that run it. Blocks no test runs, or with a branch
// side no test takes, first; lines no spec requirement is for in their own group at the end.
function coverageWalk(x, links, branches) {
  const fs = links.files.filter(f => f.kind === "library" && f.lib === x.lib && f.lang === x.lang && (f.code || []).length);
  if (!fs.length) return [{ text: `The change edits no ${C.langName(x.lang)} library code`, state: "none" }];
  const groups = new Map(), none = { r: null, blocks: [] };
  for (const f of fs) {
    const mine = links.findings.filter(g => g.pr === f.pr && g.file === f.path), pr = L.get(links, "pr", f.pr) || {};
    // What the PR's CI measured: a line no test runs, or a branch side no test takes, is a finding on its line.
    const missed = n => mine.some(g => (branches ? g.kind === "branch-not-taken" : g.kind === "line-not-run") && g.line <= n && n <= (g.end_line || g.line));
    const checked = ((pr.checked || {})[branches ? "branches" : "lines"] || []).length > 0;
    // Consecutive changed lines under one spec requirement are one block.
    let block = null, key = "";
    for (const n of [...f.code].sort((a, b) => a - b)) {
      const rs = rulesAt(links, f.repo, f.path, n), k = rs.map(y => y.rule.id).sort().join(" ");
      if (!block || k !== key || n - block.end > 3) {
        block = { f, line: n, end: n, missed: [], checked };
        key = k;
        if (!rs.length) none.blocks.push(block);
        else { const g = groups.get(k) || groups.set(k, { r: rs[0].rule, also: rs.slice(1).map(y => y.rule), blocks: [] }).get(k); g.blocks.push(block); }
      }
      block.end = n;
      if (missed(n)) block.missed.push(n);
    }
  }
  const item = b => {
    const ts = [...new Set(Array.from({ length: b.end - b.line + 1 }, (_, i) => b.line + i).flatMap(n => (links.testsOnLine[L.lineId(b.f.repo, b.f.path, n)] || [])
      .filter(o => o.lang === x.lang).map(o => o.test)))].map(id => L.get(links, "test", id)).filter(Boolean);
    const gaps = branches ? links.findings.filter(g => g.kind === "branch-not-taken" && g.pr === b.f.pr && g.file === b.f.path && b.line <= g.line && g.line <= b.end) : [];
    const state = b.missed.length ? "bad" : b.checked || ts.length ? "ok" : "none";
    const sub = b.missed.length ? (branches ? gaps.map(g => { const e = g.evidence || {}; return e.condition ? `No test makes \`${e.condition}\` ${e.outcome || "go the other way"}` : g.what; }).join(" · ")
      : `No test runs ${b.missed.length === 1 ? `line ${b.missed[0]}` : `${plural(b.missed.length, "line")} of it`}`)
      : b.checked ? (branches ? "every branch side here runs" : "every line here runs") : ts.length ? "" : "not measured: no coverage of this file was read";
    return codeItem(links, { repo: b.f.repo, sha: b.f.sha, path: b.f.path, line: b.line, end: b.end }, { sub, state,
      children: ts.sort((a, c) => P.testName(a).localeCompare(P.testName(c))).map(t => testResult(t, x.lang, "runs these lines")) });
  };
  const out = byNeed(links, [...groups.values()].map(g => { const items = g.blocks.map(item);
    return ruleHeading(g.r, worst(items.map(i => i.state)), [plural(g.blocks.reduce((n, b) => n + b.end - b.line + 1, 0), "line"), g.also.length && `the same lines are for ${g.also.map(quote).join(" and ")}`].filter(Boolean).join(" · "), items); }));
  if (none.blocks.length) { const items = none.blocks.map(item);
    out.push({ heading: true, state: worst(items.map(i => i.state)), text: "No spec requirement", sub: "No duvet annotation is above these lines", children: items }); }
  return out;
}
// Smithy conformance: each difference from the Smithy model that the PRs' CI found in this language's library,
// at its line of the conformance config, with the reason the config gives.
function conformanceWalk(x, links) {
  const lib = L.get(links, "library", L.libraryId(x.lib, x.lang));
  const fs = lib ? links.findings.filter(f => f.check === "conformance" && f.repo === lib.repo) : [];
  if (!fs.length) return [{ text: lib && lib.from === "pr" ? "The PR's CI found no new difference from the Smithy model" : "No PR of the change is in this language's library", state: lib && lib.from === "pr" ? "ok" : "none" }];
  return fs.map(f => { const e = f.evidence || {}, pr = L.get(links, "pr", f.pr) || {};
    return { heading: true, state: f.level === "error" ? "bad" : "warn", text: P.shapeOf(e.id) || f.title, sub: f.what || "",
      children: [codeItem(links, { repo: f.repo, sha: f.sha || pr.sha, path: f.file, line: f.line || 1, end: f.end_line || f.line || 1 }, { sub: (f.why || []).join(" "), state: "info" })] }; });
}

// The Proofs check's summary: a page's script tags give it, and in Node it is read here.
const proofsSummary = () => (C.summaries || {}).proofs || (node ? require("../summaries/proofs.js") : null);
// Proofs: what proves this language's code, then the library files the change edits there, each in its file. Code
// built from Dafny is proven by the Dafny verification jobs of its repository's CI; native Rust code by Verus.
function proofsWalk(x, links) {
  const impl = C.implementationOf(x.lib, x.lang), data = (links.proofs || {})[x.lib], Pr = proofsSummary();
  if (!impl || !data || !Pr) return [{ text: "The change's read has no proofs data for this language", state: "none" }];
  const cell = Pr.cells({ ...data, lib: x.lib, loading: false }, x.lang).proofs, d = (data.dafny || {})[x.lang];
  const words = String(cell.title || "").split("\n");
  const state = cell.state === "pass" ? "ok" : cell.state === "fail" ? "bad" : cell.state === "ci" ? "ci" : cell.state === "part" ? "warn" : "none";
  const edited = links.files.filter(f => f.kind === "library" && f.repo === impl.repo && f.lib === x.lib && (f.code || []).length && (!f.lang || f.lang === x.lang || impl.dafny));
  const files = edited.map(f => codeItem(links, { repo: f.repo, sha: f.sha, path: f.path, line: Math.min(...f.code), end: Math.min(...f.code) },
    { text: f.path, sub: `${plural(f.code.length, "changed line")}${impl.dafny ? "; the verification jobs check the whole repository" : ""}`, state: "info" }));
  return [{ text: words[0] || (cell.state === "none" ? "Nothing proves this code" : "Not read yet"), sub: words.slice(1).join(" · "), state,
    ...(d && d.run ? { open: { url: d.run.url } } : {}), children: files }];
}
// Examples: each keyring of the library, the ones the PR adds first, with its example files in this language.
function examplesWalk(x, links) {
  const data = (links.examples || {})[x.lib], col = data && data.cols && data.cols[x.lang];
  if (!data || data.state === "na") return [{ text: "The examples catalog lists no keyring of this library", state: "none" }];
  if (data.error || (col && col.error)) return [{ text: "Couldn't read the examples", sub: data.error || col.error, state: "none" }];
  if (!col || !col.found) return [{ text: "No examples folder for this language", state: "none" }];
  const added = new Set(col.added || []);
  // The keyrings with no example that the PR doesn't add are one line that names them.
  const bare = data.keyrings.filter(k => !(col.found[k.feature] || []).length && !added.has(k.feature));
  const rest = bare.length ? [{ text: `No example in ${C.langName(x.lang)}: ${andList(bare.map(k => k.name))}`, state: "none" }] : [];
  return data.keyrings.filter(k => !bare.includes(k)).map(k => { const found = col.found[k.feature] || [], adds = added.has(k.feature);
    return { heading: true, text: k.name, state: found.length ? (adds ? "ok" : "info") : adds ? "bad" : "none",
      sub: [adds && "this PR adds it", found.length ? plural(found.length, "example file") : "no example"].filter(Boolean).join(" · "),
      children: found.map(path => ({ text: path, state: "info", open: code(col.repo, col.ref, path, 1) })) }; })
    .sort((a, b) => (b.sub.startsWith("this PR") ? 1 : 0) - (a.sub.startsWith("this PR") ? 1 : 0) || WALK_RANK[a.state] - WALK_RANK[b.state]).concat(rest);
}
// What the change's read couldn't read for a check, like a test server run still going: its kind in links.unmeasured.
const CELL_UNREAD = { tests: "tests", fuzz: "fuzz", duvet: "duvet", reach: "duvet", lines: "lines", branches: "lines" };
const cellUnread = (x, links) => (links.unmeasured || []).filter(u => u.kind === CELL_UNREAD[x.row] && u.lib === x.lib && (!u.lang || u.lang.split(", ").includes(x.lang)))
  .map(u => ({ text: u.state === "ci" ? "CI is still running" : `Not read: ${u.why || "no result yet"}`, state: u.state === "ci" ? "ci" : "none", ...(u.url ? { open: { url: u.url } } : {}) }));
// Each check's walk: the section's name and its items. Mutation testing has its own sections above.
const WALKS = {
  tests: { name: "Each spec requirement, its code and its tests", items: testsWalk },
  fuzz: { name: "Each fuzz target and its cases", items: fuzzWalk },
  duvet: { name: "Each spec requirement, its code and its tests", items: duvetWalk },
  reach: { name: "Each spec requirement, and the code its tests must run", items: reachWalk },
  lines: { name: "The code the change edits, and the tests that run it", items: (x, links) => coverageWalk(x, links, false) },
  branches: { name: "The code the change edits, and the tests that run it", items: (x, links) => coverageWalk(x, links, true) },
  conformance: { name: "Each difference from the Smithy model", items: conformanceWalk },
  proofs: { name: "What proves this code, and the code the change edits", items: proofsWalk },
  examples: { name: "Each keyring and its examples", items: examplesWalk },
};
// ---------- a case of a test whose cases are a map's cells ----------
// A test's cases (cases.js casesOf), once per test and links.
const caseMemo = new WeakMap();
function casesOf(t, links) {
  const byTest = caseMemo.get(links) || caseMemo.set(links, new WeakMap()).get(links);
  if (!byTest.has(t)) byTest.set(t, Cases().casesOf(t, links));
  return byTest.get(t);
}
// A case by what it does, like "StormTrackingCmc: get a, when the key is no entry, in flight".
const caseName = c => `${c.component}: ${c.cell.call.text}, when the key is ${c.cell.state}`;
// The spec requirement its test method checks, in its words.
const caseChecks = c => c.group && c.group.quote ? `it checks “${P.cut(Cases().plainQuote(c.group.quote), 160)}”` : "";
// A case as a heading over its story, which opens its own page.
const caseHeading = (c, links) => ({ text: caseName(c), sub: caseChecks(c), heading: true, state: c.state === "bad" ? "bad" : c.state === "ok" ? "ok" : "info",
  open: { kind: "case", id: c.id }, children: Cases().storyOf(c, links) });
KINDS.push({ id: "case", name: "Case",
  find: (links, id) => { const t = L.get(links, "test", String(id).split("#")[0]), c = t && (casesOf(t, links) || []).find(x => x.id === id);
    return c ? { ...c, test: t } : null; },
  title: x => caseName(x),
  tab: x => `${x.cell.call.text}, ${x.cell.state}`,
  within: () => false,
  relations: [
    { id: "kiro", name: "For Kiro", open: true, when: x => x.state === "bad", items: (x, links) => [caseWrong(x, links).kiro] },
    { id: "wrong", name: "What went wrong", open: true, fold: "ordered", when: x => x.state === "bad", items: (x, links) => caseWrong(x, links).wrong },
    { id: "checks", name: "What its test checks", open: true, when: x => !!caseChecks(x), items: x => [{ text: Cases().plainQuote(x.group.quote), sub: `${x.group.method} sends this case`, state: "info" }] },
    { id: "story", name: "The case", open: true, ordered: true, items: (x, links) => Cases().storyOf(x, links) },
    { id: "test", name: "Its test", open: true, items: (x, links) => [{ text: P.testName(x.test), sub: x.group ? `its method ${x.group.method}` : "", state: "info", open: { kind: "test", id: x.test.id } },
      { text: `Every case of ${x.component}`, sub: "the grid of states and calls on its test's page", state: "info", open: { kind: "test", id: x.test.id } }] },
  ] });
// A test's random runs (cases.js runsOf), kept per links like its cases.
const runMemo = new WeakMap();
function randomRunsOf(t, links) {
  const byTest = runMemo.get(links) || runMemo.set(links, new WeakMap()).get(links);
  if (!byTest.has(t)) byTest.set(t, Cases().runsOf(t, links));
  return byTest.get(t);
}
// A run by its test's words, like "a Default cache tracks storms as time moves", or its method's in a test of several.
const runLabel = (x, t) => t.methods > 1 ? spaced(x.method) : String(t.name).replace(/^\[[^\]]*\]\s*/, "").replace(/\s*\{\d+\}/g, "").trim() || spaced(x.method);
const runName = (x, t) => `${runLabel(x, t)}, ${Cases().MODE[x.mode] || x.mode}, in ${x.lang}`;
const runHeading = (x, t, links) => ({ text: runName(x, t), sub: Cases().runResult(x), heading: true, state: x.state, open: { kind: "srun", id: x.id }, children: Cases().runStoryOf(x, links) });
KINDS.push({ id: "srun", name: "Stateful run",
  find: (links, id) => { const t = L.get(links, "test", String(id).split("#run#")[0]), x = t && (randomRunsOf(t, links) || []).find(y => y.id === id);
    return x ? { ...x, test: t } : null; },
  title: x => `${x.test.cls}: ${runName(x, x.test)}`, tab: x => `${runLabel(x, x.test)} · ${x.lang}`,
  within: () => false,
  relations: [
    { id: "kiro", name: "For Kiro", open: true, when: x => x.state === "bad", items: (x, links) => [srunWrong(x, links).kiro] },
    { id: "wrong", name: "What went wrong", open: true, fold: "ordered", when: x => x.state === "bad", items: (x, links) => srunWrong(x, links).wrong },
    { id: "story", name: "The run", open: true, items: (x, links) => Cases().runStoryOf(x, links) },
    { id: "test", name: "Its test", open: true, items: x => [{ text: P.testName(x.test), sub: "every run, by mode and language, is on its page", state: "info", open: { kind: "test", id: x.test.id } }] },
  ] });
// ---------- a test's runs, message by message ----------
// A run file's id: its library, its test class and its display name, which names its input and its languages.
const auditId = r => `${r.lib}|${r.cls}|${r.display}`;
const RESULT_RANK = { failed: 0, skipped: 1, passed: 2 };
// A test's run files, the failing ones first, then those between two languages.
const auditsOf = t => (t.testRuns || []).slice().sort((a, b) => RESULT_RANK[a.result] - RESULT_RANK[b.result] || b.servers.length - a.servers.length
  || a.name.localeCompare(b.name) || a.lang.localeCompare(b.lang));
// The languages a run's results count it under: each side of a pair.
const langsOfRun = r => [...new Set(String(r.lang).split(">"))];
const runLangWords = r => String(r.lang).includes(">") ? (([a, b]) => `${a} encrypts, ${b} decrypts`)(r.lang.split(">")) : `in ${r.lang || "no server"}`;
const RESULT_WORDS = { passed: "passes", failed: "fails", skipped: "skipped" };
const RESULT_STATE = { passed: "ok", failed: "bad", skipped: "info" };
// An input's name past its test's own words, like "AES-256" of "[raw-aes] round trip AES-256".
const inputWords = r => String(r.name).replace(/^\[[^\]]*\]\s*/, "") || r.name;
const auditItem = (r, sub = "") => ({ text: `${inputWords(r)}, ${runLangWords(r)}: ${RESULT_WORDS[r.result] || r.result}`, sub: sub || plural(r.calls.length, "call"),
  state: RESULT_STATE[r.result] || "info", open: { kind: "trun", id: auditId(r) } });
// The lines of a test's source file by its file name, for the scenario comment each call is under: the test's own
// file or, for a shared test, its contract's.
const sourceOfRun = (t, links) => name => {
  for (const at of [t, t && t.contractAt].filter(Boolean)) if (at.path && fileName(at.path) === name) { const ls = links.testSources[`${at.repo}|${at.sha}|${at.path}`]; if (ls) return ls; }
  const f = Object.entries(links.testSources || {}).find(([k]) => k.endsWith(`/${name}`));
  return f ? f[1] : null;
};
// A run's story: what it is, how it ended, then its messages to step through.
function auditStory(r, links, t) {
  const end = Audit().resultOf(r), w = Audit().walkOf(r, sourceOfRun(t, links));
  return [
    { text: `${r.display}`, sub: [`${plural(r.calls.length, "call")} between ${andList(w.flow.parts.filter(p => p.id === "test" || p.party).map(p => p.label))}`, r.servers.length > 1 ? `servers ${r.servers.join(", ")}` : ""].filter(Boolean).join(" · "), state: "info" },
    { text: end.text, sub: end.sub || "", state: end.state },
    { text: "Step through it", sub: "each call lit on the graph of the test's parts, with what it sent and got; click a box to see that part", state: end.state === "bad" ? "bad" : "info", walk: w },
  ];
}
const auditHeading = (r, links, t) => ({ text: `${inputWords(r)}, ${runLangWords(r)}`, sub: RESULT_WORDS[r.result] || r.result, heading: true, state: RESULT_STATE[r.result] || "info",
  open: { kind: "trun", id: auditId(r) }, children: auditStory(r, links, t) });
// A test's runs as a grid: a row per input (and per encrypting language, for a pair test), a column per language.
// A cell with no run file says why under the grid: the ESDK keeps every failing run but only the first 5 passing
// runs of each test class on each server (TEST-RUNS.md).
function auditGrid(t, links) {
  const rs = auditsOf(t), pairs = rs.some(r => r.lang.includes(">"));
  const colOf = r => pairs ? r.lang.split(">")[1] : r.lang, rowOf = r => pairs ? `${inputWords(r)} · ${r.lang.split(">")[0]} encrypts` : inputWords(r);
  const cols = [...new Set(rs.map(colOf))].sort(), rows = [...new Set(rs.map(rowOf))];
  const bad = rs.filter(r => r.result === "failed").length;
  const kept = t.lib === "ESDK" ? "; – is a run with no file, as the ESDK keeps every failing run but only 5 passing runs of each test class on each server" : "";
  return [{ text: `${plural(rs.length, "run")} with a run file${bad ? `, ${bad} ${bad === 1 ? "fails" : "fail"}` : ""}`, sub: (pairs ? "a row per input and encrypting language, a column per decrypting language" : "a row per input, a column per language") + kept,
    heading: true, state: bad ? "bad" : "ok", children: [{ text: "", state: "info", grid: { head: pairs ? "Input, encrypting language" : "Input", across: pairs ? "decrypting language" : "language", cols,
      rows: rows.map(name => ({ name, cells: cols.map(c => { const r = rs.find(x => rowOf(x) === name && colOf(x) === c);
        return r ? { text: RESULT_WORDS[r.result] || r.result, state: RESULT_STATE[r.result] || "info", open: { kind: "trun", id: auditId(r) } } : { text: "–", state: "none" }; }) })) } }] }];
}
const runOfAudit = (links, id) => { const [lib, cls] = String(id).split("|"), display = String(id).slice(`${lib}|${cls}|`.length);
  return ((links.testRuns || {})[lib] || []).find(r => r.cls === cls && r.display === display) || null; };
const testOfAudit = (links, r) => links.tests.find(t => t.lib === r.lib && (t.testRuns || []).some(x => x.cls === r.cls && x.display === r.display)) || null;
KINDS.push({ id: "trun", name: "Test run",
  find: (links, id) => { const r = runOfAudit(links, id); return r ? { ...r, id, lib: r.lib || String(id).split("|")[0], test: testOfAudit(links, r) } : null; },
  title: x => `${x.cls}: ${inputWords(x)}, ${runLangWords(x)}`, tab: x => `${P.cut(inputWords(x), 40)} · ${x.lang}`,
  within: () => false,
  relations: [
    { id: "kiro", name: "For Kiro", open: true, when: x => x.result === "failed", items: (x, links) => [trunWrong(x, links).kiro] },
    { id: "wrong", name: "What went wrong", open: true, fold: "ordered", when: x => x.result === "failed", items: (x, links) => trunWrong(x, links).wrong },
    { id: "story", name: "The run", open: true, items: (x, links) => auditStory(x, links, x.test) },
    { id: "test", name: "Its test", open: true, items: x => [
      ...(x.test ? [{ text: P.testName(x.test), sub: "every run of it, by input and language, is on its page", state: "info", open: { kind: "test", id: x.test.id } }] : []),
      { text: `${x.cls}.${x.method}`, sub: "every run of this test method in the test server run", state: "info", open: { kind: "tname", id: `${x.lib}|${x.cls}|${x.method}` } }] },
  ] });

// ---------- signals: is a test any good, and what went wrong in a failing run ----------
// Each signal is one line from what a run already records: the test's calls and what came back, MockKms's
// requests, the model's state after each call, the result in each language, known bug skips, the spec
// requirements a test cites, and failures that share an error. What no run records yet is named once, in a grey
// line, so a reader knows it is missing.
const NOT_RECORDED = ["the servers' own calls to KMS, DynamoDB and S3", "each check the test made, with what it expected and what it got",
  "its results in past CI runs", "a command that runs just this run again"];
const notRecorded = (xs = NOT_RECORDED) => ({ text: "Not recorded yet", notRecorded: xs, state: "none" });
// The flows of a test's runs, kept per links like its cases.
const flowMemo = new WeakMap();
const flowOfRun = (links, r) => { const m = flowMemo.get(links) || flowMemo.set(links, new WeakMap()).get(links); if (!m.has(r)) m.set(r, Audit().flowOf(r)); return m.get(r); };
// The languages a test passes, fails and skips for a known bug in, as one line each.
function resultSignals(t, links) {
  const langs = Object.keys(t.results || {}).filter(l => l !== "commons").sort();
  const by = { bad: [], ok: [], bug: [] };
  for (const l of langs) { const x = resultOf(t, l, links), bugs = (t.results[l] || {}).bugs || []; if (x.state === "bad") by.bad.push(l); else if (bugs.length) by.bug.push([l, bugs]); else if (x.state === "ok") by.ok.push(l); }
  const out = [];
  if (by.bad.length) out.push({ text: `It fails in ${P.andList(by.bad)}`, state: "bad", open: { kind: "run", id: `${t.id}|${by.bad[0]}` } });
  if (by.ok.length) out.push({ text: `It passes in ${P.andList(by.ok)}`, state: "ok" });
  for (const id of [...new Set(by.bug.flatMap(([, b]) => b))]) out.push({ text: `Known bug ${id} skips it in ${P.andList(by.bug.filter(([, b]) => b.includes(id)).map(([l]) => l))}`, state: "warn", open: { kind: "bug", id } });
  return out;
}
// A failing case's error: what its failing language's cache returned to its call, or that it failed before it.
const caseError = c => { const x = Object.entries(c.langs).find(([, y]) => y.state === "bad"); if (!x) return null;
  const run = x[1].run, last = run && run.calls[run.calls.length - 1];
  return { lang: x[0], text: last ? (last.error ? P.cut(String(last.result).replace(/^threw\s+/, "threw "), 140) : `returned ${P.cut(last.result, 60)}`) : "failed", run }; };
// The failing cases of a test grouped by their error: [{error, lang, cases}], the largest group first.
function sameFailures(cases) {
  const by = new Map();
  for (const c of cases.filter(x => x.state === "bad")) { const e = caseError(c); if (!e) continue; const k = `${e.lang}|${e.text}`; (by.get(k) || by.set(k, { error: e.text, lang: e.lang, cases: [] }).get(k)).cases.push(c); }
  return [...by.values()].sort((a, b) => b.cases.length - a.cases.length);
}
// What a group of cases' states share, like "in flight, in-flight TTL passed": the parts every one names.
const sharedParts = cases => { const sets = cases.map(c => new Set(c.cell.state.split(", "))); return [...sets[0]].filter(p => sets.every(s => s.has(p))).join(", "); };
const sameFailureItem = (g, links, but = null) => {
  const others = g.cases.filter(c => c !== but), smallest = [...others].sort((a, b) => a.cell.path.length - b.cell.path.length)[0];
  return others.length ? { text: `${but ? "The same failure in" : "One failure in"} ${plural(others.length, `${but ? "more " : ""}${g.lang} case`)}: the call ${g.error}`, state: "bad",
    sub: [sharedParts(g.cases) && `each with the key ${sharedParts(g.cases)}`, smallest && `smallest: ${caseName(smallest)}, ${plural(smallest.cell.path.length + 1, "call")}`].filter(Boolean).join(" · "),
    children: others.slice(0, 12).map(c => ({ text: caseName(c), state: "bad", open: { kind: "case", id: c.id } })) } : null;
};
// A test's signals, for its page's "Is this test any good".
function testSignals(t, links) {
  const out = [];
  out.push(t.rules.length ? { text: `It cites ${plural(t.rules.length, "spec requirement")}`, state: "ok" }
    : (t.unknownRules || []).length ? { text: `Its ${plural(t.unknownRules.length, "test annotation")} quote text that is no spec requirement the change read`, state: "warn" }
    : { text: "It cites no spec requirement", state: "warn" });
  out.push(...resultSignals(t, links));
  const runs = auditsOf(t);
  if (runs.length) {
    const pairs = runs.filter(r => r.lang.includes(">")).length, kms = runs.reduce((n, r) => n + r.calls.filter(c => c.kind === "service").length, 0);
    out.push({ text: `${plural(runs.length, "run file")} record each call it sent a server and what came back`, state: "ok", open: { kind: "trun", id: auditId(runs[0]) } });
    if (pairs) out.push({ text: `${plural(pairs, "run")} hand data from one language to another`, sub: "one language makes it, another reads it", state: "ok" });
    if (kms) out.push({ text: `Its runs record ${plural(kms, "request")} to ${P.andList([...new Set(runs.flatMap(r => r.calls.filter(c => c.kind === "service").map(c => c.party)))])}`, state: "ok" });
    // An outside service the inputs name that no run file records a call to.
    const outside = new Map();
    for (const r of runs.slice(0, 40)) for (const o of flowOfRun(links, r).outsides) for (const n of o.names) outside.set(`${o.kind}|${n}`, { kind: o.kind, name: n });
    for (const o of outside.values()) out.push({ text: `It names the ${o.kind} ${o.name}, and no run file records a call to it`, sub: "the run files hold the test's calls to the servers, not the servers' calls to AWS", state: "info" });
  } else if (t.kind !== "local" && !t.unitTest && !casesOf(t, links) && !randomRunsOf(t, links)) out.push({ text: "No run file records its calls", sub: "its test server run has no run files for it", state: "none" });
  const cs = casesOf(t, links), rs = randomRunsOf(t, links);
  if (cs) {
    out.push({ text: `${plural(cs.length, "case")} each check one call against a model of the spec requirements`, sub: "each case's page has the model's state after each call beside what each language returned", state: "ok" });
    for (const g of sameFailures(cs).slice(0, 3)) out.push(sameFailureItem(g, links));
  }
  if (rs) out.push({ text: `${plural(rs.length, "random run")} check every call against a model of the spec requirements`,
    sub: rs.some(x => x.state === "bad") ? `${plural(rs.filter(x => x.state === "bad").length, "run")} found a call no order fits` : "every call's result fits the model", state: rs.some(x => x.state === "bad") ? "bad" : "ok" });
  out.push(notRecorded(cs || rs ? NOT_RECORDED.filter(x => !/each check the test made/.test(x)) : NOT_RECORDED));
  return out.filter(Boolean);
}
// The run file's path in its report, for a reader who opens it.
const runFilePath = (lib, file, dir) => file ? `${{ MPL: "mpl", ESDK: "esdk", "DB-ESDK": "dbesdk", primitives: "primitives" }[lib] || String(lib).toLowerCase()}/test-server/tests/build/test-results/${dir}/${file}` : "";
// "Copy for Kiro": the failing run in plain text, one fact a line, from the lines of What went wrong.
const kiroItem = lines => ({ text: "Copy for Kiro", sub: "plain text for an agent: the call that went wrong, what it sent and got, and the run file", state: "info", copy: lines.filter(Boolean).join("\n") });
// What went wrong in a failing test run, and the text for Kiro.
function trunWrong(r, links) {
  const t = r.test, w = Audit().walkOf(r), bad = w.steps.find(s => s.state === "bad"), f = bad && bad.flow, n = w.flow.steps.length;
  const c = f ? r.calls[f.call] : null, out = [];
  if (c) out.push({ text: `Step ${f.n} of ${n}: ${c.op} to ${c.party} ${c.error ? `threw ${Audit().errorWords(c.error)}` : "returned what the test doesn't expect"}`, state: "bad",
    children: bad.parts.map(p => ({ text: p.text, sub: (p.lines || []).join(" · "), state: "info" })) });
  if (r.message) out.push({ text: `The test says: ${P.cut(r.message, 300)}`, state: "bad" });
  const same = (t ? auditsOf(t) : []).filter(x => x.display !== r.display && x.name === r.name);
  if (same.length) out.push({ text: "The same input in other languages", sub: same.map(x => `${x.lang.replace(">", " to ")} ${RESULT_WORDS[x.result] || x.result}`).join(", "), state: same.some(x => x.result === "failed") ? "warn" : "info",
    children: same.slice(0, 12).map(x => auditItem(x)) });
  const errOf = x => { const e = x.calls.find(y => y.error); return e ? `${e.op}|${e.error.type}|${e.error.message}` : x.message; }, mine = errOf(r);
  const alike = (t ? auditsOf(t) : []).filter(x => x.display !== r.display && x.result === "failed" && errOf(x) === mine);
  if (alike.length) out.push({ text: `The same error in ${plural(alike.length, "more run")}`, state: "bad", children: alike.slice(0, 12).map(x => auditItem(x)) });
  for (const l of langsOfRun(r)) for (const id of ((t && t.results[l]) || {}).bugs || []) out.push({ text: `Known bug ${id} skips this test in ${l}`, state: "warn", open: { kind: "bug", id } });
  const rules = t ? t.rules.map(id => L.get(links, "rule", id)).filter(Boolean) : [];
  if (rules.length) out.push({ text: `The spec requirements it cites: ${plural(rules.length, "one")}`, state: "info", children: rules.map(x => ({ text: quote(x), state: "info", open: { kind: "rule", id: x.id } })) });
  const file = runFilePath(r.lib, r.file, "test-runs");
  if (file) out.push({ text: `Run file: ${file}`, state: "info" });
  const kiro = [`${r.cls}.${r.method} fails: ${runLangWords(r)} (${links.source || "the change"}).`, `Input: ${r.name}.`,
    c && `First wrong step: ${f.n} of ${n}, ${c.op} to the ${c.party} server${c.line ? `, sent from ${c.file} line ${c.line}` : ""}.`,
    c && `Sent: ${f.sent || "nothing"}.`, c && `Got: ${f.got || "nothing"}.`, r.message && `The test says: ${r.message}`,
    same.length && `The same input: ${same.map(x => `${x.lang.replace(">", " to ")} ${RESULT_WORDS[x.result] || x.result}`).join(", ")}.`,
    alike.length && `The same error in ${plural(alike.length, "more run")}: ${alike.slice(0, 5).map(x => `${inputWords(x)} ${runLangWords(x)}`).join("; ")}.`,
    ...rules.slice(0, 3).map(x => `Spec requirement it cites: ${x.spec}#${x.section}, ${fullQuote(x)}`), file && `Run file: ${file}.`];
  return { kiro: kiroItem(kiro), wrong: [...out, notRecorded(NOT_RECORDED.filter(x => !/past CI/.test(x)))] };
}
// What went wrong in a failing random run, and the text for Kiro.
function srunWrong(x, links) {
  const r = x.run, t = x.test, rules = ((links.stateful[x.lib] || {}).rules || {})[r.component] || {}, out = [];
  const byId = new Map(r.calls.map(c => [c.id, c])), rej = ((r.failure || {}).rejected || [])[0], c = rej && byId.get(rej.call), m = rej && (rules[rej.rule] || { text: rej.rule });
  if (r.failure) out.push({ text: `Wave ${r.failure.wave + 1} of ${r.waves || r.failure.wave + 1}: no order of its calls fits the model`, sub: r.failure.message, state: "bad" });
  if (c) out.push({ text: `The first call that differs: ${Cases().callWords(c)} ${c.error ? "threw" : "returned"} ${P.cut(String(c.result).replace(/^threw\s+/, ""), 120)}`, sub: `the model expects: ${m.text}`, state: "bad" });
  if (m && m.quote) out.push({ text: `The spec requirement: “${P.cut(Cases().plainQuote(m.quote), 220)}”`, state: "info", ...(m.target ? { sub: m.target } : {}) });
  const others = (randomRunsOf(t, links) || []).filter(y => y !== x && y.method === x.method && y.id !== x.id);
  const same = others.filter(y => y.mode === x.mode);
  if (same.length) out.push({ text: `This run in every language: ${same.map(y => `${y.lang} ${Cases().runResult(y)}`).join(", ")}`, state: same.some(y => y.state === "bad") ? "warn" : "info",
    children: same.map(y => ({ text: `${y.lang}: ${Cases().runResult(y)}`, state: y.state, open: { kind: "srun", id: y.id } })) });
  const alike = others.filter(y => y.state === "bad" && y.run.failure && rej && ((y.run.failure.rejected || [])[0] || {}).rule === rej.rule);
  if (alike.length) out.push({ text: `The same failure in ${plural(alike.length, "more run")}`, sub: `no order fits a call the model expects to follow “${m.text}”`, state: "bad",
    children: alike.map(y => ({ text: `${Cases().MODE[y.mode] || y.mode}, in ${y.lang}`, state: "bad", open: { kind: "srun", id: y.id } })) });
  for (const id of ((t.results[x.lang] || {}).bugs || [])) out.push({ text: `Known bug ${id} skips this test in ${x.lang}`, state: "warn", open: { kind: "bug", id } });
  const file = runFilePath(x.lib, r.file, "stateful-runs");
  if (file) out.push({ text: `Run file: ${file}`, state: "info" });
  const kiro = [`${r.cls}.${r.test} fails in ${x.lang}, ${Cases().MODE[r.mode] || r.mode} (${links.source || "the change"}).`, `Cache: ${r.component}, seed ${r.seed}, ${plural(r.calls.length, "call")}.`,
    r.failure && `First wrong wave: ${r.failure.wave + 1}: ${r.failure.message}`, c && `First call that differs: ${Cases().callWords(c)}; actual: ${c.result}; expected: ${m.text}.`,
    m && m.quote && `Spec requirement: ${m.target ? `${m.target}, ` : ""}“${Cases().plainQuote(m.quote)}”`, same.length && `This run in other languages: ${same.map(y => `${y.lang} ${Cases().runResult(y)}`).join(", ")}.`,
    file && `Run file: ${file}.`];
  return { kiro: kiroItem(kiro), wrong: [...out, notRecorded(NOT_RECORDED.filter(y => !/each check|past CI/.test(y)))] };
}
// What went wrong in a failing case, and the text for Kiro.
function caseWrong(c, links) {
  const data = links.stateful[c.lib], rules = (data.rules || {})[c.component] || {}, e = caseError(c), out = [];
  const model = rules[c.rule] || { text: (c.cell.rules[0] || {}).text || "" }, n = c.cell.path.length + 1, quoteOf = model.quote || (c.group || {}).quote;
  if (e) out.push({ text: `Step ${n} of ${n}: ${c.cell.call.text}: ${e.lang}'s cache ${e.text}`, sub: `the model expects: ${model.text}`, state: "bad" });
  if (e && e.run && e.run.failure) out.push({ text: `The checker says: ${e.run.failure.message}`, state: "bad" });
  if (quoteOf) out.push({ text: `The spec requirement: “${P.cut(Cases().plainQuote(quoteOf), 220)}”`, sub: model.quote ? "the model's own" : "the one its test method cites; the model's rule cites none", state: model.quote ? "info" : "warn" });
  const langs = Object.entries(c.langs).filter(([l]) => !e || l !== e.lang);
  const byWords = new Map();
  for (const [l, y] of langs) { const w = `${y.state === "bad" ? "fails" : y.text}${y.bug ? ` (${y.bug})` : ""}`; (byWords.get(w) || byWords.set(w, []).get(w)).push(l); }
  if (langs.length) out.push({ text: `This case in every other language: ${[...byWords].map(([w, ls]) => `${P.andList(ls)} ${w}`).join("; ")}`, state: "info" });
  const g = e && sameFailures(casesOf(c.test, links) || []).find(x => x.cases.some(y => y.id === c.id)), same = g && sameFailureItem(g, links, g.cases.find(y => y.id === c.id));
  if (same) out.push(same);
  for (const id of [...new Set(Object.values(c.langs).map(y => y.bug).filter(Boolean))])
    out.push({ text: `Known bug ${id} skips it in ${P.andList(Object.entries(c.langs).filter(([, y]) => y.bug === id).map(([l]) => l))}`, state: "warn", open: { kind: "bug", id } });
  const file = e && e.run ? runFilePath(c.lib, e.run.file, "stateful-runs") : "";
  if (file) out.push({ text: `Run file: ${file}`, state: "info" });
  const kiro = [`${c.test.cls} case ${c.component}, ${c.cell.id}, fails in ${e ? e.lang : "a language"} (${links.source || "the change"}).`,
    `Steps: ${[...c.cell.path, c.cell.call].map((k, i) => `${i + 1}. ${k.text}`).join("; ")}.`, e && `First wrong step: ${n} of ${n}, ${c.cell.call.text}.`,
    `Expected: ${model.text}.`, e && `Actual: ${e.text}.`, quoteOf && `Spec requirement${model.quote ? "" : " its test method cites"}: “${Cases().plainQuote(quoteOf)}”`,
    langs.length && `Other languages: ${[...byWords].map(([w, ls]) => `${P.andList(ls)} ${w}`).join("; ")}.`,
    same && `${same.text}${same.sub ? `; ${same.sub}` : ""}.`, file && `Run file: ${file}.`];
  return { kiro: kiroItem(kiro), wrong: [...out, notRecorded(NOT_RECORDED.filter(y => !/each check|past CI/.test(y)))] };
}

// ---------- one test server CI run ----------
// A library's test server run, from its run files: its GitHub run, then every test it ran by test class and method,
// the ones with a failing run first. A test method opens its runs (tname), and each run its messages (trun).
const runsOfLib = (links, lib) => (links.testRuns || {})[lib] || [];
function methodsOfLib(links, lib) {
  const by = new Map();
  for (const r of runsOfLib(links, lib)) { const k = `${r.cls}|${r.method}`; (by.get(k) || by.set(k, { cls: r.cls, method: r.method, runs: [] }).get(k)).runs.push(r); }
  return [...by.values()].map(m => ({ ...m, failed: m.runs.filter(r => r.result === "failed").length }));
}
const ciRunWords = run => [run.id ? `run ${run.id}` : "", run.sha ? `at ${String(run.sha).slice(0, 7)}` : "", run.branch ? `on ${run.branch}` : "",
  run.at ? `started ${String(run.at).replace("T", " ").replace(/:\d\dZ$/, " UTC")}` : ""].filter(Boolean).join(" · ");
KINDS.push({ id: "cirun", name: "Test server run",
  find: (links, id) => { const run = links.runs[id]; return run ? { id, lib: id, run } : null; },
  title: x => `The ${x.lib} test server run`, tab: x => `${x.lib} test server run`,
  within: () => false,
  relations: [
    { id: "run", name: "The run", open: true, items: (x, links) => {
      const rs = runsOfLib(links, x.lib), bad = rs.filter(r => r.result === "failed").length;
      return [{ text: x.run.state === "done" ? `${x.run.conclusion === "success" ? "Passed" : x.run.conclusion ? `Ended: ${x.run.conclusion}` : "Ran"} on GitHub` : x.run.state === "ci" ? "CI is still running" : `Not read: ${x.run.why || "no run yet"}`,
        sub: ciRunWords(x.run), state: x.run.conclusion === "success" ? "ok" : x.run.state === "ci" ? "ci" : x.run.conclusion ? "bad" : "info" },
        { text: rs.length ? `${plural(rs.length, "run file")}${bad ? `, ${bad} of them ${bad === 1 ? "fails" : "fail"}` : ", none fails"}` : "Its reports hold no run files",
          sub: rs.length ? `in ${andList([...new Set(rs.flatMap(r => r.servers.map(v => v.replace(/-v\d+$/, ""))))].sort())}` : "the run is older than the run files, or its tests wrote none", state: bad ? "bad" : rs.length ? "info" : "none" }];
    } },
    { id: "tests", name: "Every test it ran", open: true, fold: "all", when: (x, links) => runsOfLib(links, x.lib).length > 0, items: (x, links) => {
      const ms = methodsOfLib(links, x.lib), classes = [...new Set(ms.map(m => m.cls))];
      const failedIn = c => ms.filter(m => m.cls === c).reduce((n, m) => n + m.failed, 0);
      return classes.sort((a, b) => (failedIn(a) ? 0 : 1) - (failedIn(b) ? 0 : 1) || a.localeCompare(b)).map(c => {
        const mine = ms.filter(m => m.cls === c).sort((a, b) => (a.failed ? 0 : 1) - (b.failed ? 0 : 1) || a.method.localeCompare(b.method)), n = mine.reduce((k, m) => k + m.runs.length, 0);
        return { text: c, sub: `${plural(n, "run")}${failedIn(c) ? `, ${failedIn(c)} ${failedIn(c) === 1 ? "fails" : "fail"}` : ""}`, heading: true, state: failedIn(c) ? "bad" : "ok",
          children: mine.map(m => ({ text: spaced(m.method), sub: `${plural(m.runs.length, "run")}${m.failed ? `, ${m.failed} ${m.failed === 1 ? "fails" : "fail"}` : ""}`,
            state: m.failed ? "bad" : "ok", open: { kind: "tname", id: `${x.lib}|${m.cls}|${m.method}` } })) };
      });
    } },
  ] });
// A test method in a test server run: each of its runs, by input and language, the failing ones first.
KINDS.push({ id: "tname", name: "Test method's runs",
  find: (links, id) => { const [lib, cls, method] = String(id).split("|"), runs = runsOfLib(links, lib).filter(r => r.cls === cls && r.method === method);
    return runs.length ? { id, lib, cls, method, runs: runs.sort((a, b) => RESULT_RANK[a.result] - RESULT_RANK[b.result] || a.name.localeCompare(b.name) || a.lang.localeCompare(b.lang)) } : null; },
  title: x => `${x.cls}: ${spaced(x.method)}`, tab: x => spaced(x.method),
  within: () => false,
  relations: [
    { id: "runs", name: x => `Its ${plural(x.runs.length, "run")}`, open: true, items: x => x.runs.map(r => auditItem(r)) },
    { id: "run", name: "The test server run", open: true, items: x => [{ text: `Every test in the ${x.lib} test server run`, state: "info", open: { kind: "cirun", id: x.lib } }] },
  ] });

// The methods of a test whose runs share one name, each with its own cases: [{id, method, group, cases, bad, span}].
function methodsOf(t, links) {
  const cs = casesOf(t, links) || [], groups = ((links.stateful[t.lib] || {}).groups || {})[t.cls] || [];
  return String(t.method || "").split(", ").map((method, i) => {
    const mine = cs.filter(c => c.group && c.group.method === method);
    return { id: `${t.id}#method#${method}`, method, group: groups.find(g => g.method === method) || null, cases: mine, bad: mine.filter(c => c.state === "bad").length, span: (t.spans || [])[i] };
  });
}
KINDS.push({ id: "tmethod", name: "Test method",
  find: (links, id) => { const t = L.get(links, "test", String(id).split("#method#")[0]), m = t && methodsOf(t, links).find(y => y.id === id);
    return m ? { ...m, test: t } : null; },
  title: x => `${x.test.cls}: ${x.method}`, tab: x => spaced(x.method),
  within: () => false,
  code: (x, links) => x.span ? [viewItem(links, { repo: x.test.repo, sha: x.test.sha, path: x.test.path, line: x.span.line, end: x.span.end }, { text: `${fileName(x.test.path)} line ${x.span.line}` })] : [],
  relations: [
    { id: "checks", name: "What it checks", open: true, when: x => !!(x.group && x.group.quote), items: x => [{ text: Cases().plainQuote(x.group.quote), sub: plural(x.cases.length, "case"), state: "info" }] },
    { id: "story", name: x => x.bad ? "What fails" : "One case", open: true, when: x => x.cases.length > 0,
      items: (x, links) => { const bad = x.cases.filter(c => c.state === "bad"), first = bad[0] || x.cases[0];
        return [caseHeading(first, links), ...(bad.length > 1 ? [{ text: `${plural(bad.length - 1, "more case")} ${bad.length === 2 ? "fails" : "fail"}`, state: "bad",
          children: bad.slice(1).map(c => ({ text: caseName(c), state: "bad", open: { kind: "case", id: c.id } })) }] : [])]; } },
    { id: "cases", name: "Every case", open: true, when: x => x.cases.length > 0, items: (x, links) => Cases().gridsOf(x.cases, links) },
    { id: "test", name: "Its test", open: true, items: x => [{ text: P.testName(x.test), sub: `its ${x.test.methods} methods share one name in the test report`, state: "info", open: { kind: "test", id: x.test.id } }] },
  ] });
KINDS.push({ id: "cell", name: "Check",
  find: (links, id) => { const [row, lib, lang] = String(id).split("|"), r = C.ROW[row];
    return r && lib && lang ? { id, row, lib, lang, name: r.name, page: r.page } : null; },
  title: x => `${x.name}: ${x.lib} in ${C.langName(x.lang)}`, tab: x => `${x.name} · ${x.lib} ${C.langName(x.lang)}`,
  kindName: () => "Check",
  within: (p, x) => p.lib === x.lib && (p.langs || []).includes(x.lang) && (CELL_PROBLEMS[x.row] || []).includes(p.kind),
  relations: [
    { id: "unread", name: "Not read", open: true, fold: "all", items: cellUnread },
    // Another check's problems here are the page's own lines; with none, it says so, so the page is never blank.
    { id: "found", name: "What the change found", when: x => !WALKS[x.row] && x.row !== "mutants", items: (x, links, ps) => ps.some(p => !NOT_FIXES.has(p.group) && KIND.cell.within(p, x)) ? []
      : [{ text: "Nothing to fix here", sub: "the change's read found no problem this check counts in this language", state: "ok" }] },
    // A mutation testing cell: the mutants no test catches with no reason first and open, by spec requirement, then
    // those a reason explains, by reason, then how many the tests catch.
    { id: "noreason", name: "No test catches these, and no reason says why", open: true, fold: "all", when: x => x.row === "mutants",
      items: (x, links) => { const ms = cellMutants(x, links);
        return ms === null ? [{ text: "No mutation run here", sub: "no component of the change has a mutation testing run in this library and language", state: "none" }]
          : ms.some(y => MUTANT_NOT_CAUGHT.has(y.m.status) && !y.reasoned) ? mutantsByRule(ms.filter(y => MUTANT_NOT_CAUGHT.has(y.m.status) && !y.reasoned), ms, links, "bad")
          : [{ text: ms.some(y => MUTANT_NOT_CAUGHT.has(y.m.status)) ? "Every mutant no test catches has a reason" : "The tests catch every mutant", state: "ok" }]; } },
    { id: "reasoned", name: "No test catches these, with a reason", fold: "folded", when: x => x.row === "mutants",
      items: (x, links) => { const ms = cellMutants(x, links) || [], g = new Map();
        for (const y of ms.filter(z => MUTANT_NOT_CAUGHT.has(z.m.status) && z.reasoned)) (g.get(y.m.reason) || g.set(y.m.reason, []).get(y.m.reason)).push(y);
        return [...g].map(([title, ys]) => ({ heading: true, text: title, sub: `${ys[0].why ? `${ys[0].why} · ` : ""}${plural(ys.length, "mutant")}`, state: "ok",
          children: mutantLines(ys, ms, links).sort(byLine).map(l => mutantLineItem(l, links, "info")) })); } },
    { id: "caught", name: "Caught", when: x => x.row === "mutants",
      items: (x, links) => { const ms = cellMutants(x, links);
        if (!ms || !ms.length) return [];
        // A mutant that doesn't build, or that the run stopped, is neither caught nor missed.
        const caught = ms.filter(y => y.m.status === "killed").length, missed = ms.filter(y => MUTANT_NOT_CAUGHT.has(y.m.status)).length, other = ms.length - caught - missed;
        return [{ text: `The tests catch ${caught} of the ${caught + missed} mutants`, sub: other ? `${plural(other, "more mutant")} didn't build or didn't finish` : "", state: missed ? "info" : "ok" }]; } },
    { id: "failing", name: "Failing tests", open: true, fold: "all", when: x => x.row === "tests",
      items: (x, links) => cellTests(x, links, r => r.fail).map(t => { const r = t.results[x.lang];
        return { ...cellTest(t, x, links, "bad", P.runWords(r)), ...(r.message ? { code: String(r.message), wrap: true } : {}) }; }) },
    { id: "bugs", name: "Skipped for known bugs", open: true, fold: "all", when: x => x.row === "tests",
      items: (x, links) => cellTests(x, links, r => !r.fail && r.bugs.length).map(t => cellTest(t, x, links, "warn", `skips for ${andList(t.results[x.lang].bugs)}`)) },
    // The check's own walk (WALKS): from each spec requirement to its code, the tests that run it and their
    // results, what needs a look first. What is fine shows too, so the page says what the check looked at.
    { id: "walk", name: x => WALKS[x.row].name, open: true, ordered: true, when: x => !!WALKS[x.row], items: (x, links) => WALKS[x.row].items(x, links) },
  ] });
for (const k of KINDS) K.add(k);
const KIND = K.thing;
// The components a thing is part of, from its kind's componentsOf.
const componentsOfThing = (links, at) => { const k = KIND[at.kind], x = k && k.componentsOf && findThing(links, at.kind, at.id);
  return x ? k.componentsOf(x, links) : []; };
// A problem is a thing's when its kind's within says so, else when it is on the thing itself.
const within = (k, p, x, links) => k.within ? k.within(p, x, links) : p.thing.kind === k.id && p.thing.id === x.id;
const findThing = (links, kind, id, problems = []) => {
  const k = KIND[kind];
  if (!k) return null;
  return k.find ? k.find(links, id, problems) : L.get(links, kind, id, k.list, k.key || "id");
};
// The change's rule with these words in this spec: the same words, else one that holds the other, like a rule
// sentence of a Markdown paragraph or a duvet report's requirement. null when the change has none.
function ruleByText(links, spec, section, quote) {
  const q = L.letters(quote), same = r => r.spec === spec && (!section || r.section.toLowerCase() === String(section).toLowerCase());
  return q ? links.rules.find(r => same(r) && L.letters(r.quote) === q)
    || L.closest(links.rules.filter(r => r.spec === spec), q) : null;
}
// The change's test that a test server run of class cls named name is a run of. null when the change has none.
const testByRun = (links, cls, name) => links.tests.find(t => t.cls === cls && t.kind !== "local" && L.namesRun(t.name, name)) || null;

// ---------- a PR's files ----------
// A PR's files, each opening the change's view of it: its changed lines and the tests that run each. A PR with more
// than FILES_FLAT files in more than one folder lists them by folder. -> {n, items}
const FILES_FLAT = 8;
function filesOfPr(links, p, problems) {
  const fs = links.files.filter(f => f.pr === p.id), dirs = new Map();
  for (const f of fs) { const d = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : "."; (dirs.get(d) || dirs.set(d, []).get(d)).push(f); }
  // Only a problem of a group that counts, like Before merging or In the new code, marks a file red; one of To review is named.
  const counts = new Set(P.GROUPS.filter(g => g.counts).map(g => g.id));
  // Counted as view 1's lines, where one file's findings of one PR are one line.
  const of = (f, fix) => P.linesOf(problems.filter(x => x.file === f.path && x.pr === f.pr && counts.has(x.group) === fix && (fix || x.group === "review")), links).length;
  const own = f => of(f, true);
  // A file in a folder's group is named by its name alone: the group's line names the folder.
  // A file that isn't code, with nothing to fix or review, has only its diff to show, so a click opens that.
  const diffOnly = f => !isCode(f.path) && !own(f) && !of(f, false);
  // A file's words; in a group of its kind, its kind goes unsaid.
  const subOf = (f, kind = true) => [f.status === "added" ? "new" : f.status === "removed" ? "removed" : changeWords(f), kind && f.kind,
    own(f) && `${plural(own(f), "thing")} to fix`, of(f, false) && `${of(f, false)} to review`].filter(Boolean).join(" · ");
  const fileItem = f => ({ text: dirs.size === 1 || fs.length <= FILES_FLAT ? f.path : fileName(f.path), state: own(f) ? "bad" : "info", file: f,
    open: diffOnly(f) ? { url: `${prUrl(links, f.pr)}/files`, diff: { pr: f.pr, file: f.path } } : { kind: "code", id: f.id }, sub: subOf(f) });
  // A folder of one file is that file, named by its whole path.
  const items = fs.length <= FILES_FLAT || dirs.size === 1 ? fs.map(fileItem)
    : [...dirs].sort().map(([d, list]) => list.length === 1 ? { ...fileItem(list[0]), text: list[0].path }
      : { text: `${d}/`, sub: plural(list.length, "file"), state: list.some(own) ? "bad" : "info", folder: true, children: list.map(fileItem) });
  return { n: fs.length, items, groups: fileGroupsOf(links, fs, f => ({ ...fileItem(f), sub: subOf(f, false) })) };
}
// A PR's files by what they are, the ones that matter first: [{id, text, sub, state, expand, children}], each group
// only when it has files. A file is named by its name, its folder after it in grey; one with a thing to fix comes
// first in its group. What a file is comes from the change's data: a test file holds tests the change read, library
// code is a library's code (the IMPLEMENTATIONS table), a helper is test code the tests use that holds no test.
const FILE_GROUPS = [
  // A file the change's tests point into, or a library's own test file, like rust's tests/test_multi_keyring.rs.
  { id: "tests", name: "Tests", expand: true, is: (f, links) => testsIn(links, f).length > 0 || f.kind === "test" },
  { id: "library", name: "Library code", expand: true, is: f => f.kind === "library" },
  { id: "spec", name: "Spec and model", expand: true, is: f => f.kind === "spec" || /\.smithy$/.test(f.path) },
  // Code of the test server tests that holds no test, like MockKms.java. The test server's own code, like handlers.rs, is other.
  { id: "helpers", name: "Test helpers", expand: false, is: f => f.kind === "test server test" && isCode(f.path) },
  // A language server's code, like aws_kms_keyring.go or Handlers.cs, apart from the CI and config files.
  { id: "servers", name: "Test server code", expand: false, is: f => f.kind === "test server" && isCode(f.path) },
  { id: "other", name: "Other files", expand: false, is: () => true },
];
const testsIn = (links, f) => links.tests.filter(t => t.repo === f.repo && t.path === f.path);
function fileGroupsOf(links, fs, fileItem) {
  const left = [...fs], out = [];
  for (const g of FILE_GROUPS) {
    const mine = left.filter(f => g.is(f, links));
    if (!mine.length) continue;
    for (const f of mine) left.splice(left.indexOf(f), 1);
    const children = mine.map(f => {
      const i = fileItem(f), dir = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : "";
      // Tests of one method, like a parameterized test's cases, are one test here.
      const added = g.id === "tests" ? new Set(testsIn(links, f).filter(t => t.added).map(t => t.bodyLine || t.line)).size : 0;
      // A file of tests opens its page, with every test in it, beside the file (withFile).
      const page = g.id === "tests" && testsIn(links, f).length ? { open: { kind: "testfile", id: `${f.repo}|${f.path}` }, withFile: true } : {};
      // A new file of new tests says "12 new tests", not "12 new tests · new".
      const sub = added && f.status === "added" ? String(i.sub || "").replace(/^new( · |$)/, "") : i.sub;
      return { ...i, ...page, text: fileName(f.path), sub: [added && plural(added, "new test"), sub, dir].filter(Boolean).join(" · ") };
    }).sort((a, b) => (a.state === "bad" ? 0 : 1) - (b.state === "bad" ? 0 : 1));
    out.push({ id: g.id, text: g.name, sub: plural(children.length, "file"), state: children.some(c => c.state === "bad") ? "bad" : "info", folder: true, expand: g.expand || children.some(c => c.state === "bad"), children });
  }
  // A PR whose few files are all in one group, like a dependency bump's 2 Other files, shows them: there is nothing
  // else. A long list stays folded.
  return out.length === 1 && out[0].children.length <= FILES_FLAT ? [{ ...out[0], expand: true }] : out;
}

// ---------- folds ----------
// One relation's items as the views show them: {shown, more}. With fold "look", the items that need a look show,
// and the rest fold under one line; a short list of nothing to look at shows whole. With "all", every item
// shows, what needs a look first. more is {label, mark, items}: mark is ✓ only when every item under it is ok,
// – when one is not measured, else ·.
// A list with nothing to look at shows whole up to SHOW_ALL items; a longer one shows its first SHOW_FIRST.
const SHOW_ALL = 8, SHOW_FIRST = 3;
// With mode "ordered" every item shows in the order given, like a test's sides, which follow its code.
function foldOf(items, mode = "look") {
  if (mode === "ordered") return { shown: [...items], more: null };
  // folded: every item under one fold, which says how many and whether every one is fine.
  if (mode === "folded") return { shown: [], more: items.length ? { label: `All ${items.length.toLocaleString("en-US")}${items.every(i => i.state === "ok") ? ", every one fine" : ""}`,
    mark: items.every(i => i.state === "ok") ? "✓" : "", items: [...items] } : null };
  const rank = { bad: 0, warn: 1, ci: 2, ok: 3, info: 4, none: 5, old: 6 };
  // An item with head, like a line that says a fold's shared words once, stays first.
  const sorted = [...items].sort((a, b) => (b.head ? 1 : 0) - (a.head ? 1 : 0) || rank[a.state] - rank[b.state]);
  const look = sorted.filter(i => i.head || LOOK.has(i.state)), rest = sorted.filter(i => !i.head && !LOOK.has(i.state));
  const needs = look.some(i => !i.head);
  // A fold of one item would be a line that says less than the item: it shows.
  if (mode === "all" || (!needs && rest.length <= SHOW_ALL) || (needs && rest.length === 1)) return { shown: sorted, more: null };
  const shown = needs ? look : [...look, ...rest.slice(0, SHOW_FIRST)], folded = needs ? rest : rest.slice(SHOW_FIRST);
  const n = folded.length, none = folded.filter(i => i.state === "none").length, ok = folded.every(i => i.state === "ok");
  // A known bug's skips are listed once, under Found in existing code, so the fold names them rather than call them fine.
  const bugs = folded.filter(i => i.bug).length;
  // The label says what is folded: "4 more, every one fine", "6 more, nothing to fix (5 not fully measured)". A ➖
  // item can be measured in one language and not another, so it is "not fully measured".
  const notes = [none && `${none} not fully measured`, bugs && `${bugs} skip for a known bug`].filter(Boolean).join(", ");
  // Folded ➖ items that all carry one reason, like "coverage can't see its code", say it instead.
  const why = none === n && n > 1 && folded[0].why && folded.every(i => i.why === folded[0].why) ? folded[0].why : "";
  const label = ok ? `${n} more, every one fine` : none === n ? (why ? `${n} more, each: ${why}` : `${n} more, none fully measured`) : bugs ? `${n} more, nothing new to fix (${notes})` : `${n} more, nothing to fix${notes ? ` (${notes})` : ""}`;
  return { shown, more: n ? { label, mark: ok ? "✓" : none === n ? "–" : "", items: folded } : null };
}
// What a fold holds that needs a look, in words: "1 to fix · 2 to look at". A ❌ is a thing to fix, as on the
// first line, and a ⚠ or a running CI a thing to look at. A row whose mark comes from a row under it, like a
// folder with a red file, is that one thing, so only the row under it counts.
const countLooks = items => items.reduce((n, i) => { const k = i.children ? countLooks(i.children) : { fix: 0, look: 0 };
  const own = s => i.state === s && !(i.children && countLooks(i.children)[s === "bad" ? "fix" : "look"]);
  return { fix: n.fix + k.fix + (own("bad") ? 1 : 0), look: n.look + k.look + (LOOK.has(i.state) && i.state !== "bad" && own(i.state) ? 1 : 0) }; }, { fix: 0, look: 0 });
const badgeOf = items => { const { fix, look } = countLooks(items); return [fix && `${fix} to fix`, look && `${look} to look at`].filter(Boolean).join(" · "); };

// ---------- the views' models ----------
// A problem line as both views draw it: its words, its severity, what a click opens, and its Ask Kiro id.
// url is the line's page, like the mutation page of mutants with no reason, which a tab of its thing links.
// group is the name of the line's group, like "Not measured", when the first line doesn't count it.
const UNCOUNTED = new Map(P.GROUPS.filter(g => !g.counts).map(g => [g.id, g.name]));
// A failing test's line says why it fails: the first line of its failure, when CI kept one.
const failureOf = x => { const ps = x.problems || []; if (ps.length !== 1 || ps[0].kind !== "fails") return "";
  const f = (ps[0].facts || []).find(([k]) => k === "Failure"); const first = f ? String(f[1]).split("\n").find(l => l.trim()) || "" : "";
  return first ? `Why: ${P.cut(first.trim(), 200)}` : ""; };
const lineModel = x => ({ text: x.text, label: x.label || x.text, where: x.where || "", severity: x.severity, kind: x.kind, group: UNCOUNTED.get(((x.problems || [])[0] || {}).group) || "", open: x.url && (x.thing.kind === "change" || x.thing.kind === "unmeasured") ? { url: x.url } : x.thing, ask: x.id, url: x.url || "",
  tip: (x.langs || []).length ? `Languages: ${x.langs.join(", ")}` : "", langs: x.langs || [], pr: x.pr || ((x.problems || [])[0] || {}).pr || "",
  // Each problem's kind and the PR a fix changes, so a Kiro job started from another change that holds the same PR
  // shows on this line too (the extension's progress.js).
  // Each problem's id, kind and PR: a Fix with Kiro job's key (the extension's fix.js keyOf) is made from these.
  problems: (x.problems || []).map(p => ({ id: p.id, kind: p.kind, pr: p.pr || "", ...(p.fixes ? { fixes: { id: p.fixes.id } } : {}) })),
  // Whether the reader can acknowledge the line, whether it is acknowledged, and whether it came back because its
  // facts changed since (problems.js acknowledge).
  ackable: P.ackable(x.kind), acked: ((x.problems || [])[0] || {}).group === "acked", note: (x.problems || []).some(p => p.ackChanged) ? "changed since you acknowledged it" : "",
  // Why a failing test fails, for the line on a page (the side bar keeps to what and where).
  why: failureOf(x),
  // A known bug's own name, for a row that lists bugs under one "N known bugs" row and says only their names.
  name: x.kind === "bug" ? String((((x.problems || [])[0] || {}).fields || {}).name || "") : "",
  // Whether a PR of the change adds the bug's bug-config.json entry, rather than its tests hitting an older bug.
  addsBug: x.kind === "bug" && (x.problems || []).some(p => (p.fields || {}).pr),
  // The duvet report a line is about, like rust's for a rule no rust annotation cites, when it has no PR.
  codebase: ((x.problems || [])[0] || {}).codebase || "",
  // Each PR the line is about, with the line in the words of that PR's own row: a line over two PRs, like "MPL#1966
  // and rust#179 have merge conflicts", is on both rows.
  // A PR with several of the line's problems, like one file's findings, says it has one thing to fix: the line's
  // words, which name the PR, sit on the line above its row.
  // A problem about two PRs, like two that edit one file, names both in prs.
  prs: Object.fromEntries([...new Set((x.problems || []).flatMap(p => p.prs || (p.pr ? [p.pr] : [])))].map(pr => {
    const mine = x.problems.filter(p => (p.prs || [p.pr]).includes(pr));
    return [pr, mine.length === 1 ? P.ownOf(mine[0]) : "1 thing to fix"];
  })) });

// Grey rows in a row that give the same reason under them: only the first says it.
const saidOnce = items => items.map((i, n) => n && i.sub && i.state === "none" && !i.head && items[n - 1].state === "none" && items[n - 1].sub === i.sub ? { ...i, sub: "" } : i);
// View 2, one thing: {kind, name, title, quote, ask, code, why, problems, sections}, or null when the links have no such thing.
function viewOf(links, problems, kind, id) {
  const k = KIND[kind];
  const x = k && findThing(links, kind, id, problems);
  if (!x) return null;
  // A problem whose kind says its thing's view has a section for it, like a test's reach, isn't said twice. An
  // acknowledged line stays, under Acknowledged, so the thing's page shows it as the change's page does.
  const mine = problems.filter(p => (!NOT_FIXES.has(p.group) || p.group === "acked") && within(k, p, x, links) && !(P.KIND[p.kind].ownSection === kind && p.thing.kind === kind));
  const lines = P.linesOf(mine, links).map(l => l.problems.length === 1 && l.problems[0].thing.kind === kind && l.problems[0].thing.id === id
    ? { ...l, text: P.shortOf(l.problems[0]) } : l).map(lineModel);
  const sections = k.relations.filter(r => !r.when || r.when(x, links)).map(r => {
    const items = saidOnce((r.items(x, links, problems) || []).filter(Boolean));
    return { id: r.id, name: typeof r.name === "function" ? r.name(x, links, items) : r.name, open: !!r.open, panel: r.panel || 0, badge: badgeOf(items), ...foldOf(items, r.ordered ? "ordered" : r.fold) };
  }).filter(s => s.shown.length || s.more);
  // Its code, in the file view, and why it matters, which the page shows before what it links to.
  const codeItems = k.code ? k.code(x, links).filter(Boolean) : [], why = k.why ? k.why(x, links, problems) : "";
  return { kind, name: k.kindName ? k.kindName(x) : k.name, title: k.title(x, links), short: k.short ? k.short(x) : "", tab: k.tab ? k.tab(x) : "", quote: k.quote ? k.quote(x) : "", ask: `${kind}|${id}`, problems: lines, sections, thing: x,
    code: codeItems, why,
    ...(k.titleEdit && k.titleEdit(x, links) ? { titleEdit: k.titleEdit(x, links) } : {}) };
}

// View 1, the change: {verdict, top, groups, old, folds}. top are the links to its tests' and rules' tabs. groups are the problem groups that have lines, each
// {id, name, lines}. old are the grey lines of old gaps in the change's components, which aren't problems.
// folds are the change kind's relations, each {id, label, shown, more}.
function changeOf(links, problems) {
  const groups = P.groupsOf(problems).map(g => ({ id: g.id, name: g.name, counts: g.counts, lines: P.linesOf(g.problems, links).map(lineModel) }));
  const old = P.oldGapsOf(links, problems).map(o => ({ text: o.text, severity: "old", open: o.thing, ask: o.id }));
  const x = KIND.change.find(links, links.source);
  // A relation with nothing in it has no fold: a count of 0 says nothing.
  const folds = KIND.change.relations.filter(r => !r.when || r.when(x, links)).map(r => {
    const items = r.items(x, links, problems);
    return items.length ? { id: r.id, label: r.label ? r.label(items, x, links) : `${r.name}: ${items.length}`, icon: r.icon || "", actions: !!r.actions, badge: r.badge ? r.badge(items, x, links, problems) : badgeOf(items), ...foldOf(items, r.fold) } : null;
  }).filter(Boolean);
  // The change's tests and rules, each a tab of its own, at the top.
  const added = links.tests.filter(t => t.added).length, cited = links.rules.filter(r => r.touched).length;
  const top = [added && { text: plural(added, "new test"), state: "info", open: { kind: "tests", id: "change" } },
    cited && { text: plural(cited, "spec requirement"), state: "info", open: { kind: "rules", id: "change" } }].filter(Boolean);
  return { verdict: P.verdictOf(problems, links), top, groups, old, folds };
}

// The change's counted ❌ lines, as the views draw them, each naming the PRs it is about.
const fixLinesOf = (links, problems) => { const counts = new Set(P.GROUPS.filter(g => g.counts).map(g => g.id));
  return P.linesOf(problems.filter(p => counts.has(p.group)), links).map(lineModel).filter(x => x.severity === "bad"); };

// What one quote says that another doesn't, in words: `, which say “SHA-512” where the words above say “SHA-384”`,
// or "" when they differ only in spacing or in more than 3 words each.
function wordsApart(theirs, ours) {
  const split = q => String(q || "").replace(/[.,;:]+(\s|$)/g, "$1").split(/\s+/).filter(Boolean);
  const a = split(theirs), b = split(ours);
  const only = (xs, ys) => xs.filter(w => !ys.includes(w));
  const mine = only(a, b), other = only(b, a);
  if (!mine.length || !other.length || mine.length > 3 || other.length > 3) return "";
  const q = ws => ws.map(w => `“${w}”`).join(" ");
  return `, which say ${q(mine)} where the words above say ${q(other)}`;
}

// ---------- the PR list ----------
// A PR a PR of the change merges after, {repo, n}: its tab when it is in the change, else GitHub's page, as a PR
// that isn't in the change, like one already merged, has no tab.
const prOpen = (links, w) => { const id = `${w.repo}#${w.n}`;
  return links.prs.some(p => p.id === id) ? { kind: "pr", id } : { url: `https://github.com/${w.repo}/pull/${w.n}` }; };
// The change's PRs as one table, a row per PR, like merge_prs.html: {summary, rows, fixable}. Each row is
// {id, name, title, url, state, checks, review, waits, conflicts, fixes, files}. state, checks, review and
// conflicts are pills, {tone, text, why}: tone is ok, bad, wait, done (merged) or na (nothing to say). why is the
// line under a pill, only when something is wrong. fixes are the change's counted lines about this PR. waits is the
// PR it merges after, with that PR's conflicts; base is the branch it merges into. failedNames are the checks that
// failed but aren't required, for a fold.
// The problem kinds a PR list row's cells (Conflicts, Base, Checks) say, by the cell that says them, so its fix line says them no more and
// their buttons sit in that cell.
const SAID_BY_CELL = new Map([["merge-conflicts", "conflicts"], ["merge-base-conflicts", "waits"], ["merge-checks", "checks"]]);
function prListOf(links, problems) {
  const lines = fixLinesOf(links, problems);
  // A line about a duvet report and no PR, like a rule no rust annotation cites, is on the row of the one PR that
  // edits that report's code, like rust#212 for caching_cmm.rs. With no such PR, or several, it is on no row.
  const prOfCodebase = key => { const cb = key && links.codebases.find(c => c.key === key);
    const ps = cb ? links.prs.filter(p => p.repo === cb.repo && links.files.some(f => f.pr === p.id && (!cb.dir || f.path.startsWith(`${cb.dir}/`)))) : [];
    return ps.length === 1 ? ps[0].id : ""; };
  const name = id => (L.get(links, "pr", id) || {}).name || L.short(id);
  const rows = links.prs.map(p => {
    const ci = p.ci || {}, failed = ci.failed || [], required = failed.filter(c => c.required);
    const running = (p.wait && !p.wait.done && !p.wait.never) || ci.running > 0;
    // A check a branch below requires, like main's for a PR on a feature branch, is named by that branch.
    const later = (required.find(c => c.on) || {}).on;
    const checks = ci.error ? { tone: "na", text: "Couldn't read", why: C.whyOf(ci.error) }
      : required.length ? { tone: "bad", text: later ? `Fails ${plural(required.length, "check")} ${later} requires` : `${plural(required.length, "required check")} failed`, why: andList(required.map(c => c.name)) }
      : running ? { tone: "wait", text: "Running" }
      : failed.length ? { tone: "na", text: `${plural(failed.length, "check")} that ${failed.length === 1 ? "isn't" : "aren't"} required failed` }
      : ci.total ? { tone: "ok", text: "Passing" } : { tone: "na", text: "No checks" };
    const below = p.waitsOn ? `${p.waitsOn.repo}#${p.waitsOn.n}` : "";
    // GitHub asks no review of a PR on another PR's branch yet. It needs one when the default branch's rules ask
    // one (reviewLater), or when they weren't read.
    const review = p.state === "merged" ? { tone: "done", text: "Merged" } : p.review === "APPROVED" ? { tone: "ok", text: "Approved" }
      : p.review === "CHANGES_REQUESTED" ? { tone: "bad", text: "Changes requested" } : p.review === "REVIEW_REQUIRED" || (below && p.reviewLater !== false)
        ? { tone: "wait", text: "Needs a review" } : { tone: "na", text: "No review needed" };
    const state = p.state === "merged" ? { tone: "done", text: "Merged" } : p.state === "closed" ? { tone: "bad", text: "Closed" }
      : p.draft ? { tone: "na", text: "Draft" } : { tone: "ok", text: "Open" };
    // Conflicts are the PR's own. A conflict in a PR below is said beside that PR, under Base.
    const conflicts = p.mergeableState === "dirty" ? { tone: "bad", text: "Merge conflicts", kind: "here" } : { tone: "na", text: "None", kind: "none" };
    const stuck = p.waitsOn && p.waitsOn.conflicted ? name(`${p.waitsOn.conflicted.repo}#${p.waitsOn.conflicted.n}`) : "";
    // A line a cell says already, like merge conflicts, keeps only its buttons, in that cell (said).
    const fixes = lines.filter(x => Object.keys(x.prs || {}).length ? p.id in x.prs : (x.pr || prOfCodebase(x.codebase)) === p.id).map(x => SAID_BY_CELL.has(x.kind) ? { ...x, said: SAID_BY_CELL.get(x.kind) } : x);
    return { id: p.id, name: p.name, title: p.title, url: p.url, state, checks, review, conflicts, fixes, failedNames: required.length ? [] : failed.map(c => c.name),
      waits: below ? { id: below, name: name(below), conflicts: stuck, open: prOpen(links, p.waitsOn) } : null, base: p.base || "", files: links.files.filter(f => f.pr === p.id).length,
      groups: filesOfPr(links, p, problems).groups, open: p.state === "open",
      // What a PR action needs to tell whether it can act on the PR, like Approve on one's own PR.
      act: { state: p.state, mergeableState: p.mergeableState || "", author: p.author || "", review: p.review || "", draft: !!p.draft, nodeId: p.nodeId || "", ci: { failed: ((p.ci || {}).failed || []).map(c => ({ url: c.url || "" })) } } };
  });
  // The summary says the change's first line, reads that failed included: drafts and reviews are each row's own state.
  const summary = `${plural(rows.length, "PR")} · ${P.wordsOf(problems, links).words}`;
  return { summary, rows };
}

const api = { ruleMark, docOf, fileGroupsOf, wordsApart, prListOf, badgeOf, saidOnce, hoisted, sectionName, changeWords, testedWords, scenarioItems, inputItems, pairWords, reachItems, KINDS: K.things, KIND, within, viewOf, changeOf, foldOf, findThing, ruleByText, testByRun, rulesAt, sectionRulesAt, reachEnd, codeAt, summaryOf, testItem, testList, filesOfPr, ruleRow, resultItems, RULE_REACH };
if (node) module.exports = api;
else window.ChangeThings = api;
})();
