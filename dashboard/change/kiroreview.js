// dashboard/change/kiroreview.js: Kiro's review of one PR, as data the page draws.
// The extension gathers the facts (factsOf), Kiro answers JSON in one schema (promptOf), and this file checks what
// Kiro wrote (checkOf): a finding whose lines don't exist, or a map that leaves a changed file out, is sent back to
// Kiro once with what failed (againOf), and what still fails is dropped and counted. Kiro's questions go to Kiro's
// read tools (askPromptOf) before the reader. Then fixed code lays out the map (layoutOf), says where each comment
// goes (placeOf) and makes the one review GitHub takes (postOf). Kiro writes no HTML and no code quotes.
(() => {
"use strict";
const node = typeof module !== "undefined";
const A = node ? require("./ask.js") : window.ChangeAsk;

// A link's verb, and what it means. The map's legend relies on each verb meaning one thing.
const VERBS = {
  runs: "runs a command or a job in the second part",
  starts: "starts the second part",
  tests: "is a test of the second part",
  launches: "starts the second part as a server",
  adds: "adds the second part, like a server, a test, a job or a setting",
  defines: "says what the second part must do, like an operation every server must serve",
  "picks code": "chooses which code the second part builds from",
  configures: "sets the second part's options",
  reads: "reads the second part",
  calls: "calls the second part",
  checks: "checks what the second part does or makes",
  draws: "shows the second part on a page",
  "ran in": "ran in the second part, a CI run",
};
// The severities, worst first: their mark and word on the page.
const SEV = { block: ["❌", "Blocker"], should: ["⚠", "Should fix"], nit: ["·", "Nit"], check: ["?", "You check"], answered: ["✓", "Answered"] };
const RANK = { block: 5, should: 4, check: 3, nit: 2, answered: 1 };
const KINDS = ["changed", "affected", "proof"];
// The map shows at most this many changed parts: past it, files go in groups.
const MAX_CHANGED = 8;
// How much of the PR's diff the prompt holds; Kiro reads the rest at its paths.
const MAX_DIFF = 60000;

const SEVERITY_RULES = [
  "block: something breaks. Say in breaks what stops working, like 'a call with no key now succeeds'.",
  "should: it is wrong, but it works.",
  "nit: words, comments or names. A finding whose fix only changes words (a why, a comment, a note, a name) is a nit, whatever it is about.",
  "check: a question that no tool here can answer, like an IAM trust policy or a decision. Its fix says what to check or decide.",
  "answered: a question the tools settled. Its src says where the answer came from: a CI report by name, or the file you read.",
];

// ---------- the facts ----------
// The diff hunks of a file, from its patch: [[from, to]] in the new file's lines. GitHub takes a line comment only
// inside one of them.
function hunksOf(patch) {
  const out = [];
  for (const l of String(patch || "").split("\n")) {
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (h) { const a = Number(h[1]), n = h[2] === undefined ? 1 : Number(h[2]); if (n > 0) out.push([a, a + n - 1]); }
  }
  return out;
}
// The lines a file's patch adds: [[from, to]] in the new file's lines, the runs of "+" lines.
function addedOf(patch) {
  const out = [];
  let n = 0;
  for (const l of String(patch || "").split("\n")) {
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) { n = Number(h[1]); continue; }
    if (!n || l.startsWith("\\")) continue;
    if (l.startsWith("+")) { const last = out[out.length - 1]; if (last && last[1] === n - 1) last[1] = n; else out.push([n, n]); n++; }
    else if (!l.startsWith("-")) n++;
  }
  return out;
}
// The facts of one PR for its review: pr is links.js's PR (with files from GitHub, each {path, status, patch, adds,
// drops}), viewer the signed-in login, ci and problems the change view's lines about it, folder its clone at head.
// blocking are the change view's lines that stop GitHub merging the PR, like a merge conflict: each is a blocker of
// the review (blockersOf), whatever Kiro says.
function factsOf(pr, { viewer = "", ci = [], problems = [], blocking = [], folder = "", body = "" } = {}) {
  const files = (pr.files || []).map(f => ({ path: f.path || f.filename, status: f.status || "", adds: f.adds ?? f.additions, drops: f.drops ?? f.deletions,
    patch: f.patch || "", hunks: f.hunks || hunksOf(f.patch), added: f.added || addedOf(f.patch) }));
  return { repo: pr.repo, n: pr.n, name: pr.name || `${pr.repo.split("/").pop()}#${pr.n}`, title: pr.title || "", body: String(body || pr.body || ""),
    author: pr.author || "", viewer, head: pr.sha || "", base: pr.baseSha || "", baseRef: pr.base || "", headRef: pr.head || "", folder, files,
    ci: [...ci], problems: [...problems], blocking: [...blocking].map(String) };
}
// Who reads the review: reviewer when the viewer isn't the PR's author, author when they are. No viewer known is a
// reviewer, so nothing offers to push.
const modeOf = facts => facts.viewer && facts.author && facts.viewer.toLowerCase() === facts.author.toLowerCase() ? "author" : "reviewer";

// ---------- the prompt ----------
const SCHEMA = `{
  "verdict": "<one line, like No blockers. 3 should fix before merge.>",
  "summary": "<one or two plain sentences: what the PR does and what CI showed>",
  "parts": [{"id": "<short id>", "kind": "changed | affected | proof", "type": "<for affected: server, component, page, workflow job or library>",
    "name": "<a few plain words>", "sub": "<a file name or folder>", "paths": ["<for changed: each PR path it holds>"]}],
  "links": [{"from": "<part id>", "to": "<part id>", "verb": "<one of the verbs>"}],
  "findings": [{"id": "F1", "sev": "block | should | nit | check | answered", "title": "<12 words or fewer>",
    "on": ["<part id, or from>to for a link>"], "where": [{"path": "<repo path>", "from": <line>, "to": <line>}],
    "why": "<one sentence>", "fix": "<one sentence; for check: what to check or decide>", "breaks": "<for block: what stops working>",
    "touches": ["<what else it touches, in plain words>"], "say": "<the review comment, in a reviewer's voice, at most three sentences>",
    "suggestion": {"path": "<path>", "from": <line>, "to": <line>, "lines": ["<each new line>"]}, "nosuggestion": "<when a block, should or nit finding in the diff has no suggestion: why, in a few words, like the fix is a new test>",
    "pre": <true when the problem was already there at the base commit>, "you": <true when it needs the reader's call>, "src": "<for answered: where the answer came from>"}],
  "questions": ["<each question you couldn't settle by reading>"]
}`;
const and = xs => xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
// The diff for the prompt: whole patches while they fit in MAX_DIFF, then only each file's changed lines.
function diffText(files) {
  let left = MAX_DIFF;
  return files.map(f => {
    const head = `--- ${f.path} (${f.status}, +${f.adds ?? "?"} -${f.drops ?? "?"}, diff hunks at lines ${f.hunks.map(([a, b]) => a === b ? a : `${a}-${b}`).join(", ") || "none"})`;
    if (f.patch && f.patch.length <= left) { left -= f.patch.length; return `${head}\n${f.patch}`; }
    return `${head}\n(diff left out to keep this short: read the file at its path)`;
  }).join("\n\n");
}
// The review's prompt: what to do, the facts, the schema and the rules. read names the agent's files to read first.
function promptOf(facts, { read = [] } = {}) {
  const mode = modeOf(facts);
  const lines = [
    `Review ${facts.repo}#${facts.n} at ${facts.head.slice(0, 7)}, and answer ONLY one JSON value in the schema below, in a \`\`\`json block. Write no HTML, no Markdown outside the block, and never quote code: the page shows the code from the PR's files itself.`,
    "",
    `PR: ${facts.repo}#${facts.n}: ${facts.title}`,
    `Author: ${facts.author || "unknown"}. The reader is ${facts.viewer || "unknown"}, so this review is for ${mode === "author" ? "the author, who fixes what you find" : "a reviewer, who comments on someone else's PR"}.`,
    `Head ${facts.head}${facts.headRef ? ` (branch ${facts.headRef})` : ""}, base ${facts.base || "?"}${facts.baseRef ? ` (branch ${facts.baseRef})` : ""}.`,
    ...(facts.folder ? [`The PR's clone at its head: ${facts.folder}. Read every file there, by its path from that folder.`] : []),
    "", "The PR's description:", A.cut ? A.cut(facts.body, 3000) : String(facts.body).slice(0, 3000),
    "", `What CI ran and showed:`, ...(facts.ci.length ? facts.ci.map(x => `- ${x}`) : ["- nothing read"]),
    ...((facts.blocking || []).length ? ["", "What stops GitHub merging it (the page lists these as blockers already; don't repeat them):", ...facts.blocking.map(x => `- ${x}`)] : []),
    ...(facts.problems.length ? ["", "What the change view already found:", ...facts.problems.slice(0, 40).map(x => `- ${x}`)] : []),
    "", `The PR's ${facts.files.length} changed files and their diff:`, diffText(facts.files),
    "", "The JSON schema:", SCHEMA,
    "", "Rules:",
    `1. ${read.length ? `First read ${and(read)} in full: they say what each part of a change is for.` : "Read the files the PR changes before you judge them."}`,
    "2. parts are the boxes of a map of how the PR's parts connect. Every changed file is in exactly one changed part."
      + ` With more than ${MAX_CHANGED} changed files, group them into at most ${MAX_CHANGED} changed parts by folder and role (like the dashboard's tests, or the cache models), never one part per file.`
      + " affected parts are what the change sets up or changes (a server, a component, a page, a workflow job, a library); proof parts are a CI run, a test suite or a report that shows it works.",
    `3. Each link's verb is one of: ${Object.keys(VERBS).join(", ")}. A link from A to B with verb V reads "A V B". ${Object.entries(VERBS).map(([v, m]) => `${v}: A ${m}`).join("; ")}. Pick the verb whose meaning is true of the two parts; when none is, leave the link out.`,
    `4. Severities: ${SEVERITY_RULES.join(" ")}`,
    "5. Every finding cites lines in where: a path of the PR or of its repo at the head, and lines that exist there. The first where is where its comment goes. A comment can go inline only on lines inside one diff hunk; that's fine either way, the page decides.",
    "6. pre: true only when the problem was already there at the base commit: read the file at the base to say so. A line this PR adds (a + line, or any line of a new file) can't hold a problem from before it, so a finding on added lines is never pre. A line outside the diff hunks is one this PR leaves as it was.",
    "6b. Read the lines around each change too. A comment or line the PR leaves alone that this PR makes wrong, or that was already wrong and now matters more, is a finding; say pre: true when it was wrong before. Check what each changed line depends on: a default, a fallback or an input that the new code now relies on.",
    "7. A suggestion replaces exactly the lines of the finding's first where, so its path, from and to are that where's, and lines are the new lines. GitHub swaps exactly those lines, so start and end them where whole statements start and end, with brackets that close the way the old lines' do. Give one for every block, should or nit finding whose first where is inside a diff hunk and whose fix changes those lines, a comment's words too. When the fix isn't a change to those lines (a new file, a new test, a choice for the reader), give no suggestion and say why in nosuggestion. When the fix offers two ways and one changes those lines, like rewording the comment it cites, suggest that one. Lines outside the diff get no suggestion, since GitHub takes none there.",
    `8. Write for a reader who has never seen this code. ${A.PLAIN}`,
    `9. Titles are 12 words or fewer, in the reader's words. To name something the reader sees on screen, like a tab or a button, quote its label as the PR's code writes it, like the "Retry" button; never make up a name for it. why and fix are one sentence each, of ${MAX_WHY} words or fewer. say is what a reviewer would write on the PR, at most three sentences, and never says Kiro.`,
    "10. Don't report what CI already proves fine, and don't pad: a PR with nothing wrong gets no findings. Never repeat a finding. A value written twice that is the same both times, like a Region a test helper repeats, is no finding unless the two can drift apart and break something: name what breaks.",
    "11. Put each question you can't settle by reading in questions; don't guess an answer. A question you did settle is an answered finding with its src.",
    mode === "reviewer" ? "12. This is someone else's PR: findings are for the reader to comment on, not for you to fix. Leave out nits about lines this PR doesn't change, unless this PR makes them wrong (rule 6b): those stay, with pre: true." : "12. This is the reader's own PR: findings are for them to fix.",
    "13. A check that failed: read its job's log (gh run view <run id> --job <job id> --log-failed, from its URL) and name the failing tests before you judge it or leave it for the reader. A test this PR adds or changes that fails is a blocker.",
    "14. A Test-Server-Override line in the description names PRs of other repos that CI ran with this one: read them with gh (gh pr view, gh api repos/<repo>/contents/<path>?ref=<head>) before you leave a question about them for the reader.",
    "15. Read and search only inside the PR's clone, and use gh for other repos: a search outside it (like grep -r ../) reads every folder here and never ends.",
    "16. Before you say no CI job runs something, search the workflows (grep -rn in .github/workflows of the clone) and cite the line that comes closest, like the job that runs the same folder's other tests.",
    "16b. Where the PR adds an entry to a list or map, read the comment above that list and check the entry fits what it says the list holds.",
    "17. A count of failing tests comes from the failed job's log. When the change view lists more failures than your finding is about, say which: like 6 of the 14 rust failures.",
    "18. An answered finding's src names every PR and file its answer rests on, like each PR of a Test-Server-Override line.",
    ...(facts.nearby && facts.nearby.length ? ["19. These comments of the changed files sit outside the diff and name repos, paths or languages. Read each against what this PR adds: a comment that says where something lives, or which languages there are, and that the new lines contradict is a finding (rule 6b), often a nit, pre: false since this PR makes it wrong.",
      ...facts.nearby.map(x => `- ${x.path}:${x.line}${x.to > x.line ? `-${x.to}` : ""}: ${x.text}`)] : []),
  ];
  return lines.join("\n").replace(A.TOKEN, "[token removed]");
}

// The CI fact Kiro reads: each count by name, so a skipped check never reads as one that passed. Counts read are
// {total, passed, skipped, cancelled, running, error}; passed and skipped are left out when they weren't read.
const ciLineOf = (ci, failed) => { const has = k => Number.isInteger(ci[k]);
  return `${ci.total || 0} checks: ${has("passed") ? `${ci.passed} passed, ` : ""}${failed} failed, ${has("skipped") ? `${ci.skipped} skipped, ` : ""}${ci.cancelled || 0} cancelled, ${ci.running || 0} running${ci.error ? ` (${ci.error})` : ""}`
    + (has("skipped") && ci.skipped ? `. A skipped check didn't run, so it shows nothing passed.` : ""); };

// ---------- the checks ----------
const words = s => String(s || "").trim().split(/\s+/).filter(Boolean).length;
// A why is one sentence a reader takes in at once.
const MAX_WHY = 30;
const sentences = s => (String(s || "").trim().match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) || []).filter(x => x.trim()).length;
// The JSON of Kiro's answer: its ```json block, else the whole text when it is JSON. null when there is none.
function jsonOf(text) {
  const t = String(text || ""), m = t.match(/```json\s*\n([\s\S]*?)```/);
  for (const s of [m && m[1], t, t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1)]) { if (!s) continue; try { const j = JSON.parse(s); if (j && typeof j === "object") return j; } catch { /* the next */ } }
  return null;
}
// The paths Kiro cites, so the extension reads them at the head before the checks.
const citedOf = j => [...new Set(((j && j.findings) || []).flatMap(f => [...(Array.isArray(f.where) ? f.where : []), ...(f.suggestion ? [f.suggestion] : [])].map(w => w && w.path).filter(Boolean)))];
const int = x => Number.isInteger(x) && x > 0;
// A finding's comment goes on its first where's lines.
const anchorOf = f => { const w = (f.where || [])[0]; return w ? { path: w.path, from: w.from, to: w.to } : null; };
// Whether lines sit inside one diff hunk of their file.
const inDiff = (facts, at) => !!at && ((facts.files.find(f => f.path === at.path) || {}).hunks || []).some(([a, b]) => at.from >= a && at.to <= b);
// Where lines sit against the diff: "in" inside one hunk, so a comment can go on them; "partly" when some of them are
// in a hunk and some aren't; "out" when none of them is in the diff, so this PR leaves them as they were.
const diffOf = (facts, at) => { if (!at) return "out"; if (inDiff(facts, at)) return "in";
  const hs = (facts.files.find(f => f.path === at.path) || {}).hunks || [];
  return hs.some(([a, b]) => at.from <= b && at.to >= a) ? "partly" : "out"; };
