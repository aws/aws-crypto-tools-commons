"""Run with: python3 -m unittest discover -s test-server-common/tools

These tests replace the llvm tools with a fake subprocess.run that records the
llvm-cov command and returns a fixed lcov report, so they need no Rust build.
"""

import json
import os
import subprocess
import tempfile
import unittest
from unittest import mock

import coverage_report
import per_test_coverage

ROOT = "/repo"
# An `#[async_trait]` body: line 10 has a count, line 12 has only branch counts.
LCOV = ("SF:/repo/mpl/src/a.rs\nDA:10,1\nDA:11,0\nBRDA:12,0,0,2\nBRDA:12,0,1,0\nend_of_record\n"
        "SF:/repo/mpl/src/b.rs\nDA:5,1\nend_of_record\n")


class FakeLlvm:
    """Stands in for subprocess.run: keeps each llvm-cov command and prints LCOV for it."""

    def __init__(self):
        self.exports = []

    def __call__(self, args, **kwargs):
        if "export" in args:
            self.exports.append(args)
            return subprocess.CompletedProcess(args, 0, stdout=LCOV)
        return subprocess.CompletedProcess(args, 0, stdout="")


def write_raw_files(directory, extra=None):
    """One recorded local test, laid out the way run-test writes it, with extra fields added to its line."""
    tests = os.path.join(directory, "rust", "tests")
    os.makedirs(tests)
    open(os.path.join(tests, "abc.rust.profraw"), "w").close()
    with open(os.path.join(directory, "rust", "meta.json"), "w") as f:
        json.dump({"language": "rust", "tool": "llvm", "repository": "aws/r", "commit": "c",
                   "root": ROOT, "objects": []}, f)
    with open(os.path.join(directory, "tests.jsonl"), "w") as f:
        f.write(json.dumps({"test": "t::one", "source": "local", "file": "abc", "status": "passed",
                            "object": "/bin/test", **(extra or {})}) + "\n")


class BuildTest(unittest.TestCase):

    def build(self, only_files, extra=None):
        raw, out = tempfile.mkdtemp(), tempfile.mkdtemp()
        write_raw_files(raw, extra)
        fake = FakeLlvm()
        with mock.patch.object(subprocess, "run", fake), \
                mock.patch.object(coverage_report, "llvm_tools", return_value="/tools"), \
                mock.patch.object(os.path, "realpath", side_effect=lambda path: path):
            per_test_coverage.build(raw, out, only_files)
        with open(os.path.join(out, "rust.jsonl")) as f:
            return [json.loads(line) for line in f], fake.exports

    def test_branch_only_lines_count_as_hit(self):
        records, _ = self.build(None)
        self.assertEqual({"mpl/src/a.rs": [10, 12], "mpl/src/b.rs": [5]}, records[0]["files"])

    def test_files_limit_the_export_and_the_record(self):
        records, exports = self.build({"mpl/src/a.rs"})
        self.assertEqual({"mpl/src/a.rs": [10, 12]}, records[0]["files"])
        self.assertEqual("/repo/mpl/src/a.rs", exports[0][-1])

    def test_no_files_list_exports_every_file(self):
        _, exports = self.build(None)
        self.assertEqual("/bin/test", exports[0][-1])

    def test_fuzz_field_is_copied_only_when_present(self):
        fuzz = {"list": "keyrings", "seed": 7, "index": 3, "value": "raw-aes"}
        records, _ = self.build(None, {"fuzz": fuzz})
        self.assertEqual(fuzz, records[0]["fuzz"])
        records, _ = self.build(None)
        self.assertNotIn("fuzz", records[0])


if __name__ == "__main__":
    unittest.main()
