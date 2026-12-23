// Tests the test server summary's counting: serversOf adds up a run's cases per server, and cells
// turns one library's data into the cell of one language. Run with: node --test dashboard/summaries/tests.test.js
const test = require("node:test");
const assert = require("node:assert");
global.Checks = require("../checks.js");
require("./tests.js");
const T = Checks.summaries.tests;

// Two cases on servers java and rust. Each r row is [passed, failed, not supported, skipped by the
// other server, skipped].
const decl = { servers: [{ language: "java", bugs: ["b1", "b2"] }, { language: "rust", bugs: [] }] };
const results = {
  langs: ["java", "rust", "(none)"],
  cases: [
    { r: [[5, 0, 1, 0, 2], [7, 0, 0, 0, 0], [0, 0, 0, 0, 0]], why: { "KNOWN BUG b1": { java: 2 } } },
    { r: [[3, 0, 0, 0, 0], [0, 1, 0, 0, 0], [0, 0, 0, 0, 0]], why: {}, stale: { b3: "java" } },
  ],
};
const done = servers => ({ lib: "ESDK", source: "", state: "done", servers });

test("serversOf adds up each server and counts the known bugs that skipped tests, and stale ones", () => {
  const s = T.serversOf(decl, results);
  assert.deepStrictEqual(Object.keys(s), ["java", "rust"]);
  // b2 is declared but skipped nothing in this run, so it is not counted.
  assert.deepStrictEqual(s.java, { t: [8, 0, 1, 0, 2], bugRuns: 2, bugs: ["b1", "b3"] });
  assert.deepStrictEqual(s.rust, { t: [7, 1, 0, 0, 0], bugRuns: 0, bugs: [] });
});

test("a server with known bugs is amber with the bug count; a failure is red", () => {
  const data = done(T.serversOf(decl, results));
  const java = T.cells(data, "java").tests;
  assert.strictEqual(java.state, "warn");
  assert.strictEqual(java.text, "8 passed");
  assert.strictEqual(java.sub, "2 known bugs");
  const rust = T.cells(data, "rust").tests;
  assert.deepStrictEqual([rust.state, rust.text, rust.sub], ["fail", "1 failed", undefined]);
});

test("all passed, and none ran", () => {
  const data = done({ go: { t: [4, 0, 0, 0, 0], bugRuns: 0, bugs: [] }, net: { t: [0, 0, 9, 0, 3], bugRuns: 0, bugs: [] } });
  assert.strictEqual(T.cells(data, "go").tests.state, "pass");
  assert.ok(!("sub" in T.cells(data, "go").tests));
  assert.strictEqual(T.cells(data, "go").tests.text, "4 passed");
  assert.deepStrictEqual([T.cells(data, "net").tests.state, T.cells(data, "net").tests.text], ["warn", "off"]);
  const none = done({ net: { t: [0, 0, 2, 0, 3], bugRuns: 0, bugs: [] } });
  assert.deepStrictEqual([T.cells(none, "net").tests.state, T.cells(none, "net").tests.text], ["zero", "none ran"]);
});

test("when main's newest run failed, a cell says it is the last passing run's, in its tooltip and facts", () => {
  const newer = { url: "https://github.com/r/1", conclusion: "failure", sha: "6e86a41" };
  const data = { ...done({ go: { t: [4, 0, 0, 0, 0], bugRuns: 0, bugs: [] } }),
    run: { note: "newest main run: failure (6e86a41), so this is the last passing one", newer } };
  const go = T.cells(data, "go").tests;
  assert.match(go.title, /\nnewest main run: failure \(6e86a41\), so this is the last passing one$/);
  assert.deepStrictEqual(go.facts.newer, newer);
});

test("a language with code but no server in the run is not in this run; one without code is empty", () => {
  const data = done({});
  assert.deepStrictEqual(T.cells(data, "c").tests, { state: "none", text: "", title: "not in this run" });
  assert.deepStrictEqual(T.cells(data, "java-native").tests, { state: "empty" });
});

