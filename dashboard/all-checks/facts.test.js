// Run with: node --test dashboard/all-checks/facts.test.js
// Tests facts.js, then runs index.html against a stand-in GitHub and stand-ins for the page's elements.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("./facts.js");
const { zipOf } = require("../testing.js");

const lines = obj => new Map(Object.entries(obj).map(([f, l]) => [f, new Map(Object.entries(l).map(([n, h]) => [+n, h]))]));
const FILE = "mpl/src/k.rs";

// ---------- facts.js ----------
test("a file belongs to the repository's language for its kind of file, and Dafny code to all of them", () => {
  assert.deepStrictEqual(F.languagesOf(["rust", "rust-cpp"], "mpl/src/k.rs"), ["rust"]);
  assert.deepStrictEqual(F.languagesOf(["rust", "rust-cpp"], "esdk/shims/aws-esdk-cpp/include/esdk.h"), ["rust-cpp"]);
  assert.deepStrictEqual(F.languagesOf(["net", "go", "rust-dafny"], "src/Index.dfy"), ["net", "go", "rust-dafny"]);
  assert.deepStrictEqual(F.languagesOf(["rust"], "README.md"), []);
});

test("a file counts the lines tests run, the branch sides they take and the mutants they catch", () => {
  const repo = { langs: ["rust"], lines: lines({ [FILE]: { 1: 3, 2: 0, 3: 1 } }),
    branches: new Map([[FILE, new Map([[1, new Map([["0,0", 2], ["0,1", 0]])]])]]),
    mutants: F.mutantsOf({ mutants: [{ file: FILE, line: 1, status: "killed" }, { file: FILE, line: 3, status: "survived" },
      { file: FILE, line: 3, status: "unviable" }, { file: FILE, line: 2, status: "not_sampled" }] }) };
  assert.deepStrictEqual(F.fileFacts(repo, FILE), { lines: { n: 2, of: 3 }, branches: { n: 1, of: 2 }, mutants: { n: 1, of: 2 } });
  // A pull request counts only the lines it adds.
  assert.deepStrictEqual(F.fileFacts(repo, FILE, l => l === 3), { lines: { n: 1, of: 1 }, branches: { n: 0, of: 0 }, mutants: { n: 0, of: 1 } });
});

test("duvet test reach counts the regions that could be checked, and Verus counts checked lines over shipped lines", () => {
  const repo = { langs: ["rust"],
    reach: F.reachOf({ findings: [{ state: "ok", implementations: [{ path: FILE, region: [4, 5] }] },
      { state: "never-reaches", implementations: [{ path: FILE, region: [8, 8] }] },
      { state: "no-coverage", implementations: [{ path: FILE, region: [9, 9] }] }] }),
    proofs: { files: [{ path: FILE, runs: [[1, 2, "proven"], [3, 3, "ghost"], [4, 5, "unverified"]] }] } };
  const got = F.fileFacts(repo, FILE);
  assert.deepStrictEqual(got.reach, { n: 1, of: 2 });
  assert.deepStrictEqual(got.proofs, { n: 2, of: 4 });
});

const duvetHtml = statuses => `<script type="application/json" id=result>${JSON.stringify({
  specifications: { "spec/k.md": { requirements: [0, 1, 2] } },
  annotations: [{ target_section: "a", level: "MUST", comment: "It MUST  check." }, { target_section: "b", level: "MUST", comment: "It MUST sign." },
    { target_section: "c", level: "SHOULD", comment: "It SHOULD log." },
    { source: "src/k.rs", line: 6, type: "CITATION" }, { source: "tests/t.rs", line: 2, type: "TEST" }, { source: "src/k.rs", line: 9, type: "IMPLICATION" },
    { source: "src/k.rs", line: 11, type: "CITATION" }],
  statuses })}</script>`;

test("a spec rule is done with an implication, or with code and a test, and its paths are in the report's project", () => {
  const rules = F.duvetRequirements(duvetHtml({ 0: { related: [3, 4] }, 1: { related: [5] }, 2: { related: [6] } }), F.duvetDir("mpl-duvet-report"));
  assert.deepStrictEqual(rules.map(q => [q.section, q.done, q.quote]), [["a", true, "It MUST check."], ["b", true, "It MUST sign."], ["c", false, "It SHOULD log."]]);
  assert.deepStrictEqual(rules[0].files, [{ path: "mpl/src/k.rs", line: 6, type: "C" }, { path: "mpl/tests/t.rs", line: 2, type: "T" }]);
  assert.strictEqual(F.duvetDir("aws-esdk-cpp-duvet-report"), "esdk/shims/aws-esdk-cpp");
  assert.strictEqual(F.duvetDir("specification_compliance_report"), "");
});

test("a language's spec cell counts every rule of its reports, including rules no file cites", () => {
  const rules = F.tagReport(F.duvetRequirements(duvetHtml({ 0: { related: [3, 4] } }), "mpl"), ["rust"]);
  const cells = F.languageCells("rust", [{ langs: ["rust"], loading: new Set(), errors: [], duvet: rules }], {}, {});
  assert.deepStrictEqual([cells.spec.n, cells.spec.of, cells.spec.text], [1, 3, "33%"]);
});

