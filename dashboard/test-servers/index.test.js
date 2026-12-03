// Run with: node --test dashboard/test-servers/index.test.js
// Runs index.html with the real test server summary, whose load is swapped for one that returns the runs
// given here, a stand-in GitHub, and stand-ins for the page's elements.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const read = f => fs.readFileSync(path.join(__dirname, f), "utf8");
const inline = read("index.html").split("<script>")[1].split("</script>")[0];
const wait = () => new Promise(r => setTimeout(r, 50));

// A run of the MPL's rust test server with one case per feature. passed is [core, raw AES, AWS KMS]: 1
// for a case that passed, 0 for one that failed.
function run(passed) {
  const features = ["raw-aes-keyring", "aws-kms-keyring"];
  const kase = (f, ok, i) => ({ c: "C", m: "m" + i, n: "m" + i, f, why: {}, err: {}, r: [ok ? [1, 0, 0, 0, 0] : [0, 1, 0, 0, 0]] });
  return {
    decl: { catalog: features, servers: [{ language: "rust", supported: features, unsupported: [], bugs: [],
      repo: "aws/aws-crypto-tools-rust", ref: "main", path: "feature-config.json", bugPath: "bug-config.json" }] },
    results: { langs: ["rust"], run: { repo: "aws/aws-crypto-tools-rust", headSha: "b".repeat(40), url: "u", createdAt: "2026-12-01T00:00:00Z" },
      cases: [kase([], passed[0], 0), kase([features[0]], passed[1], 1), kase([features[1]], passed[2], 2)] },
  };
}

// The PR rust#7 changes mpl/src/k.rs, so it is about the MPL's rust code.
const sha = "a".repeat(40);
const PR = "aws/aws-crypto-tools-rust#7";
const replies = {
  "repos/aws/aws-crypto-tools-rust/pulls/7": { html_url: "https://github.com/x/pull/7", title: "feat: k", head: { sha, ref: "k" }, base: { ref: "main" },
    body: "", state: "open", draft: false, user: { login: "lucmcdon" }, updated_at: "2026-12-01T00:00:00Z", changed_files: 1, additions: 2, deletions: 0 },
  "repos/aws/aws-crypto-tools-rust/pulls/7/files?per_page=100&page=1": [{ filename: "mpl/src/k.rs" }],
};

