// dashboard/change/ask.js: the one prompt that Ask Kiro sends, for any problem and any thing. The prompt says
// what to do on its first line, then the facts: the thing, its problems, what it is related to that needs a
// look, the PRs and the folders of their clones, then the steps, a skill that helps if the reader has it, and
// that the agent shows the diff and pushes nothing. The steps are in the prompt, so it works without the skill.
(() => {
"use strict";
const node = typeof module !== "undefined";
const L = node ? require("./links.js") : window.ChangeLinks;
const P = node ? require("./problems.js") : window.ChangeProblems;
const T = node ? require("./things.js") : window.ChangeThings;

const LAST = "Show me the diff before you commit. Don't push or post anything.";
// GitHub tokens, as GitHub writes them. A fact can hold one by accident, like a clone's remote URL with a token
// in it, and a chat keeps what it is sent.
const TOKEN = /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g;
const and = xs => xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;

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
  lines.push("", ...steps.map((s, i) => steps.length === 1 ? s : `${i + 1}. ${s}`), ...(skills.length ? [skillLine(skills)] : []), LAST);
  return lines.join("\n").replace(TOKEN, "[token removed]");
}

// The PRs and clones a prompt names. folders maps a repository to its clone's folder, when Kiro knows one.
const prFacts = (links, repos, folders) => links.prs.filter(p => !repos || repos.includes(p.repo)).map(p =>
  `${p.repo}#${p.n} (branch ${p.head}): ${folders[p.repo] ? `folder ${folders[p.repo]}` : "no clone open"}`);

// The prompt for one problem, or for one thing: {title, prompt}. what is {problem} or {kind, id}.
// folders is {repo: folder} for the clones Kiro has open.
function askFor(what, links, problems, folders = {}) {
  if (what.problem) {
    const p = what.problem, k = P.KIND[p.kind];
    const v = T.viewOf(links, problems, p.thing.kind, p.thing.id);
    const repos = [...new Set([p.pr && L.get(links, "pr", p.pr) ? L.get(links, "pr", p.pr).repo : null, ...(p.file ? links.files.filter(f => f.path === p.file).map(f => f.repo) : [])].filter(Boolean))];
    const facts = [["Problem", p.text], ["About", v ? v.title : ""], ["File", p.file ? `${p.file}${p.line ? ` line ${p.line}${p.end && p.end !== p.line ? `-${p.end}` : ""}` : ""}` : ""],
      ["Languages", p.langs.join(", ")], ...p.facts.map(([n, val]) => [n, val]), ["PRs", prFacts(links, repos.length ? repos : null, folders)]];
    return { title: P.cut(p.text, 80), prompt: promptOf(`Fix this problem with the change ${links.source}.`, facts, stepsOf(k), k.ask ? [k.ask] : []) };
  }
  const v = T.viewOf(links, problems, what.kind, what.id);
  if (!v) return null;
  const bad = v.sections.flatMap(s => s.items.filter(i => ["bad", "warn"].includes(i.state)).map(i => `${s.name}: ${i.text}${i.sub ? ` (${i.sub})` : ""}`));
  const skills = [...new Set(v.problems.map(p => P.KIND[p.kind].ask).filter(Boolean))];
  const facts = [["About", v.title], ["Its problems", v.lines.map(l => l.text)], ["What needs a look", bad.slice(0, 40)], ["PRs", prFacts(links, null, folders)]];
  const steps = v.problems.length ? [...new Set(v.problems.map(p => P.KIND[p.kind].steps))] : ["Read it and say whether anything about it is wrong or missing."];
  return { title: P.cut(`${v.name}: ${v.title}`, 80),
    prompt: promptOf(v.problems.length ? `Fix what is wrong with this ${v.name.toLowerCase()} in the change ${links.source}.`
      : `Review this ${v.name.toLowerCase()} in the change ${links.source}.`, facts, steps, skills) };
}
const stepsOf = k => [k.steps, "Write the fix in the folder of the PR it belongs to, on that PR's branch."];

const api = { askFor, promptOf, skillLine, LAST, TOKEN };
if (node) module.exports = api;
else window.ChangeAsk = api;
})();
