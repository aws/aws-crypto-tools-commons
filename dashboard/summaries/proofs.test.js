// Tests the Proofs cells: the share of shipped fn lines Verus checks, per native Rust crate.
// Run with: node --test dashboard/summaries/proofs.test.js
const test = require("node:test");
const assert = require("node:assert");
const P = require("./proofs.js");
const Checks = require("../checks.js");

const status = {
  crates: [{ name: "esdk", lines_checked: 120, lines_shipped: 480, fns_checked: 35, fns_shipped: 654 },
    { name: "prim", lines_checked: 50, lines_shipped: 50, fns_checked: 9, fns_shipped: 9 }],
  counts: [{ name: "esdk", runs: [{ label: "esdk", verified: 40, errors: 0 }] },
    { name: "prim", runs: [{ label: "prim", verified: 9, errors: 0 }, { label: "prim-sha", verified: 2, errors: 3 }] }],
};
const data = (lib, extra = {}) => ({ lib, loading: false, error: null, status, ...extra });

test("a crate's cell is the share of its shipped fn lines Verus checks", () => {
  const c = P.cells(data("ESDK"), "rust").proofs;
  assert.strictEqual(c.state, "part");
  assert.strictEqual(c.text, "25%");
  assert.strictEqual(c.sub, "35 of 654 fns");
  assert.strictEqual(c.title, "120 of 480 fn lines checked in esdk/src\n0 proven · 0 no panic only · 0 trusted · 0 not checked");
});

test("the tooltip counts each kind of shipped line and each claim mark with the page's words", () => {
  const s = { ...status,
    files: [{ path: "esdk/src/a.rs", counts: { proven: 100, no_panic: 20, trusted: 5, unverified: 355, ghost: 9 } },
      { path: "prim/src/b.rs", counts: { proven: 50 } }],
    claims: [{ mark: "proven", places: [{ path: "esdk/src/a.rs" }] }, { mark: "model", places: [{ path: "verification/m.rs" }] },
      { mark: "proven", places: [{ path: "prim/src/b.rs" }] }, { mark: "assumed", places: [] }] };
  assert.strictEqual(P.cells(data("ESDK", { status: s }), "rust").proofs.title,
    "120 of 480 fn lines checked in esdk/src\n100 proven · 20 no panic only · 5 trusted · 355 not checked\n"
    + "claims: 1 proven · 1 on a model · 1 assumed");
});

test("a share is whole percent rounded down", () => {
  const s = { ...status, crates: [{ name: "esdk", lines_checked: 479, lines_shipped: 480, fns_checked: 1, fns_shipped: 2 }] };
  assert.strictEqual(P.cells(data("ESDK", { status: s }), "rust").proofs.text, "99%");
});

test("a Verus run with errors fails the cell", () => {
  const c = P.cells(data("Primitives"), "rust").proofs;
  assert.strictEqual(c.state, "fail");
  assert.strictEqual(c.text, "3 errors");
  assert.strictEqual(c.sub, "9 of 9 fns");
});

test("a crate whose runs couldn't be read is couldn't read", () => {
  const s = { ...status, counts: [{ name: "esdk", unavailable: "verus not installed" }] };
  assert.deepStrictEqual(P.cells(data("ESDK", { status: s }), "rust").proofs,
    { state: "err", text: "couldn't read", title: "verus not installed", error: "verus not installed" });
});

test("no file, or no crate in it, has no check", () => {
  assert.deepStrictEqual(P.cells(data("ESDK", { status: null }), "rust").proofs, { state: "none", text: "", title: "No Verus proofs of esdk yet." });
  assert.deepStrictEqual(P.cells(data("MPL"), "rust").proofs, { state: "none", text: "", title: "No Verus proofs of mpl yet." });
});

test("hand-written code with no Verus crate has no check, and a missing one is empty", () => {
  const none = { state: "none", text: "", title: "Nothing proves this code." };
  assert.deepStrictEqual(P.cells(data("ESDK"), "rust-cpp").proofs, none);
  assert.deepStrictEqual(P.cells(data("MPL"), "java-native").proofs, none);
  assert.deepStrictEqual(P.cells(data("S3EC"), "rust").proofs, { state: "empty" });
});

