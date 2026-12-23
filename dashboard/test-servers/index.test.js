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

// change, when given, is what read.js reads for a PR's change; else the read never ends.
async function open(runs, query, change = null) {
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
  const code = read("loader.js") + "\n" + read("../checks.js") + "\nconst Checks = window.Checks;\n" + read("../summaries/tests.js") + "\n"
    + read("../summaries/duvet.js") + "\n" + read("../summaries/fuzz.js") + "\n"
    + ["links", "read", "kinds", "problems", "things", "cases", "ask", "view", "panel"].map(f => read(`../change/${f}.js`)).join("\n")
    // change.test.js tests read.js on a stand-in GitHub; here it answers change, or never.
    + `\nwindow.ChangeRead = { ...window.ChangeRead, read: async () => (${change ? JSON.stringify(change) : "new Promise(() => {})"}) };`
    + "\nconst { ChangePanel } = window;\n" + load + "\n" + inline;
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
  assert.match(els.pane.innerHTML, /<div class="test hit open" data-case="1" data-row="t1">/);
  // Its box has nothing else to say, so it says its one result.
  assert.match(els.pane.innerHTML, /<div class="testinfo"><div><span class="hit">rust: passed<\/span><\/div><\/div>/);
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

test("on one server, the tests show problems first, a chip each, and a known bug's box names the bug", async () => {
  const r = run([1, 1, 1]), bug = "kms-bug";
  r.decl.servers[0].bugs = [bug];
  r.decl.bugCatalog = { [bug]: { description: "The keyring accepts it." } };
  const kase = n => ({ c: "C", m: n, n, f: ["aws-kms-keyring"], why: { ["KNOWN BUG " + bug]: { rust: 1 } }, err: {}, r: [[0, 0, 0, 0, 1]] });
  r.results.cases.push(kase("s1"), kase("s2"));
  const { els, click } = await open({ main: r }, "?lib=MPL&run=&lang=rust");
  // The known bug's cell names the bug, which Kiro opens as its tab.
  assert.match(els.skips.innerHTML, /<td data-reason="KNOWN BUG kms-bug" data-bug="kms-bug" data-rs="rust">/);
  click({ "td[data-lib]": { lib: "MPL", lang: "rust", open: "feature", f: "aws-kms-keyring" } }, "TD");
  const pane = els.pane.innerHTML;
  // The title, the feature's one cell, which a click does nothing on, and the tests.
  assert.match(pane, /<h3>aws-kms-keyring on rust<\/h3><table class="grid"><tbody><tr><td ><span class="cell v-warn"[^>]*>1 passed<small>1 known bug<\/small>/);
  assert.match(pane, /<div class="sect"><span>Not tied to a spec requirement<\/span><span class="warn">2 tests with a known bug<\/span><\/div>/);
  assert.deepStrictEqual([...pane.matchAll(/title="C · (\w+)">\w+<\/span><span class="pill st-(\w+)">/g)].map(m => m[1] + " " + m[2]), ["s1 bug", "s2 bug", "m2 pass"]);
  // No language squares, no runs list, no folds of other servers' columns.
  assert.doesNotMatch(pane, /langhead|runsHead|Every server|Feature combinations|Runs once|Required per server|feature-gate/);
  click({ "data-case": { case: "3", row: "t3" } }, "DIV", "pane");
  assert.match(els.pane.innerHTML, /<div class="testinfo"><div class="bug" title="The keyring accepts it.">Known bug: kms-bug<\/div><\/div>/);
  // A second click closes it.
  click({ "data-case": { case: "3", row: "t3" } }, "DIV", "pane");
  assert.doesNotMatch(els.pane.innerHTML, /testinfo/);
});

test("on a PR, an opened test shows the change's view of it first, and on main it doesn't", async () => {
  const r = run([1, 1, 1]);
  const kase = { c: "C", m: "s1", n: "s1", f: ["aws-kms-keyring"], why: {}, err: { rust: "boom" }, r: [[0, 1, 0, 0, 0]] };
  r.results.cases.push(kase);
  const pr = { repo: "aws/aws-crypto-tools-rust", n: 7, title: "t", url: "u", state: "open", draft: false, mergeableState: "clean", base: "main", head: "h", sha: "s",
    defaultBranch: "main", waitsOn: null, findings: [], ci: { failed: [], running: 0, total: 1 }, wait: { done: true, waiting: 0, never: "" }, files: [] };
  const change = { source: "aws/aws-crypto-tools-rust#7", prs: [pr], stale: [], codebases: [], sources: [], fuzz: {}, coverage: {},
    runs: { MPL: { state: "done", url: "u", repo: "aws/aws-crypto-tools-commons", sha: "c", langs: ["rust"], bugCatalog: {}, servers: [], cases: [{ c: "C", n: "s1", r: [[0, 1, 0, 0, 0]], why: {}, err: { rust: "boom" } }] } } };
  const { els, click } = await open({ main: r, pr: r }, "?lib=MPL&lang=rust&run=" + encodeURIComponent("aws/aws-crypto-tools-rust#7"), change);
  await wait();
  click({ "td[data-lib]": { lib: "MPL", lang: "rust", open: "feature", f: "aws-kms-keyring" } }, "TD");
  assert.doesNotMatch(els.pane.innerHTML, /change-panel/);
  click({ "data-case": { case: "3", row: "t3" } }, "DIV", "pane");
  assert.match(els.pane.innerHTML, /<div class="change-panel"><div class="dim change-panel-head">In the change aws\/aws-crypto-tools-rust#7<\/div><div class="thing">/);
  assert.match(els.pane.innerHTML, /<h2>C: s1<\/h2>/);
  const main = await open({ main: r }, "?lib=MPL&lang=rust&run=", change);
  main.click({ "td[data-lib]": { lib: "MPL", lang: "rust", open: "feature", f: "aws-kms-keyring" } }, "TD");
  main.click({ "data-case": { case: "3", row: "t3" } }, "DIV", "pane");
  assert.doesNotMatch(main.els.pane.innerHTML, /change-panel/);
});

test("the library's Test servers cell opens every feature on its language, about that language first", async () => {
  const { els, click } = await open({ main: pairRun() }, "?lib=MPL&run=");
  click({ "td[data-lib]": { lib: "MPL", lang: "rust", open: "all" } }, "TD");
  assert.match(els.pane.innerHTML, /<h3>MPL on rust<\/h3>/);
  // rust's tests with rust's result, and the other server's columns folded away.
  assert.match(els.pane.innerHTML, /<span class="label" title="KmsTest · roundTrip">roundTrip<\/span><span class="pill st-fail">failed<\/span>/);
  assert.match(els.pane.innerHTML, /<details class="pfold" ><summary data-fold="others">Other languages <small>· java<\/small>/);
  // Its box says each pair's result, and the failure.
  click({ "data-case": { case: "0", row: "t0" } }, "DIV", "pane");
  assert.match(els.pane.innerHTML, /<div class="testinfo"><div><span>java→rust: passed<\/span> · <span>rust→java: failed<\/span><\/div><pre>boom<\/pre><\/div>/);
  // A feature's cell opens that feature on rust.
  click({ "data-pick-f": { pickF: "aws-kms-keyring", pickS: "rust" } }, "TD", "pane");
  assert.match(els.pane.innerHTML, /<h3>aws-kms-keyring on rust<\/h3>/);
});

test("with no language picked, a pair's cell lists its runs under the pairs, and a second click closes them", async () => {
  const { els, click } = await open({ main: pairRun() }, "?lib=MPL&run=");
  click({ "data-open": { open: "feature", feature: "aws-kms-keyring" } });
  assert.match(els.pane.innerHTML, /<td data-runs="pair" data-enc="java" data-dec="rust"><span class="cell v-pass"[^>]*>1 passed/);
  assert.doesNotMatch(els.pane.innerHTML, /id="runsHead"/);
  click({ "data-runs": { runs: "pair", enc: "rust", dec: "java" } }, "TD", "pane");
  assert.match(els.pane.innerHTML, /<\/table><\/div><div class="runs" id="runsHead"><div class="runs-head"><span>rust encrypts, java decrypts: 1 failed<\/span><button class="x" data-clear-runs="1" title="Close">×<\/button><\/div><div class="test" data-case="0" data-row="r0"><span class="label" title="KmsTest · roundTrip">roundTrip<\/span><span class="pill st-fail">failed<\/span>/);
  assert.match(els.pane.innerHTML, /<span class="cell v-fail sel"/);
  // The tests below have the servers' names once, and a square per server on each line.
  assert.match(els.pane.innerHTML, /<div class="test langhead"><span class="label"><\/span><span class="dots"><span class="slot">java<\/span><span class="slot">rust<\/span><\/span>/);
  assert.match(els.pane.innerHTML, /<span class="dot d-fail" title="java: failed"><\/span>/);
  click({ "data-runs": { runs: "pair", enc: "rust", dec: "java" } }, "TD", "pane");
  assert.doesNotMatch(els.pane.innerHTML, /runsHead/);
});

test("a test that cites the spec gets a duvet chip and a link to the lines it ran, and Duvet annotation only keeps it", async () => {
  const ran = { test: "a.b.KmsTest#roundTrip java-v1->rust-v1", language: "rust", repository: "aws/aws-crypto-tools-rust", commit: "c".repeat(40),
    files: { "mpl/src/b.rs": [3], "mpl/src/a.rs": [7, 8, 9] } };
  const runs = { main: pairRun(), perTest: [ran], classes: { KmsTest: [{ method: "roundTrip", name: "", cites: ["spec/framework/k.md#ondecrypt"],
    quotes: { "spec/framework/k.md#ondecrypt": "- The keyring MUST [fail](x.md)." } }] } };
  const { els, click } = await open(runs, "?lib=MPL&run=&test=" + encodeURIComponent("a.b.KmsTest#roundTrip java-v1->rust-v1"));
  await wait();
  // The test sits under the section it cites, and its box quotes the rule with a link to it on the Duvet page.
  assert.match(els.pane.innerHTML, /<div class="sect"><span>OnDecrypt<\/span>/);
  assert.match(els.pane.innerHTML, /<div class="rule"><span title="The keyring MUST fail.">The keyring MUST fail.<\/span><a class="duvet-link" href="..\/duvet\/\?run=&amp;lib=MPL&amp;lang=&amp;spec=spec%2Fframework%2Fk.md%23ondecrypt&amp;quote=The\+keyring\+MUST\+fail." /);
  // The link opens the file it ran the most lines of, at its first line.
  assert.match(els.pane.innerHTML, /<a data-ran="0" data-code="mpl\/src\/a.rs" data-repo="aws\/aws-crypto-tools-rust" data-sha="c{40}" data-line="7" [^>]*>Lines it runs ↗<\/a>/);
  // In a pair's runs, which aren't grouped by section, the test gets the duvet chip. rust encrypting and
  // java decrypting wrote no per-test coverage, so its run has no link.
  click({ "data-runs": { runs: "pair", enc: "rust", dec: "java" } }, "TD", "pane");
  assert.match(els.pane.innerHTML, /data-row="r0"><span class="label" [^>]*>roundTrip<\/span><span class="duvet-chip" title="A duvet test annotation in this test cites:\nspec\/framework\/k.md#ondecrypt">duvet<\/span><span class="pill st-fail">failed<\/span><span class="ran"><\/span>/);
  assert.doesNotMatch(els.pane.innerHTML, /No line data/);
  els.onlyCited.onchange({ target: { checked: true } });
  assert.match(els.pane.innerHTML, /data-row="r0"/);
});

test("with Duvet annotation only, a test that cites nothing is left out, and one with no per-test data has no link", async () => {
  const { els } = await open({ main: pairRun() }, "?lib=MPL&run=&test=" + encodeURIComponent("a.b.KmsTest#roundTrip java-v1->rust-v1"));
  await wait();
  assert.doesNotMatch(els.pane.innerHTML, /Lines it runs|No line data/);
  assert.doesNotMatch(els.pane.innerHTML, /duvet-chip/);
  els.onlyCited.onchange({ target: { checked: true } });
  assert.doesNotMatch(els.pane.innerHTML, /data-case="0"/);
  assert.match(els.pane.innerHTML, /<div class="note">No tests.<\/div>/);
});

test("gh asks again with the kept answer's ETag and keeps it on a 304, and asks once about one commit", async () => {
  const sent = [];
  const fetch = async (url, { headers }) => {
    sent.push([url.replace("https://api.github.com/", ""), headers["If-None-Match"] || ""]);
    if (headers["If-None-Match"] === 'W/"1"') return new Response(null, { status: 304 });
    return new Response('{"n":1}', { status: 200, headers: { etag: 'W/"1"', "content-type": "application/json" } });
  };
  // IndexedDB in memory, enough for loader.js's cacheGet and cachePut.
  const store = new Map();
  const later = f => setTimeout(f, 0);
  const indexedDB = { open() {
    const req = {}, db = { createObjectStore() {}, transaction() {
      const t = {};
      t.objectStore = () => ({ get(k) { const q = {}; later(() => { q.result = store.get(k); q.onsuccess(); }); return q; },
        put(v, k) { store.set(k, v); later(() => t.oncomplete && t.oncomplete()); } });
      return t;
    } };
    later(() => { req.result = db; req.onsuccess(); });
    return req;
  } };
  const L = new Function("fetch", "indexedDB", "localStorage", read("loader.js") + "\nreturn { ghJson, ghRaw };")(fetch, indexedDB, { getItem: () => "t" });
  const settle = () => new Promise(r => setTimeout(r, 10));
  assert.deepStrictEqual(await L.ghJson("repos/a/b/pulls/1"), { n: 1 });
  await settle();
  assert.deepStrictEqual(await L.ghJson("repos/a/b/pulls/1"), { n: 1 });
  const sha = "c".repeat(40);
  assert.strictEqual(await L.ghRaw("a/b", "f.json", sha), '{"n":1}');
  await settle();
  assert.strictEqual(await L.ghRaw("a/b", "f.json", sha), '{"n":1}');
  assert.deepStrictEqual(sent, [["repos/a/b/pulls/1", ""], ["repos/a/b/pulls/1", 'W/"1"'], [`repos/a/b/contents/f.json?ref=${sha}`, ""]]);
});

test("a run's test server reports come from one list of the name, shared by every run, and a run it leaves out reads its own", async () => {
  const sent = [];
  const art = (id, run, name = "mpl-test-server-reports") => ({ id, name, expired: false, created_at: `2026-12-0${id % 9 + 1}T00:00:00Z`, workflow_run: { id: run } });
  const named = Array.from({ length: 100 }, (_, i) => art(100 + i, 1000 + i));
  const fetch = async url => {
    const path = url.replace("https://api.github.com/", "");
    sent.push(path);
    const body = path.includes("artifacts?name=") ? { artifacts: named } : { artifacts: [art(7, 7), art(8, 7, "other")] };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  };
  const indexedDB = { open() { const req = {}; setTimeout(() => { req.error = new Error("no db"); req.onerror && req.onerror(); }, 0); return req; } };
  const L = new Function("fetch", "indexedDB", "localStorage", read("loader.js") + "\nreturn { reportArtifacts };")(fetch, indexedDB, { getItem: () => "t" });
  assert.deepStrictEqual((await L.reportArtifacts("a/b", 1003, "mpl")).map(a => a.id), [103]);
  assert.deepStrictEqual((await L.reportArtifacts("a/b", 1050, "mpl")).map(a => a.id), [150]);
  // Run 7 is older than the newest 100, so it reads its own list.
  assert.deepStrictEqual((await L.reportArtifacts("a/b", 7, "mpl")).map(a => a.id), [7]);
  assert.deepStrictEqual(sent, ["repos/a/b/actions/artifacts?name=mpl-test-server-reports&per_page=100", "repos/a/b/actions/runs/7/artifacts?per_page=100"]);
});

test("two pages in Kiro that want one report at once read it once, and a page whose read stops leaves the other to read it", async () => {
  const ctReads = new Map();
  const loader = () => new Function("window", "fetch", "indexedDB", "localStorage", read("loader.js") + "\nreturn { readOnce };")({ ctReads }, null, null, { getItem: () => "" });
  const side = loader(), page = loader();
  let reads = 0;
  const report = async () => { reads++; await new Promise(r => setTimeout(r, 20)); return "parsed"; };
  assert.deepStrictEqual(await Promise.all([side.readOnce("k", report), page.readOnce("k", report)]), ["parsed", "parsed"]);
  assert.strictEqual(reads, 1);
  // The page stops partway, so its read fails; the side bar then reads the report itself.
  const stopped = page.readOnce("j", async () => { await new Promise(r => setTimeout(r, 10)); throw new Error("The read was stopped."); });
  const kept = side.readOnce("j", report);
  await assert.rejects(stopped, /stopped/);
  assert.strictEqual(await kept, "parsed");
  assert.strictEqual(ctReads.size, 0);
});

test("a read GitHub answers 404 off a page is not found by its status, not by its words", async () => {
  const fetch = async () => new Response("Not Found", { status: 404 });
  const indexedDB = { open() { const req = {}; setTimeout(() => { req.error = new Error("no db"); req.onerror && req.onerror(); }, 0); return req; } };
  const L = new Function("fetch", "indexedDB", "localStorage", read("loader.js") + "\nreturn { ghJson };")(fetch, indexedDB, { getItem: () => "t" });
  const e = await L.ghJson("repos/a/b/contents/x.json").then(() => null, x => x);
  assert.strictEqual(e.status, 404);
  assert.ok(require("../checks.js").notFound(e));
  assert.ok(!require("../checks.js").notFound(new Error("GitHub 404 for x")), "words alone aren't a 404");
});

test("a contract exception's skip message is kept whole, in either spelling", () => {
  const { reasonOf } = new Function("fetch", "indexedDB", "localStorage", read("loader.js") + "\nreturn { reasonOf };")(null, null, { getItem: () => "" });
  const why = "the multi keyring's children already include a plaintext data key, so the shared test's materials can't be built: " + "x".repeat(120);
  assert.strictEqual(reasonOf(`keyring contract exception: ${why}`), `keyring contract exception: ${why}`);
  assert.strictEqual(reasonOf(`CONTRACT EXCEPTION: ${why}`), `CONTRACT EXCEPTION: ${why}`);
});

test("when main's newest finished run failed, the last passing run says so, with a link to the one that failed", async () => {
  const run = (id, conclusion, sha) => ({ id, conclusion, head_sha: sha, html_url: `https://github.com/r/${id}`, created_at: "", head_branch: "main", name: "n" });
  const indexedDB = { open() { const req = {}; setTimeout(() => { req.error = new Error("no db"); req.onerror && req.onerror(); }, 0); return req; } };
  const L = (green, newest) => new Function("fetch", "indexedDB", "localStorage", read("loader.js") + "\nreturn { latestGreenRun };")(
    async url => new Response(JSON.stringify({ workflow_runs: [/status=success/.test(url) ? green : newest] }), { status: 200, headers: { "content-type": "application/json" } }),
    indexedDB, { getItem: () => "t" });
  const older = await L(run(1, "success", "a".repeat(40)), run(2, "failure", "b".repeat(40))).latestGreenRun("mpl");
  assert.deepStrictEqual(older.newer, { url: "https://github.com/r/2", conclusion: "failure", sha: "bbbbbbb" });
  const same = await L(run(1, "success", "a".repeat(40)), run(1, "success", "a".repeat(40))).latestGreenRun("mpl");
  assert.strictEqual(same.newer, undefined);
});
