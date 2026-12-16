#!/usr/bin/env python3
# Copyright Amazon.com Inc. or its affiliates. All Rights Reserved.
# SPDX-License-Identifier: Apache-2.0
"""Mutation testing of a Java library against the test server Tests and its own tests.

Usage:
  mutate_java.py --repo <library repo> --repository <owner/name> --library esdk
                 --coverage-dir <raw per-test coverage dir> --per-test <java.jsonl>
                 --tools <jvm-mutants dir> --work <dir> --out <results.json>
                 [--pit-xml <mutations.xml>] [--changed-since <git ref>] [--only <globs>]
                 [--roots <roots>] [--skip-methods <regex>] [--servers N] [--cache <file>]
                 [--fail-on-survivors]

A mutant is a small change to the library, such as `<` turned into `<=`.
A test kills a mutant when it fails with the mutant on.

How it works:
  - The per-test coverage pass has already run the Tests against the unmutated
    server, so <coverage dir>/java/meta.json says how the server was started and
    <per-test> says which library lines each Test ran.
  - This starts that server again with the MutantSwitch agent (jvm-mutants/),
    then ListMutants writes PIT's mutants of the classes the server loaded.
  - --pit-xml is a pitest-maven mutations.xml from the library's own tests.
    A mutant PIT killed counts as killed. Only the rest run the Tests.
  - Each mutant runs only the Tests that ran its line, through MutantRunner,
    which switches the mutant on with `POST /control/mutant` to the agent.
    It stops at the first Test that fails. It tries first the Test that killed
    the mutant last time (from --cache), then the Tests that ran the fewest lines.
  - --servers N runs N mutated servers, each with its own Tests JVM, and splits
    the mutants between them. The first server starts with Gradle, as the
    per-test pass started it. The rest start the same JVM directly, from the
    jvm.json that the agent wrote. The default fits the machine; see default_servers.
  - --cache <file> saves each mutant's result. A later run reuses a result only
    when the mutant, the server's class files, the Tests' class files, the
    Tests the mutant would run and CACHE_VERSION are all the same. See code_parts.
  - --changed-since keeps only mutants on lines changed since a git ref.
  - --only keeps only mutants in files whose path matches a glob.
  - --roots keeps only methods the roots can call, and --skip-methods leaves out
    methods by name. See MethodScope.java.

--fail-on-survivors exits 1 when a mutant survives. With --pit-xml it also
exits 1 when a mutant sits on a line no test runs. Without it, such a mutant is
reported as not_covered only, because the library's own tests may kill it.
results.py describes results.json.
"""

import argparse
import collections
import concurrent.futures
import fnmatch
import hashlib
import json
import os
import signal
import socket
import subprocess
import sys
import threading
import time
import zipfile
import urllib.error
import urllib.request
import xml.etree.ElementTree as ElementTree

import results as results_file

SERVER_TIMEOUT_SECONDS = 60
START_TIMEOUT_SECONDS = 600
TIMED_OUT_EXIT = 3
# Change this when a change to this tool, MutantSwitch or MutantRunner can change a mutant's result.
CACHE_VERSION = "2"
# A server JVM and its Tests JVM use about 0.6 GB, and the first server's Gradle JVMs 0.5 GB more.
MEMORY_PER_SERVER_GB = 1
MAX_SERVERS = 8
# Each server takes its mutants in about this many batches, one Tests JVM each, so a server that
# finishes early takes more instead of waiting.
BATCHES_PER_SERVER = 4
# A cache entry no run has used for this long is dropped.
CACHE_DAYS = 30


def log(message):
    print("[mutate_java] " + message, flush=True)


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def listening(port):
    try:
        socket.create_connection(("127.0.0.1", port), timeout=0.5).close()
        return True
    except OSError:
        return False


