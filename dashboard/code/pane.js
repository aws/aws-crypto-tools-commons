// dashboard/code/pane.js: files of a commit over the right part of the page, in windows stacked top to
// bottom, with a column of marks on each line for what the checks found there. Every page with code
// links opens it.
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

// One window's HTML for a file. marks is CodeTree.lineMarks' Map, changed the Set of lines the PR adds
// or changes (or null), findings the PR's findings in the file (All checks only), note a line under the
// file's name, like what the file's counts are.
function html({ repo, sha, file, line, end, marks, changed, findings, proofs, note, generated }, lines) {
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
  // GitHub has no copy of a file that the build generates, so its name links nowhere.
  const name = generated ? esc(file) : `<a href="https://github.com/${esc(repo)}/blob/${esc(sha)}/${esc(file)}${line ? `#L${line}` : ""}" target="_blank">${esc(file)}</a>`;
  return head(name, note || "")
    + `<div class="code-body"><div class="code-scroll"><table class="code"><tbody>${rows}</tbody></table></div><div class="drag-edge info-edge" title="${DRAG}"></div><div class="line-info"></div></div>`;
}
// A window's head: its name, the line under it, and × to close the window. name is HTML. The × comes
// last so that a page's rule hiding the head's last dim line (the conformance page's) hides no note.
const head = (name, under) => `<div class="code-head"><h3>${name}</h3><div class="dim win-note">${under}</div>`
  + `<button class="close" data-code-close title="Close">×</button></div>`;

// A folder's window: its name, and the column of one of its cells under it.
const dirHtml = ({ dir, note }) => head(`${esc(dir)}/`, note || "") + `<div class="code-body"><div class="line-info"></div></div>`;

// ---------- the stack of windows ----------
// The pane holds up to MAX windows, top to bottom, which share its height. Each window's share is a
// fraction of it; the shares the reader dragged to are kept in localStorage under SPLIT, one list per
// count of windows: {"2": [0.3, 0.7]}.
const MAX = 4;
const SPLIT = "codeWinSplit";
const EDGE = "Drag to change the heights. Double-click for equal heights.";
// The shares of n windows: the kept ones if there are n of them, else equal.
function sizesFor(n, kept) {
  return Array.isArray(kept) && kept.length === n && kept.every(x => x > 0) ? kept : Array(n).fill(1 / n);
}
// The shares after the edge between windows i and i + 1 moves down by dy px. total is the windows'
// height in px; neither window gets less than min px, or half of the two when they are smaller.
function moveSplit(sizes, i, dy, total, min = 80) {
  const out = sizes.slice(), pair = out[i] + out[i + 1];
  const lo = Math.min(min / total, pair / 2);
  out[i] = Math.max(lo, Math.min(pair - lo, out[i] + dy / total));
  out[i + 1] = pair - out[i];
  return out;
}
const keptSplits = () => { try { return JSON.parse(localStorage.getItem(SPLIT)) || {}; } catch { return {}; } };

// Opens a file in a new window of pane when something inside root with data-code is clicked: data-code
// is the file, data-repo and data-sha the commit, data-line and data-end the lines to show. A file that a
// window already shows (the same commit, and the same data-window when the link has one) scrolls that
// window to the lines instead, and flashes them. With data-line-open, the details of the line in
// data-line open too, as a click on that line does. With data-cell-col, a file's cell (data-code) or a
// folder's (data-code-dir) also opens that cell's column (lines.js openCell).
// ctx(want) returns {marks, changed, findings, proofs, note}, or a promise of it, for the page as it is
// drawn now. Each window keeps what ctx gave it when it opened. A click on a line opens its column in that
// window (lines.js); ctx then also gives what that column reads: {onPr, cov, impl, data, source}, see
// CodeLines.open, and for a cell {files, cell, colName, only}, see CodeLines.openCell.
// The pane sends a "codepane" event whenever a window opens or closes, with detail.files the files (or
// folders) its windows show, top to bottom.
// The text of files that GitHub doesn't have, such as code that a build generates, by repo, commit and
// file. A page adds them with addText before it links to them.
const texts = new Map();
const textKey = (repo, sha, file) => `${repo}@${sha}:${file}`;
function addText(repo, sha, file, text) { texts.set(textKey(repo, sha, file), text); }
const generatedText = want => texts.get(textKey(want.repo, want.sha, want.file));

