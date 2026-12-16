#!/usr/bin/env python3
# Copyright Amazon.com Inc. or its affiliates. All Rights Reserved.
# SPDX-License-Identifier: Apache-2.0
"""Which library lines each test ran.

Usage:
  per_test_coverage.py build <coverage dir> <out dir> [--files <list>]
      Turns the raw per-test files into <out dir>/<language>.jsonl.
      --files names a file with one repository path per line; each test then
      records only those files, and llvm-cov reads only those files.
  per_test_coverage.py run-test <binary> [args...]
      A cargo target runner for `cargo nextest run`, so a crate's own tests
      write the same raw files. Set PER_TEST_COVERAGE_DIR, PER_TEST_REPOSITORY
      and PER_TEST_ROOT (the repository's root on this machine).
  per_test_coverage.py lines <jsonl> <test>
      Prints `<file>:<line>` for every line the test ran.
  per_test_coverage.py tests <jsonl> <file>:<line>
      Prints every test that ran the line.

The raw files come from the test server's PerTestCoverage listener, or from
run-test. The tools are llvm (Rust), jacoco (Java), coverage.py (Python),
gocover (Go), dotnet-coverage (.NET) and v8 (Node.js). Either way <coverage dir> holds tests.jsonl (one line per test with
its file number) and <language>/meta.json beside <language>/tests/.

Each line of <language>.jsonl is one test run:
  {"test", "junit_id", "source", "language", "repository", "commit", "status",
   "files": {"<path relative to the library repository>": [<lines hit>]}}
"source" is "test-server" or "local". junit_id is the JUnit unique id, and
empty for local tests. A fuzz run also has "fuzz": {"list", "seed", "index",
"value"}, copied from its line in tests.jsonl.
"""

import concurrent.futures
import glob
import hashlib
import json
import os
import subprocess
import sys
import tempfile

import coverage_report


def lines_hit(lcov):
    """{file: [line, ...]} for every DA line with a count above zero."""
    files, current = {}, None
    for line in lcov.splitlines():
        if line.startswith("SF:"):
            current = files.setdefault(line[3:], set())
        elif line.startswith("DA:") and current is not None:
            number, count = line[3:].split(",")[:2]
            if int(count) > 0:
                current.add(int(number))
    return {path: sorted(hits) for path, hits in sorted(files.items()) if hits}


def llvm_lines(meta, profiles, objects, only_files=None):
    """Lines hit in one test's LLVM profiles, in only_files when it is set."""
    tools = coverage_report.llvm_tools()
    with tempfile.TemporaryDirectory() as scratch:
        profdata = os.path.join(scratch, "test.profdata")
        subprocess.run([os.path.join(tools, "llvm-profdata"), "merge", "-sparse", *profiles, "-o", profdata],
                       check=True, capture_output=True)
        args = [os.path.join(tools, "llvm-cov"), "export", "-format=lcov", "-skip-expansions",
                "-skip-functions",
                # Dependencies and the standard library are not library code, and skipping them halves the time.
                "-ignore-filename-regex=(/\\.cargo/registry/|/rustc/|/\\.rustup/)",
                "-instr-profile=" + profdata, objects[0]]
        for extra in objects[1:]:
            args += ["-object", extra]
        # Source paths after the objects limit the export to those files.
        args += [os.path.join(meta["root"], path) for path in sorted(only_files or ())]
        lcov = subprocess.run(args, check=True, capture_output=True, text=True).stdout
    return lines_hit(coverage_report.relative_to_root(coverage_report.fill_branch_lines(lcov), meta))


def jacoco_lines(meta, directory, executions):
    """Lines hit in one test's JaCoCo data."""
    with tempfile.TemporaryDirectory() as scratch:
        xml_path = os.path.join(scratch, "jacoco.xml")
        subprocess.run(["java", "-jar", os.environ["TESTSERVER_JACOCO_CLI"], "report", *executions,
                        "--classfiles", os.path.join(directory, "classes"), "--xml", xml_path],
                       check=True, capture_output=True)
        lcov = coverage_report.jacoco_xml_to_lcov(xml_path, meta["sources"])
    return lines_hit(coverage_report.relative_to_root(lcov, meta))


