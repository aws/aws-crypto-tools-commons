// Run with: node --test dashboard/all-checks/side.test.js
// Tests how the column beside the All checks grid sums up CI runs.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const S = require("./side.js");

const run = (id, workflow_id, name, created_at, status, conclusion = null) => ({ id, workflow_id, name, created_at, status, conclusion });
const NOW = Date.parse("2026-12-02T12:00:00Z");

test("daily CI shows the newest scheduled run of each workflow that still has a schedule", async () => {
  // GitHub names a run of a file it couldn't read after the file, so run 1 is still CI's.
  const runs = [run(1, 10, ".github/workflows/ci.yml", "2026-11-01T00:00:00Z", "completed", "failure"),
    run(2, 10, "CI", "2026-12-02T00:00:00Z", "completed", "success"),
    run(3, 20, "Benchmarks", "2026-10-30T00:00:00Z", "completed", "success")];
  const workflows = [{ id: 10, name: "CI", path: "ci.yml", state: "active" }, { id: 20, name: "Benchmarks", path: "bench.yml", state: "active" }];
  // The benchmarks' file no longer has a schedule: only a check of the event name is left.
  const files = { "ci.yml": "on:\n  schedule:\n    - cron: '0 15 * * *'\n", "bench.yml": "on:\n  workflow_dispatch:\njobs:\n  if: github.event_name != 'schedule'\n" };
  const got = await S.dailyCi(runs, workflows, async path => files[path]);
  assert.deepStrictEqual(got.map(r => [r.id, r.name]), [[2, "CI"]]);
});

test("a scheduled run's cell says passed, failed or running, and stopped after a week without one", () => {
  const at = "2026-12-02T00:00:00Z";
  assert.deepStrictEqual(S.runCell(run(1, 1, "CI", at, "completed", "success"), NOW), { state: "pass", text: "passed" });
  assert.deepStrictEqual(S.runCell(run(1, 1, "CI", at, "completed", "timed_out"), NOW), { state: "fail", text: "failed" });
  assert.deepStrictEqual(S.runCell(run(1, 1, "CI", at, "queued"), NOW), { state: "load", text: "running" });
  assert.deepStrictEqual(S.runCell(run(1, 1, "CI", at, "completed", "cancelled"), NOW), { state: "zero", text: "cancelled" });
  assert.deepStrictEqual(S.runCell(run(1, 1, "CI", "2026-11-20T00:00:00Z", "completed", "success"), NOW),
    { state: "fail", text: "stopped", title: "no scheduled run for 12 days" });
});

test("a PR's checks cell uses the CI line's words", () => {
  assert.deepStrictEqual(S.checksCell({ failed: [{ name: "Build" }], running: 2, total: 9 }), { state: "fail", text: "1 failed", title: "Build" });
  assert.deepStrictEqual(S.checksCell({ failed: [], running: 2, total: 9 }), { state: "load", text: "2 running" });
  assert.deepStrictEqual(S.checksCell({ failed: [], running: 0, total: 9 }), { state: "pass", text: "all 9 pass" });
});

test("findings group by title in CI's order, without failed-check, API and documented Smithy findings", () => {
  const f = (title, kind = "x", check = "c") => ({ title, kind, check });
  const got = S.groupFindings([f("Untested branch"), f("Mutant survived"), f("Untested branch"), f("Check failed", "check-failed"),
    f("New API", "api-new", "api"), f("Smithy conformance"),
    f("New documented difference from the Smithy model", "conformance-documented", "conformance")]);
  assert.deepStrictEqual(got.map(g => [g.heading, g.findings.length]),
    [["2 untested branches", 2], ["1 mutant survives", 1], ["Smithy conformance", 1]]);
});

test("a failed check that no finding explains is listed, but not the one that sums up the required checks", () => {
  const failed = [{ name: "pr-ci-all-required" }, { name: "Patch coverage (mpl) / mpl patch coverage" }, { name: "Build (esdk)" }];
  const fs = [{ links: { ci_name: "Patch coverage (mpl)" } }];
  assert.deepStrictEqual(S.unexplained(failed, fs).map(c => c.name), ["Build (esdk)"]);
});

