// Run with: node --test dashboard/duvet/index.test.js
// Runs the page's "a spec against main" section on its own, with the real checks.js as Checks, and then
// the whole page for its toggle.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const Checks = require("../checks.js");

const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
const section = html.split("// ---------- a spec against main ----------")[1].split("// ---------- the grid ----------")[0];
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

test("a spec with no report on main is not faded", () => {
  const got = specVersusMain(cell, { n:10, done:8 }, null);
  assert.strictEqual(got.sub, "not on main");
  assert.ok(!got.same);
});

// Runs the whole page with a stand-in GitHub that knows nothing, and stand-ins for the page's elements.
// query is the page's URL query. Returns the elements, for what the page drew in them.
async function open(query) {
  const read = f => fs.readFileSync(path.join(__dirname, f), "utf8");
  const inline = html.split("<script>")[1].split("</script>")[0];
  const fetch = async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => "" });
  const els = {};
  const node = () => ({ innerHTML: "", value: "", hidden: false, dataset: {}, style: { setProperty() {} },
    classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {} });
  const storage = () => { const m = new Map([["github-dashboard-token", "t"]]); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
  const doc = { getElementById: id => els[id] || (els[id] = node()), body: node(), querySelector: () => node() };
  const code = read("../test-servers/loader.js") + "\n" + read("../checks.js") + "\nconst Checks = window.Checks;\n"
    + read("../summaries/duvet.js") + "\n" + read("../summaries/tests.js") + "\n" + inline;
  new Function("window", "document", "fetch", "location", "localStorage", "sessionStorage", "history", "requestAnimationFrame", code)(
    { parent: { postMessage() {} }, postMessage() {} }, doc, fetch, { search: query, origin: "http://x" },
    storage(), storage(), { replaceState() {} }, f => setTimeout(f, 0));
  await new Promise(r => setTimeout(r, 50));
  return els;
}
const PR = "?run=" + encodeURIComponent("aws/aws-crypto-tools-rust#7");

test("on a PR, Duvet has the toggle with both buttons, and test reach turns the second off and says why", async () => {
  const duvet = await open(PR);
  assert.match(duvet.msg.innerHTML, /<button data-toggle="all" data-want="1">Everything on this PR<\/button><\/div>/);
  const reach = await open(PR + "&view=reach");
  assert.match(reach.msg.innerHTML, /<button class="off" disabled title="This PR&#39;s CI checked only its changed annotations">Everything on this PR<\/button><small>This PR&#39;s CI checked only its changed annotations<\/small>/);
});

test("on main, Duvet has no toggle", async () => {
  const els = await open("?run=");
  assert.doesNotMatch(els.msg.innerHTML, /all-toggle/);
});
