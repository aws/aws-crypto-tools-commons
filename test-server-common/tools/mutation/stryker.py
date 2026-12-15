#!/usr/bin/env python3
# Copyright Amazon.com Inc. or its affiliates. All Rights Reserved.
# SPDX-License-Identifier: Apache-2.0
"""Turns a StrykerJS mutation report into results.json (see results.py).

Usage:
  stryker.py convert <mutation.json> --root <dir> --out <results.json>
                     --repository <owner/repo> --commit <sha> --language <language>
                     --library <library> --scope changed|full
                     [--lines <lines.json>] [--seconds <wall time>]
      <mutation.json> is the report of Stryker's json reporter.
      --root is the directory that Stryker ran in, relative to the repository root,
      which is the working directory. The report names files relative to it.
      With --lines, keeps only the mutants that start on a changed line.

Stryker mutates whole files, so a pull request run mutates every file it touches and
--lines then drops the mutants on lines that the pull request did not change.
"""

import argparse
import json
import os
import sys

import results as results_file

# Stryker leaves a mutant that broke the test run (RuntimeError) out of its score, so it is unviable here.
# Ignored is a mutant that Stryker's config leaves out.
STATUS = {
    "Killed": "killed",
    "Timeout": "timed_out",
    "Survived": "survived",
    "NoCoverage": "not_covered",
    "CompileError": "unviable",
    "RuntimeError": "unviable",
    "Ignored": "not_sampled",
}


def repository_path(root, name):
    path = name if os.path.isabs(name) else os.path.join(root, name)
    return os.path.relpath(path).replace("\\", "/")


def one_line(text, limit=80):
    text = " ".join(text.split())
    return text if len(text) <= limit else text[:limit - 3] + "..."


def test_names(report):
    """{test id: test name} from the report's testFiles."""
    names = {}
    for test_file in (report.get("testFiles") or {}).values():
        for test in test_file.get("tests", []):
            names[test["id"]] = test.get("name", test["id"])
    return names


def convert(report, root, changed=None):
    names, mutants = test_names(report), []
    for name, source_file in sorted(report.get("files", {}).items()):
        file = repository_path(root, name)
        source = source_file.get("source", "").splitlines()
        for mutant in source_file.get("mutants", []):
            status = mutant["status"]
            if status not in STATUS:
                raise ValueError("a mutant has status %s, which means the Stryker run did not finish" % status)
            start = mutant["location"]["start"]
            line = start["line"]
            if changed is not None and line not in changed.get(file, ()):
                continue
            replacement = mutant.get("replacement", "")
            mutants.append({
                "id": "%s:%d:%d:%s:%s" % (file, line, start["column"], mutant["mutatorName"], replacement),
                "file": file,
                "line": line,
                "kind": mutant["mutatorName"],
                "description": mutant.get("description") or "replaced with " + one_line(replacement),
                "function": "",
                "source_line": source[line - 1].strip() if line <= len(source) else "",
                "status": STATUS[status],
                "killed_by": [names.get(test, test) for test in mutant.get("killedBy") or []],
            })
    return mutants


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    converted = commands.add_parser("convert")
    converted.add_argument("report")
    converted.add_argument("--root", required=True)
    converted.add_argument("--out", required=True)
    converted.add_argument("--repository", required=True)
    converted.add_argument("--commit", required=True)
    converted.add_argument("--language", required=True)
    converted.add_argument("--library", required=True)
    converted.add_argument("--scope", required=True, choices=("changed", "full"))
    converted.add_argument("--lines")
    converted.add_argument("--seconds", type=float)
    args = parser.parse_args()

    changed = None
    if args.lines:
        with open(args.lines) as f:
            changed = {file: set(numbers) for file, numbers in json.load(f).items()}
    if os.path.exists(args.report):
        with open(args.report) as f:
            mutants = convert(json.load(f), args.root, changed)
    else:
        # The workflow runs no Stryker when the pull request changes no file that it mutates.
        mutants = []
    summary = {
        "repository": args.repository, "commit": args.commit,
        "language": args.language, "library": args.library,
        "tool": "stryker", "scope": args.scope,
        "mutants": len(mutants), "statuses": results_file.counts(mutants),
        "seconds": args.seconds or 0, "phases": {},
    }
    with open(args.out, "w") as f:
        json.dump({"summary": summary, "mutants": mutants}, f, indent=1)
    rate = results_file.kill_rate(summary["statuses"])
    print("%d mutants, %s, kill rate %s" % (len(mutants), summary["statuses"],
                                             "%.0f%%" % (rate * 100) if rate is not None else "-"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
