"""Run with: python3 -m unittest discover -s test-server-common/tools"""

import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

import pr_findings as pf


def zipped(files):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, text in files.items():
            z.writestr(name, text)
    return buf.getvalue()


# One pull request with one new library file, a test file and a test server file.
HEAD, BASE = "a" * 40, "b" * 40
REPO, PR = "aws/aws-crypto-tools-rust", "repos/aws/aws-crypto-tools-rust/pulls/7"
SOURCE = """pub struct KBuilder {}
impl KBuilder {
    pub fn key_id(self, id: &str) -> Result<Self, Error> {
        if id.len() >= LIMIT {
            return Err(Error::TooLong);
        }
        //= spec/k.md#init
        //# It MUST check.
        check(self)
    }
}"""
TESTS = "#[test]\nfn checks() {}"


def added(text):
    lines = text.split("\n")
    return f"@@ -0,0 +1,{len(lines)} @@\n" + "\n".join("+" + line for line in lines)


def artifact(id, name, run=50):
    return {"id": id, "name": name, "expired": False, "created_at": f"2026-11-26T00:00:{id:02d}Z", "run_id": run}


MUTANTS = {"summary": {"library": "mpl", "commit": HEAD}, "mutants": [
    {"file": "mpl/src/k.rs", "line": 4, "column": 21, "kind": "binary", "description": "replace >= with >",
     "function": "key_id", "status": "survived", "tests_run": 3},
    {"file": "mpl/src/k.rs", "line": 9, "column": 9, "kind": "fn_value", "description": "replace the body of check with ()",
     "function": "key_id", "status": "killed", "killed_by": "aws-crypto-mpl::t::checks"}]}
LCOV = ("SF:mpl/src/k.rs\nDA:3,3\nDA:4,3\nDA:5,0\nDA:9,3\nBRDA:4,0,0,0\nBRDA:4,0,1,3\nend_of_record\n"
        "SF:mpl/test-server/src/handlers.rs\nDA:1,0\nend_of_record\n")
PER_TEST = json.dumps({"test": "aws-crypto-mpl::t::checks", "source": "local", "repository": REPO, "status": "passed",
                       "files": {"mpl/src/k.rs": [3, 4, 9]}}) + "\n"
REACH = {"library": "mpl", "language": "rust", "commit": HEAD, "findings": [
    {"state": "never-reaches", "requirement": {"target": "spec/k.md#init", "quote": "It MUST check."},
     "test_annotation": {"repository": pf.COMMONS, "path": "mpl/test-server/tests/KTest.java", "line": 30},
     "runs": [{"test": "a.b.KTest#[k] it checks rust-v1", "status": "passed"}],
     "implementations": [{"path": "mpl/src/k.rs", "line": 7, "region": [9, 9]}]},
    {"state": "ok", "requirement": {"target": "spec/k.md#ids", "quote": "It MUST take an ID."},
     "test_annotation": {"repository": pf.COMMONS, "path": "mpl/test-server/tests/KTest.java", "line": 20},
     "runs": [], "implementations": [{"path": "mpl/src/k.rs", "line": 2, "region": [3, 3]}]}]}
JUNIT = ('<testsuite><testcase classname="a.b.KTest" name="[k] it builds rust-v1"/>'
         '<testcase classname="a.b.KTest" name="[k] it fails rust-v1"><failure message="boom &amp; more"/></testcase>'
         '</testsuite>')
FUZZ = ('<testsuite><testcase classname="a.b.KTest" name="fuzz 3 seed=42: weird input rust-v1">'
        '<failure message="bad"/></testcase></testsuite>')
API_HEAD = {"apis": [{"lib": "mpl", "id": "k-keyring", "name": "K keyring", "span": {"file": "mpl/src/k.rs", "line": 1, "end": 1},
                      "options": [{"name": "key_id", "takes": "&str", "span": {"file": "mpl/src/k.rs", "line": 3, "end": 10}}]}]}
TYPES = {"apis": [{"lib": "mpl", "id": "k-keyring", "options": [{"key": "mpl|k-keyring|keyId", "name": "key_id"}]}],
         "rows": {"mpl|k-keyring|keyId": [{"type": "&str", "calls": 0, "code": ".key_id(x)", "kind": "text"},
                                          {"type": "PathBuf", "calls": 2, "code": ".key_id(&read(x))", "kind": "path"}]}}


def github(over=None):
    """The replies of a stand-in GitHub, by API path."""
    arts = [artifact(1, "mutation-results-mpl"), artifact(2, "local-coverage-mpl"), artifact(3, "per-test-coverage-mpl"),
            artifact(4, "duvet-test-reach-mpl-rust"), artifact(5, "mpl-test-server-reports"),
            artifact(6, "mpl-test-server-fuzz-reports"), artifact(7, "smithy-conformance-mpl"),
            artifact(8, "api-types-rust"), artifact(9, "api-types-rust-base")]
    replies = {
        PR: {"title": "feat(mpl): add K", "html_url": "https://github.com/aws/aws-crypto-tools-rust/pull/7",
             "head": {"sha": HEAD}, "base": {"sha": BASE, "ref": "main"}},
        f"{PR}/files": [{"filename": "mpl/src/k.rs", "status": "added", "patch": added(SOURCE)},
                        {"filename": "mpl/tests/t.rs", "status": "added", "patch": added(TESTS)},
                        {"filename": "mpl/test-server/src/handlers.rs", "status": "added", "patch": added("fn h() {}")}],
        f"repos/{REPO}/commits/{HEAD}/check-runs": {"check_runs": [
            {"id": 1, "name": "Mutation testing (mpl)", "status": "completed", "conclusion": "failure", "html_url": "https://ci/1"},
            {"id": 2, "name": "pr-ci-all-required", "status": "completed", "conclusion": "failure", "html_url": "https://ci/2"},
            {"id": 3, "name": "Rust tests", "status": "completed", "conclusion": "success", "html_url": "https://ci/3"}]},
        f"repos/{REPO}/actions/runs?head_sha={HEAD}": {"workflow_runs": [{"id": 50, "html_url": "https://ci/run/50"}]},
        f"repos/{REPO}/actions/runs/50/artifacts": {"artifacts": arts},
        f"repos/{REPO}/compare/{BASE}...{HEAD}": {"merge_base_commit": {"sha": BASE}},
        f"raw:mpl/src/k.rs@{HEAD}": SOURCE, f"raw:mpl/tests/t.rs@{HEAD}": TESTS,
        f"raw:mpl/test-server/src/handlers.rs@{HEAD}": "fn h() {}",
        "zip:1": zipped({"results.json": json.dumps(MUTANTS)}),
        "zip:2": zipped({"mpl.lcov": LCOV}),
        "zip:3": zipped({"per-test-coverage/rust.jsonl": PER_TEST}),
        "zip:4": zipped({"mpl-rust.json": json.dumps(REACH)}),
        "zip:5": zipped({"mpl/test-server/tests/build/test-results/test/TEST-a.b.KTest.xml": JUNIT}),
        # The fuzz run also writes coverage, of the line no test runs.
        "zip:6": zipped({"mpl/test-server/tests/build/test-results/test/TEST-a.b.KTest.xml": FUZZ,
                         "mpl/test-server/build/coverage/rust.json": json.dumps({"repository": REPO, "commit": HEAD}),
                         "mpl/test-server/build/coverage/rust.lcov": "SF:mpl/src/k.rs\nDA:5,9\nend_of_record\n"}),
        "zip:7": zipped({"report.md": "- result: **FAIL**\n", "findings.json": json.dumps(
            [{"id": "m1", "status": "open", "message": "`x` is missing", "observed": "a", "expected": "b"},
             {"id": "m2", "status": "accepted", "message": "fine"}])}),
        "zip:8": zipped({"api-examples/types/rust-api.json": json.dumps(API_HEAD),
                         "dashboard/api-examples/types-rust.json": json.dumps(TYPES)}),
        "zip:9": zipped({"api-examples/types/rust-api.json": json.dumps({"apis": []})}),
    }
    replies.update(over or {})
    return replies


