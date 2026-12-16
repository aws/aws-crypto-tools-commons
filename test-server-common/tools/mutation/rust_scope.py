#!/usr/bin/env python3
# Copyright Amazon.com Inc. or its affiliates. All Rights Reserved.
# SPDX-License-Identifier: Apache-2.0
"""The lines of a component's own functions in Dafny-generated Rust, for mutate.py --scope.

Usage:
  rust_scope.py --repo <repo> --file <path> --only <modules> [--roots <roots>] [--own] --out <lines.json>

--file is the generated file relative to --repo, such as
releases/rust/mpl/src/implementation_from_dafny.rs. --only names the Rust modules
whose functions may be mutated, such as _AwsKmsKeyring_Compile,_AwsKmsUtils_Compile.
--roots keeps only the functions that the roots can call, directly or through
other functions in those modules. A root is <module>::* for every function of a
module, or <module>::<function>, and may be outside --only, such as the
operation that creates the component.

A function is kept only when Dafny wrote it from a line of Dafny: the generated
code puts a `/// <file>.dfy(<line>,<column>)` comment above such a function.
Functions Dafny adds for every type (allocation, printing, hashing, defaults,
upcasts) have no such comment. Field getters (`self.__i_<field>.clone()`) and
datatype field borrows have one, but hold no logic, so they are left out too.
--own also leaves out functions that Dafny wrote from a ../ file, such as the
standard library's. A dependency's module can have the same name as one of the
library's own, such as internaldafny, so --only alone can't leave them out.

The output is {"<file>": [<line>, ...]}: every line of the kept functions' bodies.
"""

import argparse
import json
import os
import re
import sys

IDENT = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
DAFNY_LINE = re.compile(r"^\s*///\s*(\S+)\.dfy\(\d+,\d+\)\s*$")
GETTER = re.compile(r"^\{\s*self\.__i_\w+\.clone\(\)\s*\}$")


def tokens(text):
    """(kind, value, offset) for each brace, identifier and `::`/`(`/`.` in Rust code, skipping
    comments, strings and character literals."""
    i, n = 0, len(text)
    while i < n:
        c = text[i]
        if text.startswith("//", i):
            end = text.find("\n", i)
            i = n if end < 0 else end
        elif text.startswith("/*", i):
            end = text.find("*/", i + 2)
            i = n if end < 0 else end + 2
        elif c == '"' or (c in "rb" and re.match(r'(b?r#*"|b")', text[i:i + 6])):
            match = re.match(r'b?(r(#*))?"', text[i:])
            hashes = match.group(2)
            j = i + match.end()
            if hashes is not None:
                end = text.find('"' + hashes, j)
                i = n if end < 0 else end + 1 + len(hashes)
            else:
                while j < n and text[j] != '"':
                    j += 2 if text[j] == "\\" else 1
                i = j + 1
        elif c == "'":
            match = re.match(r"'(\\u\{[0-9a-fA-F]+\}|\\x[0-9a-fA-F]{2}|\\.|[^\\'])'", text[i:])
            i += match.end() if match else 1
        elif c in "{}(;":
            yield c, c, i
            i += 1
        elif text.startswith("::", i):
            yield "::", "::", i
            i += 2
        elif c.isalpha() or c == "_":
            match = IDENT.match(text, i)
            yield "ident", match.group(0), i
            i = match.end()
        else:
            i += 1


class Function:
    def __init__(self, module, owner, name, start, body_start, body_end):
        self.module, self.owner, self.name = module, owner, name
        self.start, self.body_start, self.body_end = start, body_start, body_end
        self.calls = []

    def __repr__(self):
        return "%s::%s::%s" % (self.module, self.owner, self.name)


