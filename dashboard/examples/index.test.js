// Run with: node --test dashboard/examples/index.test.js
// Runs the Examples page with a stand-in summary and stand-ins for the page's elements, and checks its
// matrix: a row per keyring, a column per language, ✓ that opens the example or ✗, and on a PR the
// keyrings it adds first.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const read = f => fs.readFileSync(path.join(__dirname, f), "utf8");
const inline = read("index.html").split("<script>")[1].split("</script>")[0];
const KEYRINGS = [{ feature: "raw-aes", name: "Raw AES keyring" }, { feature: "aws-kms", name: "AWS KMS keyring" }];

// What the summary gives for the MPL: rust has a Raw AES keyring example only. added is what the PR turns on.
const mplData = (source, added) => {
  const col = (lang, found, extra = {}) => ({ lang, repo: "aws/aws-crypto-tools-rust", ref: "c".repeat(40), place: { folders: ["esdk/examples"] },
    found, added, error: null, ...extra });
  const none = { "raw-aes": [], "aws-kms": [] };
  const cols = Object.fromEntries(["go", "java", "java-native", "net", "python", "rust-dafny"].map(l => [l, col(l, none, { added: source ? [] : undefined })]));
  cols.rust = col("rust", { "raw-aes": ["esdk/examples/raw_aes_keyring.rs"], "aws-kms": [] });
  return { lib: "MPL", source, state: "done", keyrings: KEYRINGS, cols };
};

async function open(query, data) {
  const els = {};
  const node = () => ({ innerHTML: "", value: "", hidden: false, dataset: {}, on: {}, style: { setProperty() {}, removeProperty() {} },
    classList: { add() {}, remove() {}, contains: () => false }, addEventListener(type, f) { (this.on[type] ??= []).push(f); },
    querySelector: () => null, querySelectorAll: () => [] });
  const storage = () => { const m = new Map([["github-dashboard-token", "t"]]); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
  const doc = { getElementById: id => els[id] || (els[id] = node()), body: node(), querySelector: () => null, querySelectorAll: () => [] };
  const stub = `Checks.summaries.examples = { load: async (lib, source, tell) => { const d = (${JSON.stringify(data)})[lib]; tell(d); return d; } };
    Checks.prScope = async () => ({ changed: new Set(["MPL|rust", "MPL|java-native"]), tested: new Set(), all: new Set(["MPL|rust", "MPL|java-native"]) });`;
  const code = read("../test-servers/loader.js") + "\n" + read("../checks.js") + "\nconst Checks = window.Checks;\n" + stub + "\n"
    + read("../code/pane.js") + "\nconst CodePane = window.CodePane;\n" + inline;
  new Function("window", "document", "fetch", "location", "localStorage", "sessionStorage", "history", "requestAnimationFrame", "module", code)(
    { parent: { postMessage() {} }, postMessage() {} }, doc, async () => ({ ok: false, status: 404 }), { search: query, origin: "http://x" },
    storage(), storage(), { replaceState() {} }, f => setTimeout(f, 0), undefined);
  await new Promise(r => setTimeout(r, 30));
  return els;
}
// The rows of the grid: [name, [cell texts]] or a heading's name.
const rows = h => [...h.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(m => m[1]).filter(r => !r.includes("<th></th>")).map(r => {
  const head = r.match(/class="heading[^"]*"[^>]*>([^<]*)</);
  if (head) return head[1];
  const name = r.match(/<th[^>]*>([^<]*)<\/th>/)[1];
  return [name, [...r.matchAll(/<span class="cell v-(\w+)[^"]*"[^>]*>([^<]*)/g)].map(m => `${m[1]} ${m[2]}`)];
});

test("on main, a row per keyring and a cell per language: ✓ opens the example, ✗ opens nothing", async () => {
  const els = await open("?run=&lib=MPL", { MPL: mplData("", undefined) });
  const h = els.body.innerHTML;
  // The columns are go, java, java-native, net, python, rust and rust-dafny.
  assert.deepStrictEqual(rows(h), [["Raw AES keyring", ["zero ✗", "zero ✗", "zero ✗", "zero ✗", "zero ✗", "pass ✓", "zero ✗"]],
    ["AWS KMS keyring", ["zero ✗", "zero ✗", "zero ✗", "zero ✗", "zero ✗", "zero ✗", "zero ✗"]]]);
  assert.match(h, /<td data-lib="MPL" data-lang="rust" data-code="esdk\/examples\/raw_aes_keyring.rs" data-repo="aws\/aws-crypto-tools-rust" data-sha="c{40}" data-name="Raw AES keyring">/);
  assert.strictEqual((h.match(/data-code=/g) || []).length, 1);
  assert.doesNotMatch(h, /data-open/);
});

test("on a PR, the keyrings it adds come first, and one with no example is red", async () => {
  const pr = "aws/aws-crypto-tools-rust#179";
  const els = await open("?run=" + encodeURIComponent(pr) + "&lib=MPL", { MPL: mplData(pr, ["aws-kms"]) });
  const h = els.body.innerHTML;
  assert.match(h, /^<div class="all-toggle">/);
  assert.deepStrictEqual(rows(h), ["This PR adds", ["AWS KMS keyring", ["zero ✗", "fail ✗"]], "Other keyrings", ["Raw AES keyring", ["zero ✗", "pass ✓"]]]);
});
