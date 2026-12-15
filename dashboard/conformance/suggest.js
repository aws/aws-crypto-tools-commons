// dashboard/conformance/suggest.js: rewrite a Smithy conformance reason where the page shows it, and post the
// change to the PR as a GitHub suggestion on scripts/smithy-conformance/config.toml.
// The Smithy conformance page and the All checks side column both load it. With a PR in the PR box, each reason
// that comes from a config.toml entry is editable text. Typing in it opens a preview under it, drawn like
// GitHub's "Suggested change": the entry's lines at the PR's head in red, the new lines in green, and a post
// button. A difference with no entry gets a "Document it" button, which drafts a new [[deviation]] entry.
// A draft belongs to the config.toml entry, not to the box: one entry can explain several differences, and
// each of their boxes shows the draft.
// Load it after ../test-servers/loader.js and ../checks.js.
(() => {
"use strict";
const node = typeof module !== "undefined";
const C = node ? require("../checks.js") : window.Checks;
const CONFIG = "scripts/smithy-conformance/config.toml";
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// ---------- config.toml ----------
// Python's fnmatch.fnmatchcase, which conform.py matches a deviation's id glob with: * is any text, ? one
// character, [abc] and [!abc] a set. A [ with no ] is itself.
function globRe(pat) {
  let re = "", i = 0;
  while (i < pat.length) {
    const c = pat[i++];
    if (c === "*") re += ".*";
    else if (c === "?") re += ".";
    else if (c === "[") {
      let j = i;
      if (pat[j] === "!") j++;
      if (pat[j] === "]") j++;
      while (j < pat.length && pat[j] !== "]") j++;
      if (j >= pat.length) { re += "\\["; continue; }
      let set = pat.slice(i, j).replace(/\\/g, "\\\\");
      i = j + 1;
      if (set[0] === "!") set = "^" + set.slice(1);
      else if (set[0] === "^") set = "\\" + set;
      re += `[${set}]`;
    } else re += c.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  }
  return new RegExp(`^(?:${re})$`, "s");
}
const fnmatch = (name, pat) => globRe(pat).test(name);
// A finding id as a glob that matches only itself.
const escapeGlob = id => String(id).replace(/[*?[]/g, "[$&]");

// A TOML basic string's text with its escapes undone. multi: it was a """ string, whose first newline and
// line-ending backslashes are not part of the text.
const ESCAPES = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", '"': '"', "\\": "\\" };
function unescapeBasic(s, multi) {
  if (multi) s = s.replace(/^\r?\n/, "");
  return s.replace(/\\(?:u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|([btnfr"\\])|[ \t]*\r?\n\s*)/g,
    (m, u, U, c) => u || U ? String.fromCodePoint(parseInt(u || U, 16)) : c ? ESCAPES[c] : "");
}

// The value that starts at text[i]: {end, value}. end is the offset just past it. value is a string's text,
// or null for any other value (a number, an array, a table).
function scanValue(text, i) {
  if (text.startsWith('"""', i) || text.startsWith("'''", i)) {
    const q = text[i];
    let j = i + 3;
    while (j < text.length) {
      if (q === '"' && text[j] === "\\") { j += 2; continue; }
      if (text.startsWith(q.repeat(3), j)) {
        // Up to two more quotes right before the closing three belong to the text.
        let e = j + 3;
        while (text[e] === q && e - j < 5) e++;
        const raw = text.slice(i + 3, e - 3);
        return { end: e, value: q === '"' ? unescapeBasic(raw, true) : raw.replace(/^\r?\n/, "") };
      }
      j++;
    }
    return { end: text.length, value: null };
  }
  if (text[i] === '"' || text[i] === "'") {
    const q = text[i];
    let j = i + 1;
    while (j < text.length && text[j] !== q && text[j] !== "\n") j += q === '"' && text[j] === "\\" ? 2 : 1;
    return { end: j + 1, value: q === '"' ? unescapeBasic(text.slice(i + 1, j), false) : text.slice(i + 1, j) };
  }
  // Anything else ends at the end of its line, unless it is an array or inline table still open there.
  let depth = 0, j = i;
  while (j < text.length) {
    const c = text[j];
    if (c === '"' || c === "'") { j = scanValue(text, j).end; continue; }
    if (c === "#") { while (j < text.length && text[j] !== "\n") j++; continue; }
    if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") depth--;
    else if (c === "\n" && depth <= 0) break;
    j++;
  }
  return { end: j, value: null };
}

// config.toml as {lines, entries}. Each [[kind]] block is an entry: {kind, start, end, fields}, where start
// is its header line and end its last key's last line (0-based). fields[key] is {start, end, prefix, value,
// suffix}: the key's lines, the text before its value ("  reason = "), the value, and what follows the
// value on its last line, like a comment.
function parseConfig(text) {
  text = String(text);
  const lines = text.split("\n"), starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") starts.push(i + 1);
  const lineOf = off => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; starts[m] <= off ? lo = m : hi = m - 1; } return lo; };
  const entries = [];
  let cur = null, ln = 0;
  while (ln < lines.length) {
    const s = lines[ln];
    let m;
    if ((m = /^\s*\[\[\s*([\w.-]+)\s*\]\]/.exec(s))) { cur = { kind: m[1], start: ln, end: ln, fields: {} }; entries.push(cur); ln++; continue; }
    // A [table] header ends the entry before it.
    if (/^\s*\[/.test(s)) { cur = null; ln++; continue; }
    if ((m = /^\s*("[^"]*"|'[^']*'|[\w-]+)\s*=\s*/.exec(s))) {
      const v = scanValue(text, starts[ln] + m[0].length);
      const end = lineOf(Math.max(v.end - 1, starts[ln]));
      const eol = end + 1 < starts.length ? starts[end + 1] - 1 : text.length;
      if (cur) {
        cur.fields[m[1].replace(/^["']|["']$/g, "")] = { start: ln, end, prefix: m[0], value: v.value, suffix: text.slice(Math.min(v.end, eol), eol) };
        cur.end = end;
      }
      ln = end + 1;
      continue;
    }
    ln++;
  }
  return { lines, entries };
}

const deviations = cfg => cfg.entries.filter(e => e.kind === "deviation" && e.fields.id && typeof e.fields.id.value === "string");
// The [[deviation]] entries whose id glob matches a finding id, in file order.
const hitsFor = (cfg, id) => deviations(cfg).filter(e => fnmatch(id, e.fields.id.value));
// The entry that explains a finding, as conform.py picks it: the one entry whose glob matches its id. A
// finding two entries match is open until one is narrowed, so it has none. A finding that names its entry
// (deviation, the id of the entry that accepted it) gets that one.
function entryFor(cfg, f) {
  if (f.deviation) return deviations(cfg).find(e => e.fields.id.value === f.deviation) || null;
  const hits = hitsFor(cfg, f.id);
  return hits.length === 1 ? hits[0] : null;
}

// Text typed into the page as a TOML basic string, on one line. It can't end the string or start a key.
const clean = s => String(s).replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
const tomlString = s => `"${clean(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

// Whether one of two texts says the same as the start of the other, ignoring case, spacing and the
// punctuation at the end. Then a reason's justification only repeats it, and the page shows the reason.
const norm = s => String(s || "").toLowerCase().replace(/\s+/g, " ").trim().replace(/[\s.!?;:,]+$/, "");
const sameStart = (a, b) => { const x = norm(a), y = norm(b); return !!x && !!y && (x.startsWith(y) || y.startsWith(x)); };
// The justification to show beside a reason: "" when it repeats the reason.
const justificationOf = (reason, justification) => justification && !sameStart(reason, justification) ? justification : "";

// The lines of one file's patch that a review comment can be on: those the patch adds and the unchanged ones
// around them, by their line number in the PR's version of the file.
function diffLines(patch) {
  const out = new Set();
  let n = 0;
  for (const line of String(patch || "").split("\n")) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) n = +hunk[1];
    else if (line[0] === "+" || line[0] === " ") out.add(n++);
  }
  return out;
}

// ---------- what a draft changes ----------
// A plan is what one draft does to config.toml: {kind, start, end, old, new}. kind is "suggestion" when
// GitHub can take a suggestion on lines start..end (1-based), else "comment". old is those lines and new
// what replaces them.
const allIn = (inDiff, start, end) => { for (let l = start; l <= end; l++) if (!inDiff.has(l)) return false; return true; };

// A new reason for an entry. The page shows only the reason when the justification repeats it, so the
// justification goes too, and the lines between the two stay as they are.
function rewordPlan(cfg, entry, text, inDiff) {
  const r = entry.fields.reason, j = entry.fields.justification;
  if (!r) return null;
  const drop = j && typeof j.value === "string" && sameStart(r.value, j.value);
  const start = drop ? Math.min(r.start, j.start) : r.start, end = drop ? Math.max(r.end, j.end) : r.end;
  const out = [];
  for (let l = start; l <= end; l++) {
    if (l === r.start) out.push(r.prefix + tomlString(text) + r.suffix);
    else if (l <= r.end && l > r.start) continue;
    else if (drop && l >= j.start && l <= j.end) continue;
    else out.push(cfg.lines[l]);
  }
  return { kind: allIn(inDiff, start + 1, end + 1) ? "suggestion" : "comment", start: start + 1, end: end + 1,
    old: cfg.lines.slice(start, end + 1), new: out };
}

// A new [[deviation]] entry for a finding no entry explains. It goes after the last line of an entry that
// the PR's diff shows, a [[deviation]] one if it can: the suggestion puts that line back, then a blank line
// and the new entry. With no such line, it is a comment with the entry to add.
function addPlan(cfg, id, text, inDiff) {
  const entry = ["[[deviation]]", `id = ${tomlString(escapeGlob(id))}`, `reason = ${tomlString(text)}`];
  const shown = cfg.entries.filter(e => inDiff.has(e.end + 1));
  const at = shown.filter(e => e.kind === "deviation").pop() || shown.pop();
  if (!at) return { kind: "comment", add: true, start: null, end: null, old: [], new: entry };
  const line = cfg.lines[at.end];
  return { kind: "suggestion", add: true, start: at.end + 1, end: at.end + 1, old: [line], new: [line, "", ...entry] };
}

// A Markdown code fence longer than any run of backticks in the lines, so typed backticks can't end it.
const fence = lines => "`".repeat(Math.max(3, ...lines.map(l => Math.max(0, ...(l.match(/`+/g) || []).map(r => r.length + 1)))));
const fileUrl = (pr, start, end) => `https://github.com/${pr.repo}/blob/${pr.sha}/${CONFIG}${start ? `#L${start}${end > start ? `-L${end}` : ""}` : ""}`;
const linesWords = (start, end) => end > start ? `lines ${start}–${end}` : `line ${start}`;

// The request a plan posts: {path, body}. A suggestion is a review comment on the lines at the PR's head; a
// comment goes on the PR's conversation and shows the change as before and after.
function requestFor(pr, plan) {
  if (plan.kind === "suggestion") {
    const f = fence(plan.new);
    const body = { body: `${f}suggestion\n${plan.new.join("\n")}\n${f}`, commit_id: pr.sha, path: CONFIG, line: plan.end, side: "RIGHT" };
    if (plan.start < plan.end) Object.assign(body, { start_line: plan.start, start_side: "RIGHT" });
    return { path: `repos/${pr.repo}/pulls/${pr.n}/comments`, body };
  }
  if (plan.add) {
    const f = fence(plan.new);
    return { path: `repos/${pr.repo}/issues/${pr.n}/comments`,
      body: { body: `Add this to [\`config.toml\`](${fileUrl(pr)}):\n${f}toml\n${plan.new.join("\n")}\n${f}` } };
  }
  const f = fence([...plan.old, ...plan.new]);
  return { path: `repos/${pr.repo}/issues/${pr.n}/comments`,
    body: { body: `Reword this reason in [\`config.toml\` ${linesWords(plan.start, plan.end)}](${fileUrl(pr, plan.start, plan.end)}):\n`
      + `${f}toml\n# before:\n${plan.old.join("\n")}\n# after:\n${plan.new.join("\n")}\n${f}` } };
}

// Why GitHub refused a post, in words that say what to do. status is 0 when GitHub couldn't be reached.
function errorWords(status, repo, n) {
  if (status === 401) return "Your GitHub token isn't valid. Add a new one on the Settings page.";
  if (status === 403) return `Your GitHub token can't comment on ${repo}. Add a token that can write pull requests on the Settings page.`;
  if (status === 404) return `GitHub can't find ${repo}#${n} for your token. Add a token that can write pull requests on the Settings page.`;
  if (status === 422) return "GitHub can't comment on those lines at this commit. Reload the page: the PR may have new commits.";
  return status ? `Couldn't post: GitHub answered ${status}.` : "Couldn't reach GitHub.";
}

// The one function that writes to GitHub. Only a click on a post button calls it.
async function post(req) {
  const auth = typeof token === "function" ? token() : "";
  const res = await fetch("https://api.github.com/" + req.path, { method: "POST",
    headers: { Accept: "application/vnd.github+json", "Content-Type": "application/json", Authorization: "Bearer " + auth },
    body: JSON.stringify(req.body) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(`GitHub ${res.status}`), { status: res.status });
  return out;
}

// ---------- the page's drafts ----------
// pr(repo): {repo, n, sha, cfg, inDiff} for the PR in the PR box: its config.toml at its head, and the lines
// of it the PR's diff shows. A key names one entry, "<repo>|<header line>", or a finding with none yet,
// "<repo>|new:<finding id>". known[key] is {pr, entry, id, original}. drafts[key] is the typed text, kept
// only while it differs from the original. active is the box being edited: {at, keys}. open holds the
// keys whose "Document it" was clicked.
const ui = { source: "", onRead: () => {}, prs: new Map(), known: new Map(), drafts: new Map(), open: new Set(),
  posted: new Map(), errors: new Map(), posting: new Set(), active: null, focus: null };

// Which PR the page shows, and what to call when a PR's config.toml has been read. A new PR drops every draft.
function setSource(source, onRead) {
  if (source !== ui.source) {
    for (const k of ["prs", "known", "drafts", "open", "posted", "errors", "posting"]) ui[k].clear();
    ui.active = null;
  }
  ui.source = source || "";
  ui.onRead = onRead || (() => {});
}

async function readPr(source, repo) {
  const p = (await C.prsFor(source)).find(x => x.repo === repo);
  if (!p || p.pr.state !== "open") return null;
  const sha = p.pr.head.sha;
  const [text, files] = await Promise.all([ghRaw(repo, CONFIG, sha), C.prFiles(p)]);
  const file = files.find(f => f.filename === CONFIG);
  return { repo, n: p.n, sha, cfg: parseConfig(text), inDiff: diffLines(file && file.patch) };
}
// The open PR of repo that the PR box is about, once its config.toml is read; null before, on main, and
// when it has no config.toml.
function prOf(repo) {
  if (!ui.source || !repo || node) return null;
  const key = ui.source + "|" + repo;
  if (!ui.prs.has(key)) {
    ui.prs.set(key, undefined);
    readPr(ui.source, repo).catch(() => null).then(v => { ui.prs.set(key, v); ui.onRead(); });
  }
  return ui.prs.get(key) || null;
}

const keyOf = (pr, e) => {
  const key = `${pr.repo}|${e.start}`;
  if (!ui.known.has(key)) ui.known.set(key, { pr, entry: e, original: e.fields.reason.value });
  return key;
};
const newKey = (pr, f) => {
  const key = `${pr.repo}|new:${f.id}`;
  if (!ui.known.has(key)) ui.known.set(key, { pr, id: f.id, original: "" });
  return key;
};
const textOf = key => ui.drafts.has(key) ? ui.drafts.get(key) : ui.known.get(key).original;
const planOf = key => {
  const k = ui.known.get(key), text = ui.drafts.get(key);
  return k.entry ? rewordPlan(k.pr.cfg, k.entry, text, k.pr.inDiff) : addPlan(k.pr.cfg, k.id, text, k.pr.inDiff);
};

const editHtml = (at, keys, text, placeholder = "") => `<span class="sg-edit" contenteditable="plaintext-only" spellcheck="false"`
  + ` data-sg="${esc(at)}" data-sg-keys="${esc(keys.join(" "))}"${placeholder ? ` data-placeholder="${esc(placeholder)}"` : ""}`
  + ` title="Click to rewrite it. Esc puts it back.">${esc(text)}</span>`;

// A reason the page shows, editable when every finding it is about has a config.toml entry with a reason.
// at names the box, unique on the page. html is how the reason shows when it isn't editable.
function reasonHtml({ repo, findings, at, html }) {
  const pr = prOf(repo);
  if (!pr) return html;
  const entries = findings.map(f => entryFor(pr.cfg, f));
  if (!entries.length || entries.some(e => !e || !e.fields.reason || typeof e.fields.reason.value !== "string")) return html;
  const keys = [...new Set(entries.map(e => keyOf(pr, e)))];
  return editHtml(at, keys, textOf(keys[0]));
}

// A finding that no entry explains gets "Document it" on its card, and once clicked, an empty reason to type.
function undocumented(repo, f) {
  const pr = prOf(repo);
  return pr && f.status === "open" && !hitsFor(pr.cfg, f.id).length ? newKey(pr, f) : null;
}
function docButtonHtml(repo, f, at) {
  const key = undocumented(repo, f);
  return key && !ui.open.has(key) ? `<button class="sg-doc" data-sg-doc="${esc(key)}" data-sg-at="${esc(at)}">Document it</button>` : "";
}
function docEditHtml(repo, f, at) {
  const key = undocumented(repo, f);
  return key && ui.open.has(key) ? editHtml(at, [key], textOf(key), "Why the Rust code differs from the model") : "";
}

// Where the preview of box at goes. It shows only under the box being edited.
const previewHtml = (at, repo) => prOf(repo) ? `<div class="sg-preview" data-sg-for="${esc(at)}">${previewInner(at)}</div>` : "";
function previewInner(at) {
  if (!ui.active || ui.active.at !== at) return "";
  const keys = ui.active.keys.filter(k => ui.known.has(k) && (ui.drafts.has(k) && clean(ui.drafts.get(k)) || ui.posted.has(k)));
  if (!keys.length) return "";
  const plans = keys.map(k => [k, planOf(k)]);
  const blocks = plans.map(([k, p]) => {
    const pr = ui.known.get(k).pr;
    const where = p.start ? `config.toml ${linesWords(p.start, p.end)}` : "config.toml";
    const lines = [...p.old.map(l => `<div class="del">${esc(l) || " "}</div>`), ...p.new.map(l => `<div class="add">${esc(l) || " "}</div>`)].join("");
    const note = p.kind === "comment" ? `<div class="sg-note">${p.add ? "This PR's diff shows no end of an entry" : "This PR doesn't change these lines"}, so GitHub can't take a suggestion here.</div>` : "";
    const done = ui.posted.has(k) ? `<div class="sg-done"><a href="${esc(ui.posted.get(k))}" target="_blank">Posted ↗</a></div>` : "";
    const err = ui.errors.has(k) ? `<div class="sg-err">${esc(ui.errors.get(k))}</div>` : "";
    return `<div class="sg-block"><div class="sg-file"><span>${p.kind === "suggestion" ? "Suggested change" : "Comment"}</span>`
      + `<a href="${esc(fileUrl(pr, p.start, p.end))}" target="_blank">${esc(where)} ↗</a></div>`
      + `<div class="sg-diff">${lines}</div>${note}${err}${done}</div>`;
  }).join("");
  const left = plans.filter(([k]) => !ui.posted.has(k));
  if (!left.length) return blocks;
  const busy = left.some(([k]) => ui.posting.has(k));
  const word = left.every(([, p]) => p.kind === "suggestion") ? "Post suggestion" : left.every(([, p]) => p.kind === "comment") ? "Post as a comment" : "Post";
  return blocks + `<div class="sg-btns"><button class="btn" data-sg-post${busy ? " disabled" : ""}>${busy ? "Posting…" : word}</button>`
    + `<button class="btn" data-sg-cancel>Cancel</button></div>`;
}

// ---------- events ----------
const all = sel => typeof document === "undefined" ? [] : [...document.querySelectorAll(sel)];
const refresh = () => { for (const p of all(".sg-preview[data-sg-for]")) p.innerHTML = previewInner(p.dataset.sgFor); };

// The text in box el became text: it is the draft of each of its entries, and every other box of those
// entries shows it.
function typed(el) {
  const text = el.textContent, keys = el.dataset.sgKeys.split(" ");
  for (const k of keys) {
    if (clean(text) === clean(ui.known.get(k).original) && !ui.known.get(k).id) ui.drafts.delete(k);
    else ui.drafts.set(k, text);
    ui.posted.delete(k);
    ui.errors.delete(k);
  }
  ui.active = { at: el.dataset.sg, keys };
  for (const other of all("[data-sg-keys]")) {
    if (other === el) continue;
    const k = other.dataset.sgKeys.split(" ")[0];
    if (keys.includes(k) && other.textContent !== textOf(k)) other.textContent = textOf(k);
  }
  refresh();
}

// Esc or Cancel: the boxes of the active entries show their reasons again.
function putBack(redraw) {
  for (const k of ui.active ? ui.active.keys : []) { ui.drafts.delete(k); ui.errors.delete(k); ui.open.delete(k); }
  ui.active = null;
  redraw();
}

async function submit() {
  const keys = ui.active ? ui.active.keys.filter(k => ui.drafts.has(k) && clean(ui.drafts.get(k)) && !ui.posted.has(k)) : [];
  for (const k of keys) ui.posting.add(k);
  refresh();
  for (const k of keys) {
    const pr = ui.known.get(k).pr;
    try {
      const out = await post(requestFor(pr, planOf(k)));
      ui.posted.set(k, out.html_url || `https://github.com/${pr.repo}/pull/${pr.n}`);
    } catch (e) {
      ui.errors.set(k, errorWords(e.status || 0, pr.repo, pr.n));
    }
    ui.posting.delete(k);
    refresh();
  }
}

// Makes the editable reasons and previews inside root work. redraw draws the page again. These listeners
// run first and keep a click or key inside a reason or a preview from reaching the box's own listeners,
// like the one that opens the code pane.
function attach(root, redraw) {
  root.addEventListener("click", e => {
    if (!e.target.closest || !e.target.closest("[data-sg], .sg-preview, [data-sg-doc]")) return;
    e.stopPropagation();
    const doc = e.target.closest("[data-sg-doc]");
    if (doc) {
      e.preventDefault();
      ui.open.add(doc.dataset.sgDoc);
      ui.active = { at: doc.dataset.sgAt, keys: [doc.dataset.sgDoc] };
      ui.focus = doc.dataset.sgAt;
      return redraw();
    }
    if (e.target.closest("[data-sg-cancel]")) return putBack(redraw);
    if (e.target.closest("[data-sg-post]:not([disabled])")) submit();
  }, true);
  root.addEventListener("input", e => { const el = e.target.closest && e.target.closest("[data-sg]"); if (el) typed(el); }, true);
  root.addEventListener("keydown", e => {
    // Esc on a preview's button closes it too.
    if (e.key === "Escape" && e.target.closest && e.target.closest(".sg-preview")) { e.stopPropagation(); return putBack(redraw); }
    const el = e.target.closest && e.target.closest("[data-sg]");
    if (!el) return;
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); el.blur(); putBack(redraw); }
    // A reason is one line.
    else if (e.key === "Enter") e.preventDefault();
  }, true);
  root.addEventListener("paste", e => {
    if (!e.target.closest || !e.target.closest("[data-sg]")) return;
    e.preventDefault();
    document.execCommand("insertText", false, clean(e.clipboardData.getData("text/plain")));
  }, true);
}

// Runs draw, which may replace the page's HTML, and puts the cursor back where it was in the box being
// edited, so a redraw while data arrives doesn't stop the typing.
function keep(draw) {
  const a = typeof document !== "undefined" ? document.activeElement : null;
  const at = a && a.dataset && a.dataset.sg;
  let offset = null;
  const sel = at && getSelection();
  if (sel && sel.rangeCount && a.contains(sel.anchorNode)) {
    const r = document.createRange();
    r.selectNodeContents(a);
    r.setEnd(sel.anchorNode, sel.anchorOffset);
    offset = r.toString().length;
  }
  draw();
  const want = ui.focus || at;
  ui.focus = null;
  const el = want && all("[data-sg]").find(x => x.dataset.sg === want);
  if (!el) return;
  el.focus();
  const text = el.firstChild, r = document.createRange();
  if (text) r.setStart(text, Math.min(offset == null ? text.length : offset, text.length));
  else r.setStart(el, 0);
  r.collapse(true);
  getSelection().removeAllRanges();
  getSelection().addRange(r);
}

const Suggest = { CONFIG, fnmatch, escapeGlob, parseConfig, entryFor, hitsFor, tomlString, sameStart, justificationOf, diffLines,
  rewordPlan, addPlan, requestFor, errorWords, post, setSource, reasonHtml, docButtonHtml, docEditHtml, previewHtml, attach, keep,
  _ui: ui, _typed: typed, _submit: submit };
if (node) module.exports = Suggest;
else window.Suggest = Suggest;
})();
