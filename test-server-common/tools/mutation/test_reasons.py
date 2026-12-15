import unittest

import json
import os
import tempfile

from reasons import join, load

FILE = "src/Keyring.java"


def mutant(line, description, status):
    return {"file": FILE, "line": line, "description": description, "status": status}


def reasons(*mutants):
    return {"reasons": [{"title": "Can't fail", "why": "An earlier check already rejects it.",
                         "mutants": [{"file": FILE, "line": line, "change": change} for line, change in mutants]}]}


class JoinTest(unittest.TestCase):
    def test_listed_mutant_gets_its_reason_and_keeps_its_status(self):
        joined = join({"mutants": [mutant(10, "negated conditional", "survived")]}, reasons((10, "negated conditional")))
        self.assertEqual(joined["mutants"][0]["reason"], "Can't fail")
        self.assertEqual(joined["mutants"][0]["status"], "survived")
        self.assertEqual(joined["reasons"]["stale"], [])

    def test_unlisted_mutant_has_no_reason(self):
        joined = join({"mutants": [mutant(10, "negated conditional", "not_covered")]}, reasons())
        self.assertNotIn("reason", joined["mutants"][0])

    def test_entry_for_a_caught_mutant_is_stale_and_the_mutant_gets_no_reason(self):
        joined = join({"mutants": [mutant(10, "negated conditional", "killed")]}, reasons((10, "negated conditional")))
        self.assertNotIn("reason", joined["mutants"][0])
        self.assertEqual([e["now"] for e in joined["reasons"]["stale"]], ["caught"])

    def test_entry_that_matches_no_mutant_is_stale(self):
        joined = join({"mutants": []}, reasons((10, "negated conditional")))
        self.assertEqual([e["now"] for e in joined["reasons"]["stale"]], ["gone"])

    def test_two_same_mutants_on_a_line_need_two_entries(self):
        results = {"mutants": [mutant(10, "negated conditional", "survived"), mutant(10, "negated conditional", "survived")]}
        one = join(results, reasons((10, "negated conditional")))
        self.assertEqual(["reason" in m for m in one["mutants"]], [True, False])
        two = join(results, reasons((10, "negated conditional"), (10, "negated conditional")))
        self.assertEqual(["reason" in m for m in two["mutants"]], [True, True])


class LoadTest(unittest.TestCase):
    def test_each_language_gets_only_its_own_reasons(self):
        data = {"component": "keyring", "languages": {
            "java": reasons((10, "negated conditional")),
            "rust-dafny": {"reasons": []}}}
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "reasons.json")
            with open(path, "w") as f:
                json.dump(data, f)
            self.assertEqual(len(load(path, "java")["reasons"]), 1)
            self.assertEqual(load(path, "rust-dafny")["reasons"], [])
            self.assertEqual(load(path, "go")["reasons"], [])


if __name__ == "__main__":
    unittest.main()
