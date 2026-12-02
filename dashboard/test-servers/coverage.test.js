// Run with: node --test dashboard/test-servers/coverage.test.js
// Runs coverage.html with the real coverage summary, whose load is swapped for one that returns the
// coverage built here, stand-ins for the PR's checks and scope, and stand-ins for the page's elements.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const read = f => fs.readFileSync(path.join(__dirname, f), "utf8");
const inline = read("coverage.html").split("<script>")[1].split("</script>")[0];
const wait = () => new Promise(r => setTimeout(r, 50));

// The MPL's rust test server ran lines 1, 2 and 4 of mpl/src/k.rs and both lines of mpl/src/other.rs.
// The PR rust#7 changes line 3 of k.rs, which nothing ran.
const PR = "aws/aws-crypto-tools-rust#7";
const coverage = `
  const hits = lines => new Map(lines.map(n => [n, 1]));
  const hitsOf = { "mpl/src/k.rs": new Map([[1, 1], [2, 1], [3, 0], [4, 1]]), "mpl/src/other.rs": hits([1, 2]) };
  Checks.summaries.coverage.load = async (lib, source, take) => {
    const cov = { language: "rust", repository: "aws/aws-crypto-tools-rust", commit: "a".repeat(40), libPath: "mpl",
      server: new Map(Object.entries(hitsOf)), serverBranches: new Map(),
      local: { files: new Map(), branches: new Map(), artifacts: ["local-coverage-rust"], from: "u", at: "2026-12-01T00:00:00Z" },
      localMissing: [], pendingLocal: false };
    cov.files = Checks.summaries.coverage.mergeFiles(cov, "mpl");
    cov.changedFiles = source ? Checks.summaries.coverage.mergeFiles(cov, "mpl", [], new Map([["mpl/src/k.rs", new Set([3])]])) : null;
    const d = { lib, source, phase: "done", run: { url: "u", createdAt: "2026-12-01T00:00:00Z" }, servers: ["rust"], covs: [cov] };
    take(d);
    return d;
  };
  Checks.showCi = async () => {};
  Checks.scopeFor = async source => source ? new Set(["MPL|rust"]) : null;`;

async function open(query) {
  const fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => "a\nb\nc\nd" });
  const els = {};
  const el = id => els[id] || (els[id] = { innerHTML: "", value: "", hidden: false, dataset: {}, on: {}, style: { setProperty() {}, removeProperty() {} },
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }, addEventListener(type, f) { (this.on[type] ??= []).push(f); },
    querySelectorAll: () => [], getBoundingClientRect: () => ({ top: 0, left: 0 }), scrollIntoView() { this.scrolled = (this.scrolled || 0) + 1; } });
  const storage = () => { const m = new Map([["github-dashboard-token", "t"]]); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k), m }; };
  const session = storage();
  // The window's click listeners, and each query the page writes to the address bar.
  const winClicks = [], urls = [];
  const location = { search: query, origin: "http://x", hash: "" };
  const history = { replaceState: (s, t, url) => { urls.push(url); location.search = url.split("#")[0]; } };
  const code = read("loader.js") + "\n" + read("../checks.js") + "\nconst Checks = window.Checks;\n" + read("../summaries/coverage.js") + "\n" + coverage + "\n" + inline;
  new Function("window", "document", "fetch", "location", "localStorage", "sessionStorage", "history", "requestAnimationFrame", "addEventListener", "removeEventListener", code)(
    { parent: { postMessage() {} }, postMessage() {} }, { getElementById: el, body: el("body") }, fetch, location,
    storage(), session, history, f => setTimeout(f, 0), (type, f) => { if (type === "click") winClicks.push(f); }, () => {});
  await wait();
  // A click inside one of the page's elements, on a target whose closest(selector) is the attributes given
  // for the first key the selector names. The click then reaches the window, as in a browser.
  const click = (id, matches) => {
    const e = { target: { closest: s => {
      const hit = Object.entries(matches).find(([k]) => s.includes(k));
      return hit ? { dataset: hit[1] } : null;
    } } };
    els[id].on.click.forEach(f => f(e));
    winClicks.forEach(f => f(e));
  };
  return { els, click, session, urls };
}

const fileRows = html => [...html.matchAll(/data-file="([^"]+)"/g)].map(m => m[1]);

