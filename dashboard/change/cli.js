#!/usr/bin/env node
// Copyright Amazon.com Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
//
// Prints what the dashboard finds wrong with a change, so an agent or a script works from the same list a
// person sees on the change page. It loads the page's own scripts (DATA below) into a stand-in browser
// window and calls the same read -> links -> problems the page calls. No rule lives here: a new problem
// kind added to problems.js or kinds.js shows up here with no edit.
//
//   node dashboard/change/cli.js aws/aws-crypto-tools-commons#72 [--json] [--all]
//
// The GitHub token comes from GH_TOKEN or GITHUB_TOKEN, or else from `gh auth token`.
// Without --json it prints one line per problem, worst first. --json prints
// {change, read_errors, lines: [{kind, severity, blocks, group, text, steps, skill, problems: [{pr, text, file, line, langs, url}]}]}:
// the change page's lines, each with the problems it merges.
// --all also keeps the lines that aren't anything to fix, like "Draft", and reads that change no problem, like a file the page only previews.
// It exits 1 when a problem has severity "bad", 2 when the change couldn't be read, and 0 otherwise.
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
// The data scripts of the change page, in the order the page loads them: each one after the globals it uses.
const DATA = ["test-servers/loader.js", "checks.js", "summaries/tests.js", "summaries/coverage.js", "summaries/mutation.js",
  "components/compare.js", "summaries/duvet.js", "summaries/proofs.js", "summaries/fuzz.js", "summaries/examples.js",
  "code/tree.js", "code/lines.js", "change/links.js", "change/read.js", "change/kinds.js", "change/problems.js",
  "change/things.js", "change/cases.js", "change/audit.js"];
// The globals those scripts define, which the scripts after them use by name.
const NAMED = { "checks.js": "Checks", "compare.js": "Compare", "links.js": "ChangeLinks", "read.js": "ChangeRead",
  "kinds.js": "ChangeKinds", "problems.js": "ChangeProblems", "things.js": "ChangeThings", "cases.js": "ChangeCases", "audit.js": "ChangeAudit" };
const ORDER = { bad: 0, warn: 1, info: 2, ok: 3 };

function token() {
  const t = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (t) return t;
  try { return execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim(); }
  catch { throw new Error("No GitHub token: set GH_TOKEN, or sign in with `gh auth login`."); }
}

