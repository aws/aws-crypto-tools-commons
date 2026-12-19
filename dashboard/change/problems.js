// dashboard/change/problems.js: what is wrong with one change, from links.js's links.
// A problem is something the change causes or reveals, of one of the kinds in KINDS.
// The same kinds apply to every change, and a new kind of check adds one entry to KINDS.
// Each kind says, as data, its group, its words, and how its problems merge into one line of the view.
//
// A problem is {id, kind, thing, fields, langs, lib, codebase, pr, file, line, end, url, facts, group}.
// thing is what a click opens, {kind, id} (things.js).
// fields fill the kind's words: text(fields) is its line, and short(fields) its line in the view of its own thing.
// url, when set, is where a click goes instead, like a PR's checks on GitHub.
// facts are what Ask Kiro and the thing's view add: [[name, value]].
//
// Old gaps, like a rule of the change's component that no test cites and that the change doesn't touch, are not
// problems. oldGapsOf gives one grey line per component for them.
(() => {
"use strict";
const node = typeof module !== "undefined";
const L = node ? require("./links.js") : window.ChangeLinks;

// ---------- words ----------
// A rule's text without its markdown: links, a list item's dash, and _emphasis_ or *emphasis*.
const quoteOf = q => String(q || "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/(^|\s)[-*] (?=\S)/, "$1")
  .replace(/(^|[\s(])([_*]{1,2})(\S[^_*]*?)\2(?=[\s.,;:)]|$)/g, "$1$3").replace(/\s+/g, " ").trim();
const cut = (s, n = 90) => String(s).length > n ? String(s).slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : String(s);
const quoted = r => `“${cut(quoteOf(r.quote), 80)}”`;
const fileName = p => String(p).split("/").pop();
const lines = (a, b) => b && b !== a ? `lines ${a}–${b}` : `line ${a}`;
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const andList = xs => xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
const lowerFirst = s => String(s).charAt(0).toLowerCase() + String(s).slice(1);
const noStop = s => String(s).replace(/\.$/, "");
// At most 20 items of a list for Ask Kiro, then how many more.
const capped = (xs, n = 20) => xs.length > n ? [...xs.slice(0, n), `and ${xs.length - n} more`] : xs;
const testName = t => !t ? "a test" : t.kind === "local" ? `${t.cls} test at line ${t.line}` : `${t.cls}: ${t.name}`;
// The skip reason the test server writes for a test that a @ContractException override turns off.
const CONTRACT_SKIP = "keyring contract exception";
// A test that a keyring overrides with a contract exception skips by design: the exception names the rule that
// makes the contract not apply, so it neither fails to run nor cites no rule.
const byContract = t => {
  const rs = Object.values(t.results);
  return rs.length > 0 && rs.every(r => r.state === "skip" && (r.why || []).length && r.why.every(w => w.startsWith(CONTRACT_SKIP)));
};
// A test the change adds or edits whose annotations cite no rule at all.
const citesNoRule = t => t.added && !t.rules.length && !(t.unknownRules || []).length && t.kind !== "fuzz" && t.kind !== "local" && !byContract(t);
const STATE_WORDS = { pass: "passes", fail: "fails", bug: "skipped for a known bug", unsupported: "not supported", skip: "skipped", "not run": "not run" };

// ---------- the groups ----------
// The groups, in the order the change view shows them. counts says whether their lines count in the first line
// as things to fix.
const GROUPS = [
  { id: "merge", name: "Before merging", counts: true },
  { id: "new", name: "In the new code", counts: true },
  { id: "existing", name: "Found in existing code", counts: true },
  { id: "spec", name: "In the spec", counts: true },
  { id: "unmeasured", name: "Not measured", counts: false },
];

// ---------- the kinds ----------
// Each kind:
//   group      the group of its problems, or "by language": "existing" when every language it is in is one whose
//              code the change doesn't edit, else "new"
//   severity   "bad", or "warn" for what is worth a look but isn't wrong
//   text, short  its words from its fields
//   merge      fields that problems of the kind share to be one line, and words(list) for that line, with
//              thing(list), what the line opens
//   alone      the problem shows only when nothing else is left to fix
//   steps, ask  what Ask Kiro's prompt says to do, and the skill that helps, named only "if you have it"
const prsWords = list => {
  const names = list.map(p => p.fields.pr);
  return { names: andList(names), many: names.length > 1 };
};
const KINDS = [
  { id: "merge-checks", group: "merge", severity: "bad", steps: "Read the failed required check's log, find why it failed, and fix it in the PR's code or CI.",
    text: f => f.n === 1 ? `${f.pr}: the required check ${cut(f.name, 80)} failed` : `${f.pr}: ${f.n} required checks failed, like ${cut(f.name, 60)}` },
  { id: "merge-review", group: "merge", severity: "bad", steps: "Ask a reviewer for an approving review.",
    text: f => f.changes ? `${f.pr}: a reviewer asked for changes` : `${f.pr} needs an approving review`,
    merge: { by: p => p.fields.changes ? "" : "review", words: list => { const w = prsWords(list); return `${w.names} ${w.many ? "need" : "needs"} an approving review`; } } },
  { id: "merge-conflicts", group: "merge", severity: "bad", steps: "Merge the PR's base branch into its branch, and fix the merge conflicts.",
    text: f => `${f.pr} has merge conflicts with ${f.base}`,
    merge: { by: () => "conflicts", words: list => list.length === 1 ? KIND["merge-conflicts"].text(list[0].fields) : `${prsWords(list).names} have merge conflicts` } },
  { id: "merge-waits", group: "merge", severity: "bad", steps: "Merge the PR it waits on first, or change this PR's base branch.",
    text: f => `${f.pr} waits on ${f.on}, which isn't merged` },
  { id: "merge-noci", group: "merge", severity: "bad", steps: "Find why CI didn't run on the PR's head, and start it.", text: f => `${f.pr}: ${f.why}` },
  { id: "merge-override", group: "merge", severity: "bad", steps: "Write the Test-Server-Override line without the merged or closed PRs. Show the new description; don't edit the PR.",
    text: f => `${f.pr}'s Test-Server-Override line names ${plural(f.n, f.merged ? "merged PR" : "merged or closed PR")}: ${andList(f.names)}` },
  { id: "draft", group: "merge", severity: "warn", alone: true, steps: "Mark the PRs ready for review when they are.",
    text: f => `${f.pr} is a draft`,
    merge: { by: () => "draft", words: (list, links) => list.length > 2 && list.length === links.prs.filter(p => p.state === "open").length
      ? `All ${list.length} PRs are drafts` : list.length === 1 ? KIND.draft.text(list[0].fields) : `${prsWords(list).names} are drafts` } },
  { id: "fails", group: "by language", severity: "bad", ask: "test-server-tests", steps: "Read the failure, find whether the test or the code is wrong, and fix the one that is.",
    text: f => `${f.test} fails in ${f.lang}`, short: f => `fails in ${f.lang}` },
  { id: "bug", group: "by language", severity: "warn", ask: "test-server-plugin", steps: "Fix the bug in the language's code, then take it out of the server's bug-config.json.",
    text: f => f.adds ? `${f.pr} adds known bug ${f.bug} to ${f.langs}${f.from}`
      : `Known bug ${f.bug} skips ${f.whole ? plural(f.whole, "new test") : ""}${f.whole && f.part ? " and " : ""}${f.part ? `some runs of ${plural(f.part, f.whole ? "more" : "new test", f.whole ? "more" : "new tests")}` : ""} in ${f.langs}${f.from}`,
    merge: { by: p => `${p.thing.id}|${p.fields.adds ? "adds" : `${p.fields.whole}|${p.fields.part}`}|${p.fields.pr || ""}`,
      words: list => KIND.bug.text({ ...list[0].fields, langs: andList(list.map(p => p.fields.langs)), from: list.map(p => p.fields.from).find(Boolean) || "" }) } },
  { id: "no-run", group: "new", severity: "bad", ask: "test-server-plugin", steps: "Make the test run in at least one language: fix the known bug or serve its feature in a test server.",
    text: f => `${f.test} runs in no language: ${f.how}`, short: f => `runs in no language: ${f.how}` },
  { id: "no-rule", group: "new", severity: "warn", ask: "duvet-annotation-patterns", steps: "Add a duvet test annotation that cites the rule each test checks, or say why it checks no rule.",
    text: f => `${f.test} cites no rule`, short: () => "cites no rule",
    merge: { by: () => "no-rule", words: list => list.length === 1 ? KIND["no-rule"].text(list[0].fields)
      : `${list.reduce((n, p) => n + p.fields.methods, 0)} new tests cite no rule`, thing: (list, links) => ({ kind: "change", id: links.source }) } },
  { id: "rule-no-test", group: "new", severity: "bad", ask: "test-server-tests", steps: "Write a test that checks the rule, with its duvet test annotation.",
    text: f => `No test cites ${f.quote}`, short: () => "No test cites it" },
  { id: "rule-no-run", group: "new", severity: "bad", ask: "test-server-tests", steps: "Make a test of the rule run in at least one language.",
    text: f => `No test runs ${f.quote} in any language`, short: () => "No test runs it in any language" },
  { id: "rule-unsupported", group: "new", severity: "warn", ask: "test-server-plugin", steps: "Serve the new tests' feature in these test servers, so the tests run there.",
    text: f => `The ${f.where} test servers don't support the new tests of ${f.quote}`, short: f => `The ${f.where} test servers don't support its new tests`,
    merge: { by: p => `${p.fields.component}|${p.codebase}`, words: list => list.length === 1 ? KIND["rule-unsupported"].text(list[0].fields)
      : `The ${list[0].fields.where} test servers don't support the new tests of ${list.length} ${list[0].fields.title} rules`, thing: list => ({ kind: "component", id: list[0].fields.component }) } },
  { id: "rule-not-run-here", group: "new", severity: "bad", ask: "test-server-tests", steps: "Make a test of the rule run in this language.",
    text: f => `No ${f.where} test runs ${f.quote}`, short: f => `No ${f.where} test runs it`,
    merge: { by: p => `${p.fields.component}|${p.codebase}`, words: list => list.length === 1 ? KIND["rule-not-run-here"].text(list[0].fields)
      : `No ${list[0].fields.where} test runs ${list.length} ${list[0].fields.title} rules`, thing: list => ({ kind: "component", id: list[0].fields.component }) } },
  { id: "rule-no-cite", group: "new", severity: "bad", ask: "duvet-annotation-patterns", steps: "Find the code that does what the rule says and give it the rule's duvet annotation, or write the code.",
    text: f => `No ${f.where} annotation cites ${f.quote}`, short: f => `No ${f.where} annotation cites it`,
    merge: { by: p => `${p.fields.component}|${p.codebase}`, words: list => list.length === 1 ? KIND["rule-no-cite"].text(list[0].fields)
      : `No ${list[0].fields.where} annotation cites ${list.length} ${list[0].fields.title} rules`, thing: list => ({ kind: "component", id: list[0].fields.component }) } },
  { id: "component-unread", group: "new", severity: "bad", ask: "duvet-annotation-patterns", steps: "Add the spec to the language's duvet config, and annotate the code that does each rule.",
    text: f => `No ${f.where} annotation cites any rule of ${f.title}: its duvet report doesn't read ${f.component}`,
    merge: { by: p => p.codebase, words: list => list.length === 1 ? KIND["component-unread"].text(list[0].fields)
      : `No ${list[0].fields.where} annotation cites any rule of ${list.length} components: its duvet report doesn't read ${andList(list.map(p => p.fields.component.split("/").pop()))}`,
      thing: list => ({ kind: "library", id: L.libraryId(list[0].lib, list[0].langs[0]) }) } },
  { id: "untested", group: "new", severity: "bad", ask: "test-server-tests", steps: "Write a test that runs these lines and checks what they do.",
    text: f => f.condition ? `No test makes \`${f.condition}\` ${f.outcome} (${f.file} line ${f.line})` : f.what ? `${noStop(f.what)} (${f.file} line ${f.line})` : `No test runs ${f.file} ${f.lines}` },
  { id: "mutant", group: "new", severity: "bad", ask: "test-server-mutation-reasons", steps: "Write a test that fails on this mutant, or give the mutant a reason in the component's mutation reasons file.",
    text: f => `No test catches \`${cut(f.change, 70)}\` at ${f.file} line ${f.line}` },
  { id: "reach", group: "new", severity: "bad", ask: "test-server-tests", steps: "Make the test run the code under the rule's annotation, or move the annotation to the code the rule is about.",
    text: f => `${f.test} never runs the ${f.where} code of ${f.quote}` },
  { id: "spec-changed", group: "spec", severity: "bad", ask: "duvet-annotation-patterns", steps: "Add code and a test for the changed rule, with their duvet annotations.",
    text: f => `The changed rule ${f.quote} has ${andList(f.none)} yet` },
  { id: "spec-old", group: "spec", severity: "bad", ask: "duvet-annotation-patterns", steps: "Make the code's and the tests' duvet quotes match the spec's new text.",
    text: f => `${f.where} still quote the old text ${f.quote}` },
  { id: "review-api", group: "new", severity: "warn", ask: "api-signature-proposals", steps: "Review what callers write with this API, and propose a better signature if there is one.",
    text: f => f.option ? `${f.pr} adds the option \`${f.option}\` to ${f.apis}: review it on the API types page`
      : f.whatKind === "api-new" ? `${f.pr} adds the API ${f.named ? f.apis : `\`${f.apis}\``}: review it on the API types page` : `To review: ${lowerFirst(noStop(f.what))}`,
    merge: { by: p => `${p.pr}|${p.fields.option || p.fields.whatKind}`, words: list => list.length === 1 ? KIND["review-api"].text(list[0].fields)
      : list[0].fields.option ? KIND["review-api"].text({ ...list[0].fields, apis: `${plural(list.length, "API")}: ${andList(list.map(p => p.fields.apis))}` })
      : `${list[0].fields.pr} changes ${plural(list.length, "public API")}, ${andList(list.map(p => `\`${p.fields.apis}\``))}: review them on the API types page`,
      thing: list => list[0].thing } },
  { id: "review-smithy", group: "new", severity: "warn", ask: "smithy-codegen-rust", steps: "Read the documented difference from the Smithy model, and say whether its reason holds.",
    text: f => `To review: the Smithy difference of ${f.shape}: ${lowerFirst(noStop(f.what))}` },
  { id: "unmeasured", group: "unmeasured", severity: "warn", steps: "Find why CI wrote no data for this, and make it write it.", text: f => f.words },
];
const KIND = Object.fromEntries(KINDS.map(k => [k.id, k]));
const RANK = Object.fromEntries(KINDS.map((k, i) => [k.id, i]));
const shortOf = p => (KIND[p.kind].short || KIND[p.kind].text)(p.fields);

// ---------- finding them ----------
function problemsOf(links) {
  const out = [];
  const add = p => {
    const kind = KIND[p.kind];
    const x = { langs: [], lib: null, codebase: null, pr: null, file: null, line: 0, end: 0, facts: [], fields: {}, url: "", ...p };
    x.id = `${x.kind}|${x.thing.kind}|${x.thing.id}|${x.pr || ""}|${x.where || ""}`;
    x.text = kind.text(x.fields);
    out.push(x);
  };
  const get = (kind, id) => L.get(links, kind, id);
  const change = { kind: "change", id: links.source };
  const testsDone = lib => !links.runs[lib] || links.runs[lib].state === "done";
  const byRepo = repo => links.prs.filter(p => p.repo === repo);
  // Where a language's results come from, said only when the change has two PRs in that language's repository.
  const fromWords = (lib, langs) => {
    const words = langs.map(l => { const impl = (links.libraries.find(x => x.lib === lib && x.lang === l) || {}); const from = ((links.runs[lib] || {}).from || {})[l];
      return impl.repo && byRepo(impl.repo).length > 1 && from ? `${l} results are from ${from}` : ""; }).filter(Boolean);
    return words.length ? `; ${andList([...new Set(words)])}` : "";
  };

  // What GitHub requires before a PR merges.
  for (const p of links.prs) {
    if (p.state !== "open") continue;
    const at = { thing: change, pr: p.id };
    const pr = p.name;
    if (p.draft) add({ ...at, kind: "draft", url: p.url, fields: { pr } });
    if (p.mergeableState === "dirty") add({ ...at, kind: "merge-conflicts", url: p.url, fields: { pr, base: p.base } });
    if (p.waitsOn) add({ ...at, kind: "merge-waits", url: `https://github.com/${p.waitsOn.repo}/pull/${p.waitsOn.n}`,
      fields: { pr, on: L.prName(p.waitsOn) }, facts: [["Waits on", `${p.waitsOn.repo}#${p.waitsOn.n} ${p.waitsOn.title || ""}`.trim()]] });
    if (p.wait && p.wait.never) add({ ...at, kind: "merge-noci", url: `${p.url}/checks`, fields: { pr, why: p.wait.never } });
    const ci = p.ci || {};
    if (ci.error) add({ ...at, kind: "unmeasured", url: `${p.url}/checks`, where: "checks", fields: { words: `Couldn't read ${pr}'s checks: ${ci.error}` } });
    const failed = (ci.required || []).filter(c => ["FAILURE", "TIMED_OUT", "STARTUP_FAILURE", "ACTION_REQUIRED", "ERROR", "CANCELLED"].includes(c.conclusion));
    if (failed.length) add({ ...at, kind: "merge-checks", url: `${p.url}/checks`, fields: { pr, n: failed.length, name: failed[0].name },
      facts: [["Failed required checks", capped(failed.map(c => `${c.name} ${c.url || ""}`.trim()))]] });
    if (p.review === "REVIEW_REQUIRED" || p.review === "CHANGES_REQUESTED") add({ ...at, kind: "merge-review", url: p.url, fields: { pr, changes: p.review === "CHANGES_REQUESTED" } });
  }
  if (links.stale.length) {
    const commons = links.prs[0];
    add({ thing: change, kind: "merge-override", pr: commons.id, url: commons.url,
      fields: { pr: commons.name, n: links.stale.length, merged: links.stale.every(s => s.merged), names: links.stale.map(s => L.prName(s)) },
      facts: [["PRs to take out", links.stale.map(s => `${s.repo}#${s.n}`)]] });
  }

  // A test that fails in a language: a test the change adds or edits, or any test of a language whose code it edits.
  for (const t of links.tests) for (const [lang, r] of Object.entries(t.results)) {
    if (r.state !== "fail" || lang === "commons" || !(t.added || links.edited.has(L.libraryId(t.lib, lang)))) continue;
    add({ kind: "fails", thing: { kind: "test", id: t.id }, where: lang, langs: [lang], lib: t.lib, file: t.path, line: t.line,
      fields: { test: testName(t), lang }, facts: [["Failure", cut(r.message || "", 400)]] });
  }
  for (const t of links.tests) if (t.added && t.unitTest && t.results.commons && t.results.commons.state === "fail")
    add({ kind: "fails", thing: { kind: "test", id: t.id }, where: "commons", lib: t.lib, file: t.path, line: t.line, fields: { test: testName(t), lang: "its unit test" } });

  // A known bug that skips the change's tests, or that the change adds.
  for (const b of links.bugs) for (const lang of [...new Set([...Object.keys(b.langs), ...b.added.map(a => a.lang)])]) {
    const mine = (b.langs[lang] || []).map(id => get("test", id)).filter(t => t && t.added);
    const whole = mine.filter(t => t.results[lang].state === "bug").reduce((n, t) => n + t.methods, 0);
    const part = mine.filter(t => t.results[lang].state !== "bug").reduce((n, t) => n + t.methods, 0);
    const added = b.added.find(a => a.lang === lang);
    if (!mine.length && !added) continue;
    add({ kind: "bug", thing: { kind: "bug", id: b.id }, where: lang, langs: [lang], lib: b.lib, pr: added && !mine.length ? added.pr : null,
      fields: { bug: b.id, langs: lang, whole, part, adds: !mine.length, pr: added ? L.short(added.pr) : "", from: fromWords(b.lib, [lang]) },
      facts: [["Bug", b.description], ["Tests it skips", capped(mine.map(t => testName(t)))]] });
  }

  // A test the change adds that runs in no language, and one that cites no rule.
  for (const t of links.tests) {
    if (!t.added || t.kind === "local" || t.unitTest || !testsDone(t.lib) || byContract(t)) continue;
    const rs = Object.entries(t.results);
    if (rs.length && !rs.some(([, r]) => r.ran)) {
      const by = {};
      for (const [l, r] of rs) (by[r.why && r.why.length && r.state === "skip" ? `skipped: ${cut(r.why[0], 70)}` : STATE_WORDS[r.state]] ??= []).push(l);
      const how = Object.entries(by).map(([w, ls]) => `${w} in ${ls.length === rs.length && ls.length > 2 ? `all ${ls.length}` : andList(ls.sort())}`).join("; ");
      add({ kind: "no-run", thing: { kind: "test", id: t.id }, lib: t.lib, file: t.path, line: t.line, langs: rs.map(([l]) => l), fields: { test: testName(t), how } });
    }
  }
  for (const t of links.tests) if (citesNoRule(t))
    add({ kind: "no-rule", thing: { kind: "test", id: t.id }, lib: t.lib, file: t.path, line: t.line, fields: { test: testName(t), methods: t.methods } });

  // The rules the change touches: one no test cites, one no test runs, and each language that lacks its code or a
  // test that runs it.
  for (const r of links.rules) {
    if (!r.touched || r.level === "MAY") continue;
    const rule = { kind: "rule", id: r.id }, comp = get("component", r.component) || { title: r.component };
    const base = { quote: quoted(r), component: r.component, title: comp.title };
    // Which tests cite a rule is read from the test server run's sources, so it is known only once every run is done.
    const runsDone = Object.values(links.runs).every(x => x.state === "done");
    if (!r.tests.length && runsDone && !Object.keys(r.exceptions).length) add({ kind: "rule-no-test", thing: rule, fields: base });
    const tests = r.tests.map(id => get("test", id)).filter(Boolean);
    const ranIn = l => tests.some(t => t.kind === "local" ? (t.langs || []).includes(l) : (t.results[l] || {}).ran);
    const allLangs = [...new Set(links.codebases.filter(cb => cb.state === "done" && r.inReport.includes(cb.key)).flatMap(cb => cb.langs))];
    const nowhere = tests.length && tests.every(t => testsDone(t.lib)) && !allLangs.some(ranIn) && !tests.some(t => Object.values(t.results).some(x => x.ran));
    if (nowhere) add({ kind: "rule-no-run", thing: rule, fields: base });
    for (const cb of links.codebases) {
      if (cb.state !== "done" || r.exceptions[cb.key] || !r.inReport.includes(cb.key) || !hasComponent(links, cb, r.component)) continue;
      const where = L.codebaseName(cb), f = { ...base, where };
      const at = { thing: rule, codebase: cb.key, langs: cb.langs, lib: cb.lib, where: cb.key };
      if (!r.code[cb.key]) add({ ...at, kind: "rule-no-cite", fields: f });
      if (!tests.length || nowhere || !testsDone(cb.lib) || cb.langs.some(ranIn)) continue;
      // A test that a known bug skips in these languages is the known bug's problem.
      const results = tests.flatMap(t => cb.langs.map(l => t.results[l]).filter(Boolean));
      if (results.some(x => x.state === "bug")) continue;
      const unsupported = results.length && results.every(x => x.state === "unsupported");
      add({ ...at, kind: unsupported ? "rule-unsupported" : "rule-not-run-here", fields: f,
        facts: [["Tests that cite it", tests.map(t => `${testName(t)}: ${resultWords(t, cb.langs)}`)]] });
    }
  }
  // A language whose code the change edits, and whose duvet report doesn't read a spec of the change's components.
  for (const c of links.components) {
    if (!c.mine) continue;
    const folder = c.id.split("/")[0];
    for (const cb of links.codebases) {
      if (cb.state !== "done" || c.readers.includes(cb.key) || !cb.langs.some(l => links.edited.has(L.libraryId(cb.lib, l)))) continue;
      if (!libSpecs(cb.lib).includes(folder)) continue;
      add({ kind: "component-unread", thing: { kind: "component", id: c.id }, codebase: cb.key, langs: cb.langs, lib: cb.lib, where: cb.key,
        fields: { where: L.codebaseName(cb), title: c.title, component: c.id } });
    }
  }

  // What each language PR's CI found on the lines it adds or edits.
  for (const f of mergeAdjacent(links.findings.filter(f => f.kind === "line-not-run")))
    add({ kind: "untested", thing: { kind: "code", id: L.lineId(f.repo, f.file, f.line) }, where: `${f.line}-${f.end_line}`, langs: f.lang ? [f.lang] : [], lib: f.lib,
      pr: f.pr, file: f.file, line: f.line, end: f.end_line, fields: { file: fileName(f.file), lines: lines(f.line, f.end_line) } });
  for (const f of links.findings.filter(f => f.kind === "branch-not-taken")) {
    const e = f.evidence || {};
    add({ kind: "untested", thing: { kind: "code", id: L.lineId(f.repo, f.file, f.line) }, where: `branch ${f.line} ${e.condition || f.what}`, langs: f.lang ? [f.lang] : [], lib: f.lib,
      pr: f.pr, file: f.file, line: f.line, end: f.end_line || f.line, fields: { file: fileName(f.file), line: f.line, condition: e.condition || "", outcome: e.outcome || "", what: f.what } });
  }
  for (const f of links.findings.filter(f => f.kind === "mutant-survived" || f.kind === "mutant-no-coverage")) {
    const y = (f.evidence || {}).mutant || {};
    add({ kind: "mutant", thing: { kind: "code", id: L.lineId(f.repo, f.file, f.line) }, where: `${f.line} ${y.description || f.what}`, langs: f.lang ? [f.lang] : [], lib: f.lib,
      pr: f.pr, file: f.file, line: f.line, end: f.end_line || f.line, fields: { change: y.description || f.what || "a change", file: fileName(f.file), line: f.line },
      facts: [["Why", (f.why || []).join(" ")]] });
  }

  // A test the change adds, or one of a language whose code it edits, that cites a rule but never runs its code.
  const seen = new Set();
  for (const x of links.reach) {
    const t = links.tests.find(t => t.path === x.path && t.line <= x.line && x.line <= (t.end || t.line))
      || links.tests.find(t => t.kind === "local" && t.path === x.path && t.line === x.line);
    if (!(t && t.added) && !x.langs.some(l => links.edited.has(L.libraryId(x.lib, l)))) continue;
    const key = `${x.codebase}|${x.path}:${x.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const cb = get("codebase", x.codebase);
    add({ kind: "reach", thing: t ? { kind: "test", id: t.id } : { kind: "code", id: L.lineId(x.repo, x.path, x.line) }, where: key, codebase: x.codebase, langs: x.langs, lib: x.lib,
      file: x.path, line: x.line, fields: { test: t ? testName(t) : `${fileName(x.path)} line ${x.line}`, where: cb ? L.codebaseName(cb) : x.codebase, quote: quoted(x) } });
  }

  // Spec text the change edits: a changed rule with no code or tests yet, and code or tests that quote text the
  // change takes out.
  for (const f of links.files.filter(f => f.kind === "spec")) {
    for (const r of links.rules.filter(r => r.changedInSpec === f.id)) {
      const none = [!Object.keys(r.code).length && "no code annotation", !r.tests.length && "no test"].filter(Boolean);
      if (none.length) add({ kind: "spec-changed", thing: { kind: "rule", id: r.id }, where: "changed", file: f.path, fields: { quote: quoted(r), none } });
    }
    const gone = f.removed.map(s => L.letters(s)).filter(s => s.length >= 20 && !L.letters(f.added.join(" ")).includes(s));
    for (const r of links.rules) {
      const q = L.letters(r.quote);
      if (!f.path.endsWith(r.spec) || !gone.some(s => q.includes(s) || s.includes(q))) continue;
      const names = [...new Set([...Object.keys(r.code), ...Object.keys(r.local)].map(k => get("codebase", k)).filter(Boolean).map(L.codebaseName))];
      if (names.length || r.tests.length) add({ kind: "spec-old", thing: { kind: "rule", id: r.id }, where: "old", file: f.path,
        fields: { where: names.length ? `${andList(names)} annotations` : "Test annotations", quote: quoted(r) } });
    }
  }

  // A new public API or a documented difference from the Smithy model, to review.
  for (const f of links.findings.filter(f => /^api-/.test(f.kind))) {
    const e = f.evidence || {};
    add({ kind: "review-api", thing: f.file ? { kind: "code", id: L.lineId(f.repo, f.file, f.line || 1) } : change, where: `${f.kind} ${e.api || ""} ${e.option || ""}`, langs: f.lang ? [f.lang] : [],
      lib: f.lib, pr: f.pr, file: f.file || null, line: f.line || 0,
      url: `https://aws.github.io/aws-crypto-tools-commons/index.html?${new URLSearchParams({ pr: L.prId({ repo: f.repo, n: f.pr.split("#")[1] }), api: `${e.lib}|${e.api}` })}#api-types`,
      fields: { pr: L.short(f.pr), what: f.what || f.title, whatKind: f.kind, option: f.kind === "api-option-new" ? e.option || "" : "", apis: e.name || e.api || "", named: !!e.name } });
  }
  for (const f of links.findings.filter(f => f.kind === "conformance-documented")) {
    const e = f.evidence || {};
    add({ kind: "review-smithy", thing: { kind: "code", id: L.lineId(f.repo, f.file, f.line || 1) }, where: e.id || f.what, langs: f.lang ? [f.lang] : [], lib: f.lib,
      pr: f.pr, file: f.file || null, line: f.line || 0, fields: { shape: shapeOf(e.id), what: f.what || f.title } });
  }

  // What wasn't measured.
  for (const u of links.unmeasured) add({ kind: "unmeasured", thing: { kind: "unmeasured", id: u.id }, where: u.id, lib: u.lib, pr: u.pr || null, url: u.url,
    langs: u.lang ? u.lang.split(", ") : [], fields: { words: unmeasuredWords(u, links) } });

  // A draft shows only when nothing else is left to fix.
  const fixes = out.filter(p => !KIND[p.kind].alone && KIND[p.kind].group !== "unmeasured");
  const kept = fixes.length ? out.filter(p => !KIND[p.kind].alone) : out;
  for (const p of kept) p.group = groupOf(p, links);
  return kept.sort((a, b) => RANK[a.kind] - RANK[b.kind] || a.text.localeCompare(b.text));
}
// Whether a language's code has a component: its annotations cite one of the component's rules, the change edits
// its code, or a test of the component runs in it. A language with none of these, like a native library that
// doesn't build the component, lacks none of the component's rules.
function hasComponent(links, cb, component) {
  const c = L.get(links, "component", component);
  if (c && c.codebases.includes(cb.key)) return true;
  if (cb.langs.some(l => links.edited.has(L.libraryId(cb.lib, l)))) return true;
  return links.tests.some(t => t.rules.some(id => (L.get(links, "rule", id) || {}).component === component) && cb.langs.some(l => (t.results[l] || {}).ran));
}
// The spec folders of a library, like ["framework"] for the MPL.
const libSpecs = lib => ((node ? require("../checks.js") : window.Checks).LIBRARY[lib] || {}).specs || [];

