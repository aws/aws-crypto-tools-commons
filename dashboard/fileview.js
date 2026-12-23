// dashboard/fileview.js: a short view of a whole file at a few of its lines, so a reader sees a thing (a spec
// requirement, a line a mutant changes) where it sits in its file, not as a quote out of context.
// The view is the whole file, numbered, about five lines tall, scrolled to the lines and with them lit. The reader
// can scroll it and drag its corner to make it taller. Kiro's tabs (the extension's html.js) and the web pages draw
// it from here: the page's own script sets each view's height from data-lines and scrolls it to its .txt lines.
//   html(lines, at, opts)   lines is the file, one string a line; at is {line, end}, from 1; opts:
//     lit    the lit lines' HTML, one string a line, when the caller marks words in them (else they are escaped)
//     added  [[from, to]] other lines to mark at the left edge, like the lines a job added
(() => {
"use strict";
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// The view is never taller than 14 lines when it opens: a long thing scrolls inside it. A long file, like a 90,000
// line generated one, shows the 80 lines on each side of the thing, so a page with many views stays small.
const TALLEST = 14, AROUND = 80;
function html(lines, at, { lit = null, added = [] } = {}) {
  const end = Math.max(at.line, at.end || at.line);
  const isAdded = n => added.some(([a, b]) => n >= a && n <= b);
  const row = (t, n, cls = "") => `<span class="l${cls}" data-n="${n}">${t || " "}</span>`;
  const own = lit || lines.slice(at.line - 1, end).map(esc);
  const from = Math.max(1, at.line - AROUND), to = Math.min(lines.length, end + AROUND);
  const out = lines.slice(from - 1, to).map((t, i) => {
    const n = from + i;
    // The lit lines are one block, .txt, which the page scrolls to and which an edit box takes over.
    if (n === at.line) return `<span class="txt">${own.map((m, k) => row(m, n + k)).join("")}</span>`;
    if (n > at.line && n <= end) return "";
    return row(esc(t), n, isAdded(n) ? " add" : "");
  }).join("");
  return `<pre class="fileview" data-scrollto=".txt" data-lines="${Math.min(TALLEST, end - at.line + 5)}">${out}</pre>`;
}
// The style both draw it with. Colors are the Kiro theme's, with plain ones for a page that has no theme.
const CSS = "pre.fileview { position: relative; overflow: auto; resize: vertical; min-height: 3em; height: 9em; padding: 6px 0; white-space: pre-wrap; line-height: 1.5; font-family: var(--vscode-editor-font-family, monospace); font-size: 12px; }"
  + " pre.fileview .l { display: block; padding: 0 10px 0 52px; text-indent: -42px; } pre.fileview .l::before { content: attr(data-n); display: inline-block; width: 34px; margin-right: 8px; text-align: right; color: var(--vscode-descriptionForeground, #888); }"
  + " pre.fileview .txt .l { background: var(--vscode-editor-findMatchHighlightBackground, rgba(234, 92, 0, 0.18)); } pre.fileview .l.add { box-shadow: inset 3px 0 var(--vscode-gitDecoration-addedResourceForeground, #81b88b); }";
// The page's script for its views: each opens at its height, scrolled so its lit lines sit one line below the top.
// The markup holds no style, as a tab's rules allow none.
function fit(doc) {
  for (const v of doc.querySelectorAll("[data-scrollto]")) {
    if (v.dataset.lines) v.style.height = (+v.dataset.lines * 1.5 + 0.8) + "em";
    const t = v.querySelector(v.dataset.scrollto);
    if (t) v.scrollTop = Math.max(0, t.offsetTop - 26);
  }
}
const FileView = { html, CSS, fit };
if (typeof module !== "undefined") module.exports = FileView;
else window.FileView = FileView;
})();
