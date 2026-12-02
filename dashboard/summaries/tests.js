// dashboard/summaries/tests.js: the cases each test server ran in a library's test server run on commons.
(() => {
"use strict";
const C = typeof Checks !== "undefined" ? Checks : require("../checks.js");

// data for one library and PR box value:
//   lib, source      what was asked for
//   state            "load" while reading, "done", "none" (no test server, or no run yet), or "err"
//   step             what loadProduct is reading now, while state is "load"
//   reason, error    why state is "none" or "err"
//   run              the run that was read (loader.js's runInfo)
//   decl, results    loadProduct's answer, for the page's own views
//   servers          per server in the run: t is [passed, failed, not supported, skipped by the other
//                    server, skipped], bugRuns the runs skipped for a known bug, and bugs the distinct
//                    known bug ids it declares, or that a run said no longer reproduce
const loads = new Map();

// Per server, its totals over every case of the run.
function serversOf(decl, results) {
  const stale = {};
  for (const c of results.cases) for (const [id, l] of Object.entries(c.stale || {})) (stale[id] ??= new Set()).add(l);
  return Object.fromEntries(results.langs.filter(l => l !== "(none)").map(l => {
    const t = [0, 0, 0, 0, 0], li = results.langs.indexOf(l);
    let bugRuns = 0;
    for (const c of results.cases) {
      for (let k = 0; k < 5; k++) t[k] += c.r[li][k];
      for (const [why, by] of Object.entries(c.why)) if (why.startsWith("KNOWN BUG")) bugRuns += by[l] || 0;
    }
    const ids = new Set((decl.servers.find(s => s.language === l) || {}).bugs || []);
    for (const [id, ls] of Object.entries(stale)) if (ls.has(l)) ids.add(id);
    return [l, { t, bugRuns, bugs: [...ids].sort() }];
  }));
}

async function read(data, tell) {
  const product = C.LIBRARY[data.lib] && C.LIBRARY[data.lib].product;
  if (!product) return Object.assign(data, { state: "none", reason: "no test server" });
  try {
    const got = await loadProduct(data.lib, step => { data.step = step; tell(); }, data.source);
    return Object.assign(data, { state: "done", step: "", run: got.results.run, decl: got.decl, results: got.results,
      servers: serversOf(got.decl, got.results) });
  } catch (err) {
    const error = err.message || String(err);
    return /^no (finished|successful) /.test(error) ? Object.assign(data, { state: "none", reason: "no run yet", error })
      : Object.assign(data, { state: "err", error });
  }
}

// One cell for a server's totals.
function casesCell(x, lang, lib) {
  const [p, f, gated, , k] = x.t, other = Math.max(k - x.bugRuns, 0);
  const title = `${lang} in ${lib}\n${C.fmt(p)} passed, ${C.fmt(f)} failed\n${C.fmt(x.bugRuns)} skipped for a known bug`
    + `\n${C.fmt(other)} skipped for another reason\n${C.fmt(gated)} not supported`
    + (x.bugs.length ? `\nKnown bugs: ${x.bugs.join(", ")}` : "");
  // Every cell that ran says how many known bugs its server has, 0 too.
  const sub = C.plural(x.bugs.length, "known bug");
  if (!p && !f) return { state: "zero", text: "none ran", title };
  if (f) return { state: "fail", text: `${C.fmt(f)} failed`, sub, title };
  if (x.bugs.length) return { state: "warn", text: `${C.fmt(p)} passed`, sub, title };
  return { state: "pass", text: `${C.fmt(p)} passed`, sub, title };
}

C.summaries.tests = {
  // Every caller of one (library, source) shares one read, and each caller's onUpdate hears of its parts.
  // A read that failed is forgotten once it ends, so the next call tries again.
  load(lib, source = "", onUpdate = () => {}) {
    const key = lib + "|" + source;
    let entry = loads.get(key);
    if (!entry) {
      const data = { lib, source, state: "load", step: "" };
      entry = { data, listeners: new Set() };
      const tell = () => entry.listeners.forEach(fn => fn(data));
      entry.promise = read(data, tell).then(d => {
        if (d.state === "err") loads.delete(key);
        tell();
        return d;
      });
      loads.set(key, entry);
    }
    entry.listeners.add(onUpdate);
    return entry.promise;
  },
  // The test server cell of one language: a server in the run gets its cell even when
  // IMPLEMENTATIONS does not list it; a language with code but no server in the run gets stripes.
  cells(data, lang) {
    const x = data && data.servers && data.servers[lang];
    if (x) return { tests: casesCell(x, lang, data.lib) };
    if (!data || !C.implementationOf(data.lib, lang)) return { tests: { state: "empty" } };
    if (data.state === "load") return { tests: { state: "load", text: "", title: data.step || "loading" } };
    if (data.state === "err") return { tests: { state: "err", text: "couldn't read", title: data.error } };
    if (data.state === "none") return { tests: { state: "none", text: "", title: data.reason } };
    return { tests: { state: "none", text: "", title: "not in this run" } };
  },
  serversOf,
};
})();
