// Run with: node --test dashboard/duvet/index.test.js
// Runs the page's "a spec against the PR's parent" section on its own, with the real checks.js as Checks, and then
// the whole page for its toggle.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { settled } = require("../testing.js");
// The page open() opened last, which settle() waits on.
let last = {};
const settle = () => settled(last);
const Checks = require("../checks.js");

const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
const section = html.split("// ---------- a spec against the PR's parent ----------")[1].split("// ---------- the grid ----------")[0];
const specVersusMain = new Function("Checks", section + "\nreturn specVersusMain;")(Checks);

const cell = { state:"part", f:.8, text:"80%", title:"8 of 10 requirements done" };

test("a spec count equal to main's is faded and says so", () => {
  const got = specVersusMain(cell, { n:10, done:8 }, { n:10, done:8 });
  assert.strictEqual(got.same, true);
  assert.strictEqual(got.sub, "same as main");
});

test("a spec with more or fewer requirements done says by how many", () => {
  assert.strictEqual(specVersusMain(cell, { n:10, done:8 }, { n:10, done:6 }).sub, "+2 done");
  assert.strictEqual(specVersusMain(cell, { n:10, done:8 }, { n:10, done:9 }).sub, "−1 done");
  assert.ok(!specVersusMain(cell, { n:10, done:8 }, { n:10, done:6 }).same);
});

test("a spec with a different number of requirements says what main had", () => {
  const got = specVersusMain(cell, { n:10, done:8 }, { n:12, done:8 });
  assert.strictEqual(got.sub, "main: 8 of 12");
  assert.ok(!got.same);
});

test("a stacked PR's spec counts name the PR it is stacked on", () => {
  assert.strictEqual(specVersusMain(cell, { n:10, done:8 }, { n:10, done:8 }, "#179").sub, "same as #179");
  assert.strictEqual(specVersusMain(cell, { n:10, done:8 }, { n:12, done:8 }, "#179").sub, "#179: 8 of 12");
  assert.strictEqual(specVersusMain(cell, { n:10, done:8 }, null, "#179").sub, "not on #179");
});

test("a spec with no report on main is not faded", () => {
  const got = specVersusMain(cell, { n:10, done:8 }, null);
  assert.strictEqual(got.sub, "not on main");
  assert.ok(!got.same);
});

