// Kiro's review of one PR (kiroreview.js): each check of Kiro's JSON, the one ask again, the questions, the map's
// layout, where a comment goes, and the review that Post sends. Each check test changes one thing in a review that
// passes, so it fails when that check is gone.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const R = require("./kiroreview.js");

const lines = n => Array.from({ length: n }, (_, i) => `line ${i + 1}`);
const FILES = { "wf/run.yml": lines(40), "test/A.java": lines(80), "src/Main.java": lines(300), "other/Old.java": lines(20) };
const textOf = p => FILES[p] || null;
const facts = () => R.factsOf({ repo: "o/r", n: 7, title: "Add the servers", sha: "abc1234def", author: "someone",
  files: [{ path: "wf/run.yml", status: "modified", patch: "@@ -1,3 +3,20 @@\n x" }, { path: "test/A.java", status: "added", patch: "@@ -0,0 +1,71 @@\n+x" },
    { path: "src/Main.java", status: "modified", patch: "@@ -170,4 +171,8 @@\n x" }] }, { viewer: "me" });
const good = () => ({
  verdict: "No blockers.", summary: "Adds two servers.",
  parts: [{ id: "wf", kind: "changed", name: "Workflow", sub: "wf", paths: ["wf/run.yml"] }, { id: "t", kind: "changed", name: "Test", sub: "test", paths: ["test/A.java"] },
    { id: "m", kind: "changed", name: "Main", sub: "src", paths: ["src/Main.java"] }, { id: "s1", kind: "affected", type: "server", name: "Server one" },
    { id: "s2", kind: "affected", type: "server", name: "Server two" }, { id: "ci", kind: "proof", name: "CI run" }],
  links: [{ from: "wf", to: "s1", verb: "picks code" }, { from: "wf", to: "s2", verb: "picks code" }, { from: "t", to: "m", verb: "tests" }, { from: "s1", to: "ci", verb: "ran in" }],
  findings: [
    { id: "F1", sev: "should", title: "The new test passes even if both servers share a folder", on: ["t>m"], where: [{ path: "test/A.java", from: 64, to: 69 }],
      why: "It only checks that two objects differ.", fix: "Assert the folder.", say: "This only checks two objects differ.",
      suggestion: { path: "test/A.java", from: 64, to: 69, lines: ["a", "b"] } },
    { id: "F2", sev: "nit", pre: true, title: "A comment names the wrong repo", on: ["wf"], where: [{ path: "other/Old.java", from: 3, to: 4 }], why: "It was wrong before.", say: "Not from this PR." },
    { id: "A1", sev: "answered", title: "CI ran both servers", on: ["ci"], where: [], why: "The run has both.", src: "From CI: the round trip report." }],
  questions: [] });
const check = j => R.checkOf(j, facts(), textOf);

test("a review that passes every check keeps its findings, map and suggestion", () => {
  const r = check(good());
  assert.deepStrictEqual(r.failures, []);
  assert.deepStrictEqual(r.review.findings.map(f => f.id), ["F1", "F2", "A1"]);
  assert.ok(r.review.mapChecked);
  assert.strictEqual(r.review.links.length, 4);
  assert.ok(r.review.findings[0].suggestion);
});

