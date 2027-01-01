#!/usr/bin/env python3
# Copyright Amazon.com Inc. or its affiliates. All Rights Reserved.
# SPDX-License-Identifier: Apache-2.0
"""Mutation testing of a Rust library against the test server Tests and the crate's own tests.

--language go, python, net or javascript mutates a library in that language instead; see --language.

Usage:
  mutate.py --repo <rust repo> --crates mpl[,esdk] --server <dir>:<binary>
            --tests-jvm <tests-jvm.json> --per-test <jsonl>[,<jsonl>...]
            --work <dir> --out <results.json>
            [--changed-since <git ref>] [--servers N] [--cache <file>]
            [--sample N] [--no-select] [--no-stop] [--relaunch] [--new-jvm]
            [--library mpl] [--fail-on-survivors]
            [--target-language rust-dafny] [--control-crate <dir>] [--scope <lines.json>]

A mutant is a small change to the library, such as `<` turned into `<=`.
A test kills a mutant when it fails with the mutant on. A mutant that no test
kills shows a change the tests do not notice.

How this stays fast on one machine:
  - Every mutant is built into one throwaway copy of the library, each behind
    `test_server_control::mutant::is_on(<id>)` (rust-schemata/). One build, not one per mutant.
  - The mutated server starts once and switches mutants on `POST /control/mutant`.
  - Each mutant runs only the tests that ran its line on the unmutated library
    (the per-test coverage files). A mutant on a line no test runs costs nothing.
  - It stops at the first test that kills, and tries the test that killed the
    mutant last time first, then the tests that ran the fewest lines.
  - A cache keyed by the mutant, the library source and the test source skips
    mutants whose answer cannot have changed.
  - --changed-since keeps only mutants on lines changed since a git ref.
  - --servers N runs N mutated servers, each with its own Tests JVM.
The --no-select, --no-stop, --relaunch and --new-jvm flags turn single steps off,
to measure what each one saves.

For a repository with no test-server-control crate, such as the MPL's
Dafny-generated Rust, --control-crate names one (rust-control/) to copy in, and
the server gets it as a dependency too. --scope names a JSON object
{"<file>": [<line>, ...]}, such as rust_scope.py writes: only mutants on those
lines are made. --target-language is the language whose test server target the
Tests point at the mutated server.

--fail-on-survivors exits 1 when a mutant survives or sits on a line no test runs.
results.py describes results.json.
"""

import argparse
import collections
import concurrent.futures
import hashlib
import json
import os
import random
import re
import socket
import subprocess
import sys
import tempfile
import time

import results as results_file

HERE = os.path.dirname(os.path.abspath(__file__))
SCHEMATA_DIR = os.path.join(HERE, "rust-schemata")
CONTROL_CRATE = "test-server-control"
GO_SCHEMATA_DIR = os.path.join(HERE, "go-schemata")
GO_CONTROL_DIR = os.path.join(HERE, "go-control")
# The package the Go mutant switch is copied to, in each Go module that --crates names.
GO_SWITCH_PACKAGE = "testservermutant"
PY_SCHEMATA = os.path.join(HERE, "py-schemata.py")
NET_SCHEMATA_DIR = os.path.join(HERE, "net-schemata")
NET_SWITCH = os.path.join(HERE, "net-control", "MutantSwitch.cs")
PY_CONTROL_DIR = os.path.join(HERE, "py-control")
JS_SCHEMATA = os.path.join(HERE, "js-schemata.js")
# Set by main: "rust", "go", "python", "net" or "javascript", and for the others the --only, --roots and
# --skip-methods scope.
LANGUAGE = {"name": "rust", "scope": []}
LOCAL_TIMEOUT_SECONDS = 60
SERVER_TIMEOUT_SECONDS = 60


def log(message):
    print("[mutate] " + message, flush=True)


def run(cmd, **kw):
    return subprocess.run(cmd, check=True, **kw)


class Clock:
    """Wall time per phase, for the speed report."""

    def __init__(self):
        self.phases = collections.OrderedDict()

    def phase(self, name):
        clock = self

        class Timer:
            def __enter__(self):
                self.start = time.monotonic()

            def __exit__(self, *_):
                clock.phases[name] = clock.phases.get(name, 0) + time.monotonic() - self.start

        return Timer()


# ---------------------------------------------------------------- the mutated copy

def tracked_sources(repo, crate):
    if LANGUAGE["name"] == "net":
        # The Dafny-generated C# is transpiled, not committed; the library's tests are not its code.
        found = []
        for parent, names, files in os.walk(os.path.join(repo, crate)):
            names[:] = [n for n in names if n not in ("bin", "obj", "tests")]
            found += [os.path.relpath(os.path.join(parent, f), repo) for f in files if f.endswith(".cs")]
        return sorted(found)
    if LANGUAGE["name"] == "python":
        # The generated Python is transpiled, not committed, so git doesn't list it.
        found = []
        for parent, _, names in os.walk(os.path.join(repo, crate)):
            found += [os.path.relpath(os.path.join(parent, n), repo) for n in names if n.endswith(".py")]
        return sorted(found)
    if LANGUAGE["name"] == "go":
        listed = run(["git", "-C", repo, "ls-files", crate], capture_output=True, text=True).stdout.split()
        return sorted(path for path in listed if path.endswith(".go") and not path.endswith("_test.go"))
    if LANGUAGE["name"] == "javascript":
        listed = run(["git", "-C", repo, "ls-files", crate + "/src"], capture_output=True, text=True).stdout.split()
        return sorted(path for path in listed if path.endswith(".ts") and not path.endswith(".d.ts"))
    listed = run(["git", "-C", repo, "ls-files", crate + "/src"], capture_output=True, text=True).stdout.split()
    return sorted(path for path in listed if path.endswith(".rs"))