// The shape a Smithy conformance id names, in words: "ns#Shape" is `Shape`, "kind:ns#*$member" is the `member`
// member of every shape, and "kind:ns#Shape$member" is `Shape$member`.
function shapeOf(id) {
  const [shape, member] = String(id || "?").split("#").pop().split("$");
  if (!member) return `\`${shape}\``;
  return shape === "*" ? `the \`${member}\` member of every shape` : `\`${shape}$${member}\``;
}
// What a note of links.js says wasn't measured, in a line.
function unmeasuredWords(u, links) {
  const pr = u.pr ? L.short(u.pr) : "";
  const state = u.state === "ci" ? "CI is still running" : u.state === "err" ? `couldn't read it: ${cut(u.why, 80)}` : u.why || "none yet";
  return {
    tests: `${u.lib} test server results: ${state}`,
    fuzz: `${u.lib} fuzz results: ${state}`,
    duvet: `${u.lib} ${u.lang} duvet report: ${state}`,
    findings: `${pr}: lines no test runs, branches and mutants are not measured: ${u.state === "ci" ? "CI is still running" : u.why}`,
    lines: `${u.lib} ${u.lang}: which lines each test runs is not measured: ${u.why}`,
  }[u.kind] || `${u.kind}: ${state}`;
}

// Findings of lines that no test runs, merged with the next one in the same file when it starts on the line after
// it ends: one problem for one block of lines.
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