test("on a PR, the toggle switches between the PR's changed lines and every line of its coverage", async () => {
  const { els, click, session } = await open("?lib=MPL&lang=rust&run=" + encodeURIComponent(PR));
  assert.match(els.toggle.innerHTML, /<button data-toggle="all" data-want="" class="on">Only what this PR touches<\/button>/);
  assert.deepStrictEqual(fileRows(els.files.innerHTML), ["mpl/src/k.rs"]);
  assert.match(els.head.innerHTML, /0 of 1 changed lines/);
  assert.match(els.grid.innerHTML, /<span class="cell v-zero"[^>]*>0%/);

  // Everything counts all six lines of both files, and tags the file the PR changes.
  click("toggle", { '[data-toggle="all"]': { want: "1" } });
  await wait();
  assert.match(els.toggle.innerHTML, /data-want="1" class="on">Everything on this PR/);
  assert.equal(session.getItem("checksAll"), "1");
  assert.deepStrictEqual(fileRows(els.files.innerHTML).sort(), ["mpl/src/k.rs", "mpl/src/other.rs"]);
  assert.match(els.files.innerHTML, /k\.rs<span class="tag">changed in this PR<\/span>/);
  assert.doesNotMatch(els.files.innerHTML, /other\.rs<span class="tag">changed in this PR/);
  assert.match(els.head.innerHTML, /5 of 6 lines/);
  assert.doesNotMatch(els.head.innerHTML, /changed lines/);
  assert.match(els.grid.innerHTML, /<span class="cell v-part"[^>]*>83%/);

  // The code view of k.rs still marks the line the PR changed, and counts every line of the file.
  click("files", { "tr[data-file]": { file: "mpl/src/k.rs" } });
  await wait();
  assert.match(els.detail.innerHTML, /<tr class="c-miss chg" id="L3">/);
  assert.match(els.detail.innerHTML, /of 4 lines/);

  click("toggle", { '[data-toggle="all"]': { want: "" } });
  await wait();
  assert.deepStrictEqual(fileRows(els.files.innerHTML), ["mpl/src/k.rs"]);
  assert.match(els.detail.innerHTML, /of 1 changed lines/);
  assert.equal(session.getItem("checksAll"), null);
});

test("on main there is no toggle", async () => {
  const { els } = await open("?lib=MPL&lang=rust&run=");
  assert.equal(els.toggle.innerHTML, "");
  assert.deepStrictEqual(fileRows(els.files.innerHTML).sort(), ["mpl/src/k.rs", "mpl/src/other.rs"]);
});

test("a commons PR's coverage counts every line already, so its second button is off", async () => {
  const { els } = await open("?lib=MPL&lang=rust&run=" + encodeURIComponent("#5"));
  assert.match(els.toggle.innerHTML, /<button class="off" disabled[^>]*>Everything on this PR<\/button><small>This commons PR changes no library code/);
});

test("a link to a file and line opens that file's code at the line, marked, until the reader clicks", async () => {
  // other.rs is not a file the PR changes, so the link shows everything on the PR without saving that pick.
  const { els, click, session, urls } = await open("?lib=MPL&lang=rust&run=" + encodeURIComponent(PR) + "&file=mpl/src/other.rs&line=2");
  await wait();
  assert.match(els.toggle.innerHTML, /data-want="1" class="on">Everything on this PR/);
  assert.equal(session.getItem("checksAll"), null);
  assert.match(els.files.innerHTML, /<tr data-open data-file="mpl\/src\/other\.rs" class="on">/);
  assert.match(els.detail.innerHTML, /<tr class="c-srv sel" id="L2">/);
  assert.doesNotMatch(els.detail.innerHTML, /id="L1"[^>]*sel|sel" id="L1"/);
  assert.equal(els.L2.scrolled, 1);

  // A click on another file opens it with no mark, and takes the link out of the address bar.
  click("files", { "tr[data-file]": { file: "mpl/src/k.rs" } });
  await wait();
  assert.match(els.detail.innerHTML, /<tr class="c-miss chg" id="L3">/);
  assert.doesNotMatch(els.detail.innerHTML, / sel"/);
  assert.doesNotMatch(urls.at(-1), /file=|line=/);
  assert.match(urls.at(-1), /lib=MPL/);
});

test("a link to a file the coverage doesn't have says so in the code pane", async () => {
  const { els } = await open("?lib=MPL&lang=rust&run=&file=mpl/src/gone.rs&line=4");
  await wait();
  assert.match(els.detail.innerHTML, /mpl\/src\/gone\.rs is not in this coverage/);
});