def go_module(copy, crate):
    with open(os.path.join(copy, crate, "go.mod")) as f:
        return next(line.split()[1] for line in f if line.startswith("module "))


def schemata_tool():
    """The command that writes the mutants, as a list."""
    if LANGUAGE["name"] == "python":
        return [sys.executable, PY_SCHEMATA]
    if LANGUAGE["name"] == "javascript":
        return ["node", JS_SCHEMATA]
    if LANGUAGE["name"] == "net":
        target = os.environ.get("MUTATION_SCHEMATA_TARGET", os.path.join(NET_SCHEMATA_DIR, "bin", "tool"))
        run(["dotnet", "build", "-c", "Release", "-o", target, "--nologo", "-v", "quiet"], cwd=NET_SCHEMATA_DIR)
        return ["dotnet", os.path.join(target, "net-mutant-schemata.dll")]
    if LANGUAGE["name"] == "go":
        target = os.path.join(os.environ.get("MUTATION_SCHEMATA_TARGET", os.path.join(GO_SCHEMATA_DIR, "target")))
        run(["go", "build", "-o", os.path.join(target, "go-mutant-schemata"), "."], cwd=GO_SCHEMATA_DIR)
        return [os.path.join(target, "go-mutant-schemata")]
    target = os.environ.get("MUTATION_SCHEMATA_TARGET", os.path.join(SCHEMATA_DIR, "target"))
    run(["cargo", "build", "--quiet", "--release", "--manifest-path", os.path.join(SCHEMATA_DIR, "Cargo.toml"),
         "--target-dir", target])
    return [os.path.join(target, "release", "rust-mutant-schemata")]


def copy_repo(repo, copy):
    os.makedirs(copy, exist_ok=True)
    run(["rsync", "-a", "--delete", "--exclude", "target", "--exclude", ".git", "--exclude", "*.profraw",
         os.path.realpath(repo) + "/", copy + "/"])


def write_mutants(tool, repo, copy, crates, skip, lines_file, out):
    """Rewrites the copy's crate sources with every mutant; returns the mutant list."""
    for crate in crates:
        for path in tracked_sources(repo, crate):
            with open(os.path.join(repo, path), "rb") as original, open(os.path.join(copy, path), "wb") as target:
                target.write(original.read())
    files = [path for crate in crates for path in tracked_sources(repo, crate)]
    cmd = tool + ["--root", copy, "--out", out, "--skip", ",".join(map(str, sorted(skip)))]
    if LANGUAGE["name"] == "go":
        cmd += ["--switch", go_module(copy, crates[0]) + "/" + GO_SWITCH_PACKAGE] + LANGUAGE["scope"]
    if LANGUAGE["name"] in ("python", "net", "javascript"):
        cmd += LANGUAGE["scope"]
    if lines_file:
        cmd += ["--lines", lines_file]
    run(cmd + files)
    with open(out) as f:
        return json.load(f)


def add_control_dependency(copy, crates):
    """Adds the copy's test-server-control crate to each of `crates`' dependencies."""
    for crate in crates:
        path = os.path.join(copy, crate, "Cargo.toml")
        with open(path) as f:
            text = f.read()
        if CONTROL_CRATE in text:
            continue
        line = '%s = { path = "%s" }\n' % (CONTROL_CRATE, os.path.relpath(os.path.join(copy, CONTROL_CRATE), os.path.join(copy, crate)))
        text = text.replace("\n[dependencies]\n", "\n[dependencies]\n" + line, 1)
        with open(path, "w") as f:
            f.write(text)


def copy_go_switch(copy, crates):
    """Copies the Go mutant switch package into each Go module."""
    for crate in crates:
        target = os.path.join(copy, crate, GO_SWITCH_PACKAGE)
        os.makedirs(target, exist_ok=True)
        run(["cp", os.path.join(GO_CONTROL_DIR, "mutant.go"), target])


def copy_control_crate(source, copy):
    target = os.path.join(copy, CONTROL_CRATE)
    if not os.path.isdir(target):
        run(["rsync", "-a", "--exclude", "target", os.path.realpath(source) + "/", target + "/"])


def python_path(work):
    """The mutated server's PYTHONPATH: the copy's library source, then the mutant switch."""
    return os.pathsep.join([os.path.join(work, "copy", LANGUAGE["python_source"]), os.path.join(work, "py-control")])


def build_env(target_dir):
    if LANGUAGE["name"] == "go":
        # The copy's go.mod files and go.sum stay as they are.
        # A package full of mutants takes a lot of memory to compile, so one compiles at a time.
        return dict(os.environ, GOFLAGS="-mod=mod -p=1")
    # --cap-lints: the mutants trip lints (unreachable code, unused values) that would fail a -D warnings build.
    return dict(os.environ, CARGO_TARGET_DIR=target_dir, RUSTFLAGS="--cfg testserver_mutants --cap-lints=allow")


