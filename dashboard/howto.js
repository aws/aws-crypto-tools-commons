// dashboard/howto.js: the "How to read this" button in each check page's top bar.
// A page loads it with <script src="../howto.js" data-page="<key>"></script>, and the button opens that
// page's lines from PAGES. Coverage is one file for two pages, so its key picks branches with ?view=branches.
(function () {
"use strict";

const PAGES = {
  "all-checks": [
    "Each row is a check. Each column is a language.",
    "Green is all good, amber has known bugs, red failed. Grey is not set up, no run yet, or doesn't apply.",
    "A percent is the share of that check's items that pass. Hover a cell to see the counts.",
    "Click a cell to open that check's page for that library and language.",
    "With a PR pasted, <b>Changed in this PR</b> shows only what differs from the branch it merges into. <b>All code</b> shows everything.",
    "A commons PR that adds tests for a component, like the AWS KMS keyring, gets one block for that component's code.",
  ],
  "test-servers": [
    "One shared set of tests runs against every language's test server.",
    "A cell counts tests: <b>N passed</b>, or <b>N failed</b> when any failed.",
    "A test skipped for a known bug, or for a feature the language doesn't have, is not a fail.",
    "Amber means it passed, but the server has known bugs. <b>none ran</b> means no test used it.",
    "Each row under the grid is one feature. Click it to see its tests.",
  ],
  "coverage": [
    "Percent = library lines some test runs ÷ all library lines.",
    "Some test means a test server test or a local test (the repo's own tests).",
    "Hover a cell to see the test server alone and the local tests alone.",
    "On a PR, only the lines the PR changes count.",
    "A run line is not a checked line: a test can run it and never check the result. Mutation testing checks that.",
  ],
  "branches": [
    "Each <code>if</code> or <code>match</code> has sides, like true and false.",
    "Percent = sides some test takes ÷ all sides.",
    "Some test means a test server test or a local test (the repo's own tests).",
    "On a PR, only the branches on lines the PR changes count.",
  ],
  "mutation": [
    "A mutant is a small change to the library, like <code>&lt;</code> turned into <code>&lt;=</code>.",
    "A test catches a mutant when it fails with that change on.",
    "Percent = mutants caught ÷ all mutants. A mutant on a line no test runs counts as not caught.",
    "For Rust, both the test server tests and the local tests try to catch each mutant.",
    "A mutant that survives is a change no test notices. That code needs a better test.",
    "On a PR, only the mutants on lines the PR changes count.",
    "With no language picked, each component gets a table of its mutants that no test catches: a row per reason, a column per language. It counts every mutant of the component. Click a count to see them.",
    "Languages with the same counts share a column. <b>No reason yet</b> counts the ones that the reasons file doesn't explain. Each one needs a test or a reason.",
  ],
  "fuzz": [
    "The test servers run tests with many made-up input values, grouped in families.",
    "A cell counts those test cases: <b>N passed</b>, or <b>N failed</b> when any failed.",
    "A case skipped for a known bug, or for a feature the language doesn't have, is not a fail.",
    "Pick a library and a language to see each family, its lists and each value it made.",
  ],
  "stateful": [
    "The stateful cache tests send waves of calls to one cache on a server, at the same time.",
    "A checker then finds an order of the calls, one at a time, that a model of the spec requirements accepts.",
    "<b>Coverage map</b>: how many times each rule matched a call. <b>never reached</b> means no run tested it.",
    "<b>Timeline</b> and <b>Step through</b>: one run's calls, the order found, and the model's state after each call.",
    "<b>Input space</b>: a cell is what the model says about one key, like \"entry in grace period, not in flight\", and one kind of call on it. Each cell has a fixed test, and the grid shows which cells the random runs reached.",
    "<b>Compare languages</b> lines up one test's calls on each server. <b>Smallest failure</b> opens a failed run cut down to the fewest calls that still fail.",
  ],
  "upset": [
    "Each row is one exact set of features that some tests needed.",
    "Each cell shows how those tests did on one test server, in the Test servers page's words.",
  ],
  "duvet": [
    "Duvet links each spec requirement (a MUST, SHOULD or MAY line) to the code and the test for it.",
    "A requirement is done when it has a code annotation and a test annotation, or an implication, or an exception.",
    "Percent = requirements done ÷ all requirements. Tick <b>MUST only</b> to count only the MUSTs.",
    "100% means every requirement has those annotations. It does not prove the test runs that code.",
    "Duvet test reach checks that: the share of test annotations whose test runs the code under the code annotation.",
  ],
  "conformance": [
    "Compares each crate's public Rust API with the Smithy model: each shape, member, setter, getter and doc.",
    "Each difference is open, proposed, deferred, or accepted with a written reason.",
    "<b>pass</b> means no difference is open. <b>N of M fail</b> counts the crates with an open one.",
    "On a PR, the reasons the PR adds are shown on their own. Check that each reason holds.",
  ],
  "api-types": [
    "Each row is one option of one API, like the Raw AES keyring's wrapping key.",
    "It shows what a caller writes to pass a common value to it in each language.",
    "<b>as is</b> means no extra call, <b>one call</b> or <b>&gt;1 call</b> counts the calls, and <b>no fix found</b> means none works.",
    "Rust rows are compiled. The other languages are written from their signatures.",
    "<b>Customers</b> counts public GitHub code that sets the option.",
  ],
  "components": [
    "Each row is one implementation of the component, such as the AWS KMS keyring in Go.",
    "Each number counts only the component's own code in that implementation: components.json names it.",
    "For code built from Dafny, that is the functions its mutation run mutated, when those results are read.",
    "<b>Mutation testing</b> says how many breaks a test caught. Hover to see the rest by reason.",
    "Click a cell to open that check's page for the implementation.",
    "<b>Not caught, by reason</b> counts the breaks that no test caught, per reason and implementation. Click a count to see them.",
    "<b>No reason yet</b> counts the ones that the reasons file doesn't explain. Each one needs a test or a reason.",
  ],
  "examples": [
    "Each row is a keyring. Each column is a language.",
    "✓ means there is an example for it. Click it to read the example. ✗ means there is none.",
    "On a PR, the keyrings the PR adds come first. One with no example is red.",
  ],
  "proofs": [
    "Verus proves facts about native Rust code. Other languages show doesn't apply.",
    "Percent = function lines Verus checks ÷ all shipped function lines.",
    "Pick a crate to see what is proven, which threats it covers, and each file's lines.",
    "A threat no proof names shows as not proven.",
  ],
  "code": [
    "Pick a library and a language to see every check for that code.",
    "The tree shows each folder and file, with a column per check.",
    "Click a file to read it. Each line has a mark per check that touches it.",
    "Click a line to see every test, mutant and spec requirement on it.",
    "On a PR, you see only the files the PR changes. Coverage counts only the changed lines.",
  ],
};

function keyOf(script) {
  const key = script.dataset.page;
  return key === "coverage" && new URLSearchParams(location.search).get("view") === "branches" ? "branches" : key;
}

function add(script) {
  const lines = PAGES[keyOf(script)];
  const bar = document.querySelector("header.bar");
  if (!lines || !bar) return;
  const box = document.createElement("details");
  box.className = "howto";
  box.innerHTML = `<summary class="btn">How to read this</summary><div class="howto-body"><ul>`
    + lines.map(l => `<li>${l}</li>`).join("") + `</ul></div>`;
  const title = bar.querySelector("h1");
  if (title) title.after(box); else bar.prepend(box);
  // Close on a click outside it, or on Escape.
  document.addEventListener("click", e => { if (box.open && !box.contains(e.target)) box.open = false; });
  document.addEventListener("keydown", e => { if (e.key === "Escape") box.open = false; });
}

if (typeof module !== "undefined") module.exports = { PAGES, keyOf };
else {
  const script = document.currentScript;
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => add(script));
  else add(script);
}
})();
