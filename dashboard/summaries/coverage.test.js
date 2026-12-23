// Run with: node --test dashboard/summaries/coverage.test.js
// Tests the Coverage summary's counting: mergeFiles and totals on hand-made coverage, and cells on hand-made data.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const S = require("./coverage.js");

// Map(file -> Map(line -> hits)) from {file: {line: hits}}.
const lines = obj => new Map(Object.entries(obj).map(([f, l]) => [f, new Map(Object.entries(l).map(([n, h]) => [+n, h]))]));
// Map(file -> Map(line -> Map(branch id -> times taken))) from {file: {line: [times, ...]}}.
const branches = obj => new Map(Object.entries(obj).map(([f, l]) =>
  [f, new Map(Object.entries(l).map(([n, ts]) => [+n, new Map(ts.map((t, i) => ["0," + i, t]))]))]));

// ESDK rust: the test server ran lines 1 and 2 of esdk/src/a.rs, the local tests lines 2 and 3; line 4 ran in
// neither. The server's own code and the C++ shim's folder are outside the library.
const cov = (extra = {}) => {
  const c = { language: "rust", repository: "aws/aws-crypto-tools-rust", commit: "abcdef1234",
    server: lines({ "esdk/src/a.rs": { 1: 1, 2: 5, 3: 0, 4: 0 }, "esdk/test-server/main.rs": { 1: 1, 2: 0 },
      "esdk/shims/aws-esdk-cpp/x.rs": { 1: 0 }, "mpl/src/k.rs": { 1: 1 } }),
    serverBranches: branches({ "esdk/src/a.rs": { 2: [1, 0] } }),
    local: { files: lines({ "esdk/src/a.rs": { 2: 1, 3: 2, 4: 0 } }), branches: branches({ "esdk/src/a.rs": { 2: [0, 0], 3: [1, 0] } }),
      artifacts: ["local-coverage-esdk"], from: "" },
    ...extra };
  c.libPath = "esdk";
  c.files = S.mergeFiles(c, "esdk", ["esdk/shims/aws-esdk-cpp"]);
  return c;
};
const data = (covs, extra = {}) => ({ lib: "ESDK", source: "", phase: "done", servers: ["rust", "rust-cpp", "go"], covs, error: null, ...extra });

test("mergeFiles keeps the library's folder and the test server's own code, and leaves out other folders", () => {
  const files = cov().files;
  assert.deepStrictEqual(files.map(x => [x.f, x.code]).sort(), [["esdk/src/a.rs", false], ["esdk/test-server/main.rs", true]]);
  const t = S.totals(files.filter(x => !x.code));
  assert.deepStrictEqual(t, { total: 4, s: 2, l: 2, b: 3, bt: 4, bs: 1, bl: 1, bb: 2 });
});

// The MPL's Rust (Dafny) crate holds the Primitives' code too, and its local tests build it from another folder.
test("a crate shared by two libraries splits by onlyIn, and local files from another folder count with the server's", () => {
  const C = require("../checks.js");
  const prim = C.implementationOf("Primitives", "rust-dafny"), mpl = C.implementationOf("MPL", "rust-dafny");
  const c = { server: lines({ "releases/rust/mpl/src/hmac.rs": { 1: 1, 2: 0 }, "releases/rust/mpl/src/deps/aws_cryptography_primitives/a.rs": { 1: 0 },
      "releases/rust/mpl/src/kms.rs": { 1: 0, 2: 0 } }), serverBranches: new Map(),
    local: { files: lines({ "AwsCryptographicMaterialProviders/runtimes/rust/src/kms.rs": { 1: 3 } }), branches: new Map() } };
  assert.deepStrictEqual(S.mergeFiles(c, "releases/rust/mpl", [], null, prim.onlyIn).map(x => x.f).sort(),
    ["releases/rust/mpl/src/deps/aws_cryptography_primitives/a.rs", "releases/rust/mpl/src/hmac.rs"]);
  S.moveLocal(c.local, mpl.localFrom, "releases/rust/mpl");
  const m = S.mergeFiles(c, "releases/rust/mpl", mpl.notIn.map(p => "releases/rust/mpl/" + p));
  assert.deepStrictEqual(m.map(x => [x.f, x.total, x.l]), [["releases/rust/mpl/src/kms.rs", 2, 1]]);
});

