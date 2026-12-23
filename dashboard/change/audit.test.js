// Run with: node --test dashboard/change/audit.test.js
// Tests: reading real ESDK messages (testdata/esdk-messages.json, public test vectors) into their parts, a run file
// made by hand as a walk of messages, and the pages that draw it (things.js): a test's runs, one run, a whole test
// server run and a test method's runs.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const A = require("./audit.js");
const Cases = require("./cases.js");
const L = require("./links.js");
const P = require("./problems.js");
const T = require("./things.js");

const VECTORS = JSON.parse(fs.readFileSync(path.join(__dirname, "testdata", "esdk-messages.json"), "utf8")).messages;
const bytes = b64 => new Uint8Array(Buffer.from(b64, "base64"));

test("a real message reads as its suite, its encrypted data keys, its frames and its signature, to its last byte", () => {
  for (const v of VECTORS) {
    const b = bytes(v.base64), m = A.parseMessage(b);
    assert.strictEqual(m.suite.id, `0x${v.algorithmSuiteId}`);
    assert.strictEqual(m.version, v.algorithmSuiteId === "0578" ? 2 : 1);
    assert.strictEqual(m.keys.length, 1);
    assert.match(m.keys[0].provider, /^aws-raw-vectors-persistent-aes/);
    // Every part read adds up to the message: a part read at the wrong size would end elsewhere.
    assert.strictEqual(m.headerBytes + m.bodyBytes + (m.signature ? 2 + m.signature : 0), b.length);
    assert.strictEqual(m.cut, false);
    assert.ok(m.signature > 0);
  }
});

test("a message cut inside its body keeps its header and says it is cut; bytes that aren't a message read as none", () => {
  const b = bytes(VECTORS[1].base64), whole = A.parseMessage(b), cut = A.parseMessage(b.subarray(0, whole.headerBytes + 100), b.length);
  assert.deepStrictEqual([cut.cut, cut.suite, cut.keys, cut.messageId, cut.size], [true, whole.suite, whole.keys, whole.messageId, b.length]);
  assert.strictEqual(A.parseMessage(b.subarray(0, 20)), null);
  assert.strictEqual(A.parseMessage(new TextEncoder().encode("hello")), null);
});

// A round trip: java encrypts, asking MockKms for a data key, and python decrypts.
const MESSAGE = VECTORS[1].base64;
const blob = (b64, sha) => ({ base64: b64, size: Buffer.from(b64, "base64").length, sha256: sha });
const HELLO = blob(Buffer.from("hello").toString("base64"), "2cf2");
const SOURCE = [
  "class RoundTripTests {",
  "    @ParameterizedTest",
  "    void roundTrip(Pair pair) {",
  "        // java encrypts: succeeds",
  "        var ct = pair.encryptor().encrypt(PLAINTEXT);",
  "",
  "        //= spec/client-apis/decrypt.md#behavior",
  "        //# It MUST return the plaintext.",
  "        // python decrypts: returns the plaintext",
  "        var pt = pair.decryptor().decrypt(ct);",
  "    }",
  "}"];
const runFile = (decrypted, result = "passed") => ({ schema: 1, testClass: "a.RoundTripTests", test: "roundTrip", displayName: "round trip AES-256 java-v1->python-v1",
  uniqueId: "[engine:junit-jupiter]/[test-template-invocation:#3]", servers: ["java-v1", "python-v1"], result, ...(result === "failed" ? { message: "AssertionFailedError: expected the plaintext" } : {}),
  calls: [
    { kind: "server", party: "java-v1", op: "Encrypt", start: 1, end: 9, file: "RoundTripTests.java", line: 5, input: { plaintext: HELLO, encryptionContext: { purpose: "test" } }, output: { ciphertext: blob(MESSAGE, "aa") } },
    { kind: "service", party: "MockKms", op: "GenerateDataKey", start: 2, end: 3, request: { KeyId: "arn:k", NumberOfBytes: 32 }, output: { KeyId: "arn:k", Plaintext: "AAAA" } },
    { kind: "server", party: "python-v1", op: "Decrypt", start: 10, end: 12, file: "RoundTripTests.java", line: 10, input: { ciphertext: blob(MESSAGE, "aa") },
      ...(decrypted ? { output: { plaintext: decrypted } } : { error: { type: "ESDKClientError", message: "bad tag", fields: { message: "bad tag", kind: "AwsCryptographicMaterialProvidersException" } } }) }] });