class FakeGitHub:
    def __init__(self, replies):
        self.replies, self.sent = replies, []

    def get(self, path, raw=False, accept=None):
        if path.endswith("/zip"):
            got = self.replies[f"zip:{int(path.split('/')[-2])}"]
            if isinstance(got, Exception):
                raise got
            return got
        if path not in self.replies:
            raise RuntimeError(f"GitHub 404 for GET {path}")
        return self.replies[path]

    def pages(self, path, key=None, limit=30):
        got = self.get(path)
        return got[key] if key else got

    def raw_file(self, repo, path, ref):
        if f"raw:{path}@{ref}" not in self.replies:
            raise RuntimeError(f"GitHub 404 for {path}")
        return self.replies[f"raw:{path}@{ref}"]


def build(replies=None, **kw):
    with tempfile.TemporaryDirectory() as tmp:
        pf.CACHE = Path(tmp)
        pr = pf.PR(FakeGitHub(replies or github()), REPO, 7, excludes=["*/test-server/*"], fuzz_count="20", **kw)
        return pr, pf.build_findings(pr)


def by_kind(findings):
    out = {}
    for f in findings:
        out.setdefault(f["kind"], []).append(f)
    return out


class Findings(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pr, cls.findings = build()
        cls.kinds = by_kind(cls.findings)

    def test_a_changed_line_no_test_runs_is_a_blocking_finding_on_that_line(self):
        (f,) = self.kinds["line-not-run"]
        self.assertEqual((f["file"], f["line"], f["level"], f["why"]), ("mpl/src/k.rs", 5, "block", []))
        self.assertEqual(f["evidence"]["tests_above"], ["aws-crypto-mpl::t::checks"])

    def test_an_untested_branch_names_the_condition_and_its_side(self):
        (f,) = self.kinds["branch-not-taken"]
        self.assertEqual((f["line"], f["title"], f["what"], f["why"]),
                         (4, "Untested branch", "No test makes `id.len() >= LIMIT` true.", []))

    def test_a_surviving_mutant_says_what_changed_why_no_test_saw_it_and_how_to_try_it(self):
        (f,) = self.kinds["mutant-survived"]
        self.assertEqual(f["what"], "Changing `>=` to `>` still passes all 3 tests.")
        self.assertEqual(f["why"], ["They differ only when `id.len()` equals `LIMIT`, and no test checks that."])
        self.assertEqual(f["patch"], ["        if id.len() >= LIMIT {", "        if id.len() > LIMIT {"])
        self.assertEqual(f["rerun"], ['cd "$RUST/mpl" && cargo test --all-features'])

    def test_a_killed_mutant_is_not_a_finding(self):
        self.assertEqual([f["line"] for f in self.findings if f["check"] == "mutation"], [4])

    def test_a_duvet_test_that_misses_its_code_says_where_the_test_went(self):
        (f,) = self.kinds["duvet-test-misses-code"]
        self.assertEqual((f["file"], f["line"], f["end_line"]), ("mpl/src/k.rs", 9, None))
        self.assertEqual(f["what"], "The test at KTest.java:30 runs, but never reaches line 9.")
        self.assertEqual(f["why"], ["It cites “It MUST check.”"])
        self.assertIn("make -C mpl/test-server orchestrate", f["rerun"][0])

    def test_failed_test_server_and_fuzz_cases_are_findings_on_no_line_with_a_rerun(self):
        (server,) = self.kinds["test-server-case-failed"]
        self.assertEqual((server["file"], server["why"]), (None, ["boom & more"]))
        self.assertIn("tests=a.b.KTest ", server["rerun"][0])
        (fuzz,) = self.kinds["fuzz-case-failed"]
        self.assertIn("TESTSERVER_FUZZ=20 TESTSERVER_FUZZ_SEED=42 make", fuzz["rerun"][0])

    def test_fuzz_runs_do_not_count_toward_line_coverage(self):
        self.assertEqual(self.pr.read["fuzz"], ["mpl (1 case)"])
        self.assertNotIn("mpl/src/k.rs", self.pr.server)

    def test_an_open_conformance_finding_counts_and_an_accepted_one_does_not(self):
        self.assertEqual([f["evidence"]["id"] for f in self.kinds["conformance-open"]], ["m1"])

    def test_a_conformance_finding_with_no_source_is_on_no_line(self):
        (f,) = self.kinds["conformance-open"]
        self.assertEqual((f["file"], f["line"], f["title"], f["what"]),
                         (None, None, "Differs from the Smithy model", "`x` is missing."))
        self.assertEqual(f["why"], ["```\n// the Rust type the model wants:\nb\n// the Rust code:\na\n```"])

    def test_a_failed_check_is_a_finding_but_the_check_that_sums_up_the_others_is_not(self):
        self.assertEqual([f["what"] for f in self.kinds["check-failed"]], ["`Mutation testing (mpl)` failed."])

    def test_a_new_api_is_a_short_note_on_its_type_that_points_to_the_dashboard(self):
        (f,) = self.kinds["api-new"]
        self.assertEqual((f["level"], f["line"]), ("warn", 1))
        self.assertEqual((f["what"], f["why"], f["fix"]),
                         ("New API: K keyring.", [], "Check how callers pass its option on the dashboard's API types page."))
        # The dashboard's change view names the API from its evidence, not from the words.
        self.assertEqual(f["evidence"]["name"], "K keyring")

    def test_every_finding_has_a_fix(self):
        self.assertEqual([f["kind"] for f in self.findings if not f["fix"]], [])

    def test_a_findings_ci_link_opens_the_check_it_comes_from_or_else_the_run(self):
        (mutant,) = self.kinds["mutant-survived"]
        (line,) = self.kinds["line-not-run"]
        self.assertEqual(mutant["links"]["ci"], "https://ci/1")
        self.assertEqual(mutant["links"]["ci_name"], "Mutation testing (mpl)")
        self.assertEqual((line["links"]["ci"], line["links"]["ci_name"]), ("https://ci/run/50", None))

    def test_the_only_notes_are_on_the_public_api(self):
        self.assertEqual({f["check"] for f in self.findings if f["level"] == "warn"}, {"api"})

    def test_the_excluded_test_server_code_gets_no_line_findings(self):
        self.assertEqual([f["file"] for f in self.kinds["line-not-run"]], ["mpl/src/k.rs"])

    def test_nothing_is_missing_when_every_check_uploaded_results(self):
        self.assertEqual(self.pr.missing, [])

    def test_measured_counts_only_what_the_results_hold_of_the_added_code_lines(self):
        # k.rs adds 11 lines: the coverage counts 4, one has branches, and 2 mutants are on them.
        self.assertEqual(pf.measured(self.pr), {"lines": 4, "branches": 1, "mutants": 2})
        # With no coverage and no mutants read, every count is 0: nothing was checked.
        empty = pf.PR.__new__(pf.PR)
        empty.files, empty.rows, empty.excludes = self.pr.files, self.pr.rows, self.pr.excludes
        empty.local, empty.server, empty.branches, empty.mutants = {}, {}, {}, {}
        self.assertEqual(pf.measured(empty), {"lines": 0, "branches": 0, "mutants": 0})


# Conformance findings as the tool writes them with `source` and `model`: one on a line the PR adds,
# one on a file the PR doesn't change, one deferred and one accepted.
SHAPE = "structure CreateKInput {\n  @required kmsClient: KmsClientReference\n}"
MODEL = {"shape": SHAPE, "repo": "https://github.com/aws/mpl", "ref": "c0ffee", "file": "Model/k.smithy", "line": 9}
CONFORMANCE = [
    {"id": "setter_type:mp#CreateKInput$kmsClient#key_id", "check": "setter_type", "status": None,
     "message": "`key_id` should take mp#KmsClientReference values", "observed": "impl Into<Client>",
     "expected": "SharedTrentService", "rust_type": "KBuilder", "rust_member": "key_id",
     "source": {"file": "mpl/src/k.rs", "line": 3, "end_line": 10}, "model": MODEL},
    {"id": "builder_method_missing:mp#CreateKInput$kmsClient#get_kms_client", "check": "builder_method_missing",
     "status": "proposed", "message": "KBuilder has no `get_kms_client`", "observed": "", "expected": "",
     "rust_type": "KBuilder", "rust_member": "get_kms_client",
     "source": {"file": "mpl/src/other.rs", "line": 4, "end_line": 6}, "model": MODEL},
    {"id": "d", "status": "deferred", "message": "later"},
    {"id": "a", "status": "accepted", "message": "fine"}]


class ConformanceFindings(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        report = zipped({"report.md": "- result: **FAIL**\n", "findings.json": json.dumps(CONFORMANCE)})
        cls.found = by_kind(build(github({"zip:7": report}))[1])["conformance-open"]

    def test_one_blocking_finding_per_open_or_proposed_difference(self):
        self.assertEqual([(f["evidence"]["id"][:5], f["level"]) for f in self.found],
                         [("sette", "block"), ("build", "block")])

    def test_a_difference_on_a_changed_line_is_on_that_line(self):
        f = self.found[0]
        self.assertEqual((f["file"], f["line"]), ("mpl/src/k.rs", 3))
        self.assertEqual(f["what"], "`key_id` takes `impl Into<Client>`; the model says `KmsClientReference`.")
        self.assertEqual(f["why"], [
            "```\n// the model:\n@required kmsClient: KmsClientReference\n// the Rust code:\n"
            "key_id(impl Into<Client>)\n```",
            "[The model's definition](https://github.com/aws/mpl/blob/c0ffee/Model/k.smithy#L9)"])
        self.assertEqual(f["fix"], "Change it to match the model, or record why it differs as a `[[deviation]]` "
                                   "in `scripts/smithy-conformance/config.toml`.")

    def test_a_difference_the_diff_cant_take_a_comment_on_is_on_no_line(self):
        f = self.found[1]
        self.assertEqual((f["file"], f["line"]), (None, None))
        self.assertEqual(f["what"], "KBuilder has no `get_kms_client`.")
        self.assertIn("// no get_kms_client on KBuilder", f["why"][0])

    def test_a_missing_member_from_older_tool_output_has_no_code_block(self):
        class NoDiff:
            conformance = [{"crate": "mpl", "open": [{"id": "x", "message": "KBuilder has no `get_a`",
                                                      "observed": "", "expected": "", "rust_member": "get_a"}]}]
        (f,) = pf.conformance_findings(NoDiff())
        self.assertEqual((f["file"], f["what"], f["why"]), (None, "KBuilder has no `get_a`.", []))

    def test_the_comment_does_not_repeat_the_title(self):
        body = pf.comment_body(dict(self.found[0], links={"dashboard": "https://d", "ci": "https://ci"}))
        self.assertEqual(body.count("Differs from the Smithy model"), 1)
        self.assertIn("```\n// the model:", body)


# A config.toml at the merge base with one deviation, and the PR's diffs to it. The diff that adds a
# deviation shows the next entry's header as added, the way git aligns two entries that start alike.
CONFIG_BASE = """[smithy]
x = 1

[[deviation]]
id = "*_type:mp#KInput$cache*"
reason = "The keyring takes a shared cache."
what_differs = "The model takes a CacheType union."
example = '''
[[deviation]]
not a header'''
"""
CONFIG_ADDED = CONFIG_BASE.replace("[[deviation]]\nid", """[[deviation]]
id = "*_type:mp#KInput$kmsClient*"
reason = "AWS SDK clients are already cheap to share; no extra handle."
what_differs = "The model wraps the AWS KMS client in a shared handle."
[[deviation]]
id""", 1)
DIFF_ADDED = """@@ -3,3 +3,7 @@ x = 1
 
 [[deviation]]
+id = "*_type:mp#KInput$kmsClient*"
+reason = "AWS SDK clients are already cheap to share; no extra handle."
+what_differs = "The model wraps the AWS KMS client in a shared handle."
+[[deviation]]
 id = "*_type:mp#KInput$cache*"
 reason = "The keyring takes a shared cache."
 what_differs = "The model takes a CacheType union.\""""
CONFIG_CHANGED = CONFIG_BASE.replace("a shared cache.", "a shared cache handle.")
DIFF_CHANGED = """@@ -5,3 +5,3 @@
 id = "*_type:mp#KInput$cache*"
-reason = "The keyring takes a shared cache."
+reason = "The keyring takes a shared cache handle."
 what_differs = "The model takes a CacheType union.\""""
CONFIG_OTHER = CONFIG_BASE.replace("x = 1", "x = 2")
DIFF_OTHER = "@@ -1,2 +1,2 @@\n [smithy]\n-x = 1\n+x = 2"


def documented(config, diff, findings=()):
    replies = github({f"raw:{pf.CONFORMANCE_CONFIG}@{HEAD}": config, f"raw:{pf.CONFORMANCE_CONFIG}@{BASE}": CONFIG_BASE})
    replies[f"{PR}/files"] = replies[f"{PR}/files"] + [{"filename": pf.CONFORMANCE_CONFIG, "status": "modified",
                                                         "patch": diff}]
    if findings:
        replies["zip:7"] = zipped({"report.md": "- result: **PASS**\n", "findings.json": json.dumps(findings)})
    return by_kind(build(replies)[1]).get("conformance-documented", [])


class DocumentedDifferences(unittest.TestCase):
    def test_an_added_deviation_is_a_note_on_its_id_line(self):
        (f,) = documented(CONFIG_ADDED, DIFF_ADDED)
        self.assertEqual((f["file"], f["line"], f["level"], f["check"]), (pf.CONFORMANCE_CONFIG, 5, "warn", "conformance"))
        self.assertEqual((f["title"], f["what"], f["why"], f["fix"]),
                         ("New documented difference from the Smithy model",
                          "The model wraps the AWS KMS client in a shared handle.",
                          ["Reason: AWS SDK clients are already cheap to share; no extra handle."],
                          "Check that this reason holds before merging: the Rust API will differ from the model here."))
        self.assertEqual(f["evidence"]["reason"], "AWS SDK clients are already cheap to share; no extra handle.")
        self.assertEqual(f["links"]["dashboard"].split("#")[1], "smithy-conformance")

    def test_a_changed_deviation_is_a_note_that_says_changed(self):
        (f,) = documented(CONFIG_CHANGED, DIFF_CHANGED)
        self.assertEqual((f["line"], f["title"], f["why"]),
                         (5, "Changed documented difference from the Smithy model",
                          ["Reason: The keyring takes a shared cache handle."]))

    def test_an_edit_outside_every_entry_gets_nothing(self):
        self.assertEqual(documented(CONFIG_OTHER, DIFF_OTHER), [])

    def test_the_note_links_to_the_rust_line_the_tool_matched_to_the_entry(self):
        (f,) = documented(CONFIG_ADDED, DIFF_ADDED, [
            {"id": "setter_type:mp#KInput$kmsClient#kms_client", "status": "accepted",
             "deviation": "*_type:mp#KInput$kmsClient*", "documented": {"reason": "AWS SDK clients are cheap."},
             "source": {"file": "mpl/src/k.rs", "line": 3}}])
        self.assertEqual(f["links"]["code"], f"https://github.com/{REPO}/blob/{HEAD}/mpl/src/k.rs#L3")
        body = pf.comment_body(dict(f, links=dict(f["links"], ci="https://ci")))
        self.assertIn(f"· [Rust code](https://github.com/{REPO}/blob/{HEAD}/mpl/src/k.rs#L3)", body)
        self.assertEqual(body.count("documented difference"), 1)


class Missing(unittest.TestCase):
    def test_a_code_change_with_no_mutation_results_or_api_types_says_so(self):
        replies = github()
        replies[f"repos/{REPO}/actions/runs/50/artifacts"] = {"artifacts": [artifact(2, "local-coverage-mpl")]}
        pr, _ = build(replies)
        self.assertEqual(pr.missing, ["mutation results", "API types"])


def attempts(replies, *starts):
    """Makes run 50 a run with one attempt per start second."""
    run = replies[f"repos/{REPO}/actions/runs?head_sha={HEAD}"]["workflow_runs"][0]
    run.update(run_attempt=len(starts), run_started_at=f"2026-11-26T00:00:{starts[-1]:02d}Z")
    for k, s in enumerate(starts, 1):
        replies[f"repos/{REPO}/actions/runs/50/attempts/{k}"] = {"run_started_at": f"2026-11-26T00:00:{s:02d}Z"}


class Attempts(unittest.TestCase):
    def setUp(self):
        # Attempt 1 uploaded artifacts 1-9, with a failed case in 5. Attempt 2 ran the test server again.
        self.replies = github()
        self.replies[f"repos/{REPO}/actions/runs/50/artifacts"]["artifacts"].append(artifact(13, "mpl-test-server-reports"))
        self.replies["zip:13"] = zipped({"mpl/test-server/tests/build/test-results/test/TEST-a.b.KTest.xml":
                                         '<testsuite><testcase classname="a.b.KTest" name="[k] it fails rust-v1"/></testsuite>'})

    def test_an_artifact_from_an_earlier_attempt_of_the_run_is_left_out_when_the_newest_attempt_uploaded_one(self):
        attempts(self.replies, 0, 10)
        _, findings = build(self.replies)
        self.assertNotIn("test-server-case-failed", by_kind(findings))

    def test_a_name_the_newest_attempt_did_not_upload_comes_from_the_newest_attempt_that_did(self):
        # Attempt 3 ran only the PR findings job, and GitHub no longer serves attempt 1's copy.
        attempts(self.replies, 0, 10, 20)
        self.replies["zip:5"] = RuntimeError("GitHub 500 for GET .../zip: Failed to generate URL to download artifact")
        pr, findings = build(self.replies)
        self.assertEqual(pr.errors, [])
        self.assertNotIn("test-server-case-failed", by_kind(findings))

    def test_an_artifact_github_cannot_serve_is_an_error_and_the_rest_still_count(self):
        replies = github({"zip:5": RuntimeError("GitHub 500 for GET .../zip: Failed to generate URL to download artifact")})
        pr, findings = build(replies)
        self.assertEqual(len(pr.errors), 1)
        self.assertIn("mpl-test-server-reports: GitHub 500", pr.errors[0])
        self.assertIn("mutant-survived", by_kind(findings))


class NewestReport(unittest.TestCase):
    def test_only_the_newest_copy_of_a_whole_report_counts(self):
        replies = github()
        replies[f"repos/{REPO}/actions/runs/50/artifacts"]["artifacts"].append(artifact(11, "mutation-results-mpl"))
        replies["zip:11"] = zipped({"results.json": json.dumps({"summary": {"library": "mpl"}, "mutants": []})})
        pr, findings = build(replies)
        self.assertNotIn("mutant-survived", by_kind(findings))


class Span(unittest.TestCase):
    def test_a_duvet_test_that_misses_several_lines_covers_them_in_one_comment_within_one_hunk(self):
        reach = json.loads(json.dumps(REACH))
        reach["findings"][0]["implementations"][0]["region"] = [9, 14]
        pr, findings = build(github({"zip:4": zipped({"mpl-rust.json": json.dumps(reach)})}))
        (f,) = [f for f in findings if f["kind"] == "duvet-test-misses-code"]
        # The file has 11 lines, so the comment ends at the last line the diff has.
        self.assertEqual((f["line"], f["end_line"]), (9, 11))
        self.assertEqual(f["what"], "The test at KTest.java:30 runs, but never reaches lines 9-14.")

    def test_a_span_stops_where_the_diff_does(self):
        pr, _ = build(github({f"{PR}/files": [{"filename": "mpl/src/k.rs", "status": "modified",
                                               "patch": "@@ -1,2 +1,2 @@\n a\n+b\n@@ -9,2 +9,2 @@\n c\n+d"}]}))
        self.assertEqual(pr.span_end("mpl/src/k.rs", 1, 10), 2)


class Keys(unittest.TestCase):
    def test_two_findings_with_the_same_text_in_one_file_get_different_keys(self):
        source = "fn a() {\n    x();\n}\nfn b() {\n    x();\n}"
        replies = github({f"{PR}/files": [{"filename": "mpl/src/a.rs", "status": "added", "patch": added(source)}],
                          f"raw:mpl/src/a.rs@{HEAD}": source,
                          "zip:2": zipped({"mpl.lcov": "SF:mpl/src/a.rs\nDA:1,1\nDA:2,0\nDA:4,1\nDA:5,0\nend_of_record\n"})})
        _, findings = build(replies)
        keys = [f["key"] for f in findings if f["kind"] == "line-not-run"]
        self.assertEqual((len(keys), len(set(keys))), (2, 2))


class SpecLinks(unittest.TestCase):
    QUOTE = ("Decrypt any [encrypted data key](../structures.md#encrypted-data-key), "
             "[a key](../keys.md#key) or [a gone part](../structures.md#gone).")

    def test_a_link_in_a_quote_opens_its_part_of_the_spec_and_a_link_that_goes_nowhere_is_its_text(self):
        replies = github({f"raw:scripts/spec-source.json@{HEAD}":
                          json.dumps({"spec": {"url": "https://github.com/awslabs/spec.git", "ref": "master"}}),
                          "raw:framework/structures.md@master": "# Structures\n\n## Encrypted Data Key\n"})
        pr, _ = build(replies)
        self.assertEqual(pr.spec_text(self.QUOTE, "spec/framework/aws-kms/k.md#ondecrypt"),
                         "Decrypt any [encrypted data key](https://github.com/awslabs/spec/blob/master/framework/"
                         "structures.md#encrypted-data-key), a key or a gone part.")

    def test_a_library_with_no_spec_source_gets_the_links_as_text(self):
        pr, _ = build()
        self.assertEqual(pr.spec_text(self.QUOTE, "spec/framework/aws-kms/k.md#ondecrypt"),
                         "Decrypt any encrypted data key, a key or a gone part.")

    def test_heading_anchors_drop_punctuation_and_number_repeats(self):
        self.assertEqual(pf.heading_anchors("## `OnDecrypt`\n## Key IDs\n### Key IDs\nnot # a heading"),
                         {"ondecrypt", "key-ids", "key-ids-1"})


class Words(unittest.TestCase):
    def test_operands_stop_at_the_logic_operator_and_the_block(self):
        line = "    if kms_key_id.is_empty() || kms_key_id.len() > MAX_LENGTH {"
        self.assertEqual(pf.operands(line, line.index(">") + 1, ">"), ("kms_key_id.len()", "MAX_LENGTH"))

    def test_each_mutant_kind_has_its_own_reason(self):
        line = "    if a == b {"
        self.assertEqual(pf.mutant_words({"kind": "binary", "description": "replace == with !=", "column": 10}, line, 2)[1],
                         "No test depends on this comparison.")
        self.assertEqual(pf.mutant_words({"kind": "condition", "description": "replace the condition with true"}, line, 2)[1],
                         "No test checks the false case.")
        self.assertEqual(pf.mutant_words({"kind": "fn_value", "description": "replace the body of f with Ok(())"}, line, 2)[1],
                         "No test checks what `f` returns.")

    def test_conditions_inside_a_group_are_split_and_unwrapped(self):
        self.assertEqual(pf.leaf_conditions('if a.is_empty() || (b != "key" && c(d)) {'),
                         ["a.is_empty()", 'b != "key"', "c(d)"])

    def test_the_second_count_of_a_condition_is_its_false_side(self):
        self.assertEqual(pf.branch_words("if x > 1 {", {"0,0": 4, "0,1": 0}), ["No test makes `x > 1` false."])


class Branches(unittest.TestCase):
    """Each shape of line with a branch, and the words and fix for the side no test takes."""

    LET_ELSE = "    let Ok(len) = u16::try_from(field.len()) else {"

    def test_let_else_whose_else_no_test_reaches(self):
        # On PR #178 this line counted 12 matches, 0 elses, and the else block never ran.
        self.assertEqual(pf.branch_parts(self.LET_ELSE, {"0,0": 12, "0,1": 0}), [(
            "No test reaches the `else`: `u16::try_from(field.len())` always matches `Ok(len)`.",
            "Add a test where `u16::try_from(field.len())` doesn't match `Ok(len)`.")])

    def test_let_else_that_never_matches(self):
        self.assertEqual(pf.branch_parts(self.LET_ELSE, {"0,0": 0, "0,1": 3}), [(
            "No test gets `u16::try_from(field.len())` to match `Ok(len)`.",
            "Add a test where `u16::try_from(field.len())` matches `Ok(len)`.")])

    def test_if_let_and_while_let(self):
        self.assertEqual(pf.branch_words("    if let Some(x) = cache.get(k) {", {"0,0": 0, "0,1": 1}),
                         ["No test gets `cache.get(k)` to match `Some(x)`."])
        self.assertEqual(pf.branch_words("    while let Some(x) = it.next() {", {"0,0": 1, "0,1": 0}),
                         ["No test gets `it.next()` to not match `Some(x)`."])

    def test_a_tail_expression_and_a_return_split_like_an_if(self):
        self.assertEqual(pf.branch_parts("        age > self.ttl", {"0,0": 0, "0,1": 4}),
                         [("No test makes `age > self.ttl` true.", "Add a test where `age > self.ttl` is true.")])
        self.assertEqual(pf.branch_words("    return a == b || c;", {"0,0": 1, "0,1": 1, "1,2": 1, "1,3": 0}),
                         ["No test makes `c` false."])

    def test_a_match_arm_guard_names_the_guard(self):
        self.assertEqual(pf.branch_words("    Some(bytes) if bytes <= inner.limit_bytes => bytes,", {"0,0": 1, "0,1": 0}),
                         ["No test makes `bytes <= inner.limit_bytes` false."])

    def test_a_line_it_cannot_read_says_how_many_ways_and_never_a_branch_number(self):
        self.assertEqual(pf.branch_parts("    .all(|k| a.get(k) == b.get(k));", {"0,0": 1, "0,1": 0}), [(
            "No test takes one of the 2 ways through this line.", "Add a test for each way through this line.")])
        self.assertEqual(pf.branch_words("    foo(x)", {"0,0": 0, "0,1": 0, "1,2": 1, "1,3": 1}),
                         ["No test takes 2 of the 4 ways through this line."])


def untested(source, lcov, mutants=(), kinds=pf.UNTESTED):
    """The findings of these kinds on a PR that adds mpl/src/a.rs, with this line coverage and these mutants."""
    replies = github({f"{PR}/files": [{"filename": "mpl/src/a.rs", "status": "added", "patch": added(source)}],
                      f"raw:mpl/src/a.rs@{HEAD}": source, "zip:2": zipped({"mpl.lcov": lcov}),
                      "zip:1": zipped({"results.json": json.dumps({"summary": {"library": "mpl"}, "mutants": [
                          {"file": "mpl/src/a.rs", "line": n, "column": 5, "kind": "condition", "description": d,
                           "function": "a", "status": "not_covered"} for n, d in mutants]})})})
    _, findings = build(replies)
    return [f for f in findings if f["kind"] in kinds]


class Untested(unittest.TestCase):
    SOURCE = "fn a() {\n    x();\n\n    // why\n    y();\n    z();\n}"

    def test_lines_no_test_runs_with_only_blanks_and_comments_between_are_one_finding(self):
        (f,) = untested(self.SOURCE, "SF:mpl/src/a.rs\nDA:1,1\nDA:2,0\nDA:5,0\nDA:6,0\nend_of_record\n")
        self.assertEqual((f["line"], f["end_line"], f["title"], f["what"], f["fix"]),
                         (2, 6, "No test runs these lines", "No test runs these lines.",
                          "Add a test that runs these lines, or delete them if nothing can."))

    def test_a_line_that_runs_splits_them(self):
        found = untested(self.SOURCE, "SF:mpl/src/a.rs\nDA:1,1\nDA:2,0\nDA:5,1\nDA:6,0\nend_of_record\n")
        self.assertEqual([(f["line"], f["end_line"]) for f in found], [(2, None), (6, None)])

    def test_the_key_of_a_merged_finding_comes_from_its_first_and_last_line(self):
        lcov = "SF:mpl/src/a.rs\nDA:1,1\nDA:2,0\nDA:5,0\nDA:6,0\nend_of_record\n"
        (f,) = untested(self.SOURCE, lcov)
        self.assertEqual(f["key"], pf.key_of("lines", "line-not-run", "mpl/src/a.rs", ["x();", "z();"]))

    def test_mutants_on_lines_no_test_runs_are_counted_in_the_line_finding(self):
        found = untested(self.SOURCE, "SF:mpl/src/a.rs\nDA:1,1\nDA:2,0\nDA:5,0\nDA:6,0\nend_of_record\n",
                         [(2, "replace x with y"), (2, "delete x"), (6, "skip z")])
        (f,) = found
        self.assertEqual(f["what"], "No test runs lines 2–6, so 3 mutants there can't be caught.")
        self.assertEqual(f["evidence"]["mutants"], ["replace x with y", "delete x", "skip z"])

    def test_mutants_on_a_line_with_no_line_finding_are_one_finding_for_the_line(self):
        (f,) = untested(self.SOURCE, "SF:mpl/src/a.rs\nDA:1,1\nend_of_record\n",
                        [(5, "replace the condition with true"), (5, "replace the condition with false")])
        self.assertEqual((f["kind"], f["line"], f["end_line"], f["title"]),
                         ("mutant-not-covered", 5, None, "No test runs this line"))
        self.assertEqual(f["what"], "No test runs this line, so its 2 mutants can't be caught.")
        self.assertEqual(f["evidence"]["mutants"], ["replace the condition with true", "replace the condition with false"])

    def test_mutants_on_untested_lines_next_to_each_other_are_merged(self):
        (f,) = untested(self.SOURCE, "SF:mpl/src/a.rs\nDA:1,1\nend_of_record\n", [(5, "a"), (6, "b"), (6, "c")])
        self.assertEqual((f["line"], f["end_line"], f["title"], f["what"]),
                         (5, 6, "No test runs these lines", "No test runs these lines, so their 3 mutants can't be caught."))


    def test_mutants_on_a_line_coverage_says_runs_say_the_mutation_run_never_reached_it(self):
        (f,) = untested(self.SOURCE, "SF:mpl/src/a.rs\nDA:1,1\nDA:5,3\nend_of_record\n", [(5, "a"), (5, "b")])
        self.assertEqual((f["title"], f["what"], f["fix"]), ("Mutants no test checks",
                         "The tests that mutation testing ran never reach this line, so its 2 mutants can't be caught.",
                         "Add a test to this crate that runs this line."))

    def test_the_else_of_a_let_else_that_never_runs_is_one_finding_with_its_branch(self):
        source = "fn a() {\n    let Ok(n) = f() else {\n        return;\n    };\n    g(n);\n}"
        lcov = "SF:mpl/src/a.rs\nDA:1,1\nDA:2,4\nDA:3,0\nDA:5,4\nBRDA:2,0,0,4\nBRDA:2,0,1,0\nend_of_record\n"
        found = untested(source, lcov, kinds=("branch-not-taken", "line-not-run"))
        (f,) = found
        self.assertEqual((f["kind"], f["line"], f["end_line"]), ("branch-not-taken", 2, 3))
        self.assertEqual(f["what"], "No test reaches the `else`: `f()` always matches `Ok(n)`.")
        self.assertEqual(f["why"], ["So line 3 never runs."])


class Api(unittest.TestCase):
    def test_options_added_changed_and_removed_on_an_existing_api(self):
        base = {"apis": [{"lib": "mpl", "id": "k", "name": "K", "options": [{"name": "a", "takes": "String"},
                                                                          {"name": "gone", "takes": "u8"}]}]}
        head = {"apis": [{"lib": "mpl", "id": "k", "name": "K", "options": [{"name": "a", "takes": "&str"},
                                                                          {"name": "new", "takes": "u8"}]}]}
        d = pf.api_diff(base, head)
        self.assertEqual([r["option"]["name"] for r in d["options_added"]], ["new"])
        self.assertEqual([r["option"]["name"] for r in d["options_changed"]], ["a"])
        self.assertEqual([r["option"]["name"] for r in d["options_removed"]], ["gone"])
        self.assertEqual(d["added"] + d["removed"], [])

    def test_a_new_option_says_only_the_rule_it_breaks_and_points_to_the_dashboard(self):
        base = {"apis": [{**API_HEAD["apis"][0], "options": []}]}
        rules = {"rules": {"mpl|k-keyring|keyId": {"refuse": ["text"], "why": "Text is not a key."}}}
        replies = github({"zip:9": zipped({"api-examples/types/rust-api.json": json.dumps(base)}),
                          "zip:8": zipped({"api-examples/types/rust-api.json": json.dumps(API_HEAD),
                                           "dashboard/api-examples/types-rust.json": json.dumps(TYPES),
                                           "api-examples/types/expectations.json": json.dumps(rules)})})
        _, findings = build(replies)
        (f,) = by_kind(findings)["api-option-new"]
        self.assertEqual((f["what"], f["why"], f["fix"]), (
            "New option `key_id` on the K keyring, taking `&str`.",
            ["It takes text as is, but the rule says: Text is not a key."],
            "Check how callers pass it on the dashboard's API types page."))
        # The change view merges the APIs that get one option into one line, by these fields.
        self.assertEqual((f["evidence"]["name"], f["evidence"]["option"]), ("K keyring", "key_id"))

    def test_a_rule_the_option_breaks_is_named(self):
        rules = {"rules": {"mpl|k-keyring|keyId": {"refuse": ["text"], "why": "Text is not a key."}}}
        words = pf.option_words(TYPES, rules, {"lib": "mpl", "id": "k-keyring"}, {"name": "key_id"})
        self.assertEqual(words[-1], "It takes text as is, but the rule says: Text is not a key.")


def comment(key, line=5, path="mpl/src/k.rs", login="github-actions[bot]", cid=1, body=None, side="RIGHT",
            kind="line-not-run", check="lines"):
    marker = json.dumps({"key": key, "kind": kind, "check": check})
    return {"id": cid, "line": line, "path": path, "side": side, "user": {"login": login},
            "body": body or ("old text\n" + pf.MARKER + marker + " -->")}


def thread(resolved=False, hidden=False):
    return {"id": "T1", "resolved": resolved, "comment": "C1", "hidden": hidden}


def findings_data(replies=None):
    pr, findings = build(replies)
    return {"repository": REPO, "pr": 7, "head": HEAD, "findings": findings, "dashboard": "https://dash/?pr=7#all-checks",
            "checked": {check: sorted(folders) for check, folders in pr.checked.items()}}


class Examples(unittest.TestCase):
    # The PR turns aws-kms on in the MPL's rust test server: line 4 of its feature-config.json.
    CONFIG = "mpl/test-server/feature-config.json"
    BEFORE = '{\n  "supportedFeatures": [\n    "raw-aes"\n  ]\n}'
    AFTER = '{\n  "supportedFeatures": [\n    "raw-aes",\n    "aws-kms"\n  ]\n}'
    PATCH = ('@@ -1,5 +1,6 @@\n {\n   "supportedFeatures": [\n-    "raw-aes"\n+    "raw-aes",\n+    "aws-kms"\n'
             '   ]\n }')
    SERVERS = {"mpl": [{"language": "rust", "configPath": "mpl/test-server",
                        "serverLocation": {"url": "git@github.com:aws/aws-crypto-tools-rust.git"}}], "esdk": []}
    TREE = f"repos/{REPO}/git/trees/{HEAD}%3Aesdk%2Fexamples?recursive=1"

    def replies(self, examples):
        files = github()[f"{PR}/files"] + [{"filename": self.CONFIG, "status": "modified", "patch": self.PATCH}]
        return github({f"{PR}/files": files, f"raw:{self.CONFIG}@{HEAD}": self.AFTER, f"raw:{self.CONFIG}@{BASE}": self.BEFORE,
                       self.TREE: {"tree": [{"path": p, "type": "blob"} for p in examples]}})

    def findings(self, examples):
        pr, _ = build(self.replies(examples))
        return pf.example_findings(pr, servers=self.SERVERS)

    def test_a_keyring_the_pr_turns_on_with_no_example_is_a_blocking_finding_on_its_line(self):
        (f,) = self.findings(["raw_aes_keyring.rs"])
        self.assertEqual((f["check"], f["level"], f["file"], f["line"]), ("examples", "block", self.CONFIG, 4))
        self.assertEqual(f["title"], "No example for the AWS KMS keyring")
        self.assertEqual(f["fix"], "Add an example of the AWS KMS keyring to esdk/examples/.")

    def test_a_keyring_the_pr_turns_on_with_its_example_is_not_a_finding(self):
        self.assertEqual(self.findings(["raw_aes_keyring.rs", "aws_kms_keyring.rs"]), [])

    def test_a_keyring_that_was_on_already_is_not_a_finding(self):
        pr, _ = build(github({f"raw:{self.CONFIG}@{HEAD}": self.AFTER, f"raw:{self.CONFIG}@{BASE}": self.AFTER, self.TREE: {"tree": []}}))
        self.assertEqual(pf.example_findings(pr, servers=self.SERVERS), [])

    def test_build_findings_has_it_and_links_it_to_the_examples_page(self):
        _, found = build(self.replies([]))
        (f,) = [f for f in found if f["kind"] == "example-missing"]
        self.assertTrue(f["links"]["dashboard"].endswith("#examples"))


class Plan(unittest.TestCase):
    def setUp(self):
        self.data = findings_data()
        self.line = next(f for f in self.data["findings"] if f["kind"] == "line-not-run")

    def test_a_new_finding_gets_a_comment(self):
        plan = pf.plan(self.data, [], {})
        self.assertIn(self.line["key"], [f["key"] for f in plan["create"]])
        self.assertFalse(any(f["file"] is None for f in plan["create"]))

    def test_a_finding_with_a_comment_on_its_line_gets_that_comment_edited_not_a_new_one(self):
        plan = pf.plan(self.data, [comment(self.line["key"])], {1: thread()})
        self.assertNotIn(self.line["key"], [f["key"] for f in plan["create"]])
        self.assertEqual(plan["update"], [(1, pf.comment_body(self.line))])

    def test_a_comment_whose_finding_is_gone_is_deleted(self):
        plan = pf.plan(self.data, [comment("gone")], {1: thread()})
        self.assertEqual((plan["delete"], plan["close"], plan["update"]), ([1], [], []))

    def test_a_gone_finding_is_not_deleted_when_the_run_did_not_read_its_check_for_that_project(self):
        data = findings_data(github({"zip:1": RuntimeError("GitHub 500 for GET .../zip: Failed to generate URL")}))
        plan = pf.plan(data, [comment("gone", line=4, kind="mutant-survived", check="mutation")], {1: thread()})
        self.assertEqual((plan["delete"], plan["close"], plan["update"]), ([], [], []))

    def test_a_comment_an_earlier_run_hid_or_marked_fixed_is_deleted_even_when_its_check_was_not_read(self):
        data = findings_data(github({"zip:1": RuntimeError("GitHub 500 for GET .../zip: Failed to generate URL")}))
        fixed = comment("gone", line=4, kind="mutant-survived", check="mutation")
        fixed = {**fixed, "body": fixed["body"] + "\n\n✓ Fixed in `aaaaaaa`."}
        self.assertEqual(pf.plan(data, [fixed], {1: thread()})["delete"], [1])
        hidden = comment("gone", line=4, kind="mutant-survived", check="mutation")
        self.assertEqual(pf.plan(data, [hidden], {1: thread(hidden=True)})["delete"], [1])

    def test_a_comment_someone_replied_to_is_marked_fixed_and_closed_instead_of_deleted(self):
        reply = {"id": 9, "in_reply_to_id": 1, "user": {"login": "someone"}, "body": "why?"}
        plan = pf.plan(self.data, [comment("gone"), reply], {1: thread()})
        self.assertEqual((plan["delete"], plan["close"]), ([], [thread()]))
        self.assertTrue(plan["update"][0][1].endswith("\n\n✓ Fixed in `aaaaaaa`."))

    def test_a_finding_that_comes_back_reopens_its_thread_and_shows_its_hidden_comment(self):
        for closed in (thread(resolved=True), thread(hidden=True)):
            plan = pf.plan(self.data, [comment(self.line["key"])], {1: closed})
            self.assertEqual(plan["reopen"], [closed])

    def test_a_comment_on_several_lines_is_found_again_by_its_first_and_last_line(self):
        f = {**self.line, "end_line": 7}
        data = {**self.data, "findings": [f]}
        again = {**comment(f["key"]), "start_line": 5, "line": 7}
        plan = pf.plan(data, [again], {1: thread()})
        self.assertEqual((plan["create"], plan["delete"]), ([], []))
        plan = pf.plan(data, [comment(f["key"])], {1: thread()})
        self.assertEqual(([x["key"] for x in plan["create"]], plan["delete"]), ([f["key"]], [1]))

    def test_a_finding_that_moved_lines_gets_a_new_comment_and_the_old_one_is_deleted(self):
        plan = pf.plan(self.data, [comment(self.line["key"], line=3)], {1: thread()})
        self.assertIn(self.line["key"], [f["key"] for f in plan["create"]])
        self.assertEqual(plan["delete"], [1])

    def test_another_accounts_comments_are_left_alone(self):
        plan = pf.plan(self.data, [comment("gone", login="someone")], {1: thread()})
        self.assertEqual((plan["delete"], plan["close"], plan["update"], plan["hide"]), ([], [], [], []))

    def test_a_comment_of_a_kind_turned_off_or_of_a_check_no_longer_made_is_deleted_and_not_called_fixed(self):
        comments = [comment(self.line["key"]), comment("old", cid=2, kind="cheat-duvet-implication", check="cheat")]
        two = {1: thread(), 2: {**thread(), "id": "T2", "comment": "C2"}}
        plan = pf.plan(self.data, comments, two, off={"line-not-run"})
        self.assertEqual(sorted(plan["delete"]), [1, 2])
        self.assertEqual((plan["hide"], plan["close"], plan["update"]), ([], [], []))
        self.assertNotIn(self.line["key"], [f["key"] for f in plan["create"]])


class Summaries(unittest.TestCase):
    def test_the_summary_of_each_review_the_bot_posted_gets_the_newest_counts_and_link(self):
        data = findings_data()
        now = pf.summary_body(data)
        reviews = [{"id": 1, "user": {"login": "github-actions[bot]"}, "body": "CI found 12 things to look at on `577efb8` (6 blocking). [View in dashboard](https://old)"},
                   {"id": 2, "user": {"login": "github-actions[bot]"}, "body": now},
                   {"id": 3, "user": {"login": "someone"}, "body": "CI found 1 thing to look at, says a person"},
                   {"id": 4, "user": {"login": "github-actions[bot]"}, "body": "Another bot review"}]
        self.assertEqual(pf.plan(data, [], {}, reviews=reviews)["summaries"], [(1, now)])
        self.assertEqual(now, "CI found 5 things to look at on `aaaaaaa` (4 blocking). [View in dashboard](https://dash/?pr=7#all-checks)")

    def test_with_no_comments_left_the_summary_says_so(self):
        data = {**findings_data(), "findings": []}
        self.assertEqual(pf.summary_body(data), "CI found nothing to look at on `aaaaaaa`. [View in dashboard](https://dash/?pr=7#all-checks)")


class Folders(unittest.TestCase):
    def test_a_cpp_shim_file_needs_the_shims_own_coverage_and_not_the_esdks(self):
        shim = "esdk/shims/aws-esdk-cpp/src/lib.rs"
        self.assertFalse(pf.read_here({"checked": {"lines": ["esdk"]}}, "lines", shim))
        self.assertTrue(pf.read_here({"checked": {"lines": [pf.artifact_folder("local-coverage-cpp-shim")]}},
                                     "lines", shim))


class Recorder:
    """A stand-in GitHub that records each GraphQL mutation and refuses the ones named."""

    def __init__(self, refuse=()):
        self.refuse, self.ran, self.sent = set(refuse), [], []

    def request(self, method, path, body=None):
        self.sent.append((method, path, body))

    def graphql(self, query, **variables):
        name = query.split("{")[1].split("(")[0].strip()
        if name in self.refuse:
            raise RuntimeError(f"GitHub GraphQL: [{{'type': 'FORBIDDEN', 'path': ['{name}'], "
                               "'message': 'Resource not accessible by integration'}]")
        self.ran.append((name, variables["id"], variables.get("why")))


class Apply(unittest.TestCase):
    def test_a_token_that_may_not_resolve_threads_hides_each_fixed_comment_as_resolved(self):
        gh = Recorder(refuse={"resolveReviewThread"})
        two = [thread(), {**thread(), "id": "T2", "comment": "C2"}]
        pf.apply(gh, {"repository": REPO, "pr": 7}, {"create": [], "update": [], "close": two, "reopen": [], "hide": [], "summaries": []})
        self.assertEqual(gh.ran, [("minimizeComment", "C1", "RESOLVED"), ("minimizeComment", "C2", "RESOLVED")])

    def test_a_finding_on_several_lines_is_posted_on_all_of_them(self):
        gh = Recorder()
        f = {**findings_data()["findings"][0], "file": "mpl/src/k.rs", "line": 9, "end_line": 11}
        pf.apply(gh, {"repository": REPO, "pr": 7, "head": HEAD}, {"create": [f], "update": [], "close": [], "reopen": [],
                                                                    "hide": [], "summary": "s", "summaries": []})
        (method, path, body), = gh.sent
        self.assertEqual((method, path), ("POST", f"repos/{REPO}/pulls/7/reviews"))
        posted = body["comments"][0]
        self.assertEqual((posted["start_line"], posted["start_side"], posted["line"]), (9, "RIGHT", 11))

    def test_a_comment_to_delete_is_deleted_and_one_already_gone_is_skipped(self):
        class Gone(Recorder):
            def request(self, method, path, body=None):
                super().request(method, path, body)
                if path.endswith("/2"):
                    raise RuntimeError(f"GitHub 404 for {method} {path}: Not Found")

        gh = Gone()
        pf.apply(gh, {"repository": REPO, "pr": 7}, {"create": [], "update": [], "delete": [1, 2], "close": [],
                                                      "reopen": [], "hide": [], "summaries": []})
        self.assertEqual(gh.sent, [("DELETE", f"repos/{REPO}/pulls/comments/1", None),
                                   ("DELETE", f"repos/{REPO}/pulls/comments/2", None)])

    def test_a_comment_to_hide_is_hidden_as_outdated(self):
        gh = Recorder()
        pf.apply(gh, {"repository": REPO, "pr": 7}, {"create": [], "update": [], "close": [], "reopen": [], "hide": [thread()], "summaries": []})
        self.assertEqual(gh.ran, [("minimizeComment", "C1", "OUTDATED")])


class Short(unittest.TestCase):
    def test_a_comment_whose_title_says_it_all_is_the_title_and_the_links(self):
        _, findings = build()
        f = next(f for f in findings if f["kind"] == "line-not-run")
        self.assertEqual(pf.comment_body(f).split("\n")[:5], [
            "**No test runs this line** (blocks merging)", "",
            "Add a test that runs this line, or delete it if nothing can.", "",
            f"[View in dashboard]({f['links']['dashboard']}) · [CI run](https://ci/run/50)"])

    def test_every_comment_ends_with_its_fix_right_before_the_links(self):
        _, findings = build()
        for f in findings:
            lines = pf.comment_body(f).split("\n")
            self.assertEqual(lines[-4:-1], [f["fix"], "", lines[-2]])
            self.assertTrue(lines[-2].startswith("[View in dashboard]"))


class Dashboard(unittest.TestCase):
    def test_the_link_keeps_the_query_of_its_base(self):
        pr, _ = build()
        self.assertEqual(pr.dashboard("http://localhost:8765/?ref=lucmcdon/x", "line-not-run"),
                         "http://localhost:8765/?ref=lucmcdon/x&pr=aws/aws-crypto-tools-rust%237#line-coverage")

    def test_each_kind_of_finding_links_its_check_page_and_the_rest_link_all_checks(self):
        pr, _ = build()
        pages = {kind: pr.dashboard("https://dash/", kind).split("#")[-1] for kind in
                 ("branch-not-taken", "mutant-survived", "duvet-test-misses-code", "api-new", "check-failed", None)}
        self.assertEqual(pages, {"branch-not-taken": "branch-coverage", "mutant-survived": "mutation",
                                 "duvet-test-misses-code": "duvet-test-reach", "api-new": "api-types", "check-failed": "all-checks",
                                 None: "all-checks"})


class Body(unittest.TestCase):
    def test_the_comment_links_its_check_page_and_carries_its_key(self):
        pr, findings = build()
        f = next(f for f in findings if f["kind"] == "mutant-survived")
        body = pf.comment_body(f)
        self.assertIn("[View in dashboard](https://aws.github.io/aws-crypto-tools-commons/"
                      "?pr=aws/aws-crypto-tools-rust%237#mutation) · "
                      "[Mutation testing (mpl)](https://ci/1)", body)
        for gone in ("Run it locally", "Ask AI", "**Fix:**", "👎"):
            self.assertNotIn(gone, body)
        # The what says how many tests ran against the mutant; a second count of tests would not match it.
        self.assertNotIn("tests run this line", body)
        self.assertEqual(pf.marker_of(body)["key"], f["key"])


if __name__ == "__main__":
    unittest.main()
