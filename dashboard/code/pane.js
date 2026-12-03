// dashboard/code/pane.js: one file of a commit over the right part of the page, with a column of marks
// on each line for what the checks found there. The Code page and All checks' side column open it.
// The marks come from CodeTree.lineMarks (tree.js); this file only draws them. Load it after
// ../test-servers/loader.js, ../checks.js and tree.js.
(() => {
"use strict";
const node = typeof module !== "undefined";
const C = node ? require("../checks.js") : window.Checks;
const P = node ? require("../summaries/proofs.js") : C.summaries.proofs;
const M = node ? require("../summaries/mutation.js") : C.summaries.mutation;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const md = s => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank">$1</a>');
const reading = `<span class="dim"><i class="spin"></i>reading…</span>`;
// The words for a duvet annotation's kind, as the report's letters.
const NOTE_KIND = { C: "code", T: "test", I: "implied", E: "exception", D: "todo" };
const DRAG = "Drag to change the width. Double-click for the default.";
// The room the line's column takes in the pane besides its own width: the edge to drag it by and the
// pane's scrollbar. checks.css adds the same to the pane's width.
const INFO_EXTRA = 40;

// The marks of one line, in the order the legend names them.
function marksHtml(m, proofs) {
  if (!m) return "";
  const out = [];
  // A line whose run comes from its branch sides (tree.js lineMarks) says so in its marks' tips.
  const how = m.fromSides ? ", from its branch sides" : "";
  if (m.run !== undefined) out.push(m.run
    ? `${m.server ? `<i class="m-srv" title="the test server ran this line${how}">S</i>` : ""}${m.local ? `<i class="m-loc" title="the local tests ran this line${how}">L</i>` : ""}`
    : `<i class="m-bad" title="no test runs this line${how}">●</i>`);
  if (m.br && m.br[0] < m.br[1]) out.push(`<i class="m-br" title="${m.br[0]} of ${m.br[1]} branch sides taken">◐</i>`);
  if (m.mutants.length) out.push(`<i class="m-bad" title="${esc(m.mutants.map(y => `mutant ${M.word(y.status)}: ${y.description || ""}`).join("\n"))}">M</i>`);
  if (m.notes.length) out.push(`<i class="m-duvet" title="${esc(m.notes.map(n => `duvet ${NOTE_KIND[n.kind] || n.kind}: ${n.text}`).join("\n"))}">D</i>`);
  if (m.reach === false) out.push(`<i class="m-bad" title="${esc(`a duvet test never runs this code${m.reachWhy ? `: ${m.reachWhy}` : ""}`)}">R</i>`);
  if (proofs && m.proof) out.push(`<i class="m-proof p-${esc(m.proof)}" title="Verus: ${esc(P.KINDS[m.proof] || m.proof)}">P</i>`);
  return out.join("");
}

// The marks that appear on some line of a file, as the keys legendHtml names them by: "srv", "loc",
// "none", "br", "mut", "duvet", "reach", and "p-<kind>" for each kind of proof.
function marksUsed(marks, proofs) {
  const used = new Set();
  for (const m of marks.values()) {
    if (m.run !== undefined) { if (!m.run) used.add("none"); if (m.server) used.add("srv"); if (m.local) used.add("loc"); }
    if (m.br && m.br[0] < m.br[1]) used.add("br");
    if (m.mutants.length) used.add("mut");
    if (m.notes.length) used.add("duvet");
    if (m.reach === false) used.add("reach");
    if (proofs && m.proof) used.add(`p-${m.proof}`);
  }
  return used;
}

// The legend names only the marks and colors that appear in this file. used is marksUsed's Set.
function legendHtml({ used, changed, findings }) {
  const MARKS = [["srv", "m-srv", "S", "the test server runs it"], ["loc", "m-loc", "L", "local tests run it"], ["none", "m-bad", "●", "no test runs it"],
    ["br", "m-br", "◐", "branch side not taken"], ["mut", "m-bad", "M", "mutant survives"], ["duvet", "m-duvet", "D", "duvet annotation"],
    ["reach", "m-bad", "R", "a duvet test never runs it"], ...Object.keys((P && P.KINDS) || {}).map(k => [`p-${k}`, `m-proof p-${k}`, "P", P.KINDS[k]])];
  const items = MARKS.filter(([key]) => used.has(key)).map(([, cls, mark, words]) => `<span><i class="${cls}">${mark}</i>${esc(words)}</span>`)
    .concat(findings ? [`<span><i class="sw-found"></i>a finding</span>`] : [])
    .concat(changed ? [`<span><i class="sw-changed"></i>changed in this PR</span>`] : []);
  return items.length ? `<div class="legend">${items.join("")}</div>` : "";
}

// The pane's HTML for one file. marks is CodeTree.lineMarks' Map, changed the Set of lines the PR adds or
// changes (or null), findings the PR's findings in the file (All checks only), note a line under the
// file's name, like what the file's counts are.
function html({ repo, sha, file, line, end, marks, changed, findings, proofs, note }, lines) {
  const mine = (findings || []).filter(f => f.file === file && f.line);
  const hit = n => mine.filter(f => n >= f.line && n <= (f.end_line || f.line));
  const rows = lines.map((text, k) => {
    const n = k + 1, fs = hit(n);
    // On a PR, each line is either one it adds or changes, or one it leaves as it was, which is faded.
    const pr = changed ? (changed.has(n) ? "changed" : "same") : "";
    const cls = [fs.length ? "found" : "", pr, n === line ? "here" : ""].filter(Boolean).join(" ");
    const after = fs.length && n === (end || line) ? `<tr class="note"><td></td><td></td><td>${fs.map(f => `<b>${esc(f.title)}</b> ${md(f.what || "")}`).join("<br>")}</td></tr>` : "";
    return `<tr class="${cls}" id="code-L${n}" data-line="${n}"><td class="ln">${n}</td><td class="mk">${marksHtml(marks.get(n), proofs)}</td><td class="src">${esc(text) || " "}</td></tr>${after}`;
  }).join("");
  return `<div class="drag-edge pane-edge" title="${DRAG}"></div><div class="code-head"><button class="close" data-code-close title="Close">×</button>`
    + `<h3><a href="https://github.com/${esc(repo)}/blob/${esc(sha)}/${esc(file)}${line ? `#L${line}` : ""}" target="_blank">${esc(file)}</a></h3>`
    + legendHtml({ used: marksUsed(marks, proofs), changed: !!(changed && changed.size), findings: mine.length > 0 })
    + `${note ? `<div class="dim">${note}</div>` : ""}<div class="dim">Click a line for what runs it.</div></div>`
    + `<div class="code-body"><div class="code-scroll"><table class="code"><tbody>${rows}</tbody></table></div><div class="drag-edge info-edge" title="${DRAG}"></div><div class="line-info"></div></div>`;
}

// A folder's pane: its name, and the column of one of its cells over the whole pane.
function dirHtml({ dir, note }) {
  return `<div class="drag-edge pane-edge" title="${DRAG}"></div><div class="code-head"><button class="close" data-code-close title="Close">×</button>`
    + `<h3>${esc(dir)}/</h3>${note ? `<div class="dim">${note}</div>` : ""}<div class="dim">Click a line range to open that file there.</div></div>`
    + `<div class="code-body"><div class="line-info"></div></div>`;
}

// Opens a file in pane when something inside root with data-code is clicked: data-code is the file,
// data-repo and data-sha the commit, data-line and data-end the lines to show. With data-line-open, the
// details of the line in data-line open too, as a click on that line does. With data-cell-col, a
// file's cell (data-code) or a folder's (data-code-dir) also opens that cell's column (lines.js openCell). ctx(want) returns {marks, changed, findings, proofs, note}, or a promise of
// it, for the page as it is drawn now. A click on a line opens its column (lines.js); ctx then also gives
// what that column reads: {onPr, cov, impl, data, source}, see CodeLines.open, and for a cell {files,
// cell, colName, only}, see CodeLines.openCell.
function attach(root, pane, ctx) {
  let shown = null;
  const codeLines = () => (typeof window !== "undefined" && window.CodeLines) || null;
  const close = () => { pane.classList.remove("open", "wide", "dir"); pane.innerHTML = ""; delete pane.dataset.file; delete pane.dataset.line; delete pane.dataset.cell; shown = null; };
  const head = (name, body) => `<div class="code-head"><button class="close" data-code-close>×</button><h3>${esc(name)}</h3>${body}</div>`;
  const show = async a => {
    const dir = a.dataset.codeDir;
    const want = { repo: a.dataset.repo, sha: a.dataset.sha, file: a.dataset.code, dir, line: +a.dataset.line || 0, end: +a.dataset.end || 0, col: a.dataset.cellCol };
    const key = dir !== undefined ? dir : want.file;
    // The same file again, like another of its cells: its code is already on screen.
    const same = shown && !dir && !shown.dir && shown.file === want.file && shown.sha === want.sha && shown.repo === want.repo;
    pane.classList.add("open");
    pane.dataset.file = key;
    if (!same) pane.innerHTML = head(dir !== undefined ? `${dir}/` : want.file, `<p>${reading}</p>`);
    let lines, got;
    try {
      [lines, got] = await Promise.all([dir !== undefined ? null : same ? shown.lines : ghRaw(want.repo, want.file, want.sha).then(t => t.split("\n")), ctx(want)]);
    } catch (err) {
      pane.innerHTML = head(want.file, `<p class="errors">Couldn't read it: ${esc(err.message || err)}</p>`);
      return;
    }
    if (pane.dataset.file !== key) return;
    pane.classList.remove("wide", "dir");
    delete pane.dataset.line;
    delete pane.dataset.cell;
    if (dir !== undefined) {
      pane.classList.add("dir");
      pane.innerHTML = dirHtml({ dir, note: got.note });
      shown = { ...want, ...got };
    } else {
      if (!same) pane.innerHTML = html({ ...want, ...got }, lines);
      else for (const tr of pane.querySelectorAll("table.code tr.here")) tr.classList.remove("here");
      shown = { ...want, ...got, lines };
    }
    if (want.col && codeLines()) codeLines().openCell(pane, shown);
    if (want.line && codeLines() && !dir) codeLines().mark(pane, want.line, want.end || want.line);
    else if (want.line) { const at = pane.querySelector(`#code-L${want.line}`); if (at) at.scrollIntoView({ block: "center" }); }
    if (a.dataset.lineOpen !== undefined && want.line && codeLines() && !dir) codeLines().open(pane, shown, want.line);
  };
  root.addEventListener("click", e => {
    const a = e.target.closest("[data-code], [data-code-dir]");
    // The pane's own links are its listener's below.
    if (!a || pane.contains(a)) return;
    e.preventDefault();
    show(a);
  });
  pane.addEventListener("click", e => {
    if (e.target.closest("[data-code-close]")) return close();
    // A folder's column links to its files.
    const a = e.target.closest("a[data-code]");
    if (a) { e.preventDefault(); return show(a); }
    if (e.target.closest("[data-line-close]")) return codeLines() && codeLines().close(pane);
    // A click anywhere on a line opens its details, unless the reader was selecting its text.
    const tr = e.target.closest("table.code tr[data-line]");
    if (tr && shown && codeLines() && !window.getSelection().toString()) codeLines().open(pane, shown, +tr.dataset.line);
  });
  // The pane's left edge sets the width of the code (--code-w), and the line column's left edge sets the
  // column's width (--info-w). With the column open, the pane is as wide as both, so each edge stays
  // under the pointer.
  if (typeof document !== "undefined" && document.addEventListener) {
    const info = () => pane.querySelector(".line-info");
    const room = () => pane.classList.contains("wide") && info() ? info().offsetWidth + INFO_EXTRA : 0;
    const css = name => px => px == null ? pane.style.removeProperty(name) : pane.style.setProperty(name, px + "px");
    C.dragWidth(".code-pane .pane-edge", pane, { key: "codePaneWidth", from: "left", min: 360,
      max: () => innerWidth * 0.94 - room(), width: () => pane.offsetWidth - room(), set: css("--code-w") });
    C.dragWidth(".code-pane .info-edge", info, { key: "codeLineWidth", from: "left", min: 240, max: 900, set: css("--info-w") });
  }
  // Esc closes the line's column first, then the pane.
  if (typeof document !== "undefined" && document.addEventListener) document.addEventListener("keydown", e => {
    if (e.key !== "Escape" || !pane.classList.contains("open")) return;
    if (pane.classList.contains("wide") && codeLines()) codeLines().close(pane); else close();
  });
}

const CodePane = { html, attach, marksHtml, marksUsed, legendHtml };
if (node) module.exports = CodePane;
else window.CodePane = CodePane;
})();