// Runs the whole page with a stand-in GitHub that knows nothing, and stand-ins for the page's elements.
// query is the page's URL query. Returns the elements, for what the page drew in them.
// columns, when given, are the Duvet summary's columns for every library, in place of what it reads.
// files, when given, maps a part of a GitHub API URL to the text it returns.
// change, when given, is what read.js reads for a PR's change; else the read never ends.
async function open(query, columns = null, files = {}, change = null) {
  const read = f => fs.readFileSync(path.join(__dirname, f), "utf8");
  const inline = html.split("<script>")[1].split("</script>")[0];
  const fetch = async url => {
    const hit = Object.entries(files).find(([part]) => url.includes(part));
    return hit ? { ok: true, status: 200, json: async () => JSON.parse(hit[1]), text: async () => hit[1] }
      : { ok: false, status: 404, json: async () => ({}), text: async () => "" };
  };
  const els = {};
  const node = () => ({ innerHTML: "", value: "", hidden: false, dataset: {}, on: {}, style: { setProperty() {} },
    classList: { add() {}, remove() {}, toggle() {} }, addEventListener(type, f) { (this.on[type] ??= []).push(f); } });
  const storage = () => { const m = new Map([["github-dashboard-token", "t"]]); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
  const doc = { getElementById: id => els[id] || (els[id] = node()), body: node(), querySelector: () => node() };
  els.body = doc.body;
  last = els;
  const stub = columns ? `Checks.summaries.duvet.load = (lib, source, tell) => tell({ lib, source, loading: false, error: null, prs: [], columns: ${JSON.stringify(columns)} });` : "";
  const code = read("../test-servers/loader.js") + "\n" + read("../checks.js") + "\nconst Checks = window.Checks;\n"
    + read("../summaries/duvet.js") + "\n" + read("../summaries/tests.js") + "\n" + read("../summaries/fuzz.js") + "\n" + read("../code/tree.js") + "\n"
    + ["links", "read", "kinds", "problems", "things", "cases", "ask", "view", "panel"].map(f => read(`../change/${f}.js`)).join("\n")
    // change.test.js tests read.js on a stand-in GitHub; here it answers change, or never.
    + `\nwindow.ChangeRead = { ...window.ChangeRead, read: async () => (${change ? JSON.stringify(change) : "new Promise(() => {})"}) };`
    + "\nconst { ChangePanel } = window;\n" + stub + "\n" + inline;
  new Function("window", "document", "fetch", "location", "localStorage", "sessionStorage", "history", "requestAnimationFrame", code)(
    { parent: { postMessage() {} }, postMessage() {} }, doc, fetch, { search: query, origin: "http://x" },
    storage(), storage(), { replaceState() {} }, f => setTimeout(f, 0));
  await settle();
  return els;
}
const PR = "?run=" + encodeURIComponent("aws/aws-crypto-tools-rust#7");

test("on a PR, Duvet has the toggle with both buttons, and test reach turns the second off and says why", async () => {
  const duvet = await open(PR);
  assert.match(duvet.msg.innerHTML, /<button data-toggle="all" data-want="1">All code<\/button><\/div>/);
  const reach = await open(PR + "&view=reach");
  assert.match(reach.msg.innerHTML, /<button class="off" disabled title="This PR&#39;s CI checked only its changed annotations">All code<\/button><small>This PR&#39;s CI checked only its changed annotations<\/small>/);
});

test("on main, Duvet has no toggle", async () => {
  const els = await open("?run=");
  assert.doesNotMatch(els.msg.innerHTML, /all-toggle/);
});

// The MPL's rust duvet report with one spec, whose section ondecrypt has two requirements.
const SPEC = "framework/aws-kms/aws-kms-keyring.md";
const COLUMNS = [{ key: "rust", label: "rust", langs: ["rust"], repo: "aws/aws-crypto-tools-rust", dir: "mpl", state: "done", reach: null,
  ref: "r", run: "u", specs: { [SPEC]: { title: "AWS KMS Keyring", reqs: [
    { sec: "ondecrypt", lvl: "MUST", q: "The keyring MUST fail.", ann: [["C", "mpl/src/k.rs", 3, ""]] },
    { sec: "ondecrypt", lvl: "MUST", q: "It MUST call [KMS](kms.md) Decrypt.", ann: [] }] } } }];
const AT = "?run=&lib=MPL&lang=rust&spec=" + encodeURIComponent(SPEC + "#ondecrypt");

test("?spec= with a quote opens the spec and the requirement, and marks it", async () => {
  const els = await open(AT + "&quote=" + encodeURIComponent("It MUST call KMS Decrypt."), COLUMNS);
  assert.match(els.detail.innerHTML, /<h2>AWS KMS Keyring <small>2 requirements<\/small><\/h2>/);
  assert.match(els.detail.innerHTML, /<tr class="rrow opened hit" data-row="[^"]*It MUST call/);
  assert.match(els.detail.innerHTML, /<tr class="open">/);
  // A click anywhere drops the mark.
  els.body.on.click.forEach(f => f({ target: { closest: () => null } }));
  assert.doesNotMatch(els.detail.innerHTML, /hit/);
});

test("on a PR, an open requirement shows the change's view of its rule first, and on main it doesn't", async () => {
  const pr = { repo: "aws/aws-crypto-tools-rust", n: 7, title: "t", url: "u", state: "open", draft: false, mergeableState: "clean", base: "main", head: "h", sha: "s",
    defaultBranch: "main", waitsOn: null, findings: [], ci: { failed: [], running: 0, total: 1 }, wait: { done: true, waiting: 0, never: "" },
    files: [{ path: "mpl/src/k.rs", status: "modified", patch: "@@ -3,1 +3,1 @@\n-a\n+b" }] };
  const change = { source: "aws/aws-crypto-tools-rust#7", prs: [pr], stale: [], runs: {}, sources: [], fuzz: {}, coverage: {},
    codebases: [{ ...COLUMNS[0], key: "MPL|rust", lib: "MPL", from: "pr" }] };
  const q = "&quote=" + encodeURIComponent("The keyring MUST fail.");
  const els = await open(AT.replace("?run=", PR) + q, COLUMNS, {}, change);
  await settle();
  assert.match(els.detail.innerHTML, /<div class="change-panel"><div class="dim change-panel-head">In the change aws\/aws-crypto-tools-rust#7<\/div><div class="thing">/);
  assert.match(els.detail.innerHTML, /MUST spec requirement in framework\/aws-kms\/aws-kms-keyring\.md#ondecrypt/);
  const main = await open(AT + q, COLUMNS, {}, change);
  assert.doesNotMatch(main.detail.innerHTML, /change-panel/);
});

test("?spec= without a quote marks the section's row", async () => {
  const els = await open(AT, COLUMNS);
  assert.match(els.detail.innerHTML, /<tr class="secrow hit"><th>ondecrypt<\/th>/);
  assert.doesNotMatch(els.detail.innerHTML, /rrow[^"]*hit/);
});

test("?spec= for a spec the library has no report of says so in one line", async () => {
  const els = await open("?run=&lib=MPL&lang=rust&spec=" + encodeURIComponent("framework/gone.md#x"), COLUMNS);
  assert.match(els.msg.innerHTML, /^<div class="note">MPL has no duvet report of framework\/gone.md#x.<\/div>/);
});

// The same report with a reach report: two tests cite the first requirement, one of which misses its
// code, and one test cites the second.
const finding = (quote, state, test, line) => ({ state, tests: [test],
  requirement: { target: "spec/" + SPEC + "#ondecrypt", quote },
  test_annotation: { repository: "aws/aws-crypto-tools-commons", commit: "c1", path: "mpl/T.java", line, end: line },
  implementations: [{ path: "mpl/src/k.rs", line: 3, region: [4, 6] }] });
const REACH = [{ ...COLUMNS[0], reach: { state: "done", mode: "all", repository: "aws/aws-crypto-tools-rust", commit: "r1", findings: [
  finding("It MUST call [KMS](kms.md) Decrypt.", "ok", "T#calls", 20),
  finding("The keyring MUST fail.", "ok", "T#fails", 10),
  finding("The keyring MUST fail.", "never-reaches", "T#failsAgain", 14)] } }];

test("test reach has a row per requirement, the ones not reached first, and no links in the rows", async () => {
  const els = await open("?run=&view=reach&lib=MPL&lang=rust", REACH);
  const h = els.lists.innerHTML;
  assert.match(h, /<h2>Requirements <small>2<\/small><\/h2>/);
  assert.match(h, /<tr><th>Result<\/th><th>Requirement<\/th><\/tr>/);
  const rows = [...h.matchAll(/<tr class="rreq" data-rreq="[^"]*">([\s\S]*?)<\/tr>/g)].map(m => m[1]);
  assert.strictEqual(rows.length, 2);
  assert.match(rows[0], /1 of 2 reached[\s\S]*The keyring MUST fail\.<\/div><div class="dim">ondecrypt<\/div>/);
  assert.match(rows[1], /reached[\s\S]*It MUST call KMS Decrypt\./);
  assert.doesNotMatch(h, /<a |rtests/);
});

// The test file the reach findings cite: the two tests of "The keyring MUST fail.", at lines 10 and 14.
const JAVA = Array(22).fill("");
JAVA.splice(9, 8,
  "  //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt", "  //= type=test", "  //# The keyring MUST fail.", "  void fails() { run(); }",
  "  //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt", "  //= type=test", "  //# The keyring MUST fail.", "  void failsAgain() { skip(); }");
// RUST, the code file, is further down.
const reachFiles = () => ({ "repos/aws/aws-crypto-tools-rust/contents/mpl/src/k.rs?ref=r1": RUST.join("\n"),
  "repos/aws/aws-crypto-tools-commons/contents/mpl/T.java?ref=c1": JAVA.join("\n") });
// Opens the first requirement of the reach list; returns the page's elements and the list right after the click.
async function openFirst(files) {
  const els = await open("?run=&view=reach&lib=MPL&lang=rust", REACH, files);
  const key = els.lists.innerHTML.match(/data-rreq="([^"]*)"/)[1].replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  const click = () => els.body.on.click.forEach(f => f({ target: { closest: sel => sel === "[data-rreq]" ? { dataset: { rreq: key } } : null } }));
  click();
  return { els, first: els.lists.innerHTML, click };
}

test("an open requirement shows its code once, with the lines to reach marked, then each test, worst first", async () => {
  const { els, first, click } = await openFirst(reachFiles());
  // While the files are read, each snippet is one loading line.
  assert.strictEqual(first.match(/snip-wait one/g).length, 3);
  await settle();
  const h = els.lists.innerHTML;
  assert.match(h, /<tr class="rreq opened"/);
  // Both tests cite the same implementation annotation, so its code shows once, before the tests.
  assert.strictEqual(h.match(/class="kind k-C"/g).length, 1);
  const order = [...h.matchAll(/k\.rs:3<\/code>|<code>T#failsAgain<\/code>|<code>T#fails<\/code>/g)].map(m => m[0]);
  assert.deepStrictEqual(order, ["k.rs:3</code>", "<code>T#failsAgain</code>", "<code>T#fails</code>"]);
  assert.match(h, /<span class="cell v-fail"[^>]*>not reached<\/span><\/td><td><code>T#failsAgain<\/code>/);
  const [code, again, fails] = h.split(/<div class="snip">/).slice(1);
  const lines = s => [...s.matchAll(/<tr( class="mark"[^>]*)?><td class="ln">(\d+)<\/td>/g)].map(m => (m[1] ? "*" : "") + m[2]);
  assert.deepStrictEqual(lines(code), ["2", "3", "*4", "*5", "*6"]);
  assert.deepStrictEqual(lines(again), ["14", "15", "16", "17"]);
  assert.deepStrictEqual(lines(fails), ["10", "11", "12", "13"]);
  assert.match(code, /<a data-code="mpl\/src\/k.rs" data-repo="aws\/aws-crypto-tools-rust" data-sha="r1" data-line="2" data-end="6">open<\/a>/);
  assert.match(again, /<a data-code="mpl\/T.java" data-repo="aws\/aws-crypto-tools-commons" data-sha="c1" data-line="14" data-end="17">open<\/a>/);
  assert.doesNotMatch(h, /github\.com/);
  // A second click closes it.
  click();
  assert.doesNotMatch(els.lists.innerHTML, /rtests/);
});

test("a snippet whose file can't be read is its link and the error, in one line", async () => {
  const { els } = await openFirst({});
  await settle();
  assert.match(els.lists.innerHTML, /<div class="msg bad"><a data-code="mpl\/src\/k.rs" data-repo="aws\/aws-crypto-tools-rust" data-sha="r1" data-line="3" data-end="3"><code>k.rs:3<\/code><\/a> couldn't be read: not found on GitHub/);
});

// The page's "code snippets" section on its own, with the page's own plain and letterOnly.
const helper = name => html.match(new RegExp(`^const ${name} = .*$`, "m"))[0];
const snippets = html.split("// ---------- code snippets ----------")[1].split("// ---------- code snippets: reading ----------")[0];
const { snippetRange, blocksOf, cites } = new Function(`${helper("plain")}\n${helper("letterOnly")}\n${snippets}\nreturn { snippetRange, blocksOf, cites };`)();

// A file in the shape the MPL's rust code has: an annotation inside a function, over a call that spans
// lines, and two annotations stacked over one line.
const RUST = [
  "fn on_decrypt() {",                                                   // 1
  "    //= aws-encryption-sdk-specification/framework/aws-kms/aws-kms-keyring.md#ondecrypt", // 2
  "    //# The keyring MUST fail.",                                      // 3
  "    let e = decrypt(",                                                // 4
  "        \"a ) string\",",                                             // 5
  "    )?;",                                                             // 6
  "    more();",                                                         // 7
  "    //= aws-encryption-sdk-specification/framework/aws-kms/aws-kms-keyring.md#ondecrypt", // 8
  "    //= type=implication",                                            // 9
  "    //# It MUST call",                                                // 10
  "    //# KMS Decrypt.",                                                // 11
  "    //= aws-encryption-sdk-specification/framework/aws-kms/aws-kms-keyring.md#onencrypt", // 12
  "    //# Something else.",                                             // 13
  "    if ok {",                                                         // 14
  "        go();",                                                       // 15
  "    }",                                                               // 16
  "}",                                                                  // 17
];

test("a snippet is the annotation and the statement under it, from any line of the annotation", () => {
  const want = { start: 2, blockEnd: 3, code: 4, end: 6, more: false };
  assert.deepStrictEqual(snippetRange(RUST, 2), want);
  assert.deepStrictEqual(snippetRange(RUST, 3), want);
});

test("annotations stacked over the code are skipped, and a block runs to its closing brace", () => {
  assert.deepStrictEqual(snippetRange(RUST, 8), { start: 8, blockEnd: 11, code: 14, end: 16, more: false });
});

test("the code under an annotation may start after blank lines and an empty comment line", () => {
  const lines = ["//= a.md#s", "//# q", "//", "", "// why: a comment", "run();", "next();"];
  assert.deepStrictEqual(snippetRange(lines, 1), { start: 1, blockEnd: 2, code: 5, end: 6, more: false });
});

test("a snippet stops before the brace that closes the block around it, and at its line limit", () => {
  const lines = ["fn f() {", "    //= a.md#s", "    //# q", "}"];
  assert.deepStrictEqual(snippetRange(lines, 2), { start: 2, blockEnd: 3, code: 4, end: 3, more: false });
  const long = ["//= a.md#s", "//# q", "fn f() {", ...Array(20).fill("    x();"), "}"];
  const got = snippetRange(long, 1);
  assert.deepStrictEqual([got.code, got.end, got.more], [3, 12, true]);
  assert.strictEqual(snippetRange(long, 99), null);
});

test("a generated file names each annotation's test class, and an annotation cites a requirement by section and quote", () => {
  const gen = ["// Generated by test-server-common/tools/duvet_test_annotations.py from a", "// test-server dry run.", "",
    "// KeyringContract#failsOnBadKey", "//= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt", "//= type=test", "//# The keyring MUST fail."];
  const [b] = blocksOf(gen);
  assert.deepStrictEqual([b.line, b.cls, b.target], [5, "KeyringContract", "spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt"]);
  assert.ok(cites(b, { sec: "ondecrypt", q: "The keyring MUST fail." }));
  assert.ok(!cites(b, { sec: "onencrypt", q: "The keyring MUST fail." }));
  assert.ok(cites(blocksOf(RUST)[1], { sec: "ondecrypt", q: "It MUST call [KMS](kms.md) Decrypt." }));
});

// The rust report next to a java one that has the same spec but no annotation on the open requirement.
const TWO = [{ ...COLUMNS[0], specs: { [SPEC]: { title: "AWS KMS Keyring", reqs: [
  { sec: "ondecrypt", lvl: "MUST", q: "The keyring MUST fail.", ann: [["C", "src/k.rs", 3, ""]] }] } } },
{ ...COLUMNS[0], key: "java-native", label: "java-native", langs: ["java-native"], repo: "aws/aws-crypto-tools-java",
  specs: { [SPEC]: { title: "AWS KMS Keyring", reqs: [{ sec: "ondecrypt", lvl: "MUST", q: "The keyring MUST fail.", ann: [] }] } } }];
const FILE = { "repos/aws/aws-crypto-tools-rust/contents/mpl/src/k.rs?ref=r": RUST.join("\n") };
const QUOTE = "&quote=" + encodeURIComponent("The keyring MUST fail.");

test("an open requirement shows each annotation's code, with a code pane link and a GitHub link", async () => {
  const els = await open(AT + QUOTE, TWO, FILE);
  await settle();
  const h = els.detail.innerHTML;
  assert.match(h, /<span class="kind k-C">code<\/span><code class="dim" title="mpl\/src\/k.rs">k.rs:2<\/code>/);
  const rows = [...h.matchAll(/<td class="ln">(\d+)<\/td>/g)].map(m => +m[1]);
  assert.deepStrictEqual(rows, [2, 3, 4, 5, 6]);
  assert.match(h, /<a data-code="mpl\/src\/k.rs" data-repo="aws\/aws-crypto-tools-rust" data-sha="r" data-line="2" data-end="6">open<\/a>/);
  assert.match(h, /href="https:\/\/github.com\/aws\/aws-crypto-tools-rust\/blob\/r\/mpl\/src\/k.rs#L2-L6" target="_blank">GitHub ↗<\/a>/);
  // With rust picked, only rust shows, with no heading or quote the row above already has, and a link
  // opens every language.
  assert.doesNotMatch(h, /java-native: not annotated/);
  assert.doesNotMatch(h, /<h4>|class="quote"/);
  assert.match(h, /Every language ⤢/);
});

test("with the Language box empty, every language with a report shows, and one with no annotation says so", async () => {
  const els = await open("?run=&lib=MPL&spec=" + encodeURIComponent(SPEC + "#ondecrypt") + QUOTE, TWO, FILE);
  await settle();
  const h = els.detail.innerHTML;
  assert.match(h, /<h4>rust <span class="st part">code or test only<\/span><\/h4>/);
  assert.match(h, /<div class="msg">java-native: not annotated<\/div>/);
  assert.doesNotMatch(h, /Every language/);
});

test("a file that can't be read says so under its annotation", async () => {
  const els = await open(AT + QUOTE, TWO);
  await settle();
  assert.match(els.detail.innerHTML, /<span class="kind k-C">code<\/span><code class="dim" title="src\/k.rs">k.rs:3<\/code><\/div><div class="msg bad">Couldn&#39;t read it: not found on GitHub /);
});

// The page's "Duvet test reach: an open requirement" pure part, with the snippet section it uses.
const reachPart = html.split("// ---------- Duvet test reach: an open requirement ----------")[1].split("// The snippet at line n of a file")[0];
const { reachParts, reachRange } = new Function(`${helper("plain")}\n${helper("letterOnly")}\n${helper("RANK")}\n${snippets}\n${reachPart}\nreturn { reachParts, reachRange };`)();

test("an open requirement's parts: each implementation once in the order named, and the tests worst first", () => {
  const impl = (path, line) => ({ path, line, region: [line + 1, line + 1] });
  const fs = [{ state: "ok", implementations: [impl("a.rs", 3)] }, { state: "not-run", implementations: [impl("a.rs", 3), impl("b.rs", 9)] },
    { state: "never-reaches", implementations: [impl("b.rs", 9)] }, { state: "ok", implementations: [] }];
  const { code, tests } = reachParts(fs);
  assert.deepStrictEqual(code.map(i => i.path + ":" + i.line), ["a.rs:3", "b.rs:9"]);
  assert.deepStrictEqual(tests, [fs[2], fs[1], fs[0], fs[3]]);
});

test("an implementation's snippet runs on to the end of the lines a test must reach, up to its line limit", () => {
  const lines = ["//= a.md#s", "//# q", "a();", "b();", "c();", ...Array(20).fill("d();")];
  assert.deepStrictEqual(reachRange(lines, 1, null), { start: 1, blockEnd: 2, code: 3, end: 3, more: false });
  assert.deepStrictEqual(reachRange(lines, 1, [3, 5]), { start: 1, blockEnd: 2, code: 3, end: 5, more: false });
  assert.deepStrictEqual(reachRange(lines, 1, [3, 20]), { start: 1, blockEnd: 2, code: 3, end: 12, more: true });
  assert.strictEqual(reachRange(lines, 99, [3, 5]), null);
});
