import unittest

import json
import os
import subprocess
import sys
import tempfile

from stryker import convert

HERE = os.path.dirname(os.path.abspath(__file__))


def mutant(status, line=2, column=7, mutator="EqualityOperator", replacement="a <= b", **more):
    return {"id": "1", "mutatorName": mutator, "replacement": replacement, "status": status,
            "location": {"start": {"line": line, "column": column}, "end": {"line": line, "column": column + 5}}, **more}


def report(*mutants, name="src/keyring.ts", tests=None):
    data = {"schemaVersion": "2", "files": {name: {"language": "typescript", "source": "one\n  if (a < b) {\nthree\n",
                                                   "mutants": list(mutants)}}}
    if tests is not None:
        data["testFiles"] = {"test/keyring.test.ts": {"tests": tests}}
    return data


class ConvertTest(unittest.TestCase):
    def test_each_stryker_status_maps_to_a_results_status(self):
        statuses = {"Killed": "killed", "Timeout": "timed_out", "Survived": "survived", "NoCoverage": "not_covered",
                    "CompileError": "unviable", "RuntimeError": "unviable", "Ignored": "not_sampled"}
        for stryker, ours in statuses.items():
            [converted] = convert(report(mutant(stryker)), "modules/kms-keyring")
            self.assertEqual(converted["status"], ours, stryker)

    def test_a_pending_mutant_means_the_run_did_not_finish(self):
        with self.assertRaises(ValueError):
            convert(report(mutant("Pending")), "modules/kms-keyring")

    def test_file_is_relative_to_the_repository_and_names_the_source_line(self):
        [converted] = convert(report(mutant("Survived")), "modules/kms-keyring")
        self.assertEqual(converted["file"], "modules/kms-keyring/src/keyring.ts")
        self.assertEqual(converted["line"], 2)
        self.assertEqual(converted["source_line"], "if (a < b) {")
        self.assertEqual(converted["kind"], "EqualityOperator")
        self.assertEqual(converted["description"], "replaced with a <= b")

    def test_two_replacements_at_one_place_get_different_ids(self):
        converted = convert(report(mutant("Killed", replacement="a <= b"), mutant("Killed", replacement="a >= b")), ".")
        self.assertEqual(len({m["id"] for m in converted}), 2)

    def test_killed_by_names_the_tests(self):
        [converted] = convert(report(mutant("Killed", killedBy=["0"]), tests=[{"id": "0", "name": "rejects an empty key"}]), ".")
        self.assertEqual(converted["killed_by"], ["rejects an empty key"])

    def test_lines_keep_only_mutants_that_start_on_a_changed_line(self):
        changed = {"modules/kms-keyring/src/keyring.ts": {2}}
        converted = convert(report(mutant("Survived", line=2), mutant("Survived", line=3)), "modules/kms-keyring", changed)
        self.assertEqual([m["line"] for m in converted], [2])

    def test_a_multi_line_replacement_is_described_on_one_line(self):
        [converted] = convert(report(mutant("Survived", mutator="BlockStatement", replacement="{\n  }")), ".")
        self.assertEqual(converted["description"], "replaced with { }")


class CommandTest(unittest.TestCase):
    def run_convert(self, directory, *more):
        out = os.path.join(directory, "results.json")
        subprocess.run([sys.executable, os.path.join(HERE, "stryker.py"), "convert", os.path.join(directory, "mutation.json"),
                        "--root", ".", "--out", out, "--repository", "aws/aws-encryption-sdk-javascript", "--commit", "abc",
                        "--language", "javascript", "--library", "esdk", "--scope", "full", *more],
                       check=True, capture_output=True, cwd=directory)
        with open(out) as f:
            return json.load(f)

    def test_writes_the_summary_counts(self):
        with tempfile.TemporaryDirectory() as directory:
            with open(os.path.join(directory, "mutation.json"), "w") as f:
                json.dump(report(mutant("Killed"), mutant("Survived"), mutant("Ignored")), f)
            results = self.run_convert(directory)
        self.assertEqual(results["summary"]["tool"], "stryker")
        self.assertEqual(results["summary"]["statuses"], {"killed": 1, "survived": 1})
        self.assertEqual(results["summary"]["mutants"], 3)

    def test_no_report_writes_no_mutants(self):
        with tempfile.TemporaryDirectory() as directory:
            results = self.run_convert(directory)
        self.assertEqual(results["mutants"], [])


if __name__ == "__main__":
    unittest.main()