test("a server in the run that IMPLEMENTATIONS does not list still gets its cell", () => {
  const data = done({ "java-native": { t: [2, 0, 0, 0, 0], bugRuns: 0, bugs: [] } });
  assert.strictEqual(T.cells(data, "java-native").tests.state, "pass");
});

test("loading, failed and missing runs", () => {
  assert.strictEqual(T.cells({ lib: "ESDK", state: "load" }, "c").tests.state, "load");
  assert.deepStrictEqual(T.cells({ lib: "ESDK", state: "err", error: "boom" }, "c").tests, { state: "err", text: "couldn't read", title: "boom", error: "boom" });
  assert.deepStrictEqual(T.cells({ lib: "MPL", state: "none", reason: "no run yet" }, "go").tests, { state: "none", text: "", title: "no run yet" });
  assert.deepStrictEqual(T.cells({ lib: "ESDK", state: "load" }, "java-native").tests, { state: "empty" });
});

test("S3EC has no test server", async () => {
  const data = await T.load("S3EC", "");
  assert.deepStrictEqual(T.cells(data, "go").tests, { state: "none", text: "", title: "no test server" });
});

// Three cases: one needs no feature, one needs raw-aes-keyring (in the catalog), and one needs
// aws-kms-keyring, which the catalog lacks. The kms case was skipped for known bug b1 on java.
const fdecl = { catalog: ["raw-aes-keyring"], servers: decl.servers };
const fresults = {
  langs: ["java", "rust"],
  cases: [
    { f: [], r: [[1, 0, 0, 0, 0], [1, 0, 0, 0, 0]], why: {} },
    { f: ["raw-aes-keyring"], r: [[2, 0, 0, 0, 0], [0, 1, 0, 0, 0]], why: {} },
    { f: ["aws-kms-keyring"], r: [[0, 0, 0, 0, 3], [4, 0, 0, 0, 0]], why: { "KNOWN BUG b1": { java: 3 } } },
  ],
};

test("every feature the run's cases name gets a row, also one the catalog lacks", () => {
  const { features, byFeature } = T.featuresOf(fdecl, fresults);
  assert.deepStrictEqual(features, [T.NONE, "raw-aes-keyring", "aws-kms-keyring"]);
  assert.strictEqual(byFeature["aws-kms-keyring"].length, 1);
  assert.strictEqual(byFeature[T.NONE].length, 1);
});

test("a feature's cell counts only the known bugs whose skips fall in it, never more than its row", () => {
  const { byFeature } = T.featuresOf(fdecl, fresults);
  const kms = T.featureTotals(fresults, byFeature["aws-kms-keyring"], "aws-kms-keyring", "java");
  assert.deepStrictEqual(kms, { t: [0, 0, 0, 0, 3], bugRuns: 3, bugs: ["b1"] });
  const aes = T.casesCell(T.featureTotals(fresults, byFeature["raw-aes-keyring"], "raw-aes-keyring", "java"), "java", "ESDK");
  assert.deepStrictEqual([aes.state, aes.text, aes.sub], ["pass", "2 passed", undefined]);
  // Its counts as data, for Kiro's side bar.
  assert.deepStrictEqual(T.casesCell(kms, "java", "ESDK").facts, { passed: 0, failed: 0, bugSkips: 3, bugs: ["b1"], unsupported: 0, other: 0 });
  const row = T.serversOf(fdecl, fresults).java;
  for (const f of Object.keys(byFeature))
    assert.ok(T.featureTotals(fresults, byFeature[f], f, "java").bugs.every(id => row.bugs.includes(id)));
});