REWRITTEN = {}


def mutant_at(copy, path, line):
    """The id of the mutant whose switch is closest above `line` in a rewritten file."""
    if path not in REWRITTEN:
        with open(os.path.join(copy, path)) as f:
            REWRITTEN[path] = f.read().splitlines()
    lines = REWRITTEN[path]
    for number in range(min(line, len(lines)), 0, -1):
        found = re.findall(r"mutant::is_on\((\d+)u32\)|mutantSwitch\.On\((\d+)\)|MutantSwitch\.On\((\d+)\)",
                           lines[number - 1])
        found = [rust or go or net for rust, go, net in found]
        if found:
            return int(found[-1])
    return None


def unviable_go_mutants(copy, server_dir):
    """Ids of Go mutants that do not compile, from one `go build` of the server."""
    directory = os.path.join(copy, server_dir)
    result = subprocess.run(["go", "build", "-tags", "testserver_mutants", "-o", os.devnull, "."], cwd=directory,
                            env=build_env(None), capture_output=True, text=True)
    found, other = set(), []
    for line in result.stderr.splitlines():
        match = re.match(r"^(\S+\.go):(\d+):\d+: ", line.strip())
        if not match:
            continue
        path = os.path.relpath(os.path.normpath(os.path.join(directory, match.group(1))), copy)
        mutant = mutant_at(copy, path, int(match.group(2))) if os.path.exists(os.path.join(copy, path)) else None
        if mutant is None:
            other.append(line)
        else:
            found.add(mutant)
    if result.returncode != 0 and not found:
        raise RuntimeError("the mutated copy fails to build for a reason no mutant explains:\n"
                           + "\n".join(other[:5] or result.stderr.splitlines()[-5:]))
    return found


def unviable_net_mutants(copy, server_dir):
    """Ids of C# mutants that do not compile, from one `dotnet build` of the server."""
    directory = os.path.join(copy, server_dir)
    result = subprocess.run(["dotnet", "build", "-c", "Release", "--nologo", "-v", "quiet", "-clp:NoSummary"],
                            cwd=directory, capture_output=True, text=True)
    found, other = set(), []
    for line in result.stdout.splitlines():
        match = re.match(r"^\s*(\S+\.cs)\((\d+),\d+\): error ", line)
        if not match:
            # Such as the compiler itself failing, which names no line of the copy.
            if ": error " in line:
                other.append(line)
            continue
        path = os.path.relpath(os.path.normpath(os.path.join(directory, match.group(1))), copy)
        mutant = mutant_at(copy, path, int(match.group(2))) if os.path.exists(os.path.join(copy, path)) else None
        if mutant is None:
            other.append(line)
        else:
            found.add(mutant)
    if result.returncode != 0 and not found:
        raise RuntimeError("the mutated copy fails to build for a reason no mutant explains:\n"
                           + "\n".join(other[:5] or result.stdout.splitlines()[-5:]))
    return found


def unviable_mutants(copy, crates, server_dir, target_dir):
    """Ids of mutants that do not compile, from one `cargo check` per crate and the server."""
    if LANGUAGE["name"] == "net":
        return unviable_net_mutants(copy, server_dir)
    if LANGUAGE["name"] == "go":
        return unviable_go_mutants(copy, server_dir)
    if LANGUAGE["name"] == "python":
        # ast.unparse writes valid Python, so every mutant runs.
        return set()
    if LANGUAGE["name"] == "javascript":
        # The TypeScript printer writes valid TypeScript, and js-schemata.js compiles it with no type check.
        return set()
    found, other = set(), []
    for directory in [os.path.join(copy, crate) for crate in crates] + [os.path.join(copy, server_dir)]:
        result = subprocess.run(["cargo", "check", "--tests", "--message-format=json"], cwd=directory,
                                env=build_env(target_dir), capture_output=True, text=True)
        for line in result.stdout.splitlines():
            if not line.startswith("{"):
                continue
            message = json.loads(line)
            if message.get("reason") != "compiler-message" or message["message"]["level"] != "error":
                continue
            spans = [span for span in message["message"]["spans"] if span["is_primary"]] or message["message"]["spans"]
            ids = set()
            for span in spans:
                path = os.path.relpath(os.path.normpath(os.path.join(directory, span["file_name"])), copy)
                mutant = mutant_at(copy, path, span["line_start"])
                if mutant is not None:
                    ids.add(mutant)
            if ids:
                found |= ids
            elif message["message"]["spans"]:
                other.append(message["message"]["rendered"])
        if result.returncode != 0 and not found and other:
            raise RuntimeError("the mutated copy fails to build for a reason no mutant explains:\n" + "\n".join(other[:5]))
    return found


