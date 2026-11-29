// The PR review page's logic that needs no browser. It turns a pull request's diff, its files and its CI
// artifacts into one record per changed line, and into the short list of things a reviewer should look at.
// index.html loads this file; review.test.js tests it with node.
"use strict";

const FAILED_CHECK = new Set(["failure", "timed_out", "cancelled", "action_required", "startup_failure", "stale"]);
const CODE_FILE = /\.(rs|java|kt|go|cs|py|ts|js|mjs|c|h|cc|cpp|hpp|dfy)$/;
// Tests and examples. A line in one that no test runs is not a gap in testing, so the page does not flag it.
const TEST_FILE = /(^|\/)(tests?|benches|examples)\/|_tests?\.rs$|Tests?\.java$|\.test\.js$/;
// Test server code. The coverage checks in CI leave it out, so the line and branch flags do too.
const TEST_SERVER_CODE = /(^|\/)test-server(-control)?\//;
// Mutation statuses that fail the mutation check: no test failed with the mutant on, or no test runs its line.
const BAD_MUTANT = new Set(["survived", "not_covered"]);

// A pull request from a URL, owner/repo#N, or #N for commons.
function parsePR(text, commons = "aws/aws-crypto-tools-commons") {
  const t = String(text || "").trim();
  const m = t.match(/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)/) || t.match(/^(?:([\w.-]+\/[\w.-]+))?#(\d+)$/);
  return m ? { repo: m[1] || commons, n: +m[2] } : null;
}

// The rows of one file's patch from GitHub's pull request files API.
// kind is "hunk" for an @@ line, "add", "del" or "ctx"; old and new are the line numbers on each side.
function diffRows(patch) {
  const rows = [], lines = String(patch || "").split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  let o = 0, n = 0;
  for (const line of lines) {
    const h = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (h) {
      o = +h[1];
      n = +h[2];
      rows.push({ kind: "hunk", old: null, new: null, text: line });
    } else if (line.startsWith("\\")) {
      // "\ No newline at end of file" belongs to the line before it.
    } else if (line.startsWith("+")) {
      rows.push({ kind: "add", old: null, new: n++, text: line.slice(1) });
    } else if (line.startsWith("-")) {
      rows.push({ kind: "del", old: o++, new: null, text: line.slice(1) });
    } else {
      rows.push({ kind: "ctx", old: o++, new: n++, text: line.slice(1) });
    }
  }
  return rows;
}