// What a test did in the given languages, in a few words: "passes in rust; not supported in go, java".
function resultWords(t, langs) {
  const by = {};
  for (const l of langs) { const s = (t.results[l] || { state: "not run" }).state; (by[s] ??= []).push(l); }
  return Object.entries(by).map(([s, ls]) => `${STATE_WORDS[s] || s} in ${ls.join(", ")}`).join("; ");
}

// ---------- where a problem is ----------
// The group of a problem, from its kind. A kind grouped "by language" is in existing code when every language it
// is in is one whose code the change doesn't edit: what the change's tests show about code it didn't touch.
function groupOf(p, links) {
  const g = KIND[p.kind].group;
  if (g !== "by language") return g;
  return p.langs.length && p.lib && !p.langs.some(l => links.edited.has(L.libraryId(p.lib, l))) ? "existing" : "new";
}
// The groups that have problems, in order: [{id, name, counts, problems}].
const groupsOf = problems => GROUPS.map(g => ({ ...g, problems: problems.filter(p => p.group === g.id) })).filter(g => g.problems.length);

// The lines of one group's problems: problems of a kind that merges, with the same merge key, are one line.
// -> [{text, problems, thing, severity, url}]
function linesOf(problems, links) {
  const out = [], byKey = new Map();
  for (const p of problems) {
    const m = KIND[p.kind].merge, key = m && m.by(p);
    if (!key) { out.push({ problems: [p] }); continue; }
    const k = `${p.kind}|${key}`;
    if (!byKey.has(k)) { const x = { problems: [] }; byKey.set(k, x); out.push(x); }
    byKey.get(k).problems.push(p);
  }
  for (const x of out) {
    const p = x.problems[0], m = KIND[p.kind].merge;
    const many = x.problems.length > 1;
    x.text = many ? m.words(x.problems, links) : m && m.words ? m.words(x.problems, links) : p.text;
    x.thing = many && m.thing ? m.thing(x.problems, links) : p.thing;
    x.url = many && !m.thing ? "" : p.url;
    x.severity = KIND[p.kind].severity;
    x.kind = p.kind;
    x.id = many ? `${p.kind}|${m.by(p)}` : p.id;
  }
  return out;
}

