// Tests the Smithy conformance cells and the rows and columns of its page's grid.
// Run with: node --test dashboard/summaries/conformance.test.js
const test = require("node:test");
const assert = require("node:assert");
const S = require("./conformance.js");

const crate = (name, result, open = []) => ({ crate: name, result, open, run: null, at: null });

test("every crate passing with no open finding passes", () => {
  const c = S.cells({ crates: { rust: [crate("esdk", "PASS")] } }, "rust").conformance;
  assert.strictEqual(c.state, "pass");
  assert.strictEqual(c.text, "pass");
  assert.strictEqual(c.title, "esdk: pass");
});

test("a failing crate, or one with an open finding, fails the cell", () => {
  const data = { crates: { rust: [crate("esdk", "PASS", [{ id: "E1", message: "x" }]), crate("prim", "FAIL"), crate("mpl", "PASS")] } };
  const c = S.cells(data, "rust").conformance;
  assert.strictEqual(c.state, "fail");
  assert.strictEqual(c.text, "2 of 3 fail");
  assert.strictEqual(c.title, "esdk: fail, 1 open finding\nprim: fail\nmpl: pass");
});

test("a report with no result line can't be read, unless another crate fails", () => {
  assert.deepStrictEqual(S.cells({ crates: { rust: [crate("esdk", "PASS"), crate("mpl", null)] } }, "rust").conformance,
    { state: "err", text: "couldn't read", title: "esdk: pass\nmpl: couldn't read", error: "esdk: pass\nmpl: couldn't read" });
  assert.strictEqual(S.cells({ crates: { rust: [crate("prim", "FAIL"), crate("mpl", null)] } }, "rust").conformance.state, "fail");
});

test("a crate's cell in the detail uses the grid's words", () => {
  assert.deepStrictEqual(S.crateCell(crate("esdk", "PASS")), { state: "pass", text: "pass", title: "esdk: pass" });
  assert.deepStrictEqual(S.crateCell(crate("esdk", "PASS", [{ id: "E1", message: "x" }])),
    { state: "fail", text: "fail", title: "esdk: fail, 1 open finding" });
  assert.deepStrictEqual(S.crateCell(crate("prim", "FAIL")), { state: "fail", text: "fail", title: "prim: fail" });
});

test("loading, no report, a failed read, and code with no check", () => {
  assert.deepStrictEqual(S.cells({ crates: { rust: null } }, "rust").conformance, { state: "load", text: "" });
  assert.deepStrictEqual(S.cells({ crates: { rust: [] } }, "rust").conformance, { state: "none", text: "", title: "not set up" });
  assert.deepStrictEqual(S.cells({ error: "GitHub 500", crates: { rust: [] } }, "rust").conformance,
    { state: "err", text: "couldn't read", title: "GitHub 500", error: "GitHub 500" });
  assert.strictEqual(S.cells({ lib: "ESDK", crates: { rust: [] } }, "java").conformance.state, "none");
});

test("code built from Dafny is generated from the model", () => {
  const c = S.cells({ lib: "MPL", crates: { rust: [] } }, "java").conformance;
  assert.deepStrictEqual([c.state, c.text, c.sub], ["gen", "generated", "from the model"]);
  assert.match(c.title, /smithy-dafny generates this API from the Smithy model/);
});

test("the CI run comes from either kind of artifact", () => {
  assert.strictEqual(S.runUrl("o/r", { workflow_run: { id: 7 } }), "https://github.com/o/r/actions/runs/7");
  assert.strictEqual(S.runUrl("o/r", { run: 8 }), "https://github.com/o/r/actions/runs/8");
  assert.strictEqual(S.runUrl("o/r", {}), null);
});

test("the grid leaves out libraries with no conformance check", () => {
  assert.deepStrictEqual(S.gridOf(null).libs, ["ESDK", "MPL", "DB-ESDK", "Primitives"]);
  assert.deepStrictEqual(S.gridOf(null, "S3EC").libs, []);
  const pr = S.gridOf(new Set(["MPL|rust", "S3EC|java"]));
  assert.deepStrictEqual(pr.libs, ["MPL"]);
  assert.deepStrictEqual(pr.langs, ["rust"]);
  assert.deepStrictEqual(S.gridOf(new Set(["MPL|java-native"])).langs, ["java-native"]);
});