// The duvet annotations in a file: [{start, end, target, type, reason, quote, code}].
// start and end are the block's first and last lines. code is the first line after the block that is
// neither blank nor a comment, which is the line duvet ties the annotation to.
function annotations(text) {
  const lines = String(text || "").split("\n"), out = [];
  for (let i = 0; i < lines.length; i++) {
    const head = lines[i].match(/^\s*\/\/=\s*(\S+)\s*$/);
    if (!head) continue;
    const block = { start: i + 1, end: i + 1, target: head[1], type: "implementation", reason: null, quote: [], code: null };
    let j = i + 1;
    for (; j < lines.length; j++) {
      const meta = lines[j].match(/^\s*\/\/=\s*(type|reason|tracking-issue)=(.*)$/);
      const quote = lines[j].match(/^\s*\/\/#(?: (.*)|$)/);
      if (meta) {
        if (meta[1] === "type") block.type = meta[2].trim();
        if (meta[1] === "reason") block.reason = meta[2].trim();
      } else if (quote) {
        block.quote.push(quote[1] || "");
      } else {
        break;
      }
    }
    block.end = j;
    let k = j;
    while (k < lines.length && /^\s*(\/\/.*)?$/.test(lines[k])) k++;
    block.code = k < lines.length ? k + 1 : null;
    block.quote = block.quote.join(" ").trim();
    out.push(block);
    i = j - 1;
  }
  return out;
}

// The tests named in source files, as name -> {file, line}: Rust `fn name` after a test attribute, and
// Java methods after @Test. A mutant's killed_by and a per-test record name tests this way.
function testFunctions(files) {
  const out = {};
  for (const [file, text] of Object.entries(files)) {
    const lines = String(text).split("\n");
    let pending = false;
    lines.forEach((line, i) => {
      if (/#\[\s*(?:[\w:]+::)?(?:test|rstest|test_case)\b|@(?:Test|ParameterizedTest|TestFactory|TestTemplate)\b/.test(line)) pending = true;
      const fn = pending && (line.match(/\bfn\s+(\w+)/) || line.match(/\bvoid\s+(\w+)\s*\(/));
      if (fn) {
        out[fn[1]] = out[fn[1]] || { file, line: i + 1 };
        pending = false;
      }
    });
  }
  return out;
}

// A test's own name from the ways CI names it: "aws-crypto-mpl::test_x::it_works" -> "it_works",
// "pkg.FooTest#[x] does a thing rust-v1" -> "does a thing rust-v1".
const shortTest = name => String(name).split("::").pop().replace(/^.*?#(?:\[[^\]]*\]\s*)?/, "");

// A JUnit unique id, which a mutant's killed_by holds for a test server test:
// "[engine:junit-jupiter]/[class:a.FooTest]/[test-template:bar(...)]/[test-template-invocation:#2]"
// -> {cls: "a.FooTest", method: "bar", run: 2}. null for any other name.
function junitId(id) {
  const classes = String(id).match(/\[(?:nested-)?class:[^\]]+\]/g);
  if (!classes) return null;
  const method = String(id).match(/\[(?:method|test-template|test-factory):(\w+)/);
  const run = String(id).match(/\[(?:test-template-invocation|dynamic-test):#(\d+)\]/);
  return { cls: classes.pop().replace(/^\[(?:nested-)?class:/, "").slice(0, -1), method: method ? method[1] : null, run: run ? +run[1] : null };
}

// The shortest end of each path that no other path ends with: "src/keyring.rs" when two files are keyring.rs.
function shortPaths(paths) {
  const out = {};
  for (const p of paths) {
    const parts = p.split("/");
    let n = 1;
    const clash = end => paths.some(q => q !== p && (q === end || q.endsWith("/" + end)));
    while (n < parts.length && clash(parts.slice(-n).join("/"))) n++;
    out[p] = parts.slice(-n).join("/");
  }
  return out;
}

// The public items that added and removed lines declare. Each one is
// {file, line, side, kind, name, owner}: owner is the type of the impl block a method is in.
// A method in a builder is an option of the API that the builder builds. A test server is not a library,
// so its public items are not API.
function publicItems(file, rows, text) {
  if (!/\.rs$/.test(file) || /(^|\/)(tests?|benches|examples|test-server)\//.test(file)) return [];
  const lines = String(text || "").split("\n");
  const ownerAt = line => {
    for (let i = line - 2; i >= 0; i--) {
      const m = lines[i].match(/^impl(?:<.*?>)?\s+(?:[\w:<>, ]+\s+for\s+)?([\w:]+)/);
      if (m) return m[1].split("::").pop();
      if (/^\S/.test(lines[i]) && /^(pub\s|fn\s|struct\s|enum\s|mod\s|trait\s)/.test(lines[i])) return null;
    }
    return null;
  };
  const out = [];
  for (const row of rows) {
    if (row.kind !== "add" && row.kind !== "del") continue;
    // A use is named by its whole path, like crate::a::{B, C}.
    const m = row.text.match(/^\s*pub\s+(?:async\s+)?(?:unsafe\s+)?(?:const\s+)?(?:(fn|struct|enum|trait|type|const|static|mod)\s+([A-Za-z_]\w*)|(use)\s+([^;]+))/);
    if (!m) continue;
    if (m[3]) { m[1] = m[3]; m[2] = m[4].trim(); }
    out.push({ file, line: row.kind === "add" ? row.new : row.old, side: row.kind === "add" ? "added" : "removed",
      kind: m[1], name: m[2], owner: m[1] === "fn" && row.kind === "add" ? ownerAt(row.new) : null });
  }
  // A method removed and added again under the same name changed its signature.
  for (const a of out.filter(x => x.side === "added")) {
    const gone = out.find(x => x.side === "removed" && x.kind === a.kind && x.name === a.name);
    if (gone) {
      a.side = "changed";
      gone.side = "changed-old";
    }
  }
  return out.filter(x => x.side !== "changed-old");
}

// What changed between two rust-api.json files: APIs added and removed, and options added, removed, or taking
// other types. Each option is {lib, api, apiName, option, takes, was}.
function apiDiff(main, pr) {
  const index = data => {
    const apis = new Map();
    for (const a of (data && data.apis) || []) apis.set(`${a.lib}|${a.id}`, a);
    return apis;
  };
  const before = index(main), after = index(pr);
  const out = { added: [], removed: [], options: { added: [], removed: [], changed: [] } };
  for (const [key, a] of after) {
    const b = before.get(key);
    if (!b) out.added.push(a);
    const old = new Map(((b && b.options) || []).map(o => [o.name, o]));
    for (const o of a.options || []) {
      const was = old.get(o.name);
      const row = { lib: a.lib, api: a.id, apiName: a.name, option: o.name, takes: o.takes, was: was ? was.takes : null, span: o.span || null };
      if (!was) out.options.added.push(row);
      else if (was.takes !== o.takes || (was.set_takes || "") !== (o.set_takes || "")) out.options.changed.push(row);
      old.delete(o.name);
    }
    if (b) for (const o of old.values()) out.options.removed.push({ lib: a.lib, api: a.id, apiName: a.name, option: o.name, takes: null, was: o.takes });
  }
  for (const [key, b] of before) if (!after.has(key)) out.removed.push(b);
  return out;
}

// The APIs and options whose code holds this line: [{lib, api, apiName, option}], option null for the type itself.
function apiAt(data, file, line) {
  const inSpan = s => s && s.file === file && s.line <= line && line <= s.end;
  const out = [];
  for (const a of (data && data.apis) || []) {
    for (const o of a.options || []) {
      if (inSpan(o.span) || inSpan(o.set_span)) out.push({ lib: a.lib, api: a.id, apiName: a.name, option: o.name });
    }
    if (inSpan(a.span)) out.push({ lib: a.lib, api: a.id, apiName: a.name, option: null });
  }
  return out;
}

// How tests ran one line: "run", "not-run", or "none" when no coverage tool counts it, like a comment.
// sources is a list of Map(file -> Map(line -> hits)).
function lineRun(sources, file, line) {
  let seen = false;
  for (const s of sources) {
    const hits = s && s.get(file) && s.get(file).get(line);
    if (hits === undefined) continue;
    if (hits > 0) return "run";
    seen = true;
  }
  return seen ? "not-run" : "none";
}

// The branches on a line that no test took, from Map(file -> Map(line -> Map(branch id -> times taken))).
function branchesMissed(branches, file, line) {
  const ids = branches && branches.get(file) && branches.get(file).get(line);
  if (!ids) return { total: 0, missed: 0 };
  let missed = 0;
  for (const t of ids.values()) if (!t) missed++;
  return { total: ids.size, missed };
}

// The things a reviewer should look at, as [{id, level, text, lines, items}]. level is "bad" for a failure
// or a gap in testing, and "note" for a change to look at, like a new API. An empty list means nothing to look at.
// files: [{filename, rows, code}]. data: what the page read (see index.html). lines lists {file, line} to jump to.
function findFlags(files, data) {
  const flags = [], add = (id, level, text, lines = [], items = []) => flags.push({ id, level, text, lines, items });
  const failed = (data.checks || []).filter(c => FAILED_CHECK.has(c.conclusion));
  if (failed.length) add("checks", "bad", `${failed.length} check${failed.length === 1 ? "" : "s"} failed`, [], failed.map(c => c.name));
  const running = (data.checks || []).filter(c => c.status !== "completed");
  if (running.length) add("running", "note", `${running.length} check${running.length === 1 ? " is" : "s are"} still running, so this list may grow`, [], running.map(c => c.name));

  const changed = [];
  for (const f of files) for (const r of f.rows) {
    if (r.kind === "add") changed.push({ file: f.filename, line: r.new, code: f.code && !TEST_FILE.test(f.filename) && !TEST_SERVER_CODE.test(f.filename) });
  }
  const coverage = [data.local, data.server].filter(Boolean);
  if (coverage.length) {
    const notRun = changed.filter(c => c.code && lineRun(coverage, c.file, c.line) === "not-run");
    if (notRun.length) add("lines", "bad", `${notRun.length} changed line${notRun.length === 1 ? " has" : "s have"} no test`, notRun);
    const partial = changed.filter(c => c.code && lineRun(coverage, c.file, c.line) === "run" && branchesMissed(data.branches, c.file, c.line).missed);
    if (partial.length) add("branches", "bad", `${partial.length} changed line${partial.length === 1 ? " has an untested branch" : "s have untested branches"}`, partial);
  }
  // Missing coverage and mutation results are in the Setup list, with every other piece that did not run.

  if (data.mutants) {
    const bad = [];
    for (const [file, byLine] of data.mutants) for (const [line, list] of byLine) {
      if (list.some(m => BAD_MUTANT.has(m.status))) bad.push({ file, line });
    }
    const n = bad.reduce((t, b) => t + data.mutants.get(b.file).get(b.line).filter(m => BAD_MUTANT.has(m.status)).length, 0);
    if (n) add("mutants", "bad", `${n} mutant${n === 1 ? " survives" : "s survive"}`, bad);
  }

  // data.reach has one entry per region of code under an implementation annotation; finding numbers the test annotation.
  const never = (data.reach || []).filter(r => r.state === "never-reaches");
  const findings = [...new Map(never.map(r => [r.finding, r])).values()];
  if (findings.length) add("reach", "bad", `${findings.length} duvet test${findings.length === 1 ? " never runs the code it cites" : "s never run the code they cite"}`,
    never.map(r => ({ file: r.path, line: r.from })), findings.map(r => `${r.requirement.target}: ${r.requirement.quote}`));

  const servers = (data.servers || []).filter(s => s.failed.length);
  if (servers.length) {
    const n = servers.reduce((t, s) => t + s.failed.length, 0);
    add("servers", "bad", `${n} test server case${n === 1 ? "" : "s"} failed`, [], servers.map(s => `${s.product}: ${s.failed.length}`));
  }

  const open = (data.conformance || []).filter(c => c.open.length || c.result === "FAIL");
  if (open.length) add("conformance", "bad", `Smithy conformance: ${open.reduce((t, c) => t + c.open.length, 0)} open findings`, [], open.map(c => c.crate));

  const api = data.api || {};
  const d = api.diff;
  const items = d ? [...d.added.map(a => `${a.name} added`), ...d.removed.map(a => `${a.name} removed`),
    ...d.options.added.filter(o => !d.added.some(a => a.lib === o.lib && a.id === o.api)).map(o => `${o.apiName}: ${o.option} added`),
    ...d.options.changed.map(o => `${o.apiName}: ${o.option} now takes ${o.takes}`),
    ...d.options.removed.map(o => `${o.apiName}: ${o.option} removed`)]
    : (api.items || []).map(i => `${i.owner ? i.owner + "::" : ""}${i.name} ${i.side}`);
  if (items.length) add("api", "note", d ? "The public API changes" : "Public items change", (api.items || []).map(i => ({ file: i.file, line: i.line })), items);
  return flags;
}

// Everything the page knows about one line of a file, for the side pane.
function lineEvidence(data, file, line, side = "add") {
  const at = (m, f, l) => (m && m.get(f) && m.get(f).get(l)) || [];
  const hits = s => (s && s.get(file) && s.get(file).has(line) ? s.get(file).get(line) : null);
  const tested = (data.tests ? at(data.tests.at, file, line) : []).map(i => data.tests.names[i]);
  if (side === "del") return { deleted: true, comments: at(data.comments, file, "L" + line) };
  return {
    local: hits(data.local),
    server: hits(data.server),
    branches: branchesMissed(data.branches, file, line),
    mutants: at(data.mutants, file, line),
    tests: tested,
    duvet: ((data.blocks && data.blocks.get(file)) || []).filter(b => (b.start <= line && line <= b.end) || b.code === line),
    reach: (data.reach || []).filter(r => r.path === file && r.from <= line && line <= r.to),
    api: apiAt(data.api && data.api.pr, file, line),
    comments: at(data.comments, file, "R" + line),
  };
}

// ---------- setup ----------
// Which pieces of CI ran on a pull request, so that a repository new to them shows what to add, and so that
// the page says nothing is wrong only when every piece checked the code the PR changes.

// The C++ shim has its own coverage and results, but its files are in the ESDK's folder.
const FOLDERS = { "cpp-shim": "esdk/shims/aws-esdk-cpp" };

// The project folder a file is in: the FOLDERS entry it is under, or else its top folder.
function folderOf(file) {
  return Object.values(FOLDERS).find(f => file.startsWith(f + "/")) || file.split("/")[0];
}

// The project folder a per-project artifact is about: artifactFolder("mutation-results-mpl", "mutation-results-") is "mpl".
function artifactFolder(name, prefix) {
  const project = name.slice(prefix.length);
  return FOLDERS[project] || project;
}

// The changed files with library code: code that is not a test, an example or test server code, with an added line.
const libraryFiles = files => files.filter(f => f.code && !f.test && f.rows.some(r => r.kind === "add"));

// The pieces of CI that check a pull request. checks and not match the names of a piece's check runs, which
// tell a piece that did not run from one that does not exist. how is what a repository without the piece adds.
// A piece with gates false helps the reviewer but does not test the code, so it does not hold back the ✓.
const SETUP = [
  { id: "checks", name: "CI checks", how: "a workflow that runs on pull requests" },
  { id: "lines", name: "Line coverage", checks: /coverage/i, not: /per-test|branch/i,
    how: "local-coverage-<project> artifacts of .lcov files, like aws-crypto-tools-rust's library_rust_coverage.yml" },
  { id: "branches", name: "Branch coverage", checks: /coverage/i, not: /per-test/i, how: "branch counts (BRDA lines) in the .lcov files" },
  { id: "tests", name: "Per-test coverage", checks: /per-test coverage/i,
    how: "per-test-coverage-<project> artifacts, like aws-crypto-tools-rust's library_rust_per_test_coverage.yml" },
  { id: "mutation", name: "Mutation testing", checks: /mutation/i, how: "commons mutation-rust-reusable.yml" },
  { id: "reach", name: "Duvet test reach", checks: /duvet test reach/i, how: "commons duvet-test-reach-reusable.yml" },
  { id: "servers", name: "Test servers", checks: /test ?server/i, not: /fuzz|builds|duvet/i, how: "commons <product>-test-server-reusable.yml" },
  { id: "fuzz", name: "Fuzz", checks: /fuzz/i, how: "the test server workflow with its fuzz input set" },
  { id: "conformance", name: "Smithy conformance", checks: /conformance/i,
    how: "smithy-conformance-<crate> artifacts, like aws-crypto-tools-rust's smithy_conformance.yml" },
  { id: "api", name: "API types", checks: /^api types$/i, how: "an api-types job like the one in aws-crypto-tools-rust's ci.yml (Rust only)", gates: false },
  { id: "findings", name: "PR findings", checks: /^pr findings\b/i, how: "a pr-findings job like the one in aws-crypto-tools-rust's ci.yml", gates: false },
];

const countOf = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

// A piece's state from its check runs alone, for a piece the page found no results of. add is set when the
// repository needs the piece's how: it lacks the piece, or the piece's job does not upload what the page reads.
function fromChecks(checks, piece) {
  const mine = checks.filter(c => piece.checks.test(c.name) && !(piece.not && piece.not.test(c.name)));
  if (!mine.length) return { state: "missing", text: "not set up", add: true };
  if (mine.some(c => c.status !== "completed")) return { state: "running", text: "still running" };
  if (mine.every(c => c.conclusion === "skipped")) return { state: "skipped", text: "skipped" };
  return { state: "empty", text: "ran, but left no results", add: true };
}

// Each piece of CI on this commit: [{id, name, state, text, how, add, gates}]. state is "ok" when the piece read
// results that cover every project the PR changes; "partial" when they miss some; "empty" when it ran but
// read nothing; or "running", "skipped" or "missing" (not set up) from its check runs.
// data is what the page read: checks; coverage {lcovs, folders, branches, sources}; testRecords;
// mutation [{folder, mutants}]; reachReports [{annotations}]; servers [{product, totals}]; fuzz (a count of
// reports); conformance [{crate, result}]; api {diff}; findings.
function setupStatus(files, data) {
  const checks = data.checks || [];
  const changed = [...new Set(libraryFiles(files).map(f => folderOf(f.filename)))];
  const cov = data.coverage && data.coverage.lcovs ? data.coverage : null;
  const sum = (list, f) => list.reduce((t, x) => t + f(x), 0);
  const of = {
    checks: () => {
      const going = checks.filter(c => c.status !== "completed").length;
      return !checks.length ? { state: "missing", text: "none ran on this commit" }
        : going ? { state: "running", text: `${going} of ${checks.length} still running` } : { state: "ok", text: countOf(checks.length, "check") };
    },
    lines: piece => {
      if (!cov) return fromChecks(checks, piece);
      if (!cov.folders.length) return { state: "empty", text: "the .lcov files are empty" };
      const unmeasured = changed.filter(f => !cov.folders.includes(f));
      return unmeasured.length ? { state: "partial", text: `does not measure ${unmeasured.join(", ")}` } : { state: "ok", text: cov.sources.join("; ") };
    },
    branches: piece => (!cov ? fromChecks(checks, piece) : !cov.folders.length ? { state: "empty", text: "the .lcov files are empty" }
      : cov.branches ? { state: "ok", text: "branch counts read" } : { state: "empty", text: "the coverage has no branch counts", add: true }),
    tests: piece => (data.testRecords == null ? fromChecks(checks, piece)
      : data.testRecords ? { state: "ok", text: countOf(data.testRecords, "test run") } : { state: "empty", text: "no .jsonl test records" }),
    mutation: piece => {
      const m = data.mutation;
      if (!m || !m.length) return fromChecks(checks, piece);
      const missed = changed.filter(f => !m.some(x => x.folder === f));
      if (missed.length) return { state: "partial", text: `no results for ${missed.join(", ")}` };
      const n = sum(m, x => x.mutants);
      return n ? { state: "ok", text: countOf(n, "mutant") } : { state: "empty", text: "0 mutants" };
    },
    reach: piece => {
      const r = data.reachReports;
      if (!r || !r.length) return fromChecks(checks, piece);
      const n = sum(r, x => x.annotations);
      return n ? { state: "ok", text: countOf(n, "annotation") } : { state: "empty", text: "0 annotations" };
    },
    servers: piece => {
      const sv = data.servers;
      if (!sv || !sv.length) return fromChecks(checks, piece);
      // A language's totals are [pass, fail, gate skip, partner skip, other skip]; skips are not cases that ran.
      const n = sum(sv, x => sum(Object.values(x.totals || {}), t => t[0] + t[1]));
      return n ? { state: "ok", text: `${sv.map(x => x.product.toUpperCase()).join(", ")}: ${countOf(n, "case")}` } : { state: "empty", text: "0 cases ran" };
    },
    fuzz: piece => (data.fuzz ? { state: "ok", text: countOf(data.fuzz, "report") } : fromChecks(checks, piece)),
    conformance: piece => (data.conformance && data.conformance.length
      ? { state: "ok", text: data.conformance.map(c => `${c.crate} ${c.result || "?"}`).join(", ") } : fromChecks(checks, piece)),
    api: piece => (data.api && data.api.diff ? { state: "ok", text: "read at the head and the merge base" } : fromChecks(checks, piece)),
    findings: piece => (data.findings ? { state: "ok", text: "read" } : fromChecks(checks, piece)),
  };
  return SETUP.map(piece => ({ id: piece.id, name: piece.name, how: piece.how, gates: piece.gates !== false, ...of[piece.id](piece) }));
}

// The pieces that leave this PR unchecked: each one that tests code and is not "ok". A PR that changes no
// library code needs only its checks.
function setupGaps(setup, files) {
  const code = libraryFiles(files).length > 0;
  return setup.filter(p => p.gates && p.state !== "ok" && (code || p.id === "checks"));
}

// ---------- the PR findings job ----------
// The PR's CI writes findings.json (test-server-common/tools/pr_findings.py) and comments each finding on its
// line. When the page has that file, its flags are the same ones the comments show.

// Each finding kind's flag: its id, and the flag's text for n findings.
const FINDING_FLAGS = [
  [/^check-failed$/, "checks", n => `${n} check${n === 1 ? "" : "s"} failed`],
  [/^line-not-run$/, "lines", n => `${n} changed line${n === 1 ? " has" : "s have"} no test`],
  [/^branch-not-taken$/, "branches", n => `${n} changed line${n === 1 ? " has an untested branch" : "s have untested branches"}`],
  [/^mutant-/, "mutants", n => `${n} mutant${n === 1 ? " survives" : "s survive"}`],
  [/^duvet-test-misses-code$/, "reach", n => `${n} duvet test${n === 1 ? " never runs the code it cites" : "s never run the code they cite"}`],
  [/^test-server-case-failed$/, "servers", n => `${n} test server case${n === 1 ? "" : "s"} failed`],
  [/^fuzz-case-failed$/, "fuzz", n => `${n} fuzz case${n === 1 ? "" : "s"} failed`],
  [/^conformance-open$/, "conformance", n => `Smithy conformance: ${n} open finding${n === 1 ? "" : "s"}`],
  [/^api-/, "api", () => "The public API changes"],
];

// A finding's text, which is GitHub markdown, as HTML: its `code`, and its links to https pages.
function md(text) {
  const html = String(text == null ? "" : text).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  return html.replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank">$1</a>');
}

// The page's flags from findings.json, one per kind of finding, blocking ones first.
function flagsFromFindings(data) {
  const flags = new Map();
  for (const f of (data && data.findings) || []) {
    const [, id, text] = FINDING_FLAGS.find(([kind]) => kind.test(f.kind)) || [null, f.check, () => f.title];
    if (!flags.has(id)) flags.set(id, { id, level: f.level === "block" ? "bad" : "note", text, lines: [], items: [], count: 0 });
    const flag = flags.get(id);
    flag.count++;
    if (f.file) flag.lines.push({ file: f.file, line: f.line });
    else flag.items.push(f.what);
    if (f.level === "block") flag.level = "bad";
  }
  // The results the job had none of (data.missing) are in the page's own Setup list.
  return [...flags.values()].map(f => ({ ...f, text: f.text(f.count) }))
    .sort((a, b) => (a.level === "bad" ? 0 : 1) - (b.level === "bad" ? 0 : 1));
}

// The findings on one line, on the head commit's side, or on the base side for a removed line.
function findingsAt(data, file, line, side = "RIGHT") {
  return ((data && data.findings) || []).filter(f => f.file === file && f.line <= line && line <= (f.end_line || f.line)
    && (f.side || "RIGHT") === side);
}

// The key, kind and check a findings comment carries.
function markerOf(body) {
  const m = String(body || "").match(/<!-- pr-findings (\{.*?\}) -->/);
  try { return m ? JSON.parse(m[1]) : null; } catch (e) { return null; }
}

// How useful each kind of findings comment was: [{kind, comments, down, up}], the most 👎 first.
function noise(comments) {
  const by = new Map();
  for (const c of comments) {
    const m = !c.in_reply_to_id && markerOf(c.body);
    if (!m) continue;
    const row = by.get(m.kind) || { kind: m.kind, comments: 0, down: 0, up: 0 };
    row.comments++;
    row.down += (c.reactions && c.reactions["-1"]) || 0;
    row.up += (c.reactions && c.reactions["+1"]) || 0;
    by.set(m.kind, row);
  }
  return [...by.values()].sort((a, b) => b.down / b.comments - a.down / a.comments || b.down - a.down);
}

const exported = { FAILED_CHECK, FINDING_FLAGS, flagsFromFindings, findingsAt, markerOf, noise, md, CODE_FILE, TEST_FILE, TEST_SERVER_CODE, BAD_MUTANT, parsePR, diffRows, annotations, testFunctions, shortTest,
  junitId, shortPaths, publicItems, apiDiff, apiAt, lineRun, branchesMissed, findFlags, lineEvidence,
  SETUP, folderOf, artifactFolder, setupStatus, setupGaps };
if (typeof module !== "undefined") module.exports = exported;