test("a finding shows its facts by name, and a duvet test reach finding links its test and quotes its spec", () => {
  const branch = S.findingHtml({ kind: "branch-not-taken", title: "Untested branch", what: "No test makes `x != 1` true." }, "o/r", "s", () => {});
  assert.match(branch, /<span class="k">never true<\/span><span class="v"><code>x != 1<\/code><\/span>/);
  const mutant = S.findingHtml({ kind: "mutant-survived", title: "Mutant survived", what: "Changing `>=` to `>` still passes all 60 tests.",
    why: ["They differ only when `n` equals `MAX`, and no test checks that."], evidence: { mutant: { description: "replace >= with >", tests_run: 60 } } }, "o/r", "s", () => {});
  assert.match(mutant, /<code>&gt;=<\/code> → <code>&gt;<\/code>/);
  assert.match(mutant, /60 tests/);
  assert.match(mutant, /<code>n == MAX<\/code>/);
  const reach = S.findingHtml({ kind: "duvet-test-misses-code", title: "A duvet test never runs this code", what: "The test at T.java:8 runs, but never reaches lines 4-5.",
    evidence: { test: { repository: "o/t", commit: "c", path: "a/T.java", line: 8 }, regions: [["f.rs", 4, 5]],
      requirement: { target: "spec/framework/k.md#ondecrypt", quote: "It MUST fail on [x](../s.md#x)." } } }, "o/r", "s", () => {});
  assert.match(reach, /data-code="a\/T.java" data-repo="o\/t" data-sha="c" data-line="8"/);
  assert.match(reach, /lines 4–5/);
  assert.match(reach, /<blockquote class="spec">It <b>MUST<\/b> fail on x\./);
  assert.match(reach, /framework\/k.md#ondecrypt" target="_blank">k · ondecrypt ↗/);
});

test("a PR's API findings make a warning with one box per change, and none when it changes no public API", () => {
  const f = (kind, what, api = "caching-cmm") => ({ kind, check: "api", what, evidence: { lib: "mpl", api } });
  const added = S.apiReviewHtml([f("api-new", "New API: Caching CMM."), { kind: "line-not-run", check: "lines" }]);
  assert.match(added, /^<div class="fail-group warn"><h3>⚠ Review the new public API<\/h3>/);
  assert.strictEqual((added.match(/<li class="finding">/g) || []).length, 1);
  assert.match(added, /<code>Caching CMM<\/code><\/div><div class="v">New public API.<\/div>/);
  assert.match(added, /<a class="api-link" href="..\/index.html\?api=mpl%7Ccaching-cmm#api-types" data-api="mpl\|caching-cmm">Review how callers pass it ↗<\/a>/);
  // An option's box says what changed in CI's words.
  const changed = S.apiReviewHtml([f("api-new", "New API: AWS KMS keyring.", "aws-kms-keyring"),
    f("api-option-changed", "`ttl` on the Caching CMM took `u64`, and now takes `Duration`.")]);
  assert.match(changed, /<h3>⚠ Review 2 public API changes<\/h3>/);
  assert.match(changed, /<code>ttl<\/code> on the Caching CMM took <code>u64<\/code>, and now takes <code>Duration<\/code>./);
  assert.strictEqual(S.apiReviewHtml([{ kind: "line-not-run", check: "lines" }]), "");
});

test("a difference from the Smithy model that the PR documents and its parent doesn't gets a box to review", () => {
  const C = require("../checks.js");
  const finding = status => ({ id: "setter_type:k#kms_client", check: "setter_type", subject: "materialProviders#CreateAwsKmsKeyringInput$kmsClient#kms_client",
    message: "`kms_client` should take materialProviders#KmsClientReference values", observed: "aws_sdk_kms::Client", path: "B::kms_client",
    rust_type: "B", rust_member: "kms_client", status, accepted: status === "accepted" ? "Takes the SDK client" : "",
    source: { file: "mpl/src/b.rs", line: 4 }, documented: status === "accepted" ? { justification: "Callers already hold one." } : null, model: null });
  const crate = status => ({ crate: "mpl", sha: "s", findings: [finding(status)] });
  const impls = [C.implementationOf("MPL", "rust")];
  const data = status => ({ MPL: { conformance: { crates: { rust: [crate(status)] } } } });
  const docs = S.newDocs(impls, data("accepted"), data("open"));
  assert.strictEqual(docs.length, 1);
  // Accepted on the parent too: nothing new to review.
  assert.deepStrictEqual(S.newDocs(impls, data("accepted"), data("accepted")), []);
  // No parent data yet: nothing to compare.
  assert.deepStrictEqual(S.newDocs(impls, data("accepted"), {}), []);
  const h = S.smithyReviewHtml(docs, "#179");
  assert.match(h, /^<div class="fail-group warn" title="Compared with #179"><h3>⚠ Review 1 difference from the Smithy model this PR documents<\/h3>/);
  assert.match(h, /<b>setter takes a different type<\/b>/);
  // The model's line comes before the Rust line, with the part that differs marked.
  assert.match(h, /<span class="lab">model<\/span><pre>CreateAwsKmsKeyringInput.kmsClient: <span class="hi">KmsClientReference<\/span><\/pre>.*<span class="lab">rust<\/span><pre>B::kms_client\(self, input: <span class="hi">aws_sdk_kms::Client<\/span>\) -&gt; Self<\/pre>/s);
  assert.match(h, /<div class="reason"><div>Takes the SDK client<\/div><div>Callers already hold one.<\/div><\/div>/);
  assert.match(h, /data-code="mpl\/src\/b.rs" data-repo="aws\/aws-crypto-tools-rust" data-sha="s" data-line="4"[^>]*>open<\/a>/);
  assert.match(h, /<a class="check-link" data-check="smithy-conformance" data-lib="MPL" data-lang="rust">Smithy conformance ↗<\/a>/);
  // More than 8 show the first 8 and a link to the rest.
  const many = S.smithyReviewHtml(Array(10).fill(docs[0]), "#179");
  assert.strictEqual((many.match(/<li class="finding">/g) || []).length, 8);
  assert.match(many, />and 2 more ↗<\/a>/);
  assert.strictEqual(S.smithyReviewHtml([], "#179"), "");
});

test("a PR's card never says everything passes while its CI workflows haven't finished", () => {
  const ci = { failed: [], running: 0, total: 8 };
  const waiting = { done: false, waiting: 1, url: "https://github.com/o/r/pull/210/checks" };
  const line = S.lastLine({ ci, w: waiting, any: false });
  assert.doesNotMatch(line, /Nothing fails/);
  assert.match(line, /<a href="https:\/\/github.com\/o\/r\/pull\/210\/checks" target="_blank">CI is still running on this commit<\/a>: 1 workflow not finished/);
  assert.match(S.lastLine({ ci, w: { done: true, waiting: 0 }, any: false }), /Nothing fails. All 8 checks pass./);
  assert.strictEqual(S.lastLine({ ci, w: { done: true, waiting: 0 }, any: true }), "");
  assert.match(S.lastLine(undefined), /reading/);
});

test("a finding about the whole PR has no place line", () => {
  const h = S.findingHtml({ kind: "smithy", title: "Smithy conformance", what: "mpl: `B` has no `get_x`." }, "o/r", "s", () => {});
  assert.doesNotMatch(h, /the whole PR|class="at"/);
  assert.match(h, /mpl: <code>B<\/code> has no <code>get_x<\/code>/);
});

test("a commons PR's card says which tests it adds and what it still has to do", () => {
  const impl = (lib, lang, more = {}) => ({ lib, lang, ...more });
  const comps = [{ comp: { name: "AWS KMS keyring" }, impls: [impl("MPL", "go"), impl("MPL", "rust"), impl("ESDK", "javascript", { noTestServer: "x" })],
    added: [{ impl: impl("MPL", "go"), n: 114 }, { impl: impl("MPL", "rust"), n: 120 }], noReason: [{ impl: impl("ESDK", "javascript"), n: 56 }] }];
  assert.strictEqual(S.addsHtml(comps), "<p>Adds 114 to 120 AWS KMS keyring tests to every MPL test server.</p>");
  assert.strictEqual(S.addsHtml([{ ...comps[0], added: [comps[0].added[0]] }]), "<p>Adds 114 AWS KMS keyring tests to the go test server.</p>");
  const p = { pr: { base: { ref: "lucmcdon/old" } } };
  const todo = S.todoHtml(comps, p, { fallback: true }, [{ repo: "aws/aws-encryption-sdk-c", n: 841, pr: { merged_at: "2026-12-15T00:00:00Z" } }]);
  assert.match(todo, /<h3>✗ To do<\/h3>/);
  assert.match(todo, /<li>56 javascript mutants have no reason yet<\/li>/);
  assert.match(todo, /<li>Its base branch, <code>lucmcdon\/old<\/code>, has no open PR<\/li>/);
  assert.match(todo, /<li>Test-Server-Override names 1 merged PR: <a href="https:\/\/github.com\/aws\/aws-encryption-sdk-c\/pull\/841" target="_blank">aws-encryption-sdk-c#841<\/a><\/li>/);
  assert.strictEqual(S.todoHtml([], p, { fallback: false }, []), "");
});