// A small report.md and findings.json in the shape the CI's conformance check writes them.
const REPORT = `# Smithy conformance report

- findings: 4 (2 accepted, 1 open)
- proposed, not yet accepted: 1 findings, 0 out-of-scope shapes
- deferred (tracked, not failing): 0
- stale deviations: 0
- review questions: 2
- result: **FAIL**

## Open findings by check

- doc_missing: 1

## Accepted deviations by reason

- 1 x Counts are usize; they can't be negative.
- 1 x Spans of time are Duration.

## Review questions (answer each with file:line)

- [constraint] \`keyStore#MRDiscovery$region\` (aws_crypto_mpl::key_store::types::MrDiscovery): is {'length': {'min': 1}} enforced on \`region\` (builder, setter or operation)?
- [enum_values] \`materialProviders#AesWrappingAlg\` (aws_crypto_mpl::types::AesWrappingAlg): do the variants' string forms match?

## Public types with no model shape (confirm each is meant to be public)

- \`aws_crypto_mpl::Error\`
`;
const FINDINGS = [
  { check: "setter_type", subject: "mp#Cache$entryCapacity#entry_capacity", message: "`entry_capacity` should take i32", observed: "usize",
    expected: "i32", where: "aws_crypto_mpl::cmc::DefaultCmc", rust_type: "DefaultCmcBuilder", rust_member: "entry_capacity",
    status: "accepted", accepted: "Counts are usize; they can't be negative.", id: "setter_type:a" },
  { check: "member_type", subject: "mp#Cache$ttl", message: "`ttl` targets Long", observed: "Duration", expected: "i64",
    where: "aws_crypto_mpl::cmc::DefaultCmc", rust_type: "DefaultCmc", rust_member: "ttl", status: "accepted",
    accepted: "Spans of time are Duration.", id: "member_type:b" },
  { check: "doc_missing", subject: "keyStore#CreateKeyInput$branchKeyIdentifier", message: "modeled documentation is not in the Rust docs",
    observed: "", expected: "The identifier.", where: "aws_crypto_mpl::key_store::CreateKeyInput", rust_type: "", rust_member: "",
    status: "open", accepted: null, id: "doc_missing:c" },
  { check: "type_missing", subject: "keyStore#KeyStoreException", message: "no public Rust type named KeyStoreException",
    observed: "", expected: "", where: "", rust_type: "KeyStoreException", rust_member: "", status: "proposed", accepted: null, id: "type_missing:d" },
];

test("report.md gives its result, totals, accepted reasons and review questions", () => {
  const r = S.parseReport(REPORT);
  assert.strictEqual(r.result, "FAIL");
  assert.deepStrictEqual(r.totals, { findings: 4, accepted: 2, open: 1, proposed: 1, deferred: 0, stale: 0, questions: 2 });
  assert.deepStrictEqual(r.reasons, [{ n: 1, reason: "Counts are usize; they can't be negative." }, { n: 1, reason: "Spans of time are Duration." }]);
  assert.deepStrictEqual(r.questions[0], { kind: "constraint", subject: "keyStore#MRDiscovery$region",
    rust: "aws_crypto_mpl::key_store::types::MrDiscovery", question: "is {'length': {'min': 1}} enforced on `region` (builder, setter or operation)?" });
  assert.strictEqual(r.questions[1].kind, "enum_values");
  assert.strictEqual(r.questions.length, 2);
});

test("a question line in another shape keeps its whole text", () => {
  const r = S.parseReport("## Review questions\n\n- something else\n");
  assert.deepStrictEqual(r.questions, [{ kind: "", subject: "", rust: "", question: "something else" }]);
  assert.deepStrictEqual(S.parseReport("").totals.findings, null);
});

