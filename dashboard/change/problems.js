// dashboard/change/problems.js: what is wrong with one change, from links.js's links.
// A problem is something the change causes or reveals, of one of the kinds in KINDS.
// The same kinds apply to every change. KINDS go into kinds.js's registry, which things.js reads too; a new kind
// of check is one entry there, with a find(links) that answers its problems.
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
const K = node ? require("./kinds.js") : window.ChangeKinds;
const C = node ? require("../checks.js") : window.Checks;

// ---------- words ----------
// A rule's text without its markdown: links, a list item's dash, and _emphasis_ or *emphasis*.
const quoteOf = q => String(q || "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/(^|\s)[-*] (?=\S)/, "$1")
  .replace(/(^|[\s(])([_*]{1,2})(\S[^_*]*?)\2(?=[\s.,;:)]|$)/g, "$1$3").replace(/\s+/g, " ").trim();
const cut = (s, n = 90) => String(s).length > n ? String(s).slice(0, n - 1).replace(/\s+\S*$/, "").replace(/[\s…]+$/, "") + "…" : String(s);
// A known bug in a few plain words: its description, or its id when it has none.
const bugName = b => b.description ? cut(noStop(b.description), 80) : b.id;
const quoted = r => `“${cut(quoteOf(r.quote), 80)}”`;
const fileName = p => String(p).split("/").pop();
const lines = (a, b) => b && b !== a ? `lines ${a}–${b}` : `line ${a}`;
// How far below a PR the PR with merge conflicts is: "below", "2 PRs below".
const below = f => f.depth || f.via ? `${f.depth || 2} PRs below` : "below";
// A rule whose missing test or annotation is a gap: a MAY rule needs neither.
const gapRule = r => r.level !== "MAY";
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const andList = xs => xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
const lowerFirst = s => String(s).charAt(0).toLowerCase() + String(s).slice(1);
const noStop = s => String(s).replace(/\.$/, "");
// At most 20 items of a list for Ask Kiro, then how many more.
const capped = (xs, n = 20) => xs.length > n ? [...xs.slice(0, n), `and ${xs.length - n} more`] : xs;
// A test's name. Its "[cmc]" or "[multi]" prefix names its features, which its class already says.
// A method's camel-case name in words: "encryptsAndDecrypts" is "encrypts and decrypts".
const spaced = m => String(m).replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2").toLowerCase();
// A shared test's name is its method's, so it is said in words, as the test file's grid says it.
const testName = t => { if (!t) return "a test"; const n = String(t.name).replace(/^\[[^\]]*\]\s*/, ""); return `${t.cls}: ${/\s/.test(n) ? n : spaced(n)}`; };
// A test that its component's override turns off with a contract exception skips by design in every
// language, so it neither fails to run nor needs to cite a rule.
const byContract = t => {
  const rs = Object.values(t.results);
  return rs.length > 0 && rs.every(r => r.contract && r.contract === r.runs);
};
// A new test whose every annotation quotes text that is no rule.
const quotesOnly = t => t.isNew && !t.unitTest && !t.rules.length && t.notRules > 0 && t.notRules === (t.unknownRules || []).length;
// A test server test the change adds or edits that cites no rule, itself or through a model class it uses.
// A unit test of commons's own code calls no language's server, so it has no spec rule to cite.
// Only a test the change adds counts; an old test it edits isn't the change's to annotate.
const citesNoRule = t => t.isNew && !t.unitTest && !t.rules.length && !(t.unknownRules || []).length && !(t.specRules || []).length && t.kind !== "fuzz" && t.kind !== "local" && !byContract(t);
const STATE_WORDS = { pass: "passes", mixed: "passes some runs", fail: "fails", bug: "skipped for a known bug", unsupported: "not supported", contract: "doesn't apply here",
  skip: "skipped", "not run": "not run" };
// Whether a test ran in a language in a way that runs its rules: a run passed or failed there, and, for a pair
// test, not only where the language was the other side of a run it couldn't lead.
const ranHere = r => !!r && r.ran && !r.onlyFollows;
// A test's runs in one language, in words: "passes", "passes 6 runs", or the counts when they differ, like
// "162 of 375 runs pass, 213 skip for a known bug". Every view says a result this way.
// bug, when given, is what the one known bug that skips runs here is, and the words name it.
function runWords(r, bug = "") {
  if (!r) return "not run";
  const n = r.runs || 0;
  if (r.pass === n) return n > 1 ? `passes ${n} runs` : "passes";
  // The bug's id is long; the test's tab names each bug, with what it is.
  const known = bug ? `the known bug: ${bug}` : "a known bug";
  const bugs = Object.entries(r.bugRuns || r.bugs || {}).filter(([, k]) => k).map(([, k]) => `${k} skip for ${known}`);
  const parts = [r.fail && `${r.fail} fail`, ...bugs, r.unsupported && `${r.unsupported} not supported`,
    r.contract && `${r.contract} skip because this component turns that shared test off`, r.partner && `${r.partner} skip because the other side skipped`, r.skip && `${r.skip} skipped${(r.why || []).length ? `: ${cut(r.why[0], 70)}` : ""}`].filter(Boolean);
  if (!r.pass && parts.length === 1) {
    if (r.fail) return r.fail === n && n > 1 ? `all ${n} runs fail` : `fails${n > 1 ? ` in ${plural(r.fail, "run")}` : ""}`;
    if (bugs.length) return `skips for ${known}${n > 1 ? `, all ${n} runs` : ""}`;
    if (r.unsupported) return "not supported";
    if (r.contract) return `doesn't apply here: ${cut((r.contracts || [])[0] || "this component turns this shared test off", 80)}`;
    return `skipped${(r.why || []).length ? `: ${cut(r.why[0], 70)}` : ""}`;
  }
  return `${r.pass} of ${plural(n, "run")} pass${parts.length ? `, ${parts.join(", ")}` : ""}`;
}

// ---------- the groups ----------
// The groups, in the order the change view shows them. counts says whether their lines count in the first line
// as things to fix. The PR's state, like a draft or a review it needs, is a fact, not a thing to fix: it is one
// grey line under the first line (stateOf), not a group the view lists.
const GROUPS = [
  { id: "merge", name: "Before merging", counts: true },
  { id: "state", name: "The PR's state", counts: false, line: true },
  { id: "new", name: "In the new code", counts: true },
  { id: "existing", name: "Found in existing code", counts: true },
  { id: "spec", name: "In the spec", counts: true },
  { id: "review", name: "To review", counts: false },
  { id: "unmeasured", name: "Not measured", counts: false },
  { id: "decided", name: "What the change decides", counts: false },
  { id: "checked", name: "Checked and fine", counts: false },
  // Lines the reader said are seen and OK (acknowledge). Still tracked: one whose facts change comes back.
  { id: "acked", name: "Acknowledged", counts: false },
];