test("a round trip's run is a flow: a step per call, from the test to each server and from a server to MockKms, and the ciphertext the test handed on", () => {
  const r = A.compactRun(runFile(HELLO), "ESDK", "java-v1+python-v1/RoundTripTests.roundTrip.3.json"), w = A.walkOf(r, name => name === "RoundTripTests.java" ? SOURCE : null);
  assert.deepStrictEqual([r.name, r.lang, r.file], ["round trip AES-256", "java>python", "java-v1+python-v1/RoundTripTests.roundTrip.3.json"]);
  assert.deepStrictEqual(w.steps.map(s => [s.text, s.state, s.group]), [
    ["1. the test → java-v1 server: Encrypt", "ok", "java encrypts: succeeds"],
    ["2. java-v1 server → MockKms: GenerateDataKey", "ok", "java encrypts: succeeds"],
    ["3. the test → python-v1 server: Decrypt", "ok", "python decrypts: returns the plaintext"],
    ["4. The plaintext came back the same", "ok", ""]]);
  assert.deepStrictEqual(w.flow.parts.map(p => [p.id, p.label, p.sub]), [["test", "the test", "RoundTripTests"], ["srv:java-v1", "java-v1 server", "ESDK, Java"],
    ["srv:python-v1", "python-v1 server", "ESDK, Python"], ["rec:0", "ciphertext", "held by the test"], ["svc:MockKms", "MockKms", "a fake service"]]);
  // The ciphertext java returned is the one python was sent: the step that makes it picks it, and the step that
  // sends it on marks it.
  assert.deepStrictEqual([w.steps[0].flow.main, w.steps[0].flow.marks, w.steps[2].flow.marks], ["rec:0", { "rec:0": "new" }, { "rec:0": "handed on" }]);
  assert.strictEqual(w.steps[0].sub, "sent from line 5 of the test");
  assert.deepStrictEqual(w.steps[0].parts.map(p => p.text), ["sent plaintext: “hello”", "sent encryptionContext: purpose=test", "got ciphertext: an ESDK message, 10,751 bytes"]);
  // MockKms's base64 fields are blobs too.
  assert.deepStrictEqual(w.steps[1].parts.map(p => p.text), ["sent KeyId: arn:k", "sent NumberOfBytes: 32", "got KeyId: arn:k", "got Plaintext: 3 bytes, starting 000000"]);
  assert.deepStrictEqual(w.groups.map(g => [g.text, g.steps]), [["java encrypts: succeeds", [0, 1]], ["python decrypts: returns the plaintext", [2]]]);
  // The ciphertext's side lists its message's parts, and the path it took up to the step shown.
  const ct = A.partAt(w.flow, r, "rec:0", 0);
  assert.ok(ct.props.some(x => /AES_256_GCM_HKDF_SHA512_COMMIT_KEY_ECDSA_P384/.test(x.text)) && ct.props.some(x => /^encrypted data key 1 of 1: from aws-raw-vectors-persistent-aes/.test(x.text)));
  assert.deepStrictEqual(ct.path.map(x => [x.name, x.reached]), [["made", true], ["handed on", false]]);
  assert.deepStrictEqual(A.partAt(w.flow, r, "rec:0", 2).path.map(x => x.reached), [true, true]);
  assert.strictEqual(w.start, 0);
});

