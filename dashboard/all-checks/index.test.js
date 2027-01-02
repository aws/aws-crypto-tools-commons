// Run with: node --test dashboard/all-checks/index.test.js
// Runs index.html with stand-in summaries, a stand-in GitHub and stand-ins for the page's elements.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const C = require("../checks.js");
const { settled } = require("../testing.js");
// The page open() opened last, which settle() waits on.
let last = {};
const settle = () => settled(last);

const na = { state: "na", text: "—" };
const read = f => fs.readFileSync(path.join(__dirname, f), "utf8");
const html = read("index.html");
const inline = html.split("<script>")[1].split("</script>")[0];
// The stand-in summaries replace ../summaries/*.js: every language gets the cells given here, and "no check" for
// the rest, as a real summary answers every row it fills once it has read.
// Each load the page starts goes in window.loads as "summary library source".
const SUMMARY_STUB = cells => `for (const id of ${JSON.stringify(C.SUMMARIES)}) Checks.summaries[id] = {
  load: async (lib, source) => { (window.loads ??= []).push(id + " " + lib + " " + source); return { ready: true }; },
  cells: (data, lang) => ({ ...${JSON.stringify(Object.fromEntries(C.ROWS.map(r => [r.id, { state: "none", text: "" }])))}, ...(${JSON.stringify(cells)}[lang] || {}) }) };`;