// A cause as the end of a line's words: ", because <why>", or "" when there is none.
const because = why => why ? `, because ${why}` : "";
// ---------- the kinds ----------
// Each kind:
//   group      the group of its problems, or "by language": "existing" when every language it is in is one whose
//              code the change doesn't edit, else "new"; or "by code": "new" when the change edits that
//              language's code of the component, else an old gap (oldGapsOf), which isn't counted
//   severity   "bad", or "warn" for what is worth a look but isn't wrong
//   text, short  its words from its fields
//   merge      fields that problems of the kind share to be one line, and words(list) for that line, with
//              thing(list), what the line opens
//   state      words for the state line of a change of one open PR, like "needs a review"
//   ownSection a thing kind whose view says this problem in a section of its own, so its problems don't repeat it
//   steps, ask  what Ask Kiro's prompt says to do, and the skill that helps, named only "if you have it"
const prsWords = list => {
  const names = list.map(p => p.fields.pr);
  return { names: andList(names), many: names.length > 1 };
};
// The state kinds come in the order the state line says them: draft, needs a review, merges after.
// blocks: GitHub won't merge the PR until it is fixed, so it can't be acknowledged (acknowledge below).
const KINDS = [
  { id: "draft", group: "state", severity: "info", steps: "Mark the PRs ready for review when they are.", state: () => "Draft",
    text: f => `${f.pr} is a draft`,
    merge: { by: () => "draft", words: (list, links) => list.length > 2 && list.length === links.prs.filter(p => p.state === "open").length
      ? `All ${list.length} PRs are drafts` : list.length === 1 ? KIND.draft.text(list[0].fields) : `${prsWords(list).names} are drafts` } },
  { id: "merge-checks", group: "merge", blocks: true, severity: "bad", steps: "Read the failed or cancelled required check's log, find why, and fix it in the PR's code or CI, or run it again.",
    text: f => f.n === 1 ? `${f.pr}: required check ${cut(f.name, 80)} ${f.cancelled ? "was cancelled" : "failed"}`
      : `${f.pr}: ${f.n} required checks ${f.cancelled === f.n ? "were cancelled" : f.cancelled ? `failed or were cancelled` : "failed"}, like ${cut(f.name, 60)}` },
  { id: "merge-overlap", group: "merge", severity: "bad", steps: "Merge one of the PRs, then merge its branch into the other PR and fix what conflicts.",
    text: f => `${f.prs} both edit ${andList(f.files)}: merge one, then update the other`,
    own: f => `edits ${andList(f.files)}, as another PR of the change does` },
  { id: "merge-changes", group: "merge", blocks: true, severity: "bad", steps: "Read what the reviewer asked for, and make the changes.",
    text: f => `${f.pr}: a reviewer asked for changes` },
  { id: "merge-review", group: "state", severity: "info", steps: "Ask a reviewer for an approving review.", state: () => "needs a review",
    text: f => `${f.pr} needs a review`,
    merge: { by: () => "review", words: list => { const w = prsWords(list); return `${w.names} ${w.many ? "need" : "needs"} a review`; } } },
  { id: "merge-conflicts", group: "merge", blocks: true, severity: "bad", steps: "Merge the PR's base branch into its branch, and fix the merge conflicts.",
    text: f => `${f.pr} has merge conflicts with ${f.base}`, own: f => `merge conflicts with ${f.base}`,
    merge: { by: () => "conflicts", words: list => list.length === 1 ? KIND["merge-conflicts"].text(list[0].fields) : `${prsWords(list).names} have merge conflicts` } },
  // A PR the change's PR merges after, outside the change, whose conflicts keep both from landing.
  { id: "merge-base-conflicts", group: "merge", blocks: true, severity: "bad", steps: "Merge the base branch of the PR it merges after into that PR's branch, and fix the merge conflicts.",
    // via is the PR in between, when the conflicts are two PRs down. depth is how far down they are, when it is more.
    // The PR rows say which PR each merges after, so these words say only where the conflicts are.
    text: f => `${f.on}, ${below(f)} ${f.pr}, has merge conflicts`,
    own: f => `${f.on}, ${below(f)}, has merge conflicts` },
  { id: "merge-waits", group: "state", severity: "info", steps: "Merge the PR it waits on first, or change this PR's base branch.", state: f => `merges after ${f.on}`,
    text: f => `${f.pr} merges after ${f.on}` },
  { id: "merge-noci", group: "merge", blocks: true, severity: "bad", steps: "Find why CI didn't run on the PR's head, and start it.", text: f => `${f.pr}: ${f.why}` },
  { id: "merge-override", group: "merge", severity: "bad", steps: "Write the Test-Server-Override line without the merged or closed PRs. Show the new description; don't edit the PR.",
    text: f => `${f.pr}'s Test-Server-Override line names ${plural(f.n, f.merged ? "merged PR" : "merged or closed PR")}: ${andList(f.names)}`,
    own: f => `Test-Server-Override line names ${plural(f.n, f.merged ? "merged PR" : "merged or closed PR")}` },
  { id: "fails", group: "by language", severity: "bad", ask: "test-server-tests", steps: "Read the failure, find whether the test or the code is wrong, and fix the one that is.",
    text: f => `${f.test} fails in ${f.lang}`, short: f => `fails in ${f.lang}` },
  // a encrypts, b decrypts (links.js pairs are "a>b").
  { id: "pair-fails", group: "by language", severity: "bad", ask: "test-server-tests",
    steps: "Read the failure of the pair, find which language writes or reads the message wrong, and fix that language's code.",
    text: f => `${f.test} fails when ${f.a} encrypts and ${f.b} decrypts${f.fail < f.runs ? ` (${f.fail} of ${plural(f.runs, "run")})` : ""}`,
    short: f => `fails when ${f.a} encrypts and ${f.b} decrypts` },
  { id: "bug", group: "by language", severity: "warn", ask: "test-server-plugin", steps: "Fix the bug in the language's code, then take it out of the server's bug-config.json.",
    // The bug's id first, as the side bar names it, then what it skips, then its languages, which are often many.
    // Its description, which says what is wrong, is in the line's facts and its tab.
    text: f => f.adds ? `Known bug ${f.bug}: ${f.pr} declares it in ${f.langs}, and it skips none of the change's tests`
      : `Known bug ${f.bug} skips ${f.what}, in ${f.langs}`,
    short: f => f.adds ? `${f.pr} declares it in ${f.langs}, and it skips none of the change's tests` : `skips ${f.what}, in ${f.langs}`,
    // The test count is per language: "skips 1 test, in each of 3 languages". More than two languages are counted;
    // the line's tip names them.
    merge: { by: p => `${p.thing.id}|${p.fields.adds ? "adds" : p.fields.what}|${p.fields.pr || ""}`,
      words: list => KIND.bug.text({ ...list[0].fields, langs: list.length > 2 ? `each of ${list.length} languages` : list.length === 2 ? andList(list.map(p => p.fields.langs)) : list[0].fields.langs }),
      thing: list => list[0].thing } },
  { id: "no-run", group: "new", severity: "bad", ask: "test-server-plugin", steps: "Make the test run in at least one language: fix the known bug or serve its feature in a test server.",
    text: f => `${f.test} runs in no language: ${f.how}`, short: f => `runs in no language: ${f.how}` },
  { id: "no-rule", group: "new", severity: "warn", ask: "duvet-annotation-patterns", steps: "Add a duvet test annotation that cites the spec requirement each test checks, or say why it checks no spec requirement.",
    // quote: the one text its annotation quotes that is no rule of the spec.
    text: f => f.quote ? `${f.test}: it quotes “${f.quote}”, which is no spec requirement` : `${f.test} cites no spec requirement`,
    short: f => f.quote ? `it quotes “${f.quote}”, which is no spec requirement` : "cites no spec requirement",
    // The keys of a test row's parts that its merged line's title says (things.js hoisted).
    says: ["noRule"],
    merge: { by: () => "no-rule", words: list => list.length === 1 ? KIND["no-rule"].text(list[0].fields)
      : `${list.reduce((n, p) => n + p.fields.methods, 0)} new tests cite no spec requirement` } },
  { id: "rule-no-test", group: "new", severity: "bad", ask: "test-server-tests", steps: "Write a test that checks the spec requirement, with its duvet test annotation.",
    text: f => `${f.quote}: no test cites it`, short: () => "No test cites it" },
  { id: "rule-no-run", group: "new", severity: "bad", ask: "test-server-tests", steps: "Make a test of the spec requirement run in at least one language.",
    text: f => `${f.quote}: no test runs it in any language`, short: () => "No test runs it in any language" },
  { id: "rule-unsupported", group: "by code", severity: "warn", ask: "test-server-plugin", steps: "Serve the new tests' feature in these test servers, so the tests run there.",
    text: f => `${f.quote}: the ${f.where} test servers don't support its new tests`, short: f => `The ${f.where} test servers don't support its new tests`, old: f => `whose new tests the ${f.where} test servers don't support`,
    merge: { by: p => `${p.fields.component}|${p.codebase}`, words: list => list.length === 1 ? KIND["rule-unsupported"].text(list[0].fields)
      : `${list[0].fields.title}: the ${list[0].fields.where} test servers don't support the new tests of ${list.length} spec requirements` } },
  { id: "rule-not-run-here", group: "by code", severity: "bad", ask: "test-server-tests", steps: "Make a test of the spec requirement run in this language.",
    text: f => `${f.quote}: no ${f.where} test runs it`, short: f => `No ${f.where} test runs it`, old: f => `no ${f.where} test runs`,
    merge: { by: p => `${p.fields.component}|${p.codebase}`, words: list => list.length === 1 ? KIND["rule-not-run-here"].text(list[0].fields)
      : `${list[0].fields.title}: no ${list[0].fields.where} test runs ${list.length} of its spec requirements` } },
  // The rule's own tab says it on the language's row, so its Problems don't repeat it.
  { id: "rule-no-cite", group: "by code", severity: "bad", ownSection: "rule", ask: "duvet-annotation-patterns", steps: "Find the code that does what the spec requirement says and give it the spec requirement's duvet annotation, or write the code.",
    text: f => `${f.quote}: no ${f.where} annotation cites it`, short: f => `No ${f.where} annotation cites it`, old: f => `no ${f.where} annotation cites`,
    merge: { by: p => `${p.fields.component}|${p.codebase}`, words: list => list.length === 1 ? KIND["rule-no-cite"].text(list[0].fields)
      : `${list[0].fields.title}: no ${list[0].fields.where} annotation cites ${list.length} of its spec requirements` } },
  { id: "component-unread", group: "new", severity: "bad", ask: "duvet-annotation-patterns",
    steps: "Find the code in these files that does a spec requirement of the change's components, and give it the spec requirement's duvet annotation. A file that no spec requirement is about needs none.",
    text: f => `${f.pr}: no ${f.where} annotation cites a spec requirement of ${f.titles.length === 1 ? f.titles[0] : plural(f.titles.length, "component")}; the files it edits with none: ${andList(f.files.length > 3 ? [...f.files.slice(0, 3), `${f.files.length - 3} more`] : f.files)}` },
  { id: "component-unread-old", group: "old", severity: "info", steps: "Nothing to fix in this change.", whole: true, text: f => `${f.title}: no ${f.where} annotation cites any of its spec requirements`, old: f => `no ${f.where} annotation cites any of its spec requirements` },
  { id: "untested", group: "new", severity: "bad", ask: "test-server-tests", steps: "Write a test that runs these lines and checks what they do.",
    // inPr names the PR when the change has more than one PR in its repository, like rust#179 and rust#180.
    text: f => { const also = f.also ? `, and its ${plural(f.also, "mutant")} can't be caught` : "", pr = f.inPr ? `, in ${f.inPr}` : "";
      return f.condition ? `No test makes \`${f.condition}\` ${f.outcome} (${f.file} line ${f.line}${pr})${also}` : f.what ? `${noStop(f.what)} (${f.file} line ${f.line}${pr})${also}`
        : f.mutants ? `The tests that mutation testing ran never reach ${f.file} ${f.lines}${pr}, so ${f.many ? "their" : "its"} ${plural(f.mutants, "mutant")} can't be caught` : `No test runs ${f.file} ${f.lines}${pr}`; },
    // The findings of one file of one PR are one line, which opens the list of them.
    merge: { by: p => `${p.pr}|${p.file}`, words: list => {
      const f = list[0].fields, lo = Math.min(...list.map(p => p.line)), hi = Math.max(...list.map(p => p.end || p.line));
      const conds = list.filter(p => p.fields.condition || p.fields.what).length;
      const runs = list.filter(p => !p.fields.condition && !p.fields.what && !p.fields.mutants).reduce((n, p) => n + (p.end || p.line) - p.line + 1, 0);
      const mutants = list.reduce((n, p) => n + (p.fields.also || p.fields.mutants || 0), 0);
      const parts = [conds && `no test makes ${plural(conds, "condition")} go both ways`, runs && `no test runs ${plural(runs, "line")}`,
        mutants && `${plural(mutants, "mutant")} can't be caught`].filter(Boolean);
      return list.length === 1 ? KIND.untested.text(f) : `${f.file} lines ${lo}–${hi}${f.inPr ? ` (${f.inPr})` : ""}: ${parts.join("; ")}`;
    } } },
  { id: "mutant", group: "new", severity: "bad", ask: "test-server-mutation-reasons", steps: "Write a test that fails on this mutant, or give the mutant a reason in the component's mutation reasons file.",
    text: f => `No test catches \`${cut(f.change, 70)}\` at ${f.file} line ${f.line}` },
  { id: "no-reason", group: "by language", severity: "bad", ask: "test-server-mutation-reasons",
    steps: "Write a test that catches each mutant, or give it a reason in the component's mutation reasons file.",
    text: f => `${f.title}: ${f.all && f.all > f.n ? `${f.n} of the ${f.all} ${f.lang} mutants` : plural(f.n, `${f.lang} mutant`)} that no test catches ${f.n === 1 ? "has" : "have"} no reason` },
  { id: "reach", group: "new", severity: "bad", ask: "test-server-tests", steps: "Make the test run the code under the spec requirement's annotation, or move the annotation to the code the spec requirement is about.",
    text: f => `${f.test} never runs the ${f.where} code of ${f.quote}` },
  // A test annotation whose code the language's coverage counts no line of: nobody knows whether the test runs it.
  { id: "reach-cant", group: "unmeasured", severity: "warn", ownSection: "test", ask: "test-server-tests", steps: "Make the language's line coverage count the code under the spec requirement's annotation, so test reach can check it.",
    cause: "why", text: f => `${f.where}: ${f.n === 1 ? "1 test annotation can't" : `${f.n} test annotations can't`} be checked${because(f.why)}`,
    short: f => `${f.where}: can't check whether it runs its spec requirement's code${because(f.why)}`,
    merge: { by: p => p.codebase, words: list => KIND["reach-cant"].text({ ...list[0].fields, n: list.length }) } },
  { id: "spec-changed", group: "spec", severity: "bad", ask: "duvet-annotation-patterns", steps: "Add code and a test for the changed spec requirement, with their duvet annotations.",
    text: f => `The changed spec requirement ${f.quote} has ${andList(f.none)} yet` },
  { id: "spec-old", group: "spec", severity: "bad", ask: "duvet-annotation-patterns", steps: "Make the code's and the tests' duvet quotes match the spec's new text.",
    text: f => `${f.where} still quote the old text ${f.quote}` },
  { id: "review-api", group: "review", severity: "warn", ask: "api-signature-proposals", steps: "Review what callers write with this API, and propose a better signature if there is one.",
    text: f => f.option ? `${f.pr} adds the option \`${f.option}\` to ${f.apis}`
      : f.whatKind === "api-new" ? `${f.pr} adds the API ${f.apis}` : `${f.pr}: ${lowerFirst(noStop(f.what))}`,
    // Findings written before pr_findings named the option say it only in their words, which the line quotes.
    merge: { by: p => `${p.pr}|${p.fields.option || p.fields.whatKind}`, words: list => list.length === 1 ? KIND["review-api"].text(list[0].fields)
      : list[0].fields.option ? KIND["review-api"].text({ ...list[0].fields, apis: `${plural(list.length, "API")}: ${andList(list.map(p => p.fields.apis))}` })
      : `${list[0].fields.pr} changes ${plural(list.length, "public API")}: ${lowerFirst(noStop(list[0].fields.what))}, and ${list.length - 1} more` } },
  { id: "review-smithy", group: "review", severity: "warn", ask: "smithy-codegen-rust", steps: "Read the documented difference from the Smithy model, and say whether its reason holds.",
    text: f => `${f.shape} differs from the Smithy model: ${lowerFirst(noStop(f.what))}${f.reason ? ` (${lowerFirst(noStop(f.reason))})` : ""}` },
  { id: "declared", group: "decided", severity: "info", steps: "Nothing to fix: the change marks this feature unsupported on purpose. Check that it should.",
    text: f => `${f.pr} marks the \`${f.feature}\` feature unsupported in the ${f.where} test servers, so ${plural(f.n, "spec requirement")} ${f.n === 1 ? "isn't" : "aren't"} tested there` },
  { id: "checked", group: "checked", severity: "ok", steps: "Nothing to fix.", text: f => `${f.pr}'s own CI: ${andList(f.parts)}` },
  // The languages of one library whose test servers wrote no per-test coverage are one line.
  // A PR's own CI whose coverage counts none of its changed lines says so from its counts, with the cause (blind).
  { id: "unmeasured", group: "unmeasured", severity: "warn", steps: "Find why CI wrote no data for this, and make it write it.", cause: "blind",
    text: f => f.blindPr ? `${f.blindPr}'s own CI: its coverage ${f.changed === 1 ? "doesn't count the 1 line" : `counts none of the ${f.changed} lines`} of code it changes${because(f.blind)}, so no test is known to run ${f.changed === 1 ? "it" : "them"}` : f.words,
    merge: { by: p => p.fields.noLines || "", words: list => list.length === 1 ? list[0].fields.words
      : `${list[0].lib} ${andList(list.flatMap(p => p.langs))}: which lines each test runs is not measured: their test servers don't record it` } },
];
// What each kind of problem means and how to see it on your own machine before CI does, for the checks file that agents read
// (checks-doc.js writes it into CryptoToolsAISkills). Commands run from the repository the problem is in;
// <commons> is a checkout of aws-crypto-tools-commons and LOCAL_CHECK is
// `python3 <commons>/test-server-common/tools/local_check.py --commons <commons>`, which runs on the branch's
// changed lines what CI runs and writes findings.json.
const FOR_AGENTS = {
  "merge-checks": { means: "A check that GitHub requires before the PR merges failed or was cancelled.",
    local: "`gh pr checks <PR>` names the failed check, and `gh run view <run id> --log-failed` shows why. LOCAL_CHECK runs most of the same checks." },
  "merge-overlap": { means: "Two PRs of the change edit the same files, and neither is stacked on the other, so the second to merge conflicts.",
    local: "`gh pr diff <PR> --name-only` for each PR, and compare the lists." },
  "merge-changes": { means: "A reviewer asked for changes on the PR.",
    local: "`gh pr view <PR> --comments` shows what the reviewer asked for." },
  "merge-conflicts": { means: "The PR has merge conflicts with its base branch.",
    local: "`git fetch origin && git merge origin/<base branch>` on the PR's branch shows the conflicts." },
  "merge-base-conflicts": { means: "A PR that this PR merges after, outside the change, has merge conflicts, so neither can merge.",
    local: "`git fetch origin && git merge origin/<base branch>` on the branch of the PR with the conflicts." },
  "merge-noci": { means: "CI never ran on the PR's head commit.",
    local: "`gh pr checks <PR>` lists no checks; `gh run list --commit <head commit>` shows whether any workflow started." },
  "merge-override": { means: "The commons PR's Test-Server-Override line names PRs that are merged or closed, so the test server builds old code.",
    local: "Read the Test-Server-Override line of the commons PR's description, and `gh pr view <PR> --json state` for each PR it names." },
  "fails": { means: "A test server test fails in a language.",
    local: "In `<commons>/<product>/test-server`: `make orchestrate ORCHESTRATE_ARGS=\"languages=<language> tests=<TestClass>\"`." },
  "pair-fails": { means: "A test server test passes in each language alone but fails when one language encrypts and another decrypts.",
    local: "In `<commons>/<product>/test-server`: `make orchestrate ORCHESTRATE_ARGS=\"languages=<encrypting language>,<decrypting language> focus=<decrypting language> tests=<TestClass>\"`." },
  "bug": { means: "A known bug in a language's test server skips some of the change's tests there. Expected while the bug is open.",
    local: "The known bug's id is in the language server's bug-config.json; the test server report says which runs it skips." },
  "no-run": { means: "A test the change adds runs in no language: every language skips it or doesn't support it.",
    local: "LOCAL_CHECK's test server dry run: its feature-gate log names every test that runs in each language." },
  "no-rule": { means: "A test the change adds cites no spec requirement, or quotes text that is no spec requirement.",
    local: "Look for a `//= type=test` annotation in the test; LOCAL_CHECK's test annotations step lists what each language gets credit for." },
  "rule-no-test": { means: "A spec requirement the change touches has no test that cites it.",
    local: "Search `<commons>/<product>/test-server/tests` for the spec requirement's quote under a `//= type=test` line." },
  "rule-no-run": { means: "A spec requirement the change touches has tests, but none of them runs in any language.",
    local: "LOCAL_CHECK's test server dry run, for every language." },
  "rule-unsupported": { means: "A language's test servers don't support the feature of a spec requirement's new tests. Fine when the language doesn't have the feature yet.",
    local: "Compare the test's @KeyringFeature with supportedFeatures in the server's feature-config.json." },
  "rule-not-run-here": { means: "A language whose code the change edits runs no test of a spec requirement.",
    local: "LOCAL_CHECK's test server dry run for that language." },
  "rule-no-cite": { means: "A language whose code the change edits has no duvet annotation that cites a spec requirement.",
    local: "`make duvet` in the library repository, then read its report for the spec requirement." },
  "component-unread": { means: "A PR edits a component's code in a language, and no annotation in that language cites any of the component's spec requirements.",
    local: "`make duvet` in the library repository, then read its report for the component's spec file." },
  "untested": { means: "Lines the PR changes that no test runs, or conditions no test makes go both ways.",
    local: "LOCAL_CHECK's coverage step: findings.json lists line-not-run and branch-not-taken findings." },
  "mutant": { means: "Mutation testing changed a line the PR changes, and no test failed.",
    local: "LOCAL_CHECK with `--mutation-args`; findings.json lists the mutants no test catches." },
  "no-reason": { means: "Mutants no test catches that have no reason in the component's mutation reasons file.",
    local: "`python3 <commons>/test-server-common/tools/mutation/reasons.py <results.json> <reasons file> --check` lists the mutants with no reason." },
  "reach": { means: "A test cites a spec requirement but never runs the code under that spec requirement's annotation.",
    local: "LOCAL_CHECK with `--reach-args`; findings.json lists the test annotations whose test never runs their code." },
  "reach-cant": { means: "The language's coverage counts no line of the code under an annotation, so nobody knows whether its test runs it.",
    local: "LOCAL_CHECK with `--reach-args`: duvet_test_reach.py counts these as NO COVERAGE." },
  "spec-changed": { means: "The spec changed a requirement, and the code or the tests don't cite the new one yet.",
    local: "`make duvet` in the library repository after updating its spec, then read the report for the spec requirement." },
  "spec-old": { means: "Duvet annotations still quote a spec requirement's old text.",
    local: "`make duvet` in the library repository: annotations whose quote is no longer in the spec are reported." },
  "review-api": { means: "The PR adds or changes a public API. A reviewer looks at what callers write.",
    local: "`python3 <commons>/api-examples/types/rust_api.py --rust-repo <rust checkout>` writes the public API that the API types page compares." },
  "review-smithy": { means: "A shape differs from the Smithy model, with a documented reason a reviewer checks.",
    local: "LOCAL_CHECK's conformance step: `scripts/smithy-conformance/conform.py --crate <crate>`." },
  "unmeasured": { means: "CI wrote no data for something, so the dashboard can't say whether it is fine.",
    local: "Nothing to run locally: CI didn't upload this data. `gh run view <run id>` shows whether the job that writes it ran." },
};
for (const k of KINDS) Object.assign(k, FOR_AGENTS[k.id] || {});
// A line's short words for the side bar, where nothing may be cut off: what it is and how many, and where it is,
// which goes in the row's grey words. list is the line's problems. A kind with none here is split at its first ": ",
// as most lines say where first: "rust#179: required check CI failed" is "Required check CI failed" in rust#179.
const upperFirst = s => String(s).charAt(0).toUpperCase() + String(s).slice(1);
const count = list => list.length;
const LABELS = {
  // How many of its runs fail, so a test of several methods never reads as that many failures.
  "fails": list => ({ what: `Fails in ${andList([...new Set(list.map(p => p.fields.lang))])}`,
    where: `${list[0].fields.test}${list.length === 1 && list[0].fields.fail && list[0].fields.runs > 1 ? ` · ${list[0].fields.fail} of ${list[0].fields.runs} runs fail` : ""}` }),
  "pair-fails": list => ({ what: count(list) === 1 ? `Fails when ${list[0].fields.a} encrypts and ${list[0].fields.b} decrypts` : `Fails in ${count(list)} language pairs`,
    where: list[0].fields.test }),
  // A known bug is named by its id, which bug-config.json and the PRs name it by; its tab's heading says what it does.
  "bug": list => ({ what: list[0].fields.bug || list[0].thing.id, where: list[0].fields.adds ? `${list[0].fields.pr} declares it in ${andList(list.map(p => p.fields.langs))}`
    : `skips ${list[0].fields.what} · ${andList(list.map(p => p.fields.langs))}` }),
  "no-run": list => ({ what: "Runs in no language", where: list[0].fields.test }),
  "no-rule": list => count(list) === 1 ? { what: list[0].fields.quote ? "Quotes no spec requirement" : "Cites no spec requirement", where: list[0].fields.test }
    : { what: "Tests with no spec requirement", where: `${plural(list.reduce((k, p) => k + p.fields.methods, 0), "test")} cite none` },
  "rule-no-test": list => ({ what: "No test cites a spec requirement", where: list[0].fields.quote }),
  "rule-no-run": list => ({ what: "No test runs a spec requirement", where: list[0].fields.quote }),
  "rule-unsupported": list => ({ what: count(list) === 1 ? "Its new tests aren't supported" : `New tests of ${plural(count(list), "spec requirement")} aren't supported`,
    where: `${list[0].fields.where} · ${count(list) === 1 ? list[0].fields.quote : list[0].fields.title}` }),
  "rule-not-run-here": list => ({ what: count(list) === 1 ? `No ${list[0].fields.where} test runs a spec requirement` : `${plural(count(list), "spec requirement")} no ${list[0].fields.where} test runs`,
    where: count(list) === 1 ? list[0].fields.quote : list[0].fields.title }),
  "rule-no-cite": list => ({ what: count(list) === 1 ? `No ${list[0].fields.where} annotation cites a spec requirement` : `${plural(count(list), "spec requirement")} no ${list[0].fields.where} annotation cites`,
    where: count(list) === 1 ? list[0].fields.quote : list[0].fields.title }),
  "untested": list => { const f = list[0].fields, lo = Math.min(...list.map(p => p.line)), hi = Math.max(...list.map(p => p.end || p.line));
    const conds = list.filter(p => p.fields.condition || p.fields.what).length, runs = list.filter(p => !p.fields.condition && !p.fields.what && !p.fields.mutants).reduce((k, p) => k + (p.end || p.line) - p.line + 1, 0);
    const mutants = list.reduce((k, p) => k + (p.fields.also || p.fields.mutants || 0), 0);
    // Short, to fit the side bar: the first count, like "21 lines untested". The other counts lead the grey words,
    // then where, and the tooltip has the full words.
    const parts = [runs && plural(runs, "line"), conds && plural(conds, "condition"), mutants && plural(mutants, "mutant")].filter(Boolean);
    return { what: `${parts[0]} untested`, where: [...parts.slice(1), `${f.file} ${lo === hi ? `line ${lo}` : `lines ${lo}–${hi}`}${f.inPr ? ` · ${f.inPr}` : ""}`].join(" · ") }; },
  "mutant": list => ({ what: "A mutant no test catches", where: `${list[0].fields.file} line ${list[0].fields.line}` }),
  "no-reason": list => { const f = list[0].fields; return { what: `${plural(f.n, "mutant")} ${f.n === 1 ? "has" : "have"} no reason`, where: `${f.lang} · ${f.title}` }; },
  "reach": list => ({ what: "Never runs its spec requirement's code", where: `${list[0].fields.where} · ${list[0].fields.test}` }),
  "reach-cant": list => ({ what: `${plural(count(list), "test annotation")} can't be checked`, where: list[0].fields.where }),
  "merge-conflicts": list => count(list) === 1 ? { what: "Merge conflicts", where: `${list[0].fields.pr} · with ${list[0].fields.base}` }
    : { what: `${count(list)} PRs have merge conflicts`, where: andList(list.map(p => p.fields.pr)) },
  "merge-checks": list => { const f = list[0].fields; return { what: f.n === 1 ? `Required check ${f.cancelled ? "cancelled" : "failed"}` : `${f.n} required checks ${f.cancelled === f.n ? "cancelled" : "failed"}`, where: `${f.pr} · ${f.name}` }; },
  // fields.files names at most 3; the facts have them all.
  "merge-overlap": list => { const f = list[0].fields, n = ((list[0].facts || []).find(x => x[0] === "Files both edit") || [, f.files])[1].length;
    return { what: n === 1 ? "Two PRs edit the same file" : `Two PRs edit the same ${n} files`, where: `${f.prs} · ${andList(f.files)}` }; },
  "merge-override": list => { const f = list[0].fields; return { what: "Old override line", where: `${f.pr} · names ${f.merged ? "merged" : "merged or closed"} ${andList(f.names)}` }; },
};
function labelOf(list, text) {
  const own = LABELS[list[0].kind];
  if (own) return own(list);
  const m = /^([^:“”]{1,60}): (.+)$/s.exec(text);
  return m ? { what: upperFirst(m[2]), where: m[1] } : { what: text, where: "" };
}
K.add({ problems: KINDS });
const KIND = K.problem;
const rankOf = id => K.problems.indexOf(K.problem[id]);
const shortOf = p => (KIND[p.kind].short || KIND[p.kind].text)(p.fields);
// A problem in the words of its PR's own row, which names the PR already: the kind's own words, else its words
// less the "<PR>: " they start with.
const ownOf = p => { const k = KIND[p.kind], t = shortOf(p), pre = `${p.fields.pr}: `;
  return k.own ? k.own(p.fields) : p.fields.pr && t.startsWith(pre) ? t.slice(pre.length) : t; };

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
  const byRepo = repo => links.prs.filter(p => p.repo === repo && p.state === "open");

  // What GitHub requires before a PR merges.
  for (const p of links.prs) {
    if (p.state !== "open") continue;
    const at = { thing: change, pr: p.id };
    const pr = p.name;
    if (p.draft) add({ ...at, kind: "draft", url: p.url, fields: { pr } });
    if (p.mergeableState === "dirty") add({ ...at, kind: "merge-conflicts", url: p.url, fields: { pr, base: p.base } });
    if (p.waitsOn) add({ ...at, kind: "merge-waits", url: `https://github.com/${p.waitsOn.repo}/pull/${p.waitsOn.n}`,
      fields: { pr, on: L.prName(p.waitsOn) }, facts: [["Waits on", `${p.waitsOn.repo}#${p.waitsOn.n} ${p.waitsOn.title || ""}`.trim()]] });
    // conflicted is the first PR below it in the stack with merge conflicts, however far down. When the PR it
    // merges after is in the change, that PR's own line says it, so one conflict is one thing to fix.
    const cf = p.waitsOn && p.waitsOn.conflicted;
    const inChange = x => links.prs.some(y => y.repo === x.repo && Number(y.n) === Number(x.n));
    // A PR of the change anywhere down the stack to the conflict says it on its own line instead.
    const chain = p.waitsOn && p.waitsOn.chain && p.waitsOn.chain.length ? p.waitsOn.chain : [p.waitsOn, cf].filter(Boolean);
    if (cf && !chain.some(inChange) && !inChange(cf)) {
      const depth = chain.length > 2 ? chain.length : 0;
      const via = depth || (Number(cf.n) === Number(p.waitsOn.n) && cf.repo === p.waitsOn.repo) ? "" : L.prName(p.waitsOn);
      // fixes names the PR whose branch a fix changes: the one with the conflicts, not this one.
      add({ ...at, kind: "merge-base-conflicts", url: `https://github.com/${cf.repo}/pull/${cf.n}`, fixes: { id: L.prId(cf), repo: cf.repo, n: cf.n, name: L.prName(cf) },
        fields: { pr, on: L.prName(cf), via, depth } });
    }
    if (p.wait && p.wait.never) add({ ...at, kind: "merge-noci", url: `${p.url}/checks`, fields: { pr, why: p.wait.never } });
    const ci = p.ci || {};
    if (ci.error) add({ ...at, kind: "unmeasured", url: `${p.url}/checks`, where: "checks",
      fields: { words: `Couldn't read ${pr}'s checks: ${C.whyOf(ci.error)}`, read: true, what: `${pr}'s checks`, why: C.whyOf(ci.error) } });
    const failed = (ci.required || []).filter(c => L.CHECK_FAILED.includes(c.conclusion) || L.CHECK_CANCELLED.includes(c.conclusion));
    const cancelled = failed.filter(c => L.CHECK_CANCELLED.includes(c.conclusion)).length;
    if (failed.length) add({ ...at, kind: "merge-checks", url: `${p.url}/checks`, fields: { pr, n: failed.length, name: failed[0].name, cancelled, on: failed.every(c => c.on) ? failed[0].on : "" },
      facts: [["Failed required checks", capped(failed.map(c => `${c.name} ${c.url || ""}`.trim()))]] });
    if (p.review === "REVIEW_REQUIRED") add({ ...at, kind: "merge-review", url: p.url, fields: { pr } });
    if (p.review === "CHANGES_REQUESTED") add({ ...at, kind: "merge-changes", url: p.url, fields: { pr } });
  }
  // Two open PRs of the change in one repository that edit the same files: whichever merges second conflicts.
  // A PR stacked on the other, whose base is the other's branch, holds the other's commits, so it doesn't.
  const stacked = (a, b) => [[a, b], [b, a]].some(([x, y]) => x.waitsOn && x.waitsOn.repo === y.repo && Number(x.waitsOn.n) === Number(y.n));
  const repos = [...new Set(links.prs.map(p => p.repo))];
  for (const repo of repos) {
    const open = byRepo(repo);
    for (let i = 0; i < open.length; i++) for (let j = i + 1; j < open.length; j++) {
      if (stacked(open[i], open[j])) continue;
      const mineA = new Set(links.files.filter(f => f.pr === open[i].id).map(f => f.path));
      const both = links.files.filter(f => f.pr === open[j].id && mineA.has(f.path)).map(f => f.path);
      // The line is about both PRs, so both PR rows show it (things.js lineModel reads prs).
      if (both.length) add({ thing: change, kind: "merge-overlap", pr: open[i].id, prs: [open[i].id, open[j].id], where: open[j].id, url: open[i].url,
        fields: { prs: `${open[i].name} and ${open[j].name}`, files: both.length > 3 ? [...both.slice(0, 3).map(fileName), `${both.length - 3} more files`] : both.map(fileName) },
        facts: [["Files both edit", both]] });
    }
  }
  if (links.stale.length) {
    const commons = links.prs[0];
    add({ thing: change, kind: "merge-override", pr: commons.id, url: commons.url,
      fields: { pr: commons.name, n: links.stale.length, merged: links.stale.every(s => s.merged), names: links.stale.map(s => L.prName(s)) },
      facts: [["PRs to take out", links.stale.map(s => `${s.repo}#${s.n}`)]] });
  }

  // A pair test that fails only when one language encrypts and another decrypts: the two languages disagree.
  // That failure is the pair's, so it is one line for the pair, and not a "fails in" line for each language.
  const mine = (t, lang) => t.added || links.edited.has(L.libraryId(t.lib, lang));
  const pairOnly = new Set();
  for (const t of links.tests) {
    const by = {};
    for (const i of t.inputs || []) for (const [k, v] of Object.entries(i.pairs || {})) {
      const [a, b] = k.split(">");
      if (a === b || !v[1]) continue;
      const x = by[k] ??= { a, b, fail: 0, runs: 0, inputs: [] };
      x.fail += v[1]; x.runs += v.reduce((n, c) => n + (c || 0), 0); x.inputs.push(i.name);
    }
    for (const x of Object.values(by)) {
      if (!mine(t, x.a) && !mine(t, x.b)) continue;
      add({ kind: "pair-fails", thing: { kind: "test", id: t.id }, where: `${x.a}>${x.b}`, langs: [x.a, x.b], lib: t.lib, file: t.path, line: t.line,
        fields: { test: testName(t), a: x.a, b: x.b, fail: x.fail, runs: x.runs },
        facts: [["Inputs that fail", capped(x.inputs)], ["Failure", cut(((t.results[x.b] || {}).message || (t.results[x.a] || {}).message || ""), 400)]] });
    }
    // A language whose every failing input fails only with another language, never with itself.
    for (const lang of Object.keys(t.results)) {
      const failing = (t.inputs || []).filter(i => (i.results[lang] || {}).fail);
      if (failing.length && failing.every(i => i.pairs && !(i.pairs[`${lang}>${lang}`] || [])[1]
        && Object.entries(i.pairs).some(([k, v]) => v[1] && k.split(">").includes(lang)))) pairOnly.add(`${t.id}|${lang}`);
    }
  }
  // A test that fails in a language: a test the change adds or edits, or any test of a language whose code it edits.
  for (const t of links.tests) for (const [lang, r] of Object.entries(t.results)) {
    if (r.state !== "fail" || lang === "commons" || !mine(t, lang) || pairOnly.has(`${t.id}|${lang}`)) continue;
    add({ kind: "fails", thing: { kind: "test", id: t.id }, where: lang, langs: [lang], lib: t.lib, file: t.path, line: t.line,
      fields: { test: testName(t), lang, ...(Number.isInteger(r.fail) && r.fail > 0 ? { fail: r.fail, runs: r.runs } : {}) }, facts: [["Failure", cut(r.message || "", 400)]] });
  }
  for (const t of links.tests) if (t.added && t.unitTest && t.results.commons && t.results.commons.state === "fail")
    add({ kind: "fails", thing: { kind: "test", id: t.id }, where: "commons", lib: t.lib, file: t.path, line: t.line, fields: { test: testName(t), lang: "its unit test" } });

  // A known bug that skips runs of the change's tests, or that the change declares and that skips none of them.
  for (const b of links.bugs) for (const lang of [...new Set([...Object.keys(b.langs), ...b.added.map(a => a.lang)])]) {
    const skips = bugSkips(links, b, lang, true);
    const added = b.added.find(a => a.lang === lang);
    if (!skips.length && !added) continue;
    add({ kind: "bug", thing: { kind: "bug", id: b.id }, where: lang, langs: [lang], lib: b.lib, pr: added && !skips.length ? added.pr : null,
      fields: { bug: b.id, name: bugName(b), langs: lang, what: skipsCount(skips), adds: !skips.length, pr: added ? L.short(added.pr) : "" },
      facts: [["Bug", b.description], ["Runs it skips", capped(skips.map(x => `${testName(x.test)}: ${x.k} of ${x.n}`))]] });
  }

  // Test annotations of the change's tests that quote words no report holds: they match no rule, so they count nowhere.
  // A test whose annotations all quote such words checks no rule: that is a thing to fix, below (quotesOnly).
  const lost = links.tests.filter(t => t.added && (t.unknownRules || []).length && !quotesOnly(t)), nLost = lost.reduce((n, t) => n + t.unknownRules.length, 0);
  if (lost.length) add({ kind: "unmeasured", thing: change, where: "unknown-rules", lib: lost[0].lib,
    // One test is named; more are listed in the line's facts.
    // One annotation says what it quotes, so the reader sees why it is no rule.
    fields: { words: nLost === 1 && (lost[0].unknownQuotes || [])[0] ? `${testName(lost[0])}: it quotes “${cut(quoteOf(lost[0].unknownQuotes[0]), 90)}”, which is no spec requirement, so it checks no spec requirement`
      : `${lost.length === 1 ? `${testName(lost[0])}: ${plural(nLost, "test annotation")}` : `${plural(nLost, "test annotation")} of ${lost.length} of the change's tests`} ${nLost === 1 ? "quotes" : "quote"} text that is no spec requirement, so ${nLost === 1 ? "it checks" : "they check"} no spec requirement` },
    facts: [["Tests", lost.map(t => `${testName(t)}: ${t.unknownRules.join(", ")}`)]] });

  // A test the change adds that runs in no language, and one that cites no rule.
  for (const t of links.tests) {
    if (!t.added || t.kind === "local" || t.unitTest || !testsDone(t.lib) || byContract(t)) continue;
    const rs = Object.entries(t.results);
    if (rs.length && !rs.some(([, r]) => r.ran)) {
      const by = {};
      for (const [l, r] of rs) (by[runWords(r)] ??= []).push(l);
      const how = Object.entries(by).map(([w, ls]) => `${w} in ${ls.length === rs.length && ls.length > 2 ? `all ${ls.length}` : andList(ls.sort())}`).join("; ");
      add({ kind: "no-run", thing: { kind: "test", id: t.id }, lib: t.lib, file: t.path, line: t.line, langs: rs.map(([l]) => l), fields: { test: testName(t), how } });
    }
  }
  for (const t of links.tests) if (citesNoRule(t) || quotesOnly(t))
    add({ kind: "no-rule", thing: { kind: "test", id: t.id }, lib: t.lib, file: t.path, line: t.line, fields: { test: testName(t), methods: t.methods,
      quote: !citesNoRule(t) ? cut(quoteOf(t.unknownQuotes[0] || ""), 90) + (t.unknownRules.length > 1 ? ` and ${plural(t.unknownRules.length - 1, "other text")}` : "") : "" } });

  // The rules the change touches: one no test cites, one no test runs, and each language that lacks its code or a
  // test that runs it.
  const decided = [];
  for (const r of links.rules) {
    if (!r.touched || !gapRule(r)) continue;
    const rule = { kind: "rule", id: r.id }, comp = get("component", r.component) || { title: r.component };
    const base = { quote: quoted(r), component: r.component, title: comp.title };
    // Which tests cite a rule is read from the test server run's sources, so it is known only once every run is done.
    const runsDone = Object.values(links.runs).every(x => x.state === "done");
    if (!r.tests.length && runsDone && !Object.keys(r.exceptions).length) add({ kind: "rule-no-test", thing: rule, fields: base });
    const tests = r.tests.map(id => get("test", id)).filter(Boolean);
    const ranIn = l => tests.some(t => t.kind === "local" ? (t.langs || []).includes(l) : ranHere(t.results[l]));
    const allLangs = [...new Set(links.codebases.filter(cb => cb.state === "done" && r.inReport.includes(cb.key)).flatMap(cb => cb.langs))];
    const nowhere = tests.length && tests.every(t => testsDone(t.lib)) && !allLangs.some(ranIn) && !tests.some(t => Object.values(t.results).some(x => x.ran));
    if (nowhere) add({ kind: "rule-no-run", thing: rule, fields: base });
    for (const cb of links.codebases) {
      // A report with no text for the rule's spec: no code annotation of it cites the rule's section, for a rule
      // that the change's tests cite.
      if (cb.state === "done" && !r.inReport.includes(cb.key) && ((r.sectionCode || {})[cb.key] || [null]).length === 0 && hasComponent(links, cb, r.component))
        add({ thing: rule, codebase: cb.key, langs: cb.langs, lib: cb.lib, where: cb.key, kind: "rule-no-cite", fields: { ...base, where: L.codebaseName(cb) } });
      if (cb.state !== "done" || r.exceptions[cb.key] || !r.inReport.includes(cb.key)) continue;
      const where = L.codebaseName(cb), f = { ...base, where };
      const at = { thing: rule, codebase: cb.key, langs: cb.langs, lib: cb.lib, where: cb.key };
      const has = hasComponent(links, cb, r.component);
      if (has && !r.code[cb.key]) add({ ...at, kind: "rule-no-cite", fields: f });
      if (!tests.length || nowhere || !testsDone(cb.lib) || cb.langs.some(ranIn)) continue;
      // A test that a known bug skips in these languages is the known bug's problem.
      const results = tests.flatMap(t => cb.langs.map(l => t.results[l]).filter(Boolean));
      if (results.some(x => x.bug)) continue;
      const unsupported = results.length && results.every(x => x.state === "unsupported");
      // Tests that a PR of the change marks unsupported in these languages are its decision. It is one even where
      // the component isn't found, like a library whose PR only turns the tests off: that is what turns them off.
      const decision = unsupported && declaredFor(links, tests, cb);
      if (decision) { decided.push({ ...decision, rule: r.id, codebase: cb.key, where }); continue; }
      if (!has) continue;
      add({ ...at, kind: unsupported ? "rule-unsupported" : "rule-not-run-here", fields: f,
        facts: [["Tests that cite it", tests.map(t => `${testName(t)}: ${resultWords(t, cb.langs)}`)]] });
    }
  }
  // One line per feature a PR of the change marks unsupported, for the rules whose tests that leaves untested.
  const byDecision = new Map();
  for (const d of decided) { const k = `${d.pr}|${d.feature}|${d.codebase}`; (byDecision.get(k) || byDecision.set(k, { ...d, rules: new Set() }).get(k)).rules.add(d.rule); }
  for (const d of byDecision.values()) add({ kind: "declared", thing: { kind: "pr", id: d.pr }, pr: d.pr, where: `${d.feature}|${d.codebase}`, url: (get("pr", d.pr) || {}).url || "",
    codebase: d.codebase, fields: { pr: L.short(d.pr), feature: d.feature, where: d.where, n: d.rules.size }, facts: [["Spec requirements", [...d.rules].map(id => quoted(get("rule", id)))]] });

  // A language whose annotations cite no rule of a component of the change. When they cite no rule of any of the
  // change's components and a PR edits that language's code, the new code cites no spec rule: one line per PR,
  // naming its edited files that no annotation of the language's report is in. Otherwise the component is an
  // old gap of that language.
  for (const cb of links.codebases) {
    if (cb.state !== "done" || !libSpecs(cb.lib).length) continue;
    const ours = links.components.filter(c => c.mine && libSpecs(cb.lib).includes(c.id.split("/")[0]) && hasComponent(links, cb, c.id));
    // A component whose spec the report holds annotations of but no text for: its annotations can't be matched to
    // its rules, which is not the same as having none.
    const textless = c => Object.entries(cb.textless || {}).find(([spec]) => L.specOf(spec) === c.id);
    // When the report names the sections its annotations cite, each rule's row says what its section has, and
    // the component's row says they match by section, so this isn't said here too.
    const bySection = c => Object.keys(cb.sections || {}).some(spec => L.specOf(spec) === c.id);
    for (const c of ours.filter(c => !c.readers.includes(cb.key) && textless(c) && !bySection(c))) add({ kind: "unmeasured", thing: { kind: "component", id: c.id }, where: `textless|${cb.key}|${c.id}`,
      codebase: cb.key, langs: cb.langs, lib: cb.lib, fields: { words: `${L.codebaseName(cb)}'s duvet report has no text for ${c.id.split("/").pop()}, so the ${plural(textless(c)[1], "annotation")} of ${c.title} it reads, in code and tests, match its sections, not its spec requirements` } });
    const unread = ours.filter(c => !c.readers.includes(cb.key) && !textless(c));
    if (!unread.length) continue;
    const annotated = new Set(links.rules.flatMap(r => [...(r.code[cb.key] || []), ...(r.local[cb.key] || []), ...(r.exceptions[cb.key] || [])].map(a => a.path)));
    const edits = links.prs.map(p => [p, links.files.filter(x => x.pr === p.id && x.kind === "library" && x.lib === cb.lib && cb.langs.includes(x.lang) && !annotated.has(x.path))])
      .filter(([, fs]) => fs.length);
    const where = L.codebaseName(cb);
    if (unread.length === ours.length && edits.length) {
      for (const [p, fs] of edits) add({ kind: "component-unread", thing: { kind: "pr", id: p.id }, codebase: cb.key, langs: cb.langs, lib: cb.lib, pr: p.id, where: cb.key,
        fields: { where, pr: p.name, files: fs.map(x => fileName(x.path)), titles: unread.map(c => c.title) },
        facts: [["Files", fs.map(x => x.path)], ["Components no annotation of it cites", unread.map(c => `${c.title} (${c.id})`)]] });
    } else for (const c of unread) add({ kind: "component-unread-old", thing: { kind: "component", id: c.id }, codebase: cb.key, langs: cb.langs, lib: cb.lib, where: cb.key,
      fields: { where, component: c.id, title: c.title } });
  }

  // What each language PR's CI found on the lines it adds or edits. A line names its PR when another PR of the
  // change is in the same repository, since the line's file alone doesn't say which.
  const inPr = f => links.prs.filter(p => p.repo === f.repo).length > 1 ? (L.get(links, "pr", f.pr) || {}).name || "" : "";
  for (const f of mergeAdjacent(links.findings.filter(f => f.kind === "line-not-run")))
    add({ kind: "untested", thing: { kind: "code", id: L.lineId(f.repo, f.file, f.line) }, where: `${f.line}-${f.end_line}`, langs: f.lang ? [f.lang] : [], lib: f.lib,
      pr: f.pr, file: f.file, line: f.line, end: f.end_line, fields: { file: fileName(f.file), lines: lines(f.line, f.end_line), inPr: inPr(f) } });
  // A line's mutants that no test reaches go on its branch's line, when it has one: one line per line of code.
  const unreached = links.findings.filter(f => f.kind === "mutant-not-covered");
  const mutantsOn = f => unreached.filter(m => m.pr === f.pr && m.file === f.file && m.line === f.line);
  const mutantCount = m => ((m.evidence || {}).mutants || []).length || 1;
  for (const f of links.findings.filter(f => f.kind === "branch-not-taken")) {
    const e = f.evidence || {}, ms = mutantsOn(f);
    add({ kind: "untested", thing: { kind: "code", id: L.lineId(f.repo, f.file, f.line) }, where: `branch ${f.line} ${e.condition || f.what}`, langs: f.lang ? [f.lang] : [], lib: f.lib,
      pr: f.pr, file: f.file, line: f.line, end: f.end_line || f.line, fields: { file: fileName(f.file), line: f.line, condition: e.condition || "", outcome: e.outcome || "", what: f.what,
        also: ms.reduce((n, m) => n + mutantCount(m), 0), inPr: inPr(f) } });
  }
  const branched = new Set(links.findings.filter(f => f.kind === "branch-not-taken").map(f => `${f.pr}|${f.file}|${f.line}`));
  for (const f of unreached.filter(f => !branched.has(`${f.pr}|${f.file}|${f.line}`)))
    add({ kind: "untested", thing: { kind: "code", id: L.lineId(f.repo, f.file, f.line) }, where: `mutants ${f.line}`, langs: f.lang ? [f.lang] : [], lib: f.lib,
      pr: f.pr, file: f.file, line: f.line, end: f.end_line || f.line, fields: { file: fileName(f.file), lines: lines(f.line, f.end_line), many: !!f.end_line && f.end_line > f.line, mutants: mutantCount(f), inPr: inPr(f) } });
  for (const f of links.findings.filter(f => f.kind === "mutant-survived")) {
    const y = (f.evidence || {}).mutant || {};
    add({ kind: "mutant", thing: { kind: "code", id: L.lineId(f.repo, f.file, f.line) }, where: `${f.line} ${y.description || f.what}`, langs: f.lang ? [f.lang] : [], lib: f.lib,
      pr: f.pr, file: f.file, line: f.line, end: f.end_line || f.line, fields: { change: y.description || f.what || "a change", file: fileName(f.file), line: f.line },
      facts: [["Why", (f.why || []).join(" ")]] });
  }

  // Mutants of the change's components that no test catches and that no reason in the mutation reasons file explains.
  // They are the change's to explain: its components' reasons file is where a reason goes.
  // The reasons file is in commons, so the line is the change's commons PR's to fix.
  const cmp = node ? require("../components/compare.js") : window.Compare;
  const reasonsPr = links.prs.find(p => p.repo === C.COMMONS_REPO && p.state === "open");
  for (const { comp, data } of cmp ? links.mutation || [] : []) for (const [key, r] of Object.entries((data || {}).mutation || {})) {
    const cell = cmp.noReasonCell(r) || {}, n = cell.n || 0, [lib, lang] = key.split("|");
    // It opens the mutation testing page of its library and language, which lists each mutant; the component's page
    // still lists it (fields.component).
    if (n) add({ kind: "no-reason", thing: { kind: "cell", id: `mutants|${lib}|${lang}` }, where: key, langs: [lang], lib, url: mutationUrl(links, comp), ...(reasonsPr ? { pr: reasonsPr.id } : {}),
      fields: { title: (get("component", comp.spec) || {}).title || comp.name || comp.id, lang, n, all: (cell.facts || {}).notCaught || 0, component: comp.spec || comp.id } });
  }

  // A test the change adds, or one of a language whose code it edits, that cites a rule but never runs its code,
  // or whose rule's code that language's coverage can't see.
  const seen = new Set();
  for (const x of links.reach) {
    if (x.verdict === "reached") continue;
    const t = links.tests.find(t => t.path === x.path && t.line <= x.line && x.line <= (t.end || t.line))
      || links.tests.find(t => t.kind === "local" && t.path === x.path && (t.annotations || []).includes(x.line));
    if (!(t && t.added) && !x.langs.some(l => links.edited.has(L.libraryId(x.lib, l)))) continue;
    const key = `${x.codebase}|${x.path}:${x.line}|${x.rule || x.quote}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const cb = get("codebase", x.codebase), where = cb ? L.codebaseName(cb) : x.codebase;
    const thing = t ? { kind: "test", id: t.id } : { kind: "code", id: L.lineId(x.repo, x.path, x.line) };
    const name = t ? testName(t) : `${fileName(x.path)} line ${x.line}`;
    if (x.verdict === "cant-check") add({ kind: "reach-cant", thing, where: key, codebase: x.codebase, langs: x.langs, lib: x.lib, file: x.path, line: x.line,
      fields: { test: name, where, quote: quoted(x), why: x.why, n: 1 }, facts: [["Spec requirement", quoted(x)], ["Code", (x.regions || []).map(r => `${r.path} lines ${(r.region || [r.line]).join("–")}`)]] });
    else add({ kind: "reach", thing, where: key, codebase: x.codebase, langs: x.langs, lib: x.lib,
      file: x.path, line: x.line, fields: { test: name, where, quote: quoted(x) } });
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
      fields: { pr: L.short(f.pr), what: f.what || f.title, whatKind: f.kind, option: f.kind === "api-option-new" ? e.option || "" : "", apis: e.name || e.api || "" } });
  }
  for (const f of links.findings.filter(f => f.kind === "conformance-documented")) {
    const e = f.evidence || {};
    // Findings written before pr_findings put the reason in evidence say it only in a "Reason: " line of why.
    const said = (f.why || []).find(w => /^Reason: /.test(w || ""));
    add({ kind: "review-smithy", thing: { kind: "code", id: L.lineId(f.repo, f.file, f.line || 1) }, where: e.id || f.what, langs: f.lang ? [f.lang] : [], lib: f.lib,
      pr: f.pr, file: f.file || null, line: f.line || 0, fields: { shape: shapeOf(e.id), what: f.what || f.title, reason: e.reason || (said ? said.slice(8) : "") } });
  }

  // What each language PR's CI checked and found nothing wrong with: its changed lines, or its mutants. A check
  // counts only when its results hold some of the lines the PR changes: coverage that counts none of them, or a
  // mutation run with no mutant on them, checked nothing, and that is a line under Not measured.
  for (const p of links.prs) {
    const read = p.checked || {};
    if (!p.findings || !Object.keys(read).length) continue;
    const mine = links.findings.filter(f => f.pr === p.id);
    const n = measuredOf(links, p);
    // The line gives its cause itself: a PR's tab and Ask Kiro show it without the line above it in view 1.
    const parts = [(read.lines || []).length && n.lines && !mine.some(f => f.kind === "line-not-run") && "every line it changes runs",
      (read.branches || []).length && n.branches && !mine.some(f => f.kind === "branch-not-taken") && "every branch is taken",
      (read.mutation || []).length && n.mutants && !mine.some(f => /^mutant/.test(f.kind)) && "no mutant survives"].filter(Boolean);
    if (parts.length) add({ kind: "checked", thing: { kind: "pr", id: p.id }, pr: p.id, url: `${p.url}/checks`, fields: { pr: p.name, parts } });
    if (n.changed && n.lines === 0 && (read.lines || []).length) add({ kind: "unmeasured", thing: { kind: "pr", id: p.id }, pr: p.id, where: "blind", url: `${p.url}/checks`, lib: n.lib,
      fields: { blindPr: p.name, changed: n.changed, blind: n.blind || "" } });
  }

  // What wasn't measured.
  for (const u of links.unmeasured) add({ kind: "unmeasured", thing: { kind: "unmeasured", id: u.id }, where: u.id, lib: u.lib, pr: u.pr || null, url: u.url,
    langs: u.lang ? u.lang.split(", ") : [], fields: { words: unmeasuredWords(u, links), read: u.kind === "read", feeds: u.feeds || "", raw: u.raw || "",
      what: u.what || "", why: u.rate || u.none ? u.why || "" : C.whyOf(u.why || ""),
      noLines: u.kind === "lines" && u.state === "none" ? `lines|${u.lib}` : "" } });

  // The problems of the kinds added to the registry after these.
  for (const k of K.problems) if (k.find) for (const p of k.find(links) || []) add({ ...p, kind: k.id });

  for (const p of out) p.group = groupOf(p, links);
  return out.sort((a, b) => rankOf(a.kind) - rankOf(b.kind) || a.text.localeCompare(b.text));
}
// What a PR's own CI measured of the library lines it changes: {lines, branches, mutants, changed, lib, blind}.
// pr-findings counts lines, branches and mutants itself. An older pr-findings counts only lines: the changed
// lines the commons run's coverage counts. changed is how many lines of library code it changes, not counting
// comments and blank lines, and blind why its coverage can't see code, if it says.
function measuredOf(links, p) {
  const files = links.files.filter(f => f.pr === p.id && f.kind === "library" && (f.code || []).length);
  const changed = files.reduce((n, f) => n + f.code.length, 0);
  const lib = (files[0] || {}).lib || null;
  const blind = files.map(f => (C.implementationOf(f.lib, f.lang) || {}).coverageBlind).find(Boolean) || "";
  if (p.measured) return { ...p.measured, changed, lib, blind };
  // The commons run's coverage says nothing of a PR that run didn't build: what its own CI counted is unknown.
  if (links.unmeasured.some(u => u.kind === "unbuilt" && u.pr === p.id)) return { lines: null, branches: 0, mutants: 0, changed, lib, blind };
  const counted = files.reduce((n, f) => { const c = ((links.counted || {})[f.lang] || {})[`${f.repo}|${f.path}`]; return n + (c ? f.code.filter(l => c.includes(l)).length : 0); }, 0);
  return { lines: counted, branches: 0, mutants: 0, changed, lib, blind };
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
// Whether the change edits a language's code of a component: it edits that language's library code, in a file
// where its annotations cite one of the component's rules.
function editsComponent(links, cb, component) {
  if (!cb || !cb.langs.some(l => links.edited.has(L.libraryId(cb.lib, l)))) return false;
  const c = L.get(links, "component", component);
  const changed = new Set(links.files.filter(f => f.repo === cb.repo && f.kind === "library").map(f => f.path));
  // For a report with no text for the spec, its annotations by section stand in for them.
  return !!c && c.rules.some(id => { const r = L.get(links, "rule", id) || { code: {} };
    return [...(r.code[cb.key] || []), ...((r.sectionCode || {})[cb.key] || [])].some(a => changed.has(a.path)); });
}
// The runs of tests that known bug b skips in lang: [{test, k, n}], k of the test's n runs there. Only the
// tests the change adds or edits, with added.
function bugSkips(links, b, lang, added = false) {
  return (b.langs[lang] || []).map(id => L.get(links, "test", id)).filter(t => t && (!added || t.added) && t.results[lang])
    .map(t => ({ test: t, k: (t.results[lang].bugRuns || {})[b.id] || 0, n: t.results[lang].runs || 0 })).filter(x => x.k);
}
// What a known bug skips, in words: "all 4 runs of CmcModelTest, and 6 of 375 runs of CmcTransitionTest".
// A test is named whole: a name cut mid-phrase drops what the test checks.
// Two tests or fewer are named; more are counted.
const shortName = t => t.methods > 1 ? t.cls : testName(t);
// What a known bug skips, short, for a line of view 1: one test is named; more are counted, like "4 runs of 2 new
// tests". The bug's tab names each.
function skipsCount(skips) {
  if (skips.length === 1) { const { k, n } = skips[0]; return k === n && n === 1 ? "1 test" : `${k === n ? `all ${n} runs` : `${k} of ${n} runs`} of 1 test`; }
  const k = skips.reduce((n, x) => n + x.k, 0), all = skips.every(x => x.k === x.n);
  return `${all ? "all " : ""}${plural(k, "run")} of ${skips.length} new tests`;
}
function skipsWords(skips, noun = "test") {
  // Two tests of one class name it once, with the first: "… of AwsKmsKeyringTest: a … and 2 of 5 runs of b".
  const first = new Map();
  for (const x of skips) if (!first.has(x.test.cls)) first.set(x.test.cls, x);
  const shortTest = t => skips.filter(x => x.test.cls === t.cls).length > 1
    ? (first.get(t.cls).test === t ? testName(t) : String(t.name).replace(/^\[[^\]]*\]\s*/, "")) : shortName(t);
  // A test that runs once is skipped whole, so its name says it.
  const runsOf = x => x.k === x.n ? (x.n === 1 ? shortTest(x.test) : `all ${x.n} runs of ${shortTest(x.test)}`) : `${x.k} of ${x.n} runs of ${shortTest(x.test)}`;
  if (skips.length <= 2) return andList(skips.map(runsOf));
  const whole = skips.filter(x => x.k === x.n), part = skips.filter(x => x.k !== x.n);
  return andList([whole.length && `all runs of ${plural(whole.length, noun)}`,
    ...(part.length <= 2 ? part.map(runsOf) : [`${part.reduce((n, x) => n + x.k, 0)} of ${part.reduce((n, x) => n + x.n, 0)} runs of ${plural(part.length, `other ${noun}`)}`])].filter(Boolean));
}
// The PR of the change, and the feature, that makes tests unsupported in a codebase's languages, when every
// one of those tests has a feature that a PR of the change marks unsupported there: {pr, feature} or null.
function declaredFor(links, tests, cb) {
  const ds = (links.declared || []).filter(d => d.lib === cb.lib && cb.langs.includes(d.lang));
  const hit = ds.find(d => tests.every(t => (t.features || []).includes(d.feature) || ds.some(e => (t.features || []).includes(e.feature))) && tests.some(t => (t.features || []).includes(d.feature)));
  return hit ? { pr: hit.pr, feature: hit.feature } : null;
}
// The spec folders of a library, like ["framework"] for the MPL.
const libSpecs = lib => ((node ? require("../checks.js") : window.Checks).LIBRARY[lib] || {}).specs || [];

// The Mutation testing page of a component, for the change, at its "No reason yet" row.
const mutationUrl = (links, comp) => `https://aws.github.io/aws-crypto-tools-commons/index.html?${new URLSearchParams({ pr: links.source, component: comp.spec || comp.id || "", reason: "No reason yet" })}#mutation`;

// The shape a Smithy conformance id names, in words: "ns#Shape" is `Shape`, "kind:ns#*$member" is the `member`
// member of every shape, and "kind:ns#CreateXInput$member*" is the `member` input of `CreateX`. The `*` after a
// member names its members too, which the words leave out.
function shapeOf(id) {
  const [shape, raw] = String(id || "?").split("#").pop().split("$"), member = raw && raw.replace(/\*+$/, "");
  if (!member) return `\`${shape}\``;
  if (shape === "*") return `the \`${member}\` member of every shape`;
  const op = shape.match(/^(\w+)Input$/);
  return op ? `the \`${member}\` input of \`${op[1]}\`` : `the \`${member}\` member of \`${shape}\``;
}
// What a note of links.js says wasn't measured, in a line.
function unmeasuredWords(u, links) {
  const pr = u.pr ? L.short(u.pr) : "";
  const state = u.state === "ci" ? "CI is still running" : u.state === "err" ? `couldn't read it: ${cut(u.why, 80)}` : u.why || "none yet";
  return {
    tests: `${u.lib} test server results: ${state}`,
    fuzz: `${u.lib} fuzz results: ${state}`,
    duvet: u.state === "none" && !u.why ? `${u.lib} ${u.lang} has no duvet report` : `${u.lib} ${u.lang} duvet report: ${state}`,
    findings: `${pr}: lines no test runs, branches and mutants are not measured: ${u.state === "ci" ? "CI is still running" : u.why}`,
    lines: `${u.lib} ${u.lang}: which lines each test runs is not measured: ${u.why}`,
    unbuilt: `${pr} isn't in the commons test server run: ${u.why}`,
    // A rate limit that kept the last read says so in its own words: what was read when, and when it resets.
    read: u.rate ? u.why : u.none ? `${u.what}: ${u.why}` : `Couldn't read ${u.what}: ${cut(C.whyOf(u.why), 160)}${u.feeds === "views" ? "; the lines each test runs aren't shown" : ""}`,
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
  if (g === "by code") return editsComponent(links, L.get(links, "codebase", p.codebase), p.fields.component) ? "new" : "old";
  if (g !== "by language") return g;
  return p.langs.length && p.lib && !p.langs.some(l => links.edited.has(L.libraryId(p.lib, l))) ? "existing" : "new";
}
// The groups that have problems, in order: [{id, name, counts, problems}]. The state group is the first line's
// grey line (stateOf), so it isn't one of them.
const groupsOf = problems => GROUPS.filter(g => !g.line).map(g => ({ ...g, problems: problems.filter(p => p.group === g.id) })).filter(g => g.problems.length);
// The PR's state in one grey line, like "Draft · needs a review · merges after commons#124", or "" when it has none.
// A change of one open PR says it in the state's short words; a change of several names the PRs.
function stateOf(problems, links) {
  const mine = problems.filter(p => p.group === "state").sort((a, b) => rankOf(a.kind) - rankOf(b.kind));
  if (!mine.length) return "";
  const open = links.prs.filter(p => p.state === "open");
  if (open.length === 1) return mine.map(p => KIND[p.kind].state(p.fields)).join(" · ");
  return linesOf(mine, links).map(l => l.text).join(" · ");
}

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
    // A problem whose kind merges by no key, like a review that asks for changes, is a line of its own words.
    x.text = many || (m && m.words && m.by(p)) ? m.words(x.problems, links) : p.text;
    // A line of several problems opens the list of them (things.js's line kind).
    x.id = many ? `${p.kind}|${m.by(p)}` : p.id;
    x.thing = many ? (m.thing ? m.thing(x.problems, links) : { kind: "line", id: x.id }) : p.thing;
    x.url = many ? "" : p.url;
    x.severity = KIND[p.kind].severity;
    x.kind = p.kind;
    x.langs = [...new Set(x.problems.flatMap(q => q.langs))];
    const l = labelOf(x.problems, x.text);
    x.label = l.what; x.where = l.where;
  }
  // A thing to fix (❌) comes before the things to look at in its group, so none hides under known bugs. The sort is
  // stable, so the kinds' own order holds within each.
  out.sort((a, b) => (a.severity !== "bad") - (b.severity !== "bad"));
  // A cause, the field its kind names (cause), is said once, on the first line it is for; a later line is drawn
  // again with it blank. full keeps the whole line, for Ask Kiro, which shows one line with nothing above it.
  const causes = new Set();
  for (const x of out) {
    x.full = x.text;
    const p = x.problems[0], k = KIND[p.kind], why = k.cause && p.fields[k.cause];
    if (!why) continue;
    if (!causes.has(why)) { causes.add(why); continue; }
    const bare = x.problems.map(q => ({ ...q, fields: { ...q.fields, [k.cause]: "" } }));
    x.text = x.problems.length > 1 || (k.merge && k.merge.words && k.merge.by(p)) ? k.merge.words(bare, links) : k.text(bare[0].fields);
  }
  return out;
}

// The old gaps of the change's components: rules the change doesn't touch that no test cites or that a
// language's annotations don't cite, and the rules it touches whose gap is in a language's code that the
// change doesn't edit (problems grouped "old"). One line per component, which opens its view.
// -> [{id, text, thing, component}]
function oldGapsOf(links, problems = []) {
  const out = [];
  for (const c of links.components) {
    if (!c.mine) continue;
    const old = c.rules.map(id => L.get(links, "rule", id)).filter(r => r && !r.touched && gapRule(r));
    const noTest = old.filter(r => !r.tests.length && !Object.keys(r.exceptions).length).length;
    const mine = problems.filter(p => p.group === "old" && p.fields.component === c.id);
    // Each language's rules that no annotation cites, old or touched, then its other kinds of old gap.
    const byCodebase = new Map();
    const count = (cb, words, n) => { if (!n) return; const m = byCodebase.get(cb.key) || byCodebase.set(cb.key, new Map()).get(cb.key); m.set(words, (m.get(words) || 0) + n); };
    for (const cb of links.codebases.filter(cb => cb.state === "done" && c.readers.includes(cb.key) && hasComponent(links, cb, c.id)))
      count(cb, KIND["rule-no-cite"].old({ where: L.codebaseName(cb) }), old.filter(r => r.inReport.includes(cb.key) && !r.code[cb.key] && !r.exceptions[cb.key]).length);
    // A kind whose old words are about the whole component, like "no rust annotation cites any of its rules", has no count.
    const whole = [];
    for (const p of mine) { const cb = L.get(links, "codebase", p.codebase); if (!cb) continue;
      const words = KIND[p.kind].old({ where: L.codebaseName(cb) });
      if (KIND[p.kind].whole) { if (!whole.includes(words)) whole.push(words); } else count(cb, words, 1); }
    const parts = [noTest && `${plural(noTest, "old spec requirement")} no test cites`];
    for (const m of byCodebase.values()) for (const [words, n] of m) parts.push(`${plural(n, "spec requirement")} ${words}`);
    parts.push(...whole);
    if (parts.filter(Boolean).length) out.push({ id: `old|${c.id}`, text: `${c.title}: ${parts.filter(Boolean).join(", ")}`, thing: { kind: "component", id: c.id }, component: c.id, old: true });
  }
  return out;
}

// The change's first line, from the lines the view shows: how many things there are to fix, or nothing to fix.
// state is the PRs' state (stateOf), for the PR list page. note is which PRs CI is still running on. What isn't measured is in
// its own group, never in the first line. words is the line without "Not ready: ", for the PR list page's title; fix
// is how many things there are to fix.
// Acknowledge: the reader says a line of view 1 is seen and OK, and it leaves the things to fix. acks is what was
// saved, {line id: fingerprint}. A line's fingerprint is its words and the head commit of each PR it is about, so a
// new count, a new commit or other tests or lines make it come back, with changed set. A line GitHub enforces
// (blocks) can't be acknowledged: GitHub would still block the merge.
const NOT_ACKED = new Set(["state", "checked", "acked"]);
const ackable = kind => !!KIND[kind] && !KIND[kind].blocks && KIND[kind].severity !== "ok";
const fingerprintOf = (x, links) => [x.full || x.text, ...[...new Set(x.problems.flatMap(p => p.prs || (p.pr ? [p.pr] : [])))].sort()
  .map(id => `${id}@${(links.prs.find(p => p.id === id) || {}).sha || ""}`)].join("\n");
// The lines of problems, group by group, as view 1 draws them: their ids are the ones the reader acknowledges.
const ackLines = (problems, links) => GROUPS.filter(g => !NOT_ACKED.has(g.id)).flatMap(g => linesOf(problems.filter(p => p.group === g.id), links));
// What to save to acknowledge the lines ids names: {id: fingerprint}, only of lines that can be acknowledged.
function ackOf(problems, links, ids) {
  return Object.fromEntries(ackLines(problems, links).filter(x => ids.includes(x.id) && ackable(x.kind)).map(x => [x.id, fingerprintOf(x, links)]));
}
// The problems with the acknowledged lines moved to the Acknowledged group (acked, from is the group it left), and
// the lines whose facts changed since marked changed.
function acknowledge(problems, links, acks = {}) {
  if (!acks || !Object.keys(acks).length) return problems;
  const to = new Map();
  for (const x of ackLines(problems, links)) {
    if (!(x.id in acks) || !ackable(x.kind)) continue;
    const same = acks[x.id] === fingerprintOf(x, links);
    for (const p of x.problems) to.set(p, same ? { group: "acked", from: p.group, ackId: x.id } : { ackChanged: true });
  }
  return problems.map(p => to.has(p) ? { ...p, ...to.get(p) } : p);
}

// The lines of view 1 that a finding f of Kiro's review of the PR pr (links.js's PR id) is about: their ids, so
// acknowledging either one acknowledges both. problems are as found, before acknowledge. A line is the same thing
// as the finding when one of its problems is on lines the finding cites in the same repository's file, or is a
// known bug the finding names by its id, in its words or on the lines it cites. linesAt(path) answers that file's
// lines at the PR's head, or null.
function sameAs(problems, links, pr, f, linesAt = () => null) {
  const q = links.prs.find(p => p.id === pr);
  if (!q || !f) return [];
  const where = (f.where || []).filter(w => w && w.path);
  const text = [f.title, f.why, f.fix, f.say, f.src, ...where.flatMap(w => (linesAt(w.path) || []).slice(w.from - 1, w.to))].join("\n");
  const names = id => new RegExp(`(^|[^\\w-])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\w-])`).test(text);
  // The repository, file and lines a problem is on: a test's whole method, else the problem's own lines.
  const placeOf = p => {
    const t = p.thing && p.thing.kind === "test" ? L.get(links, "test", p.thing.id) : null;
    if (t && t.path) return { repo: t.repo || q.repo, path: t.path, from: t.line, to: t.end || t.line };
    if (!p.file || !p.line) return null;
    const own = p.pr && links.prs.find(x => x.id === p.pr);
    return { repo: own ? own.repo : q.repo, path: p.file, from: p.line, to: p.end || p.line };
  };
  const on = p => { const at = placeOf(p); return !!at && at.repo === q.repo && where.some(w => w.path === at.path && w.from <= at.to && w.to >= at.from); };
  const same = p => p.kind === "bug" ? names(p.thing.id) : on(p);
  return ackLines(problems, links).filter(x => ackable(x.kind) && x.problems.some(same)).map(x => x.id);
}

function wordsOf(problems, links) {
  const groups = groupsOf(problems);
  // Only a ❌ line is a thing to fix. A ⚠ line, like "8 new tests cite no rule", needs a look: it is listed with
  // the others, and the first line counts it apart.
  const counted = groups.filter(g => g.counts).map(g => ({ g, lines: linesOf(g.problems, links) }));
  const lines = counted.flatMap(c => c.lines);
  const fix = lines.filter(l => l.severity === "bad").length, look = lines.length - fix;
  // The ⚠ rows the look count is of are in one group most often, which it names, so the reader finds them among
  // the ⚠ rows of the groups that aren't counted: "4 things to look at, found in existing code".
  const lookIn = counted.filter(c => c.lines.some(l => l.severity !== "bad"));
  const lookWords = look ? `${plural(look, "thing")} to look at${lookIn.length === 1 ? `, ${lowerFirst(lookIn[0].g.name)}` : ""}` : "";
  const looks = lookWords ? `; ${lookWords}` : "";
  // The acknowledged lines are counted apart: "2 things to fix · 3 acknowledged".
  const acked = linesOf(problems.filter(p => p.group === "acked"), links).length, ack = acked ? ` · ${acked} acknowledged` : "";
  // A read that failed makes every count a floor, so the first line says what couldn't be read, and why.
  const unread = problems.filter(p => p.kind === "unmeasured" && p.fields.read && p.fields.feeds !== "views");
  const running = links.prs.filter(p => p.state === "open" && ((p.wait && !p.wait.done && !p.wait.never) || (p.ci && p.ci.running))).map(p => p.name);
  const state = stateOf(problems, links);
  // note is what Kiro's change tab says under the first line: the PR list page says the PRs' states.
  const note = running.length ? `CI is still running on ${andList(running)}` : "";
  // A rate limit that kept the last read: its counts are that read's, and the line says when it was.
  const kept = links.unmeasured.find(u => u.kind === "read" && u.rate);
  if (kept) { const head = fix ? `${plural(fix, "thing")} to fix when last read` : "Nothing to fix when last read";
    return { ready: false, words: `${head}${ack}`, fix, state, note: kept.why, head, also: acked ? [`${acked} acknowledged`] : [] }; }
  // The read that failed, in words: "the MPL test sources, because GitHub had an error (502); try again".
  const failedRead = p => p.fields.what ? `${p.fields.what}${p.fields.why ? `, because ${p.fields.why}` : ""}` : p.text;
  const reads = !unread.length ? "" : `${plural(unread.length, "thing")} couldn't be read: ${unread.length > 1 ? "like " : ""}${failedRead(unread[0])}`;
  // also holds the parts after the first, so a page can lay them out without splitting text.
  const ackWord = acked ? `${acked} acknowledged` : "";
  // While checks are still read, the line says what it has so far and how much is left, never that it is ready.
  if (links.reading) {
    const still = `still reading ${plural(links.reading.left, "check")}`;
    // With nothing found yet the line says what it reads, since "Nothing to fix" could be untrue for a while.
    const head = fix ? `${fix} to fix` : `Reading ${plural(Math.max(1, links.prs.filter(p => p.state === "open").length), "PR")}`;
    return { ready: false, reading: true, words: [head, lookWords, unread.length && reads, ackWord, still].filter(Boolean).join(" · "), fix, state, note, head,
      also: [lookWords, unread.length && reads, ackWord, still].filter(Boolean) };
  }
  if (fix) return { ready: false, words: `${plural(fix, "thing")} to fix${looks}${unread.length ? `; ${reads}` : ""}${ack}`, fix, state, note, also: [lookWords, reads, ackWord].filter(Boolean) };
  if (unread.length) return { ready: false, words: `Nothing to fix in what was read; ${reads}${ack}`, state, note, head: "Nothing to fix in what was read", also: [reads, ackWord].filter(Boolean) };
  return { ready: true, running: running.length > 0, words: `${running.length ? "Nothing to fix so far" : "Nothing to fix"}${looks}${ack}`, state, note,
    head: running.length ? "Nothing to fix so far" : "Nothing to fix", also: [lookWords, ackWord].filter(Boolean) };
}

// The change's first line: "Not ready: " and the words, when there are things to fix. head is its first part and
// also the rest, as wordsOf says them.
function verdictOf(problems, links) {
  const { words, fix, head, also = [], ...v } = wordsOf(problems, links);
  const not = v.reading ? "Not ready so far" : "Not ready";
  return { ...v, text: fix ? `${not}: ${words}` : words, head: fix ? `${not}: ${head || `${plural(fix, "thing")} to fix`}` : head || words, also };
}

const api = { labelOf, spaced, shapeOf, ackable, ackOf, ackLines, acknowledge, sameAs, fingerprintOf, ranHere, hasComponent, editsComponent, bugSkips, skipsWords, skipsCount, declaredFor, runWords, unmeasuredWords, byContract, citesNoRule, quotesOnly, KINDS: K.problems, KIND, GROUPS, problemsOf, groupOf, groupsOf, stateOf, linesOf, oldGapsOf, gapRule, wordsOf, verdictOf, shortOf, ownOf, mergeAdjacent, testName, resultWords, quoteOf, cut, plural, andList, STATE_WORDS };
if (node) module.exports = api;
else window.ChangeProblems = api;
})();