function attach(root, pane, ctx) {
  // What each window shows: its want and ctx's answer, and the file's lines.
  const shown = new Map();
  let asks = 0;
  const codeLines = () => (typeof window !== "undefined" && window.CodeLines) || null;
  const wins = () => [...pane.querySelectorAll(".code-wins > .code-win")];
  const tell = () => {
    if (typeof CustomEvent === "function") pane.dispatchEvent(new CustomEvent("codepane", { detail: { files: wins().map(w => w.dataset.file) } }));
  };
  // The legend and the hint, once over all windows: the marks of every file shown.
  const top = () => {
    const at = pane.querySelector(".pane-top");
    if (!at) return;
    const used = new Set();
    let changed = false, findings = false, files = false, dirs = false;
    for (const [w, s] of shown) {
      if (w.classList.contains("dir")) { dirs = true; continue; }
      if (!s.lines) continue;
      files = true;
      for (const k of marksUsed(s.marks, s.proofs)) used.add(k);
      changed = changed || !!(s.changed && s.changed.size);
      findings = findings || (s.findings || []).some(f => f.file === s.file && f.line);
    }
    // A line's details come from lines.js, so a page without it has no hint.
    const hints = codeLines() ? [files ? "Click a line for what runs it." : "", dirs ? "Click a line range to open that file there." : ""].filter(Boolean).join(" ") : "";
    at.innerHTML = legendHtml({ used, changed, findings }) + (hints ? `<div class="dim pane-hint">${hints}</div>` : "");
  };
  // Each window's share of the height, and an edge to drag between each two.
  const layout = () => {
    const ws = wins(), sizes = sizesFor(ws.length, keptSplits()[ws.length]);
    for (const e of pane.querySelectorAll(".code-wins > .win-edge")) e.remove();
    ws.forEach((w, k) => {
      w.style.flex = `${sizes[k]} 1 0px`;
      if (k) w.insertAdjacentHTML("beforebegin", `<div class="win-edge" data-edge="${k - 1}" title="${EDGE}"></div>`);
    });
    // A window that got smaller keeps its marked line in view.
    for (const w of ws) {
      const tr = w.querySelector("table.code tr.here"), box = w.querySelector(".code-scroll");
      if (!tr || !box) continue;
      const a = tr.getBoundingClientRect(), b = box.getBoundingClientRect();
      if (a.top < b.top || a.bottom > b.bottom) box.scrollTop += a.top - b.top - (b.height - a.height) / 2;
    }
  };
  const closeAll = () => { pane.classList.remove("open"); pane.innerHTML = ""; shown.clear(); tell(); };
  const closeWin = w => {
    shown.delete(w);
    w.remove();
    if (!wins().length) return closeAll();
    layout(); top(); tell();
  };
  const frame = () => {
    if (pane.querySelector(".code-wins")) return;
    pane.innerHTML = `<div class="drag-edge pane-edge" title="${DRAG}"></div><div class="pane-top"></div><div class="code-wins"></div>`;
  };
  // Marks lines a to b of window w, scrolls to them, and flashes them, or the window's head with no line.
  const flash = (w, line) => {
    const at = line ? [...w.querySelectorAll("table.code tr.here")] : [w];
    for (const x of at) { x.classList.remove("flash"); void x.offsetWidth; x.classList.add("flash"); }
    setTimeout(() => { for (const x of at) x.classList.remove("flash"); }, 1300);
  };
  const show = async a => {
    const dir = a.dataset.codeDir;
    const want = { repo: a.dataset.repo, sha: a.dataset.sha, file: a.dataset.code, dir, line: +a.dataset.line || 0, end: +a.dataset.end || 0, col: a.dataset.cellCol };
    const key = dir !== undefined ? dir : want.file;
    const id = `${want.repo}@${want.sha}:${dir !== undefined ? `${dir}/` : want.file}#${a.dataset.window || ""}`;
    pane.classList.add("open");
    frame();
    let w = wins().find(x => x.dataset.win === id);
    const again = !!w && dir === undefined && !!(shown.get(w) || {}).lines;
    if (!w) {
      w = document.createElement("section");
      w.className = "code-win";
      w.dataset.win = id;
      w.dataset.file = key;
      w.innerHTML = head(esc(dir !== undefined ? `${dir}/` : want.file), reading);
      pane.querySelector(".code-wins").appendChild(w);
      // A fifth window closes the top one.
      while (wins().length > MAX) { const old = wins()[0]; shown.delete(old); old.remove(); }
      layout(); tell();
    }
    const ask = String(++asks);
    w.dataset.ask = ask;
    let lines, got;
    try {
      [lines, got] = await Promise.all([dir !== undefined ? null : again ? shown.get(w).lines : (generatedText(want) !== undefined ? Promise.resolve(generatedText(want)) : ghRaw(want.repo, want.file, want.sha)).then(t => t.split("\n")), ctx(want)]);
    } catch (err) {
      if (w.dataset.ask === ask) w.innerHTML = head(esc(want.file || `${dir}/`), `<span class="errors">Couldn't read it: ${esc(err.message || err)}</span>`);
      return;
    }
    if (!w.isConnected || w.dataset.ask !== ask) return;
    w.classList.remove("wide", "dir");
    delete w.dataset.line;
    delete w.dataset.cell;
    if (dir !== undefined) {
      w.classList.add("dir");
      w.innerHTML = dirHtml({ dir, note: got.note });
      shown.set(w, { ...want, ...got });
    } else {
      if (!again) w.innerHTML = html({ ...want, ...got, generated: generatedText(want) !== undefined }, lines);
      else {
        for (const tr of w.querySelectorAll("table.code tr.here")) tr.classList.remove("here");
        const note = w.querySelector(".win-note");
        if (note) note.innerHTML = got.note || "";
      }
      shown.set(w, { ...want, ...got, lines });
    }
    top();
    const s = shown.get(w), CL = codeLines();
    if (want.col && CL) CL.openCell(w, s);
    if (want.line && CL && dir === undefined) CL.mark(w, want.line, want.end || want.line);
    else if (want.line) {
      for (let n = want.line; n <= (want.end || want.line); n++) { const tr = w.querySelector(`#code-L${n}`); if (tr) tr.classList.add("here"); }
      const at = w.querySelector(`#code-L${want.line}`); if (at) at.scrollIntoView({ block: "center" });
    }
    if (a.dataset.lineOpen !== undefined && want.line && CL && dir === undefined) CL.open(w, s, want.line);
    if (again) flash(w, want.line);
  };
  root.addEventListener("click", e => {
    const a = e.target.closest("[data-code], [data-code-dir]");
    // The pane's own links are its listener's below.
    if (!a || pane.contains(a)) return;
    e.preventDefault();
    show(a);
  });
  pane.addEventListener("click", e => {
    const w = e.target.closest(".code-win");
    if (e.target.closest("[data-code-close]")) return w ? closeWin(w) : closeAll();
    // A folder's column, and a line's details, link to files: each opens in a window of its own.
    const a = e.target.closest("a[data-code]");
    if (a) { e.preventDefault(); return show(a); }
    if (!w) return;
    if (e.target.closest("[data-line-close]")) return codeLines() && codeLines().close(w);
    // A click anywhere on a line opens its details in its window, unless the reader was selecting its text.
    const tr = e.target.closest("table.code tr[data-line]");
    const s = shown.get(w);
    if (tr && s && s.lines && codeLines() && !window.getSelection().toString()) codeLines().open(w, s, +tr.dataset.line);
  });
  if (typeof document === "undefined" || !document.addEventListener) return;
  // The pane's left edge sets the width of the code (--code-w), and the line column's left edge sets the
  // column's width (--info-w), the same in every window. With a column open, the pane is as wide as both,
  // so each edge stays under the pointer.
  const info = () => pane.querySelector(".code-win.wide .line-info");
  const room = () => info() ? info().offsetWidth + INFO_EXTRA : 0;
  const css = name => px => px == null ? pane.style.removeProperty(name) : pane.style.setProperty(name, px + "px");
  C.dragWidth(".code-pane .pane-edge", pane, { key: "codePaneWidth", from: "left", min: 360,
    max: () => innerWidth * 0.94 - room(), width: () => pane.offsetWidth - room(), set: css("--code-w") });
  C.dragWidth(".code-pane .info-edge", info, { key: "codeLineWidth", from: "left", min: 240, max: 900, set: css("--info-w") });
  // The edge between two windows moves the split between them, as Checks.dragWidth does a width, and
  // keeps it for that count of windows. A double-click makes them equal again.
  pane.addEventListener("mousedown", e => {
    const edge = e.target.closest(".win-edge");
    if (!edge || e.button !== 0) return;
    e.preventDefault();
    const ws = wins(), i = +edge.dataset.edge, y0 = e.clientY;
    const total = ws.reduce((t, w) => t + w.offsetHeight, 0);
    const from = sizesFor(ws.length, keptSplits()[ws.length]);
    edge.classList.add("drag"); document.body.classList.add("resizing-rows");
    const move = ev => {
      const sizes = moveSplit(from, i, ev.clientY - y0, total);
      ws.forEach((w, k) => { w.style.flex = `${sizes[k]} 1 0px`; });
      localStorage.setItem(SPLIT, JSON.stringify({ ...keptSplits(), [ws.length]: sizes }));
    };
    const up = () => {
      edge.classList.remove("drag"); document.body.classList.remove("resizing-rows");
      removeEventListener("mousemove", move); removeEventListener("mouseup", up);
    };
    addEventListener("mousemove", move); addEventListener("mouseup", up);
  });
  pane.addEventListener("dblclick", e => {
    if (!e.target.closest(".win-edge")) return;
    const kept = keptSplits();
    delete kept[wins().length];
    localStorage.setItem(SPLIT, JSON.stringify(kept));
    layout();
  });
  // Esc closes the lowest window's line details first, then the bottom window.
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape" || !pane.classList.contains("open")) return;
    const ws = wins(), open = ws.filter(w => w.classList.contains("wide")).pop();
    if (open && codeLines()) codeLines().close(open);
    else if (ws.length) closeWin(ws[ws.length - 1]);
    else closeAll();
  });
}

const CodePane = { html, attach, addText, marksHtml, marksUsed, legendHtml, sizesFor, moveSplit, MAX };
if (node) module.exports = CodePane;
else window.CodePane = CodePane;
})();