// The old gaps of the change's components: rules the change doesn't touch that no test cites, or that a
// language's annotations don't cite. One line per component, which opens its view. -> [{id, text, thing, component}]
function oldGapsOf(links) {
  const out = [];
  for (const c of links.components) {
    if (!c.mine) continue;
    const old = c.rules.map(id => L.get(links, "rule", id)).filter(r => r && !r.touched && r.level !== "MAY");
    const noTest = old.filter(r => !r.tests.length && !Object.keys(r.exceptions).length).length;
    const noCite = links.codebases.filter(cb => cb.state === "done" && c.readers.includes(cb.key) && hasComponent(links, cb, c.id))
      .map(cb => [cb, old.filter(r => r.inReport.includes(cb.key) && !r.code[cb.key] && !r.exceptions[cb.key]).length]).filter(([, n]) => n);
    const parts = [noTest && `${plural(noTest, "old rule")} no test cites`,
      ...noCite.map(([cb, n], i) => `${!noTest && !i ? plural(n, "old rule") : n} no ${L.codebaseName(cb)} annotation cites`)].filter(Boolean);
    if (parts.length) out.push({ id: `old|${c.id}`, text: `${c.title}: ${parts.join(", ")}`, thing: { kind: "component", id: c.id }, component: c.id, old: true });
  }
  return out;
}