// MPL Rust (Dafny) as loadLibrary merges it: its local tests' kms.rs is the server's, line for line, so it counts
// with it. Their build of the generated file has more lines (its test modules), so only the server's counts. The
// Primitives' parts and the AWS SDK clients' code are left out, and the Primitives count only their parts.
test("mergeFor moves a local file that matches the server's, keeps a generated file that doesn't apart, and splits the crate", () => {
  const C = require("../checks.js");
  const R = "releases/rust/mpl", L = "AwsCryptographicMaterialProviders/runtimes/rust";
  const server = () => lines({ [`${R}/src/kms.rs`]: { 1: 0, 2: 0 }, [`${R}/src/implementation_from_dafny.rs`]: { 1: 1, 2: 0 },
    [`${R}/src/hmac.rs`]: { 1: 1 }, [`${R}/src/deps/aws_cryptography_primitives.rs`]: { 1: 0 }, [`${R}/src/deps/com_amazonaws_kms/client.rs`]: { 1: 1 },
    [`${R}/src/deps/aws_cryptography_keyStore/a.rs`]: { 1: 1 } });
  const local = () => ({ files: lines({ [`${L}/src/kms.rs`]: { 1: 3, 2: 0 }, [`${L}/src/implementation_from_dafny.rs`]: { 1: 0, 2: 5, 3: 5 } }),
    branches: branches({ [`${L}/src/kms.rs`]: { 1: [1, 0] } }) });
  const mpl = { server: server(), serverBranches: new Map(), local: local(), libPath: R };
  S.mergeFor(mpl, C.implementationOf("MPL", "rust-dafny"));
  assert.deepStrictEqual(mpl.files.map(x => [x.f, x.total, x.b]).sort(), [
    [`${R}/src/deps/aws_cryptography_keyStore/a.rs`, 1, 1], [`${R}/src/implementation_from_dafny.rs`, 2, 1], [`${R}/src/kms.rs`, 2, 1]]);
  assert.strictEqual(S.totals(mpl.files).bt, 2);
  // A second merge, as each later read makes, doesn't move the files again.
  S.mergeFor(mpl, C.implementationOf("MPL", "rust-dafny"));
  assert.strictEqual(S.totals(mpl.files).b, 3);
  const prim = { server: server(), serverBranches: new Map(), local: local(), libPath: R };
  S.mergeFor(prim, C.implementationOf("Primitives", "rust-dafny"));
  assert.deepStrictEqual(prim.files.map(x => x.f).sort(), [`${R}/src/deps/aws_cryptography_primitives.rs`, `${R}/src/hmac.rs`]);
});

test("ESDK and DB-ESDK Rust (Dafny) leave out the generated code of the libraries they use, in src/deps", () => {
  const C = require("../checks.js");
  for (const [lib, lang, R] of [["ESDK", "rust-dafny", "AwsEncryptionSDK/runtimes/rust"], ["DB-ESDK", "rust", "DynamoDbEncryption/runtimes/rust"]]) {
    const c = { server: lines({ [`${R}/src/client.rs`]: { 1: 1, 2: 0 }, [`${R}/src/deps/aws_cryptography_materialProviders/k.rs`]: { 1: 0, 2: 0, 3: 0 } }),
      serverBranches: new Map(), local: null, libPath: R };
    S.mergeFor(c, C.implementationOf(lib, lang));
    assert.deepStrictEqual(c.files.map(x => x.f), [`${R}/src/client.rs`], lib);
  }
});

test("lines count the library lines either side ran, with the split in the title; the server's code is left out", () => {
  const c = S.cells(data([cov()]), "rust");
  assert.strictEqual(c.lines.state, "part");
  assert.strictEqual(c.lines.text, "75%");
  assert.strictEqual(c.lines.title, "3 of 4 lines\ntest server 50% · local tests 50%");
  assert.strictEqual(c.branches.text, "50%");
  assert.strictEqual(c.branches.title, "2 of 4 branch sides\ntest server 25% · local tests 25%");
});