def prepare(args, clock, tool, lines_file, skip, local_tests=True):
    """Writes and builds the mutated copy, leaving out the `skip` ids.

    Returns (ids that do not compile, local test binaries).
    """
    copy = os.path.join(args.work, "copy")
    target_dir = os.path.join(args.work, "target")
    server_dir, _ = args.server.split(":")
    unviable = set()
    while True:
        with clock.phase("write mutants"):
            write_mutants(tool, args.repo, copy, args.crates, skip | unviable, lines_file,
                          os.path.join(args.work, "mutants-built.json"))
            REWRITTEN.clear()
        with clock.phase("find mutants that do not compile"):
            bad = unviable_mutants(copy, args.crates, server_dir, target_dir) - unviable
        log("%d do not compile" % len(bad))
        if not bad:
            break
        unviable |= bad
    with clock.phase("build"):
        if LANGUAGE["name"] in ("python", "net"):
            # unviable_net_mutants' last build, with no unviable mutant left, built the server.
            return unviable, {}
        if LANGUAGE["name"] == "javascript":
            # Only the library's compiled JavaScript changes; the server's build in the copy stays as it is.
            files = [path for crate in args.crates for path in tracked_sources(args.repo, crate)]
            run(["node", JS_SCHEMATA, "--compile", "--repo", args.repo, "--root", copy,
                 "--rewritten", os.path.join(args.work, "mutants-built.json")] + files)
            return unviable, {}
        if LANGUAGE["name"] == "go":
            binary = os.path.join(target_dir, "release", args.server.split(":")[1])
            run(["go", "build", "-tags", "testserver_mutants", "-o", binary, "."], cwd=os.path.join(copy, server_dir),
                env=build_env(target_dir))
            return unviable, {}
        run(["cargo", "build", "--release", "--quiet"], cwd=os.path.join(copy, server_dir), env=build_env(target_dir))
        binaries = {}
        for crate in args.crates if local_tests else []:
            # --release shares the dependencies the server build just compiled.
            result = run(["cargo", "test", "--release", "--no-run", "--message-format=json"], cwd=os.path.join(copy, crate),
                         env=build_env(target_dir), capture_output=True, text=True)
            for line in result.stdout.splitlines():
                if not line.startswith("{"):
                    continue
                message = json.loads(line)
                if message.get("reason") != "compiler-artifact" or not message.get("executable") or not message["profile"]["test"]:
                    continue
                package = re.sub(r".*[/#]([^@#/]+)@.*", r"\1", message["package_id"])
                target = message["target"]
                binary_id = package if "lib" in target["kind"] else "%s::%s" % (package, target["name"])
                binaries[binary_id] = (message["executable"], os.path.join(copy, crate))
    return unviable, binaries


# ---------------------------------------------------------------- which tests to run

def load_coverage(paths):
    """{(file, line): [test record, ...]} from per-test coverage files of the unmutated library."""
    by_line = collections.defaultdict(list)
    for path in paths:
        with open(path) as f:
            for text in f:
                record = json.loads(text)
                if record["status"] != "passed":
                    continue
                record["size"] = sum(len(lines) for lines in record["files"].values())
                for file, lines in record["files"].items():
                    for line in lines:
                        by_line[(file, line)].append(record)
    if paths and not by_line:
        # Every mutant would be "not covered"; that is a broken coverage pass, not a result.
        sys.exit("no passing test in %s ran any library line; the coverage pass recorded nothing" % ", ".join(paths))
    return by_line


def plan_tests(mutant, by_line, all_tests, args, killer):
    """The tests to try on a mutant, cheapest likely killer first. Local tests start in ~1 ms, so they go first."""
    if args.no_select:
        tests = list(all_tests)
    else:
        tests = list({record["test"]: record for record in by_line.get((mutant["file"], mutant["line"]), [])}.values())
    tests.sort(key=lambda record: (killer not in (record["test"], record["junit_id"]), record["source"] != "local", record["size"], record["test"]))
    return tests


# ---------------------------------------------------------------- running

def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Server:
    """A mutated server: `command` is the binary, or the interpreter and module, before the port."""

    def __init__(self, command, cwd, log_path=None, env=None):
        self.command = command if isinstance(command, list) else [command]
        self.cwd, self.process, self.port = cwd, None, None
        self.log_path, self.env = log_path, env

    def start(self, attempts=5):
        # A server can die just after it starts listening: .NET's HttpListener crashes when a connection
        # arrives while it is still starting. So it must still be up a moment later, or it starts again.
        for _ in range(attempts):
            self.port = free_port()
            out = open(self.log_path, "a") if self.log_path else subprocess.DEVNULL
            self.process = subprocess.Popen(self.command + [str(self.port)], cwd=self.cwd, env=self.env,
                                            stdout=out, stderr=subprocess.STDOUT)
            deadline, listening = time.monotonic() + 30, False
            while not listening and time.monotonic() < deadline and self.process.poll() is None:
                try:
                    socket.create_connection(("127.0.0.1", self.port), timeout=0.2).close()
                    listening = True
                except OSError:
                    time.sleep(0.05)
            if not listening and self.process.poll() is None:
                self.stop()
                raise RuntimeError("the mutated server did not start on port %d" % self.port)
            time.sleep(0.5)
            if self.process.poll() is None:
                return
        raise RuntimeError("the mutated server kept exiting as it started, on port %d, last with exit code %s"
                           % (self.port, self.process.returncode))

    def stop(self):
        if self.process:
            self.process.kill()
            self.process.wait()
            self.process = None

    @property
    def url(self):
        return "http://127.0.0.1:%d" % self.port