test("a layer no repository uploads is none, one being read is loading, and one that could not be read says so", () => {
  const repo = (over = {}) => ({ langs: ["rust"], loading: new Set(), errors: [], ...over });
  assert.strictEqual(F.languageCells("rust", [repo()], {}, {}).mutants.state, "none");
  assert.strictEqual(F.languageCells("rust", [repo({ loading: new Set(["mutants"]) })], {}, {}).mutants.state, "loading");
  assert.strictEqual(F.languageCells("rust", [repo({ errors: [{ layer: "lines", text: "x" }] })], {}, {}).branches.state, "error");
  // A layer the repository has, with no file of this language in it, has nothing to count.
  assert.strictEqual(F.languageCells("rust", [repo({ lines: lines({ "src/a.cpp": { 1: 1 } }) })], {}, {}).lines.state, "empty");
});

test("failed test server cases, failed checks and failing conformance are red, and all passing is green", () => {
  const repo = { langs: ["rust"], loading: new Set(), errors: [],
    checks: [{ status: "completed", conclusion: "success" }, { status: "completed", conclusion: "failure" }],
    conformance: [{ crate: "mpl", result: "PASS", open: [] }] };
  const cells = F.languageCells("rust", [repo], { rust: [9, 1, 0] }, { rust: [5, 0, 2] });
  assert.deepStrictEqual([cells.servers.state, cells.servers.text], ["bad", "1 failed"]);
  assert.deepStrictEqual([cells.fuzz.state, cells.fuzz.text], ["ok", "5 passed"]);
  assert.deepStrictEqual([cells.ci.state, cells.ci.text], ["bad", "1 failed"]);
  assert.strictEqual(cells.conformance.state, "ok");
  assert.strictEqual(F.languageCells("java", [{ ...repo, langs: ["java"] }], {}, {}).conformance.state, "none");
});

test("files with the most left to do come first", () => {
  const row = (file, n, of) => ({ file, facts: { lines: { n, of } } });
  const sorted = F.worstFirst([row("a", 9, 10), row("b", 1, 5), row("c", 0, 3), { file: "d", facts: {} }], "lines");
  assert.deepStrictEqual(sorted.map(r => r.file), ["b", "c", "a", "d"]);
});

// ---------- the page ----------
const read = f => fs.readFileSync(path.join(__dirname, f), "utf8");
const PAGE = read("../test-servers/loader.js") + "\n" + read("../pr-review/review.js") + "\n" + read("facts.js") + "\n"
  + read("index.html").split("<script>")[1].split("</script>")[0]
  + "\nglobalThis.__page = { get S() { return S; }, get shown() { return shown; }, go };";

const REPO = "aws/aws-crypto-tools-rust", HEAD = "a".repeat(40);
const SOURCE = "fn a() {\n    b();\n}\nfn c() {}";
const art = (id, name, branch = "main") => ({ id, name, expired: false, created_at: "2026-11-26T00:00:00Z", size_in_bytes: 10, workflow_run: { id: 50, head_branch: branch } });
const page1 = "per_page=100&page=1";

// A stand-in GitHub where commons names one Rust repository, whose main has line coverage and mutation results.
function github(over = {}) {
  const config = { entries: [{ language: "rust", serverLocation: { url: `git@github.com:${REPO}.git`, ref: "main" }, configPath: "mpl/test-server" }] };
  const replies = {
    [`repos/${REPO}`]: { default_branch: "main" },
    [`repos/${REPO}/commits/main`]: { sha: HEAD },
    [`repos/${REPO}/commits/${HEAD}/check-runs?${page1}`]: { check_runs: [{ id: 1, name: "Build", status: "completed", conclusion: "success" }] },
    [`repos/${REPO}/actions/artifacts?${page1}`]: { artifacts: [art(1, "local-coverage-mpl"), art(2, "mutation-results-mpl"), art(3, "local-coverage-old", "other")] },
    [`repos/${REPO}/actions/artifacts/1/zip`]: zipOf({ "mpl.lcov": `SF:${FILE}\nDA:1,2\nDA:2,0\nDA:4,1\nend_of_record\n` }),
    [`repos/${REPO}/actions/artifacts/2/zip`]: zipOf({ "results.json": JSON.stringify({ mutants: [{ file: FILE, line: 1, status: "survived", description: "replace b with ()" }] }) }),
    [`repos/${REPO}/contents/${FILE}?ref=${HEAD}`]: SOURCE,
    [`repos/aws/aws-crypto-tools-commons/actions/workflows/test-server-fuzz.yml/runs?branch=main&status=completed&per_page=1`]: { workflow_runs: [] },
  };
  for (const p of ["esdk", "mpl", "dbesdk", "primitives"]) {
    replies[`repos/aws/aws-crypto-tools-commons/contents/${p}/test-server/config/server-config.json?ref=main`] = JSON.stringify(p === "mpl" ? config : { entries: [] });
    for (const status of ["success", "completed"]) replies[`repos/aws/aws-crypto-tools-commons/actions/workflows/${p}-test-server.yml/runs?branch=main&per_page=1&status=${status}`] = { workflow_runs: [] };
  }
  return { ...replies, ...over };
}

