// dashboard/change/view.js: the two views of a change on the web page, as HTML.
//   changeHtml   view 1, the change: ready to merge or not, then its problems by where they are, worst first,
//                then, folded, its PRs, its files, its rules and tests, and the checks grid
//   thingHtml    view 2, one thing (things.js): what it is, its problems, then what it is related to
// Every line that opens a thing has data-thing="kind|id"; one that opens code has the code pane's
// data-code, data-repo, data-sha and data-line (all-checks/side.js codePane opens those); every Ask Kiro
// button has data-ask, a problem's id or "kind|id" of a thing. attach() makes the clicks work on a page.
(() => {
"use strict";
const node = typeof module !== "undefined";
const L = node ? require("./links.js") : window.ChangeLinks;
const P = node ? require("./problems.js") : window.ChangeProblems;
const T = node ? require("./things.js") : window.ChangeThings;
const A = node ? require("./ask.js") : window.ChangeAsk;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// `code` in a line's words shows as code.
const words = s => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>");
const thingAttr = t => t ? ` data-thing="${esc(t.kind)}|${esc(t.id)}"` : "";
const askButton = id => `<button class="ask" data-ask="${esc(id)}" title="Ask Kiro">✦ Ask Kiro</button>`;
const MARK = { bad: "✗", warn: "⚠", ci: "…", ok: "✓", info: "·", none: "–" };

// What a click on an item opens, as attributes.
function openAttrs(open) {
  if (!open) return "";
  if (open.code) return ` class="code-link" data-code="${esc(open.code.path)}" data-repo="${esc(open.code.repo)}" data-sha="${esc(open.code.sha || "HEAD")}" data-line="${open.code.line || ""}"`;
  if (open.url) return ` data-url="${esc(open.url)}"`;
  return thingAttr(open);
}
function itemHtml(i) {
  const tag = i.open ? "a" : "span";
  return `<li class="it ${esc(i.state)}"><span class="mk">${MARK[i.state] || "·"}</span><${tag}${openAttrs(i.open)}>${words(i.text)}</${tag}>`
    + (i.sub ? ` <small>${words(i.sub)}</small>` : "") + `</li>`;
}
// A list whose items that need a look show, and the rest fold under one line. A short list shows whole.
// all shows every item, what needs a look first: the change view's folds, which the reader opened to see them.
function foldedList(items, cap = 8, all = false) {
  const bad = items.filter(i => ["bad", "warn", "ci"].includes(i.state)), rest = items.filter(i => !bad.includes(i));
  if (all || (!bad.length && rest.length <= 3)) return `<ul class="its">${[...bad, ...rest].map(itemHtml).join("")}</ul>`;
  const shown = bad.slice(0, cap), hidden = [...bad.slice(cap), ...rest];
  return `<ul class="its">${shown.map(itemHtml).join("")}</ul>`
    + (hidden.length ? `<details class="more"><summary>${!shown.length ? `✓ ${hidden.length}, ${hidden.every(i => i.state === "ok") ? "all fine" : "nothing wrong"}` : `${hidden.length} more${bad.length > cap ? "" : ", nothing wrong"}`}</summary><ul class="its">${hidden.map(itemHtml).join("")}</ul></details>` : "");
}

// One problem line: its words, what it opens, and Ask Kiro.
const lineHtml = x => `<li class="pb ${x.problems[0].kind}"><a${x.problems[0].url && x.thing.kind === "change" ? ` data-url="${esc(x.problems[0].url)}"` : thingAttr(x.thing)}>${words(x.text)}</a>${askButton(x.problems.length === 1 ? x.problems[0].id : `${x.thing.kind}|${x.thing.id}`)}</li>`;

// ---------- view 1: the change ----------
// links and problems are links.js's and problems.js's. grid is the checks grid's HTML, drawn by the page.
// merge draws Squash and merge all, which only Kiro can do: the web page reads GitHub and never writes to it.
function changeHtml(links, problems, { grid = "", merge = false } = {}) {
  const v = P.verdictOf(problems, links);
  let h = `<section class="change-view"><div class="verdict ${v.ready ? "ready" : "not"}">${v.ready ? "✓" : "✗"} ${esc(v.text)}`
    + (v.sub ? ` <small>${esc(v.sub)}</small>` : "") + `${askButton(`change|${links.source}`)}</div>`;
  for (const g of P.groupsOf(problems)) {
    const lines = P.linesOf(g.problems, links);
    h += `<div class="pgroup"><h3>${esc(g.name)} <small>${lines.length}</small></h3><ul class="pbs">${lines.map(lineHtml).join("")}</ul></div>`;
  }
  h += notesHtml(links);
  h += fold(`${links.prs.length} PRs in this change`, prsHtml(links, merge), "prs");
  h += fold(filesSummary(links), filesHtml(links), "files");
  const rules = links.rules.filter(r => r.touched), tests = links.tests.filter(t => t.added);
  h += fold(`Rules and tests: ${rules.length} rules, ${tests.length} tests it adds or edits`, rulesAndTestsHtml(links, problems), "rules");
  if (grid) h += fold("Checks, by language", grid, "grid");
  return h + `</section>`;
}
// The files fold's line, which says whether the change edits spec text.
const filesSummary = links => {
  const specs = links.files.filter(f => f.kind === "spec").length;
  return `Files: ${links.files.length} in ${new Set(links.files.map(f => f.repo)).size} repositories · ${specs ? `${specs} spec ${specs === 1 ? "file" : "files"}` : "no spec text changed"}`;
};
const fold = (summary, body, id) => `<details class="cfold" data-fold="${id}"><summary>${esc(summary)}</summary>${body}</details>`;
// What hasn't been read yet, or can't be: a run still going, or one there is none of.
function notesHtml(links) {
  const ns = links.notes.filter(n => n.state === "ci" || n.state === "err");
  return ns.length ? `<ul class="cnotes">${ns.map(n => `<li>${esc(n.lib)} ${n.kind === "fuzz" ? "fuzz" : "test server"}: ${n.state === "ci" ? "CI running" : `couldn't read: ${esc(n.why)}`}</li>`).join("")}</ul>` : "";
}
function prsHtml(links, merge) {
  return `<ul class="its">${links.prs.map(p => `<li class="it info"><a href="${esc(p.url)}" target="_blank">${esc(p.name)}</a> ${esc(p.title)}`
    + ` <small>${esc([p.draft && "draft", p.state !== "open" && p.state, p.waitsOn && `waits on #${p.waitsOn.n}`].filter(Boolean).join(" · "))}</small></li>`).join("")}</ul>`
    + `<div class="prbtns">${merge ? `<button class="btn" data-change-act="merge">Squash and merge all</button> ` : ""}<button class="btn" data-ask="change|${esc(links.source)}">✦ Ask Kiro to review all</button></div>`;
}
// The files of the change, by PR and then by folder. A click opens the file at the PR's head, with the lines the
// PR adds or edits marked.
function filesHtml(links) {
  // The line a file's link opens: the first changed line that a test runs, else the line a test runs that is
  // nearest a changed line, like the code under a changed annotation, else the first changed line.
  const lineOf = f => {
    const lines = f.lines || [], ran = Object.keys(links.testsOnLine).filter(k => k.startsWith(L.fileId(f.repo, f.path) + ":")).map(k => +k.split(":").pop());
    const hit = lines.find(n => ran.includes(n));
    if (hit || !ran.length || !lines.length) return hit || lines[0];
    // A line under a rule's annotation comes first, so the link shows the line's rule as well as its tests.
    const gap = n => Math.min(...lines.map(m => Math.abs(m - n))) + (T.rulesAt(links, f.repo, f.path, n).length ? 0 : 1e6);
    return ran.reduce((a, b) => gap(b) < gap(a) ? b : a);
  };
  let h = "";
  for (const p of links.prs) {
    const fs = links.files.filter(f => f.pr === p.id);
    if (!fs.length) continue;
    const dirs = new Map();
    for (const f of fs) { const d = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : "."; (dirs.get(d) || dirs.set(d, []).get(d)).push(f); }
    h += `<details class="ftree" open><summary>${esc(p.name)} <small>${fs.length} files</small></summary>`;
    for (const [d, list] of [...dirs].sort()) h += `<div class="fdir">${esc(d)}/</div><ul class="its">${list.map(f =>
      `<li class="it info"><a class="code-link" data-code="${esc(f.path)}" data-repo="${esc(f.repo)}" data-sha="${esc(f.sha)}" data-line="${(f.lines || [])[0] || 1}" data-marks="${esc((f.lines || []).join(","))}">${esc(f.path.split("/").pop())}</a>`
      + ` <small>${esc(f.status === "added" ? "new" : `${(f.lines || []).length} lines changed`)} · ${esc(f.kind)}</small> <a class="small"${thingAttr({ kind: "code", id: f.id })}>the file's problems</a>`
      + (lineOf(f) ? ` · <a class="small"${thingAttr({ kind: "code", id: L.lineId(f.repo, f.path, lineOf(f)) })}>line ${lineOf(f)}: its tests and rule</a>` : "") + `</li>`).join("")}</ul>`;
    h += `</details>`;
  }
  return h;
}
function rulesAndTestsHtml(links, problems) {
  const rules = links.rules.filter(r => r.touched).map(r => {
    const mine = problems.filter(p => p.thing.kind === "rule" && p.thing.id === r.id);
    return { text: `“${P.cut(P.quoteOf(r.quote), 100)}”`, sub: `${r.spec.split("/").pop()}#${r.section}`, state: mine.length ? "bad" : "ok", open: { kind: "rule", id: r.id } };
  });
  const tests = links.tests.filter(t => t.added).map(t => T.testItem(t, links));
  const comps = links.components.filter(c => c.mine).map(c => ({ text: c.title, sub: c.id, state: "info", open: { kind: "component", id: c.id } }));
  const libs = links.libraries.map(l => ({ text: `${l.lib} ${l.lang}`, sub: [l.from === "main" ? "from main" : L.short(l.pr || ""), l.edited && "the change edits its code"].filter(Boolean).join(" · "), state: "info",
    open: { kind: "library", id: l.id } }));
  return `<h4>Components</h4>${foldedList(comps, 0, true)}<h4>Rules</h4>${foldedList(rules, 0, true)}<h4>Tests</h4>${foldedList(tests, 0, true)}<h4>Libraries</h4>${foldedList(libs, 0, true)}`;
}

