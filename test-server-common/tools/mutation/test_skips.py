import unittest

from skips import apply

FILE = "src/Keyring.java"


def mutant(line, description, status):
    return {"file": FILE, "line": line, "description": description, "status": status}


class ApplyTest(unittest.TestCase):
    def test_entry_with_mutation_skips_only_that_mutant(self):
        results = {"mutants": [mutant(10, "negated conditional", "survived"),
                               mutant(10, "replaced return value with null", "survived")]}
        summary = apply(results, [{"mutant": FILE + ":10", "mutation": "negated conditional", "reason": "logging"}])
        self.assertEqual(summary["skipped"], 1)
        self.assertEqual([m["description"] for m in summary["left"]], ["replaced return value with null"])

    def test_entry_without_mutation_skips_the_whole_line(self):
        results = {"mutants": [mutant(10, "negated conditional", "not_covered"),
                               mutant(10, "replaced return value with null", "survived")]}
        summary = apply(results, [{"mutant": FILE + ":10", "reason": "generated Dafny boilerplate"}])
        self.assertEqual(summary["skipped"], 2)
        self.assertEqual(summary["left"], [])

    def test_killed_mutants_are_not_left_and_entries_that_match_nothing_are_stale(self):
        results = {"mutants": [mutant(10, "negated conditional", "killed")]}
        entry = {"mutant": FILE + ":10", "reason": "logging"}
        summary = apply(results, [entry])
        self.assertEqual(summary["left"], [])
        self.assertEqual(summary["stale_skips"], [entry])

    def test_two_same_mutants_on_a_line_use_both_entries(self):
        results = {"mutants": [mutant(10, "negated conditional", "survived"),
                               mutant(10, "negated conditional", "survived")]}
        entry = {"mutant": FILE + ":10", "mutation": "negated conditional", "reason": "equivalent"}
        summary = apply(results, [entry, dict(entry)])
        self.assertEqual(summary["skipped"], 2)
        self.assertEqual(summary["stale_skips"], [])


if __name__ == "__main__":
    unittest.main()
