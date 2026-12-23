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

test("a round trip's run is its messages in order: each request, the MockKms call inside it, and each response", () => {
  const r = A.compactRun(runFile(HELLO), "ESDK"), w = A.walkOf(r, name => name === "RoundTripTests.java" ? SOURCE : null);
  assert.deepStrictEqual([r.name, r.lang], ["round trip AES-256", "java>python"]);
  assert.deepStrictEqual(w.steps.map(s => [s.text, s.state, s.group]), [
    ["1. The test → java: Encrypt", "ok", "java encrypts: succeeds"],
    ["2. java → MockKms: GenerateDataKey", "ok", "java encrypts: succeeds"],
    ["3. MockKms → java: reply", "ok", "java encrypts: succeeds"],
    ["4. java → The test: Encrypt result", "ok", "java encrypts: succeeds"],
    ["5. The test → python: Decrypt", "ok", "python decrypts: returns the plaintext"],
    ["6. python → The test: Decrypt result", "ok", "python decrypts: returns the plaintext"],
    ["7. The plaintext came back the same", "ok", ""]]);
  assert.deepStrictEqual(w.sequence.parties, ["The test", "java", "MockKms", "python"]);
  assert.deepStrictEqual(w.sequence.arrows.map(a => [a.from, a.to]), [[0, 1], [1, 2], [2, 1], [1, 0], [0, 3], [3, 0]]);
  assert.strictEqual(w.steps[0].sub, "sent from line 5 of the test");
  assert.deepStrictEqual(w.steps[0].parts.map(p => p.text), ["plaintext: “hello”", "encryptionContext: purpose=test"]);
  // The ciphertext lists its message's parts.
  const ct = w.steps[3].parts[0];
  assert.match(ct.text, /^ciphertext: an ESDK message, 10,751 bytes$/);
  assert.ok(ct.lines.some(l => /AES_256_GCM_HKDF_SHA512_COMMIT_KEY_ECDSA_P384/.test(l)) && ct.lines.some(l => /^encrypted data key 1 of 1: from aws-raw-vectors-persistent-aes/.test(l)));
  // MockKms's base64 fields are blobs too.
  assert.deepStrictEqual(w.steps[2].parts.map(p => p.text), ["KeyId: arn:k", "Plaintext: 3 bytes, starting 000000"]);
  assert.deepStrictEqual(w.groups.map(g => [g.text, g.steps]), [["java encrypts: succeeds", [0, 1, 2, 3]], ["python decrypts: returns the plaintext", [4, 5]]]);
  assert.strictEqual(w.start, 0);
});

test("a failing run opens at the response that went wrong, and its last step says the test fails", () => {
  const r = A.compactRun(runFile(null, "failed"), "ESDK"), w = A.walkOf(r);
  assert.strictEqual(w.start, 5);
  assert.deepStrictEqual([w.steps[5].text, w.steps[5].state, w.steps[5].parts.map(p => p.text)],
    ["6. python → The test: error: ESDKClientError", "bad", ["ESDKClientError: bad tag", "kind: AwsCryptographicMaterialProvidersException"]]);
  assert.deepStrictEqual([w.steps[6].text, w.steps[6].sub], ["7. The test fails", "AssertionFailedError: expected the plaintext"]);
  assert.strictEqual(w.sequence.arrows[5].error, true);
  // The page opens at that step, with its arrow lit, and Next lights the next arrow.
  const h = Cases.walkHtml(w);
  assert.match(h, /data-walk data-at="5"/);
  assert.match(h, /<g class="arrow err lit" data-walk-arrow="5">/);
  assert.strictEqual((h.match(/<div class="walkstep"[^>]*data-arrow="5"(?! hidden)>/g) || []).length, 1);
});

test("Next lights the next step's arrow and dims the one before", () => {
  const el = (data = {}) => ({ dataset: data, hidden: false, textContent: "", value: "", classList: { on: new Set(), toggle(c, v) { v ? this.on.add(c) : this.on.delete(c); } } });
  const steps = [el({ walkStep: "", arrow: "0" }), el({ walkStep: "", arrow: "1" })], arrows = [el({ walkArrow: "0" }), el({ walkArrow: "1" })], next = el({ walkGo: "1" });
  const kids = { "[data-walk-step]": steps, "[data-walk-arrow]": arrows };
  const walk = { ...el(), querySelectorAll: q => kids[q] || [], querySelector: () => null };
  next.closest = q => q === "[data-walk]" ? walk : next;
  const on = {};
  Cases.wireWalks({ addEventListener: (k, f) => { on[k] = f; } });
  on.click({ target: next, preventDefault() {}, stopPropagation() {} });
  assert.deepStrictEqual(arrows.map(a => a.classList.on.has("lit")), [false, true]);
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
  assert.ok(run.sections[0].shown.find(i => i.walk).walk.sequence);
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
  assert.deepStrictEqual(w.steps[0].parts, [{ text: "materials:", lines: ["algorithmSuiteId: ALG_X", "encryptionContext: a=b", "encryptedDataKeys: 1 item: keyProviderId: aws-kms · ciphertext: 3 bytes, starting 000102"] }]);
  assert.deepStrictEqual(w.steps[1].parts.map(p => p.text), ["keys: none", 'ids: ["k1","k2"]']);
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