def functions(text):
    """Every function with a body, with the innermost module and impl type around it, and the
    names its body calls."""
    found, stack, pending_module, pending_fn, pending_impl = [], [], None, None, None
    previous = []
    for kind, value, offset in tokens(text):
        if pending_impl is not None and kind == "ident":
            pending_impl.append(value)
        if kind == "ident" and value == "impl" and pending_fn is None:
            pending_impl = []
        elif kind == "ident" and previous[-1:] == ["mod"]:
            pending_module = value
        elif kind == "ident" and previous[-1:] == ["fn"]:
            pending_fn = (value, offset)
        elif kind == ";":
            # `mod x;` or a trait's function with no body.
            pending_module = pending_fn = None
        if kind == "{":
            if pending_module:
                stack.append(("mod", pending_module, offset))
                pending_module = None
            elif pending_fn:
                module = next((entry[1] for entry in reversed(stack) if entry[0] == "mod"), "")
                owner = next((entry[1] for entry in reversed(stack) if entry[0] == "impl"), "")
                function = Function(module, owner, pending_fn[0], pending_fn[1], offset, None)
                stack.append(("fn", function, offset))
                pending_fn = None
            elif pending_impl is not None:
                # `impl Trait<..> for Type` belongs to Type, and `impl Type` to Type.
                names = pending_impl
                owner = names[names.index("for") + 1] if "for" in names[:-1] else (names[0] if names else "")
                stack.append(("impl", owner, offset))
                pending_impl = None
            else:
                stack.append(("block", None, offset))
        elif kind == "}" and stack:
            entry = stack.pop()
            if entry[0] == "fn":
                entry[1].body_end = offset
                found.append(entry[1])
        elif kind == "(" and len(previous) >= 1 and stack:
            # A call: the name before `(`, and the module before it when the path names one.
            fn = next((entry[1] for entry in reversed(stack) if entry[0] == "fn"), None)
            if fn is not None and previous and IDENT.fullmatch(previous[-1]):
                # The path before the name: `a::b::name(` gives [a, b].
                path, j = [], len(previous) - 2
                while j >= 1 and previous[j] == "::" and IDENT.fullmatch(previous[j - 1]):
                    path.append(previous[j - 1])
                    j -= 2
                qualifier = next((p for p in path if p.endswith("_Compile")), None)
                owner = path[0] if path and not path[0].endswith("_Compile") else None
                fn.calls.append((qualifier, owner, previous[-1]))
        if kind in ("ident", "::"):
            previous.append(value)
            del previous[:-16]
        else:
            previous.append(kind)
            del previous[:-16]
    return found


def line_of(text, offset):
    return text.count("\n", 0, offset) + 1


def dafny_file(text, function):
    """The <file> of the `/// <file>.dfy(...)` comment in the doc comment block right above the function, or None."""
    # The function's own line holds `pub fn`, so its doc comments are the lines just above.
    end = text.rfind("\n", 0, function.start)
    while end >= 0:
        start = text.rfind("\n", 0, end)
        line = text[start + 1:end]
        stripped = line.strip()
        if not stripped.startswith("///") and not stripped.startswith("#["):
            return None
        match = DAFNY_LINE.match(line)
        if match:
            return match.group(1)
        end = start
    return None


def holds_logic(text, function):
    body = text[function.body_start:function.body_end + 1]
    if GETTER.match(" ".join(body.split())):
        return False
    return "Returns a borrow of the field" not in text[max(0, function.start - 200):function.start]


def scope(text, only, roots, own=False):
    every = functions(text)
    universe = [f for f in every if f.module in only]
    by_name = {}
    for f in universe:
        by_name.setdefault(f.name, []).append(f)

    def keep(f):
        source = dafny_file(text, f)
        return source is not None and not (own and source.startswith("../")) and holds_logic(text, f)

    kept = {id(f): f for f in universe if keep(f)}
    if not roots:
        return list(kept.values())
    queue = []
    for root in roots:
        module, _, name = root.partition("::")
        queue += [f for f in every if f.module == module and name in ("*", f.name)]
    reached = {}
    while queue:
        f = queue.pop()
        if id(f) in reached:
            continue
        reached[id(f)] = f
        for qualifier, owner, name in f.calls:
            targets = by_name.get(name, [])
            if qualifier:
                targets = [t for t in targets if t.module == qualifier]
            # `Type::name(` calls the `name` of that type, when the modules have one.
            if owner and any(t.owner == owner for t in targets):
                targets = [t for t in targets if t.owner == owner]
            elif any(t.module == f.module for t in targets):
                targets = [t for t in targets if t.module == f.module]
            queue += targets
    return [f for key, f in reached.items() if key in kept]


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--repo", required=True)
    parser.add_argument("--file", required=True)
    parser.add_argument("--only", required=True, type=lambda s: [p for p in s.split(",") if p])
    parser.add_argument("--roots", default="", type=lambda s: [p for p in s.split(",") if p])
    parser.add_argument("--own", action="store_true")
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    with open(os.path.join(args.repo, args.file)) as f:
        text = f.read()
    kept = scope(text, set(args.only), args.roots, args.own)
    if not kept:
        sys.exit("no function of %s is in scope" % ",".join(args.only))
    lines = set()
    for f in kept:
        lines.update(range(line_of(text, f.body_start), line_of(text, f.body_end) + 1))
    with open(args.out, "w") as f:
        json.dump({args.file: sorted(lines)}, f)
    print("%d functions, %d lines: %s" % (len(kept), len(lines), ", ".join(sorted(map(repr, kept)))))


if __name__ == "__main__":
    main()
