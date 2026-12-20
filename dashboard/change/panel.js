// dashboard/change/panel.js: the change's view of one thing (view 2, things.js viewOf drawn by view.js) at the top
// of a page's own side pane. The Duvet page shows the picked requirement's rule there, and the Test servers page
// the opened test, when a PR is picked and the change has that rule or test. A click on a related thing opens it
// in the same place, with Back to the picked one. All checks has its own side column, and doesn't use this.
//
// A page makes one panel with create(pane, redraw): pane is the element whose clicks it reads, and redraw draws
// the page's pane again, which calls html(). read(source) reads the change of a PR box value ("" on main).
// pick(kind, id) says what the page picked, and pickRule and pickTest find it in the change first.
(() => {
"use strict";
const node = typeof module !== "undefined";
const L = node ? require("./links.js") : window.ChangeLinks;
const P = node ? require("./problems.js") : window.ChangeProblems;
const T = node ? require("./things.js") : window.ChangeThings;
const V = node ? require("./view.js") : window.ChangeView;

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// read is read.js's read, given so a test can stand in for GitHub.
// The change's components come from Compare.componentsForChange, as on All checks and in Kiro, when the page has Compare.
const readChange = async (source, step) => {
  const Compare = window.Compare;
  if (!Compare) return window.ChangeRead.read(source, step);
  const config = await fetch("../components/components.json", { cache: "no-store" }).then(r => r.json()).catch(() => null);
  const components = config ? await Compare.componentsForChange(config, source).catch(() => []) : [];
  return window.ChangeRead.read(source, step, { components, Compare });
};
function create(pane, redraw, { read = readChange } = {}) {
  const st = { source: "", links: null, problems: [], step: "", error: "", picked: null, shown: null };
  let reading = 0;
  // Clicks inside the panel open a related thing, go Back, or Ask Kiro (view.js attach).
  const nav = V.attach(pane, { state: () => st, show: (html, kind, id) => { st.shown = kind ? [kind, id] : null; redraw(); } });
  const start = source => {
    const mine = ++reading;
    Object.assign(st, { source, links: null, problems: [], step: "", error: "", picked: null, shown: null });
    nav.reset();
    if (!source) return Promise.resolve();
    return read(source, step => { if (mine === reading) { st.step = step; redraw(); } }).then(inputs => {
      if (mine !== reading) return;
      st.links = L.build(inputs);
      st.problems = P.problemsOf(st.links);
      redraw();
    }, e => { if (mine === reading) { st.error = String((e && e.message) || e); redraw(); } });
  };
  // A new pick starts over; the same pick again, as the page draws again, keeps what was clicked since.
  const pick = (kind, id) => {
    const next = kind && id ? [kind, id] : null;
    if (String(next) === String(st.picked)) return;
    st.picked = next;
    st.shown = null;
    nav.reset();
  };
  const pickRule = (spec, section, quote) => { const r = st.links && T.ruleByText(st.links, spec, section, quote); pick(r && "rule", r && r.id); };
  const pickTest = (cls, name) => { const t = st.links && T.testByRun(st.links, cls, name); pick(t && "test", t && t.id); };
  // The panel's HTML: "" on main, or when the change doesn't have what was picked.
  const html = () => {
    if (!st.source) return "";
    if (st.error) return `<div class="change-panel"><p class="dim">${(node ? require("../checks.js") : window.Checks).unreadHtml("Couldn't read the change", st.error)}</p></div>`;
    if (!st.links) return `<div class="change-panel"><p class="dim"><i class="spin"></i>${esc(st.step || "Reading the change…")}</p></div>`;
    const at = st.shown || st.picked;
    const v = at && T.viewOf(st.links, st.problems, at[0], at[1]);
    if (!v) return "";
    return `<div class="change-panel"><div class="dim change-panel-head">In the change ${esc(st.links.source)}</div>${V.thingHtml(v, { back: !!st.shown })}</div>`;
  };
  return { read: start, pick, pickRule, pickTest, html, state: st };
}

const api = { create };
if (node) module.exports = api;
else window.ChangePanel = api;
})();