test("an input that names a KMS key or a table no call reaches is a dashed part that says no call is recorded", () => {
  const r = A.compactRun({ schema: 1, testClass: "a.T", test: "t", displayName: "t java-v3", servers: ["java-v3"], result: "passed", calls: [
    { kind: "server", party: "java-v3", op: "CreateTransformsClient", start: 0, end: 1, input: { tableName: "Table1", keyring: { AwsKms: { kmsKeyId: "arn:aws:kms:us-west-2:1:key/k" } } }, output: { id: "c1" } }] }, "DB-ESDK");
  const f = A.walkOf(r).flow;
  assert.deepStrictEqual(f.parts.filter(p => p.dashed).map(p => [p.label, p.sub]), [["DynamoDB table", "no call recorded"], ["KMS", "no call recorded"]]);
  assert.match(A.partAt(f, r, f.parts.find(p => p.label === "KMS").id, 0).about, /^The KMS key arn:aws:kms:us-west-2:1:key\/k, named in the input of step 1\. The run file records no call to it/);
  // A run where MockKms answers the KMS requests has no KMS part of its own.
  assert.ok(!A.walkOf(A.compactRun(runFile(HELLO), "ESDK")).flow.parts.some(p => p.dashed));
});

test("a failing run opens at the call that went wrong, its arrow and the part it called red, and its last step says the test fails", () => {
  const r = A.compactRun(runFile(null, "failed"), "ESDK"), w = A.walkOf(r);
  assert.strictEqual(w.start, 2);
  assert.deepStrictEqual([w.steps[2].text, w.steps[2].state, w.steps[2].parts.map(p => p.text)],
    ["3. the test → python-v1 server: Decrypt", "bad", ["sent ciphertext: an ESDK message, 10,751 bytes", "got ESDKClientError: bad tag", "kind: AwsCryptographicMaterialProvidersException"]]);
  assert.deepStrictEqual([w.steps[3].text, w.steps[3].sub], ["4. The test fails", "AssertionFailedError: expected the plaintext"]);
  const h = Cases.walkHtml(w), shown = h.split('<div class="walkstep"').find(x => /^[^>]*data-walk-step[^>]*data-main="srv:python-v1"[^>]*>/.test(x) && !/^[^>]* hidden>/.test(x));
  assert.match(h, /data-walk data-at="2"/);
  assert.ok(shown, "the step shown is the failing one");
  assert.match(shown, /<g class="arrow lit err"><path [^>]*marker-end="url\(#fl-err\)"\/><text[^>]*>3\. Decrypt<\/text>/);
  assert.match(shown, /data-flow-part="srv:python-v1"><rect [^>]*class="frame on bad"/);
});

test("a click on a part shows its side at every step, and back goes to each step's own part", () => {
  const el = (data = {}, kids = {}) => ({ dataset: data, hidden: false, textContent: "", value: "", querySelectorAll: q => kids[q] || [], querySelector: () => null,
    classList: { on: new Set(), toggle(c, v) { v ? this.on.add(c) : this.on.delete(c); } } });
  const panels = () => [el({ flowPanel: "test" }), el({ flowPanel: "srv:java-v1" })];
  const p0 = panels(), p1 = panels();
  const steps = [el({ walkStep: "", main: "test" }, { "[data-flow-panel]": p0 }), el({ walkStep: "", main: "srv:java-v1" }, { "[data-flow-panel]": p1 })];
  const walk = el({ at: "0" }, { "[data-walk-step]": steps });
  const click = t => { t.closest = q => q === "[data-walk]" ? walk : t; on.click({ target: t, preventDefault() {}, stopPropagation() {} }); };
  const on = {};
  Cases.wireWalks({ addEventListener: (k, f) => { on[k] = f; } });
  click(el({ walkGo: "1" }));
  assert.deepStrictEqual(p1.map(p => p.hidden), [true, false]);
  click(el({ flowPart: "test" }));
  assert.deepStrictEqual(p1.map(p => p.hidden), [false, true]);
  click(el({ walkGo: "-1" }));
  assert.deepStrictEqual(p0.map(p => p.hidden), [false, true]);
  click(el({ flowUnpick: "" }));
  click(el({ walkGo: "1" }));
  assert.deepStrictEqual(p1.map(p => p.hidden), [true, false]);
});