async function open(runs, query) {
  const fetch = async url => {
    const reply = replies[url.replace("https://api.github.com/", "")];
    return { ok: reply !== undefined, status: reply === undefined ? 404 : 200, json: async () => structuredClone(reply), text: async () => JSON.stringify(reply) || "" };
  };
  const els = {};
  const el = id => els[id] || (els[id] = { innerHTML: "", value: "", dataset: {}, on: {}, style: { setProperty() {} },
    classList: { add() {}, remove() {} }, addEventListener(type, f) { (this.on[type] ??= []).push(f); } });
  const storage = () => { const m = new Map([["github-dashboard-token", "t"]]); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
  const load = `const RUNS = ${JSON.stringify(runs)};
    Checks.summaries.tests.load = async (lib, source, tell) => {
      const r = structuredClone(RUNS[source ? "pr" : "main"]);
      const d = { lib, source, state: "done", run: r.results.run, decl: r.decl, results: r.results, servers: Checks.summaries.tests.serversOf(r.decl, r.results) };
      tell(d);
      return d;
    };
    perTestCoverage = async () => structuredClone(RUNS.perTest || []);
    Checks.summaries.tests.readCitations = async () => ({ classes: RUNS.classes || {} });`;
  const code = read("loader.js") + "\n" + read("../checks.js") + "\nconst Checks = window.Checks;\n" + read("../summaries/tests.js") + "\n" + load + "\n" + inline;
  new Function("window", "document", "fetch", "location", "localStorage", "sessionStorage", "history", "requestAnimationFrame", code)(
    { parent: { postMessage() {} }, postMessage() {} }, { getElementById: el }, fetch, { search: query, origin: "http://x" },
    storage(), storage(), { replaceState() {} }, f => setTimeout(f, 0));
  await wait();
  // A click on an element with the given attributes: closest finds it for a selector that names one.
  // tag is the element's tag; on is the element whose listeners get the click.
  const click = (matches, tag = "TH", on = "grid") => els[on].on.click.forEach(f => f({ preventDefault() {}, target: { closest: s => {
    const hit = Object.entries(matches).find(([k]) => s.includes(k));
    return hit ? { tagName: tag, dataset: hit[1] } : null;
  } } }));
  return { els, click };
}

const featureRows = html => [...html.matchAll(/data-feature="([^"]+)"/g)].map(m => m[1]);

test("on a PR, only the features whose result differs from main's show, and a fold row stands for the rest", async () => {
  const { els, click } = await open({ main: run([1, 1, 1]), pr: run([1, 1, 0]) }, "?lib=MPL&run=" + encodeURIComponent(PR));
  assert.deepStrictEqual(featureRows(els.grid.innerHTML), ["aws-kms-keyring"]);
  assert.match(els.grid.innerHTML, /data-f="aws-kms-keyring"><span class="cell v-fail"[^>]*>1 failed<small>main: all good<\/small><\/span>/);
  assert.match(els.grid.innerHTML, /<th class="hidden-rows d1" colspan="2" data-toggle="all"><div class="fit">▸ 2 features same as main<\/div><\/th>/);
  assert.match(els.grid.innerHTML, /<button data-toggle="all" data-want="" class="on">Changed in this PR<\/button>/);

  // A click on the fold row shows every feature, the same ones faded, and turns on the toggle's second button.
  click({ "data-toggle": {} });
  assert.deepStrictEqual(featureRows(els.grid.innerHTML), ["core (no feature needed)", "raw-aes-keyring", "aws-kms-keyring"]);
  assert.match(els.grid.innerHTML, /<span class="cell v-pass same"[^>]*>1 passed<small>same as main<\/small>/);
  assert.match(els.grid.innerHTML, /<button data-toggle="all" data-want="1" class="on">All code<\/button>/);
  assert.doesNotMatch(els.grid.innerHTML, /hidden-rows/);
  // The first button folds them again.
  click({ "data-toggle": { want: "" } });
  assert.deepStrictEqual(featureRows(els.grid.innerHTML), ["aws-kms-keyring"]);
});

test("a feature that main's server doesn't support shows on a PR that tests it, and says it is new", async () => {
  const main = run([1, 1, 1]);
  main.decl.servers[0].supported = ["raw-aes-keyring"];
  main.decl.servers[0].unsupported = ["aws-kms-keyring"];
  main.results.cases.pop();
  const { els } = await open({ main, pr: run([1, 1, 1]) }, "?lib=MPL&run=" + encodeURIComponent(PR));
  assert.deepStrictEqual(featureRows(els.grid.innerHTML), ["aws-kms-keyring"]);
  assert.match(els.grid.innerHTML, /data-f="aws-kms-keyring"><span class="cell v-pass"[^>]*>1 passed<small>new on this PR<\/small>/);
});

test("on main, every feature shows and nothing is folded or compared", async () => {
  const { els } = await open({ main: run([1, 1, 0]) }, "?lib=MPL&run=");
  assert.deepStrictEqual(featureRows(els.grid.innerHTML), ["core (no feature needed)", "raw-aes-keyring", "aws-kms-keyring"]);
  assert.doesNotMatch(els.grid.innerHTML, /hidden-rows|same as main|main:|all-toggle/);
});

test("?test= opens the test's feature, marks its row and its server's result, and a click drops it", async () => {
  const { els, click } = await open({ main: run([1, 1, 1]) }, "?lib=MPL&run=&test=" + encodeURIComponent("a.b.C#m1 rust-v1"));
  assert.match(els.pane.innerHTML, /<h3>raw-aes-keyring<\/h3>/);
  assert.match(els.pane.innerHTML, /<div class="test hit" data-case="1">/);
  assert.match(els.pane.innerHTML, /<li class="hit">rust: 1 passed/);
  click({ "data-open": { open: "feature", feature: "aws-kms-keyring" } });
  assert.match(els.pane.innerHTML, /<h3>aws-kms-keyring<\/h3>/);
  assert.doesNotMatch(els.pane.innerHTML, /hit/);
});

test("?test= for a test the run doesn't have says so in one line", async () => {
  const { els } = await open({ main: run([1, 1, 1]) }, "?lib=MPL&run=&test=" + encodeURIComponent("a.b.C#gone rust-v1"));
  assert.match(els.grid.innerHTML, /<div class="note">The test “a.b.C#gone rust-v1” is not in this run.<\/div>/);
});

// A run of the MPL's java and rust servers with one pair test of the AWS KMS keyring: java encrypts and
// rust decrypts, and it passed; rust encrypts and java decrypts, and it failed. java is built from a
// branch of the MPL, rust from the run's own checkout.
function pairRun() {
  const f = "aws-kms-keyring", server = language => ({ language, supported: [f], unsupported: [], bugs: [],
    repo: "aws/x", ref: "main", path: "feature-config.json", bugPath: "bug-config.json" });
  const part = (component, repository, reference) => ({ component, repository, reference, commit: "08efcff" + "0".repeat(33) });
  return {
    decl: { catalog: [f], servers: [server("java"), server("rust")] },
    results: { langs: ["java", "rust"], run: { repo: "aws/aws-crypto-tools-commons", headSha: "b".repeat(40), url: "u", createdAt: "2026-12-01T00:00:00Z" },
      built: [part("library:java", "mpl", "k"), part("server:java", "mpl", "k"), part("library:rust", "commons", "HEAD"), part("server:rust", "commons", "HEAD")],
      cases: [{ c: "KmsTest", m: "roundTrip", n: "roundTrip", pair: true, f: [f], why: {}, err: { rust: "boom", java: "boom" },
        r: [[1, 1, 0, 0, 0], [1, 1, 0, 0, 0]], p: { "java>rust": [1, 0, 0, 0], "rust>java": [0, 1, 0, 0] } }] },
  };
}
replies["repos/aws/mpl"] = { default_branch: "main" };

test("a language built from a branch that isn't main gets a ⚠ in the grid and a row under Not built from main", async () => {
  const { els } = await open({ main: pairRun() }, "?lib=MPL&run=");
  await wait();
  const off = "java&#39;s library and server are built from mpl branch k \\(08efcff\\), not main\\.";
  assert.match(els.grid.innerHTML, new RegExp(`java <span class="mark" title="${off}">⚠\uFE0E</span></th>`));
  assert.doesNotMatch(els.grid.innerHTML, /rust <span class="mark"/);
  assert.match(els.skips.innerHTML, new RegExp(`<h2>Not built from main</h2>.*<th>java <span class="mark" title="${off}">⚠\uFE0E</span></th><td><a href="https://github.com/aws/mpl/commit/08efcff0+" target="_blank">mpl · k</a>`, "s"));
  // rust is the run's own checkout, so it is on main and has no row.
  assert.doesNotMatch(els.skips.innerHTML, /<th>rust/);
  // The run says which run and how old, without its commit, and the sections with nothing in them don't show.
  assert.doesNotMatch(els.dhead.innerHTML, /commit/);
  assert.doesNotMatch(els.skips.innerHTML, /Known bugs|Skipped for another reason|Not supported|None\./);
});

test("on one server, a known bug's skipped runs sit under the bug, named once, and the runs say nothing twice", async () => {
  const r = run([1, 1, 1]), bug = "kms-bug";
  r.decl.servers[0].bugs = [bug];
  r.decl.bugCatalog = { [bug]: { description: "The keyring accepts it." } };
  const kase = n => ({ c: "C", m: n, n, f: ["aws-kms-keyring"], why: { ["KNOWN BUG " + bug]: { rust: 1 } }, err: {}, r: [[0, 0, 0, 0, 1]] });
  r.results.cases.push(kase("s1"), kase("s2"));
  const { els, click } = await open({ main: r }, "?lib=MPL&run=&lang=rust");
  click({ "td[data-lib]": { lib: "MPL", lang: "rust", open: "feature", f: "aws-kms-keyring" } }, "TD");
  const pane = els.pane.innerHTML;
  assert.match(pane, /<h3>aws-kms-keyring on rust<\/h3>/);
  assert.match(pane, /<h4 id="runsHead">Runs<\/h4><div class="sub">1 passed · 2 skipped<\/div>/);
  assert.match(pane, /<div class="runwhy bug" title="The keyring accepts it.">known bug: kms-bug <small>· 2 tests<\/small><\/div>/);
  // The bug's name shows once; the top cell's tooltip names it too.
  assert.strictEqual(pane.replace(/title="[^"]*"/g, "").split(bug).length - 1, 1);
  assert.doesNotMatch(pane, /supported in|<span class="pill">rust<\/span>|skipped for a known bug:|No line data|It ran no library lines|Why tests were kept|Feature combinations/);
  assert.match(pane, /<div class="runcls">C · passed<\/div><div class="run" [^>]*><span class="label" title="m2">m2<\/span><\/div>/);
});

test("the library's Test servers cell opens every feature on its language, about that language first", async () => {
  const { els, click } = await open({ main: pairRun() }, "?lib=MPL&run=");
  click({ "td[data-lib]": { lib: "MPL", lang: "rust", open: "all" } }, "TD");
  assert.match(els.pane.innerHTML, /<h3>MPL on rust<\/h3>/);
  // rust's runs come first, failed before passed, and the other server's columns fold away.
  assert.match(els.pane.innerHTML, /<h4 id="runsHead">Runs<\/h4><div class="sub">1 passed · 1 failed<\/div>/);
  assert.match(els.pane.innerHTML, /data-reveal="0" data-labels="rust"[^>]*><span class="label" title="roundTrip">roundTrip<\/span><span class="pill bad">failed<\/span><span class="pill">passed<\/span><span class="why bad">boom<\/span>/);
  assert.match(els.pane.innerHTML, /<details class="pfold" ><summary data-fold="others">Other languages <small>· java<\/small>/);
  // A feature's cell opens that feature on rust.
  click({ "data-pick-f": { pickF: "aws-kms-keyring", pickS: "rust" } }, "TD", "pane");
  assert.match(els.pane.innerHTML, /<h3>aws-kms-keyring on rust<\/h3>/);
});

test("with no language picked, a pair's cell lists its runs, and a run opens in the tree", async () => {
  const { els, click } = await open({ main: pairRun() }, "?lib=MPL&run=");
  click({ "data-open": { open: "feature", feature: "aws-kms-keyring" } });
  assert.match(els.pane.innerHTML, /<td data-runs="pair" data-enc="java" data-dec="rust"><span class="cell v-pass"[^>]*>1 passed/);
  assert.doesNotMatch(els.pane.innerHTML, /id="runsHead"/);
  click({ "data-runs": { runs: "pair", enc: "rust", dec: "java" } }, "TD", "pane");
  assert.match(els.pane.innerHTML, /<h4 id="runsHead">Runs: rust encrypts, java decrypts · <a href="#" data-clear-runs="1">close<\/a><\/h4>/);
  assert.match(els.pane.innerHTML, /<span class="label" title="roundTrip">roundTrip<\/span><span class="pill bad">failed<\/span>/);
  assert.match(els.pane.innerHTML, /<span class="cell v-fail sel"/);
  click({ "data-reveal": { reveal: "0", labels: "rust,java" } }, "DIV", "pane");
  assert.match(els.pane.innerHTML, /<div class="test hit" data-case="0">/);
  assert.match(els.pane.innerHTML, /<li class="hit">rust encrypts, java decrypts: 1 failed<\/li>/);
});

test("a test that cites the spec gets a duvet chip and a link to the lines it ran, and Duvet annotation only keeps it", async () => {
  const ran = { test: "a.b.KmsTest#roundTrip java-v1->rust-v1", language: "rust", repository: "aws/aws-crypto-tools-rust", commit: "c".repeat(40),
    files: { "mpl/src/b.rs": [3], "mpl/src/a.rs": [7, 8, 9] } };
  const runs = { main: pairRun(), perTest: [ran], classes: { KmsTest: [{ method: "roundTrip", name: "", cites: ["spec/a.md#b"] }] } };
  const { els, click } = await open(runs, "?lib=MPL&run=&test=" + encodeURIComponent("a.b.KmsTest#roundTrip java-v1->rust-v1"));
  await wait();
  assert.match(els.pane.innerHTML, /<span class="label" title="roundTrip">roundTrip<\/span><span class="duvet-chip" title="A duvet test annotation in this test cites:\nspec\/a.md#b">duvet<\/span>/);
  assert.match(els.pane.innerHTML, /<div>Cites the spec: spec\/a.md#b<\/div>/);
  // The link opens the file it ran the most lines of, at its first line.
  assert.match(els.pane.innerHTML, /<a data-ran="0" data-code="mpl\/src\/a.rs" data-repo="aws\/aws-crypto-tools-rust" data-sha="c{40}" data-line="7" [^>]*>Lines it runs ↗<\/a>/);
  assert.match(els.pane.innerHTML, /1 case · 1 cite the spec/);
  // rust encrypting and java decrypting wrote no per-test coverage, so its run has no link.
  click({ "data-runs": { runs: "pair", enc: "rust", dec: "java" } }, "TD", "pane");
  assert.doesNotMatch(els.pane.innerHTML, /class="ran"|No line data/);
  els.onlyCited.onchange({ target: { checked: true } });
  assert.match(els.pane.innerHTML, /data-reveal="0"/);
});

test("with Duvet annotation only, a test that cites nothing is left out, and one with no per-test data has no link", async () => {
  const { els } = await open({ main: pairRun() }, "?lib=MPL&run=&test=" + encodeURIComponent("a.b.KmsTest#roundTrip java-v1->rust-v1"));
  await wait();
  assert.doesNotMatch(els.pane.innerHTML, /Lines it runs|No line data/);
  assert.doesNotMatch(els.pane.innerHTML, /duvet-chip/);
  els.onlyCited.onchange({ target: { checked: true } });
  assert.doesNotMatch(els.pane.innerHTML, /data-case="0"/);
});
