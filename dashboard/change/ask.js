// dashboard/change/ask.js: the one prompt that Ask Kiro sends, for any problem line, old-gaps line or thing.
// The prompt says what to do on its first line, then the facts: what it is about, its problems, what it is related
// to that needs a look, and the PRs, with the folders of the clones Kiro has open.
// Then the steps, a skill that helps if the reader has it, and that the agent shows the diff and pushes nothing.
// The steps are in the prompt, so it works without the skill.
// Every prompt stays inside the change, except an old-gaps line's, which says that the gaps are old.
(() => {
"use strict";
const node = typeof module !== "undefined";
const L = node ? require("./links.js") : window.ChangeLinks;
const P = node ? require("./problems.js") : window.ChangeProblems;
const T = node ? require("./things.js") : window.ChangeThings;

const LAST = "Show me the diff before you commit. Don't push or post anything.";
// The facts come from the change's CI, and every file they name has its path, so the chat needs no search.
const NO_SEARCH = "Every file above is named with its full path, or with the folder it is in: open it with your file-reading tool. "
  + "Don't search with find, grep or sed, and don't run git, gh or curl to look anything up: the branches, folders and "
  + "facts above already come from the change's CI.";
// GitHub tokens, as GitHub writes them. A fact can hold one by accident, like a clone's remote URL with a token
// in it, and a chat keeps what it is sent.
const TOKEN = /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g;
const and = xs => xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
const capped = (xs, n = 20) => xs.length > n ? [...xs.slice(0, n), `and ${xs.length - n} more`] : xs;

// "If you have the a skill, use it." for the skills a prompt names.
const skillLine = names => !names.length ? "" : `If you have the ${and(names)} skill${names.length === 1 ? ", use it" : "s, use them"}.`;

// The prompt from its task and its facts. A fact is [name, value], left out when the value is empty; a list
// value goes one item per line under its name.
function promptOf(task, facts, steps, skills) {
  const lines = [task, ""];
  for (const [name, value] of facts) {
    if (Array.isArray(value)) { if (value.length) lines.push(`${name}:`, ...value.map(v => `- ${v}`)); }
    else if (value !== undefined && value !== null && value !== "") lines.push(`${name}: ${value}`);
  }
  lines.push("", NO_SEARCH, ...steps.map((s, i) => steps.length === 1 ? s : `${i + 1}. ${s}`), ...(skills.length ? [skillLine(skills)] : []), LAST);
  return lines.join("\n").replace(TOKEN, "[token removed]");
}

// The folder of a repository's clone at sha. folders maps "repo@sha" and "repo" to a folder: two PRs of one
// repository, like rust#179 and rust#180, each have their own clone. When the clones say their sha, a clone at another
// commit may have other code at those lines, so code at a sha with no clone says it isn't cloned. A map with only
// "repo" says nothing of shas: its clone is used for any.
const dirOf = (folders, repo, sha) => {
  const atSha = Object.keys(folders).some(k => k.startsWith(`${repo}@`));
  return (sha && atSha ? folders[`${repo}@${sha}`] : folders[repo]) || "";
};
// The PRs a prompt names, each with its branch and the folder of its clone when Kiro has one open.
const prFacts = (links, repos, folders) => links.prs.filter(p => !repos || repos.includes(p.repo)).map(p =>
  `${p.repo}#${p.n} (branch ${p.head})${dirOf(folders, p.repo, p.sha) ? `, folder ${dirOf(folders, p.repo, p.sha)}` : ""}`);
// Every file that items point at, as "path:line", with the folder of its clone in front when Kiro has one open, so the
// chat opens each file at once. An item points at code with open.code ({repo, path, line}), or with a code thing's id
// ("repo|path:line"). Children count too.
function placesOf(items, folders) {
  const out = new Set();
  // folders null: the prompt goes to a Kiro on another machine, which has its own clones.
  const away = folders === null;
  const add = (repo, path, line, sha) => {
    if (!repo || !path) return;
    const dir = away ? "" : dirOf(folders, repo, sha);
    out.add(dir ? `${String(dir).replace(/\/$/, "")}/${path}${line ? `:${line}` : ""}` : `${path}${line ? ` line ${line}` : ""} in ${repo}${away ? "" : " (not cloned here)"}`);
  };
  const walk = i => {
    if (!i) return;
    const o = i.open || {};
    if (o.code) add(o.code.repo, o.code.path, o.code.line, o.code.sha);
    else if (o.kind === "code" && typeof o.id === "string") {
      const bar = o.id.indexOf("|"), colon = o.id.lastIndexOf(":");
      if (bar > 0 && colon > bar) add(o.id.slice(0, bar), o.id.slice(bar + 1, colon), o.id.slice(colon + 1));
    }
    (i.children || []).forEach(walk);
  };
  items.forEach(walk);
  return capped([...out.values()], 30);
}
// A view's items: its code, then its sections' items, shown and folded.
const itemsOf = v => v ? [...(v.code || []), ...v.sections.flatMap(s => [...s.shown, ...(s.more ? s.more.items : [])])] : [];
// An item's code: its block, or the lit lines of its file view.
const codeText = i => typeof i.code === "string" ? i.code : i.view ? i.view.lines.slice(i.view.line - 1, i.view.end).join("\n") : "";
// The source a view shows, like a test's body, so the chat has the code without opening anything. At most 80 lines.
const sourceOf = v => {
  const src = itemsOf(v).filter(i => codeText(i).trim()).map(i => `${i.text}:\n${codeText(i).replace(/\s+$/, "")}`).join("\n\n");
  const lines = src.split("\n");
  return lines.length > 80 ? [...lines.slice(0, 80), "…"].join("\n") : src;
};
// The repository a problem's file is in: its PR's, else its test's, else the one changed file of that path.
const repoOf = (p, links) => (p.pr && p.pr.split("#")[0]) || (p.thing && p.thing.kind === "test" && (L.get(links, "test", p.thing.id) || {}).repo)
  || ((fs => fs.length === 1 ? fs[0].repo : "")(links.files.filter(f => f.path === p.file)));
const stepsOf = kinds => [...new Set(kinds.map(k => P.KIND[k].steps)), "Write each fix in the folder of the PR it belongs to, on that PR's branch."];
const skillsOf = kinds => [...new Set(kinds.map(k => P.KIND[k].ask).filter(Boolean))];

// The prompt for one problem line, one old-gaps line, or one thing: {title, prompt}, or null.
// what is {line} (a problem line of problems.js linesOf, with its problems), {old} (an oldGapsOf line), or {kind, id}.
// A problem line's facts, as promptOf takes them, and the repositories of its PRs.
function lineFacts(line, links, problems, folders) {
  const ps = line.problems;
  const repos = [...new Set(ps.flatMap(p => [p.pr && p.pr.split("#")[0], ...(p.file ? links.files.filter(f => f.path === p.file).map(f => f.repo) : [])]).filter(Boolean))];
  const v = T.viewOf(links, problems, line.thing.kind, line.thing.id);
  const facts = [["Problem", line.full || line.text], ["About", v ? v.title : ""], ["Quote", v ? v.quote : ""],
    ["Each part", ps.length > 1 ? capped(ps.map(p => p.text)) : []],
    ["File", ps.length === 1 && ps[0].file ? `${ps[0].file}${ps[0].line ? ` line ${ps[0].line}${ps[0].end && ps[0].end !== ps[0].line ? `-${ps[0].end}` : ""}` : ""}` : ""],
    ["Languages", [...new Set(ps.flatMap(p => p.langs))].join(", ")], ...(ps.length === 1 ? ps[0].facts : []),
    ["Files", placesOf([...ps.filter(p => p.file).map(p => ({ open: { code: { repo: repoOf(p, links), path: p.file, line: p.line } } })),
      ...itemsOf(v)], folders)],
    ["Code", sourceOf(v)]];
  return { facts, repos };
}
function askFor(what, links, problems, folders = {}) {
  if (what.line) {
    const kinds = [...new Set(what.line.problems.map(p => p.kind))], { facts, repos } = lineFacts(what.line, links, problems, folders);
    facts.push(["PRs", prFacts(links, repos.length ? repos : null, folders)]);
    return { title: P.cut(what.line.text, 80), prompt: promptOf(`Fix this problem of the change ${links.source}.`, facts, stepsOf(kinds), skillsOf(kinds)) };
  }
  if (what.old) {
    const v = T.viewOf(links, problems, "component", what.old.component);
    // The component's old gaps: its rules the change doesn't touch, and the gaps of rules it does touch that are in
    // a language's code the change doesn't edit.
    const sec = v ? v.sections.find(s => s.id === "old") : null;
    const old = [...(sec ? [...sec.shown, ...(sec.more ? sec.more.items : [])].map(i => `${i.text} (${i.sub})`) : []),
      ...problems.filter(p => p.group === "old" && p.fields.component === what.old.component).map(p => p.text)];
    const comp = L.get(links, "component", what.old.component);
    return { title: P.cut(what.old.text, 80), prompt: promptOf(`These are old gaps in ${comp && comp.title || what.old.component}: the change ${links.source} didn't make them, and doesn't need to fix them. Say which are worth fixing, and how.`,
      [["Gaps from before this change", what.old.text], ["Its gaps from before this change", capped(old)]],
      ["Read each spec requirement and say whether a test or a duvet annotation should cite it, and where.", "Don't change any code."], ["duvet-annotation-patterns"]) };
  }
  const v = T.viewOf(links, problems, what.kind, what.id);
  if (!v) return null;
  const all = v.sections.flatMap(s => [...s.shown, ...(s.more ? s.more.items : [])].filter(i => ["bad", "warn"].includes(i.state)).map(i => `${s.name}: ${i.text}${i.sub ? ` (${i.sub})` : ""}`));
  const kinds = [...new Set(v.problems.map(l => l.kind))];
  const facts = [["About", v.title], ["Quote", v.quote], ["Problems", capped(v.problems.map(l => l.text))], ["To look at", capped(all)],
    ["Files", placesOf(itemsOf(v), folders)], ["Code", sourceOf(v)], ["PRs", prFacts(links, null, folders)]];
  const fix = v.problems.length > 0;
  // A test with nothing to fix gets the quick review: what it checks, then what it misses.
  const review = what.kind === "test"
    ? ["Say in one or two sentences what this test checks. Then list as warnings what it misses: a case of its spec requirement that it doesn't check, a check that can't fail, or code it doesn't run. Say \"No warnings\" when there are none."]
    : ["Read it and say whether anything about it is wrong or missing."];
  return { title: P.cut(`${v.name}: ${v.title}`, 80),
    prompt: promptOf(fix ? `Fix what the change ${links.source} gets wrong in this ${v.name.toLowerCase()}.` : `Review this ${v.name.toLowerCase()} in the change ${links.source}.`,
      facts, fix ? stepsOf(kinds) : review, fix ? skillsOf(kinds) : what.kind === "test" ? ["test-server-tests"] : skillsOf(kinds)) };
}

// The groups a fix-all prompt takes: the ones the change view counts as to fix, then the ones to look at.
const LOOK = new Set(["review", "unmeasured"]);
// One prompt that fixes the whole change, to paste into a Kiro on another machine, like Kiro Crew on a dev desktop:
// {count, prompt}. It holds each PR with its branch and head, each line of the change view to fix or to look at with
// the facts its own Ask Kiro has, and each open finding of Kiro's review. Its files are named by repository and path,
// not by this machine's folders. ids, when given, are the lines to take, like the boxes checked on a page; findings
// are Kiro's open findings, {pr, sev, title, why, fix, where: [{path, line, end}]}; login is the reader, whose PRs
// the other Kiro may push to.
function fixAllOf(links, problems, { ids = null, findings = [], login = "" } = {}) {
  const pick = l => !ids || ids.includes(l.id);
  const lines = P.groupsOf(problems).filter(g => g.counts || LOOK.has(g.id))
    .flatMap(g => P.linesOf(g.problems, links).filter(pick).map(line => ({ line, look: !g.counts })));
  const SEVS = { block: "Blocker", should: "Should fix", nit: "Nit", check: "You check" };
  const open = findings.filter(f => SEVS[f.sev]);
  const pad = (s, n = 3) => String(s).split("\n").map(x => `${" ".repeat(n)}${x}`).join("\n");
  const item = (n, { line }) => {
    const out = [`${n}. ${line.full || line.text}`];
    for (const [name, value] of lineFacts(line, links, problems, null).facts.slice(1).filter(([k, v]) => !(k === "About" && v === (line.full || line.text)))) {
      if (Array.isArray(value)) { if (value.length) out.push(pad(`${name}:`), ...value.map(v => pad(`- ${v}`, 5))); }
      else if (value !== undefined && value !== null && value !== "") out.push(String(value).includes("\n") ? `${pad(`${name}:`)}\n${pad(value, 5)}` : pad(`${name}: ${value}`));
    }
    return out.join("\n");
  };
  const prName = id => (links.prs.find(p => p.id === id) || {}).name || id;
  const finding = (n, f) => [`${n}. ${SEVS[f.sev]}, ${prName(f.pr)}: ${f.title}`, ...(f.why ? [pad(`Why: ${f.why}`)] : []), ...(f.fix ? [pad(`${f.sev === "check" ? "Check" : "Fix"}: ${String(f.fix).replace(/^(?:Decide|Check|Fix):\s*/, "")}`)] : []),
    ...((f.where || []).length ? [pad(`Lines: ${f.where.map(w => `${w.path} line ${w.line}${w.end && w.end !== w.line ? `-${w.end}` : ""}`).join(", ")} in ${String(f.pr).split("#")[0]}`)] : [])].join("\n");
  const mine = p => !login || !p.author || p.author === login;
  const prs = links.prs.filter(p => p.state === "open").map(p => `- ${p.name}: ${p.url || `${p.repo}#${p.n}`}, branch ${p.head} at ${String(p.sha || "").slice(0, 7)}, base ${p.base || "main"}${mine(p) ? "" : `, ${p.author}'s PR`}`);
  const fix = lines.filter(x => !x.look), look = lines.filter(x => x.look);
  const kinds = [...new Set(lines.flatMap(x => x.line.problems.map(p => p.kind)))];
  let n = 0;
  const parts = [`Fix what is left on the change ${links.source}. The Crypto Tools dashboard found each item below in the change's CI${open.length ? " and in Kiro's review" : ""}.`, "",
    "The change's PRs:", ...prs];
  if (fix.length) parts.push("", "To fix:", "", fix.map(x => item(++n, x)).join("\n\n"));
  if (look.length) parts.push("", "To look at (each may need no change; say why when it doesn't):", "", look.map(x => item(++n, x)).join("\n\n"));
  if (open.length) parts.push("", "Kiro's review:", "", open.map(f => finding(++n, f)).join("\n\n"));
  const steps = ["For each PR, use a clone of its repository under ~/workplace, or clone it, and work in a git worktree of its branch at origin.",
    ...new Set(kinds.map(k => P.KIND[k].steps).filter(Boolean)),
    "Fix each item in the PR it belongs to, in that repository's style. Run the checks its CI runs on what you changed, and fix what fails.",
    "Commit each fix and push it to its PR's branch as a fast-forward. Before a push, check that the PR has no approval; when it has one, don't push, and tell me.",
    ...(prs.some(x => /'s PR$/.test(x)) ? ["Never push to a PR that isn't mine: say what its author should change."] : []),
    "When you are done, list every item by its number: the commit that fixes it, or why you left it."];
  parts.push("", "How to work:", ...steps.map((s, i) => `${i + 1}. ${s}`));
  const skills = [...new Set(kinds.map(k => P.KIND[k].ask).filter(Boolean))];
  if (skills.length) parts.push(skillLine(skills));
  return { count: n, prompt: parts.join("\n").replace(TOKEN, "[token removed]") };
}

// Line numbers as ranges, like "4-9, 12".
const rangesOf = ns => {
  const xs = [...new Set(ns)].sort((a, b) => a - b), out = [];
  for (const n of xs) { const last = out[out.length - 1]; if (last && n === last[1] + 1) last[1] = n; else out.push([n, n]); }
  return out.map(([a, b]) => a === b ? `${a}` : `${a}-${b}`).join(", ");
};
// The review a change gets when it loads, so the chat has read it before the reader types: {title, prompt}. It names
// the first line, every line of the change view by group, each PR, and each changed file with its full path and the
// lines the PR changes, so the chat reads files instead of running git.
// key (reviewKey) says which change and heads the review is of.
// reply: the review ends with its verdicts as a ```json block, which the Kiro extension reads for its side bar's
// "✦ Kiro reviewed this change" row and its review page.
// read: the full paths of the crypto-dev agent's files on what each part of a change is for (READ_FIRST), which the
// review reads before anything else. Without them, the review names those files.
const READ_FIRST = ["crypto-tools-parts.md", "crypto-tools-checks.md", "correctness-driven-development.md"];
function reviewOf(links, problems, folders = {}, { reply = false, read = [] } = {}) {
  const lines = P.groupsOf(problems).flatMap(g => P.linesOf(g.problems, links).map(l => `${g.name}: ${l.text}`));
  const files = links.prs.flatMap(p => links.files.filter(f => f.pr === p.id).map(f => {
    const at = placesOf([{ open: { code: { repo: f.repo, path: f.path } } }], folders)[0];
    const changed = (f.lines || []).length ? `, changed lines ${rangesOf(f.lines)}` : "";
    return `${p.name}: ${at}${changed} (${f.status}, +${f.adds ?? "?"} -${f.drops ?? "?"})`;
  }));
  const facts = [["First line", P.verdictOf(problems, links).text], ["The change view", capped(lines, 40)],
    ["PRs", links.prs.map(p => `${p.name}: ${p.title} (${p.draft ? "draft" : p.state}, branch ${p.head}${folders[p.repo] ? `, folder ${folders[p.repo]}` : ""})`)],
    ["Changed files", capped(files, 80)]];
  // Each spec requirement the change's new tests cite, with those tests, so the review can say whether they test it
  // all the way: every case in its words, on both sides.
  const cited = links.rules.filter(r => r.tests.some(id => (L.get(links, "test", id) || {}).added)).map(r => {
    const tests = r.tests.map(id => L.get(links, "test", id)).filter(t => t && t.added).map(t => `${P.testName(t)} (${placesOf([{ open: { code: { repo: t.repo, path: t.path, line: t.bodyLine || t.line } } }], folders)[0]})`);
    return `“${P.cut(P.quoteOf(r.quote), 200)}” (${r.spec}#${r.section}): ${tests.join("; ")}`;
  });
  if (cited.length) facts.push(["Spec requirements the new tests cite, with their tests", capped(cited, 40)]);
  // The new tests by name, so a note on one names it as listed here and the extension finds its page.
  const added = links.tests.filter(t => t.added);
  if (added.length) facts.push(["New tests", capped(added.map(t => P.testName(t)), 60)]);
  const steps = [`First read ${read.length ? read.join(", ") : `${READ_FIRST.join(", ")} from the crypto-dev agent's context`} in full. They say what the spec, duvet, the test servers, known bugs, coverage, mutation testing, fuzz runs and stateful runs are each for, and what each check means.`,
    "Read each changed file at its path, at the lines it lists.",
    "Read .kiro/steering/crypto-tools-change.md in a PR's folder for the tests, spec requirements and results.",
    ...(cited.length ? [
      "For each spec requirement the new tests cite: list every case its words name (each condition, both sides: succeeds and fails, empty, one and many, the limits, and not provided for a MAY), then match each case to a test and its line. Use the change's facts too: whether each test runs the requirement's code, its mutants caught, its branches taken, and whether the fuzz runs vary its inputs.",
      "Give each of those spec requirements one verdict: Covered (every case has a test, and the facts agree), Missing a case (name each case no test checks), or Needs you (you can't decide; say what I should decide or check). Never say Covered when you aren't sure."] : []),
    PLAIN,
    "Don't ask about tests a known bug skips: known bugs are tracked already.",
    "Write a short review: what each PR does in one line; what's wrong, worst first, each with its file and line; the spec requirements' verdicts, Needs you first; and what I should look at myself.",
    ...((cited.length || added.length) && reply ? [`Then end the review with those verdicts as one \`\`\`json block: {"key": "${reviewKey(links)}", "verdicts": [{"rule": "<spec>#<section> as listed above", "quote": "<the spec requirement's words as listed above>", "name": "<the spec requirement in 3 to 8 of its own words, like block until a slot is free or the key is in the cache>", "verdict": "Covered", "Missing a case" or "Needs you", "ask": "<for Needs you: one short question or instruction, what I should decide or check, starting Decide: or Check:, like Decide: should Go and Python run the fail case of 'MUST provide an AWS KMS SDK client'?>", "why": "<one short sentence: what you couldn't tell, like Why: no test sends an empty list of grant tokens.>", "missing": ["<for Missing a case: each case no test checks, in plain words, like no test where the first two EDKs fail>"], "tests": ["<each test you looked at, by its name as listed above>"]}], "notes": [{"test": "<a new test's name as listed above>", "note": "<one plain sentence on what it misses or gets wrong>"}]}. Give a note only for a new test you have something to say about.`] : []),
    "Then stop, and wait for my questions."];
  return { title: P.cut(`Review ${links.source}`, 80), prompt: promptOf(`Review the change ${links.source}, then wait for my questions.`, facts, steps, ["library-pr-review", "test-server-tests"]) };
}
// How Kiro writes the review's words, which a reader who never saw the test code reads.
const PLAIN = "Write every line for a reader who has never seen the test code. Never use a test's internal names, ids of spec "
  + "requirements, known bugs or models, the names of maps or runs, or labels you made up (like the key-appears case, "
  + "storm-hit-waited, the transition map or the stateful parallel runs). Say it in the spec requirement's own words and "
  + "the reader's words: a get, a put, the cache, the clock, a second caller. An ask is one short question or instruction; "
  + "a why is one short sentence.";
// Words of the test code a reader doesn't know: a lower-case word joined by hyphens (storm-hit-waited, key-appears),
// a name in camelCase or snake_case (CmcStatefulTest, key_inflight), and the names of the stateful tests' parts
// (the transition map, a cell, the stateful parallel runs). ids are more names of the change (tests, models, known
// bugs), caught in their own spelling or as words. Ordinary words joined by hyphens (fan-out, read-only) are fine,
// and so is any word of the spec requirement's quote.
const HYPHEN_OK = new Set(["fan-out", "built-in", "read-only", "write-only", "time-to-live", "end-to-end", "up-to-date", "out-of-date",
  "back-off", "in-flight", "in-memory", "round-trip", "follow-up", "opt-in", "opt-out", "plug-in", "set-up", "look-up", "sign-in",
  "so-called", "first-time", "long-lived", "short-lived", "per-call", "per-key", "e-mail", "x-ray", "known-bug", "known-bugs"]);
const PREFIX_OK = /^(non|re|pre|multi|sub|self|cross|co|de|un|semi|anti|over|under|out|one|two|three|single|double|half|well|mid|zero)-/;
// "rule" too: on screen it is a spec requirement.
const INTERNAL = /\b(transition maps?|cells?|stateful|parallel runs?|the model|checker|shrink(?:s|ing)?|shrunk|fuzz rules?|input spaces?|fixed runs?|rules?)\b/gi;
// plain, when given, is the only text that excuses an INTERNAL word: a PR's description may use its own test words,
// which a reader still doesn't know, so only its title does.
function internalOf(line, { quote = "", ids = [], plain } = {}) {
  const text = String(line || ""), q = String(quote || "").toLowerCase(), out = new Set();
  const add = w => { if (!q.includes(w.toLowerCase())) out.add(w); };
  const p = plain === undefined ? q : String(plain).toLowerCase();
  for (const w of text.match(/\b[a-z]+(?:-[a-z]+)+\b/g) || []) if (!HYPHEN_OK.has(w) && !PREFIX_OK.test(w)) add(w);
  for (const w of text.match(/\b[A-Za-z]*[a-z][A-Z][A-Za-z0-9]*\b|\b[a-z0-9]+(?:_[a-z0-9]+)+\b/g) || []) add(w);
  for (const w of text.match(INTERNAL) || []) if (!new RegExp(`\\b${w.toLowerCase()}\\b`).test(p)) out.add(w);
  for (const id of ids.map(String).filter(x => /[-_]|[a-z][A-Z]/.test(x))) {
    const spaced = id.replace(/([a-z])([A-Z])/g, "$1 $2").split(/[-_\s]+/).join(" ").toLowerCase();
    if (text.includes(id)) add(id);
    else if (spaced.includes(" ") && new RegExp(`\\b${spaced.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text)) add(spaced);
  }
  return [...out];
}

// Kiro's whole review JSON (reviewOf's), for the review page: every verdict worst first (Needs you, then Missing a
// case, then Covered), each with an id of its own, Kiro's ask, why and missing cases, its spec requirement's id when
// one matches, and the ids of the tests it names; and notes, Kiro's words on single tests, by test id. null when the
// JSON is of another change or heads. name is the spec requirement in a few words. A review saved before the verdicts
// were renamed says Needs a person and Gaps.
const RANK = { "Needs you": 0, "Missing a case": 1, Covered: 2 };
const RENAMED = { "Needs a person": "Needs you", Gaps: "Missing a case" };
// One of Kiro's lines: one line, without the label the page puts before it.
const lineOf = (text, label) => String(text || "").replace(/\s+/g, " ").trim().replace(new RegExp(`^${label}:\\s*`, "i"), "").slice(0, 300);
// A Needs you about a test a known bug skips: known bugs are tracked, so the review doesn't ask about them.
const aboutKnownBug = v => v.verdict === "Needs you" && /known bug/i.test(`${v.ask} ${v.why}`);
// A short id from text: the same spec requirement gets the same id in every review, so its acknowledgement stays.
const idOf = text => { let h = 2166136261; for (const ch of String(text)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; } return h.toString(36); };
function reviewModelOf(json, links, ruleByText) {
  let j;
  try { j = typeof json === "string" ? JSON.parse(json) : json; } catch { return null; }
  if (!j || j.key !== reviewKey(links)) return null;
  const tests = links.tests.filter(t => t.added), ids = links.tests.flatMap(t => [t.name, t.id]).filter(Boolean);
  // The words of every spec requirement of the change read fine, like an operation's name (GetCacheEntry).
  const quotes = (links.rules || []).map(r => r.quote || "").join(" ");
  // A test as Kiro names it: its name as the prompt listed it, else the one new test whose name ends with it.
  const testOf = name => { const n = String(name || "").trim(); if (!n) return null;
    const exact = tests.find(t => P.testName(t) === n); if (exact) return exact;
    const ends = tests.filter(t => P.testName(t).endsWith(n) || String(t.name) === n); return ends.length === 1 ? ends[0] : null; };
  const verdicts = (Array.isArray(j.verdicts) ? j.verdicts : []).map(v => v && { ...v, verdict: RENAMED[v.verdict] || v.verdict })
    .filter(v => v && typeof v.quote === "string" && v.verdict in RANK).map(v => {
    const [spec, section] = String(v.rule || "").split("#");
    const rule = ruleByText ? ruleByText(links, spec, section, v.quote) : null;
    const named = (Array.isArray(v.tests) ? v.tests : []).map(testOf).filter(Boolean);
    const missing = (Array.isArray(v.missing) ? v.missing : v.missing ? [v.missing] : []).map(m => lineOf(m, "Missing")).filter(Boolean);
    // A line that uses the test code's names is left out, and unclear says which names, so the page says why.
    const quote = P.cut(P.quoteOf(v.quote), 200), unclear = new Set();
    const plain = x => { const bad = internalOf(x, { quote: `${v.quote} ${quotes}`, ids }); bad.forEach(w => unclear.add(w)); return bad.length ? "" : x; };
    return { id: idOf(`${v.rule || ""}|${v.quote}`), verdict: v.verdict, spec: spec || "", section: section || "",
      quote, name: plain(lineOf(v.name, "Name").slice(0, 80)), ask: plain(lineOf(v.ask, "Ask")), why: plain(lineOf(v.why, "Why")),
      missing: missing.map(plain).filter(Boolean), rule: rule ? rule.id : "", tests: [...new Set(named.map(t => t.id))], unclear: [...unclear] };
  }).filter(v => !aboutKnownBug(v)).filter((v, i, all) => all.findIndex(x => x.id === v.id) === i).sort((a, b) => RANK[a.verdict] - RANK[b.verdict]);
  const notes = (Array.isArray(j.notes) ? j.notes : []).map(n => n && { test: testOf(n.test), note: String(n.note || "").slice(0, 400) })
    // A note shows on the test's side bar row and page, so one with the test code's names is left out too.
    .filter(n => n && n.test && n.note && !internalOf(n.note, { quote: quotes, ids }).length).map(n => ({ test: n.test.id, note: n.note }));
  return { verdicts, notes };
}
// The follow-up that asks Kiro to say again, plainly, the lines reviewModelOf left out for the test code's names: ""
// when it left none out. Kiro answers with the whole JSON block again.
function plainAgainOf(model) {
  const bad = ((model || {}).verdicts || []).filter(v => (v.unclear || []).length);
  if (!bad.length) return "";
  return [`Some lines of your verdicts use names a reader doesn't know: ${and([...new Set(bad.flatMap(v => v.unclear))])}. ${PLAIN}`,
    `Write the same \`\`\`json block again, with every line in plain words, for ${bad.length === 1 ? "this spec requirement" : "these spec requirements"} and the rest as they were:`,
    ...bad.map(v => `- “${v.quote}”`)].join("\n");
}
// Which change and heads a review on load was for: a new one runs only for another change or a moved head.
const reviewKey = links => `${links.source}|${links.prs.map(p => `${p.repo}#${p.n}@${p.sha}`).sort().join(",")}`;

// What an Ask Kiro button's id is about: a problem line's id, an old-gaps line's id, or "kind|id" of a thing.
function whatOf(id, links, problems) {
  for (const g of P.groupsOf(problems)) { const line = P.linesOf(g.problems, links).find(l => l.id === id); if (line) return { line }; }
  const p = problems.find(x => x.id === id);
  if (p) return { line: { problems: [p], text: p.text, thing: p.thing } };
  const old = P.oldGapsOf(links).find(o => o.id === id);
  if (old) return { old };
  const at = id.indexOf("|");
  return { kind: id.slice(0, at), id: id.slice(at + 1) };
}
const askOf = (id, links, problems, folders = {}) => askFor(whatOf(id, links, problems), links, problems, folders);

// The change as a Kiro steering file, which every chat in a clone of the change starts with: its PRs, the first
// line and each line under it, its new tests with each language's result, the rules they cite and each PR's files,
// each file by its full path in its clone. folders maps a repository to its clone. tools names the chat tools that
// give more. At most MAX_STEERING lines: a long list ends with how many more, and which tool gives them.
const MAX_STEERING = 300;
function steeringOf(links, problems, folders = {}, tools = []) {
  const at = (repo, path, line) => folders[repo] ? `${String(folders[repo]).replace(/\/$/, "")}/${path}${line ? `:${line}` : ""}` : `${path}${line ? ` line ${line}` : ""} in ${repo} (not cloned here)`;
  const m = T.changeOf(links, problems), list = T.prListOf(links, problems), out = [];
  const part = (head, lines, n = 40, more = "") => { if (!lines.length) return; out.push("", `## ${head}`, ...lines.slice(0, n).map(l => `- ${l}`));
    if (lines.length > n) out.push(`- and ${lines.length - n} more${more ? `: ${more}` : ""}`); };
  out.push("---", "inclusion: always", "---", `# The change ${links.source}`, "",
    "Crypto Tools' dashboard wrote this file from the change's CI. Answer from it; don't search for these facts with find, grep, sed, gh or curl.", "",
    m.verdict.text);
  part("PRs", list.rows.map(r => `${r.name} (${r.url}), branch ${(L.get(links, "pr", r.id) || {}).head || "?"}${(d => d ? `, folder ${d}` : "")(dirOf(folders, r.id.split("#")[0], (L.get(links, "pr", r.id) || {}).sha))}: `
    + [r.state.text, `checks ${r.checks.text}${r.checks.why ? ` (${r.checks.why})` : ""}`, `review ${r.review.text}`, r.waits ? `merges after ${r.waits.name}` : "", r.conflicts.kind === "here" ? "merge conflicts" : ""].filter(Boolean).join(" · ")));
  for (const g of m.groups) part(g.name, g.lines.map(x => `${x.text}${x.tip ? ` (${x.tip})` : ""}`));
  const tests = links.tests.filter(t => t.added);
  const byFile = new Map();
  for (const t of tests) (byFile.get(`${t.repo}|${t.path}`) || byFile.set(`${t.repo}|${t.path}`, []).get(`${t.repo}|${t.path}`)).push(t);
  for (const [k, ts] of byFile) {
    const [repo, path] = [k.slice(0, k.indexOf("|")), k.slice(k.indexOf("|") + 1)];
    const v = T.viewOf(links, problems, "testfile", k), grid = v ? v.sections.find(s => s.id === "grid") : null;
    const rows = grid ? grid.shown.filter(g => g.grid).flatMap(g => g.grid.rows.map(r => ({ r, cols: g.grid.cols }))) : [];
    part(`Tests in ${at(repo, path)}`, ts.map(t => { const x = rows.find(y => y.r.row === t.id);
      const res = x ? x.cols.map((l, i) => `${l} ${x.r.cells[i].text}${x.r.cells[i].why ? ` (${x.r.cells[i].why})` : ""}`).join(", ") : "";
      return `${P.testName(t)}, lines ${t.bodyLine || t.line}-${t.end || t.line}${res ? `: ${res}` : ""}`; }), 30, "the tests tool lists them");
  }
  part("Spec requirements the tests or code cite", links.rules.filter(r => r.touched).map(r => `“${P.cut(P.quoteOf(r.quote), 160)}” (${r.spec}#${r.section})`), 40, "rule_status gives each one");
  for (const p of links.prs) {
    const groups = T.filesOfPr(links, p, problems).groups;
    part(`Files of ${p.name}`, groups.flatMap(g => g.children.map(c => `${g.text}: ${at(p.repo, c.file ? c.file.path : c.text)}${c.state === "bad" ? " (has a thing to fix)" : ""}`)), 25);
  }
  if (tools.length) out.push("", "## More detail", `Crypto Tools' read-only chat tools give more: ${tools.join(", ")}. Use them, not shell commands.`);
  const text = out.length > MAX_STEERING ? [...out.slice(0, MAX_STEERING - 1), "… (cut to fit: the chat tools give the rest)"] : out;
  return text.join("\n").replace(TOKEN, "[token removed]") + "\n";
}

const api = { internalOf, PLAIN, plainAgainOf, askFor, askOf, fixAllOf, whatOf, promptOf, placesOf, reviewOf, reviewKey, reviewModelOf, READ_FIRST, skillLine, steeringOf, MAX_STEERING, LAST, NO_SEARCH, TOKEN };
if (node) module.exports = api;
else window.ChangeAsk = api;
})();