def run_local(mutant_id, record, binaries):
    # The test name is "<binary id>::<test path>", and a binary id can hold one `::` itself.
    parts = record["test"].split("::")
    for split in range(len(parts) - 1, 0, -1):
        binary_id, name = "::".join(parts[:split]), "::".join(parts[split:])
        if binary_id in binaries:
            break
    else:
        raise RuntimeError("no test binary for " + record["test"])
    executable, cwd = binaries[binary_id]
    env = dict(os.environ, TESTSERVER_MUTANT=str(mutant_id))
    try:
        result = subprocess.run([executable, "--exact", name, "--test-threads", "1", "-q"], cwd=cwd, env=env,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=LOCAL_TIMEOUT_SECONDS)
    except subprocess.TimeoutExpired:
        return "timed_out"
    return "passed" if result.returncode == 0 else "killed"


def run_local_tests(mutant, tests, binaries, stop_early):
    started, run_count = time.monotonic(), 0
    outcome = {"status": "survived"}
    for record in tests:
        if record["source"] != "local":
            continue
        run_count += 1
        status = run_local(mutant["id"], record, binaries)
        if status != "passed":
            outcome = {"status": status, "killed_by": record["test"]}
            if stop_early:
                break
    outcome.update(tests_run=run_count, seconds=time.monotonic() - started)
    return outcome


def run_server_tests(args, jobs, binary, server_cwd, tests_jvm, results_path, clock, env=None):
    """Runs [(mutant id, [junit ids])] through MutantRunner on args.servers mutated servers."""
    if not jobs:
        return {}

    def run_shard(index, shard, results_path):
        out = "%s.%d" % (results_path, index)
        open(out, "w").close()
        remaining, results = list(shard), {}
        one_at_a_time = args.relaunch or args.new_jvm
        server = Server(binary, server_cwd, "%s.server.%d.log" % (results_path, index), env)
        server.start()
        # A failed shard still stops its server; a server left running outlives mutate.py.
        try:
            while remaining:
                # A mutant can crash the server, such as with a stack overflow. The test that was running
                # then failed, so that mutant is killed, and the rest get a new server.
                if server.process.poll() is not None:
                    log("server %d exited with %s; starting it again" % (index, server.process.returncode))
                    server.start()
                batch = remaining[:1] if one_at_a_time else remaining
                plan = {
                    "servers": [server.url],
                    "system_properties": system_properties(tests_jvm, server.url, args.target_language),
                    "timeout_seconds": SERVER_TIMEOUT_SECONDS,
                    "stop_at_first_kill": not args.no_stop,
                    "mutants": [{"id": mutant_id, "tests": tests} for mutant_id, tests in batch],
                }
                plan_path = "%s.plan.%d.json" % (results_path, index)
                with open(plan_path, "w") as f:
                    json.dump(plan, f)
                exit_code = subprocess.run(["java", "-cp", tests_jvm["class_path"],
                                            "aws.cryptography.testserver.tests.MutantRunner", plan_path,
                                            out]).returncode
                before = len(results)
                with open(out) as f:
                    for text in f:
                        record = json.loads(text)
                        results[record["id"]] = record
                if len(results) == before:
                    raise RuntimeError("MutantRunner exited %d without a result; see its output" % exit_code)
                remaining = [job for job in remaining if job[0] not in results]
                # A timed-out mutant may have left the server looping, so it gets a fresh one.
                if args.relaunch or exit_code == 3:
                    server.stop()
                    if remaining:
                        server.start()
        finally:
            server.stop()
        return results

    def run_shards(jobs, results_path):
        shards = [shard for shard in (jobs[i::args.servers] for i in range(args.servers)) if shard]
        merged = {}
        with concurrent.futures.ThreadPoolExecutor(len(shards)) as pool:
            for shard_results in pool.map(lambda pair: run_shard(pair[0], pair[1], results_path), enumerate(shards)):
                merged.update(shard_results)
        return merged

    merged = run_shards(jobs, results_path)

    # A test can fail for a reason that has nothing to do with its mutant, such as a slow machine. So each
    # kill is tried once more with only the killing test, on fresh servers. A mutant that test no longer
    # kills runs all its tests again, and that second answer counts.
    killed = [(mutant_id, [result["killed_by"]]) for mutant_id, result in merged.items()
              if result["status"] == "killed" and result.get("killed_by")]
    if killed and not args.no_stop:
        again = run_shards(killed, "%s.confirm" % results_path)
        unconfirmed = [job for job in jobs if job[0] in again and again[job[0]]["status"] != "killed"]
        if unconfirmed:
            log("%d kills did not repeat; running those mutants' tests again" % len(unconfirmed))
            merged.update(run_shards(unconfirmed, "%s.retry" % results_path))
    return merged


def server_test_id(record):
    """The JUnit id to run against the mutated server for one per-test record, or None when it can't run alone.

    The mutated run has only the target language, so a test parameterized by targets has fewer
    invocations there, and its invocation numbers differ from the full run's. Every test template runs
    whole. A test in a @Nested class, such as the S3EC's DecryptTests, is one phase of a suite whose
    later phases wait for the earlier ones in the same JVM, so it is not run."""
    if "/[nested-class:" in record["junit_id"]:
        return None
    return re.sub(r"/\[test-template-invocation:#\d+\]$", "", record["junit_id"])


def system_properties(tests_jvm, url, language="rust"):
    """The Tests JVM's testserver.* properties, with only the `language` target, pointed at the mutated server."""
    properties = dict(tests_jvm["system_properties"])
    properties.pop("testserver.featureGateLog", None)
    targets = []
    for entry in properties["testserver.targets"].split(","):
        key, _, _ = entry.partition("=")
        if key.split(":")[0] == language:
            targets.append(key + "=" + url)
    properties["testserver.targets"] = ",".join(targets)
    properties.pop("testserver.focus", None)
    return properties