def coverage_py_lines(meta, directory, data_file):
    """Lines hit in one test's coverage.py data file."""
    with tempfile.TemporaryDirectory() as scratch:
        lcov_path = os.path.join(scratch, "test.lcov")
        done = subprocess.run([meta["python"], "-m", "coverage", "lcov", "--rcfile=" + os.path.join(directory, "coveragerc"),
                               "--data-file=" + data_file, "-o", lcov_path], capture_output=True, text=True,
                              cwd=meta["library"])
        # A test that ran no library code leaves an empty data file.
        if done.returncode != 0 and "No data to report" in done.stdout + done.stderr:
            return {}
        done.check_returncode()
        with open(lcov_path) as f:
            lcov = f.read()
    return lines_hit(coverage_report.relative_to_root(lcov, meta))


def gocover_lines(meta, counters):
    """Lines hit in one test's Go counters directory."""
    with tempfile.TemporaryDirectory() as scratch:
        profile = os.path.join(scratch, "test.txt")
        subprocess.run(["go", "tool", "covdata", "textfmt", "-i=" + counters, "-o", profile],
                       check=True, capture_output=True)
        with open(profile) as f:
            lcov = coverage_report.go_profile_to_lcov(f.read(), meta["modules"])
    return lines_hit(coverage_report.relative_to_root(lcov, meta))


def dotnet_lines(meta, data_file):
    """Lines hit in one test's dotnet-coverage snapshot."""
    with tempfile.TemporaryDirectory() as scratch:
        xml_path = os.path.join(scratch, "test.cobertura.xml")
        subprocess.run([meta["dotnet_coverage"], "merge", data_file, "--output", xml_path,
                        "--output-format", "cobertura"], check=True, capture_output=True)
        lcov = coverage_report.cobertura_to_lcov(xml_path)
    return lines_hit(coverage_report.relative_to_root(lcov, meta))


def v8_lines(meta, data):
    """Lines hit in one test's directory of V8 coverage files."""
    with tempfile.TemporaryDirectory() as scratch:
        lcov = coverage_report.v8_lcov(meta, [data], os.path.join(scratch, "lcov"), quiet=True)
    return lines_hit(coverage_report.relative_to_root(lcov, meta))


# The suffix of each tool's per-test files, after "<file>.<target label>".
SUFFIXES = {
    "llvm": ".profraw",
    "jacoco": ".exec",
    "coverage.py": ".coverage",
    "gocover": ".gocover",
    "dotnet-coverage": ".coverage",
    "v8": ".v8",
}


def build(coverage_dir, out_dir, only_files=None):
    index_path = os.path.join(coverage_dir, "tests.jsonl")
    if not os.path.exists(index_path):
        print("::notice::no per-test coverage in %s" % coverage_dir)
        return
    with open(index_path) as f:
        tests = [json.loads(line) for line in f if line.strip()]
    os.makedirs(out_dir, exist_ok=True)
    for meta_path in sorted(glob.glob(os.path.join(coverage_dir, "*", "meta.json"))):
        directory = os.path.dirname(meta_path)
        with open(meta_path) as f:
            meta = json.load(f)
        if meta["tool"] not in SUFFIXES:
            continue
        # A server built without the per-test dump wrote no test files.
        if not glob.glob(os.path.join(directory, "tests", "*")):
            print("::notice::%s gave no per-test coverage" % meta["language"])
            continue

        def convert(test):
            files = {}
            if test["status"] != "skipped":
                raw = glob.glob(os.path.join(directory, "tests", test["file"] + ".*" + SUFFIXES[meta["tool"]]))
                if not raw:
                    files = {}
                elif meta["tool"] == "llvm":
                    objects = [test["object"]] if test.get("object") else meta["objects"]
                    files = llvm_lines(meta, raw, objects, only_files)
                elif meta["tool"] == "jacoco":
                    files = jacoco_lines(meta, directory, raw)
                else:
                    # Two targets of one language each wrote a file; a line either one ran counts.
                    files = {}
                    for path in raw:
                        if meta["tool"] == "coverage.py":
                            hit = coverage_py_lines(meta, directory, path)
                        elif meta["tool"] == "gocover":
                            hit = gocover_lines(meta, path)
                        elif meta["tool"] == "v8":
                            hit = v8_lines(meta, path)
                        else:
                            hit = dotnet_lines(meta, path)
                        for name, lines in hit.items():
                            files[name] = sorted(set(files.get(name, [])) | set(lines))
                if only_files is not None:
                    files = {path: hits for path, hits in files.items() if path in only_files}
            record = {
                "test": test["test"],
                "junit_id": test.get("junit_id", ""),
                "source": test.get("source", "test-server"),
                "language": meta["language"],
                "repository": meta["repository"],
                "commit": meta["commit"],
                "status": test["status"],
                "files": files,
            }
            if "fuzz" in test:
                record["fuzz"] = test["fuzz"]
            return record

        out_path = os.path.join(out_dir, meta["language"] + ".jsonl")
        with concurrent.futures.ThreadPoolExecutor(os.cpu_count()) as pool, open(out_path, "w") as out:
            for record in pool.map(convert, tests):
                out.write(json.dumps(record) + "\n")
        print("%s: %d tests -> %s" % (meta["language"], len(tests), out_path))