test("coverage with no branch counts has no branches cell, and says why", () => {
  const c = cov({ language: "go", serverBranches: new Map() });
  c.local.branches = new Map();
  c.files = S.mergeFiles(c, "esdk", ["esdk/shims/aws-esdk-cpp"]);
  const got = S.cells(data([c]), "go");
  assert.strictEqual(got.lines.text, "75%");
  assert.deepStrictEqual([got.branches.state, got.branches.text], ["cant", "–"]);
  assert.match(got.branches.title, /^Go's coverage counts blocks/);
  // .NET's dotnet-coverage counts no branches either; another language's report with none says only that.
  assert.match(S.cells(data([cov({ language: "net", serverBranches: new Map() })].map(x => (x.local.branches = new Map(), x.files = S.mergeFiles(x, "esdk", []), x))), "net").branches.title, /^dotnet-coverage counts blocks/);
  assert.strictEqual(S.noBranchTip("python"), "This run's coverage report has no branch records.");
});

test("a language with no test server counts its own tests alone", () => {
  const c = cov({ language: "c", server: new Map(), serverBranches: new Map(), localOnly: true });
  c.files = S.mergeFiles(c, "", []);
  const got = S.cells(data([c]), "c");
  assert.strictEqual(got.lines.title, "2 of 3 lines\nlocal tests only: no test server");
  assert.strictEqual(got.lines.text, "66%");
});

test("all lines run is solid green", () => {
  const c = cov({ server: lines({ "esdk/src/a.rs": { 1: 1 } }), serverBranches: new Map(), local: null });
  const got = S.cells(data([c]), "rust");
  assert.strictEqual(got.lines.state, "pass");
  assert.strictEqual(got.lines.text, "100%");
  assert.match(got.lines.title, /no local test coverage at abcdef1/);
});

test("cells while loading, after a failed load, with no run, and with no code", () => {
  const loading = { lib: "ESDK", source: "", phase: "loading", servers: [], covs: [] };
  assert.deepStrictEqual(S.cells(loading, "rust").lines, { state: "load", text: "" });
  assert.deepStrictEqual(S.cells(undefined, "rust").branches, { state: "load", text: "" });
  const failed = data([], { servers: [], error: "HTTP 500", serverPhase: "error" });
  assert.deepStrictEqual(S.cells(failed, "rust").lines, { state: "err", text: "couldn't read", title: "HTTP 500", error: "HTTP 500" });
  const norun = data([], { servers: [], error: "no finished run with esdk-test-server-reports", serverPhase: "norun" });
  assert.strictEqual(S.cells(norun, "rust").branches.title, "no run yet: no finished run with esdk-test-server-reports");
  // ESDK has no python test server here, and ESDK python is in Checks.IMPLEMENTATIONS; MPL has no c code.
  assert.strictEqual(S.cells(data([]), "python").lines.state, "none");
  assert.deepStrictEqual(S.cells({ ...data([]), lib: "MPL", servers: [] }, "c").lines, { state: "empty" });
  // A server that wrote no coverage.
  assert.strictEqual(S.cells(data([]), "rust-cpp").lines.title, "not set up: this server wrote no coverage in this run");
});

test("a language whose local coverage couldn't be read says why, not that it has no artifact", () => {
  const got = S.cells(data([], { lib: "MPL", servers: [], localOnlyErrors: { "java-native": "GitHub 502 for the artifact" } }), "java-native");
  assert.deepStrictEqual([got.lines.state, got.lines.title], ["err", "GitHub 502 for the artifact"]);
  assert.match(S.cells(data([], { lib: "MPL", servers: [] }), "java-native").lines.title, /no local-coverage-mpl artifact/);
});

test("a run that covered none of the library's files is not set up", () => {
  const c = cov({ server: lines({ "other/x.rs": { 1: 1 } }), local: null });
  const got = S.cells(data([c]), "rust");
  assert.strictEqual(got.lines.state, "none");
  assert.match(got.lines.title, /covered none of the library's own files/);
});

// The PR changes lines 3 and 4 of esdk/src/a.rs: the local tests ran line 3, and nothing ran line 4.
const changedCov = changes => {
  const c = cov();
  c.changedFiles = S.mergeFiles(c, "esdk", ["esdk/shims/aws-esdk-cpp"], new Map(Object.entries(changes)));
  return c;
};

test("for a PR, both cells count only the lines it adds or changes", () => {
  const got = S.cells(data([changedCov({ "esdk/src/a.rs": new Set([3, 4]) })]), "rust");
  assert.deepStrictEqual([got.lines.text, got.lines.title], ["50%", "1 of 2 changed lines\ntest server 0% · local tests 50%"]);
  // Line 3 has two branch sides, and the local tests took one.
  assert.deepStrictEqual([got.branches.text, got.branches.title], ["50%", "1 of 2 changed branch sides\ntest server 0% · local tests 50%"]);
  // A file whose patch GitHub left out counts all of its lines.
  assert.strictEqual(S.cells(data([changedCov({ "esdk/src/a.rs": null })]), "rust").lines.text, "75%");
});

test("a PR that changes none of the counted lines, or no line with a branch, says no changes", () => {
  const none = S.cells(data([changedCov({ "esdk/src/other.rs": new Set([1]) })]), "rust");
  assert.deepStrictEqual([none.lines.state, none.lines.text, none.branches.text], ["zero", "no changes", "no changes"]);
  // Line 1 ran on the test server and has no branches.
  const noBranch = S.cells(data([changedCov({ "esdk/src/a.rs": new Set([1]) })]), "rust");
  assert.deepStrictEqual([noBranch.lines.state, noBranch.branches.text], ["pass", "no changes"]);
  assert.strictEqual(noBranch.branches.title, "This PR changes no branches that this coverage counts.");
});

test("tooltips write shares as whole percent rounded down, like the cells", () => {
  // The test server ran 2 of the 3 library lines, so the split reads 66%, not 66.7%.
  const c = cov({ local: null, server: lines({ "esdk/src/a.rs": { 1: 1, 2: 1, 3: 0 } }), serverBranches: new Map() });
  c.files = S.mergeFiles(c, "esdk", []);
  assert.strictEqual(S.cells(data([c]), "rust").lines.title, "2 of 3 lines\ntest server 66% · local tests 0%\nno local test coverage at abcdef1");
  assert.strictEqual(S.pctText(998, 1000), "99%");
});

test("a commit's local coverage artifacts come from the commit's one read of the repository's artifacts", async () => {
  const repo = "aws/aws-crypto-tools-rust", sha = "9".repeat(40), asked = [];
  const art = (id, name, run, day) => ({ id, name, expired: false, created_at: `2026-12-${day}T01:00:00Z`, workflow_run: { id: run } });
  const was = global.ghJson;
  global.ghJson = async path => {
    asked.push(path);
    if (path === `repos/${repo}/actions/runs?head_sha=${sha}&per_page=100&page=1`) return { workflow_runs: [90, 91, 92, 93, 94, 95, 96].map(id => ({ id, created_at: "2026-12-10T00:00:00Z" })) };
    if (path === `repos/${repo}/actions/artifacts?per_page=100&page=1`)
      return { artifacts: [art(3, "local-coverage-mpl", 91, 12), art(2, "local-coverage-mpl", 90, 11), art(1, "other", 90, 11), ...Array.from({ length: 97 }, (_, i) => art(100 + i, "x", 1, "09"))] };
    throw new Error("no reply for " + path);
  };
  try {
    const got = await S.localArtifacts(repo, sha, null);
    assert.deepStrictEqual([...got].map(([n, a]) => [n, a.id, a.runUrl]), [["local-coverage-mpl", 3, `https://github.com/${repo}/actions/runs/91`]]);
    assert.ok(asked.every(p => !/\/runs\/\d+\/artifacts/.test(p)), asked.join("\n"));
  } finally { global.ghJson = was; }
});