test("code built from Dafny shows its Dafny verification run", () => {
  const run = { url: "u", at: "2026-12-03T15:00:00Z", file: "daily_ci.yml" };
  const cell = d => P.cells(data("MPL", { dafny: { java: d } }), "java").proofs;
  assert.deepStrictEqual(cell(undefined), { state: "load", text: "" });
  assert.strictEqual(cell(null).state, "none");
  const ok = cell({ state: "pass", jobs: 1, failed: 0, run });
  assert.deepStrictEqual([ok.state, ok.text, ok.sub], ["pass", "verified", "from Dafny"]);
  assert.match(ok.title, /^1 Dafny verification job passed in daily_ci\.yml\.\nDafny's checks don't cover/);
  const bad = cell({ state: "fail", jobs: 4, failed: 1, run });
  assert.deepStrictEqual([bad.state, bad.text], ["fail", "failed"]);
  assert.match(bad.title, /^1 of 4 Dafny verification jobs failed/);
  assert.strictEqual(cell({ state: "ci", jobs: 1, failed: 0, run }).state, "ci");
});

test("the Dafny run is the newest run on the default branch with the code's verification jobs", async () => {
  global.ghJson = async path => {
    if (path === "repos/aws/aws-cryptographic-material-providers-library") return { default_branch: "main" };
    if (path.startsWith("repos/aws/aws-cryptographic-material-providers-library/actions/workflows/daily_ci.yml/runs?branch=main&status=completed"))
      return { workflow_runs: [{ id: 2, html_url: "r2", created_at: "b", path: ".github/workflows/daily_ci.yml" }, { id: 1, html_url: "r1", created_at: "a", path: ".github/workflows/daily_ci.yml" }] };
    if (path.startsWith("repos/aws/aws-cryptographic-material-providers-library/actions/runs/2/jobs")) return { jobs: [{ name: "daily-ci-java / testJava (X)", status: "completed", conclusion: "failure" }] };
    if (path.startsWith("repos/aws/aws-cryptographic-material-providers-library/actions/runs/1/jobs")) return { jobs: [
      { name: "daily-ci-verification / verification (AwsCryptographicMaterialProviders, macos-latest-large)", status: "completed", conclusion: "success" },
      { name: "daily-ci-verification / verification (AwsCryptographyPrimitives, macos-latest-large)", status: "completed", conclusion: "failure" }] };
    throw new Error("unexpected " + path);
  };
  try {
    const d = await P.readDafny(Checks.implementationOf("MPL", "java"), "");
    assert.deepStrictEqual(d, { state: "pass", jobs: 1, failed: 0, run: { url: "r1", at: "a", file: "daily_ci.yml" } });
    assert.strictEqual((await P.readDafny(Checks.implementationOf("Primitives", "java"), "")).state, "fail");
  } finally { delete global.ghJson; }
});

test("loading and a failed load", () => {
  assert.deepStrictEqual(P.cells(data("ESDK", { loading: true, status: null }), "rust").proofs, { state: "load", text: "" });
  assert.deepStrictEqual(P.cells(data("ESDK", { status: null, error: "GitHub 500" }), "rust").proofs,
    { state: "err", text: "couldn't read", title: "GitHub 500", error: "GitHub 500" });
});

test("a status file GitHub doesn't have is no proofs, not a failed read", async () => {
  global.ghJson = async path => {
    if (path === "repos/aws/aws-crypto-tools-rust") return { default_branch: "main" };
    throw new Error("unexpected " + path);
  };
  // readError's error for a 404: its words are readWhy's, with no "GitHub 404" in them.
  global.ghRaw = async () => { throw Object.assign(new Error("not found on GitHub"), { status: 404 }); };
  try {
    const d = await P.load("Primitives", "");
    assert.strictEqual(d.error, null);
    assert.strictEqual(P.cells(d, "rust").proofs.state, "none");
  } finally { delete global.ghJson; delete global.ghRaw; }
});
