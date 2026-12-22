"""Run with: python3 -m unittest discover -s test-server-common/tools"""
import io
import json
import subprocess
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

import local_check


def sh(cwd, *args):
    subprocess.run(args, cwd=cwd, check=True, capture_output=True)


class LocalCheckTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name) / "repo"
        self.root.mkdir()
        sh(self.root, "git", "init", "-q", "-b", "main")
        (self.root / "lib").mkdir()
        (self.root / "lib" / "a.py").write_text("def f():\n    return 1\n")
        sh(self.root, "git", "add", ".")
        sh(self.root, "git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "base")
        sh(self.root, "git", "checkout", "-q", "-b", "work")
        # One committed edit and one untracked file: the branch is the working tree, not only its commits.
        (self.root / "lib" / "a.py").write_text("def f():\n    return 2\n")
        sh(self.root, "git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "edit")
        (self.root / "lib" / "b.py").write_text("def g():\n    return 3\n")
        self.results = Path(self.tmp.name) / "results"
        lcov = self.results / "local-coverage-lib"
        lcov.mkdir(parents=True)
        (lcov / "lib.lcov").write_text("SF:lib/a.py\nDA:1,1\nDA:2,0\nend_of_record\nSF:lib/b.py\nDA:1,1\nDA:2,1\nend_of_record\n")

    def tearDown(self):
        self.tmp.cleanup()

    def check(self):
        out = Path(self.tmp.name) / "findings.json"
        with redirect_stderr(io.StringIO()) as err:
            code = local_check.main(["--repo", str(self.root), "--repository", "aws/x", "--base", "main",
                                     "--results", str(self.results), "--out", str(out)])
        return code, json.loads(out.read_text()), err.getvalue()

    def test_a_changed_line_no_test_runs_is_red_with_the_same_finding_ci_writes(self):
        code, data, err = self.check()
        self.assertEqual(code, 1)
        red = [(f["kind"], f["file"], f["line"]) for f in data["findings"] if f["level"] == "block"]
        self.assertEqual(red, [("line-not-run", "lib/a.py", 2)])
        self.assertEqual(data["schema"], 1)
        self.assertEqual(data["checked"]["lines"], ["lib"])
        # a.py's changed line and both lines of the untracked b.py.
        self.assertEqual(data["measured"]["lines"], 3)
        self.assertIn("red: lib/a.py:2", err)
        # No commons checkout, so the dry run can't run here, and findings.json says so.
        self.assertTrue(any(m.startswith("Test server dry run") for m in data["missing"]), data["missing"])

    def test_once_a_test_runs_it_nothing_is_red(self):
        (self.results / "local-coverage-lib" / "lib.lcov").write_text(
            "SF:lib/a.py\nDA:1,1\nDA:2,1\nend_of_record\nSF:lib/b.py\nDA:1,1\nDA:2,1\nend_of_record\n")
        code, data, _ = self.check()
        self.assertEqual(code, 0)
        self.assertEqual([f for f in data["findings"] if f["level"] == "block"], [])

    def test_rust_coverage_fills_the_lines_that_have_only_branch_counts_as_ci_does(self):
        (self.root / "lib" / "Cargo.toml").write_text("[package]\n")
        (self.root / "lib" / "c.rs").write_text("fn h() {}\n")
        with redirect_stdout(io.StringIO()) as out:
            local_check.main(["--repo", str(self.root), "--repository", "aws/x", "--base", "main",
                              "--results", str(self.results), "--only", "coverage", "--list"])
        self.assertIn("cargo +nightly llvm-cov", out.getvalue())
        self.assertIn("--fill-branch-lines", out.getvalue())


if __name__ == "__main__":
    unittest.main()