test("a finding's Rust path names the builder when the finding is on it, then the member", () => {
  const [setter, member, doc, missing] = S.parseArtifact(REPORT, FINDINGS).findings;
  assert.strictEqual(setter.path, "aws_crypto_mpl::cmc::DefaultCmcBuilder::entry_capacity");
  assert.strictEqual(member.path, "aws_crypto_mpl::cmc::DefaultCmc::ttl");
  assert.strictEqual(doc.path, "aws_crypto_mpl::key_store::CreateKeyInput");
  assert.strictEqual(missing.path, "KeyStoreException");
  assert.strictEqual(S.rustPath({ where: "a::Error", rust_type: "Error", rust_member: "from_sdk" }), "a::Error::from_sdk");
});

test("the open findings the cells count leave out accepted and deferred ones", () => {
  const c = S.parseArtifact(REPORT, [...FINDINGS, { ...FINDINGS[2], status: "deferred", id: "e" }]);
  assert.deepStrictEqual(c.open.map(f => f.id), ["doc_missing:c", "type_missing:d"]);
});

test("findings group by status, accepted reason and kind of check", () => {
  const { findings } = S.parseArtifact(REPORT, FINDINGS);
  assert.deepStrictEqual(S.notAccepted(findings).map(f => f.status), ["open", "proposed"]);
  assert.deepStrictEqual(S.byReason(findings).map(g => [g.key, g.findings.length]),
    [["Counts are usize; they can't be negative.", 1], ["Spans of time are Duration.", 1]]);
  assert.deepStrictEqual(S.byCheck([...findings, findings[0]]).map(g => g.key), ["setter_type", "doc_missing", "member_type", "type_missing"]);
});

test("kinds of check read in plain words", () => {
  assert.strictEqual(S.checkWords("setter_type"), "setter takes a different type");
  assert.strictEqual(S.checkWords("doc_missing"), "no doc comment");
  assert.strictEqual(S.checkWords("type_missing"), "model shape has no Rust type");
  assert.strictEqual(S.checkWords("lint.new_thing"), "lint new thing");
});

test("the find box matches a shape or a Rust name, ignoring case", () => {
  const { findings, questions } = S.parseArtifact(REPORT, FINDINGS);
  assert.deepStrictEqual(S.find(findings, "defaultcmcbuilder").map(f => f.id), ["setter_type:a"]);
  assert.deepStrictEqual(S.find(findings, "KeyStoreException").map(f => f.id), ["type_missing:d"]);
  assert.strictEqual(S.find(findings, "").length, 4);
  assert.deepStrictEqual(S.find(questions, "mrdiscovery").map(q => q.kind), ["constraint"]);
});

test("a group's cell shows its worst status", () => {
  const { findings } = S.parseArtifact(REPORT, FINDINGS);
  // A count carries its number as data, for Kiro's side bar.
  assert.deepStrictEqual(S.groupCell(findings), { state: "fail", text: "1 open", facts: { value: { n: 1, unit: "open", pct: false } } });
  assert.deepStrictEqual(S.groupCell(findings.slice(3)), { state: "review", text: "1 proposed", facts: { value: { n: 1, unit: "proposed", pct: false } } });
  assert.deepStrictEqual(S.groupCell(findings.slice(0, 2)), { state: "blue", text: "all accepted" });
  assert.deepStrictEqual(S.statusCell(findings[0]), { state: "blue", text: "accepted", title: "Counts are usize; they can't be negative." });
});

test("the crate's line says what the check compares and its counts", () => {
  const c = { crate: "mpl", ...S.parseArtifact(REPORT, FINDINGS) };
  assert.strictEqual(S.describe(c), "Compares the mpl crate's public Rust API with the Smithy model: each shape, member, setter, getter and doc. "
    + "4 differences: 1 open, 1 proposed, 2 accepted, 2 review questions.");
  const ok = { crate: "esdk", ...S.parseArtifact(REPORT, FINDINGS.slice(0, 2)) };
  assert.match(S.describe(ok), /doc\. 2 differences, all accepted, 2 review questions\.$/);
  assert.match(S.describe({ crate: "x", findings: [], questions: [] }), /doc\. No differences, no review questions\.$/);
});

// The code a card shows, flattened to text: a line's parts joined, with the part that differs in [ ]
// and a comment in ( ).
const text = lines => lines.map(l => l.map(p => typeof p === "string" ? p : p[0] === "hi" ? `[${p[1]}]` : `(${p[1].trim()})`).join("")).join("\n");
const code = f => { const c = S.codeOf(S.parseArtifact("", [f]).findings[0]); return { model: text(c.model), rust: text(c.rust) }; };
const KMS = { where: "aws_crypto_mpl::keyring::AwsKmsKeyringBuilder", rust_type: "AwsKmsKeyringBuilder", status: null };