// One change each to a passing review, the failure it must give, and whether the finding (or only its suggestion) goes.
const CASES = [
  ["a cited path that isn't at the head", j => { j.findings[0].where[0].path = "test/Gone.java"; }, /isn't in the PR or its repo/],
  ["a cited line past the file's end", j => { j.findings[1].where[0] = { path: "other/Old.java", from: 19, to: 25 }; }, /has 20 lines at the head/],
  ["a finding that cites no lines", j => { j.findings[1].where = []; }, /cites no lines/],
  ["a severity not in the list", j => { j.findings[1].sev = "major"; }, /isn't one of/],
  ["a title over 12 words", j => { j.findings[1].title = "one two three four five six seven eight nine ten eleven twelve thirteen"; }, /1 to 12 words/],
  ["a title with the code's own names", j => { j.findings[1].title = "The storm-hit-waited case of CmcStatefulTest"; }, /names a reader doesn't know/],
  ["an answered finding with no source", j => { delete j.findings[2].src; }, /must say in src/],
  ["on naming a part that doesn't exist", j => { j.findings[1].on = ["nope"]; }, /there is no part nope/],
  ["a pre finding on lines of a new file", j => { j.findings[1].where = [{ path: "test/A.java", from: 24, to: 28 }]; }, /cites lines this PR adds/],
];
for (const [name, change, want] of CASES) test(`the checks drop ${name}`, () => {
  const j = good(); change(j);
  const r = check(j);
  assert.ok(r.failures.some(f => want.test(f)), r.failures.join("\n"));
  assert.strictEqual(r.review.dropped.length, 1);
  assert.strictEqual(r.review.findings.length, 2);
});

// A finding with a code fix on lines in the diff needs a suggestion, or a reason it has none; lines outside the diff
// and questions need neither. The finding stays either way.
test("a should fix on lines in the diff with no suggestion and no reason asks again, and stays", () => {
  const j = good(); delete j.findings[0].suggestion;
  const r = check(j), f = r.review.findings.find(x => x.id === "F1");
  assert.ok(r.failures.some(x => /F1: its comment goes on lines in the diff, so give a suggestion/.test(x)), r.failures.join("\n"));
  assert.ok(f);
});
test("a finding whose fix isn't a change to its lines keeps the reason it has no suggestion", () => {
  const j = good(); delete j.findings[0].suggestion; j.findings[0].nosuggestion = "the fix is a new test";
  const r = check(j);
  assert.deepStrictEqual(r.failures, []);
  assert.strictEqual(r.review.findings.find(x => x.id === "F1").nosuggestion, "the fix is a new test");
});
test("a finding outside the diff needs no suggestion", () => {
  const j = good(); delete j.findings[0].suggestion; j.findings[0].where[0] = { path: "test/A.java", from: 75, to: 76 };
  assert.deepStrictEqual(check(j).failures, []);
});
test("the prompt asks for a suggestion on every finding with a code fix in the diff", () => {
  const p = R.promptOf(facts());
  assert.match(p, /Give one for every block, should or nit finding whose first where is inside a diff hunk/);
  assert.match(p, /"nosuggestion"/);
});

const SUGGESTIONS = [
  ["covers other lines than its comment's", j => { j.findings[0].suggestion.to = 68; }, /exactly the lines of its first where/],
  ["sits outside the diff", j => { j.findings[0].where[0] = { path: "test/A.java", from: 75, to: 76 }; j.findings[0].suggestion = { path: "test/A.java", from: 75, to: 76, lines: ["x"] }; }, /outside the diff/],
  ["changes nothing", j => { j.findings[0].suggestion.lines = lines(69).slice(63); }, /changes nothing/],
  // Round 46-4: #125's suggestion ended on a line whose statement went on into the next, and broke the page's script.
  ["ends where the next line goes on from it", () => {}, /ends inside a statement: line 70 goes on from line 69/, { 70: "    .then(() => draw());" }],
  ["starts on a line that goes on from the one before", () => {}, /starts inside a statement: line 64 goes on from line 63/, { 64: "  && ready" }],
  ["opens a bracket it doesn't close", j => { j.findings[0].suggestion.lines = ["if (a) {", "b"]; }, /brackets don't open and close/],
];
for (const [name, change, want, head = {}] of SUGGESTIONS) test(`a suggestion that ${name} is dropped, and its finding kept`, () => {
  const j = good(); change(j);
  const file = FILES["test/A.java"], t = [...file];
  for (const [n, l] of Object.entries(head)) t[n - 1] = l;
  FILES["test/A.java"] = t;
  try {
    const r = check(j), f = r.review.findings.find(x => x.id === "F1");
    assert.ok(r.failures.some(x => want.test(x)), r.failures.join("\n"));
    assert.ok(f);
    assert.strictEqual(f.suggestion, null);
  } finally { FILES["test/A.java"] = file; }
});

const MAPS = [
  ["leaves a changed file out of every part", j => { j.parts[2].paths = []; }, /src\/Main.java is in 0 changed parts/],
  ["puts a changed file in two parts", j => { j.parts[1].paths.push("src/Main.java"); }, /src\/Main.java is in 2 changed parts/],
  ["links a part that doesn't exist", j => { j.links[0].to = "s9"; }, /names a part that doesn't exist/],
  ["uses a verb not in the list", j => { j.links[0].verb = "feeds"; }, /isn't in the list/],
  ["holds a file the PR doesn't change", j => { j.parts[0].paths.push("src/Other.java"); }, /holds src\/Other.java, which the PR doesn't change/],
];
for (const [name, change, want] of MAPS) test(`a map that ${name} fails, and the map becomes the files by folder with no links`, () => {
  const j = good(); change(j);
  const r = check(j);
  assert.ok(r.failures.some(x => want.test(x)), r.failures.join("\n"));
  assert.strictEqual(r.review.mapChecked, false);
  assert.deepStrictEqual(r.review.links, []);
  assert.deepStrictEqual(r.review.parts.flatMap(p => p.paths).sort(), ["src/Main.java", "test/A.java", "wf/run.yml"]);
  // A finding then sits on the group of its first file.
  assert.deepStrictEqual(r.review.findings.find(f => f.id === "F1").on, [r.review.parts.find(p => p.paths.includes("test/A.java")).id]);
});

test("a PR of more than 8 files needs at most 8 changed parts", () => {
  const paths = Array.from({ length: 10 }, (_, i) => `d${i}/f.js`);
  const f = R.factsOf({ repo: "o/r", n: 1, sha: "s", files: paths.map(path => ({ path, patch: "@@ -1 +1 @@" })) });
  const j = { parts: paths.map((p, i) => ({ id: `p${i}`, kind: "changed", name: p, paths: [p] })), links: [], findings: [] };
  assert.ok(R.mapFailures(j, f).some(x => /at most 8/.test(x)));
  j.parts = [{ id: "all", kind: "changed", name: "All", paths }];
  assert.deepStrictEqual(R.mapFailures(j, f), []);
});

test("the files by folder fit in 8 parts, each file in exactly one", () => {
  const paths = [...Array.from({ length: 12 }, (_, i) => `a/b${i}/x.js`), "a/b0/y.js", "root.md", ...Array.from({ length: 6 }, (_, i) => `c/d/e${i}.js`)];
  const parts = R.folderParts(paths.map(path => ({ path })));
  assert.ok(parts.length <= 8, `${parts.length} parts`);
  for (const p of paths) assert.strictEqual(parts.filter(x => x.paths.includes(p)).length, 1, p);
  assert.ok(parts.every(p => p.kind === "changed" && p.name));
});

test("Kiro is asked again once with what failed, and its second answer is kept", async () => {
  const bad = good(); bad.findings[0].where[0].path = "test/Gone.java";
  const sent = [];
  const r = await R.reviewWith(facts(), { ask: async t => { sent.push(t); return "```json\n" + JSON.stringify(bad) + "\n```"; },
    more: async t => { sent.push(t); return "```json\n" + JSON.stringify(good()) + "\n```"; }, read: p => FILES[p] ? FILES[p].join("\n") : null });
  assert.strictEqual(sent.length, 2);
  assert.match(sent[1], /test\/Gone.java isn't in the PR/);
  assert.strictEqual(r.made.turns, 2);
  assert.strictEqual(r.made.failed.length, 1);
  assert.deepStrictEqual(r.made.still, []);
  assert.strictEqual(r.findings.length, 3);
});

test("what still fails after the one ask again is dropped and counted", async () => {
  const bad = good(); bad.findings[1].sev = "major";
  const answer = async () => "```json\n" + JSON.stringify(bad) + "\n```";
  const r = await R.reviewWith(facts(), { ask: answer, more: answer, read: p => FILES[p] ? FILES[p].join("\n") : null });
  assert.strictEqual(r.made.turns, 2);
  assert.strictEqual(r.made.still.length, 1);
  assert.deepStrictEqual(r.dropped.map(d => d.id), ["F2"]);
});

test("Kiro's questions go to Kiro before the reader: answered ones say their source, the rest are for you to check", async () => {
  const j = good(); j.questions = ["Does the role trust the Go repo?", "Did CI launch both servers?"];
  const answers = { findings: [{ sev: "answered", title: "CI launched both servers", where: [], why: "The report has both.", src: "From CI: the round trip report." },
    { sev: "check", title: "Does the role trust the Go repo?", where: [{ path: "wf/run.yml", from: 15, to: 18 }], why: "No tool here reads IAM.", fix: "Check the role's trust policy." }] };
  const replies = ["```json\n" + JSON.stringify(answers) + "\n```"];
  const r = await R.reviewWith(facts(), { ask: async () => "```json\n" + JSON.stringify(j) + "\n```", more: async t => { assert.match(t, /Does the role trust/); return replies.shift(); }, read: p => FILES[p] ? FILES[p].join("\n") : null });
  assert.strictEqual(r.made.answered, 1);
  const asked = r.findings.filter(f => f.asked);
  assert.deepStrictEqual(asked.map(f => f.sev).sort(), ["answered", "check"]);
  assert.ok(asked.find(f => f.sev === "check").you);
});

test("the map puts parts in columns by kind, gives a part one stem per verb, and names the middle column for what is in it", () => {
  const r = check(good()).review, lay = R.layoutOf(r.parts, r.links);
  const col = id => lay.boxes.find(b => b.id === id).col;
  assert.deepStrictEqual(["wf", "t", "m"].map(col), [0, 0, 0]);
  assert.deepStrictEqual(["s1", "s2"].map(col), [1, 1]);
  assert.strictEqual(col("ci"), 2);
  assert.deepStrictEqual(lay.cols.map(c => c.head), ["CHANGED IN THIS PR", "SERVERS IT AFFECTS", "PROOF"]);
  const stems = lay.stems.filter(s => s.part === "wf");
  assert.strictEqual(stems.length, 1);
  assert.strictEqual(stems[0].verb, "picks code");
  assert.deepStrictEqual(stems[0].keys.sort(), ["wf>s1", "wf>s2"]);
  // The link inside a column is a loop beside it, with its word.
  assert.strictEqual(lay.edges.find(e => e.key === "t>m").kind, "loop");
  // Round 46-4: #130's servers and workflow job sat under "WHAT IT AFFECTS".
  const two = [...r.parts.filter(p => p.kind !== "affected" || p.id === "s1"), { id: "job", kind: "affected", type: "workflow job", name: "Job" }];
  assert.strictEqual(R.layoutOf(two, r.links.filter(l => l.to !== "s2")).cols[1].head, "SERVERS AND JOBS IT AFFECTS");
});

test("the map's order cuts crossings that the order Kiro gave them in has", () => {
  const parts = [{ id: "a", kind: "changed", name: "A" }, { id: "b", kind: "changed", name: "B" }, { id: "x", kind: "affected", name: "X" }, { id: "y", kind: "affected", name: "Y" }];
  const links = [{ from: "a", to: "y", verb: "adds" }, { from: "b", to: "x", verb: "adds" }];
  const lay = R.layoutOf(parts, links);
  assert.strictEqual(R.crossingsOf(lay), 0);
});

test("a comment goes inline only when its lines sit inside one diff hunk, else in the summary with a link at the head", () => {
  const f = facts(), r = check(good()).review, [f1, f2] = r.findings;
  assert.strictEqual(R.placeOf(f1, f).inline, true);
  assert.strictEqual(R.placeOf({ where: [{ path: "src/Main.java", from: 170, to: 172 }] }, f).inline, false, "starts before its hunk");
  assert.strictEqual(R.placeOf(f2, f).inline, false);
  const s = R.summaryOf("No blockers.", [{ finding: f1, text: "one" }, { finding: f2, text: "two" }], f);
  assert.match(s, /\[Old.java lines 3-4\]\(https:\/\/github.com\/o\/r\/blob\/abc1234def\/other\/Old.java#L3-L4\): two/);
  assert.doesNotMatch(s, /one/);
});

test("the review Post sends is one review: inline comments with their lines on the right side, a suggestion block, and the rest in its body", () => {
  const f = facts(), r = check(good()).review, [f1, f2] = r.findings;
  const body = R.postOf(f, { event: "COMMENT", body: "the summary", drafts: [{ finding: f1, text: "one", suggest: true }, { finding: f2, text: "two" }] });
  assert.deepStrictEqual(body, { commit_id: "abc1234def", event: "COMMENT", body: "the summary",
    comments: [{ path: "test/A.java", body: "one\n\n```suggestion\na\nb\n```", line: 69, side: "RIGHT", start_line: 64, start_side: "RIGHT" }] });
});

test("Kiro picks Request changes only for a blocker and Approve only with no findings", () => {
  assert.strictEqual(R.eventOf([{ sev: "block" }]), "REQUEST_CHANGES");
  assert.strictEqual(R.eventOf([{ sev: "block", pre: true }, { sev: "nit" }]), "COMMENT");
  assert.strictEqual(R.eventOf([{ sev: "answered" }]), "APPROVE");
});

test("the reader is the author when gh's login is the PR's author, and a reviewer otherwise", () => {
  assert.strictEqual(R.modeOf({ viewer: "Lucas", author: "lucas" }), "author");
  assert.strictEqual(R.modeOf({ viewer: "lucas", author: "josh" }), "reviewer");
  assert.strictEqual(R.modeOf({ viewer: "", author: "josh" }), "reviewer");
});

test("the h1 is counted from the findings that are from this PR", () => {
  assert.strictEqual(R.verdictOf([{ sev: "should" }, { sev: "should" }, { sev: "nit", pre: true }]), "No blockers. 2 should fix before merge.");
  assert.strictEqual(R.verdictOf([{ sev: "block" }, { sev: "check" }]), "1 blocker. 1 for you to check.");
  assert.strictEqual(R.verdictOf([]), "No blockers. Nothing to fix.");
});

// Round 46-3: MPL#1966 had merge conflicts and its review said "No blockers".
test("what stops GitHub merging the PR is a blocker of its review, whatever Kiro wrote", async () => {
  const f = R.factsOf({ ...facts(), files: facts().files }, { viewer: "me", blocking: ["Merge conflicts · r#7 · with main"] });
  const answer = async () => "```json\n" + JSON.stringify(good()) + "\n```";
  const r = await R.reviewWith(f, { ask: answer, more: answer, read: p => FILES[p] ? FILES[p].join("\n") : null });
  assert.deepStrictEqual(r.findings.filter(x => x.sev === "block").map(x => x.title), ["Merge conflicts · r#7 · with main"]);
  assert.match(R.verdictOf(r.findings), /^1 blocker\./);
  assert.match(R.promptOf(f), /What stops GitHub merging it[^\n]*\n- Merge conflicts/);
});

// Round 46-3: #72's map said a feature list "adds" every server, and a model "configures" it.
test("the prompt asks for the verb whose meaning is true, offers defines, and gives no one PR's finding as an example", () => {
  const p = R.promptOf(facts());
  assert.match(p, /defines: A says what the second part must do/);
  assert.match(p, /when none is, leave the link out/);
  // Round 46-7: "The fake KMS client repeats a Region the tests already define" was noise.
  assert.match(p, /A value written twice that is the same both times[^.]*is no finding unless the two can drift apart/);
  assert.doesNotMatch(p, /v3 code/);
  assert.match(p, /--log-failed/);
  assert.match(p, /Test-Server-Override/);
});

// Round 46-3: #125's titles said "Input space labels each cell" and "fails its rule check": the PR's description
// uses those words, but a reader doesn't know them.
test("a title's test words fail even when the PR's description uses them", () => {
  const f = R.factsOf({ ...facts(), files: facts().files }, { viewer: "me", body: "Each cell of the input space; a fixed run; the rule check." });
  for (const title of ["Input space labels each cell by other tests' calls", "A test that fails its rule check is saved as passed", "A fixed run counts toward every cell"]) {
    const j = good(); j.findings[0].title = title;
    const r = R.checkOf(j, f, textOf);
    assert.ok(r.failures.some(x => /names a reader doesn't know/.test(x)), title);
  }
  const j = good(); j.findings[0].title = "Expected known-bug failures still wait a minute";
  assert.deepStrictEqual(R.checkOf(j, f, textOf).failures, []);
});

// Round 46-4: with "Input space" banned, Kiro called #125's tab "State grid", a name on no screen.
test("a title may quote a label the PR's added code shows, and only that label", () => {
  const files = [...facts().files, { path: "page.html", status: "modified", patch: '@@ -1,1 +1,2 @@\n x\n+const TABS = [["space", "Input space"]];' }];
  const f = R.factsOf({ repo: "o/r", n: 7, title: "Add the servers", sha: "abc1234def", author: "someone", files }, { viewer: "me" });
  const failed = title => { const j = good(); j.parts[0].paths.push("page.html"); j.findings[0].title = title; return R.checkOf(j, f, textOf).failures.filter(x => /names a reader/.test(x)); };
  assert.deepStrictEqual(failed('The "Input space" tab spins forever when a read fails'), []);
  assert.strictEqual(failed("The Input space tab spins forever when a read fails").length, 1);
  assert.strictEqual(failed('The "Fixed runs" tab spins forever when a read fails').length, 1);
});

// Round 46-3: #125's map had "Stateful runs page" and "Dashboard Stateful runs page", two boxes for one page.
test("an affected part that names a changed part is that part: one box, with both boxes' links", () => {
  const j = good();
  j.parts.push({ id: "page", kind: "affected", name: "Dashboard Main the workflow page" });
  j.parts.find(p => p.id === "wf").name = "The workflow page";
  j.links.push({ from: "m", to: "page", verb: "draws" }, { from: "page", to: "ci", verb: "ran in" });
  j.findings[1].on = ["page"];
  const r = check(j);
  assert.deepStrictEqual(r.failures, []);
  assert.ok(!r.review.parts.some(p => p.id === "page"));
  assert.ok(r.review.links.some(l => l.from === "m" && l.to === "wf" && l.verb === "draws"));
  assert.ok(r.review.links.some(l => l.from === "wf" && l.to === "ci"));
  assert.deepStrictEqual(r.review.findings.find(f => f.id === "F2").on, ["wf"]);
});

// Round 46-3: #130's blocker went for its title: "checkout-languages", then 13 words after the ask again.
test("after the ask again, a finding that fails only for its title keeps a plain title of 12 words", async () => {
  const bad = good(); bad.findings[0].title = "A Java PR run builds the server from main because checkout-languages takes the override";
  const answer = async () => "```json\n" + JSON.stringify(bad) + "\n```";
  const r = await R.reviewWith(facts(), { ask: answer, more: answer, read: p => FILES[p] ? FILES[p].join("\n") : null });
  const f = r.findings.find(x => x.id === "F1");
  assert.ok(f, JSON.stringify(r.dropped));
  assert.strictEqual(f.title, "A Java PR run builds the server from main because checkout languages");
  // A first answer gets no repair: the ask again says what failed.
  assert.ok(!R.checkOf(bad, facts(), textOf).review.findings.some(x => x.id === "F1"));
});

// Round 46-4: #130's blocker's why ran four lines, which a reader skips.
test("a why of more than one sentence is asked for again, then cut to its first sentence", async () => {
  const bad = good(); bad.findings[0].why = "It only checks that two objects differ. Both servers could still share one folder, and the test would pass.";
  assert.ok(R.checkOf(bad, facts(), textOf).failures.some(x => /F1: its why needs one sentence/.test(x)));
  const answer = async () => "```json\n" + JSON.stringify(bad) + "\n```";
  const r = await R.reviewWith(facts(), { ask: answer, more: answer, read: p => FILES[p] ? FILES[p].join("\n") : null });
  assert.strictEqual(r.findings.find(x => x.id === "F1").why, "It only checks that two objects differ.");
});

test("the added lines of a patch are its + lines, counted in the new file", () => {
  assert.deepStrictEqual(R.addedOf("@@ -10,4 +10,6 @@\n a\n-b\n+B\n+C\n c\n+D\n d"), [[11, 12], [14, 14]]);
});

test("lines are in the diff, partly in it, or out of it", () => {
  const f = facts();
  assert.strictEqual(R.diffOf(f, { path: "wf/run.yml", from: 4, to: 6 }), "in");
  assert.strictEqual(R.diffOf(f, { path: "wf/run.yml", from: 20, to: 30 }), "partly");
  assert.strictEqual(R.diffOf(f, { path: "wf/run.yml", from: 30, to: 32 }), "out");
  assert.strictEqual(R.placeOf({ where: [{ path: "wf/run.yml", from: 20, to: 30 }] }, f).diff, "partly");
});

test("a pre finding on lines a modified file adds is wrong too; on its other lines it may stand", () => {
  const f = R.factsOf({ repo: "o/r", n: 1, sha: "abc", files: [{ path: "src/Main.java", status: "modified", patch: "@@ -10,2 +10,3 @@\n a\n+b\n c" }] });
  const j = { findings: [{ id: "F1", sev: "nit", pre: true, title: "Old comment", where: [{ path: "src/Main.java", from: 11, to: 11 }], why: "It is wrong.", nosuggestion: "the reader picks the words" }] };
  assert.ok(R.checkOf(j, f, textOf).failures.some(x => /lines this PR adds/.test(x)));
  j.findings[0].where = [{ path: "src/Main.java", from: 10, to: 11 }];
  assert.deepStrictEqual(R.checkOf(j, f, textOf).failures.filter(x => /^F1/.test(x)), []);
});

test("after the ask again, a pre that can't be true is set to false and the finding stays", () => {
  const j = good(); j.findings[1].where = [{ path: "test/A.java", from: 24, to: 28 }];
  const r = R.checkOf(j, facts(), textOf, { repair: true });
  const f = r.review.findings.find(x => x.id === "F2");
  assert.ok(f && f.pre === false);
});

test("a summary that says rule or cell fails, and after the ask again says spec requirement and case", () => {
  const j = good(); j.summary = "Tests each rule of the spec, one fixed test per cell.";
  assert.ok(check(j).failures.some(x => /the summary uses names/.test(x)));
  assert.strictEqual(R.checkOf(j, facts(), textOf, { repair: true }).review.summary, "Tests each spec requirement of the spec, one fixed test per case.");
});

test("an answered finding about a Test-Server-Override line names each PR of it in src", () => {
  const f = R.factsOf({ repo: "o/r", n: 7, title: "x", sha: "abc1234def", body: "Test-Server-Override: o/a#1 o/b#2, https://github.com/o/c/pull/3", files: facts().files });
  const j = good(); j.findings[2] = { id: "A1", sev: "answered", title: "Every PR in Test-Server-Override is open", on: [], where: [], why: "All open.", src: "gh pr view of o/a#1 and o/b#2" };
  assert.ok(R.checkOf(j, f, textOf).failures.some(x => /leaves out o\/c#3/.test(x)));
  j.findings[2].src = "gh pr view of o/a#1, o/b#2 and o/c#3";
  assert.deepStrictEqual(R.checkOf(j, f, textOf).failures, []);
});

test("the prompt lists comments outside the diff that name a repo, a path or a language", () => {
  const f = R.factsOf({ repo: "o/r", n: 1, sha: "abc", files: [{ path: "Makefile", status: "modified", patch: "@@ -8,1 +8,2 @@\n a\n+b" }] });
  const text = { Makefile: ["# every server", "# lives in amazon-s3-encryption-client-python", "x", "# plain words", "y", "y", "y", "a", "b"] };
  const near = R.nearbyOf(f, p => text[p] || null);
  assert.deepStrictEqual(near.map(x => [x.line, x.to]), [[1, 2]]);
  assert.match(R.promptOf({ ...f, nearby: near }), /Makefile:1-2: every server lives in amazon-s3-encryption-client-python/);
});

test("a blocker whose comment fails is kept without its comment, and still makes the h1", async () => {
  const j = good(); j.findings.push({ id: "B9", sev: "block", title: "New tests fail on rust", on: [], where: [{ path: "test/A.java", from: 2, to: 3 }], breaks: "the new tests fail on rust",
    why: "Six new tests fail.", say: "One. Two. Three. Four." });
  const r = await R.reviewWith(facts(), { ask: async () => JSON.stringify(j), more: async () => JSON.stringify(j), read: async p => (FILES[p] || null) && FILES[p].join("\n") });
  const b = r.findings.find(x => x.id === "B9");
  assert.ok(b && b.say === "");
  assert.match(R.verdictOf(r.findings), /blocker/i);
});

test("a blocker that fails another check stays, with what failed noted", () => {
  const j = good(); j.findings.push({ id: "B9", sev: "block", title: "New tests fail on rust", on: [], where: [{ path: "test/A.java", from: 2, to: 300 }], breaks: "the new tests fail on rust", why: "Six fail." });
  const b = R.checkOf(j, facts(), textOf, { repair: true }).review.findings.find(x => x.id === "B9");
  assert.ok(b && b.failed.length && b.where.length === 0);
});

test("a pre finding that cites one where of only added lines is wrong, even beside an older line", () => {
  const j = good(); j.findings[1].where = [{ path: "src/Main.java", from: 3, to: 4 }, { path: "test/A.java", from: 1, to: 20 }];
  assert.ok(check(j).failures.some(x => /^F2: pre is true/.test(x)));
});

test("a should fix whose fix only rewords is a nit after the ask again", () => {
  const j = good(); j.findings[0].fix = "Say in the why that the other tests catch them.";
  assert.ok(check(j).failures.some(x => /^F1: its fix only changes words/.test(x)));
  assert.strictEqual(R.checkOf(j, facts(), textOf, { repair: true }).review.findings.find(x => x.id === "F1").sev, "nit");
  j.findings[0].fix = "Add a test that asserts the folder.";
  assert.ok(!check(j).failures.some(x => /only changes words/.test(x)));
});

test("a long comment block outside the diff is split into paragraphs, and one that names a repo comes first", () => {
  const f = R.factsOf({ repo: "o/r", n: 1, sha: "abc", files: [{ path: "Makefile", status: "modified", patch: "@@ -30,1 +30,2 @@\n a\n+b" }] });
  const head = ["# Build the java and python servers.", "#", ...Array.from({ length: 14 }, (_, i) => `# filler ${i} for java`), "#", "# every server lives in", "# amazon-s3-encryption-client-python", "x"];
  const near = R.nearbyOf(f, p => p === "Makefile" ? [...head, ...lines(30)] : null);
  assert.deepStrictEqual([near[0].line, near[0].to], [18, 19]);
  assert.match(near[0].text, /every server lives in amazon-s3-encryption-client-python/);
});

test("the CI fact Kiro reads counts skipped checks apart from passed ones", () => {
  const line = R.ciLineOf({ total: 24, passed: 19, skipped: 5, cancelled: 0, running: 0 }, 0);
  assert.match(line, /^24 checks: 19 passed, 0 failed, 5 skipped,/);
  assert.match(line, /skipped check didn't run/);
});

// Round 46-7: "The new run file unit tests run in no CI job" filed under "Already there before this PR".
test("a pre finding about a part whose files this PR adds is wrong, wherever its lines are, and is set right after the ask again", () => {
  const j = good(); j.findings[1].on = ["t"];
  assert.ok(check(j).failures.some(x => /^F2: pre is true, but it is about Test, whose files this PR adds/.test(x)));
  assert.strictEqual(R.checkOf(j, facts(), textOf, { repair: true }).review.findings.find(x => x.id === "F2").pre, false);
  j.findings[1].on = ["wf"];
  assert.ok(!check(j).failures.some(x => /^F2: pre is true/.test(x)));
});

test("Kiro's questions are answered with a why that says what goes wrong, not what Kiro searched", () => {
  assert.match(R.askPromptOf(["q"]), /The why says what goes wrong if nobody checks; leave out what you searched/);
});