def run_test(command):
    """Runs one nextest test with its own LLVM profile file, then records it."""
    test_name = os.environ.get("NEXTEST_TEST_NAME")
    if not test_name:
        # nextest also runs each binary to list its tests.
        os.execvp(command[0], command)
    directory = os.environ["PER_TEST_COVERAGE_DIR"]
    test = "%s::%s" % (os.environ["NEXTEST_BINARY_ID"], test_name)
    file = hashlib.sha1(test.encode()).hexdigest()[:16]
    tests_dir = os.path.join(directory, "rust", "tests")
    os.makedirs(tests_dir, exist_ok=True)
    meta_path = os.path.join(directory, "rust", "meta.json")
    if not os.path.exists(meta_path):
        meta = {
            "language": "rust",
            "tool": "llvm",
            "repository": os.environ["PER_TEST_REPOSITORY"],
            "commit": subprocess.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True,
                                     cwd=os.environ["PER_TEST_ROOT"]).stdout.strip(),
            "root": os.environ["PER_TEST_ROOT"],
            "objects": [],
        }
        # Tests run in parallel, so the first writer wins and the rest see the file.
        temporary = "%s.%d" % (meta_path, os.getpid())
        with open(temporary, "w") as f:
            json.dump(meta, f)
        os.replace(temporary, meta_path)
    env = dict(os.environ, LLVM_PROFILE_FILE=os.path.join(tests_dir, file + ".rust.profraw"))
    status = subprocess.run(command, env=env).returncode
    record = {"test": test, "junit_id": "", "source": "local", "file": file,
              "status": "passed" if status == 0 else "failed", "object": os.path.abspath(command[0])}
    # One short write per line keeps lines from parallel tests whole.
    with open(os.path.join(directory, "tests.jsonl"), "a") as f:
        f.write(json.dumps(record) + "\n")
    sys.exit(status)


def read(jsonl):
    with open(jsonl) as f:
        return [json.loads(line) for line in f if line.strip()]


def main():
    command, args = sys.argv[1], sys.argv[2:]
    if command == "build":
        only_files = None
        if len(args) == 4 and args[2] == "--files":
            with open(args[3]) as f:
                only_files = {line.strip() for line in f if line.strip()}
            args = args[:2]
        build(*args, only_files)
    elif command == "run-test":
        run_test(args)
    elif command == "lines":
        jsonl, test = args
        for record in read(jsonl):
            if test in (record["test"], record["junit_id"]):
                for path, hits in record["files"].items():
                    for line in hits:
                        print("%s:%d" % (path, line))
    elif command == "tests":
        jsonl, location = args
        path, line = location.rsplit(":", 1)
        for record in read(jsonl):
            if int(line) in record["files"].get(path, []):
                print(record["test"])
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