async function open(replies, query = "") {
  const fetch = async url => {
    const reply = replies[url.replace("https://api.github.com/", "")];
    return { ok: reply !== undefined, status: reply === undefined ? 404 : 200, json: async () => structuredClone(reply),
      text: async () => (typeof reply === "string" ? reply : JSON.stringify(reply) || ""), arrayBuffer: async () => reply };
  };
  const els = {};
  const el = id => els[id] || (els[id] = { innerHTML: "", value: "", scrollTop: 0, on: {}, classList: { add() {}, remove() {}, toggle() {} },
    style: { setProperty() {}, removeProperty() {} }, addEventListener(type, f) { this.on[type] = f; } });
  const storage = () => { const m = new Map([["github-dashboard-token", "t"]]); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
  // Node has no IndexedDB. The last declaration of a function wins, so these replace loader.js's.
  const cache = "\nconst __cache = new Map(); async function cacheGet(k) { return __cache.get(k); } async function cachePut(k, v) { __cache.set(k, v); }";
  new Function("document", "fetch", "location", "localStorage", "sessionStorage", "history", "addEventListener", "removeEventListener", PAGE + cache)(
    { getElementById: el, body: el("body") }, fetch, { search: query }, storage(), storage(), { pushState() {}, replaceState() {} }, () => {}, () => {});
  const done = () => { const S = globalThis.__page.S; return S && !S.loading.size && [...S.repos.values()].every(r => !r.loading.size); };
  for (let i = 0; i < 300 && !done(); i++) await new Promise(r => setTimeout(r, 10));
  await new Promise(r => setTimeout(r, 30));
  return { els, page: globalThis.__page };
}

const settle = () => new Promise(r => setTimeout(r, 50));

test("the grid has a cell per layer for each language, from the newest results on the default branch", async () => {
  const { els } = await open(github());
  const body = els.body.innerHTML;
  assert.match(body, /<th data-go='\{"lang":"rust","layer":""\}'[^>]*>rust<small>aws-crypto-tools-rust<\/small>/);
  // Lines 1 and 4 run out of 1, 2 and 4; the artifact from another branch is not read.
  assert.match(body, /class="c-some"[^>]*title="2 of 3"[^>]*>66%/);
  assert.match(body, /class="c-zero"[^>]*title="0 of 1"[^>]*>0%/);
  assert.match(body, /class="c-ok"[^>]*title="1 of 1"[^>]*>1 passed/);
  assert.match(body, /class="c-none"[^>]*>none on main/);
});

test("a cell opens its language's files, worst first, and a missing layer says where to get it", async () => {
  const { els, page } = await open(github());
  page.go({ lang: "rust", layer: "mutants" });
  assert.match(els.body.innerHTML, /data-go='\{&quot;file&quot;:&quot;aws\/aws-crypto-tools-rust:mpl\/src\/k.rs&quot;\}'/);
  page.go({ lang: "rust", layer: "reach" });
  assert.match(els.body.innerHTML, /None on main for rust.*To add it: commons duvet-test-reach-reusable.yml/s);
});

test("a file shows its code with a mark per layer, and a line says what is known about it", async () => {
  const { els, page } = await open(github(), "?file=" + encodeURIComponent(`${REPO}:${FILE}`) + "&line=1");
  await settle();
  const body = els.body.innerHTML;
  assert.match(body, /<tr data-line="1" class=" sel"><td class="ln">1<\/td><td class="mk"><i class="m-bad">✗<\/i><\/td><td class="src run">fn a\(\) \{/);
  assert.match(body, /<tr data-line="2" class=""><td class="ln">2<\/td><td class="mk"><\/td><td class="src miss">/);
  assert.match(els.detail.innerHTML, /Tests run it 2 times\./);
  assert.match(els.detail.innerHTML, /survived<\/span>: replace b with \(\)/);
  assert.match(els.detail.innerHTML, /No per-test coverage on this branch\./);
  assert.strictEqual(page.shown.file, FILE);
});

test("a pull request counts only the lines it adds, from its own CI", async () => {
  const PR = `repos/${REPO}/pulls/7`;
  const { els } = await open(github({
    [PR]: { title: "feat(mpl): add K", html_url: "https://github.com/x/pull/7", head: { sha: HEAD, ref: "k" } },
    [`${PR}/files?${page1}`]: [{ filename: FILE, patch: "@@ -1,3 +1,4 @@\n fn a() {\n     b();\n }\n+fn c() {}" }],
    [`repos/${REPO}/actions/runs?head_sha=${HEAD}&${page1}`]: { workflow_runs: [{ id: 50 }] },
    [`repos/${REPO}/actions/runs/50/artifacts?${page1}`]: { artifacts: [art(1, "local-coverage-mpl", "k")] },
  }), "?run=" + encodeURIComponent(REPO + "#7"));
  // Only line 4 is added, and a test runs it.
  assert.match(els.body.innerHTML, /class="c-ok"[^>]*title="1 of 1"[^>]*>100%/);
  assert.match(els.body.innerHTML, /none on this PR/);
});