// The change's first line, from the lines the view shows: ready to merge, or how many things there are to fix.
// sub says which PRs CI is still running on.
function verdictOf(problems, links) {
  const groups = groupsOf(problems);
  const fix = groups.filter(g => g.counts).reduce((n, g) => n + linesOf(g.problems, links).filter(l => !KIND[l.kind].alone).length, 0);
  const unmeasured = groups.filter(g => !g.counts).reduce((n, g) => n + linesOf(g.problems, links).length, 0);
  const drafts = problems.filter(p => KIND[p.kind].alone);
  const running = links.prs.filter(p => p.state === "open" && ((p.wait && !p.wait.done && !p.wait.never) || (p.ci && p.ci.running))).map(p => p.name);
  const sub = [running.length && `CI is still running on ${andList(running)}`, fix && unmeasured && `and ${plural(unmeasured, "thing")} not measured`].filter(Boolean).join(" · ");
  if (fix) return { ready: false, text: `Not ready: ${plural(fix, "thing")} to fix`, sub };
  if (unmeasured) return { ready: false, text: `Not ready: ${plural(unmeasured, "thing")} not measured`, sub };
  if (running.length) return { ready: false, text: "Not ready yet", sub };
  if (drafts.length) return { ready: false, text: `Ready except: ${lowerFirst(linesOf(drafts, links)[0].text)}`, sub: "" };
  return { ready: true, text: "Ready to merge", sub: "" };
}

const api = { hasComponent, unmeasuredWords, byContract, citesNoRule, KINDS, KIND, GROUPS, problemsOf, groupOf, groupsOf, linesOf, oldGapsOf, verdictOf, shortOf, mergeAdjacent, testName, resultWords, quoteOf, cut, plural, andList, STATE_WORDS };
if (node) module.exports = api;
else window.ChangeProblems = api;
})();
