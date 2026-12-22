// dashboard/health/history.js: the Health page's graphs, from the daily history that
// test-server-common/tools/dashboard_history.js writes to history.json on the dashboard-history branch.
// A row is one day, library and language; a library's "all" row is its daily test server run.
// The page (index.html) draws what this file works out: the picker, each graph's lines, and the SVG.
(() => {
"use strict";
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Where the history is: the file on its own branch of commons, which the workflow commits to once a day.
const BRANCH = "dashboard-history", FILE = "history.json";
const WORKFLOW = "https://github.com/aws/aws-crypto-tools-commons/actions/workflows/dashboard-history.yml";

// A line's color, by its place among the picked lines, from checks.css's colors. After the colors run out,
// the same colors come back dashed.
const COLORS = ["--blue", "--red", "--amber", "--green", "--purple", "--text", "--dim"];
const DASHES = ["", "6 3", "2 3"];
const styleOf = n => ({ color: `var(${COLORS[n % COLORS.length]})`, dash: DASHES[Math.floor(n / COLORS.length) % DASHES.length] });

const key = (lib, lang) => `${lib}|${lang}`;
const pct = (n, of) => of ? Math.round(1000 * n / of) / 10 : null;

// The history's rows by day, library and language, and its languages and libraries.
function indexOf(history) {
  const at = new Map(), libs = new Set(), langs = new Set(), pairs = new Set();
  for (const r of history.rows || []) {
    at.set(`${r.date}|${r.library}|${r.language}`, r);
    libs.add(r.library);
    if (r.language !== "all") { langs.add(r.language); pairs.add(key(r.library, r.language)); }
  }
  const dates = [...new Set((history.rows || []).map(r => r.date))].sort();
  return { at, libs: [...libs].sort(), langs: [...langs].sort(), pairs, dates, row: (d, lib, lang) => at.get(`${d}|${lib}|${lang}`) || null };
}

// Every day from `days` days before the history's newest day to it, a day with no row included, so the
// x axis keeps time even when the job skipped a day.
function daysOf(ix, days) {
  if (!ix.dates.length) return [];
  const last = new Date(ix.dates[ix.dates.length - 1] + "T00:00:00Z"), out = [];
  // A history shorter than the range starts at its first day, so the graphs don't open on empty weeks.
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(last.getTime() - i * 864e5).toISOString().slice(0, 10);
    if (d >= ix.dates[0]) out.push(d);
  }
  return out;
}

// ---------- the picker ----------
// The library x language boxes. picked is a Set of "library|language". toggle turns boxes on, or off when
// all of them are on already.
function toggle(picked, keys) {
  const all = keys.every(k => picked.has(k));
  const out = new Set(picked);
  for (const k of keys) all ? out.delete(k) : out.add(k);
  return out;
}
// A library's or a language's header shows only its boxes; when only they show already, it shows every box.
function only(ix, picked, keys) {
  return picked.size === keys.length && keys.every(k => picked.has(k)) ? new Set(ix.pairs) : new Set(keys);
}
const libKeys = (ix, lib) => ix.langs.map(l => key(lib, l)).filter(k => ix.pairs.has(k));
const langKeys = (ix, lang) => ix.libs.map(l => key(l, lang)).filter(k => ix.pairs.has(k));

// The picker as a table: a row per library, a column per language, a box where the history has that pair.
function pickerHtml(ix, picked) {
  const head = ix.langs.map(l => `<th><a data-pick-lang="${esc(l)}" title="Show only ${esc(l)}; click again to show everything">${esc(l)}</a></th>`).join("");
  const rows = ix.libs.map(lib => `<tr><th><a data-pick-lib="${esc(lib)}" title="Show only ${esc(lib)}; click again to show everything">${esc(lib)}</a></th>`
    + ix.langs.map(l => ix.pairs.has(key(lib, l))
      ? `<td><input type="checkbox" data-pick="${esc(key(lib, l))}"${picked.has(key(lib, l)) ? " checked" : ""} title="${esc(lib)} in ${esc(l)}"></td>` : "<td></td>").join("") + "</tr>").join("");
  return `<table class="picker"><thead><tr><th></th>${head}</tr></thead><tbody>${rows}</tbody></table>`;
}

// ---------- the graphs ----------
// A graph: {id, title, unit, lines: [{key, label, values (one per day, null for none), dashed, tip}], total}.
// total is a dashed line of the most there is to count, like a spec's requirements.
function line(label, days, value, extra = {}) {
  return { key: extra.key || label, label, values: days.map(value), ...extra };
}
const has = l => l.values.some(v => v !== null && v !== undefined);
// The picked languages of one library, in the history's order.
const langsOf = (ix, picked, lib) => ix.langs.filter(l => picked.has(key(lib, l)));
// The picked libraries: a library is picked when some of its boxes are.
const libsOf = (ix, picked) => ix.libs.filter(lib => libKeys(ix, lib).some(k => picked.has(k)));

// The sections of graphs, in the page's order, for the picked boxes and days.
function sections(ix, picked, days) {
  const out = [];
  const perLib = (title, unit, value, more = {}) => libsOf(ix, picked).map(lib => ({ id: `${more.id}-${lib}`, title: `${lib}`, unit,
    lines: langsOf(ix, picked, lib).map(l => line(l, days, d => value(ix.row(d, lib, l)), { key: key(lib, l) })).filter(has) })).filter(g => g.lines.length);

  // (h) main's daily run: how long it took, and whether it passed.
  const runs = libsOf(ix, picked).map(lib => line(lib, days, d => { const r = ix.row(d, lib, "all"); return r && r.run ? r.run.minutes : null; },
    { key: lib, marks: days.map(d => { const r = ix.row(d, lib, "all"); return r && r.run && r.run.conclusion !== "success" ? "❌" : ""; }) })).filter(has);
  out.push({ id: "runs", title: "Main's daily test server run", about: "How long each library's daily run on main took, in minutes. ❌ marks a run that didn't pass.",
    graphs: runs.length ? [{ id: "runs", title: "", unit: " min", lines: runs }] : [] });

  // (c) test server tests run, one graph per library: never two libraries in one graph.
  out.push({ id: "tests", title: "Test server tests run", about: "The library's test server tests that ran in each language, passed or failed.",
    graphs: perLib("", "", r => r && r.tests ? r.tests.ran : null, { id: "tests" }) });
  // (d) the share of the library's tests each language runs.
  out.push({ id: "share", title: "Share of the tests each language runs", about: "Of all the library's test server tests, the ones that ran in each language.",
    graphs: perLib("", "%", r => r && r.tests ? pct(r.tests.ran, r.tests.of) : null, { id: "share" }) });
  // (e) tests that pass in every language, by library.
  const every = libsOf(ix, picked).map(lib => line(lib, days, d => { const r = ix.row(d, lib, "all"); return r && r.tests ? pct(r.tests.n, r.tests.of) : null; }, { key: lib })).filter(has);
  out.push({ id: "every", title: "Tests that pass in every language", about: "The share of each library's test server tests that pass in all its languages.",
    graphs: every.length ? [{ id: "every", title: "", unit: "%", lines: every }] : [] });

  // (f) line, branch and mutation coverage, side by side for one library and language.
  const cov = [];
  for (const lib of libsOf(ix, picked)) for (const l of langsOf(ix, picked, lib)) {
    const lines = [["lines", "lines run", r => r.lines && pct(r.lines.ran, r.lines.of)], ["branches", "branch sides run", r => r.branches && pct(r.branches.ran, r.branches.of)],
      ["mutants", "mutants caught", r => r.mutants && pct(r.mutants.caught, r.mutants.of)]]
      .map(([k, label, f]) => line(label, days, d => { const r = ix.row(d, lib, l); return r ? f(r) ?? null : null; }, { key: k })).filter(has);
    if (lines.length) cov.push({ id: `cov-${lib}-${l}`, title: `${lib} in ${l}`, unit: "%", lines, fixed: true });
  }
  out.push({ id: "coverage", title: "Lines, branch sides and mutants covered", about: "Each one as a share, for one library and language, from its test server and its own tests. Only the days the daily job ran have these, because GitHub keeps only the newest of these reports.", graphs: cov });

  // (g) spec requirements covered, as a count, with the spec's total dashed. ESDK in rust-cpp counts against
  // the C++ shim's own spec, so it gets its own graph.
  const spec = [];
  for (const lib of libsOf(ix, picked)) {
    const groups = lib === "ESDK" ? [langsOf(ix, picked, lib).filter(l => l !== "rust-cpp"), langsOf(ix, picked, lib).filter(l => l === "rust-cpp")] : [langsOf(ix, picked, lib)];
    groups.forEach((langs, i) => {
      const lines = langs.map(l => line(l, days, d => { const r = ix.row(d, lib, l); return r && r.spec ? r.spec.covered : null; }, { key: key(lib, l) })).filter(has);
      if (!lines.length) return;
      const total = line("in the spec", days, d => Math.max(0, ...langs.map(l => { const r = ix.row(d, lib, l); return r && r.spec ? r.spec.of : 0; })) || null, { key: "total", dashed: true });
      spec.push({ id: `spec-${lib}-${i}`, title: i ? `${lib} in rust-cpp, against the C++ shim's spec` : lib, unit: "", lines: [...lines, total], fixed: true });
    });
  }
  out.push({ id: "spec", title: "Spec requirements covered", about: "Spec requirements with both code and a test. The dashed line is how many the spec has. Only the days the daily job ran have these, because GitHub keeps only the newest of these reports.", graphs: spec });

  // (a) known bugs open per language.
  out.push({ id: "bugs", title: "Known bugs open", about: "Each language's known bugs, from its bug-config.json.",
    graphs: perLib("", "", r => r && r.bugs ? r.bugs.length : null, { id: "bugs" }), lives: libsOf(ix, picked).map(lib => ({ lib, bugs: bugLives(ix, lib, langsOf(ix, picked, lib), days) })).filter(x => x.bugs.length) });
  // (i) gaps per language: known bugs and unsupported features together.
  out.push({ id: "gaps", title: "Known bugs and unsupported features", about: "What each language doesn't do yet: its known bugs plus the features its server says it doesn't support.",
    graphs: perLib("", "", r => r && (r.bugs || r.unsupported) ? (r.bugs || []).length + (r.unsupported || []).length : null, { id: "gaps" }) });

  // (b) each server's build and start times.
  const times = [];
  for (const lib of libsOf(ix, picked)) for (const [f, what] of [["build", "build"], ["start", "start"]]) {
    const lines = langsOf(ix, picked, lib).map(l => line(l, days, d => { const r = ix.row(d, lib, l); return r && typeof r[f] === "number" ? r[f] : null; }, { key: key(lib, l) })).filter(has);
    if (lines.length) times.push({ id: `${f}-${lib}`, title: `${lib}: ${what} time`, unit: " s", lines });
  }
  out.push({ id: "times", title: "Server build and start times", about: "Build time is how long the step that built each language's server took, until the server first answered. A server the daily run reused from an earlier run's build shows that build's time. A server that came built from the cache, like ESDK's c most days, shows close to 0. Start time is how long the server took to start for the daily run's tests.", graphs: times });
  return out;
}

// Each known bug of a library: when each picked language had it, as spans of days.
// [{id, langs: {lang: [{from, to}]}}], newest bug first. to is null while it is still open.
function bugLives(ix, lib, langs, days) {
  const lives = new Map();
  for (const l of langs) {
    let open = new Map();
    for (const d of days) {
      const r = ix.row(d, lib, l);
      if (!r || !r.bugs) continue;
      const now = new Set(r.bugs);
      for (const id of now) if (!open.has(id)) { const span = { from: d, to: null }; open.set(id, span); ((lives.get(id) || lives.set(id, {}).get(id))[l] ??= []).push(span); }
      for (const [id, span] of open) if (!now.has(id)) { span.to = d; open.delete(id); }
    }
  }
  return [...lives].map(([id, langs]) => ({ id, langs }))
    .sort((a, b) => Math.max(...Object.values(b.langs).flat().map(s => Date.parse(s.from))) - Math.max(...Object.values(a.langs).flat().map(s => Date.parse(s.from))) || a.id.localeCompare(b.id));
}

const shortDay = d => new Date(d + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

// The known bugs as a table: a row per bug id, a cell per language with when it had it.
function livesHtml(lives, langs, first = "") {
  // A bug open on the first day shown may be older than that day.
  const from = s => s.from === first ? `${shortDay(s.from)} or earlier` : shortDay(s.from);
  const span = s => s.to ? `${from(s)} to ${shortDay(s.to)}` : `since ${from(s)}`;
  const cell = spans => !spans ? "<td></td>" : `<td>${spans.some(s => !s.to) ? "❌" : "✅"} ${spans.map(span).join(", ")}</td>`;
  const open = lives.filter(b => Object.values(b.langs).flat().some(s => !s.to)), closed = lives.filter(b => !open.includes(b));
  const table = list => `<div class="wide"><table class="lives"><thead><tr><th>Known bug</th>${langs.map(l => `<th>${esc(l)}</th>`).join("")}</tr></thead><tbody>`
    + list.map(b => `<tr><td><code>${esc(b.id)}</code></td>${langs.map(l => cell(b.langs[l])).join("")}</tr>`).join("") + "</tbody></table></div>";
  return (open.length ? table(open) : "<p>✅ No known bug is open.</p>")
    + (closed.length ? `<details><summary>${closed.length} more, all fixed</summary>${table(closed)}</details>` : "");
}

// ---------- the SVG ----------
// One graph as SVG, width wide. Each line is a path; a day with no value breaks it. merges are labeled
// points on the x axis. picked is the day the reader clicked, or null.
const H = 220, L = 44, R = 10, T = 12, B = 24;
function chartSvg(g, days, { width = 900, merges = [], picked = null } = {}) {
  const vals = g.lines.flatMap(l => l.values).filter(v => v !== null && v !== undefined);
  // A count of 4 or less still gets 4 steps, so each step is a whole number.
  const top = g.unit === "%" ? 100 : niceMax(Math.max(4, ...vals));
  const x = i => L + (days.length > 1 ? i / (days.length - 1) : 0.5) * (width - L - R), y = v => T + (1 - v / top) * (H - T - B);
  let h = `<svg viewBox="0 0 ${width} ${H}" width="${width}" height="${H}" data-graph="${esc(g.id)}"><g class="axis">`;
  for (let k = 0; k <= 4; k++) { const v = top * k / 4; h += `<line class="grid" x1="${L}" x2="${width - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${fmtNum(v)}${g.unit === "%" ? "%" : ""}</text>`; }
  const step = Math.max(1, Math.round(days.length / 6));
  for (let i = 0; i < days.length; i += step) {
    // The labels at the two ends line up with the ends, so neither is cut off.
    const anchor = days.length > 1 && i === 0 ? "start" : days.length > 1 && i >= days.length - step / 2 - 1 ? "end" : "middle";
    h += `<text x="${x(i)}" y="${H - 6}" text-anchor="${anchor}">${shortDay(days[i])}</text>`;
  }
  h += "</g>";
  g.lines.forEach((l, n) => {
    const s = styleOf(n);
    let d = "", pen = false;
    l.values.forEach((v, i) => { if (v === null || v === undefined) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = true; });
    const dash = l.dashed ? "4 4" : s.dash;
    h += `<path class="series" d="${d}" style="stroke:${s.color}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`;
    // A one-day line has no length, so its day shows as a dot.
    l.values.forEach((v, i) => { if (v !== null && v !== undefined && (l.values[i - 1] ?? null) === null && (l.values[i + 1] ?? null) === null) h += `<circle cx="${x(i)}" cy="${y(v)}" r="2.5" style="fill:${s.color}"/>`; });
    (l.marks || []).forEach((m, i) => { if (m && l.values[i] !== null) h += `<text class="mark" x="${x(i)}" y="${y(l.values[i]) - 4}" text-anchor="middle">${m}</text>`; });
  });
  const shown = merges.filter(m => days.includes(m.date));
  for (const m of shown) {
    const i = days.indexOf(m.date);
    h += `<circle class="merge" cx="${x(i)}" cy="${H - B}" r="3.5" data-day="${m.date}"><title>${esc(`${m.repo.split("/")[1]}#${m.n} merged ${shortDay(m.date)}: ${m.title}`)}</title></circle>`;
  }
  if (picked && days.includes(picked)) h += `<line class="picked" x1="${x(days.indexOf(picked))}" x2="${x(days.indexOf(picked))}" y1="${T}" y2="${H - B}"/>`;
  h += `<line class="cursor" y1="${T}" y2="${H - B}" style="display:none"/><rect class="hit" x="${L}" y="${T}" width="${width - L - R}" height="${H - T - B}"/></svg>`;
  return h;
}
// The day under an x position in a graph width wide.
const dayAt = (days, px, width) => days[Math.max(0, Math.min(days.length - 1, Math.round((px - L) / (width - L - R) * (days.length - 1))))];
const xOf = (days, d, width) => L + (days.length > 1 ? days.indexOf(d) / (days.length - 1) : 0.5) * (width - L - R);
// A top for the y axis that divides into 4 round steps.
function niceMax(v) {
  const m = Math.pow(10, Math.floor(Math.log10(v))), f = v / m;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 4 ? 4 : f <= 5 ? 5 : f <= 8 ? 8 : 10) * m;
}
const fmtNum = v => Math.round(v).toLocaleString("en-US");

// The hover text of one day of a graph: each line's value, biggest first.
function tipHtml(g, days, d) {
  const i = days.indexOf(d);
  const rows = g.lines.map(l => [l.label, l.values[i], (l.marks || [])[i]]).filter(r => r[1] !== null && r[1] !== undefined).sort((a, b) => b[1] - a[1]);
  const num = v => Number.isInteger(v) ? fmtNum(v) : v.toFixed(1);
  return `<b>${shortDay(d)}</b>` + (rows.length ? rows.map(([l, v, m]) => `<br>${esc(l)}: ${num(v)}${esc(g.unit)}${m ? " " + m : ""}`).join("") : "<br>no numbers that day");
}
// The legend of a graph: a line's color and its name.
function legendHtml(g) {
  return `<p class="legend">${g.lines.map((l, n) => { const s = styleOf(n); return `<span><i style="border-top:2px ${l.dashed || s.dash ? "dashed" : "solid"} ${s.color}"></i>${esc(l.label)}</span>`; }).join("")}</p>`;
}

// How a run ended, in words: GitHub's conclusion, with success and failure said plainly.
const endedOf = c => ({ success: "passed", failure: "failed", timed_out: "timed out" })[c] || String(c || "").replace(/_/g, " ");

// What the history says about one day, for the picked boxes: each library's run, failing and flaky tests,
// and the merges of that day.
function dayHtml(ix, history, picked, d) {
  let h = `<h2>${shortDay(d)}</h2><ul>`;
  for (const lib of libsOf(ix, picked)) {
    const r = ix.row(d, lib, "all");
    if (!r) { h += `<li>➖ ${esc(lib)} · no daily run saved</li>`; continue; }
    const run = r.run ? `<a href="${esc(r.run.url)}" target="_blank">daily run</a> ${esc(endedOf(r.run.conclusion))}${r.run.minutes !== null && r.run.minutes !== undefined ? `, ${r.run.minutes} min` : ""}` : "no run";
    const mark = r.run && r.run.conclusion !== "success" ? "❌" : (r.flaky || []).length ? "⚠" : "✅";
    h += `<li>${mark} ${esc(lib)} · ${run}${r.tests ? ` · ${fmtNum(r.tests.n)} of ${fmtNum(r.tests.of)} tests pass in every language` : ""}`;
    const fails = r.failing || [], flaky = r.flaky || [];
    if (fails.length || flaky.length) h += "<ul>" + (flaky.length ? `<li>⚠ ${flaky.length} flaky: ${flaky.slice(0, 10).map(t => `<code>${esc(t)}</code>`).join(", ")}${flaky.length > 10 ? ", …" : ""}</li>` : "")
      + (fails.length ? `<li>❌ ${fails.length} failed: ${fails.slice(0, 10).map(t => `<code>${esc(t)}</code>`).join(", ")}${fails.length > 10 ? ", …" : ""}</li>` : "") + "</ul>";
    h += "</li>";
  }
  h += "</ul>";
  const merges = (history.merges || []).filter(m => m.date === d);
  if (merges.length) h += `<p>Merged that day:</p><ul>${merges.map(m => `<li><a href="${esc(m.url || "")}" target="_blank">${esc(m.repo.split("/")[1])}#${m.n}</a> · ${esc(m.title)}</li>`).join("")}</ul>`;
  return h;
}

// What needs a look on the newest day: daily runs that didn't pass and flaky tests show first; the
// libraries whose run passed fold into one line.
function todayHtml(ix, picked) {
  const d = ix.dates[ix.dates.length - 1];
  if (!d) return "";
  const look = [], fine = [];
  for (const lib of libsOf(ix, picked)) {
    const r = ix.row(d, lib, "all");
    if (!r || !r.run) continue;
    if (r.run.conclusion !== "success") look.push(`<li>❌ ${esc(lib)} · <a href="${esc(r.run.url)}" target="_blank">daily run</a> ${esc(endedOf(r.run.conclusion))}</li>`);
    else if ((r.flaky || []).length) look.push(`<li>⚠ ${esc(lib)} has ${r.flaky.length} flaky ${r.flaky.length === 1 ? "test" : "tests"}: ${r.flaky.slice(0, 5).map(t => `<code>${esc(t)}</code>`).join(", ")}</li>`);
    else fine.push(lib);
  }
  return `<h2>${shortDay(d)}</h2>` + (look.length ? `<ul>${look.join("")}</ul>` : "")
    + (fine.length ? `<details><summary>${fine.length} more daily ${fine.length === 1 ? "run" : "runs"}, all passed</summary><ul>${fine.map(l => `<li>✅ ${esc(l)}</li>`).join("")}</ul></details>` : "");
}

// The newest share of each check, for the picked boxes: a table per library, a row per check, a column per
// language, each cell filled by how far it is under its bar, as All checks fills it (severity.js). A cell is the
// newest day that has that number, since only the days the daily job ran have coverage.
const Severity = typeof module !== "undefined" ? require("../severity.js") : window.Severity;
// A language as people say it, like ".NET" for net (checks.js langName). The page may load checks.js after this
// file, so it is looked up when a name is needed.
const checksLib = () => typeof module !== "undefined" ? require("../checks.js") : window.Checks;
const langName = l => checksLib().langName(l);
const SHARES = [["Line coverage", "lines run", r => r.lines && [r.lines.ran, r.lines.of]], ["Branch coverage", "branch sides run", r => r.branches && [r.branches.ran, r.branches.of]],
  ["Mutation testing", "mutants caught", r => r.mutants && [r.mutants.caught, r.mutants.of, r.mutants.only]], ["Duvet", "spec requirements done", r => r.spec && [r.spec.covered, r.spec.of]]];
// The counts one check's cell carries (checks.js cellHtml's facts), as a history row keeps them, or null when it
// has none. row is the check: lines, branches, mutants or duvet.
function countsOf(row, cell) {
  const f = cell && cell.facts;
  if (!f || cell.state === "load" || cell.state === "err") return null;
  if (row === "lines" || row === "branches") return f.ran !== undefined ? { ran: f.ran, of: f.of } : null;
  // only says which components' mutants these are, when the run mutated only some (mutation.js cells).
  if (row === "mutants") return f.caught !== undefined ? { caught: f.caught, of: f.caught + f.notCaught + f.notCovered, ...(f.only ? { only: f.only } : {}) } : null;
  if (row === "duvet") return f.share ? { covered: f.share.n, of: f.share.of } : null;
  return null;
}
// One library's shares on main now, one row per language with a share, read with the summaries All checks reads:
// [{date, library, language, lines, branches, mutants, spec}]. The daily history job keeps these rows, and the page
// draws them when there is no history yet. C is the dashboard's Checks, with its summaries loaded.
async function shareRows(C, lib, date, log = () => {}) {
  const byLang = {};
  for (const [id, checks] of [["coverage", ["lines", "branches"]], ["mutation", ["mutants"]], ["duvet", ["duvet"]]]) {
    if (!(C.summaries || {})[id]) continue;
    let data = null;
    try {
      const got = await C.summaries[id].load(lib, "", d => { data = d; });
      if (got && typeof got === "object") data = got;
    } catch (e) { log(`${lib} ${id}: ${e.message}`); continue; }
    for (const impl of C.implementationsOf(lib)) {
      const cells = C.summaries[id].cells(data, impl.lang) || {};
      for (const row of checks) {
        const n = countsOf(row, cells[row]);
        if (n) (byLang[impl.lang] ??= { date, library: lib, language: impl.lang })[row === "duvet" ? "spec" : row] = n;
      }
    }
  }
  return Object.values(byLang);
}

function newestHtml(ix, picked) {
  const title = "Newest numbers";
  const newest = (lib, l, f) => { for (let i = ix.dates.length - 1; i >= 0; i--) { const r = ix.row(ix.dates[i], lib, l), v = r && f(r); if (v && v[1]) return { d: ix.dates[i], n: v[0], of: v[1], only: v[2] }; } return null; };
  let h = "", scale = false, filled = false;
  for (const lib of libsOf(ix, picked)) {
    const langs = langsOf(ix, picked, lib);
    const rows = SHARES.map(([name, unit, f]) => ({ name, unit, cells: langs.map(l => newest(lib, l, f)) })).filter(r => r.cells.some(Boolean));
    if (!rows.length) continue;
    const used = langs.filter((l, k) => rows.some(r => r.cells[k]));
    const cell = (x, l, unit) => { if (!x) return `<td class="muted">–</td>`;
      const p = Math.floor(100 * x.n / x.of), cls = Severity.classOf({ level: Severity.levelOf(p) });
      if (cls) filled = true;
      // The day is when the daily job read main's newest results, not when they ran: a run can be days older.
      return `<td${cls ? ` class="${cls}"` : ""} title="${esc(`${fmtNum(x.n)} of ${fmtNum(x.of)} ${unit} in ${langName(l)}, as main showed on ${shortDay(x.d)}${x.only ? `\n${x.only}` : ""}`)}">${p}%</td>`; };
    h += `<h3>${esc(lib)}</h3><table class="checks"><thead><tr><th>Check</th>${used.map(l => `<th>${esc(langName(l))}</th>`).join("")}</tr></thead><tbody>`
      + rows.map(r => `<tr><td title="${esc(r.unit)}">${esc(r.name)}</td>${used.map(l => cell(r.cells[langs.indexOf(l)], l, r.unit)).join("")}</tr>`).join("") + "</tbody></table>";
    // The scale shows once, under the first table with a filled cell, as on All checks.
    if (!scale && filled) { h += Severity.legendHtml(); scale = true; }
  }
  return h ? `<h2>${esc(title)}</h2>${h}` : "";
}

const Health = { BRANCH, FILE, WORKFLOW, indexOf, daysOf, toggle, only, libKeys, langKeys, pickerHtml, sections, bugLives, livesHtml, chartSvg,
  dayAt, xOf, tipHtml, legendHtml, dayHtml, todayHtml, newestHtml, countsOf, shareRows, styleOf, key, shortDay };
if (typeof module !== "undefined") module.exports = Health;
else window.Health = Health;
})();
