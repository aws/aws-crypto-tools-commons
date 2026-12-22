// Tests for the Duvet summary's counting and cells, built from small hand-made reports.
// Run with: node --test dashboard/summaries/duvet.test.js
const test = require("node:test");
const assert = require("node:assert");
const D = require("./duvet.js");

// A requirement with annotations of the given kinds (C code, T test, I implied, E exception, D todo).
const req = (kinds, lvl = "MUST", sec = "s") => ({ sec, lvl, q: `${kinds} ${lvl}`, ann: [...kinds].map(k => [k, "src/a.rs", 1, ""]) });
const specs = reqs => ({ "client-apis/encrypt": { title: "Encrypt", reqs } });
// The data of one library with every entry set by hand: cols[key] is merged into that entry.
function data(lib, cols, source = "") {
  const columns = D.columnsOf(lib).map(c => ({ ...c, ...(cols[c.key] || {}) }));
  return { lib, source, loading: false, columns };
}
const done = reqs => ({ state: "done", specs: specs(reqs) });
const reach = states => ({ state: "done", findings: states.map(state => ({ state })) });

test("duvet: the share of requirements done, counting every level, with conflicts in the tooltip", () => {
  const reqs = [req("CT"), req("I", "SHOULD"), req("E", "MAY"), req("C"), req("T"), req("D"), req(""), req("IT")];
  const c = D.cells(data("ESDK", { rust: done(reqs) }), "rust").duvet;
  // Done: CT, I, E, and IT (an implication counts as done even next to a test).
  assert.deepStrictEqual([c.state, c.text, c.sub], ["part", "50%", undefined]);
  assert.strictEqual(c.title, "4 of 8 requirements done\n1 by exception\n1 conflicting annotation");
});

test("duvet: a report with none of the library's spec is not set up", () => {
  const c = D.cells(data("ESDK", { rust: done([]) }), "rust").duvet;
  assert.deepStrictEqual([c.state, c.text], ["none", ""]);
});

test("duvet: every requirement done is solid green, with no small line", () => {
  const c = D.cells(data("MPL", { rust: done([req("CT"), req("I")]) }), "rust").duvet;
  assert.deepStrictEqual([c.state, c.text, c.sub], ["pass", "100%", undefined]);
});

test("duvet: a PR's cell counts the PR's report and names main's in the tooltip", () => {
  const col = { ...done([req("CT"), req("C")]), n: 179, base: { specs: specs([req("C"), req("C")]) } };
  const c = D.cells(data("ESDK", { rust: col }, "aws/aws-crypto-tools-rust#179"), "rust").duvet;
  assert.deepStrictEqual([c.state, c.text], ["part", "50%"]);
  assert.strictEqual(c.title, "1 of 2 requirements done\nmain: 0 of 2");
});

test("duvet: MUST only and one spec count the same way when the page asks", () => {
  const col = done([req("CT"), req("C", "SHOULD")]);
  assert.strictEqual(D.duvetCell(col, r => r.lvl === "MUST").text, "100%");
  assert.strictEqual(D.duvetCell(col, undefined, "data-format/header").text, "0 to check");
});

test("the languages built from one Dafny repository read that repository's one report", () => {
  const d = data("MPL", { "aws/aws-cryptographic-material-providers-library|dafny": done([req("CT"), req("")]) });
  for (const lang of ["go", "java", "net", "python", "rust-dafny"]) assert.strictEqual(D.cells(d, lang).duvet.text, "50%", lang);
  assert.strictEqual(D.columnsOf("MPL").filter(c => c.label === "dafny").length, 1);
});

test("reach on main: the share of checked test annotations that run their code", () => {
  const c = D.cells(data("ESDK", { rust: { ...done([]), reach: { ...reach(["ok", "ok", "ok", "never-reaches", "no-region", "not-run", "no-coverage"]), blind: "the coverage counts no line of their code" } } }), "rust").reach;
  // A no-region finding is neither reached nor not reached: it is counted apart, as "can't check".
  assert.deepStrictEqual([c.state, c.text, c.sub, c.title], ["part", "75%", "1 can't check",
    "3 of 4 checked test annotations run their code\n1 test annotation can't be checked: the coverage counts no line of their code"]);
});