// ---------- view 2: one thing ----------
// v is things.js viewOf's answer. back says whether to draw a Back link.
function thingHtml(v, { back = false } = {}) {
  if (!v) return `<div class="thing"><p class="dim">Nothing to show.</p></div>`;
  let h = `<div class="thing">${back ? `<a class="back" data-back="">← Back</a>` : ""}<div class="tkind">${esc(v.name)}</div><h2>${words(v.title)}</h2>${askButton(`${v.kind}|${v.id}`)}`;
  // A problem of the thing itself doesn't repeat the quote that the title already shows.
  const own = x => x.thing.kind === v.kind && x.thing.id === v.id ? { ...x, text: x.text.replace(/ (for|runs|checks) “[^”]*”$/, (m, w) => w === "for" ? "" : ` ${w} it`) } : x;
  if (v.lines.length) h += `<div class="pgroup"><h3>Problems <small>${v.lines.length}</small></h3><ul class="pbs">${v.lines.map(x => lineHtml(own(x))).join("")}</ul></div>`;
  else h += `<p class="ok">✓ No problems.</p>`;
  for (const s of v.sections) {
    if (!s.items.length) continue;
    h += `<div class="tsec"><h3>${esc(s.name)}${s.bad ? ` <small class="bad">${s.bad} to look at</small>` : ""}</h3>${foldedList(s.items)}</div>`;
  }
  return h + `</div>`;
}