// extra is JavaScript that runs just before the page's own script, like stand-ins for Compare.
async function open(cells, query = "", replies = {}, extra = "") {
  const posted = [];
  const fetch = async url => {
    const reply = replies[url.replace("https://api.github.com/", "")];
    return { ok: reply !== undefined, status: reply === undefined ? 404 : 200, json: async () => structuredClone(reply), text: async () => JSON.stringify(reply) || "" };
  };
  const els = {};
  const el = id => els[id] || (els[id] = { innerHTML: "", value: "", dataset: {}, on: {}, addEventListener(type, f) { (this.on[type] ??= []).push(f); } });
  last = els;
  const storage = () => { const m = new Map([["github-dashboard-token", "t"]]); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
  const win = { parent: null, postMessage: () => {} };
  win.parent = { postMessage: msg => posted.push(msg) };
  // In Kiro the dashboard's top page has ?ct-kiro=1; here the page is that top page.
  if (/ct-kiro=1/.test(query)) win.location = { search: "?ct-kiro=1" };
  // checks.js puts its names on window, which is a plain object here.
  const code = read("../test-servers/loader.js") + "\n" + read("../checks.js") + "\nconst Checks = window.Checks;\n" + SUMMARY_STUB(cells)
    + "\n" + read("../code/tree.js") + "\n" + read("../code/pane.js")
    + "\n" + read("../conformance/suggest.js") + "\nconst Suggest = window.Suggest;\n"
    + "\n" + read("side.js") + "\nconst Side = window.Side;\n"
    + read("../components/compare.js") + "\nconst Compare = window.Compare;\n"
    + ["links", "read", "kinds", "problems", "things", "cases", "ask", "view"].map(f => read(`../change/${f}.js`)).join("\n")
    // change.test.js tests ../change/read.js on a stand-in GitHub. Here read never answers, so the page shows that
    // it is reading the change above the grid, and the side column waits for a click.
    + "\nwindow.ChangeRead = { ...window.ChangeRead, read: () => new Promise(() => {}), prsOf: () => new Promise(() => {}) };"
    + "\nconst { ChangeLinks, ChangeRead, ChangeProblems, ChangeThings, ChangeView } = window;\n" + extra + "\n" + inline;
  new Function("window", "document", "fetch", "location", "localStorage", "sessionStorage", "history", "requestAnimationFrame", code)(
    win, { getElementById: el }, fetch, { search: query, origin: "http://x" }, storage(), storage(), { replaceState() {} }, f => setTimeout(f, 0));
  await settle();
  // A click on an element that has the attributes given for the selector it is asked about.
  const click = (matches) => els.body.on.click.forEach(f => f({ target: { closest: s => {
    const hit = Object.entries(matches).find(([k]) => s.includes(k));
    return hit ? { tagName: hit[1].tagName || "TD", dataset: hit[1] } : null;
  } } }));
  return { els, posted, click, win };
}

test("the grid shows each summary's cell, and no row for a check that applies to none of a library's languages", async () => {
  const { els } = await open({ rust: { tests: { state: "pass", text: "1,294 passed" }, proofs: { state: "part", f: 0.07, text: "7%" } },
    java: { tests: { state: "fail", text: "3 failed" }, proofs: na } }, "?lib=MPL");
  const body = els.body.innerHTML;
  assert.match(body, /<span class="cell v-pass">1,294 passed<\/span>/);
  assert.match(body, /<span class="cell v-fail">3 failed<\/span>/);
  assert.match(body, />Proofs</);
  // A row whose cells are shares says what of; one that counts says nothing.
  assert.match(body, /data-row="mutants" data-share="caught"/);
  assert.match(body, /data-row="tests">/);
  const s3 = await open({ go: { tests: { state: "pass", text: "9 passed" }, proofs: na } }, "?lib=S3EC");
  assert.doesNotMatch(s3.els.body.innerHTML, />Proofs</);
});

test("a click on a cell opens that check's page for its library and language", async () => {
  const { posted, click } = await open({ rust: { lines: { state: "part", f: 0.5, text: "50%" } } }, "?lib=MPL");
  click({ "td[data-lib]": { open: "line-coverage", lib: "MPL", lang: "rust" } });
  assert.deepStrictEqual(posted, [{ type: "open-check", section: "line-coverage", params: { lib: "MPL", lang: "rust" } }]);
});

test("a click on a language's column head shows only that language, and a second click shows them all", async () => {
  const { els, click } = await open({ rust: { tests: { state: "pass", text: "9 passed" } }, java: { tests: { state: "pass", text: "8 passed" } } }, "?lib=MPL");
  assert.match(els.body.innerHTML, />java(<span class="score">[^<]*<\/span>)?<\/th>/);
  click({ "data-pick-lang": { pickLang: "rust", tagName: "TH" } });
  await settle();
  assert.doesNotMatch(els.body.innerHTML, />java(<span class="score">[^<]*<\/span>)?<\/th>/);
  assert.match(els.body.innerHTML, /<th data-pick-lang="" class="on" title="Show every language">rust<span class="score">1 of 1 pass<\/span><\/th>/);
  click({ "data-pick-lang": { pickLang: "", tagName: "TH" } });
  await settle();
  assert.match(els.body.innerHTML, />java(<span class="score">[^<]*<\/span>)?<\/th>/);
});

test("a PR's side column waits for a click, and its grid shows only the code the PR changes", async () => {
  const sha = "a".repeat(40);
  const { els } = await open({ rust: { lines: { state: "part", f: 0.5, text: "50%" } }, java: { lines: { state: "part", f: 0.5, text: "50%" } } }, "?lib=MPL&run=" + encodeURIComponent("aws/aws-crypto-tools-rust#7"), {
    "repos/aws/aws-crypto-tools-rust/pulls/7": { html_url: "https://github.com/x/pull/7", title: "feat: k", head: { sha, ref: "k" }, base: { ref: "main" },
      body: "", state: "open", draft: true, user: { login: "lucmcdon" }, updated_at: "2026-12-01T00:00:00Z", changed_files: 1, additions: 2, deletions: 0 },
    "repos/aws/aws-crypto-tools-rust/pulls/7/files?per_page=100&page=1": [{ filename: "mpl/src/k.rs" }],
    [`repos/aws/aws-crypto-tools-rust/commits/${sha}/check-runs?per_page=100&page=1`]: { check_runs: [
      { id: 1, name: "Build", status: "completed", conclusion: "failure" }, { id: 2, name: "Lint", status: "completed", conclusion: "success" }] },
  });
  await settle();
  // The change view above the grid says what fails; the column beside it stays empty until a thing is clicked.
  assert.strictEqual(els.side.innerHTML, '<p class="dim side-hint">Click a problem, a spec requirement, a test or a file to see everything about it here.</p>');
  // The PR changes only mpl/, so only the MPL's rust code shows, though java has a cell too.
  assert.deepStrictEqual([...els.body.innerHTML.matchAll(/data-pick-lang="[^"]*"[^>]*>([^<]+)<\/th>/g)].map(m => m[1]), ["rust"]);
  assert.match(els.from.innerHTML, /aws-crypto-tools-rust#7<\/a>/);
});

test("a PR's page has the toggle, and its second button shows the checks the PR doesn't touch", async () => {
  const sha = "a".repeat(40);
  const R = "repos/aws/aws-crypto-tools-rust";
  // The PR changes the MPL, and its CI ran the ESDK's tests too: the ESDK's block shows only the checks
  // that run every library together.
  const { els, click } = await open({}, "?lib=&lang=rust&run=" + encodeURIComponent("aws/aws-crypto-tools-rust#7"), {
    [`${R}/pulls/7`]: { html_url: "u", title: "t", head: { sha, ref: "k" }, base: { ref: "main" },
      body: "", state: "open", user: { login: "l" }, changed_files: 1, additions: 1, deletions: 0 },
    [`${R}/pulls/7/files?per_page=100&page=1`]: [{ filename: "mpl/src/k.rs" }],
    [`${R}/actions/runs?head_sha=${sha}&per_page=100&page=1`]: { workflow_runs: [{ id: 1 }] },
    [`${R}/actions/runs/1/artifacts?per_page=100&page=1`]: { artifacts: [{ name: "local-coverage-esdk", created_at: "2026-12-01T00:00:00Z" }] },
  });
  await settle();
  const rows = () => [...els.body.innerHTML.matchAll(/<th[^>]*data-open="([^"]+)" data-lib="ESDK"/g)].map(m => m[1]);
  assert.match(els.body.innerHTML, /^(?:<div class="note"><i class="spin"><\/i>Reading the change…<\/div>)?<div class="all-toggle"><button data-toggle="all" data-want="" class="on">/);
  assert.deepStrictEqual(rows(), ["test-servers", "fuzz"]);
  assert.match(els.body.innerHTML, /hidden-rows/);
  click({ "data-toggle": { want: "1" } });
  await settle();
  assert.match(els.body.innerHTML, /data-want="1" class="on">All code/);
  assert.ok(rows().length > 2);
  assert.doesNotMatch(els.body.innerHTML, /hidden-rows/);
  click({ "data-toggle": { want: "" } });
  await settle();
  assert.deepStrictEqual(rows(), ["test-servers", "fuzz"]);
});

test("a PR's parent, components and CI are read while its scope still is", async () => {
  // The scope never comes, so only what the page starts before it is asked.
  const { win } = await open({}, "?lib=MPL&run=" + encodeURIComponent("aws/aws-crypto-tools-rust#8"), {}, `
    window.asked = [];
    Checks.prScope = () => new Promise(() => {});
    for (const f of ["parentOf", "ciWaitFor"]) Checks[f] = async () => { window.asked.push(f); return null; };
    Compare.componentsOf = async () => { window.asked.push("componentsOf"); return []; };`);
  await settle();
  assert.deepStrictEqual(win.asked.sort(), ["ciWaitFor", "componentsOf", "parentOf"]);
});

test("in Kiro, the page shares the extension's read of the change instead of reading it again", async () => {
  const { els, win } = await open({}, "?lib=MPL&run=" + encodeURIComponent("aws/aws-crypto-tools-rust#8"), {}, `
    window.ctChangeRead = (step, partial) => { window.shared = (window.shared || 0) + 1; step("Reading the CI runs…"); return new Promise(() => {}); };`);
  await settle();
  assert.strictEqual(win.shared, 1);
  assert.match(els.body.innerHTML, /Reading the CI runs…/);
});

test("while a PR's CI workflow waits in its queue, empty cells say CI running", async () => {
  const sha = "b".repeat(40);
  const R = "repos/aws/aws-crypto-tools-rust";
  const { els } = await open({ rust: { duvet: { state: "none", text: "", title: "not set up" } } }, "?lib=MPL&lang=rust&run=" + encodeURIComponent("aws/aws-crypto-tools-rust#210"), {
    [`${R}/pulls/210`]: { html_url: "u", title: "t", head: { sha, ref: "k" }, base: { ref: "main" }, body: "", state: "open", user: { login: "l" } },
    [`${R}/pulls/210/files?per_page=100&page=1`]: [{ filename: "mpl/src/k.rs" }],
    [`${R}/commits/${sha}/check-runs?per_page=100&page=1`]: { check_runs: [{ id: 1, name: "Coverage report", status: "completed", conclusion: "success" }] },
    [`${R}/actions/runs?head_sha=${sha}&per_page=100&page=1`]: { workflow_runs: [
      { id: 1, name: "Library Rust Coverage Report", status: "completed" }, { id: 2, name: "CI", status: "queued" }] },
    [`${R}/actions/runs/1/artifacts?per_page=100&page=1`]: { artifacts: [] },
    [`${R}/actions/runs/2/artifacts?per_page=100&page=1`]: { artifacts: [] },
  });
  await settle();
  assert.doesNotMatch(els.side.innerHTML, /Nothing fails/);
  assert.match(els.body.innerHTML, /<span class="cell v-ci"[^>]*>CI running</);
  assert.doesNotMatch(els.body.innerHTML, /not set up/);
});

test("a PR's grid draws its cells as they arrive, with every row of its scope, and folds the quiet rows only once every cell is read", async () => {
  const sha = "a".repeat(40);
  const replies = {
    "repos/aws/aws-crypto-tools-rust/pulls/7": { html_url: "https://github.com/x/pull/7", title: "feat: k", head: { sha, ref: "k" }, base: { ref: "main" },
      body: "", state: "open", user: { login: "l" } },
    "repos/aws/aws-crypto-tools-rust/pulls/7/files?per_page=100&page=1": [{ filename: "mpl/src/k.rs" }] };
  const { els } = await open({ rust: { lines: { state: "part", f: 0.5, text: "50%" }, tests: { state: "load", text: "" } } }, "?lib=MPL&run=" + encodeURIComponent("aws/aws-crypto-tools-rust#7"), replies);
  const rows = h => (h.match(/<th class="d\d"/g) || []).length;
  // The cell that has arrived shows while another still reads, and so do the rows that will fold away.
  assert.match(els.body.innerHTML, /data-reading="1"[^>]*><i class="spin"><\/i>Reading the checks: \d+ of \d+ read/);
  assert.match(els.body.innerHTML, /<table[\s\S]*50%/);
  const done = await open({ rust: { lines: { state: "part", f: 0.5, text: "50%" } } }, "?lib=MPL&run=" + encodeURIComponent("aws/aws-crypto-tools-rust#7"), replies);
  assert.match(done.els.body.innerHTML, /<table/);
  assert.doesNotMatch(done.els.body.innerHTML, /data-reading/);
  assert.ok(rows(els.body.innerHTML) > rows(done.els.body.innerHTML), `${rows(els.body.innerHTML)} rows while reading, ${rows(done.els.body.innerHTML)} once read`);
  // A summary that has drawn its cells but is still reading counts as reading too.
  const slow = await open({ rust: { lines: { state: "part", f: 0.5, text: "50%" } } }, "?lib=MPL&run=" + encodeURIComponent("aws/aws-crypto-tools-rust#7"), replies,
    "Checks.summaries.coverage.load = (lib, source, put) => { put({ ready: true }); return new Promise(() => {}); };");
  assert.match(slow.els.body.innerHTML, /Reading the checks/);
});

test("on main there is no toggle", async () => {
  const { els } = await open({}, "?lib=MPL&run=");
  assert.doesNotMatch(els.body.innerHTML, /all-toggle/);
});

test("a commons PR about a component shows that component's block and one line for what is the same", async () => {
  const sha = "c".repeat(40), C = "repos/aws/aws-crypto-tools-commons", R = "repos/aws/aws-crypto-tools-rust";
  const pr = (n, more) => ({ html_url: `https://github.com/x/pull/${n}`, title: `pr ${n}`, head: { sha, ref: `b${n}` }, base: { ref: "main" },
    body: "", state: "open", user: { login: "l" }, ...more });
  // Compare's answers for the PR: a K keyring block with new tests on go and rust, and mutants with no reason on go.
  const extra = `
    const cell = (state, text, sub = "") => ({ state, text, sub });
    Compare.componentsOf = async () => [{ id: "k", name: "K keyring" }];
    Compare.load = async () => ({});
    Compare.summaryOf = () => ({ comp: { id: "k", name: "K keyring" },
      impls: [{ lib: "MPL", lang: "go" }, { lib: "MPL", lang: "rust" }],
      rows: [{ id: "tests", label: "Test servers", page: "test-servers", lines: 2, cells: [cell("warn", "+114 passed", "+3 known bugs"), cell("pass", "+120 passed")] },
        { id: "noReason", label: "No reason yet", page: "mutation", depth: 1, params: { reason: "No reason yet" }, cells: [cell("fail", "5"), cell("pass", "0")] }],
      added: [{ impl: { lib: "MPL", lang: "go" }, n: 114 }, { impl: { lib: "MPL", lang: "rust" }, n: 120 }],
      noReason: [{ impl: { lib: "MPL", lang: "go" }, n: 5 }],
      others: { MPL: { same: true, n: 1211, langs: ["go", "rust"] } } });`;
  const { els, posted, win, click } = await open({}, "?lib=&lang=&run=%235", {
    [`${C}/pulls/5`]: pr(5, { base: { ref: "lucmcdon/old" }, body: "```\nTest-Server-Override: aws/aws-crypto-tools-rust#7, aws/aws-crypto-tools-rust#8\n```\n" }),
    [`${C}/pulls/5/files?per_page=100&page=1`]: [{ filename: "mpl/test-server/config/feature-set.json" }],
    [`${R}/pulls/7`]: pr(7),
    [`${R}/pulls/7/files?per_page=100&page=1`]: [{ filename: "mpl/src/k.rs" }],
    [`${R}/pulls/8`]: pr(8, { state: "closed", merged_at: "2026-12-15T00:00:00Z" }),
    "repos/aws/aws-crypto-tools-commons": { default_branch: "main" },
    [`${C}/pulls?head=aws:lucmcdon%2Fold&state=open&per_page=5`]: [],
    [`${C}/commits/${sha}/check-runs?per_page=100&page=1`]: { check_runs: [] },
    [`${R}/commits/${sha}/check-runs?per_page=100&page=1`]: { check_runs: [] },
  }, extra);
  await settle();
  const body = els.body.innerHTML;
  // The block is named after the component, and a click on its name picks no library.
  assert.match(body, /<th class="group" colspan="3">K keyring<\/th>/);
  assert.match(body, /<span class="cell v-warn"[^>]*>\+114 passed<small>\+3 known bugs<\/small>/);
  // The MPL's own test server row is the block's, and its other checks don't differ.
  assert.doesNotMatch(body, /data-pick-lib="MPL"/);
  assert.match(body, /data-toggle="all" title="Show every check, on all the code"><div class="fit">▸ Same as main: the 1,211 other MPL tests on every server<\/div>/);
  // A cell opens its check's page for its implementation, and No reason yet opens that reason.
  const td = { open: "mutation", lib: "K keyring", implLib: "MPL", lang: "go", reason: "No reason yet" };
  els.body.on.click.forEach(f => f({ target: { closest: s => s.includes("td[data-lib]") ? { tagName: "TD", dataset: td } : null } }));
  assert.deepStrictEqual(posted.at(-1), { type: "open-check", section: "mutation", params: { lib: "MPL", lang: "go", reason: "No reason yet" } });
  // A commons PR's Changed in this PR reads only the checks it shows: its test servers, fuzz and duvet test
  // reach, and the parent's test servers and fuzz to compare with. All code reads the rest.
  assert.deepStrictEqual([...new Set(win.loads)].sort(), ["duvet MPL #5", "fuzz MPL ", "fuzz MPL #5", "tests MPL ", "tests MPL #5"]);
  click({ "data-toggle": { want: "1" } });
  await settle();
  assert.ok(win.loads.includes("mutation MPL #5") && win.loads.includes("mutation MPL "));
});

test("a cell whose numbers may be another PR's run says whose, and while the change is read says it is finding out", async () => {
  const sha = "c".repeat(40), C = "repos/aws/aws-crypto-tools-commons";
  const pr = { html_url: "https://github.com/x/pull/5", title: "pr 5", head: { sha, ref: "b5" }, base: { ref: "main" }, body: "", state: "open", user: { login: "l" } };
  const replies = { [`${C}/pulls/5`]: pr, [`${C}/pulls/5/files?per_page=100&page=1`]: [{ filename: "mpl/test-server/config/feature-set.json" }],
    "repos/aws/aws-crypto-tools-commons": { default_branch: "main" }, [`${C}/commits/${sha}/check-runs?per_page=100&page=1`]: { check_runs: [] } };
  const stub = `
    Compare.componentsOf = async () => [{ id: "k", name: "K keyring" }];
    Compare.load = async () => ({});
    Compare.summaryOf = () => ({ comp: { id: "k", name: "K keyring" }, impls: [{ lib: "MPL", lang: "rust" }],
      rows: [{ id: "mutants", label: "Mutation testing", page: "mutation", run: true, cells: [{ state: "pass", text: "100%" }] }], added: [], noReason: [], others: {} });`;
  // While the change is read, the cell doesn't say 100% alone.
  const reading = await open({}, "?lib=&lang=&run=%235", replies, stub);
  await settle();
  assert.doesNotMatch(reading.els.body.innerHTML, /which PR&#39;s run this is/);
  // A row says what its percent is a share of, for Kiro's side bar.
  assert.match(reading.els.body.innerHTML, /data-row="mutants" data-share="caught"/);
  // Once it is read, the cell names the PR whose run built rust, and Kiro reads it from data-run.
  const links = { runs: { MPL: { built: { rust: { pr: "aws/aws-crypto-tools-rust#7" } }, from: { rust: "rust#7" } } },
    unmeasured: [{ kind: "unbuilt", pr: "aws/aws-crypto-tools-rust#8", lang: "rust", langs: ["rust"] }] };
  const read = await open({}, "?lib=&lang=&run=%235", replies, stub + `
    ChangeRead.read = async () => ({}); ChangeLinks.build = () => (${JSON.stringify(links)}); ChangeProblems.problemsOf = () => [];
    ChangeThings.changeOf = () => ({}); ChangeView.changeHtml = (m, o) => o.grid;`);
  await settle();
  assert.match(read.els.body.innerHTML, /data-run="rust#7"/);
  assert.match(read.els.body.innerHTML, /100%<small class="run">rust#7's run<\/small>/);
  assert.doesNotMatch(read.els.body.innerHTML, /which PR's run this is/);
});

test("in Kiro, All checks is the change's first line, a link to the change's tab, and the grid, not a copy of the change", async () => {
  const stub = `ChangeRead.read = async () => ({}); ChangeLinks.build = () => ({ source: "#5", runs: {} }); ChangeProblems.problemsOf = () => [];
    ChangeThings.changeOf = () => ({ verdict: { ready: false, text: "Not ready: 2 things to fix" }, top: [], groups: [{ id: "merge", name: "To fix", lines: [{ text: "a conflict" }] }], old: [], folds: [] });`;
  const kiro = await open({}, "?lib=&lang=&run=%235&ct-kiro=1", {}, stub);
  await settle();
  assert.match(kiro.els.body.innerHTML, /^<div class="verdict not">✗ Not ready: 2 things to fix <a data-thing="change\|#5">Open the change<\/a><\/div>/);
  assert.doesNotMatch(kiro.els.body.innerHTML, /a conflict/);
  // On the web the page is the change, with its lines.
  const web = await open({}, "?lib=&lang=&run=%235", {}, stub);
  await settle();
  assert.match(web.els.body.innerHTML, /a conflict/);
});

test("a cell that couldn't be read says why on the page, with a Try again button", async () => {
  const { els } = await open({ rust: { tests: { state: "err", text: "couldn't read", title: "GitHub 401 for repos/x", error: "GitHub 401 for repos/x" } } }, "?lib=MPL");
  assert.match(els.body.innerHTML, /<span class="cell v-err"[^>]*>couldn&#39;t read<small>GitHub sign-in expired: sign in again<\/small><button class="btn retry" data-retry=""/);
});

test("a change that couldn't be read says why above the grid, with a Try again button", async () => {
  const sha = "a".repeat(40);
  const R = "repos/aws/aws-crypto-tools-rust";
  const reset = new Date(); reset.setHours(16, 11, 0, 0);
  // The change's read fails the way readError fails it for a used-up rate limit.
  const fail = `ChangeRead.read = () => Promise.reject(new Error(Checks.readWhy({ status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "${reset.getTime() / 1000}" } })));`;
  const { els } = await open({ rust: { lines: { state: "part", f: 0.5, text: "50%" } }, java: { lines: { state: "part", f: 0.5, text: "50%" } } }, "?lib=MPL&run=" + encodeURIComponent("aws/aws-crypto-tools-rust#7"), {
    [`${R}/pulls/7`]: { html_url: "u", title: "t", head: { sha, ref: "k" }, base: { ref: "main" },
      body: "", state: "open", user: { login: "l" }, changed_files: 1, additions: 1, deletions: 0 },
    [`${R}/pulls/7/files?per_page=100&page=1`]: [{ filename: "mpl/src/k.rs" }],
  }, fail);
  await settle();
  assert.match(els.body.innerHTML, /^<div class="note">Couldn&#39;t read the change: GitHub&#39;s rate limit ran out; it resets at 4:11 PM <button class="btn retry" data-retry=""[^>]*>Try again<\/button><\/div>/);
});
