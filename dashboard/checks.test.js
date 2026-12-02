// Run with: node --test dashboard/checks.test.js
// Tests the rules in checks.js that every check page uses for a PR: the lines a patch changes, which
// files are a library's code, and the code a PR is about. GitHub is a stand-in.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const C = require("./checks.js");

const RUST = "aws/aws-crypto-tools-rust";
const files = (...names) => names.map(filename => ({ filename }));
// checks.js calls loader.js's ghJson, a global in the browser.
const REPLIES = {
  [`repos/${RUST}/pulls/1`]: { body: "" },
  [`repos/${RUST}/pulls/1/files?per_page=100&page=1`]: files("esdk/Makefile", "esdk/test-server/src/k.rs", "mpl/src/k.rs"),
  [`repos/${RUST}/pulls/2`]: { body: "" },
  [`repos/${RUST}/pulls/2/files?per_page=100&page=1`]: files("esdk/test-server/src/k.rs"),
  [`repos/${RUST}/pulls/3`]: { body: "" },
  [`repos/${RUST}/pulls/3/files?per_page=100&page=1`]: files(".github/workflows/ci.yml"),
  [`repos/${RUST}/pulls/4/files?per_page=100&page=1`]: [{ filename: "mpl/src/k.rs", patch: "@@ -1 +1 @@\n-a\n+b" }, { filename: "big.rs" }],
  [`repos/${C.COMMONS_REPO}/pulls/5`]: { body: "Tests.\n```\nTest-Server-Override: aws/aws-crypto-tools-rust#1\n```\n" },
  [`repos/${C.COMMONS_REPO}/pulls/6`]: { body: "" },
};
global.ghJson = async path => {
  if (!(path in REPLIES)) throw new Error("no reply for " + path);
  return structuredClone(REPLIES[path]);
};

test("a patch's added and changed lines are numbered as in the PR's version of the file", () => {
  const patch = "@@ -1,3 +1,4 @@\n a\n-b\n+B\n+c\n d\n@@ -10,2 +11,2 @@ fn x() {\n x\n-y\n+Y\n\\ No newline at end of file";
  assert.deepStrictEqual([...C.addedLines(patch)], [2, 3, 12]);
});

test("each file a PR changes maps to its changed lines, or to null when GitHub left out its patch", async () => {
  const got = await C.prChanges({ repo: RUST, n: 4 });
  assert.deepStrictEqual([...got.get("mpl/src/k.rs")], [1]);
  assert.strictEqual(got.get("big.rs"), null);
});

test("a library's code is its source files, not its tests, test servers, examples, benchmarks or build files", () => {
  const code = ["mpl/src/aws_kms/aws_kms_keyring.rs", "src/main/java/A.java", "dafny/src/Index.dfy", "modules/kms/src/index.ts"];
  const notCode = ["mpl/tests/t.rs", "esdk/test-server/src/keyring.rs", "test-server/mpl/go-v1-server/wire.go", "esdk/examples/a.rs",
    "esdk/Makefile", "src/test/java/ATest.java", "go/a_test.go", "TestVectors/x.dfy", "esdk/benches/b.rs", "mpl/.duvet/config.toml"];
  assert.deepStrictEqual(code.filter(C.isLibraryCode), code);
  assert.deepStrictEqual(notCode.filter(C.isLibraryCode), []);
});

test("a PR is about the code whose source it changes, else the code whose folders it changes, else its repository's", async () => {
  const scope = async source => [...await C.scopeFor(source)].sort();
  // Its source change is in mpl/; esdk/ gets only a Makefile and a test server change.
  assert.deepStrictEqual(await scope(`${RUST}#1`), ["MPL|rust"]);
  assert.deepStrictEqual(await scope(`${RUST}#2`), ["ESDK|rust"]);
  assert.deepStrictEqual(await scope(`${RUST}#3`), ["ESDK|rust", "ESDK|rust-cpp", "MPL|rust", "Primitives|rust"]);
});

test("a commons PR is about the PRs its Test-Server-Override line names, or all of the code when it names none", async () => {
  assert.deepStrictEqual([...await C.scopeFor("#5")], ["MPL|rust"]);
  assert.strictEqual((await C.scopeFor("#6")).size, C.IMPLEMENTATIONS.length);
  assert.strictEqual(await C.scopeFor(""), null);
});
