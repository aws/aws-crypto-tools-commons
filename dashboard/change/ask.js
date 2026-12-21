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
  + "Don't search with find, grep or sed, and don't run gh or curl. The facts above already come from the change's CI.";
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

// The PRs a prompt names, each with its branch and the folder of its clone when Kiro has one open. folders maps
// a repository to that folder.
const prFacts = (links, repos, folders) => links.prs.filter(p => !repos || repos.includes(p.repo)).map(p =>
  `${p.repo}#${p.n} (branch ${p.head})${folders[p.repo] ? `, folder ${folders[p.repo]}` : ""}`);
// Every file that items point at, as "path:line", with the folder of its clone in front when Kiro has one open, so the
// chat opens each file at once. An item points at code with open.code ({repo, path, line}), or with a code thing's id
// ("repo|path:line"). Children count too.
function placesOf(items, folders) {
  const out = new Map();
  const add = (repo, path, line) => {
    if (!repo || !path) return;
    const where = folders[repo] ? `${String(folders[repo]).replace(/\/$/, "")}/${path}${line ? `:${line}` : ""}`
      : `${path}${line ? ` line ${line}` : ""} in ${repo} (not cloned here)`;
    if (!out.has(where)) out.set(where, where);
  };
  const walk = i => {
    if (!i) return;
    const o = i.open || {};
    if (o.code) add(o.code.repo, o.code.path, o.code.line);
    else if (o.kind === "code" && typeof o.id === "string") {
      const bar = o.id.indexOf("|"), colon = o.id.lastIndexOf(":");
      if (bar > 0 && colon > bar) add(o.id.slice(0, bar), o.id.slice(bar + 1, colon), o.id.slice(colon + 1));
    }
    (i.children || []).forEach(walk);
  };
  items.forEach(walk);
  return capped([...out.values()], 30);
}
// A view's items, shown and folded.
const itemsOf = v => v ? v.sections.flatMap(s => [...s.shown, ...(s.more ? s.more.items : [])]) : [];
// The source a view shows, like a test's body, so the chat has the code without opening anything. At most 80 lines.
const sourceOf = v => {
  const src = itemsOf(v).filter(i => typeof i.code === "string" && i.code.trim()).map(i => `${i.text}:\n${i.code.replace(/\s+$/, "")}`).join("\n\n");
  const lines = src.split("\n");
  return lines.length > 80 ? [...lines.slice(0, 80), "…"].join("\n") : src;
};
const stepsOf = kinds => [...new Set(kinds.map(k => P.KIND[k].steps)), "Write each fix in the folder of the PR it belongs to, on that PR's branch."];
const skillsOf = kinds => [...new Set(kinds.map(k => P.KIND[k].ask).filter(Boolean))];

// The prompt for one problem line, one old-gaps line, or one thing: {title, prompt}, or null.
// what is {line} (a problem line of problems.js linesOf, with its problems), {old} (an oldGapsOf line), or {kind, id}.
function askFor(what, links, problems, folders = {}) {
  if (what.line) {
    const ps = what.line.problems, kinds = [...new Set(ps.map(p => p.kind))];
    const repos = [...new Set(ps.flatMap(p => [p.pr && p.pr.split("#")[0], ...(p.file ? links.files.filter(f => f.path === p.file).map(f => f.repo) : [])]).filter(Boolean))];
    const v = T.viewOf(links, problems, what.line.thing.kind, what.line.thing.id);
    const facts = [["Problem", what.line.full || what.line.text], ["About", v ? v.title : ""], ["Quote", v ? v.quote : ""],
      ["Each part", ps.length > 1 ? capped(ps.map(p => p.text)) : []],
      ["File", ps.length === 1 && ps[0].file ? `${ps[0].file}${ps[0].line ? ` line ${ps[0].line}${ps[0].end && ps[0].end !== ps[0].line ? `-${ps[0].end}` : ""}` : ""}` : ""],
      ["Languages", [...new Set(ps.flatMap(p => p.langs))].join(", ")], ...(ps.length === 1 ? ps[0].facts : []),
      ["Files", placesOf([...ps.filter(p => p.file).map(p => ({ open: { code: { repo: (links.files.find(f => f.path === p.file) || {}).repo, path: p.file, line: p.line } } })),
        ...itemsOf(v)], folders)],
      ["Its code", sourceOf(v)],
      ["PRs", prFacts(links, repos.length ? repos : null, folders)]];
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
      [["Old gaps", what.old.text], ["Its old gaps", capped(old)]],
      ["Read each rule and say whether a test or a duvet annotation should cite it, and where.", "Don't change any code."], ["duvet-annotation-patterns"]) };
  }
  const v = T.viewOf(links, problems, what.kind, what.id);
  if (!v) return null;
  const all = v.sections.flatMap(s => [...s.shown, ...(s.more ? s.more.items : [])].filter(i => ["bad", "warn"].includes(i.state)).map(i => `${s.name}: ${i.text}${i.sub ? ` (${i.sub})` : ""}`));
  const kinds = [...new Set(v.problems.map(l => l.kind))];
  const facts = [["About", v.title], ["Quote", v.quote], ["Its problems", capped(v.problems.map(l => l.text))], ["What needs a look", capped(all)],
    ["Files", placesOf(itemsOf(v), folders)], ["Its code", sourceOf(v)], ["PRs", prFacts(links, null, folders)]];
  const fix = v.problems.length > 0;
  return { title: P.cut(`${v.name}: ${v.title}`, 80),
    prompt: promptOf(fix ? `Fix what the change ${links.source} gets wrong in this ${v.name.toLowerCase()}.` : `Review this ${v.name.toLowerCase()} in the change ${links.source}.`,
      facts, fix ? stepsOf(kinds) : ["Read it and say whether anything about it is wrong or missing."], skillsOf(kinds)) };
}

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

const api = { askFor, askOf, whatOf, promptOf, placesOf, skillLine, LAST, NO_SEARCH, TOKEN };
if (node) module.exports = api;
else window.ChangeAsk = api;
})();