test("with the feature-gate log, a feature's cell counts only the runs that needed it", () => {
  const c = { f: ["a", "b"], r: [[3, 0, 0, 0, 0]], why: {}, lf: { java: { "E|a": [2, 0, 0, 0, 0], "D|b": [1, 0, 0, 0, 0] } } };
  const r = { langs: ["java"], cases: [c] };
  assert.deepStrictEqual(T.featureTotals(r, [c], "a", "java").t, [2, 0, 0, 0, 0]);
  assert.deepStrictEqual(T.caseCounts(r, c, "java", "b", "E"), [0, 0, 0, 0, 0]);
  assert.deepStrictEqual(T.caseCounts(r, c, "java"), [3, 0, 0, 0, 0]);
});

// The resolution record of a commons run: java built from an MPL branch, rust from the run's checkout.
const record = [
  { component: "library:java", repository: "mpl", reference: "k", commit: "08efcff" + "0".repeat(33) },
  { component: "server:java", repository: "mpl", reference: "k", commit: "08efcff" + "0".repeat(33), path: "s" },
  { component: "library:rust", repository: "aws-crypto-tools-commons", reference: "HEAD", commit: "57f9f4f" + "0".repeat(33) },
  { component: "server:rust", repository: "aws-crypto-tools-commons", reference: "HEAD", commit: "57f9f4f" + "0".repeat(33) },
  { component: "server:go", repository: "mpl", reference: "main", commit: "1".repeat(40) },
  { component: "library:go", repository: "mpl", reference: "k", commit: "2".repeat(40) },
];

test("builtFrom gives each language's library and server, with the repository's owner", () => {
  const b = T.builtFrom({ built: record });
  assert.deepStrictEqual(Object.keys(b), ["java", "rust", "go"]);
  assert.deepStrictEqual(b.java.server, { repo: "aws/mpl", ref: "k", commit: "08efcff" + "0".repeat(33), path: "s" });
  assert.strictEqual(T.builtFrom({}), null);
});

test("offMainText names what is not on main, and the run's own checkout counts as main", () => {
  const b = T.builtFrom({ built: record }), branches = { "aws/mpl": "main" };
  assert.strictEqual(T.offMainText("java", b.java, branches), "java's library and server are built from mpl branch k (08efcff), not main.");
  assert.strictEqual(T.offMainText("go", b.go, branches), "go's library is built from mpl branch k (2222222), not main.");
  assert.strictEqual(T.offMainText("rust", b.rust, branches), "");
  // Until the default branch is read, there is no ⚠.
  assert.strictEqual(T.offMainText("java", b.java, {}), "");
  assert.strictEqual(T.whereText(b.rust.server), "aws-crypto-tools-commons this run's checkout (57f9f4f)");
});

// A commons test file: two KMS tests, one citing the spec, and a helper that is not a test.
const JAVA = `class AwsKmsKeyringTest {
    @KeyringTest(feature = "aws-kms", name = "the KMS client must be provided {0}")
    void kmsClientMustBeProvided(Mpl mpl) {
        //= spec/framework/aws-kms/aws-kms-keyring.md#initialization
        //= type=test
        //# - MUST provide an AWS KMS SDK client
        if (x) { y("}"); }
    }

    @ParameterizedTest(
        name = "the KMS client must be provided twice {0}")
    @MethodSource("targets")
    void twice(LanguageServerTarget t) {
        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //# not a test annotation, so no type=test
    }

    @Test
    void plain() {}

    static Stream<Arguments> targets() {
        //= spec/x.md#y
        //= type=test
    }
}`;

test("javaTests reads each test method's display name and the sections its duvet test annotations cite", () => {
  assert.deepStrictEqual(T.javaTests(JAVA), [
    { method: "kmsClientMustBeProvided", name: "the KMS client must be provided {0}", cites: ["spec/framework/aws-kms/aws-kms-keyring.md#initialization"],
      quotes: { "spec/framework/aws-kms/aws-kms-keyring.md#initialization": "- MUST provide an AWS KMS SDK client" } },
    { method: "twice", name: "the KMS client must be provided twice {0}", cites: [], quotes: {} },
    { method: "plain", name: "", cites: [], quotes: {} },
  ]);
});

