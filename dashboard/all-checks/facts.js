// The All checks page's logic that needs no browser. It turns what CI uploaded for each repository into one
// count per layer of checks, for a language, a file or a line. index.html loads this file after
// ../pr-review/review.js; facts.test.js tests it with node.
// Its names stay inside this function, so they do not clash with the page's own.
(() => {
"use strict";

const R = typeof module !== "undefined" ? require("../pr-review/review.js")
  : { CODE_FILE, TEST_FILE, TEST_SERVER_CODE, BAD_MUTANT, FAILED_CHECK, branchesMissed };

// The files each language's code is in. A language registered for a repository owns that repository's
// files of these kinds. Dafny code (.dfy) is compiled into every language its repository builds, so it
// belongs to all of them.
const LANG_FILES = {
  rust: /\.rs$/, "rust-dafny": /\.rs$/, "rust-cpp": /\.(cpp|cc|hpp|h)$/, java: /\.(java|kt)$/, net: /\.cs$/, go: /\.go$/,
  python: /\.py$/, javascript: /\.(js|mjs|ts)$/, c: /\.[ch]$/,
};

// The layers of checks, top to bottom. file is set for a layer that counts lines of code, so it has a
// number per file; the others are about a whole language.
const LAYERS = [
  { id: "ci", name: "CI checks", ask: "Do the checks on the newest commit pass?" },
  { id: "servers", name: "Test servers", ask: "Does it work with every other language?" },
  { id: "fuzz", name: "Fuzz", ask: "Do random inputs pass the test server tests?" },
  { id: "spec", name: "Spec (duvet)", ask: "Do code and a test cite each spec rule?", file: true },
  { id: "reach", name: "Duvet test reach", ask: "Does each rule's test run that rule's code?", file: true },
  { id: "lines", name: "Line coverage", ask: "Does a test run each line?", file: true },
  { id: "branches", name: "Branch coverage", ask: "Does a test take each side of each branch?", file: true },
  { id: "mutants", name: "Mutation testing", ask: "Does a test fail when the code is changed?", file: true },
  { id: "proofs", name: "Proofs (Verus)", ask: "How many shipped lines does Verus check?", file: true },
  { id: "conformance", name: "Smithy conformance", ask: "Does the API match the Smithy model?" },
  { id: "perTest", name: "Per-test coverage", ask: "Do we know which tests run each line?" },
  { id: "api", name: "API types", ask: "Does CI list the public API's types?" },
];
const FILE_LAYERS = LAYERS.filter(l => l.file);

// Mutation results: killed is caught; survived and not_covered are not. unviable and not_sampled are neither.
const CAUGHT = new Set(["killed"]);
// Duvet test reach: ok passes; never-reaches and no-region fail. not-run and no-coverage could not be checked.
const REACH_COUNTED = new Set(["ok", "never-reaches", "no-region"]);

// Library code: a code file that is not a test, an example or test server code.
const isLibrary = file => R.CODE_FILE.test(file) && !R.TEST_FILE.test(file) && !R.TEST_SERVER_CODE.test(file);

// The languages a file of a repository belongs to, out of the languages registered for that repository.
function languagesOf(langs, file) {
  if (/\.dfy$/.test(file)) return [...langs];
  const one = langs.find(l => LANG_FILES[l] && LANG_FILES[l].test(file));
  return one ? [one] : [];
}

// ---------- reading artifacts ----------

// A mutation results.json -> Map(file -> Map(line -> [mutant])), leaving out mutants that were not sampled.
function mutantsOf(results, into = new Map()) {
  for (const m of (results && results.mutants) || []) {
    if (m.status === "not_sampled") continue;
    const byLine = into.get(m.file) || new Map();
    into.set(m.file, byLine);
    byLine.set(m.line, [...(byLine.get(m.line) || []), m]);
  }
  return into;
}

// A duvet test reach report -> one entry per region of code under an implementation annotation.
function reachOf(report) {
  const out = [];
  for (const f of (report && report.findings) || []) {
    for (const imp of f.implementations || []) {
      out.push({ path: imp.path, from: imp.region ? imp.region[0] : imp.line, to: imp.region ? imp.region[1] : imp.line,
        state: f.state, requirement: f.requirement, test: f.test_annotation });
    }
  }
  return out;
}

const DUVET_TYPES = { CITATION: "C", TEST: "T", IMPLICATION: "I", EXCEPTION: "E", TODO: "D" };

// The result JSON in duvet's HTML report -> [{spec, section, level, quote, done, files: [{path, line, type}]}].
// dir is the report's project folder in its repository, which duvet's paths are relative to.
// A requirement is done with an implication or exception, or with both a citation and a test.
function duvetRequirements(html, dir = "") {
  const m = String(html).match(/<script type="application\/json" id=result>([\s\S]*?)<\/script>/);
  if (!m) throw new Error("no result JSON in the duvet report");
  const j = JSON.parse(m[1]), A = j.annotations, out = [];
  for (const [spec, sp] of Object.entries(j.specifications)) {
    for (const r of sp.requirements) {
      const a = A[r], st = j.statuses[r] || {};
      const files = (st.related || []).map(i => A[i]).filter(x => (x.type || "CITATION") !== "SPEC")
        .map(x => ({ path: (dir ? dir + "/" : "") + x.source, line: x.line || 0, type: DUVET_TYPES[x.type || "CITATION"] || "C" }));
      const kinds = new Set(files.map(f => f.type));
      out.push({ spec, section: a.target_section, level: a.level || "", quote: (a.comment || "").split(/\s+/).join(" ").trim(),
        done: kinds.has("I") || kinds.has("E") || (kinds.has("C") && kinds.has("T")), files });
    }
  }
  return out;
}

// Gives each rule of one duvet report the languages of the report: every language a file it cites belongs to.
function tagReport(rules, langs) {
  const of = [...new Set(rules.flatMap(q => q.files.flatMap(f => languagesOf(langs, f.path))))];
  for (const q of rules) q.langs = of;
  return rules;
}

// The project folder a duvet report artifact is about: "mpl-duvet-report" is mpl. A Dafny repository's
// specification_compliance_report is at its root.
const DUVET_DIRS = { "aws-esdk-cpp": "esdk/shims/aws-esdk-cpp" };
function duvetDir(name) {
  const m = name.match(/^(.+)-duvet-report$/);
  return m ? DUVET_DIRS[m[1]] || m[1] : "";
}

// Test cases per language from JUnit cases (loader.js addTestcase): language -> [passed, failed, skipped].
function serverTotals(cases) {
  const out = {};
  for (const c of cases) {
    const rows = c.langs ? Object.entries(c.langs) : [];
    for (const [l, r] of rows) {
      const t = out[l] = out[l] || [0, 0, 0];
      t[0] += r[0];
      t[1] += r[1];
      t[2] += r[2] + r[3] + r[4];
    }
  }
  return out;
}

// ---------- counting ----------
// Every count is {n, of}: n of the of things pass. of is 0 when there is nothing to count.

const ratio = (n = 0, of = 0) => ({ n, of });
const add = (a, b) => ratio(a.n + b.n, a.of + b.of);

// One file's counts for each file layer. repo is what the page read for its repository; keep(line), when
// given, limits the counts to some lines, like the lines a pull request adds.
function fileFacts(repo, file, keep = null) {
  const ok = line => !keep || keep(line);
  const out = {};
  const hits = repo.lines && repo.lines.get(file);
  if (hits) {
    out.lines = ratio();
    for (const [line, h] of hits) if (ok(line)) out.lines = add(out.lines, ratio(h > 0 ? 1 : 0, 1));
  }
  const branches = repo.branches && repo.branches.get(file);
  if (branches) {
    out.branches = ratio();
    for (const [line, ids] of branches) {
      if (!ok(line)) continue;
      for (const t of ids.values()) out.branches = add(out.branches, ratio(t > 0 ? 1 : 0, 1));
    }
  }
  if (repo.mutants) {
    out.mutants = ratio();
    for (const [line, list] of repo.mutants.get(file) || []) {
      if (!ok(line)) continue;
      for (const m of list) if (CAUGHT.has(m.status) || R.BAD_MUTANT.has(m.status)) out.mutants = add(out.mutants, ratio(CAUGHT.has(m.status) ? 1 : 0, 1));
    }
  }
  if (repo.reach) {
    out.reach = ratio();
    for (const r of repo.reach) {
      if (r.path === file && REACH_COUNTED.has(r.state) && (!keep || lineIn(keep, r.from, r.to))) out.reach = add(out.reach, ratio(r.state === "ok" ? 1 : 0, 1));
    }
  }
  if (repo.duvet) {
    out.spec = ratio();
    for (const q of repo.duvet) {
      const here = q.files.filter(f => f.path === file && ok(f.line));
      if (here.length) out.spec = add(out.spec, ratio(q.done ? 1 : 0, 1));
    }
  }
  const proofs = repo.proofs && repo.proofs.files.find(f => f.path === file);
  if (repo.proofs) {
    out.proofs = ratio();
    for (const [from, to, kind] of (proofs && proofs.runs) || []) {
      if (!SHIPPED.has(kind)) continue;
      for (let line = from; line <= to; line++) if (ok(line)) out.proofs = add(out.proofs, ratio(CHECKED.has(kind) ? 1 : 0, 1));
    }
  }
  return out;
}
const lineIn = (keep, from, to) => { for (let l = from; l <= to; l++) if (keep(l)) return true; return false; };

// Verus line kinds (docs/verification-status.json): checked lines over shipped lines.
const CHECKED = new Set(["proven", "no_panic"]);
const SHIPPED = new Set(["proven", "no_panic", "trusted", "unverified"]);

// The library files of a language in a repository: every file any layer has a fact about.
function filesOf(repo, lang) {
  const files = new Set();
  for (const m of [repo.lines, repo.branches, repo.mutants]) if (m) for (const f of m.keys()) files.add(f);
  for (const r of repo.reach || []) files.add(r.path);
  for (const q of repo.duvet || []) for (const f of q.files) files.add(f.path);
  for (const f of (repo.proofs && repo.proofs.files) || []) files.add(f.path);
  return [...files].filter(f => isLibrary(f) && languagesOf(repo.langs, f).includes(lang)).sort();
}

// The layers a repository has results for, as a Set of layer ids, from what the page read.
function layersRead(repo) {
  const has = new Set();
  if (repo.checks) has.add("ci");
  if (repo.lines && repo.lines.size) has.add("lines");
  if (repo.branches && repo.branches.size) has.add("branches");
  for (const id of ["mutants", "reach", "duvet", "proofs", "conformance", "perTest", "api"]) if (repo[id]) has.add(id === "duvet" ? "spec" : id);
  return has;
}

// One language's cell for each layer: {state, n, of, text}. state is one of:
//   loading  a repository is still being read
//   none     no repository of the language uploads this layer's results on the branch read
//   error    a repository's results could not be read
//   ok       every counted thing passes; some  some do; zero  none do; empty  nothing to count
//   bad      something failed: a check, a test server case, a fuzz case, a conformance finding
// repos are the language's repositories; servers and fuzz are language -> [passed, failed, skipped];
// keep(repo, file) -> keep(line) or null limits the file layers to some lines.
function languageCells(lang, repos, servers, fuzz, keep = () => null) {
  const cells = {};
  const loading = repos.some(r => r.loading && r.loading.size);
  for (const layer of LAYERS) {
    let total = null;
    const counted = [];
    if (layer.file) {
      for (const repo of repos) {
        if (!layersRead(repo).has(layer.id)) continue;
        counted.push(repo);
        for (const f of filesOf(repo, lang)) {
          const got = fileFacts(repo, f, keep(repo, f))[layer.id];
          if (got) total = add(total || ratio(), got);
        }
        total = total || ratio();
      }
    }
    cells[layer.id] = total ? cellOf(total) : null;
  }
  // A spec rule no file cites yet still counts against its language, so the spec layer counts the rules
  // of the language's duvet reports, not the rules its files cite.
  if (cells.spec) {
    const rules = repos.flatMap(r => (r.duvet || []).filter(q => q.langs.includes(lang)));
    cells.spec = cellOf(ratio(rules.filter(q => q.done).length, rules.length));
  }
  cells.ci = ciCell(repos);
  cells.servers = casesCell(servers && servers[lang]);
  cells.fuzz = casesCell(fuzz && fuzz[lang]);
  cells.conformance = conformanceCell(repos, lang);
  cells.perTest = presenceCell(repos, "perTest", n => `${n} test run file${n === 1 ? "" : "s"}`);
  cells.api = presenceCell(repos.filter(r => languagesOf(r.langs, "x.rs").includes(lang)), "api", () => "listed");
  for (const layer of LAYERS) {
    if (cells[layer.id]) continue;
    // Line and branch counts come from the same files, and a repository that could not be read has no layers.
    const errored = repos.some(r => (r.errors || []).some(e => e.layer === layer.id || e.layer === "repo" || (layer.id === "branches" && e.layer === "lines")));
    cells[layer.id] = { state: loading ? "loading" : errored ? "error" : "none", text: loading ? "loading" : errored ? "couldn't read" : "none on main" };
  }
  return cells;
}

const pct = c => (c.of ? Math.floor((100 * c.n) / c.of) : null);
function cellOf(c) {
  if (!c.of) return { state: "empty", n: 0, of: 0, text: "nothing to count" };
  return { state: c.n === c.of ? "ok" : c.n ? "some" : "zero", n: c.n, of: c.of, pct: pct(c), text: `${pct(c)}%` };
}
function casesCell(t) {
  if (!t) return null;
  const [p, f] = t;
  if (!p && !f) return { state: "empty", n: 0, of: 0, text: "no cases ran" };
  return { state: f ? "bad" : "ok", n: p, of: p + f, text: f ? `${f} failed` : `${p} passed` };
}
function ciCell(repos) {
  const checks = repos.flatMap(r => r.checks || []);
  if (!repos.some(r => r.checks)) return null;
  const failed = checks.filter(c => R.FAILED_CHECK.has(c.conclusion)).length;
  const going = checks.filter(c => c.status !== "completed").length;
  if (!checks.length) return { state: "empty", n: 0, of: 0, text: "no checks" };
  if (failed) return { state: "bad", n: checks.length - failed, of: checks.length, text: `${failed} failed` };
  return { state: going ? "some" : "ok", n: checks.length - going, of: checks.length, text: going ? `${going} running` : `${checks.length} passed` };
}
function conformanceCell(repos, lang) {
  const crates = repos.filter(r => languagesOf(r.langs, "x.rs").includes(lang)).flatMap(r => r.conformance || []);
  if (!crates.length) return null;
  const failed = crates.filter(c => c.result === "FAIL" || c.open.length).length;
  return { state: failed ? "bad" : "ok", n: crates.length - failed, of: crates.length, text: failed ? `${failed} of ${crates.length} crates fail` : `${crates.length} crates pass` };
}
function presenceCell(repos, id, text) {
  const n = repos.reduce((t, r) => t + (r[id] || 0), 0);
  return n ? { state: "ok", n, of: n, text: text(n) } : null;
}

// What the page knows about one line of a file, for the side pane.
function lineFacts(repo, file, line, tests) {
  const at = (m, f, l) => (m && m.get(f) && m.get(f).get(l));
  const proofs = repo.proofs && repo.proofs.files.find(f => f.path === file);
  const run = ((proofs && proofs.runs) || []).find(([from, to]) => from <= line && line <= to);
  const fn = ((proofs && proofs.fns) || []).find(f => f.first <= line && line <= f.last);
  return {
    hits: at(repo.lines, file, line),
    branches: R.branchesMissed(repo.branches, file, line),
    mutants: at(repo.mutants, file, line) || [],
    reach: (repo.reach || []).filter(r => r.path === file && r.from <= line && line <= r.to),
    duvet: (repo.duvet || []).filter(q => q.files.some(f => f.path === file && f.line === line)),
    proof: run ? run[2] : null,
    claims: fn && repo.proofs.claims ? repo.proofs.claims.filter(c => (c.places || []).some(p => p.path === file && p.name === fn.name)) : [],
    tests: (tests && tests.get(line)) || [],
  };
}

// Files with the most left to do first, for one layer: the most not passing, then the lowest share passing.
function worstFirst(rows, layer) {
  const left = r => (r.facts[layer] ? r.facts[layer].of - r.facts[layer].n : -1);
  const share = r => (r.facts[layer] && r.facts[layer].of ? r.facts[layer].n / r.facts[layer].of : 2);
  return [...rows].sort((a, b) => left(b) - left(a) || share(a) - share(b) || a.file.localeCompare(b.file));
}

const exported = { LANG_FILES, LAYERS, FILE_LAYERS, CAUGHT, REACH_COUNTED, CHECKED, SHIPPED, isLibrary, languagesOf, mutantsOf,
  reachOf, duvetRequirements, tagReport, duvetDir, serverTotals, fileFacts, filesOf, layersRead, languageCells, cellOf, lineFacts, worstFirst };
if (typeof module !== "undefined") module.exports = exported;
else globalThis.OV = exported;
})();
