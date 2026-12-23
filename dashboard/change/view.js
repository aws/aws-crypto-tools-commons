// dashboard/change/view.js: the two views of a change on the web page, as HTML. It only draws the models of
// things.js, which Kiro draws too, so the two say the same thing.
//   changeHtml   view 1, the change (things.js changeOf)
//   thingHtml    view 2, one thing (things.js viewOf)
// A line that opens a thing has data-thing="kind|id"; one that opens code has the code pane's data-code,
// data-repo, data-sha and data-line (all-checks/side.js codePane opens those); one that opens GitHub has
// data-url. Every Ask Kiro button has data-ask, the id that ask.js whatOf reads. attach() makes the clicks work.
(() => {
"use strict";
const node = typeof module !== "undefined";
const T = node ? require("./things.js") : window.ChangeThings;
const A = node ? require("./ask.js") : window.ChangeAsk;
// The short view of a whole file at a few lines, as Kiro's tabs draw it.
const FileView = node ? require("../fileview.js") : window.FileView;
// cases.js loads after this file in a page, so it is looked up when it is used.
const Cases = () => node ? require("./cases.js") : window.ChangeCases;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// `code` in a line's words shows as code.
const words = s => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>");
const askButton = id => `<button class="ask" data-ask="${esc(id)}" title="Ask Kiro">✦ Ask Kiro</button>`;
// A fact (info) has no mark. An old gap is grey, as in Kiro's tabs (html.js MARK).
const MARK = { bad: "✗", warn: "⚠", ci: "…", ok: "✓", info: "", none: "–", old: "–" };

// What a click on a line or an item opens, as attributes.
function openAttrs(open) {
  if (!open) return "";
  if (open.code) return ` class="code-link" data-code="${esc(open.code.path)}" data-repo="${esc(open.code.repo)}" data-sha="${esc(open.code.sha || "HEAD")}" data-line="${open.code.line || ""}"`
    + (open.marks ? ` data-marks="${esc(open.marks.join(","))}"` : "");
  if (open.url) return ` data-url="${esc(open.url)}"`;
  // Another dashboard page, like the Stateful runs page on a test's runs.
  if (open.page) return ` data-page="${esc(open.page)}" data-params="${esc(JSON.stringify(open.params || {}))}"`;
  return ` data-thing="${esc(open.kind)}|${esc(open.id)}"`;
}
// One item, and the items nested under it.
function itemHtml(i) {
  const tag = i.open ? "a" : "span";
  const own = `<span class="mk">${MARK[i.state] ?? ""}</span><${tag}${openAttrs(i.open)}>${words(i.text)}</${tag}>${i.sub ? ` <small>${words(i.sub)}</small>` : ""}`
    + (i.open && i.open.kind ? askButton(`${i.open.kind}|${i.open.id}`) : "")
    // Code, like a test's source, and a grid, like a test's inputs by language, show under the item.
    + (i.code ? `<pre class="src"><code>${esc(String(i.code).replace(/^\n+|\s+$/g, ""))}</code></pre>` : "")
    + (i.view ? FileView.html(i.view.lines, i.view) : "")
    + (i.walk ? Cases().walkHtml(i.walk) : "")
    // A failing run's text for Kiro, to select and copy; and what no run records yet, named under a grey fold.
    + (i.copy ? `<details open><summary>The text it copies</summary><pre class="src"><code>${esc(i.copy)}</code></pre></details>` : "")
    + (i.notRecorded ? `<ul>${i.notRecorded.map(x => `<li><small>${esc(x)}</small></li>`).join("")}</ul>` : "")
    // A grid's cells are {text, state, tip, open}, as Kiro's tab draws them (html.js). A row with all is one cell
    // across its languages, and its note is a line under its name.
    + (i.grid ? `<table class="grid-in"><tr><th>${esc(i.grid.head || "Input")}</th>${i.grid.cols.map(c => `<th>${esc(c)}</th>`).join("")}${i.grid.rows.some(r => r.pairs) ? "<th>Pairs</th>" : ""}</tr>`
      + i.grid.rows.map(r => `<tr><td>${r.open ? `<a${openAttrs(r.open)}>${esc(r.name)}</a>` : esc(r.name)}${r.note ? ` <small>${words(r.note)}</small>` : ""}</td>`
        + (r.all ? `<td class="${esc(r.all.state)}" colspan="${i.grid.cols.length}">${esc(r.all.text)}</td>`
          : r.cells.map(c => `<td class="${esc(c.state)}"${c.tip ? ` title="${esc(c.tip)}"` : ""}>${c.open ? `<a${openAttrs(c.open)}>${esc(c.text)}</a>` : esc(c.text)}</td>`).join(""))
        + `${i.grid.rows.some(x => x.pairs) ? `<td>${esc(r.pairs)}</td>` : ""}</tr>`).join("")
      + `</table>` : "");
  if (!i.children || !i.children.length) return `<li class="it ${esc(i.state)}">${own}</li>`;
  return `<li class="it ${esc(i.state)} tree"><details${i.folder && !i.expand ? "" : " open"}><summary>${own}</summary><ul class="its">${i.children.map(itemHtml).join("")}</ul></details></li>`;
}
// A fold's items: what shows, then the rest under one line whose mark says what it holds.
const foldHtml = f => `<ul class="its">${f.shown.map(itemHtml).join("")}</ul>`
  + (f.more ? `<details class="more"><summary>${f.more.mark ? `${esc(f.more.mark)} ` : ""}${esc(f.more.label)}</summary><ul class="its">${f.more.items.map(itemHtml).join("")}</ul></details>` : "");
// One problem line: its words, what it opens, and Ask Kiro.
const lineHtml = x => `<li class="pb ${esc(x.severity)}"><a${openAttrs(x.open)}${x.tip ? ` title="${esc(x.tip)}"` : ""}>${words(x.text)}</a>${askButton(x.ask)}</li>`;

// The change's PRs as one table (things.js prListOf), as Kiro's PR list page draws them: a row per PR with its state,
// checks, review, base and conflicts as pills, and its things to fix under its name.
const pill = p => p ? `<span class="pill ${esc(p.tone)}">${esc(p.text)}</span>${p.why ? `<small class="why">${words(p.why)}</small>` : ""}` : "";
function prListHtml(m) {
  return `<p class="prsum">${esc(m.summary)}</p><table class="prs"><tr><th>Pull request</th><th>State</th><th>Checks</th><th>Review</th><th>Base</th><th>Conflicts</th></tr>`
    + m.rows.map(r => `<tr><td><a data-thing="pr|${esc(r.id)}"><strong>${esc(r.name)}</strong></a><small class="why">${esc(r.title)}</small>`
      + (r.fixes.filter(x => !x.said).length ? `<ul class="pbs">${r.fixes.filter(x => !x.said).map(x => `<li class="pb bad"><a${openAttrs(x.open)}>${words(x.text)}</a>${askButton(x.ask)}</li>`).join("")}</ul>` : "")
      + `</td><td>${pill(r.state)}</td><td>${pill(r.checks)}</td><td>${pill(r.review)}</td>`
      + `<td>${r.waits ? `<a data-thing="pr|${esc(r.waits.id)}">${esc(r.waits.name)}</a>${r.waits.conflicts ? `<small class="why">${esc(r.waits.conflicts)} has merge conflicts</small>` : ""}` : `<span class="dim">${esc(r.base || "main")}</span>`}</td>`
      + `<td>${pill(r.conflicts)}</td></tr>`).join("") + `</table>`;
}

// The first line's mark: a spinner while checks are still read (problems.js wordsOf reading), else ✓ or ✗.
const verdictClass = v => v.reading ? "reading" : v.ready ? "ready" : "not";
const verdictMark = v => v.reading ? `<i class="spin"></i>` : v.ready ? "✓" : "✗";

// ---------- view 1: the change ----------
// m is things.js changeOf's model. grid is the checks grid's HTML, drawn by the page, which folds last. merge draws
// Squash and merge all, which only Kiro can do: the web page reads GitHub and never writes to it.
// prList is things.js prListOf's model: the PRs fold draws it as a table.
function changeHtml(m, { grid = "", merge = false, source = "", prList = null } = {}) {
  const v = m.verdict;
  let h = `<section class="change-view"><div class="verdict ${verdictClass(v)}">${verdictMark(v)} ${esc(v.text)}`
    + (v.note ? ` <small>${esc(v.note)}</small>` : "") + `${askButton(`change|${source}`)}</div>`;
  if ((m.top || []).length) h += `<p class="ctop">${m.top.map(i => `<a${openAttrs(i.open)}>${words(i.text)}</a>`).join(" · ")}</p>`;
  for (const g of m.groups) h += `<div class="pgroup ${g.counts ? "" : "dim"}"><h3>${esc(g.name)} <small>${g.lines.length}</small></h3><ul class="pbs">${g.lines.map(lineHtml).join("")}</ul></div>`;
  if (m.old.length) h += `<div class="pgroup old"><h3>Gaps from before this change</h3><ul class="pbs">${m.old.map(lineHtml).join("")}</ul></div>`;
  for (const f of m.folds) h += `<details class="cfold" data-fold="${esc(f.id)}"><summary>${esc(f.label)}${f.badge ? ` <small class="bad">${esc(f.badge)}</small>` : ""}</summary>${f.id === "prs" && prList ? prListHtml(prList) : foldHtml(f)}`
    + (f.actions ? `<div class="prbtns">${merge ? `<button class="btn" data-change-act="merge">Squash and merge all</button> ` : ""}<button class="btn" data-ask="change|${esc(source)}">✦ Ask Kiro to review all</button></div>` : "")
    + `</details>`;
  if (grid) h += `<details class="cfold" data-fold="grid"><summary>Checks, by language</summary>${grid}</details>`;
  return h + `</section>`;
}

// The change's first line alone, with a link to the change's own tab: All checks in Kiro, where the change has one.
const verdictHtml = (m, source) => `<div class="verdict ${verdictClass(m.verdict)}">${verdictMark(m.verdict)} ${esc(m.verdict.text)}`
  + ` <a data-thing="change|${esc(source)}">Open the change</a></div>`;

// ---------- view 2: one thing ----------
// v is things.js viewOf's model. back says whether to draw a Back link.
function thingHtml(v, { back = false } = {}) {
  if (!v) return `<div class="thing"><p class="dim">This isn't part of the change.</p></div>`;
  let h = `<div class="thing">${back ? `<a class="back" data-back="">← Back</a>` : ""}${v.name ? `<div class="tkind">${esc(v.name)}</div>` : ""}<h2>${words(v.title)}</h2>`
    + (v.quote ? `<blockquote class="spec">${words(v.quote)}</blockquote>` : "") + askButton(v.ask);
  // A line the change's first line doesn't count is under its group's name, as in Kiro's tab (html.js).
  for (const name of [...new Set(v.problems.map(x => x.group || ""))].sort((x, y) => (x ? 1 : 0) - (y ? 1 : 0))) {
    const mine = v.problems.filter(x => (x.group || "") === name);
    h += `<div class="pgroup${name ? " dim" : ""}"><h3>${esc(name || "Problems")} <small>${mine.length}</small></h3><ul class="pbs">${mine.map(lineHtml).join("")}</ul></div>`;
  }
  for (const s of v.sections) h += `<div class="tsec"><h3>${esc(s.name)}${s.badge ? ` <small class="bad">${esc(s.badge)}</small>` : ""}</h3>${foldHtml(s)}</div>`;
  return h + `</div>`;
}

// ---------- clicks ----------
// Makes a page's clicks work: a thing opens in the side panel, Ask Kiro sends its prompt, a URL opens on GitHub.
// state() answers {links, problems}. show(html, kind, id, back) puts view 2 in the side panel, or clears it when kind
// is null; back says whether it has a thing to go back to. In Kiro's tab, Ask Kiro starts a chat; in a browser it copies the prompt.
function attach(root, { state, show, onMerge }) {
  const stack = [];
  const openThing = (kind, id) => {
    const { links, problems } = state();
    stack.push([kind, id]);
    show(thingHtml(T.viewOf(links, problems, kind, id), { back: stack.length > 1 }), kind, id, stack.length > 1);
    // The file views of the thing just shown open scrolled to their lines.
    if (doc) FileView.fit(doc);
  };
  // The file views' style, once per page.
  const doc = typeof document !== "undefined" && document.head ? document : null;
  if (doc && !doc.getElementById("fileview-style")) {
    doc.head.insertAdjacentHTML("beforeend", `<style id="fileview-style">${FileView.CSS}${Cases() ? Cases().CSS : ""}</style>`);
    // A case's or a run's steps step on this page as in Kiro's tab.
    if (Cases()) Cases().wireWalks(doc);
  }
  root.addEventListener("click", e => {
    const ask = e.target.closest("[data-ask]");
    if (ask) { e.preventDefault(); e.stopPropagation(); return askKiro(ask.dataset.ask, state()); }
    const url = e.target.closest("[data-url]");
    if (url) { e.preventDefault(); return window.open(url.dataset.url, "_blank"); }
    const page = e.target.closest("[data-page]");
    if (page) { e.preventDefault(); return window.Checks.openCheck(page.dataset.page, JSON.parse(page.dataset.params || "{}")); }
    const back = e.target.closest("[data-back]");
    if (back) { e.preventDefault(); stack.pop(); const [k, i] = stack.pop() || []; return k ? openThing(k, i) : show(null); }
    const merge = e.target.closest("[data-change-act=merge]");
    if (merge && onMerge) return onMerge();
    const t = e.target.closest("[data-thing]");
    if (t) { e.preventDefault(); const at = t.dataset.thing.indexOf("|"); openThing(t.dataset.thing.slice(0, at), t.dataset.thing.slice(at + 1)); }
  });
  return { openThing, reset: () => { stack.length = 0; } };
}
function askKiro(id, { links, problems }) {
  const a = A.askOf(id, links, problems);
  if (!a) return;
  // inject.js passes a message with a ctDashboard field on to the extension, which builds the prompt again with
  // the folders of the clones that Kiro has open.
  const inKiro = window.top !== window;
  if (inKiro) window.top.postMessage({ ctDashboard: "ask", id, title: a.title, prompt: a.prompt }, "*");
  if (navigator.clipboard) navigator.clipboard.writeText(a.prompt).catch(() => {});
  toast(inKiro ? "Asked Kiro. The prompt is on the clipboard too." : "Copied the prompt. Paste it into a Kiro chat.");
}
function toast(text) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = text;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

const api = { prListHtml, changeHtml, verdictHtml, thingHtml, itemHtml, foldHtml, attach };
if (node) module.exports = api;
else window.ChangeView = api;
})();