// Whether every one of these lines is a line this PR adds: a problem on them can't have been there before it.
const allAdded = (facts, at) => { const f = facts.files.find(x => x.path === at.path); if (!f) return false;
  if (f.status === "added") return true;
  const add = f.added || [];
  for (let i = at.from; i <= at.to; i++) if (!add.some(([a, b]) => i >= a && i <= b)) return false;
  return true; };
// The names a title may hold: those of the PR's title, description and paths. Others are the code's own names.
// "known bug" is the dashboard's own word, which a reader knows, joined or not.
const allowedOf = facts => [facts.title, facts.body, ...facts.files.map(f => f.path), "known-bug known-bugs"].join("\n");

// The labels a reader sees on screen: the quoted strings on the PR's added lines, like "Input space" in a list of
// tabs. A title may name one in quotes, as the code writes it, since the reader finds it by those words.
const labelsOf = facts => new Set(facts.files.flatMap(f => String(f.patch || "").split("\n").filter(l => l.startsWith("+"))
  .flatMap(l => [...l.matchAll(/"([^"\n]{2,60})"|'([^'\n]{2,60})'/g)].map(m => (m[1] || m[2]).toLowerCase()))));
// The title without the quoted labels it may hold.
const unquoted = (title, facts) => { const on = labelsOf(facts);
  return String(title || "").replace(/["“]([^"”]{2,60})["”]/g, (all, x) => on.has(x.toLowerCase()) ? "" : all); };

// One finding's failures. textOf(path) answers the file's lines at the head, or null when it isn't there.
function findingFailures(f, facts, textOf, partIds, parts = []) {
  const out = [], id = f && f.id ? f.id : "a finding";
  if (!f || typeof f !== "object") return ["a finding isn't an object"];
  if (!(f.sev in SEV)) out.push(`${id}: sev "${f.sev}" isn't one of ${Object.keys(SEV).join(", ")}`);
  if (!f.title || words(f.title) > 12) out.push(`${id}: its title needs 1 to 12 words`);
  const bad = A.internalOf(unquoted(f.title, facts), { quote: allowedOf(facts), plain: facts.title });
  if (bad.length) out.push(`${id}: its title uses names a reader doesn't know: ${bad.join(", ")}. A label the reader sees on screen may stay, in quotes as the PR's code writes it`);
  if (!f.why) out.push(`${id}: it has no why`);
  else if (sentences(f.why) > 1 || words(f.why) > MAX_WHY) out.push(`${id}: its why needs one sentence of ${MAX_WHY} words or fewer`);
  if (f.sev === "block" && words(f.breaks) < 3) out.push(`${id}: a blocker must say in breaks what stops working`);
  if (f.sev === "answered" && !String(f.src || "").trim()) out.push(`${id}: an answered finding must say in src where the answer came from`);
  const where = Array.isArray(f.where) ? f.where : [];
  if (!where.length && f.sev !== "answered") out.push(`${id}: it cites no lines in where`);
  for (const w of where) {
    if (!w || !w.path || !int(w.from) || !int(w.to) || w.to < w.from) { out.push(`${id}: a where needs a path and lines from <= to`); continue; }
    const t = textOf(w.path);
    if (!t) out.push(`${id}: ${w.path} isn't in the PR or its repo at ${facts.head.slice(0, 7)}`);
    else if (w.to > t.length) out.push(`${id}: ${w.path} has ${t.length} lines at the head, so lines ${w.from}-${w.to} don't exist`);
  }
  for (const o of Array.isArray(f.on) ? f.on : []) for (const p of String(o).split(">")) if (!partIds.has(p)) out.push(`${id}: on names "${o}", but there is no part ${p}`);
  if (f.pre === true && preWrong(f, facts)) out.push(`${id}: pre is true, but it cites lines this PR adds, so the problem can't have been there before it: say pre: false`);
  else if (f.pre === true && newPartOf(f, facts, parts)) out.push(`${id}: pre is true, but it is about ${newPartOf(f, facts, parts).name}, whose files this PR adds, so the problem can't have been there before it: say pre: false`);
  if (f.sev === "should" && wordsOnly(f.fix)) out.push(`${id}: its fix only changes words (a why, a comment or a note), so its sev is nit`);
  if (f.sev === "answered") { const miss = overridesOf(facts.body).filter(r => !String(f.src || "").includes(`#${r.n}`));
    if (miss.length && /override|every pr|all (the |three |two )?prs/i.test(`${f.title} ${f.why}`)) out.push(`${id}: its src must name every PR the answer covers, and it leaves out ${miss.map(r => `${r.repo}#${r.n}`).join(", ")}`); }
  return out;
}
// A finding marked pre that cites lines this PR adds: one where of only added lines makes the problem this PR's.
const preWrong = (f, facts) => (Array.isArray(f.where) ? f.where : []).some(w => w && w.path && int(w.from) && int(w.to) && allAdded(facts, w));
// The changed part a finding is on whose files this PR adds every one of: a problem about it is this PR's, wherever
// its lines are (like "the new tests run in no CI job", cited at the workflow that leaves them out).
const newPartOf = (f, facts, parts) => { const added = p => { const f2 = facts.files.find(x => x.path === p); return !!f2 && f2.status === "added"; };
  const ids = new Set((Array.isArray(f.on) ? f.on : []).flatMap(o => String(o).split(">")));
  return (parts || []).find(p => ids.has(p.id) && p.kind === "changed" && (p.paths || []).length && p.paths.every(added)) || null; };
// A fix that only rewords: "Say in the why that ...", "Reword the comment", "Rename ...". Such a finding is a nit.
const wordsOnly = fix => { const t = String(fix || "");
  return /^\s*(say|reword|rephrase|word)\b/i.test(t) || /^\s*rename\s+(the|its|this)\s+(\S+\s+)?(why|comment|comments|note|reason|wording|words|typo|name|title|message|docs?|description)\b/i.test(t) || /^\s*(change|fix|update|correct|write)\s+(the|its|this)\s+(\S+\s+)?(why|comment|comments|note|reason|wording|words|typo|name|title|message|docs?|description)\b/i.test(t); };
// The PRs a Test-Server-Override line of the description names: [{repo, n}].
const overridesOf = body => String(body || "").split("\n").filter(l => /Test-Server-Override/i.test(l))
  .flatMap(l => [...l.matchAll(/(?:github\.com\/)?([\w.-]+\/[\w.-]+?)(?:\/pull\/|#)(\d+)/g)].map(m => ({ repo: m[1], n: Number(m[2]) })));
// The words of the summary a reader doesn't know: the same check as a title's.
const summaryBad = (text, facts) => A.internalOf(String(text || ""), { quote: allowedOf(facts), plain: facts.title });
// The summary with the words that fail most often put in the reader's words; "" when it still fails.
const repairSummary = (text, facts) => { const t = String(text || "").replace(/\brules\b/g, "spec requirements").replace(/\brule\b/g, "spec requirement")
  .replace(/\bcells\b/g, "cases").replace(/\bcell\b/g, "case"); return summaryBad(t, facts).length ? "" : t; };
// A suggestion's failures: it replaces exactly the comment's lines, inside the diff, and changes them.
function suggestionFailures(f, facts, textOf) {
  const s = f.suggestion, at = anchorOf(f), id = f.id || "a finding";
  if (!s) return [];
  if (!at || s.path !== at.path || s.from !== at.from || s.to !== at.to) return [`${id}: its suggestion must cover exactly the lines of its first where`];
  if (!inDiff(facts, at)) return [`${id}: its suggestion is on lines outside the diff, where GitHub takes no suggestion`];
  if (!Array.isArray(s.lines) || s.lines.some(l => typeof l !== "string")) return [`${id}: its suggestion's lines must be strings`];
  const t = textOf(s.path) || [], old = t.slice(s.from - 1, s.to);
  if (old.length !== s.to - s.from + 1) return [`${id}: its suggestion's lines don't exist at the head`];
  if (old.join("\n") === s.lines.join("\n")) return [`${id}: its suggestion changes nothing`];
  // GitHub swaps exactly these lines. In code, a range that starts or ends inside a statement, or new lines whose
  // brackets don't close the way the old ones do, break the file. In Markdown or YAML a line that starts with "-"
  // or ":" goes on from nothing, so only code is checked.
  if (!CODE.test(s.path)) return [];
  const goesOn = l => /^\s*(\.(?!\.)|\)|\]|\}\s*[,)]|\+(?!\+)|&&|\|\||\?|:(?!:)|,)/.test(l || "");
  if (goesOn(t[s.to])) return [`${id}: its suggestion ends inside a statement: line ${s.to + 1} goes on from line ${s.to}, so end it where the statement ends`];
  if (goesOn(t[s.from - 1])) return [`${id}: its suggestion starts inside a statement: line ${s.from} goes on from line ${s.from - 1}, so start it where the statement starts`];
  if (bracketsOf(old) !== bracketsOf(s.lines)) return [`${id}: its suggestion's brackets don't open and close the way the lines it replaces do`];
  return [];
}
const CODE = /\.(js|mjs|cjs|ts|tsx|html|java|kt|kts|gradle|rs|go|cs|c|cc|cpp|h|hpp|py|smithy|dfy)$/;
// How many more brackets a block of code opens than it closes, outside strings and line comments.
function bracketsOf(lines) {
  let n = 0;
  for (const l of lines) {
    const code = l.replace(/\\./g, "").replace(/"[^"]*"|'[^']*'|`[^`]*`/g, "").replace(/\/\/.*$/, "");
    for (const ch of code) n += "([{".includes(ch) ? 1 : ")]}".includes(ch) ? -1 : 0;
  }
  return n;
}
// The map's failures: every changed file in exactly one changed part, each link between parts that exist, with a
// listed verb, and at most MAX_CHANGED changed parts when the PR has more files than that.
function mapFailures(j, facts) {
  const out = [], parts = Array.isArray(j.parts) ? j.parts : [], ids = new Set();
  for (const p of parts) {
    if (!p || !p.id || !KINDS.includes(p.kind) || !p.name) { out.push(`a part needs an id, a kind (${KINDS.join(", ")}) and a name`); continue; }
    if (ids.has(p.id)) out.push(`two parts have the id ${p.id}`);
    ids.add(p.id);
  }
  const changed = parts.filter(p => p && p.kind === "changed"), files = facts.files.map(f => f.path);
  for (const path of files) {
    const n = changed.filter(p => (p.paths || []).includes(path)).length;
    if (n !== 1) out.push(`${path} is in ${n} changed parts; every changed file is in exactly one`);
  }
  for (const p of changed) for (const path of p.paths || []) if (!files.includes(path)) out.push(`part ${p.id} holds ${path}, which the PR doesn't change`);
  if (files.length > MAX_CHANGED && changed.length > MAX_CHANGED) out.push(`there are ${changed.length} changed parts; group the ${files.length} files into at most ${MAX_CHANGED}`);
  for (const l of Array.isArray(j.links) ? j.links : []) {
    if (!l || !ids.has(l.from) || !ids.has(l.to)) out.push(`the link ${l && l.from}>${l && l.to} names a part that doesn't exist`);
    if (!l || !(l.verb in VERBS)) out.push(`the link ${l && l.from}>${l && l.to} has the verb "${l && l.verb}", which isn't in the list`);
  }
  return out;
}
// The affected parts whose name holds a changed part's whole name of two words or more, each to that changed part's id.
const plainName = n => String(n).toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(w => w && !["the", "dashboard", "dashboard's", "a"].includes(w)).join(" ");
function sameParts(parts) {
  const out = new Map(), changed = parts.filter(p => p.kind === "changed").map(p => [p.id, plainName(p.name)]).filter(([, n]) => n.split(" ").length >= 2);
  for (const p of parts.filter(x => x.kind === "affected")) {
    const n = ` ${plainName(p.name)} `, hit = changed.find(([, c]) => n.includes(` ${c} `));
    if (hit) out.set(p.id, hit[0]);
  }
  return out;
}
// The failure of a finding with a code fix but no suggestion: a blocker, should fix or nit whose comment goes inline
// (its first where is inside one diff hunk) needs a suggestion that passed its checks, or a nosuggestion saying why
// its fix isn't a change to those lines. A suggestion that failed its own checks is asked for again by those.
// "" when it needs none.
const FIXES = new Set(["block", "should", "nit"]);
function noSuggestionOf(f, facts) {
  if (!FIXES.has(f.sev) || !inDiff(facts, anchorOf(f)) || f.suggestion || String(f.nosuggestion || "").trim()) return "";
  return `${f.id || "a finding"}: its comment goes on lines in the diff, so give a suggestion that changes them, or say in nosuggestion why its fix isn't a change to them`;
}
// Checks Kiro's JSON j against the facts. textOf(path) answers a file's lines at the head (citedOf says which to
// read). Answers {failures, review}: failures say each thing that failed, for againOf; review is what passed, with
// every failing finding and suggestion dropped and counted, and the map replaced by groups of files when it failed.
// A title that failed only for its words, made to pass: code names split into plain words ("checkout-languages" to
// "checkout languages", "CmcTransitionTest" to "cmc transition test"), cut to 12 words. "" when that still fails.
function repairTitle(title, facts) {
  const t = String(title || "").replace(/\b([a-z]+(?:-[a-z]+)+)\b/g, w => w.replace(/-/g, " ")).replace(/\b([A-Za-z]*[a-z])([A-Z][A-Za-z0-9]*)\b/g, (w) => w.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase())
    .replace(/\b([a-z0-9]+(?:_[a-z0-9]+)+)\b/g, w => w.replace(/_/g, " ")).split(/\s+/).filter(Boolean).slice(0, 12).join(" ").replace(/[,;:]$/, "");
  return t && !A.internalOf(unquoted(t, facts), { quote: allowedOf(facts), plain: facts.title }).length ? t : "";
}
const titleOnly = fails => fails.length > 0 && fails.every(x => /: its (title (needs 1 to 12 words|uses names a reader doesn't know)|why needs one sentence)/.test(x));
// A why cut to its first sentence and MAX_WHY words, for the answer after the ask again.
const shortWhy = why => { const first = String(why).trim().split(/(?<=[.!?])\s+(?=[A-Z])/)[0], w = first.split(/\s+/);
  return w.length > MAX_WHY ? `${w.slice(0, MAX_WHY).join(" ").replace(/[,;:]$/, "")}…` : first; };
// repair: the answer after the one ask again, whose findings that fail only for their title keep a repaired title
// (repairTitle) rather than go, so a real finding isn't lost for its words.
function checkOf(j, facts, textOf, { repair = false } = {}) {
  if (!j || typeof j !== "object") return { failures: ["the answer isn't one JSON value in the schema"], review: null };
  const failures = [], dropped = [];
  const mapBad = mapFailures(j, facts);
  failures.push(...mapBad);
  const parts = mapBad.length ? folderParts(facts.files) : j.parts.map(p => ({ id: String(p.id), kind: p.kind, type: String(p.type || ""), name: String(p.name), sub: String(p.sub || ""), paths: p.kind === "changed" ? p.paths || [] : [] }));
  let links = mapBad.length ? [] : (j.links || []).map(l => ({ from: String(l.from), to: String(l.to), verb: l.verb }));
  // An affected part that names a changed part (like "Dashboard Stateful runs page" beside "Stateful runs page") is
  // that part: one box, with both boxes' links.
  const same = mapBad.length ? new Map() : sameParts(parts);
  if (same.size) {
    const to = id => same.get(id) || id, key = l => `${l.from}>${l.to}|${l.verb}`, kept = new Map();
    for (const l of links.map(l => ({ ...l, from: to(l.from), to: to(l.to) })).filter(l => l.from !== l.to)) kept.set(key(l), l);
    links = [...kept.values()];
    for (let i = parts.length - 1; i >= 0; i--) if (same.has(parts[i].id)) parts.splice(i, 1);
    for (const f of Array.isArray(j.findings) ? j.findings : []) if (f && Array.isArray(f.on)) f.on = f.on.map(o => String(o).split(">").map(to).join(">"));
  }
  const ids = new Set(parts.map(p => p.id)), seen = new Set(), findings = [];
  for (const f of Array.isArray(j.findings) ? j.findings : []) {
    // On a map that failed, a finding sits on the group of its first file.
    const g = mapBad.length && f && anchorOf(f) && parts.find(p => p.paths.includes(anchorOf(f).path));
    const on = mapBad.length ? (g ? [g.id] : []) : (Array.isArray(f && f.on) ? f.on.map(String) : []);
    // After the ask again, a pre that can't be true is set right rather than the finding dropped.
    if (repair && f && f.pre === true && (preWrong(f, facts) || newPartOf({ ...f, on }, facts, parts))) { failures.push(`${f.id}: pre is true on what this PR adds`); f.pre = false; }
    // A say of more than three sentences is asked for again, then left out: the finding stays without its comment.
    const sayBad = !!(f && f.say && sentences(f.say) > 3);
    if (sayBad) failures.push(`${f.id || "a finding"}: say has more than three sentences`);
    // After the ask again, a reword-only should fix is a nit.
    if (repair && f && f.sev === "should" && wordsOnly(f.fix)) { failures.push(`${f.id}: its fix only changes words`); f.sev = "nit"; }
    let fails = findingFailures({ ...f, on }, facts, textOf, ids, parts);
    // A blocker is never dropped: it stays with what failed noted, and only its wheres that exist.
    const keep = f && f.sev === "block" && fails.length > 0 && !(f.id && seen.has(f.id));
    if (keep) { failures.push(...fails); f.failed = fails; f.where = (f.where || []).filter(w => w && w.path && int(w.from) && int(w.to) && w.to >= w.from && textOf(w.path) && w.to <= textOf(w.path).length); fails = []; }
    const fixed = repair && titleOnly(fails) ? (fails.some(x => /: its title/.test(x)) ? repairTitle(f.title, facts) : String(f.title)) : "";
    if (fixed) { failures.push(...fails); f.title = fixed; f.why = shortWhy(f.why); fails = []; }
    if (f && f.id && seen.has(f.id)) fails.push(`two findings have the id ${f.id}`);
    if (fails.length) { failures.push(...fails); dropped.push({ id: (f && f.id) || "", title: (f && f.title) || "", why: fails[0] }); continue; }
    seen.add(f.id);
    const sf = suggestionFailures(f, facts, textOf);
    if (sf.length) { failures.push(...sf); dropped.push({ id: f.id, title: `the suggestion of “${String(f.title || "a finding")}”`, why: sf[0] }); }
    const at = anchorOf(f), noSugg = noSuggestionOf(f, facts);
    if (noSugg) failures.push(noSugg);
    findings.push({ id: String(f.id), sev: f.sev, title: String(f.title), on, where: (f.where || []).map(w => ({ path: w.path, from: w.from, to: w.to })),
      why: String(f.why), fix: String(f.fix || ""), breaks: String(f.breaks || ""), touches: (Array.isArray(f.touches) ? f.touches : []).map(String),
      say: sayBad ? "" : String(f.say || ""), failed: f.failed || [], suggestion: sf.length || !f.suggestion ? null : { path: f.suggestion.path, from: f.suggestion.from, to: f.suggestion.to, lines: f.suggestion.lines },
      nosuggestion: sf.length || !f.suggestion ? String(f.nosuggestion || "") : "",
      pre: f.pre === true, you: f.you === true || f.sev === "check", src: String(f.src || ""), inDiff: inDiff(facts, at), diff: diffOf(facts, at) });
  }
  findings.sort((a, b) => RANK[b.sev] - RANK[a.sev]);
  const verdict = String(j.verdict || "");
  let summary = String(j.summary || "");
  const sb = summaryBad(summary, facts);
  if (sb.length) { failures.push(`the summary uses names a reader doesn't know: ${sb.join(", ")}. Say "spec requirement", never "rule", and say what happens, not the test code's names`); if (repair) summary = repairSummary(summary, facts); }
  return { failures, review: { verdict, summary, parts, links, findings, mapChecked: !mapBad.length, questions: (Array.isArray(j.questions) ? j.questions : []).map(String).filter(Boolean), dropped } };
}
// The follow-up that sends the failures back to Kiro once.
const againOf = failures => [`Some of your answer failed the page's checks:`, ...failures.slice(0, 40).map(f => `- ${f}`),
  "Answer the whole JSON value again, in one ```json block, with each of these fixed. Read the files again where a path or line was wrong, and drop a finding you can't place on real lines."].join("\n");
// The follow-up for Kiro's questions: answer each from the CI facts first, then by reading, else leave it for the reader.
const askPromptOf = questions => [`Before the reader sees them, settle these questions you asked:`, ...questions.map((q, i) => `${i + 1}. ${q}`),
  "First look in what CI ran and showed (listed at the start) and read a failed job's log with gh, then the PRs a Test-Server-Override line names with gh, then the files in the clone. Answer one ```json block: {\"findings\": [...]} in the same finding schema, one per question:"
  + " sev answered with src naming the CI report or the file you read, or sev check when neither settles it, with fix saying what the reader should check or decide. Cite the lines the answer rests on in where."
  + " The why says what goes wrong if nobody checks; leave out what you searched and what you didn't find."].join("\n");

// Kiro's answers to its questions (askPromptOf's JSON j), checked like its findings and added to review: answered
// ones as Answered, the rest as You check. Answers {failures, review}.
function answersOf(review, j, facts, textOf) {
  const ids = new Set(review.parts.map(p => p.id)), taken = new Set(review.findings.map(f => f.id)), failures = [], findings = [...review.findings], dropped = [...review.dropped];
  let n = 0;
  for (const f of (j && Array.isArray(j.findings) ? j.findings : [])) {
    if (!f || typeof f !== "object") continue;
    let id = String(f.id || ""); while (!id || taken.has(id)) id = `Q${++n}`;
    taken.add(id);
    const sev = f.sev === "answered" ? "answered" : "check", on = (Array.isArray(f.on) ? f.on.map(String) : []).filter(o => o.split(">").every(p => ids.has(p)));
    const fails = findingFailures({ ...f, id, sev, on }, facts, textOf, ids, review.parts);
    if (fails.length) { failures.push(...fails); dropped.push({ id, title: String(f.title || ""), why: fails[0] }); continue; }
    const at = anchorOf(f);
    findings.push({ id, sev, title: String(f.title), on, where: (f.where || []).map(w => ({ path: w.path, from: w.from, to: w.to })), why: String(f.why), fix: String(f.fix || ""),
      breaks: "", touches: (Array.isArray(f.touches) ? f.touches : []).map(String), say: String(f.say || ""), suggestion: null, pre: f.pre === true, you: sev === "check",
      src: String(f.src || ""), inDiff: inDiff(facts, at), diff: diffOf(facts, at), asked: true });
  }
  findings.sort((a, b) => RANK[b.sev] - RANK[a.sev]);
  return { failures, review: { ...review, findings, dropped, questions: [] } };
}

// The whole review: the prompt, the checks, one ask again with what failed, then Kiro's questions to Kiro's read
// tools. ask(text) sends the first prompt and answers Kiro's words; more(text) sends a follow-up in the same
// conversation. read(path) answers a file's text at the head, or null. Answers the review with how it was made:
// {..., made: {turns, failed: [first failures], still: [failures after the retry], asked, answered}}.
async function reviewWith(facts, { ask, more, read, first = [] }) {
  facts = { ...facts };
  const cache = new Map();
  const load = async paths => { for (const p of paths) if (!cache.has(p)) { let t = null; try { t = await read(p); } catch { t = null; } cache.set(p, t === null || t === undefined ? null : String(t).replace(/\n$/, "").split("\n")); } };
  const textOf = p => cache.get(p) || null;
  const checked = async text => { const j = jsonOf(text); await load(citedOf(j)); return checkOf(j, facts, textOf); };
  await load(facts.files.filter(f => f.status !== "removed").map(f => f.path));
  facts = { ...facts, nearby: nearbyOf(facts, textOf) };
  let turns = 1, r = await checked(await ask(promptOf(facts, { read: first })));
  const failed = r.failures;
  if (r.failures.length) { turns++; const j2 = jsonOf(await more(againOf(r.failures))); await load(citedOf(j2)); const again = checkOf(j2, facts, textOf, { repair: true }); if (again.review) r = again; }
  if (!r.review) return null;
  let review = r.review;
  const still = r.failures, asked = review.questions;
  let answered = 0;
  if (asked.length) {
    turns++;
    let j = jsonOf(await more(askPromptOf(asked)));
    await load(citedOf(j));
    let a = answersOf(review, j, facts, textOf);
    // Answers that fail the checks go back to Kiro once too.
    if (a.failures.length) {
      turns++;
      const j2 = jsonOf(await more(againOf(a.failures)));
      await load(citedOf(j2));
      if (j2) { j = j2; a = answersOf(review, j, facts, textOf); }
    }
    answered = a.review.findings.filter(f => f.asked && f.sev === "answered").length;
    review = a.review;
  }
  const merge = blockersOf(facts);
  return { ...review, findings: [...merge, ...review.findings.filter(f => !merge.some(m => m.id === f.id))], made: { turns, failed, still, asked, answered } };
}

// The comment blocks of the changed files outside the diff that name a repo, a path or a language, at most
// MAX_NEARBY: a comment like "every server lives in the Python repo" that the PR's new lines can make wrong. A block
// is a run of comment lines, given whole so its sentence reads whole. textOf(path) answers a file's lines at the head.
const MAX_NEARBY = 16;
const BLANK = /^\s*(#|\/\/|\*|;)\s*$/;
const REPO = /[\w.-]+\/[\w./<>-]+|\b[a-z0-9]+(?:-[a-z0-9]+){2,}\b/;
const COMMENT = /^\s*(#|\/\/|\*|\/\*|<!--|--|;)/;
const NAMES = /[\w.-]+\/[\w./<>-]+|\b[a-z0-9]+(?:-[a-z0-9]+){2,}\b|\b(java|python|rust|go|golang|javascript|typescript|dafny|dotnet|\.net|c#|kotlin)\b/i;
function nearbyOf(facts, textOf) {
  const out = [];
  for (const f of facts.files) {
    const t = textOf(f.path);
    if (!t || f.status === "added" || !f.hunks.length) continue;
    const inHunk = n => f.hunks.some(([a, b]) => n >= a && n <= b);
    for (let i = 0; i < t.length; i++) {
      if (!COMMENT.test(t[i]) || inHunk(i + 1)) continue;
      let k = i;
      while (k + 1 < t.length && COMMENT.test(t[k + 1]) && !inHunk(k + 2)) k++;
      // A long block is split into its paragraphs, at blank comment lines, so a sentence deep in a header reads whole.
      for (let a = i; a <= k;) {
        let b = a; while (b < k && !BLANK.test(t[b + 1])) b++;
        const para = t.slice(a, b + 1).filter(l => !BLANK.test(l));
        if (para.some(l => NAMES.test(l))) out.push({ path: f.path, line: a + 1, to: b + 1, repo: para.some(l => REPO.test(l)), text: para.map(l => l.trim().replace(COMMENT, "").trim()).join(" ").slice(0, 400) });
        a = b + 1; while (a <= k && BLANK.test(t[a])) a++;
      }
      i = k;
    }
  }
  // Those that name a repo or a path first, since a PR that adds servers or repos makes them wrong most often.
  return [...out.filter(x => x.repo), ...out.filter(x => !x.repo)].slice(0, MAX_NEARBY).map(({ repo, ...x }) => x);
}
// The change view's lines that stop GitHub merging the PR (facts.blocking), as blockers of the review: on the page
// whatever Kiro wrote, so a PR that can't merge never reads "No blockers". Their ids are B1, B2, ...
const blockersOf = facts => (facts.blocking || []).map((text, i) => ({ id: `B${i + 1}`, sev: "block", title: text, on: [], where: [], why: "GitHub won't merge the PR until this is fixed.",
  fix: "", breaks: "the PR can't merge", touches: [], say: "", suggestion: null, pre: false, you: false, src: "the change view", inDiff: false, merge: true }));

// ---------- the map's parts when Kiro's map fails ----------
const dirOf = p => p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
const cutDir = (d, n) => d.split("/").slice(0, n).join("/");
// The changed files grouped by folder, at most MAX_CHANGED parts: the folders are cut shorter until they fit, and the
// smallest groups then go in one "Other files" part.
function folderParts(files) {
  const paths = files.map(f => f.path), depth = Math.max(0, ...paths.map(p => dirOf(p).split("/").length));
  let groups = null;
  for (let n = depth; n >= 1; n--) {
    const m = new Map();
    for (const p of paths) { const k = cutDir(dirOf(p), n); (m.get(k) || m.set(k, []).get(k)).push(p); }
    groups = m;
    if (m.size <= MAX_CHANGED) break;
  }
  let list = [...(groups || new Map([["", paths]])).entries()].sort((a, b) => b[1].length - a[1].length);
  if (list.length > MAX_CHANGED) list = [...list.slice(0, MAX_CHANGED - 1), ["", list.slice(MAX_CHANGED - 1).flatMap(([, ps]) => ps)]];
  return list.map(([d, ps], i) => ({ id: `g${i + 1}`, kind: "changed", type: "", paths: ps,
    name: ps.length === 1 ? ps[0].split("/").pop() : d ? `${d.split("/").pop()} (${ps.length} files)` : `Other files (${ps.length})`,
    sub: ps.length === 1 ? dirOf(ps[0]) || "the repo's root" : d || "several folders" }));
}

// ---------- the map's layout ----------
// The box sizes and where the three columns sit, in the SVG's units.
const W = 700, ROW = 56, TOP = 34;
const COLS = { 3: [[4, 236], [360, 540], [584, 696]], 2: [[4, 260], [440, 696]], 1: [[4, 360]] };
const plural = t => /s$/.test(t) ? t : /y$/.test(t) ? `${t.slice(0, -1)}ies` : `${t}s`;
// The middle column's head, for what is in it: "SERVERS IT ADDS" when every part is a server that a link adds,
// "SERVERS AND JOBS IT AFFECTS" for two kinds of part (a type's last word, so the head fits its column).
function headOf(kind, parts, links) {
  if (kind === "changed") return "CHANGED IN THIS PR";
  if (kind === "proof") return "PROOF";
  const types = [...new Set(parts.map(p => p.type).filter(Boolean))], ins = links.filter(l => parts.some(p => p.id === l.to)).map(l => l.verb);
  const what = types.length === 1 ? plural(types[0]) : types.length === 2 && parts.every(p => p.type) ? types.map(t => plural(t.split(" ").pop())).join(" and ") : "what";
  const verb = ins.length && ins.every(v => v === "adds") ? "adds" : "affects";
  return `${what} it ${verb}`.toUpperCase();
}
// Each part's place and each link's lines. Parts go in three columns by kind; each column's order cuts crossings
// (each part goes to the mean place of the parts it links to, in two sweeps); a part's links of one verb to the next
// column leave on one stem that fans out, with the verb written once on the stem.
function layoutOf(parts, links) {
  const kinds = KINDS.filter(k => parts.some(p => p.kind === k)), xs = COLS[kinds.length] || COLS[1];
  const col = {}, order = kinds.map(k => parts.filter(p => p.kind === k).map(p => p.id));
  parts.forEach(p => { col[p.id] = kinds.indexOf(p.kind); });
  const nb = id => links.flatMap(l => l.from === id ? [l.to] : l.to === id ? [l.from] : []).filter(x => col[x] !== col[id]);
  const rank = () => { const r = {}; order.forEach(o => o.forEach((id, i) => { r[id] = i - (o.length - 1) / 2; })); return r; };
  for (let sweep = 0; sweep < 2; sweep++) for (const c of [1, 2, 0, 1]) {
    if (!order[c]) continue;
    const r = rank(), mean = id => { const n = nb(id); return n.length ? n.reduce((s, x) => s + r[x], 0) / n.length : r[id]; };
    order[c] = order[c].map((id, i) => [id, mean(id), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(x => x[0]);
  }
  // A column with a link inside it leaves room on its left for the loop.
  const loops = links.filter(l => col[l.from] === col[l.to] && col[l.from] !== undefined);
  // A part's links of one verb inside its column share one lane: a stub left from its box, a line down the lane, and a
  // stub into each part it links to, with the verb written once at the stub. Each lane is its own distance out, so a
  // reader sees which box a line leaves.
  const laneKey = l => l.from + "|" + l.verb, lanes = new Map();
  for (const l of loops) { const c = col[l.from], k = laneKey(l); if (!lanes.has(k)) lanes.set(k, [...lanes.keys()].filter(x => col[x.split("|")[0]] === c).length); }
  // The gutter holds the lanes of the first column and, left of them, their longest word.
  const own = loops.filter(l => col[l.from] === 0), ownLanes = new Set(own.map(laneKey)).size;
  const gutter = own.length ? 16 + LANE * Math.min(ownLanes, MAX_LANES) + 6 * Math.max(...own.map(l => l.verb.length)) : 0;
  // A loop's word sits left of its loop, moved down past any word already there.
  const taken = [];
  const free = y => { while (taken.some(t => Math.abs(t - y) < 12)) y += 12; taken.push(y); return y; };
  const cols = kinds.map((k, c) => ({ kind: k, head: headOf(k, parts.filter(p => p.kind === k), links), x1: xs[c][0] + (c === 0 ? gutter : 0), x2: xs[c][1] }));
  const rows = Math.max(1, ...order.map(o => o.length)), height = TOP + rows * ROW + 8, box = {};
  order.forEach((o, c) => o.forEach((id, i) => {
    const p = parts.find(x => x.id === id), y = TOP + ROW / 2 + (i + (rows - o.length) / 2) * ROW;
    box[id] = { id, col: c, x1: cols[c].x1, x2: cols[c].x2, y, name: p.name, sub: p.sub, kind: p.kind };
  }));
  const edges = [], stems = [];
  const groups = new Map();
  for (const l of links) {
    const a = box[l.from], b = box[l.to];
    if (!a || !b) continue;
    const key = `${l.from}>${l.to}`;
    if (a.col === b.col) {
      const k = laneKey(l), i = lanes.get(k), x = a.x1, lx = x - 12 - LANE * Math.min(i, MAX_LANES - 1), first = !edges.some(e => e.kind === "loop" && laneKey(e) === k);
      // Its stub leaves the box a little above the middle and arrives a little below, so lines in and out don't meet.
      const y1 = a.y - 5, y2 = b.y + 5;
      edges.push({ key, from: l.from, to: l.to, verb: l.verb, kind: "loop", d: `M${x},${y1} L${lx},${y1} L${lx},${y2} L${x},${y2}`, end: [x, y2], dir: [1, 0],
        label: [lx - 3, first ? free(y1 + 4) : y1 + 4, "end"], ...(first ? {} : { quiet: true }) });
    } else if (b.col === a.col + 1) {
      const g = `${l.from}|${l.verb}`;
      (groups.get(g) || groups.set(g, []).get(g)).push({ l, key, a, b });
    } else {
      const [x1, x2] = a.col < b.col ? [a.x2, b.x1] : [a.x1, b.x2];
      edges.push({ key, from: l.from, to: l.to, verb: l.verb, kind: "direct", d: `M${x1},${a.y} L${x2},${b.y}`, end: [x2, b.y], dir: unit(x1, a.y, x2, b.y), label: [x1 + (x2 - x1) * 0.3, a.y + (b.y - a.y) * 0.3 - 4, "start"] });
    }
  }
  // A part's stems, one per verb, sit a little apart on its box's right side.
  const byPart = new Map();
  for (const [g, es] of groups) { const id = g.split("|")[0]; (byPart.get(id) || byPart.set(id, []).get(id)).push([g, es]); }
  for (const [id, list] of byPart) list.forEach(([g, es], i) => {
    const a = box[id], y = a.y + (i - (list.length - 1) / 2) * 12, gap = cols[a.col + 1].x1 - a.x2, sx = a.x2 + Math.max(30, gap * 0.42);
    const verb = es[0].l.verb, allUp = es.every(e => e.b.y < y);
    // Two stems of one part: the upper one's word above it, the lower one's below, so the words don't meet.
    const below = list.length > 1 ? i === list.length - 1 : allUp;
    stems.push({ part: id, verb, keys: es.map(e => e.key), d: `M${a.x2},${y} L${sx},${y}`, label: [a.x2 + 6, below ? y + 13 : y - 4, "start"] });
    for (const e of es) edges.push({ key: e.key, from: e.l.from, to: e.l.to, verb, kind: "branch", d: `M${sx},${y} L${e.b.x1},${e.b.y}`, end: [e.b.x1, e.b.y], dir: unit(sx, y, e.b.x1, e.b.y),
      badge: [sx + (e.b.x1 - sx) * 0.62, y + (e.b.y - y) * 0.62 + (e.b.y > y ? -4 : 12)] });
  });
  // A loop's badge goes under its word; a straight line's after its word.
  for (const e of edges) if (!e.badge) e.badge = e.kind === "loop" ? [e.label[0] - 6 * e.verb.length, e.label[1] + 12] : [e.label[0] + 6 * e.verb.length + 4, e.label[1]];
  return { width: W, height, cols, boxes: Object.values(box), edges, stems };
}
// How far apart lanes sit, and how many a column has room for before they share the outermost.
const LANE = 9, MAX_LANES = 6;
const unit = (x1, y1, x2, y2) => { const n = Math.hypot(x2 - x1, y2 - y1) || 1; return [(x2 - x1) / n, (y2 - y1) / n]; };
// How many pairs of lines between two columns cross: the order's cost, for the tests.
function crossingsOf(lay) {
  const at = Object.fromEntries(lay.boxes.map(b => [b.id, b]));
  const es = lay.edges.filter(e => at[e.from].col + 1 === at[e.to].col);
  let n = 0;
  for (let i = 0; i < es.length; i++) for (let j = i + 1; j < es.length; j++) {
    const [a, b] = [es[i], es[j]];
    if (at[a.from].col !== at[b.from].col || a.from === b.from || a.to === b.to) continue;
    if ((at[a.from].y - at[b.from].y) * (at[a.to].y - at[b.to].y) < 0) n++;
  }
  return n;
}

// ---------- the review GitHub takes ----------
// Where a finding's comment goes: inline on its lines when they sit inside one diff hunk, else in the review's summary
// with a link to the lines at the head.
function placeOf(f, facts) {
  const at = anchorOf(f);
  if (!at) return { inline: false, at: null, url: "" };
  const url = `https://github.com/${facts.repo}/blob/${facts.head}/${at.path}#L${at.from}${at.to !== at.from ? `-L${at.to}` : ""}`;
  return { inline: inDiff(facts, at), diff: diffOf(facts, at), at, url };
}
const linesWords = at => at.from === at.to ? `line ${at.from}` : `lines ${at.from}-${at.to}`;
// The event Kiro picks: Request changes only for a blocker, Approve only with no findings, else Comment.
const eventOf = findings => findings.some(f => f.sev === "block" && !f.pre) ? "REQUEST_CHANGES" : findings.filter(f => f.sev !== "answered").length ? "COMMENT" : "APPROVE";
// The review's summary: the verdict, then each comment whose lines aren't in the diff, with a link to them.
function summaryOf(verdict, drafts, facts) {
  const out = drafts.filter(d => !placeOf(d.finding, facts).inline);
  const s = [String(verdict || "").trim()];
  if (out.length) s.push("", "On lines this PR doesn't change:", ...out.map(d => { const p = placeOf(d.finding, facts); return p.at ? `- [${p.at.path.split("/").pop()} ${linesWords(p.at)}](${p.url}): ${d.text}` : `- ${d.text}`; }));
  return s.join("\n").trim();
}
// The one review that Post sends to POST repos/{repo}/pulls/{n}/reviews. drafts are [{finding, text, suggest}]: a
// suggest adds the finding's suggestion as a ```suggestion block. body is the summary as the reader left it.
function postOf(facts, { event, body, drafts }) {
  const comments = drafts.filter(d => placeOf(d.finding, facts).inline).map(d => {
    const at = placeOf(d.finding, facts).at, s = d.suggest && d.finding.suggestion;
    const text = s ? `${d.text}\n\n\`\`\`suggestion\n${s.lines.join("\n")}\n\`\`\`` : d.text;
    return { path: at.path, body: text, line: at.to, side: "RIGHT", ...(at.from !== at.to ? { start_line: at.from, start_side: "RIGHT" } : {}) };
  });
  return { commit_id: facts.head, event: event || "COMMENT", body: String(body || ""), comments };
}

// The h1: what the findings say, worst first, counted by code so it is always true.
function verdictOf(findings) {
  const now = findings.filter(f => !f.pre), n = s => now.filter(f => f.sev === s).length;
  const b = n("block"), s = n("should"), c = n("check");
  const first = b ? `${b} blocker${b === 1 ? "" : "s"}.` : "No blockers.";
  const rest = [s && `${s} should fix before merge.`, c && `${c} for you to check.`].filter(Boolean);
  return [first, ...(rest.length ? rest : [now.some(f => f.sev === "nit") ? "Only small things." : "Nothing to fix."])].join(" ");
}

const api = { noSuggestionOf, newPartOf, ciLineOf, nearbyOf, addedOf, diffOf, allAdded, overridesOf, summaryBad, suggestionFailures, VERBS, SEV, RANK, KINDS, MAX_CHANGED, SCHEMA, hunksOf, factsOf, blockersOf, modeOf, promptOf, jsonOf, citedOf, anchorOf, inDiff, checkOf, againOf, askPromptOf, answersOf, reviewWith,
  folderParts, layoutOf, crossingsOf, placeOf, eventOf, summaryOf, postOf, verdictOf, mapFailures };
if (node) module.exports = api;
else window.ChangeReview = api;
})();