// A change whose ESDK test server run ran the round trip in two pairs, one failing, with their run files.
function auditLinks() {
  const file = "esdk/test-server/tests/src/test/java/a/RoundTripTests.java";
  const runs = [A.compactRun(runFile(HELLO), "ESDK"), A.compactRun({ ...runFile(null, "failed"), displayName: "round trip AES-256 python-v1->java-v1" }, "ESDK")];
  return L.build({ source: "#9", stale: [], sources: [{ repo: "aws/aws-crypto-tools-commons", sha: "s9", path: file, text: SOURCE.join("\n") }], fuzz: {}, coverage: {}, prs: [], codebases: [],
    runs: { ESDK: { state: "done", url: "u", repo: "aws/aws-crypto-tools-commons", sha: "abcdef123", id: 77, at: "2026-12-23T10:00:00Z", conclusion: "failure", langs: ["java", "python"], bugCatalog: {}, servers: [],
      cases: [{ c: "RoundTripTests", m: "roundTrip", n: "round trip AES-256", pair: true, r: [[1, 1, 0, 0, 0], [1, 1, 0, 0, 0]], p: { "java>python": [1, 0, 0, 0], "python>java": [0, 1, 0, 0] }, why: {}, err: {} }] } },
    testRuns: { ESDK: runs } });
}

test("a test's page steps through its failing run first, and its grid of runs opens each one", () => {
  const links = auditLinks(), t = links.tests.find(x => x.cls === "RoundTripTests"), v = T.viewOf(links, P.problemsOf(links), "test", t.id);
  const one = v.sections.find(s => s.id === "audit"), every = v.sections.find(s => s.id === "audits");
  assert.strictEqual(one.name, "A failing run, message by message");
  assert.deepStrictEqual([one.shown[0].text, one.shown[0].open.kind], ["round trip AES-256, python encrypts, java decrypts", "trun"]);
  const grid = every.shown[0].children[0].grid;
  assert.deepStrictEqual([grid.cols, grid.rows.map(r => [r.name, r.cells.map(c => c.text)])],
    [["java", "python"], [["round trip AES-256 · python encrypts", ["fails", "–"]], ["round trip AES-256 · java encrypts", ["–", "passes"]]]]);
  const run = T.viewOf(links, [], "trun", grid.rows[1].cells[1].open.id);
  assert.strictEqual(run.title, "RoundTripTests: round trip AES-256, java encrypts, python decrypts");
  assert.ok(run.sections[0].shown.find(i => i.walk).walk.flow);
});

test("a test server run's page lists every test by class and method, failing first, and a method lists its runs", () => {
  const links = auditLinks(), v = T.viewOf(links, [], "cirun", "ESDK");
  assert.deepStrictEqual(v.sections[0].shown.map(i => [i.text, i.sub]), [["Ended: failure on GitHub", "run 77 · at abcdef1 · started 2026-12-23 10:00 UTC"], ["2 run files, 1 of them fails", "in java and python"]]);
  const cls = v.sections.find(s => s.id === "tests").shown[0];
  assert.deepStrictEqual([cls.text, cls.sub, cls.children.map(c => [c.text, c.sub, c.open.kind])], ["RoundTripTests", "2 runs, 1 fails", [["round trip", "2 runs, 1 fails", "tname"]]]);
  const m = T.viewOf(links, [], "tname", cls.children[0].open.id);
  assert.deepStrictEqual(m.sections[0].shown.map(i => [i.text, i.open.kind]), [["round trip AES-256, python encrypts, java decrypts: fails", "trun"], ["round trip AES-256, java encrypts, python decrypts: passes", "trun"]]);
});

