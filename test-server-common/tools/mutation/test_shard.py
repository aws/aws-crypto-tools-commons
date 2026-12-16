import os
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import results  # noqa: E402
import shard  # noqa: E402

SHARD = os.path.join(os.path.dirname(os.path.abspath(__file__)), "shard.py")


def write(root, files):
    for path, text in files.items():
        os.makedirs(os.path.dirname(os.path.join(root, path)), exist_ok=True)
        with open(os.path.join(root, path), "w") as f:
            f.write(text)


class ShardTest(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.TemporaryDirectory()
        self.addCleanup(self.root.cleanup)

    def part(self, language, path, part):
        return subprocess.run([sys.executable, SHARD, "--language", language, "--repo", self.root.name,
                               "--path", path, "--part", part], capture_output=True, text=True)

    def test_every_module_is_in_exactly_one_part_and_parts_balance_by_lines(self):
        modules = {"big": (10, ["big"]), "a": (4, ["a"]), "b": (3, ["b"]), "c": (3, ["c"])}
        totals, chosen = shard.split(modules, 2)
        self.assertEqual(totals, [10, 10])
        self.assertEqual(sorted(chosen[0] + chosen[1]), ["a", "b", "big", "c"])

    def test_net_modules_are_namespaces_outside_bin_obj_and_tests(self):
        write(self.root.name, {
            "net/Impl.cs": "namespace A_Compile {\n x\n}\nnamespace B_Compile {\n}\n",
            "net/obj/Gen.cs": "namespace Hidden {\n}\n",
            "net/tests/T.cs": "namespace Tests {\n}\n",
        })
        self.assertEqual(sorted(shard.net_modules(self.root.name, "net")), ["A_Compile", "B_Compile"])

    def test_java_parts_name_each_file_of_their_directories(self):
        write(self.root.name, {"src/a/X.java": "x\n" * 9, "src/a/b/Y.java": "y\n", "src/c/Z.java": "z\n"})
        first = self.part("java", "src", "1/2")
        second = self.part("java", "src", "2/2")
        self.assertEqual(first.stdout.strip(), "src/a/X.java")
        self.assertEqual(sorted(second.stdout.strip().split(",")), ["src/a/b/Y.java", "src/c/Z.java"])

    def test_python_modules_drop_the_suffix(self):
        write(self.root.name, {"gen/RawAESKeyring.py": "x\n", "gen/notes.txt": "x\n"})
        self.assertEqual(self.part("python", "gen", "1/1").stdout.strip(), "RawAESKeyring")

    def test_a_part_with_no_modules_fails(self):
        write(self.root.name, {"gen/One.py": "x\n"})
        self.assertNotEqual(self.part("python", "gen", "2/2").returncode, 0)


class MergeTest(unittest.TestCase):
    def test_merge_keeps_every_part_mutant_and_counts_them_again(self):
        part = lambda status, seconds: {"summary": {"language": "go", "scope": "full", "seconds": seconds,
                                                    "phases": {"run": seconds}, "mutants": 1},
                                        "mutants": [{"file": "f", "line": 1, "status": status}]}
        merged = results.merge([part("killed", 2), part("survived", 3)])
        self.assertEqual(merged["summary"]["statuses"], {"killed": 1, "survived": 1})
        self.assertEqual((merged["summary"]["mutants"], merged["summary"]["seconds"]), (2, 5))
        self.assertEqual(len(merged["summary"]["parts"]), 2)


if __name__ == "__main__":
    unittest.main()