test("javaTests joins a quote's //# lines into one line", () => {
  const java = `class K {
    @Test
    void t() {
        //= spec/k.md#ondecrypt
        //= type=test
        //# The keyring MUST
        //# fail.
        x();
    }
}`;
  assert.deepStrictEqual(T.javaTests(java)[0].quotes, { "spec/k.md#ondecrypt": "The keyring MUST fail." });
});

test("quotesOf gives a case the quotes of its method's annotations", () => {
  const classes = { AwsKmsKeyringTest: T.javaTests(JAVA) };
  const cases = [{ id: 0, c: "AwsKmsKeyringTest", n: "the KMS client must be provided" }, { id: 1, c: "AwsKmsKeyringTest", n: "plain()" }];
  assert.deepStrictEqual([...T.quotesOf(cases, classes)], [[0, { "spec/framework/aws-kms/aws-kms-keyring.md#initialization": "- MUST provide an AWS KMS SDK client" }]]);
});

test("citesOf gives a case the method whose display name fits it with the most fixed words", () => {
  const classes = { AwsKmsKeyringTest: T.javaTests(JAVA) };
  const cases = [
    { id: 0, c: "AwsKmsKeyringTest", n: "the KMS client must be provided" },
    { id: 1, c: "AwsKmsKeyringTest", n: "the KMS client must be provided twice" },
    { id: 2, c: "AwsKmsKeyringTest", n: "plain()" },
    { id: 3, c: "OtherTest", n: "the KMS client must be provided" },
  ];
  assert.deepStrictEqual([...T.citesOf(cases, classes)], [[0, ["spec/framework/aws-kms/aws-kms-keyring.md#initialization"]]]);
});

test("a component whose every run a server doesn't support is off there, not none ran", () => {
  const off = T.casesCell({ t: [0, 0, 34, 0, 0], bugRuns: 0, bugs: [] }, "go", "MPL");
  // Off needs a look: none of the component's tests run there (commons #101's 5 languages looked all fine).
  assert.deepStrictEqual([off.state, off.text], ["warn", "off"]);
  assert.match(off.title, /34 not supported\nThis test server turns the feature off/);
  // #101: 33 not supported and 1 skipped for another reason is still off; the tooltip names the other skip.
  const most = T.casesCell({ t: [0, 0, 33, 0, 1], bugRuns: 0, bugs: [] }, "go", "MPL");
  assert.deepStrictEqual([most.text, /1 skipped for another reason/.test(most.title)], ["off", true]);
  // As many other skips as unsupported ones isn't the feature being off, and a known bug skip makes it the bug's.
  assert.strictEqual(T.casesCell({ t: [0, 0, 1, 0, 1], bugRuns: 0, bugs: [] }, "go", "MPL").text, "none ran");
  assert.notStrictEqual(T.casesCell({ t: [0, 0, 5, 0, 2], bugRuns: 2, bugs: ["b"] }, "go", "MPL").text, "off");
});

// Round 46-6: #130's All checks showed go, java and python while the run had five servers: go-transition and
// java-transition had no column, so their results were nowhere.
test("a server named for a language, with no column of its own, is summed into that language's cell and named", () => {
  const s = (p, f) => ({ t: [p, f, 0, 0, 0], bugRuns: 0, bugs: [] });
  const data = { lib: "S3EC", state: "done", servers: { go: s(9, 0), "go-transition": s(4, 1), java: s(9, 0) } };
  const go = T.cells(data, "go").tests;
  assert.deepStrictEqual([go.state, go.text, go.sub], ["fail", "1 failed", "2 servers"]);
  assert.match(go.title, /^go and go-transition in S3EC/);
  assert.strictEqual(T.cells(data, "java").tests.sub, undefined);
});
