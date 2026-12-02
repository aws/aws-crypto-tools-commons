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
    };`;
  const code = read("loader.js") + "\n" + read("../checks.js") + "\nconst Checks = window.Checks;\n" + read("../summaries/tests.js") + "\n" + load + "\n" + inline;
  new Function("window", "document", "fetch", "location", "localStorage", "sessionStorage", "history", "requestAnimationFrame", code)(
    { parent: { postMessage() {} }, postMessage() {} }, { getElementById: el }, fetch, { search: query, origin: "http://x" },
    storage(), storage(), { replaceState() {} }, f => setTimeout(f, 0));
  await wait();
  // A click on an element with the given attributes: closest finds it for a selector that names one.
  const click = matches => els.grid.on.click.forEach(f => f({ target: { closest: s => {
    const hit = Object.entries(matches).find(([k]) => s.includes(k));
    return hit ? { tagName: "TH", dataset: hit[1] } : null;
  } } }));
  return { els, click };
}

const featureRows = html => [...html.matchAll(/data-feature="([^"]+)"/g)].map(m => m[1]);

test("on a PR, only the features whose result differs from main's show, and a fold row stands for the rest", async () => {
  const { els, click } = await open({ main: run([1, 1, 1]), pr: run([1, 1, 0]) }, "?lib=MPL&run=" + encodeURIComponent(PR));
  assert.deepStrictEqual(featureRows(els.grid.innerHTML), ["aws-kms-keyring"]);
  assert.match(els.grid.innerHTML, /data-f="aws-kms-keyring"><span class="cell v-fail"[^>]*>1 failed<small>main: all good<\/small><\/span>/);
  assert.match(els.grid.innerHTML, /<th class="hidden-rows d1" colspan="2" data-toggle="all"><div class="fit">▸ 2 features same as main<\/div><\/th>/);
  assert.match(els.grid.innerHTML, /<button data-toggle="all" data-want="" class="on">Only what this PR touches<\/button>/);

  // A click on the fold row shows every feature, the same ones faded, and turns on the toggle's second button.
  click({ "data-toggle": {} });
  assert.deepStrictEqual(featureRows(els.grid.innerHTML), ["core (no feature needed)", "raw-aes-keyring", "aws-kms-keyring"]);
  assert.match(els.grid.innerHTML, /<span class="cell v-pass same"[^>]*>1 passed<small>same as main<\/small>/);
  assert.match(els.grid.innerHTML, /<button data-toggle="all" data-want="1" class="on">Everything on this PR<\/button>/);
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