// ---------- clicks ----------
// Makes a page's clicks work: a thing opens in the side panel, Ask Kiro sends its prompt, a URL opens on
// GitHub. state() answers {links, problems}, and show(html) puts view 2 in the side panel. In Kiro's tab,
// Ask Kiro starts a chat; in a browser it copies the prompt.
function attach(root, { state, show, onMerge }) {
  const stack = [];
  const openThing = (kind, id) => {
    const { links, problems } = state();
    stack.push([kind, id]);
    show(thingHtml(T.viewOf(links, problems, kind, id), { back: stack.length > 1 }), kind, id);
  };
  root.addEventListener("click", e => {
    const ask = e.target.closest("[data-ask]");
    if (ask) { e.preventDefault(); e.stopPropagation(); return askKiro(ask.dataset.ask, state()); }
    const url = e.target.closest("[data-url]");
    if (url) { e.preventDefault(); return window.open(url.dataset.url, "_blank"); }
    const back = e.target.closest("[data-back]");
    if (back) { e.preventDefault(); stack.pop(); const [k, i] = stack.pop() || []; return k ? openThing(k, i) : show(null); }
    const merge = e.target.closest("[data-change-act=merge]");
    if (merge && onMerge) return onMerge();
    const t = e.target.closest("[data-thing]");
    if (t) { e.preventDefault(); const at = t.dataset.thing.indexOf("|"); openThing(t.dataset.thing.slice(0, at), t.dataset.thing.slice(at + 1)); }
  });
  return { openThing, reset: () => { stack.length = 0; } };
}
// The prompt for an Ask Kiro button's id: a problem's id, or "kind|id" of a thing.
function askOf(id, { links, problems }) {
  const p = problems.find(x => x.id === id);
  if (p) return A.askFor({ problem: p }, links, problems);
  const at = id.indexOf("|");
  return A.askFor({ kind: id.slice(0, at), id: id.slice(at + 1) }, links, problems);
}
function askKiro(id, st) {
  const a = askOf(id, st);
  if (!a) return;
  // inject.js passes a message with a ctDashboard field on to the extension, which starts a Kiro chat.
  if (/[?&]ct-kiro=1/.test(location.search) || window.top !== window) window.top.postMessage({ ctDashboard: "ask", title: a.title, prompt: a.prompt }, "*");
  if (navigator.clipboard) navigator.clipboard.writeText(a.prompt).catch(() => {});
  toast(window.top !== window ? "Asked Kiro. The prompt is on the clipboard too." : "Copied the prompt. Paste it into a Kiro chat.");
}
function toast(text) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = text;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

const api = { filesSummary, changeHtml, thingHtml, filesHtml, itemHtml, foldedList, attach, askOf };
if (node) module.exports = api;
else window.ChangeView = api;
})();