test("reach counts a report's errors, like a test annotation in a /* */ comment, as missing their code", () => {
  // duvet_test_reach.py writes each error as (side, file, line, end, why).
  const errors = [["library", "esdk/tests/a.rs", 28, 30, "test annotation is in a /* */ comment, so no test runs it"]];
  const c = D.cells(data("ESDK", { rust: { ...done([]), reach: { ...reach(["ok", "ok", "ok"]), errors } } }), "rust").reach;
  assert.deepStrictEqual([c.text, c.title.split("\n")[1]], ["75%", "1 test annotation no test runs, like esdk/tests/a.rs:28: test annotation is in a /* */ comment, so no test runs it"]);
  const pr = D.cells(data("ESDK", { rust: { ...done([]), reach: { ...reach(["ok"]), errors } } }, "#89"), "rust").reach;
  assert.deepStrictEqual([pr.state, pr.text], ["fail", "1 miss their code"]);
  assert.deepStrictEqual(D.reachOfReports([{ errors: ["a"] }, { errors: ["b"] }]).errors, ["a", "b"]);
});

test("reach on a PR: how many changed test annotations don't run their code", () => {
  const pr = r => D.cells(data("ESDK", { rust: { ...done([]), reach: reach(r) } }, "#89"), "rust").reach;
  assert.deepStrictEqual([pr(["ok", "never-reaches", "no-region"]).state, pr(["ok", "never-reaches", "no-region"]).text, pr(["ok", "never-reaches", "no-region"]).sub], ["fail", "1 miss their code", "1 can't check"]);
  // Some reached and the rest can't be checked: it passes, with the rest as its second line, never "not reached".
  const some = pr([...Array(8).fill("ok"), ...Array(13).fill("no-region")]);
  assert.deepStrictEqual([some.state, some.text, some.sub], ["pass", "all 8 reached", "13 can't check"]);
  // Only findings whose code the coverage can't see: grey.
  const cant = pr(Array(13).fill("no-region"));
  assert.deepStrictEqual([cant.state, cant.text, cant.sub], ["cant", "13 can't check", ""]);
  assert.deepStrictEqual([pr(["ok", "not-run"]).state, pr(["ok", "not-run"]).text], ["pass", "1 reached"]);
  assert.deepStrictEqual([pr(["not-run"]).state, pr([]).text], ["zero", "no changes"]);
  // Test annotations whose rule no code annotates are said under the count that run their code, not hidden by it.
  // A report that names its skips counts only the changed test annotations.
  const skips = (named, mode = "changed") => D.cells(data("ESDK", { rust: { ...done([]), reach: { ...reach(["ok"]), mode, skippedNamed: named,
    skipped: { "no implementation annotation": 6, "implication or exception only": 3 } } } }, "#89"), "rust").reach;
  const none = skips(true);
  assert.deepStrictEqual([none.state, none.text, none.sub], ["pass", "1 reached", "6 cite a spec requirement no code annotates"]);
  // Its numbers are data too: what the first line counts, and what the second line's count is of.
  assert.deepStrictEqual([none.facts.value, none.facts.subKind], [{ n: 1, unit: "reached", pct: false }, { sub: "6 cite a spec requirement no code annotates", kind: "cite a spec requirement no code annotates" }]);
  assert.match(none.title, /^6 test annotations cite a spec requirement that no rust annotation cites/m);
  // An older report counts every test's: on a PR, the count is only in the tooltip. The skips have no code to check.
  const old = skips(false);
  assert.deepStrictEqual([old.state, old.text, old.sub], ["pass", "1 reached", ""]);
  assert.match(old.title, /6 test annotations of every test, not only this change's, cite a spec requirement that no rust annotation cites/);
  assert.deepStrictEqual(D.skippedOf([{ skipped: { a: 1 } }, { skipped: { a: 2, b: 1 } }, {}]), { a: 3, b: 1 });
  // Two reports name their skips only when both do.
  assert.strictEqual(D.reachOfReports([{ skipped_annotations: [] }, {}]).skippedNamed, false);
  assert.strictEqual(D.reachOfReports([{ skipped_annotations: [] }, { skipped_annotations: [] }]).skippedNamed, true);
});

test("no report: bare stripes; loading, errors and a PR with nothing in the repository", () => {
  const d = data("ESDK", {
    rust: { state: "err", why: "boom", reach: { state: "load" } },
    "rust-cpp": { state: "none", why: "not in this PR", reach: { state: "none", why: "not in this PR" } },
  });
  assert.deepStrictEqual(D.cells(d, "c").duvet, { state: "none", text: "", title: "not set up" });
  assert.deepStrictEqual(D.cells(d, "c").reach, { state: "none", text: "", title: "not set up" });
  assert.deepStrictEqual(D.cells(d, "rust").duvet, { state: "err", text: "couldn't read", title: "boom", error: "boom" });
  assert.deepStrictEqual(D.cells(d, "rust").reach, { state: "load", text: "" });
  assert.strictEqual(D.cells(d, "rust-cpp").duvet.title, "not in this PR");
  assert.strictEqual(D.cells(data("ESDK", {}), "go").duvet.state, "load");
});

test("Primitives has no spec folders, so neither row applies; S3EC is not set up; no code is empty", () => {
  assert.deepStrictEqual(D.cells(data("Primitives", {}), "rust"), { duvet: { state: "na", text: "—", title: "doesn't apply" }, reach: { state: "na", text: "—", title: "doesn't apply" } });
  assert.deepStrictEqual([D.cells(data("S3EC", {}), "java").duvet.state, D.cells(data("S3EC", {}), "java").reach.state], ["none", "none"]);
  assert.deepStrictEqual(D.cells(data("S3EC", {}), "rust"), { duvet: { state: "empty" }, reach: { state: "empty" } });
});

test("parseReport keeps only the entry's spec folders, under one spec name, with its annotations", () => {
  const json = { annotations: [
    { target_section: "behavior", level: "MUST", comment: "It  MUST\n encrypt.", type: "SPEC" },
    { source: "src/encrypt.rs", line: 12 },
    { source: "tests/t.rs", line: 3, type: "TEST" },
    { source: "src/e.rs", line: 9, type: "EXCEPTION", comment: "not needed" },
    { target_section: "x", level: "MUST", comment: "Other.", type: "SPEC" },
  ], specifications: {
    "aws-encryption-sdk-specification/client-apis/encrypt.md": { title: "Encrypt", requirements: [0],
      sections: [{ id: "behavior", title: "Behavior", lines: ["It MUST encrypt."] }, { id: "onencrypt", title: "OnEncrypt", lines: [] }] },
    "spec/framework/keyring.md": { title: "Keyring", requirements: [4] },
  }, statuses: { 0: { related: [0, 1, 2, 3] } } };
  const html = `<script type="application/json" id=result>${JSON.stringify(json)}</script>`;
  const got = D.parseReport(html, ["client-apis"]);
  assert.deepStrictEqual(Object.keys(got), ["client-apis/encrypt.md"]);
  // Each section's heading by its anchor, without its lines.
  assert.deepStrictEqual(got["client-apis/encrypt.md"].headings, { behavior: "Behavior", onencrypt: "OnEncrypt" });
  assert.deepStrictEqual(got["client-apis/encrypt.md"].reqs[0], { sec: "behavior", lvl: "MUST", q: "It MUST encrypt.",
    ann: [["C", "src/encrypt.rs", 12, ""], ["T", "tests/t.rs", 3, ""], ["E", "src/e.rs", 9, "not needed"]] });
  assert.throws(() => D.parseReport("<html></html>", ["client-apis"]), /no result JSON/);
});

test("reach reports joined keep what they skipped, and whether they named it", () => {
  const j = D.reachOfReports([{ mode: "changed", findings: [], skipped: { "no implementation annotation": 2 } }, { mode: "changed", findings: [], skipped: { "no implementation annotation": 1 } }]);
  assert.deepStrictEqual([j.skipped, j.skippedNamed], [{ "no implementation annotation": 3 }, false]);
});

test("reach on main with only test annotations that cite a spec requirement no code cites says how many, not –", () => {
  const c = D.cells(data("MPL", { rust: { ...done([]), reach: { ...reach([]), skipped: { "no implementation annotation": 5 } } } }), "rust").reach;
  assert.deepStrictEqual([c.state, c.text], ["warn", "5 tests, no code"]);
  assert.match(c.title, /5 test annotations cite a spec requirement that no .* annotation cites/);
  assert.doesNotMatch(c.title, /0 of 0/);
  const empty = D.cells(data("MPL", { rust: { ...done([]), reach: reach([]) } }), "rust").reach;
  assert.notStrictEqual(empty.state, "warn");
});
