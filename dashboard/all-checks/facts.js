// The All checks page's rules, which need no browser: its rows, which summary fills each one, which cells
// it shows for a library, and the line about a PR's CI checks. index.html loads it after ../checks.js;
// facts.test.js tests it with node.
(() => {
"use strict";

const C = typeof module !== "undefined" ? require("../checks.js") : window.Checks;

// The grid's rows, in order. summary names the file in ../summaries/ that fills the row; page is the
// dashboard section of the row's own page, which a click on the row or its cells opens.
const ROWS = [
  { id: "tests", name: "Test servers", summary: "tests", page: "test-servers" },
  { id: "fuzz", name: "Fuzz", summary: "fuzz", page: "fuzz" },
  { id: "duvet", name: "Duvet", summary: "duvet", page: "duvet" },
  { id: "reach", name: "Duvet test reach", summary: "duvet", page: "duvet-test-reach" },
  { id: "lines", name: "Line coverage", summary: "coverage", page: "line-coverage" },
  { id: "branches", name: "Branch coverage", summary: "coverage", page: "branch-coverage" },
  { id: "mutants", name: "Mutation testing", summary: "mutation", page: "mutation" },
  { id: "proofs", name: "Proofs", summary: "proofs", page: "proofs" },
  { id: "conformance", name: "Smithy conformance", summary: "conformance", page: "smithy-conformance" },
];
const SUMMARIES = [...new Set(ROWS.map(r => r.summary))];

// The languages a library has code in, in the order every page shows them.
const languagesOf = lib => [...new Set(C.implementationsOf(lib).map(i => i.lang))].sort();

// One cell. datas maps a summary id to what it read for the library (undefined before it starts).
function cellOf(summaries, datas, lib, lang, row) {
  if (!C.implementationOf(lib, lang)) return { state: "empty" };
  const data = datas[row.summary];
  if (data === undefined) return { state: "load", text: "" };
  const cell = summaries[row.summary].cells(data, lang)[row.id];
  return cell || { state: "load", text: "" };
}

// Whether a row can apply to one implementation: Proofs only to code Verus checks, Smithy conformance only
// to code built from a Smithy model by hand, and Duvet only to a library with a spec.
function applies(row, impl) {
  if (row.id === "proofs") return impl.proofs !== undefined;
  if (row.id === "conformance") return impl.conformance !== undefined;
  if (row.id === "duvet" || row.id === "reach") return (impl.duvetSpecs || C.LIBRARY[impl.lib].specs).length > 0;
  return true;
}

// The rows a library's block shows: a row that applies to none of the code shown is left out, like Proofs
// for a library with no native Rust code. langs, when given, is the languages shown.
const rowsOf = (lib, langs = null) => ROWS.filter(row => C.implementationsOf(lib).some(impl => (!langs || langs.includes(impl.lang)) && applies(row, impl)));

const FAILED = new Set(["failure", "timed_out", "cancelled", "action_required", "startup_failure", "stale"]);

// What the CI checks on one PR's head say: {failed: [check], running, total}. A rerun adds a check run with
// the same name, so the newest one of each name counts.
function ciOf(checkRuns) {
  const latest = new Map();
  for (const c of checkRuns) if (!latest.has(c.name) || c.id > latest.get(c.name).id) latest.set(c.name, c);
  const runs = [...latest.values()];
  return { failed: runs.filter(c => FAILED.has(c.conclusion)), running: runs.filter(c => c.status !== "completed").length, total: runs.length };
}

// The status line for a PR's checks: {good, text, sub, title}. prs is [{name, ci}], the PR first. With
// more than one PR, sub says how many of them have a failed check, and title lists each one's.
function ciLine(prs) {
  const failed = prs.reduce((t, p) => t + p.ci.failed.length, 0), running = prs.reduce((t, p) => t + p.ci.running, 0);
  const total = prs.reduce((t, p) => t + p.ci.total, 0);
  const bad = prs.filter(p => p.ci.failed.length);
  const title = prs.flatMap(p => p.ci.failed.map(c => `${p.name}: ${c.name}`)).join("\n");
  if (failed) return { good: false, text: `✗ ${C.plural(failed, "check")} failed`, sub: prs.length > 1 ? `in ${C.plural(bad.length, "PR")}` : "", title };
  if (running) return { good: null, text: `${C.plural(running, "check")} still running`, sub: "", title: "" };
  return { good: true, text: total ? `✓ All ${C.fmt(total)} checks pass` : "No checks ran", sub: prs.length > 1 ? `in ${C.plural(prs.length, "PR")}` : "", title: "" };
}

const exported = { ROWS, SUMMARIES, languagesOf, cellOf, applies, rowsOf, ciOf, ciLine };
if (typeof module !== "undefined") module.exports = exported;
else window.AllChecks = exported;
})();