# ---------------------------------------------------------------- cache

def tree_hash(repo, paths):
    """A hash of the tracked files under `paths`, including uncommitted changes."""
    files = run(["git", "-C", repo, "ls-files", "--", *paths], capture_output=True, text=True).stdout.split()
    digest = hashlib.sha256()
    for path in sorted(files):
        full = os.path.join(repo, path)
        if os.path.isfile(full):
            digest.update(path.encode() + b"\0")
            with open(full, "rb") as f:
                digest.update(hashlib.sha256(f.read()).digest())
    return digest.hexdigest()


def untracked_hash(repo, crates):
    """A hash of the generated Python, which git doesn't track; empty for the other languages."""
    if LANGUAGE["name"] not in ("python", "net"):
        return ""
    digest = hashlib.sha256()
    # Dafny writes its command line, with the checkout's absolute path, into the generated code,
    # and each CI job checks out to a different directory.
    root = os.path.abspath(repo).encode()
    for crate in crates:
        for path in tracked_sources(repo, crate):
            digest.update(path.encode() + b"\0")
            with open(os.path.join(repo, path), "rb") as f:
                digest.update(hashlib.sha256(f.read().replace(root, b"<checkout>")).digest())
    return digest.hexdigest()


def tool_hash():
    """A hash of this script and the language's mutant writer and switch."""
    digest = hashlib.sha256()
    if LANGUAGE["name"] == "go":
        parts = [GO_SCHEMATA_DIR, GO_CONTROL_DIR]
    elif LANGUAGE["name"] == "python":
        parts = [PY_CONTROL_DIR]
    elif LANGUAGE["name"] == "net":
        parts = [os.path.dirname(NET_SWITCH), NET_SCHEMATA_DIR]
    elif LANGUAGE["name"] == "javascript":
        parts = []
    else:
        parts = [os.path.join(SCHEMATA_DIR, "src"), os.path.join(HERE, "rust-control", "src")]
    files = [os.path.abspath(__file__)] + {"python": [PY_SCHEMATA], "javascript": [JS_SCHEMATA]}.get(LANGUAGE["name"], [])
    for directory in parts:
        for parent, _, names in os.walk(directory):
            if "/bin" in parent or "/obj" in parent:
                continue
            files += [os.path.join(parent, name) for name in names
                      if name.endswith((".go", ".rs", ".mod", ".toml", ".py", ".cs", ".csproj"))]
    for path in sorted(files):
        digest.update(os.path.relpath(path, HERE).encode() + b"\0")
        with open(path, "rb") as f:
            digest.update(hashlib.sha256(f.read()).digest())
    return digest.hexdigest()


def mutant_key(mutant, code_hash):
    described = "%s:%d:%d:%s:%s" % (mutant["file"], mutant["line"], mutant["column"], mutant["kind"], mutant["description"])
    return hashlib.sha256((described + "\0" + code_hash).encode()).hexdigest()


# ---------------------------------------------------------------- main