test("a subject splits into its shape, member and Rust method", () => {
  assert.deepStrictEqual(S.parseSubject("materialProviders#CreateAwsKmsKeyringInput$kmsClient#kms_client"),
    { ns: "materialProviders", shape: "CreateAwsKmsKeyringInput", member: "kmsClient", method: "kms_client" });
  assert.deepStrictEqual(S.parseSubject("keyStore#KeyStoreException"), { ns: "keyStore", shape: "KeyStoreException", member: "", method: "" });
  assert.strictEqual(S.modelTarget({ message: "`get_branch_key` should return &Option<keyStore#Secret>" }), "Secret");
  assert.strictEqual(S.modelTarget({ message: "`branch_key` is required and targets keyStore#Secret" }), "Secret");
});

test("a setter of another type reads as the model's member over the Rust method", () => {
  assert.deepStrictEqual(code({ ...KMS, check: "setter_type", subject: "materialProviders#CreateAwsKmsKeyringInput$kmsClient#kms_client",
    message: "`kms_client` should take materialProviders#KmsClientReference values", observed: "impl Into<Client>", rust_member: "kms_client" }),
  { model: "CreateAwsKmsKeyringInput.kmsClient: [KmsClientReference]",
    rust: "AwsKmsKeyringBuilder::kms_client(self, input: [impl Into<Client>]) -> Self" });
  assert.deepStrictEqual(code({ ...KMS, check: "getter_type", subject: "keyStore#BranchKeyMaterials$branchKey#get_branch_key",
    message: "`get_branch_key` should return &Option<keyStore#Secret>", observed: "&Option<[u8; 32]>", rust_type: "BranchKeyMaterialsBuilder", rust_member: "get_branch_key" }).rust,
  "BranchKeyMaterialsBuilder::get_branch_key(&self) -> [&Option<[u8; 32]>]");
});

test("something Rust lacks reads as a comment saying so", () => {
  const getter = { ...KMS, check: "builder_method_missing", subject: "materialProviders#CreateAwsKmsKeyringInput$kmsKeyId#get_kms_key_id",
    message: "AwsKmsKeyringBuilder has no `get_kms_key_id`", rust_member: "get_kms_key_id" };
  assert.deepStrictEqual(code(getter), { model: "CreateAwsKmsKeyringInput.[kmsKeyId]", rust: "AwsKmsKeyringBuilder(// no get_kms_key_id())" });
  assert.strictEqual(S.whatWords(getter), "missing getter");
  assert.strictEqual(S.whatWords({ ...getter, rust_member: "kms_key_id" }), "missing setter");
  assert.deepStrictEqual(code({ check: "doc_missing", subject: "keyStore#CreateKeyInput$branchKeyIdentifier", expected: "The identifier.",
    where: "aws_crypto_mpl::key_store::CreateKeyInput", message: "" }),
  { model: "[/// The identifier.]\nCreateKeyInput.branchKeyIdentifier", rust: "(// no doc comment)\nCreateKeyInput" });
  assert.deepStrictEqual(code({ check: "type_missing", subject: "keyStore#KeyStoreException", rust_type: "KeyStoreException", message: "" }),
    { model: "[KeyStoreException]", rust: "(// no KeyStoreException)" });
});

test("the model's own text and the config's examples win over lines made from the finding", () => {
  const f = { ...KMS, check: "setter_type", subject: "mp#A$b#b", message: "", observed: "u8" };
  assert.strictEqual(code({ ...f, model: { shape: "structure A {\n  b: Integer\n}" } }).model, "structure A {\n  b: Integer\n}");
  const c = S.codeOf(S.parseArtifact("", [{ ...f, documented: { example_strict: "a.b(1i32)\n", example_ours: "a.b(1u8)" } }]).findings[0]);
  assert.deepStrictEqual([text(c.model), text(c.rust), c.example], ["a.b(1i32)", "a.b(1u8)", true]);
});