test("a structure's fields are lines under its field, and a list of structures is one line per item", () => {
  const r = A.compactRun({ schema: 1, testClass: "a.K", test: "t", displayName: "t java-v1", servers: ["java-v1"], result: "passed", calls: [
    { kind: "server", party: "java-v1", op: "OnEncrypt", start: 0, end: 1, input: { materials: { algorithmSuiteId: "ALG_X", encryptionContext: { a: "b" }, encryptedDataKeys: [{ keyProviderId: "aws-kms", ciphertext: blob("AAEC", "x") }] } },
      output: { keys: [], ids: ["k1", "k2"] } }] }, "MPL");
  const w = A.walkOf(r);
  assert.deepStrictEqual(w.steps[0].parts.slice(0, 1), [{ text: "sent materials:", lines: ["algorithmSuiteId: ALG_X", "encryptionContext: a=b", "encryptedDataKeys: 1 item: keyProviderId: aws-kms · ciphertext: 3 bytes, starting 000102"] }]);
  assert.deepStrictEqual(w.steps[0].parts.slice(1).map(p => p.text), ["got keys: none", 'got ids: ["k1","k2"]']);
});

test("each Decrypt's plaintext is checked against the Encrypt before it, and one that differs is named", () => {
  const other = blob(Buffer.from("other").toString("base64"), "9f");
  const call = (op, io) => ({ kind: "server", party: "java-v1", op, start: 0, end: 0, ...io });
  const run = (back) => A.compactRun({ schema: 1, testClass: "a.T", test: "t", displayName: "t java-v1", servers: ["java-v1"], result: "passed", calls: [
    call("Encrypt", { input: { plaintext: HELLO }, output: { ciphertext: blob("AQ==", "c1") } }), call("Decrypt", { input: {}, output: { plaintext: HELLO } }),
    call("Encrypt", { input: { plaintext: other }, output: { ciphertext: blob("Ag==", "c2") } }), call("Decrypt", { input: {}, output: { plaintext: back } })] }, "ESDK");
  assert.deepStrictEqual(A.resultOf(run(other)).text, "Each of the 2 plaintexts came back the same");
  assert.deepStrictEqual([A.resultOf(run(HELLO)).text, A.resultOf(run(HELLO)).sub], ["The plaintext came back different", "sent “other”, got “hello”"]);
});

test("a failing run's page starts with the text for Kiro and what went wrong; a test's signals count its run files and MockKms requests", () => {
  const links = auditLinks(), t = links.tests.find(x => x.cls === "RoundTripTests");
  const failing = t.testRuns.find(r => r.result === "failed"), v = T.viewOf(links, [], "trun", `${failing.lib}|${failing.cls}|${failing.display}`);
  assert.deepStrictEqual(v.sections.map(s => s.id).slice(0, 3), ["kiro", "wrong", "story"]);
  assert.deepStrictEqual(v.sections[1].shown.slice(0, 3).map(i => [i.text, i.state]), [
    ["Step 3 of 3: Decrypt to python-v1 threw ESDKClientError: bad tag", "bad"], ["The test says: AssertionFailedError: expected the plaintext", "bad"], ["The same input in other languages", "info"]]);
  assert.match(v.sections[0].shown[0].copy, /^RoundTripTests\.roundTrip fails: python encrypts, java decrypts \(#9\)\.\nInput: round trip AES-256\.\nFirst wrong step: 3 of 3, Decrypt to the python-v1 server, sent from RoundTripTests\.java line 10\.\nSent: ciphertext an ESDK message, 10,751 bytes\.\nGot: ESDKClientError: bad tag\./);
  // A passing run has neither.
  const passing = t.testRuns.find(r => r.result === "passed");
  assert.deepStrictEqual(T.viewOf(links, [], "trun", `${passing.lib}|${passing.cls}|${passing.display}`).sections[0].id, "story");
  const sig = T.viewOf(links, [], "test", t.id).sections.find(s => s.id === "signals").shown.map(i => i.text);
  assert.ok(sig.includes("2 run files record each call it sent a server and what came back") && sig.includes("2 runs hand data from one language to another") && sig.includes("Its runs record 2 requests to MockKms"), sig.join(" | "));
});
