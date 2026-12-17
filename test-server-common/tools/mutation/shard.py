#!/usr/bin/env python3
# Copyright Amazon.com Inc. or its affiliates. All Rights Reserved.
# SPDX-License-Identifier: Apache-2.0
"""One part of a library's modules, so a mutation run of the whole library can split across CI jobs.

Usage:
  shard.py --language <language> --repo <repo> --path <path>[,<path>...] --part <i>/<n>

Prints the part's modules, comma-separated, in the form that the language's --only takes:
  rust-dafny  --path is the generated file, such as releases/rust/mpl/src/implementation_from_dafny.rs.
              A module is a Rust module of that file that holds a function that Dafny wrote from the
              library's own Dafny. Functions from ../ files, such as the standard library's, don't count.
  go          --path is the library's Go module directory. A module is a directory of its .go files,
              relative to --path.
  python      --path is the generated Python directory. A module is a .py file, relative to --path and
              without .py.
  net         --path is the library's C# directory. A module is a namespace of its .cs files.
  java        --path is the library's source roots. A module is a directory of .java files; the part
              prints the paths of those files, relative to --repo, as mutate_java.py --only globs.
              They can be too long for one argument, so pass them in a file: --only @<file>.
The n parts split the modules by their number of lines: each module, largest first, goes to the part
with the fewest lines so far. Every module is in exactly one part.
"""

import argparse
import os
import re
import subprocess
import sys

import rust_scope

NAMESPACE = re.compile(r"^\s*namespace\s+([A-Za-z_][\w.]*)", re.M)


def lines_of(path):
    with open(path, "rb") as f:
        return f.read().count(b"\n") + 1


def walk(root, suffix, skip=()):
    """Every file under root that ends in suffix, skipping the directories named in skip."""
    for parent, names, files in os.walk(root):
        names[:] = sorted(n for n in names if n not in skip)
        for name in sorted(files):
            if name.endswith(suffix):
                yield os.path.join(parent, name)


def rust_modules(repo, path):
    text = open(os.path.join(repo, path)).read()
    sizes = {}
    for function in rust_scope.functions(text):
        source = rust_scope.dafny_file(text, function)
        if source and not source.startswith("../") and rust_scope.holds_logic(text, function):
            size = text.count("\n", function.body_start, function.body_end) + 1
            sizes[function.module] = sizes.get(function.module, 0) + size
    return {module: (size, [module]) for module, size in sizes.items()}


def go_modules(repo, path):
    listed = subprocess.run(["git", "-C", repo, "ls-files", path], check=True, capture_output=True,
                            text=True).stdout.split()
    modules = {}
    for file in listed:
        if file.endswith(".go") and not file.endswith("_test.go"):
            directory = os.path.relpath(os.path.dirname(file), path)
            size, _ = modules.get(directory, (0, None))
            modules[directory] = (size + lines_of(os.path.join(repo, file)), [directory])
    return modules


def python_modules(repo, path):
    root = os.path.join(repo, path)
    return {os.path.relpath(file, root)[:-3]: (lines_of(file), [os.path.relpath(file, root)[:-3]])
            for file in walk(root, ".py")}


def net_modules(repo, path):
    # The same directories that mutate.py leaves out of the C# it mutates.
    modules = {}
    for file in walk(os.path.join(repo, path), ".cs", skip=("bin", "obj", "tests")):
        text = open(file, encoding="utf-8", errors="replace").read()
        found = list(NAMESPACE.finditer(text))
        for index, match in enumerate(found):
            end = found[index + 1].start() if index + 1 < len(found) else len(text)
            size = text.count("\n", match.start(), end) + 1
            name = match.group(1)
            modules[name] = (modules.get(name, (0, None))[0] + size, [name])
    return modules


def java_modules(repo, paths):
    modules = {}
    for path in paths:
        for file in walk(os.path.join(repo, path), ".java"):
            relative = os.path.relpath(file, repo)
            size, files = modules.get(os.path.dirname(relative), (0, []))
            modules[os.path.dirname(relative)] = (size + lines_of(file), files + [relative])
    return modules


def split(modules, parts):
    """modules is {name: (lines, [--only entry, ...])}; returns parts lists of --only entries."""
    totals, chosen = [0] * parts, [[] for _ in range(parts)]
    for name, (size, entries) in sorted(modules.items(), key=lambda item: (-item[1][0], item[0])):
        smallest = totals.index(min(totals))
        totals[smallest] += size
        chosen[smallest] += entries
    return totals, chosen


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--language", required=True, choices=("rust-dafny", "go", "python", "net", "java"))
    parser.add_argument("--repo", required=True)
    parser.add_argument("--path", required=True, type=lambda s: [p for p in s.split(",") if p])
    parser.add_argument("--part", required=True)
    args = parser.parse_args()
    match = re.fullmatch(r"(\d+)/(\d+)", args.part)
    if not match or not 1 <= int(match.group(1)) <= int(match.group(2)):
        sys.exit("--part must be <i>/<n> with 1 <= i <= n, not %s" % args.part)
    index, parts = int(match.group(1)), int(match.group(2))

    if args.language == "java":
        modules = java_modules(args.repo, args.path)
    else:
        lister = {"rust-dafny": rust_modules, "go": go_modules, "python": python_modules, "net": net_modules}
        modules = lister[args.language](args.repo, args.path[0])
    totals, chosen = split(modules, parts)
    if not chosen[index - 1]:
        sys.exit("part %s has no modules: the library has only %d" % (args.part, len(modules)))
    print("part %s: %d of %d modules, %d of %d lines" % (
        args.part, sum(1 for size, entries in modules.values() if entries[0] in chosen[index - 1]),
        len(modules), totals[index - 1], sum(totals)), file=sys.stderr)
    print(",".join(chosen[index - 1]))


if __name__ == "__main__":
    main()