test("open and proposed fail, deferred are tracked, accepted group by reason", () => {
  const { findings } = S.parseArtifact(REPORT, [...FINDINGS, { ...FINDINGS[2], status: "deferred", id: "e" }]);
  const { fails, deferred, documented } = S.split(findings);
  assert.deepStrictEqual(fails.map(f => f.status), ["open", "proposed"]);
  assert.deepStrictEqual(deferred.map(f => f.id), ["e"]);
  assert.strictEqual(documented.length, 2);
});

test("a PR's differences are the ones in files it changes or that main lacks", () => {
  const { findings } = S.parseArtifact(REPORT, [{ ...FINDINGS[0], source: { file: "mpl/src/cmc.rs", line: 3 } }, ...FINDINGS.slice(1)]);
  const main = new Set(FINDINGS.map(f => f.id).filter(id => id !== "doc_missing:c"));
  assert.deepStrictEqual(S.changedBy(findings, new Set(["mpl/src/cmc.rs"]), main).map(f => f.id), ["setter_type:a", "doc_missing:c"]);
  assert.deepStrictEqual(S.changedBy(findings, new Set(), main).map(f => f.id), ["doc_missing:c"]);
});

test("the find box also finds a kind of check by its words", () => {
  const { findings } = S.parseArtifact(REPORT, FINDINGS);
  assert.deepStrictEqual(S.find(findings, "doc comment").map(f => f.id), ["doc_missing:c"]);
});

// A crate as load makes it, with findings of the given ids and statuses.
const withFindings = (name, statuses, result = "PASS") => ({ ...crate(name, result, Object.entries(statuses).filter(([, s]) => s === "open").map(([id]) => ({ id, message: "x" }))),
  findings: Object.entries(statuses).map(([id, status]) => ({ id, status, check: "setter_type", subject: id, message: "", observed: "", path: "", accepted: "" })) });

test("the differences a PR documents are those its parent has open or doesn't have", () => {
  const pr = withFindings("mpl", { a: "accepted", b: "accepted", c: "deferred", d: "accepted", e: "open" });
  const parent = withFindings("mpl", { a: "accepted", b: "open", d: "deferred" });
  assert.deepStrictEqual(S.newlyDocumented(pr, parent).map(f => f.id), ["b", "c"]);
  // With no parent crate there is nothing to compare.
  assert.deepStrictEqual(S.newlyDocumented(pr, undefined), []);
  // A difference the PR documents is in "Changed in this PR" even in a file it doesn't change.
  assert.deepStrictEqual(S.changedBy(pr.findings, new Set(), new Set(["a", "b", "c", "d", "e"]), new Set(["b"])).map(f => f.id), ["b"]);
});

test("a PR's cell asks for a review of the differences it documents, compared with its parent by name", () => {
  const pr = { crates: { rust: [withFindings("mpl", { a: "accepted", b: "accepted" })] } };
  const parent = { crates: { rust: [withFindings("mpl", { a: "accepted", b: "open" }, "FAIL")] } };
  const cell = S.vsParent(S.cells(pr, "rust").conformance, pr, parent, "rust", "#179");
  assert.strictEqual(cell.state, "review");
  assert.strictEqual(cell.text, "1 to review");
  assert.strictEqual(cell.sub, "not in #179");
  assert.match(cell.title, /^This PR documents 1 new difference from the Smithy model. Read each reason.\nCompared with #179./);
  assert.doesNotMatch(cell.title + cell.sub, /main/);
  // A failing check still fails.
  const failing = { crates: { rust: [withFindings("mpl", { a: "accepted", b: "accepted", c: "open" })] } };
  assert.strictEqual(S.vsParent(S.cells(failing, "rust").conformance, failing, parent, "rust", "#179").state, "fail");
  // Nothing new documented: the cell is compared as every check's is.
  const same = S.vsParent(S.cells(pr, "rust").conformance, pr, pr, "rust", "#179");
  assert.deepStrictEqual([same.state, same.sub], ["pass", "same as #179"]);
  // With no parent data, the cell stays as it is.
  const alone = S.cells(pr, "rust").conformance;
  assert.deepStrictEqual(S.vsParent(alone, pr, undefined, "rust", "#179"), alone);
});
