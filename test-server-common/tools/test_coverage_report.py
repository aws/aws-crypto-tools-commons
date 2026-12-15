"""Run with: python3 -m unittest discover -s test-server-common/tools"""

import tempfile
import unittest
from pathlib import Path

import coverage_report as report


class JacocoBranchesTest(unittest.TestCase):

    def test_covered_and_missed_branches_become_brda_records(self):
        root = Path(tempfile.mkdtemp())
        (root / "pkg").mkdir()
        (root / "pkg" / "A.java").write_text("")
        xml = root / "jacoco.xml"
        xml.write_text("""<report name="r"><package name="pkg"><sourcefile name="A.java">
<line nr="3" mi="0" ci="2" mb="1" cb="1"/>
<line nr="4" mi="2" ci="0" mb="2" cb="0"/>
<line nr="5" mi="0" ci="1" mb="0" cb="0"/>
</sourcefile></package></report>""")
        lcov = report.jacoco_xml_to_lcov(str(xml), [str(root)])
        self.assertEqual(["BRDA:3,0,0,1", "BRDA:3,0,1,0", "BRDA:4,0,0,-", "BRDA:4,0,1,-"],
                         [line for line in lcov.splitlines() if line.startswith("BRDA:")])


class CoberturaBranchesTest(unittest.TestCase):

    def test_condition_coverage_becomes_brda_records(self):
        xml = Path(tempfile.mkdtemp()) / "cobertura.xml"
        xml.write_text("""<coverage><sources><source>/src</source></sources><packages><package><classes>
<class filename="/src/A.cs"><lines>
<line number="3" hits="1" branch="True" condition-coverage="50% (1/2)"/>
<line number="4" hits="0" branch="True" condition-coverage="0% (0/2)"/>
<line number="5" hits="1" branch="False"/>
</lines></class>
</classes></package></packages></coverage>""")
        lcov = report.cobertura_to_lcov(str(xml))
        self.assertEqual(["BRDA:3,0,0,1", "BRDA:3,0,1,0", "BRDA:4,0,0,-", "BRDA:4,0,1,-"],
                         [line for line in lcov.splitlines() if line.startswith("BRDA:")])


class FillBranchLinesTest(unittest.TestCase):

    def test_branch_lines_without_a_count_get_one(self):
        # Line 3 has a DA line already. Line 5's two branch pairs ran 3 and 4 times; line 7's branch never ran.
        lcov = ("SF:a.rs\nDA:3,2\nBRDA:3,0,0,1\nBRDA:3,0,1,1\n"
                "BRDA:5,0,0,1\nBRDA:5,0,1,2\nBRDA:5,0,2,4\nBRDA:5,0,3,0\n"
                "BRDA:7,0,0,-\nBRDA:7,0,1,-\nend_of_record\n"
                "SF:b.rs\nBRDA:2,0,0,0\nBRDA:2,0,1,5\nend_of_record\n")
        lines = report.fill_branch_lines(lcov).splitlines()
        self.assertEqual(["DA:3,2", "DA:5,4", "DA:7,0", "DA:2,5"], [line for line in lines if line.startswith("DA:")])
        self.assertEqual(["DA:5,4", "DA:7,0", "end_of_record"], lines[10:13])

    def test_lcov_without_branches_is_unchanged(self):
        lcov = "SF:a.rs\nDA:3,2\nDA:4,0\nend_of_record\n"
        self.assertEqual(lcov, report.fill_branch_lines(lcov))


class RunDataTest(unittest.TestCase):

    def test_per_test_files_count_with_the_runs_own_files(self):
        directory = Path(tempfile.mkdtemp())
        (directory / "tests").mkdir()
        for name in ("run.profraw", "tests/0.rust-v1.profraw", "tests/1.rust-v1.profraw", "tests/0.rust-v1.log"):
            (directory / name).write_text("")
        self.assertEqual([str(directory / "run.profraw"), str(directory / "tests" / "0.rust-v1.profraw"),
                          str(directory / "tests" / "1.rust-v1.profraw")],
                         report.run_data(str(directory), "*.profraw"))


class RelativeToRootTest(unittest.TestCase):

    def test_repo_reached_through_a_symlink_keeps_its_files(self):
        real = Path(tempfile.mkdtemp()).resolve()
        (real / "src").mkdir()
        (real / "src" / "A.java").write_text("")
        link = Path(tempfile.mkdtemp()) / "repo"
        link.symlink_to(real)
        lcov = "SF:%s/src/A.java\nDA:3,1\nend_of_record\n" % link
        self.assertEqual("SF:src/A.java\nDA:3,1\nend_of_record\n", report.relative_to_root(lcov, {"root": str(link)}))


if __name__ == "__main__":
    unittest.main()
