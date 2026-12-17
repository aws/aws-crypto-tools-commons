import shutil
import unittest

import compile_java_types as c
import java_runs

K = "software.amazon.cryptography.materialproviders.keyrings."
KEYRING = "software.amazon.cryptography.materialproviders.Keyring"


def opt(name, *parameters):
    return {"lib": "mpl", "name": name, "key": f"mpl|raw-aes-keyring|{name}", "setter": name, "ctor": None,
            "parameters": [list(p) for p in parameters]}


APIS = [{"lib": "mpl", "type": K + "RawAesKeyring", "group": "Keyrings"},
        {"lib": "mpl", "type": K + "MultiKeyring", "group": "Keyrings"}]


class Kinds(unittest.TestCase):
    def test_each_parameter_type_gives_its_kind(self):
        self.assertEqual(c.kinds_of(opt("wrappingKey", ["byte[]"], ["javax.crypto.SecretKey"])),
                         ["bytes", "named javax.crypto.SecretKey"])
        self.assertEqual(c.kinds_of(opt("grantTokens", ["java.util.Collection<java.lang.String>"], ["java.lang.String[]"])),
                         ["list"])
        self.assertEqual(c.kinds_of(opt("keyName", ["java.lang.String"])), ["text"])
        self.assertEqual(c.kinds_of(opt("ttl", ["java.time.Duration"])), ["Duration"])

    def test_a_key_and_value_overload_takes_a_map(self):
        self.assertEqual(c.kinds_of(opt("with", ["java.lang.String", "java.lang.String"])), ["map"])

    def test_a_number_named_like_a_span_of_time_takes_a_duration_too(self):
        self.assertEqual(c.kinds_of(opt("ttlSeconds", ["long"])), ["number", "Duration"])
        self.assertEqual(c.kinds_of(opt("frameLength", ["int"])), ["number"])

    def test_secret_bytes_takes_bytes_and_itself(self):
        found = c.held_for(opt("wrappingKey", [K[:-len("keyrings.")] + "SecretBytes"]), APIS)
        self.assertEqual([h[0] for h in found][-1], "SecretBytes")
        self.assertIn("byte[]", [h[0] for h in found])

    def test_an_option_that_takes_keyrings_holds_each_built_in_one_and_the_interface(self):
        found = c.held_for(opt("childKeyrings", [f"java.util.Collection<? extends {KEYRING}>"]), APIS)
        self.assertEqual([h[0] for h in found], ["RawAesKeyring", "MultiKeyring", "Keyring"])
        self.assertEqual({h[2] for h in found}, {"the type itself"})


class Rows(unittest.TestCase):
    def test_each_held_type_keeps_its_cheapest_call_that_compiled(self):
        first = c.TRIALS_FIRST_LINE
        start = "software.amazon.Keyring.builder()"
        trials = [("k", "String", "String", "text", 0, "x", f"{start}.keyName(x)", "Keyring.builder()"),
                  ("k", "String", "String", "text", 1, "x.trim()", f"{start}.keyName(x.trim())", "Keyring.builder()"),
                  ("k", "int", "int", "number", 0, "x", f"{start}.keyName(x)", "Keyring.builder()")]
        rows = c.best_rows(trials, failed={first, first + 2})
        self.assertEqual([(r["type"], r["calls"], r["code"], r["trial"]) for r in rows["k"]],
                         [("String", 1, ".keyName(x.trim())", first + 1), ("int", None, "", None)])


class Runs(unittest.TestCase):
    def test_a_test_holds_the_value_in_the_rows_type_and_finishes_the_build(self):
        key = "mpl|raw-aes-keyring|keyName"
        call = K + "RawAesKeyring.builder().keyName(x)"
        trials = [(key, "String", "String", "text", 0, "x", call, "RawAesKeyring.builder()")]
        rows = {key: [{"type": "String", "calls": 0, "code": ".keyName(x)", "trial": c.TRIALS_FIRST_LINE}]}
        text, tests = java_runs.write(rows, trials, c.TRIALS_FIRST_LINE)
        lines = text.split("\n")
        (name, (found_key, label, line, end)), = tests.items()
        self.assertEqual((found_key, label), (key, "String"))
        self.assertEqual(lines[line - 1], f"  static void {name}() {{")
        self.assertEqual(lines[end - 1], "  }")
        self.assertIn("      String x = KEY_NAME;", lines)
        self.assertIn(f"      var built = {call};", lines)
        # Only KMS keyring tests need a KMS client, which another library's classpath may not have.
        self.assertNotIn("kmsClient()", text)

    def test_a_skipped_test_says_why(self):
        key = "mpl|raw-aes-keyring|wrappingKey"
        rows = {key: [{"type": "SecretKey", "calls": 0, "code": ".wrappingKey(x)", "trial": c.TRIALS_FIRST_LINE}]}
        text, _ = java_runs.write(rows, [], c.TRIALS_FIRST_LINE)
        self.assertIn('skip(NAME, "no way to hold the value in this type yet");', text)

    def test_reads_each_run_line(self):
        out = 'RUN run_0 {"builds": true, "same": true}\nnoise\nRUN run_1 {"builds": false, "error": "x"}\n'
        self.assertEqual(java_runs.read(out), {"run_0": {"builds": True, "same": True},
                                               "run_1": {"builds": False, "error": "x"}})


@unittest.skipUnless(shutil.which("javac"), "needs javac")
class Javac(unittest.TestCase):
    def test_errors_are_reported_on_the_line_of_the_trial_that_failed(self):
        javac = c.Javac("")
        try:
            lines = ['  static void t0(String x) { Objects.requireNonNull(x); }',
                     '  static void t1(String x) { Math.abs(x); }']
            failed = javac.errors("JavaTrials", c.trials_text(lines))
        finally:
            javac.remove()
        self.assertEqual(list(failed), [c.TRIALS_FIRST_LINE + 1])


if __name__ == "__main__":
    unittest.main()