class Server:
    """The library's test server, started the way the per-test pass started it, plus the MutantSwitch agent.

    Without `jvm`, it starts with the per-test pass's Gradle command. With `jvm`, the jvm.json that
    the first server's agent wrote, it starts that same JVM directly. `bytes_dir` is where
    ListMutants wrote the mutants' class files.
    """

    def __init__(self, launch, agent, dir, log_path, bytes_dir, jvm=None):
        self.launch, self.agent, self.dir, self.log_path = launch, agent, dir, log_path
        self.bytes_dir, self.jvm = bytes_dir, jvm
        self.process = None

    def start(self):
        self.port, self.control_port = free_port(), free_port()
        os.makedirs(self.dir, exist_ok=True)
        argument = "-javaagent:%s=port=%d,dir=%s,bytes=%s" % (self.agent, self.control_port, self.dir, self.bytes_dir)
        env = dict(os.environ)
        if self.launch.get("java_home"):
            env["JAVA_HOME"] = self.launch["java_home"]
        if self.jvm:
            options = [option for option in self.jvm["jvm_args"] if not option.startswith("-javaagent:" + self.agent)]
            command = [self.jvm["java"], *options, argument, "-cp", self.jvm["class_path"], self.jvm["main"],
                       str(self.port)]
            directory = self.jvm["directory"]
        else:
            init = os.path.join(self.dir, "mutants.init.gradle")
            with open(init, "w") as f:
                f.write("allprojects {\n    tasks.withType(JavaExec).configureEach {\n        jvmArgs %s\n    }\n}\n"
                        % json.dumps(argument))
            command = [part for part in self.launch["command"] if not part.startswith("--args=")]
            command += ["--args=%d" % self.port, "-I", init]
            directory = self.launch["directory"]
        with open(self.log_path, "a") as out:
            self.process = subprocess.Popen(command, cwd=directory, env=env, stdout=out,
                                            stderr=subprocess.STDOUT, start_new_session=True)
        deadline = time.monotonic() + START_TIMEOUT_SECONDS
        while not (listening(self.port) and listening(self.control_port)):
            if self.process.poll() is not None or time.monotonic() > deadline:
                raise RuntimeError("the server did not start; see " + self.log_path)
            time.sleep(0.5)

    def stop(self):
        if self.process:
            # Gradle runs the server in a child JVM, so the whole group goes.
            os.killpg(self.process.pid, signal.SIGKILL)
            self.process.wait()
            self.process = None

    @property
    def url(self):
        return "http://127.0.0.1:%d" % self.port

    @property
    def control_url(self):
        return "http://127.0.0.1:%d" % self.control_port