def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--repo", required=True)
    parser.add_argument("--repository", default="aws/aws-crypto-tools-rust", help="owner/name, for links to the code")
    parser.add_argument("--crates", required=True, type=lambda s: s.split(","))
    parser.add_argument("--server", required=True, help="<server dir>:<binary name>, relative to --repo")
    parser.add_argument("--tests-jvm", required=True)
    parser.add_argument("--tests-source", default=[], type=lambda s: s.split(","),
                        help="test directories whose change invalidates the cache")
    parser.add_argument("--per-test", required=True, type=lambda s: s.split(","))
    parser.add_argument("--work", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--changed-since")
    parser.add_argument("--servers", type=int, default=1)
    parser.add_argument("--jobs", type=int, default=os.cpu_count(), help="mutants whose local tests run at once")
    parser.add_argument("--cache")
    parser.add_argument("--sample", type=int, help="run only this many mutants, chosen at random with a fixed seed")
    parser.add_argument("--no-select", action="store_true", help="run every test on every mutant")
    parser.add_argument("--no-stop", action="store_true", help="keep running tests after one kills")
    parser.add_argument("--relaunch", action="store_true", help="start a new server and JVM for every mutant")
    parser.add_argument("--new-jvm", action="store_true", help="start a new Tests JVM for every mutant")
    parser.add_argument("--library", help="esdk, mpl, dbesdk or prim; defaults to the first crate")
    parser.add_argument("--fail-on-survivors", action="store_true")
    parser.add_argument("--target-language", default="rust", help="the test server language of the mutated server")
    parser.add_argument("--control-crate", help="a test-server-control crate to copy in when --repo has none")
    parser.add_argument("--scope", help="a JSON object of the only lines to mutate, per file")
    parser.add_argument("--language", choices=["rust", "go", "python", "net", "javascript"], default="rust",
                        help="go: --crates are Go modules, mutated by go-schemata/; "
                             "python: --crates is a folder of generated Python, mutated by py-schemata.py; "
                             "net: --crates is a .NET library project folder, mutated by net-schemata/; "
                             "javascript: --crates are TypeScript package folders such as modules/kms-keyring, "
                             "whose src/ js-schemata.js mutates, and --server is <server dir>:<script> "
                             "for node, such as test-server:build/src/main.js")
    parser.add_argument("--python", help="python: the server's interpreter, whose venv has the server and library")
    parser.add_argument("--python-source", help="python: the folder, relative to --repo, that the library's "
                                                "packages import from")
    parser.add_argument("--only", help="go: the package directories to mutate (go-mutant-schemata --only); "
                                       "javascript: the files or folders to mutate (js-schemata.js --only)")
    parser.add_argument("--roots", help="go: mutate only functions these can call (go-mutant-schemata --roots)")
    parser.add_argument("--skip-methods", help="go: never mutate functions whose name matches this regex")
    args = parser.parse_args()
    LANGUAGE["name"] = args.language
    LANGUAGE["python_source"] = args.python_source
    for flag, value in (("--only", args.only), ("--roots", args.roots), ("--skip-methods", args.skip_methods)):
        if value:
            LANGUAGE["scope"] += [flag, value]
    args.work = os.path.abspath(args.work)
    os.makedirs(args.work, exist_ok=True)

    clock = Clock()
    total_start = time.monotonic()
    with clock.phase("build the schemata tool"):
        tool = schemata_tool()
    lines_file = None
    if args.changed_since or args.scope:
        lines = None
        if args.scope:
            with open(args.scope) as f:
                lines = {path: set(numbers) for path, numbers in json.load(f).items()}
        if args.changed_since:
            changed = {path: set(numbers) for path, numbers in
                       results_file.changed_lines(args.repo, args.changed_since,
                                                  {"go": ["*.go"], "javascript": ["*.ts"]}.get(args.language, ["*.rs"])).items()}
            lines = changed if lines is None else {path: lines[path] & changed[path] for path in lines if path in changed}
        lines_file = os.path.join(args.work, "mutate-lines.json")
        with open(lines_file, "w") as f:
            json.dump({path: sorted(numbers) for path, numbers in lines.items()}, f)
    server_dir = args.server.split(":")[0]
    with clock.phase("copy"):
        copy_repo(args.repo, os.path.join(args.work, "copy"))
        if args.language == "go":
            copy_go_switch(os.path.join(args.work, "copy"), args.crates)
        elif args.language == "python":
            run(["rsync", "-a", PY_CONTROL_DIR + "/", os.path.join(args.work, "py-control") + "/"])
        elif args.language == "net":
            # The library's project compiles every file under Extern/.
            run(["cp", NET_SWITCH, os.path.join(args.work, "copy", args.crates[0], "Extern", "MutantSwitch.cs")])
        elif args.language == "javascript":
            # The Node.js server holds the mutant switch itself, a global that /control/mutant sets.
            pass
        elif args.control_crate:
            copy_control_crate(args.control_crate, os.path.join(args.work, "copy"))
            add_control_dependency(os.path.join(args.work, "copy"), args.crates + [server_dir])
        else:
            add_control_dependency(os.path.join(args.work, "copy"), args.crates)
    with clock.phase("write mutants"):
        written = write_mutants(tool, args.repo, os.path.join(args.work, "copy"), args.crates, set(), lines_file,
                                os.path.join(args.work, "mutants.json"))
    mutants, skipped_by_rule = written["mutants"], written["skipped"]
    # The component's own lines: what --scope or the Go tool kept, for its line and branch coverage.
    scope_lines = written.get("scope")
    if scope_lines is None and args.scope:
        with open(args.scope) as f:
            scope_lines = json.load(f)

    # A change to the tool that writes the mutants can change which code a mutant's id switches on.
    code_hash = hashlib.sha256((tool_hash() + tree_hash(args.repo, args.crates + [CONTROL_CRATE, server_dir])
                                + untracked_hash(args.repo, args.crates)
                                + (tree_hash(args.control_crate, ["."]) if args.control_crate else "")
                                + "".join(tree_hash(directory, ["."]) for directory in args.tests_source)).encode()).hexdigest()
    # cache: results by mutant and exact code. killers: the test that last killed a mutant
    # at the same spot, kept across code changes to pick which test to try first.
    stored = {"results": {}, "killers": {}}
    if args.cache and os.path.exists(args.cache):
        with open(args.cache) as f:
            stored = json.load(f)
    cache, killers = stored["results"], stored["killers"]
    keys = {mutant["id"]: mutant_key(mutant, code_hash) for mutant in mutants}
    spots = {mutant["id"]: mutant_key(mutant, "") for mutant in mutants}
    chosen = mutants
    if args.sample and args.sample < len(mutants):
        chosen = sorted(random.Random(0).sample(mutants, args.sample), key=lambda mutant: mutant["id"])
    results = {}
    for mutant in chosen:
        previous = cache.get(keys[mutant["id"]])
        # "not covered" depends on this run's coverage, not on the code, so it is never reused.
        if previous and previous.get("code") == code_hash and previous["result"]["status"] != "not_covered":
            results[mutant["id"]] = dict(previous["result"], cached=True)

    # Cached and unsampled mutants stay out of the build, so it compiles only what runs.
    chosen_ids = {mutant["id"] for mutant in chosen}
    skip = {mutant["id"] for mutant in mutants if mutant["id"] not in chosen_ids or mutant["id"] in results}
    unviable, binaries = set(), {}
    by_line = load_coverage(args.per_test)
    local_tests = any(record["source"] == "local" for records in by_line.values() for record in records)
    if len(skip) < len(mutants):
        unviable, binaries = prepare(args, clock, tool, lines_file, skip, local_tests)
    for mutant_id in unviable:
        results[mutant_id] = {"status": "unviable", "tests_run": 0, "seconds": 0}
        cache[keys[mutant_id]] = {"code": code_hash, "result": results[mutant_id]}

    with open(args.tests_jvm) as f:
        tests_jvm = json.load(f)
    all_tests = list({record["test"]: record for records in by_line.values() for record in records}.values())

    to_run = []
    for mutant in chosen:
        if mutant["id"] in results:
            continue
        tests = plan_tests(mutant, by_line, all_tests, args, killers.get(spots[mutant["id"]]))
        if not tests:
            results[mutant["id"]] = {"status": "not_covered", "tests_run": 0, "seconds": 0}
        else:
            to_run.append((mutant, tests, keys[mutant["id"]]))
    log("%d mutants: %d cached, %d do not compile, %d not covered, %d to run" % (
        len(chosen), sum(1 for r in results.values() if r.get("cached")), len(unviable),
        sum(1 for r in results.values() if r["status"] == "not_covered" and not r.get("cached")), len(to_run)))

    stop_early = not args.no_stop
    with clock.phase("run local tests"):
        with concurrent.futures.ThreadPoolExecutor(args.jobs) as pool:
            local = dict(zip([mutant["id"] for mutant, _, _ in to_run],
                             pool.map(lambda job: run_local_tests(job[0], job[1], binaries, stop_early), to_run)))

    server_dir, server_binary = args.server.split(":")
    jobs = []
    for mutant, tests, _ in to_run:
        if stop_early and local[mutant["id"]]["status"] != "survived":
            continue
        server_tests = list(dict.fromkeys(server_test_id(record) for record in tests if record["source"] == "test-server"))
        server_tests = [test for test in server_tests if test is not None]
        if server_tests:
            jobs.append((mutant["id"], server_tests))
    with clock.phase("run test server tests"):
        if args.language == "python":
            command = [args.python, "-m", server_binary]
            server_env = dict(os.environ, PYTHONPATH=python_path(args.work))
        elif args.language == "net":
            command = ["dotnet", os.path.join(args.work, "copy", server_dir, server_binary)]
            server_env = None
        elif args.language == "javascript":
            command = ["node", os.path.join(args.work, "copy", server_dir, server_binary)]
            server_env = None
        else:
            command, server_env = os.path.join(args.work, "target", "release", server_binary), None
        server = run_server_tests(args, jobs, command,
                                  os.path.join(args.work, "copy", server_dir), tests_jvm,
                                  os.path.join(args.work, "server-results.jsonl"), clock, server_env)

    for mutant, tests, key in to_run:
        outcome = dict(local[mutant["id"]])
        remote = server.get(mutant["id"])
        if remote:
            outcome["tests_run"] += remote["tests_run"]
            outcome["seconds"] += remote["seconds"]
            if outcome["status"] == "survived":
                outcome["status"] = remote["status"]
                if "killed_by" in remote:
                    outcome["killed_by"] = remote["killed_by"]
        results[mutant["id"]] = outcome
        cache[key] = {"code": code_hash, "result": {k: v for k, v in outcome.items() if k != "cached"}}
        if "killed_by" in outcome:
            killers[spots[mutant["id"]]] = outcome["killed_by"]

    if args.cache:
        with open(args.cache, "w") as f:
            json.dump(stored, f)

    for mutant in mutants:
        if mutant["id"] in results:
            mutant.update(results[mutant["id"]])
        else:
            mutant["status"] = "not_sampled"
        with open(os.path.join(args.repo, mutant["file"])) as f:
            source = f.read().splitlines()
        mutant["source_line"] = source[mutant["line"] - 1].strip() if mutant["line"] <= len(source) else ""

    counted = [mutant for mutant in mutants if mutant["status"] not in ("not_sampled",)]
    summary = {
        "repository": args.repository,
        "commit": run(["git", "-C", args.repo, "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip(),
        "language": args.target_language,
        "library": args.library or args.crates[0],
        "tool": "mutate.py",
        "scope": "changed" if args.changed_since else "full",
        "crates": args.crates,
        "mutants": len(mutants),
        "statuses": dict(collections.Counter(mutant["status"] for mutant in counted)),
        "ran": len(to_run),
        "cached": sum(1 for r in results.values() if r.get("cached")),
        "skipped_by_rule": skipped_by_rule,
        "scope_lines": scope_lines,
        "seconds": time.monotonic() - total_start,
        "phases": clock.phases,
        "servers": args.servers,
        "jobs": args.jobs,
        "flags": {k: getattr(args, k) for k in ("no_select", "no_stop", "relaunch", "new_jvm", "sample", "changed_since")},
        "tests_run": sum(r.get("tests_run", 0) for r in results.values()),
    }
    with open(args.out, "w") as f:
        json.dump({"summary": summary, "mutants": mutants}, f, indent=1)
    log(json.dumps(summary, indent=1))
    return results_file.check(args.out, args.fail_on_survivors)


if __name__ == "__main__":
    sys.exit(main())