// A window with only what the data scripts touch. GitHub calls go straight to GitHub; loader.js adds the
// token from localStorage. A dashboard file, like components.json, is read from this checkout.
function load(tok) {
  const fetch = (url, init) => {
    if (/^https?:\/\//.test(url) && !url.startsWith("http://x/")) return globalThis.fetch(url, init);
    const file = path.join(ROOT, url.split("?")[0].replace(/^http:\/\/x\//, ""));
    const ok = fs.existsSync(file), body = ok ? fs.readFileSync(file) : Buffer.from("");
    return Promise.resolve({ ok, status: ok ? 200 : 404, json: async () => JSON.parse(body), text: async () => String(body) });
  };
  // The scripts cache artifacts in IndexedDB; here the cache lasts as long as the process.
  const store = new Map(), later = f => setTimeout(f, 0);
  const indexedDB = { open() {
    const req = {}, db = { createObjectStore() {}, transaction() {
      const t = {};
      t.objectStore = () => ({ get(k) { const q = {}; later(() => { q.result = store.get(k); q.onsuccess && q.onsuccess(); }); return q; },
        put(v, k) { store.set(k, v); later(() => t.oncomplete && t.oncomplete()); } });
      return t;
    } };
    later(() => { req.result = db; req.onsuccess && req.onsuccess(); });
    return req;
  } };
  const storage = init => { const m = new Map(init); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
  const el = () => ({ innerHTML: "", value: "", dataset: {}, style: {}, addEventListener() {}, querySelector: () => null });
  const document = { getElementById: el, querySelector: () => null, querySelectorAll: () => [], addEventListener() {},
    currentScript: { src: "http://x/summaries/examples.js" } };
  const win = { postMessage() {} };
  win.parent = win;
  let code = "";
  for (const src of DATA) {
    code += fs.readFileSync(path.join(ROOT, src), "utf8") + "\n";
    const name = NAMED[path.basename(src)];
    if (name) code += `const ${name} = window.${name};\n`;
  }
  // module is undefined, so each script takes its browser path and sets its global on window.
  new Function("window", "document", "fetch", "location", "localStorage", "sessionStorage", "history",
    "requestAnimationFrame", "indexedDB", "addEventListener", "getComputedStyle", "module", code + "\n;return window;")(
    win, document, fetch, { search: "", origin: "http://x", hash: "", pathname: "/all-checks/index.html" },
    storage([["github-dashboard-token", tok]]), storage([]), { replaceState() {} }, later, indexedDB, () => {},
    () => ({ columnGap: "0" }), undefined);
  return win;
}

async function main(argv) {
  const args = argv.filter(a => !a.startsWith("--")), json = argv.includes("--json"), all = argv.includes("--all");
  if (args.length !== 1) { process.stderr.write("Usage: cli.js <owner/repo#N> [--json] [--all]\n"); return 2; }
  const w = load(token()), change = args[0];
  if (!w.Checks.parsePR(change)) { process.stderr.write(`Not a PR: ${change}\n`); return 2; }
  const config = JSON.parse(fs.readFileSync(path.join(ROOT, "components", "components.json"), "utf8"));
  const gh = async at => { const r = await globalThis.fetch(`https://api.github.com/${at}`, { headers: { Authorization: `Bearer ${token()}` } });
    if (!r.ok) throw new Error(`GitHub answered ${r.status} for ${at}`); return r.json(); };
  const progress = json ? () => {} : step => process.stderr.write(`${step}\n`);
  const inputs = await w.ChangeRead.read(change, progress, { componentsOf: () => w.Compare.componentsForChange(config, change, { gh }), Compare: w.Compare });
  if (!inputs) { process.stderr.write(`${change} is in no change.\n`); return 2; }
  const links = w.ChangeLinks.build(inputs), P = w.ChangeProblems;
  // The page's lines: problems of one kind and cause merge into one line, like "12 new tests cite no spec requirement".
  const lines = P.groupsOf(P.problemsOf(links)).flatMap(g => P.linesOf(g.problems, links)).map(l => {
    const k = P.KIND[l.kind];
    return { kind: l.kind, severity: k.severity, blocks: !!k.blocks, group: k.group, text: l.full, steps: k.steps || "", skill: k.ask || "",
      problems: l.problems.map(p => ({ pr: p.pr || "", text: p.text, file: p.file || "", line: p.line || 0, langs: p.langs, url: p.url || "" })) };
  }).filter(l => all || l.severity === "bad" || l.severity === "warn").sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
  // Only a read that a problem kind needs can hide a problem.
  const read_errors = (inputs.readErrors || []).filter(e => all || e.feeds === "problems").map(e => ({ what: e.what, why: e.why }));
  if (json) process.stdout.write(JSON.stringify({ change, read_errors, lines }, null, 1) + "\n");
  else {
    for (const l of lines) {
      process.stdout.write(`${l.severity.padEnd(4)} ${l.kind.padEnd(16)} ${l.text}\n`);
      if (l.problems.length > 1) for (const p of l.problems) process.stdout.write(`       - ${p.text}\n`);
    }
    for (const e of read_errors) process.stdout.write(`couldn't read ${e.what}: ${e.why}\n`);
  }
  return lines.some(l => l.severity === "bad") ? 1 : 0;
}

if (require.main === module) main(process.argv.slice(2)).then(code => process.exit(code), e => { process.stderr.write(`${e.stack || e}\n`); process.exit(2); });
module.exports = { main, load, DATA };