def default_servers():
    """One server per CPU, as a server and its Tests JVM mostly wait on each other and use well
    under one CPU between them, limited by MEMORY_PER_SERVER_GB of available memory each and by MAX_SERVERS."""
    cpus = len(os.sched_getaffinity(0)) if hasattr(os, "sched_getaffinity") else os.cpu_count() or 1
    memory_gb = None
    try:
        with open("/proc/meminfo") as f:
            for text in f:
                if text.startswith("MemAvailable:"):
                    memory_gb = int(text.split()[1]) / 1024 / 1024
    except OSError:
        pass
    servers = cpus
    if memory_gb is not None:
        servers = min(servers, int(memory_gb // MEMORY_PER_SERVER_GB))
    servers = max(1, min(servers, MAX_SERVERS))
    log("%d CPUs and %s GB of available memory: %d servers"
        % (cpus, "unknown" if memory_gb is None else "%.0f" % memory_gb, servers))
    return servers


def switch(server, mutant_id):
    """Turns a mutant on; returns None, or the agent's reason when the JVM refuses the mutant."""
    request = urllib.request.Request(server.control_url + "/control/mutant", data=str(mutant_id).encode(), method="POST")
    try:
        with urllib.request.urlopen(request, timeout=30):
            return None
    except urllib.error.HTTPError as error:
        return error.read().decode() or str(error)


def list_mutants(args, server, lines):
    """Runs ListMutants on the classes the server loaded; returns the mutant list."""
    out = server.dir
    command = ["java", "-cp", "%s:%s" % (args.jar, args.tools_classpath),
               "-Dmutants.roots=" + (args.roots or ""), "-Dmutants.skipMethods=" + (args.skip_methods or ""),
               "aws.cryptography.testserver.mutation.ListMutants", os.path.join(out, "classpath.txt"),
               args.repo, ":".join(os.path.join(args.repo, root) for root in args.sources), out]
    if lines is not None:
        lines_path = os.path.join(args.work, "changed-lines.tsv")
        with open(lines_path, "w") as f:
            for file, numbers in lines.items():
                for number in numbers:
                    f.write("%s\t%d\n" % (file, number))
        command.append(lines_path)
    subprocess.run(command, check=True)
    mutants = []
    with open(os.path.join(out, "mutants.tsv")) as f:
        for text in f:
            fields = text.rstrip("\n").split("\t")
            mutant_id, file, line, mutator, method, descriptor, indexes, class_name, description = fields
            mutants.append({"id": int(mutant_id), "file": file, "line": int(line), "kind": mutator.rsplit(".", 1)[-1],
                            "description": description, "function": method,
                            "pit_key": (class_name, method, descriptor, mutator, indexes)})
    return mutants


def pit_results(path):
    """{pit key: (status, killing test)} from a pitest-maven mutations.xml."""
    found = {}
    for mutation in ElementTree.parse(path).getroot().iter("mutation"):
        key = (mutation.findtext("mutatedClass"), mutation.findtext("mutatedMethod"),
               mutation.findtext("methodDescription"), mutation.findtext("mutator"),
               ",".join(index.text for index in mutation.find("indexes").iter("index")))
        found[key] = (mutation.get("status"), (mutation.findtext("killingTest") or "").split("|")[0])
    return found


def load_coverage(path):
    """{(file, line): [passing test-server test records]}."""
    by_line = collections.defaultdict(list)
    with open(path) as f:
        for text in f:
            record = json.loads(text)
            if record["status"] != "passed" or record.get("source", "test-server") != "test-server":
                continue
            record["size"] = sum(len(lines) for lines in record["files"].values())
            for file, lines in record["files"].items():
                for line in lines:
                    by_line[(file, line)].append(record)
    return by_line


def system_properties(tests_jvm, url):
    """The Tests JVM's testserver.* properties, with only the java target, pointed at the mutated server."""
    properties = dict(tests_jvm["system_properties"])
    properties.pop("testserver.featureGateLog", None)
    properties.pop("testserver.focus", None)
    targets = []
    for entry in properties["testserver.targets"].split(","):
        key, _, _ = entry.partition("=")
        if key.split(":")[0] == "java":
            targets.append(key + "=" + url)
    properties["testserver.targets"] = ",".join(targets)
    return properties


def run_batch(server, jobs, tests_jvm, out, plan_path):
    """Runs [(mutant id, [junit ids])] through MutantRunner on one server; returns {id: result}."""
    results, remaining = {}, list(jobs)
    open(out, "w").close()
    while remaining:
        plan = {"servers": [server.control_url], "system_properties": system_properties(tests_jvm, server.url),
                "timeout_seconds": SERVER_TIMEOUT_SECONDS, "stop_at_first_kill": True,
                "mutants": [{"id": mutant_id, "tests": tests} for mutant_id, tests in remaining]}
        with open(plan_path, "w") as f:
            json.dump(plan, f)
        exit_code = subprocess.run(["java", "-cp", tests_jvm["class_path"],
                                    "aws.cryptography.testserver.tests.MutantRunner", plan_path, out]).returncode
        before = len(results)
        with open(out) as f:
            for text in f:
                record = json.loads(text)
                results[record["id"]] = record
        if len(results) == before:
            raise RuntimeError("MutantRunner exited %d without a result; see its output" % exit_code)
        remaining = [job for job in remaining if job[0] not in results]
        # A timed-out mutant may have left the server looping, so the rest get a fresh one.
        if exit_code == TIMED_OUT_EXIT and remaining:
            server.stop()
            server.start()
    return results


def run_tests(servers, jobs, tests_jvm, work):
    """Runs [(mutant id, [junit ids])] on the servers, each taking the next batch when it is free; returns {id: result}."""
    size = max(1, -(-len(jobs) // (len(servers) * BATCHES_PER_SERVER)))
    batches = collections.deque(jobs[start:start + size] for start in range(0, len(jobs), size))
    lock = threading.Lock()

    def work_on(index):
        results = {}
        while True:
            with lock:
                if not batches:
                    return results
                batch = batches.popleft()
            results.update(run_batch(servers[index], batch, tests_jvm,
                                     os.path.join(work, "server-results.%d.jsonl" % index),
                                     os.path.join(work, "plan.%d.json" % index)))

    merged = {}
    with concurrent.futures.ThreadPoolExecutor(len(servers)) as pool:
        for results in pool.map(work_on, range(len(servers))):
            merged.update(results)
    return merged


def file_hash(digest, path):
    """Adds a class path entry's class files to `digest`: a jar's entries by name and content, so
    a rebuilt jar with new timestamps hashes the same, or a directory's files by relative path."""
    if os.path.isdir(path):
        for directory, names, files in os.walk(path):
            names.sort()
            for name in sorted(files):
                full = os.path.join(directory, name)
                digest.update(os.path.relpath(full, path).encode() + b"\0")
                with open(full, "rb") as f:
                    digest.update(hashlib.sha256(f.read()).digest())
    elif zipfile.is_zipfile(path):
        with zipfile.ZipFile(path) as jar:
            for info in sorted(jar.infolist(), key=lambda info: info.filename):
                if not info.is_dir():
                    digest.update(info.filename.encode() + b"\0" + hashlib.sha256(jar.read(info)).digest())
    elif os.path.isfile(path):
        with open(path, "rb") as f:
            digest.update(hashlib.sha256(f.read()).digest())
    digest.update(b"\1")


def without_paths(text):
    """`text` with this run's directories replaced, since a CI runner puts each run in a new directory."""
    for directory, name in ((os.getcwd(), "<work>"), (os.path.expanduser("~"), "<home>")):
        text = text.replace(directory, name)
    return text


def code_parts(jvm, tests_jvm):
    """{part: hash} of everything besides the mutant and its Tests that a mutant's result depends on:
    CACHE_VERSION, the server JVM's options and each class path entry (the library, the server and
    their dependencies), the server's config files, and the Tests JVM's settings and each class path
    entry (the Tests, tests-support with MutantRunner, and their dependencies)."""
    def text(value):
        return hashlib.sha256(without_paths(json.dumps(value, sort_keys=True)).encode()).hexdigest()

    def path(file):
        digest = hashlib.sha256()
        file_hash(digest, file)
        return digest.hexdigest()

    parts = {"version": text([CACHE_VERSION, SERVER_TIMEOUT_SECONDS]),
             "server options": text([jvm["main"], [o for o in jvm["jvm_args"] if not o.startswith("-javaagent:")]])}
    for name, class_path in (("server", jvm["class_path"]), ("tests", tests_jvm["class_path"])):
        for index, entry in enumerate(entry for entry in class_path.split(os.pathsep) if entry):
            parts["%s class path %d: %s" % (name, index, without_paths(entry))] = path(entry)
    for name in sorted(os.listdir(jvm["directory"])):
        if name.endswith(".json"):
            parts["server file " + name] = path(os.path.join(jvm["directory"], name))
    properties = system_properties(tests_jvm, "")
    properties.pop("testserver.targets")
    parts["tests settings"] = text(properties)
    return parts


def code_hash(parts):
    return hashlib.sha256(json.dumps(parts, sort_keys=True).encode()).hexdigest()


def spot(mutant):
    """The mutant, without the code it is in: its class, method, line, mutator and index."""
    return json.dumps([mutant["file"], mutant["line"], *mutant["pit_key"]])


def cache_key(mutant, code, tests):
    return hashlib.sha256(json.dumps([spot(mutant), code, sorted(tests)]).encode()).hexdigest()


def load_cache(path):
    """{"results": {key: {"result": ..., "used": <time>}}, "killers": {spot: junit id}}."""
    if path and os.path.exists(path):
        with open(path) as f:
            return json.load(f)
    return {"version": CACHE_VERSION, "results": {}, "killers": {}}


def save_cache(path, cache):
    oldest = time.time() - CACHE_DAYS * 24 * 3600
    cache["results"] = {key: entry for key, entry in cache["results"].items() if entry["used"] >= oldest}
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path + ".tmp", "w") as f:
        json.dump(cache, f)
    os.replace(path + ".tmp", path)


def only_lines(args):
    """{file relative to --repo: every line number} for each source file whose path matches an --only pattern."""
    lines = {}
    for root in args.sources:
        for directory, _, names in os.walk(os.path.join(args.repo, root)):
            for name in names:
                path = os.path.join(directory, name)
                relative = os.path.relpath(path, args.repo)
                if name.endswith(".java") and any(fnmatch.fnmatch(relative, pattern) for pattern in args.only):
                    with open(path) as f:
                        count = sum(1 for _ in f)
                    lines[relative] = set(range(1, count + 1))
    if not lines:
        raise SystemExit("no source file matches --only " + ",".join(args.only))
    return lines


def only_patterns(value):
    # A part of a whole library (shard.py) can name more files than one command line argument can hold.
    if value.startswith("@"):
        with open(value[1:]) as f:
            value = f.read().strip()
    return value.split(",")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--repo", required=True)
    parser.add_argument("--repository", required=True, help="owner/name, for links to the code")
    parser.add_argument("--library", required=True, help="esdk, mpl, dbesdk or prim")
    parser.add_argument("--sources", default=["src/main/java"], type=lambda s: s.split(","),
                        help="the library's source roots, relative to --repo")
    parser.add_argument("--coverage-dir", required=True, help="the per-test pass's TESTSERVER_COVERAGE_DIR")
    parser.add_argument("--per-test", required=True, help="java.jsonl from per_test_coverage.py build")
    parser.add_argument("--tools", required=True, help="the built jvm-mutants directory")
    parser.add_argument("--work", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--pit-xml")
    parser.add_argument("--changed-since")
    parser.add_argument("--only", type=only_patterns,
                        help="mutate only source files whose path, relative to --repo, matches one of these"
                             " comma-separated globs, for example '*/AwsKmsKeyring/*', or @<file> for the"
                             " comma-separated globs in that file")
    parser.add_argument("--roots",
                        help="mutate only methods these can call, read from the bytecode: comma-separated class"
                             " globs such as 'AwsKmsKeyring_Compile.*' or '<class>#<method>'")
    parser.add_argument("--skip-methods", help="never mutate a method whose name matches this regex")
    parser.add_argument("--servers", type=int, help="mutated servers to run at once (default: see default_servers)")
    parser.add_argument("--cache", help="a JSON file of saved results, read and then updated")
    parser.add_argument("--fail-on-survivors", action="store_true")
    args = parser.parse_args()
    args.work = os.path.abspath(args.work)
    args.repo = os.path.abspath(args.repo)
    args.tools = os.path.abspath(args.tools)
    os.makedirs(args.work, exist_ok=True)
    args.jar = os.path.join(args.tools, "target", "jvm-mutants-1.0.0.jar")
    with open(os.path.join(args.tools, "target", "classpath.txt")) as f:
        args.tools_classpath = f.read().strip()

    started, phases = time.monotonic(), {}
    with open(os.path.join(args.coverage_dir, "java", "meta.json")) as f:
        launch = json.load(f)["launch"]
    with open(os.path.join(args.coverage_dir, "tests-jvm.json")) as f:
        tests_jvm = json.load(f)
    lines = None
    if args.changed_since:
        lines = results_file.changed_lines(args.repo, args.changed_since, ["*.java"])
    if args.only:
        only = only_lines(args)
        lines = only if lines is None else {file: lines[file] & numbers for file, numbers in only.items() if file in lines}

    servers = [Server(launch, args.jar, os.path.join(args.work, "server"), os.path.join(args.work, "server.log"),
                      os.path.join(args.work, "server", "bytes"))]
    phase = time.monotonic()
    servers[0].start()
    phases["start the server"] = time.monotonic() - phase
    try:
        phase = time.monotonic()
        mutants = list_mutants(args, servers[0], lines)
        phases["list mutants"] = time.monotonic() - phase
        local = pit_results(args.pit_xml) if args.pit_xml else {}
        by_line = load_coverage(args.per_test)
        with open(os.path.join(servers[0].dir, "jvm.json")) as f:
            jvm = json.load(f)
        phase = time.monotonic()
        cache = load_cache(args.cache)
        code = None
        if args.cache:
            parts = code_parts(jvm, tests_jvm)
            code = code_hash(parts)
            changed = sorted(set(parts.items()) ^ set(cache.get("code_parts", {}).items()))
            if cache.get("code_parts") and changed:
                log("the saved results are for other code: %s changed" % ", ".join(sorted({name for name, _ in changed})))
            cache["code_parts"] = parts
        phases["hash the code"] = time.monotonic() - phase

        phase = time.monotonic()
        jobs, keys, now = [], {}, time.time()
        for mutant in mutants:
            status, killer = local.get(mutant["pit_key"], (None, ""))
            if status in ("KILLED", "TIMED_OUT", "MEMORY_ERROR"):
                mutant.update(status="killed" if status == "KILLED" else "timed_out", killed_by=killer, tests_run=1)
                continue
            # A mutant the JVM will not load (it changes the class shape) cannot run.
            reason = switch(servers[0], mutant["id"])
            if reason:
                mutant.update(status="unviable", reason=reason, tests_run=0)
                continue
            last_killer = cache["killers"].get(spot(mutant))
            tests = sorted({record["junit_id"]: record for record in by_line.get((mutant["file"], mutant["line"]), [])}.values(),
                           key=lambda record: (record["junit_id"] != last_killer, record["size"], record["test"]))
            if not tests:
                mutant.update(status="survived" if status == "SURVIVED" else "not_covered", tests_run=0)
                continue
            tests = [record["junit_id"] for record in tests]
            if code:
                keys[mutant["id"]] = cache_key(mutant, code, tests)
                saved = cache["results"].get(keys[mutant["id"]])
                if saved:
                    saved["used"] = now
                    mutant.update(saved["result"], cached=True)
                    continue
            jobs.append((mutant["id"], tests))
        switch(servers[0], 0)
        phases["check mutants"] = time.monotonic() - phase
        log("%d mutants: %d killed by the library's tests, %d saved in the cache, %d to run against the server"
            % (len(mutants), sum(1 for m in mutants if m.get("status") in ("killed", "timed_out") and not m.get("cached")),
               sum(1 for m in mutants if m.get("cached")), len(jobs)))

        count = min(args.servers or default_servers(), max(1, len(jobs)))
        phase = time.monotonic()
        servers += [Server(launch, args.jar, os.path.join(args.work, "server-%d" % index),
                           os.path.join(args.work, "server-%d.log" % index), servers[0].bytes_dir, jvm)
                    for index in range(1, count)]
        with concurrent.futures.ThreadPoolExecutor(len(servers)) as pool:
            list(pool.map(Server.start, servers[1:]))
        phases["start more servers"] = time.monotonic() - phase
        log("running the mutants on %d servers" % len(servers))

        phase = time.monotonic()
        remote = run_tests(servers, jobs, tests_jvm, args.work) if jobs else {}
        phases["run test server tests"] = time.monotonic() - phase
    finally:
        for server in servers:
            server.stop()

    for mutant in mutants:
        if mutant["id"] in remote:
            result = remote[mutant["id"]]
            mutant.update(status=result["status"], tests_run=result["tests_run"], seconds=result["seconds"])
            if "killed_by" in result:
                mutant["killed_by"] = result["killed_by"]
            if code:
                saved = {name: result[name] for name in ("status", "tests_run", "seconds", "killed_by") if name in result}
                cache["results"][keys[mutant["id"]]] = {"result": saved, "used": now}
        if mutant.get("killed_by") and mutant["status"] in ("killed", "timed_out"):
            cache["killers"][spot(mutant)] = mutant["killed_by"]
        mutant.pop("pit_key")
        with open(os.path.join(args.repo, mutant["file"])) as f:
            source = f.read().splitlines()
        mutant["source_line"] = source[mutant["line"] - 1].strip() if mutant["line"] <= len(source) else ""
    if args.cache:
        save_cache(args.cache, cache)

    commit = subprocess.run(["git", "-C", args.repo, "rev-parse", "HEAD"], check=True, capture_output=True,
                            text=True).stdout.strip()
    summary = {
        "repository": args.repository, "commit": commit, "language": "java", "library": args.library,
        "tool": "mutate_java.py", "scope": "changed" if args.changed_since else "full",
        "mutants": len(mutants), "statuses": results_file.counts(mutants),
        "local_results": bool(args.pit_xml), "seconds": time.monotonic() - started, "phases": phases,
        "servers": len(servers), "cached": sum(1 for mutant in mutants if mutant.get("cached")),
        "tests_run": sum(mutant.get("tests_run", 0) for mutant in mutants),
    }
    # The dashboard reads a mutant's file from GitHub, which has no file that the build generates.
    # So the results carry the text of each mutated file that git doesn't track.
    files = sorted({mutant["file"] for mutant in mutants})
    tracked = set(subprocess.run(["git", "-C", args.repo, "ls-files", "--", *files], check=True, capture_output=True,
                                 text=True).stdout.splitlines()) if files else set()
    sources = {}
    for file in files:
        if file not in tracked:
            with open(os.path.join(args.repo, file)) as f:
                sources[file] = f.read()
    with open(args.out, "w") as f:
        json.dump({"summary": summary, "mutants": mutants, "sources": sources}, f, indent=1)
    log(json.dumps(summary, indent=1))
    if args.pit_xml:
        return results_file.check(args.out, args.fail_on_survivors)
    # Without the library's own results, a line no Test runs may still be one its own tests kill.
    results_file.check(args.out, False)
    survivors = [mutant for mutant in mutants if mutant["status"] == "survived"]
    if args.fail_on_survivors and survivors:
        print("::error::%d mutants survived every test server Test that runs their line." % len(survivors))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
