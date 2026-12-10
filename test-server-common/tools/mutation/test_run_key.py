import os
import subprocess
import tempfile
import unittest

RUN_KEY = os.path.join(os.path.dirname(os.path.abspath(__file__)), "run_key.sh")


def repo(root, name, files):
    path = os.path.join(root, name)
    for file, text in files.items():
        os.makedirs(os.path.dirname(os.path.join(path, file)), exist_ok=True)
        with open(os.path.join(path, file), "w") as f:
            f.write(text)
    subprocess.run(["git", "init", "-q", path], check=True)
    subprocess.run(["git", "-C", path, "add", "."], check=True)
    return path


def write(path, text):
    with open(path, "w") as f:
        f.write(text)


class RunKeyTest(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.TemporaryDirectory()
        self.addCleanup(self.root.cleanup)
        self.library = repo(self.root.name, "library", {"src/Keyring.java": "a", ".github/workflows/ci.yml": "a"})
        self.commons = repo(self.root.name, "commons", {
            "tests/KeyringTest.java": "a", "dashboard/index.html": "a", ".github/workflows/mutation.yml": "a"})
        self.workflow = os.path.join(self.commons, ".github/workflows/mutation.yml")

    def key(self, *settings):
        return subprocess.run([RUN_KEY, self.library, self.commons, self.workflow, *settings],
                              check=True, capture_output=True, text=True).stdout.strip()

    def test_a_change_to_the_library_tests_workflow_or_settings_changes_the_key(self):
        key = self.key("inputs")
        self.assertNotEqual(self.key("other inputs"), key)
        for path in (os.path.join(self.library, "src/Keyring.java"), os.path.join(self.commons, "tests/KeyringTest.java"),
                     self.workflow):
            with self.subTest(path=path):
                write(path, "b")
                self.assertNotEqual(self.key("inputs"), key)
                write(path, "a")
                self.assertEqual(self.key("inputs"), key)

    def test_a_change_to_ci_or_the_dashboard_keeps_the_key(self):
        key = self.key("inputs")
        write(os.path.join(self.library, ".github/workflows/ci.yml"), "b")
        write(os.path.join(self.commons, "dashboard/index.html"), "b")
        self.assertEqual(self.key("inputs"), key)


if __name__ == "__main__":
    unittest.main()
