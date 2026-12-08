#!/usr/bin/env python3
# Copyright Amazon.com Inc. or its affiliates. All Rights Reserved.
# SPDX-License-Identifier: Apache-2.0
"""Writes every mutant of some Python source files into the files themselves.

Each mutated spot runs its changed code only when the mutant switch says so, so one copy holds every
mutant and a running server switches between them:

    a < b      becomes  ((a <= b) if _tsm.on(7) else (a < b))
    if cond:   becomes  if _tsm.on(8) or (not _tsm.on(9) and cond):

_tsm is the testserver_mutant module (py-control/), which the server must be able to import.
The files are rewritten in place: run this only on a throwaway copy. A rewritten file is
ast.unparse's output, so its line numbers differ from the original's; mutants.json gives the
original lines.

Usage:
  py-schemata.py --root <dir> --out <mutants.json> [--first-id N] [--skip <id,id,...>]
                 [--only <file or folder,...>] [--roots <roots>] [--skip-methods <regex>]
                 [--lines <lines.json>] <file.py>...

File paths are relative to --root, and so are the paths in mutants.json, whose "scope" lists the
lines of the functions in scope, by file.
--only keeps the functions of those files, or of the files under those folders (ending in /).
--roots keeps only the functions the roots can call through other functions in --only. A root is
<module>.* for every function of a module, or <module>.<function> or <module>.<class>.<method>,
where <module> is a file's name without .py, and may be outside --only.
--skip-methods leaves out functions whose name matches the regex. A function that only returns one
of its object's fields is always left out.
--lines names a JSON object {"<file>": [<line>, ...]}: only mutants on those lines are written.
--skip names mutants that are not to be written; their ids stay taken.
"""

import argparse
import ast
import json
import os
import re
import sys

SWITCH = "_tsm"
SWAPS = {ast.Lt: (ast.LtE, "<", "<="), ast.LtE: (ast.Lt, "<=", "<"), ast.Gt: (ast.GtE, ">", ">="),
         ast.GtE: (ast.Gt, ">=", ">"), ast.Eq: (ast.NotEq, "==", "!="), ast.NotEq: (ast.Eq, "!=", "==")}


class Function:
    def __init__(self, module, file, owner, node):
        self.module, self.file, self.owner, self.node = module, file, owner, node
        self.name = node.name
        self.calls = []
        for n in ast.walk(node):
            if isinstance(n, ast.Call):
                path, name = callee(n.func)
                if name:
                    self.calls.append((path, name))

    @property
    def id(self):
        return ".".join(p for p in (self.module, self.owner, self.name) if p)


def callee(func):
    """(the dotted path before the name, the name) of a call like `a.b.f(` or `f(`."""
    if isinstance(func, ast.Name):
        return [], func.id
    if isinstance(func, ast.Attribute):
        path, x = [], func.value
        while isinstance(x, ast.Attribute):
            path.insert(0, x.attr)
            x = x.value
        if isinstance(x, ast.Name):
            path.insert(0, x.id)
        return path, func.attr
    return [], None


def functions_of(module, file, tree):
    # The names a module's imports bind, such as UTF8 for `import ...generated.UTF8 as UTF8`.
    imported = set()
    for node in tree.body:
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            imported |= {(a.asname or a.name).split(".")[0] for a in node.names}
    out = []
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            out.append(Function(module, file, "", node))
        elif isinstance(node, ast.ClassDef):
            for item in node.body:
                if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    out.append(Function(module, file, node.name, item))
    for f in out:
        f.imports = imported
    return out


def getter(node):
    """Whether a function only returns one of its object's fields, like Dafny's `return self._client`."""
    body = [s for s in node.body if not (isinstance(s, ast.Expr) and isinstance(s.value, ast.Constant))]
    return (len(body) == 1 and isinstance(body[0], ast.Return) and isinstance(body[0].value, ast.Attribute)
            and isinstance(body[0].value.value, ast.Name) and body[0].value.value.id == "self")


def scope(every, only, roots, skip_methods):
    in_only = (lambda f: True) if not only else (
        lambda f: any(f.file == p or (p.endswith("/") and f.file.startswith(p)) for p in only))
    skip = re.compile("^(%s)$" % skip_methods) if skip_methods else None
    keep = lambda f: in_only(f) and not (skip and skip.match(f.name)) and not getter(f.node)
    if not roots:
        return [f for f in every if keep(f)]
    universe = [f for f in every if in_only(f)]
    modules = {f.module for f in every}
    imports = {f.module: f.imports for f in every}
    queue = []
    for root in roots:
        parts = root.split(".")
        for f in every:
            if len(parts) == 2 and f.module == parts[0] and parts[1] in ("*", f.name) and (parts[1] == "*" or not f.owner):
                queue.append(f)
            elif len(parts) == 3 and f.module == parts[0] and f.owner == parts[1] and f.name == parts[2]:
                queue.append(f)
    reached = {}
    while queue:
        f = queue.pop()
        if id(f) in reached:
            continue
        reached[id(f)] = f
        for path, name in f.calls:
            targets = [t for t in universe if t.name == name]
            module = next((p for p in path if p in modules), None)
            # `UTF8.ValidUTF8Bytes._Is(` calls an imported module that is not one of these files.
            if path and not module and path[0] in imports.get(f.module, set()):
                continue
            if module:
                targets = [t for t in targets if t.module == module]
            elif any(t.module == f.module for t in targets):
                targets = [t for t in targets if t.module == f.module]
            owner = path[-1] if path else None
            if owner and any(t.owner == owner for t in targets):
                targets = [t for t in targets if t.owner == owner]
            queue.extend(targets)
    return [f for f in every if id(f) in reached and keep(f)]


def on(mutant_id):
    return ast.Call(func=ast.Attribute(value=ast.Name(id=SWITCH, ctx=ast.Load()), attr="on", ctx=ast.Load()),
                    args=[ast.Constant(mutant_id)], keywords=[])


class Mutator(ast.NodeTransformer):
    def __init__(self, file, function, lines, next_id, skip, mutants):
        self.file, self.function, self.lines = file, function, lines
        self.next_id, self.skip, self.mutants = next_id, skip, mutants

    def new_id(self, node, kind, description):
        mutant_id = self.next_id[0]
        self.next_id[0] += 1
        if mutant_id in self.skip:
            return 0
        self.mutants.append({"id": mutant_id, "file": self.file, "line": node.lineno, "column": node.col_offset + 1,
                             "function": self.function, "kind": kind, "description": description})
        return mutant_id

    def wanted(self, node):
        return self.lines is None or node.lineno in self.lines

    def condition(self, node):
        # The test may already be a mutated node with no line, so the statement's line names the spot.
        # Dafny writes an else as `elif True:`, and breaking a constant changes nothing worth a test.
        if not self.wanted(node) or isinstance(node.test, ast.Constant):
            return node
        t = self.new_id(node, "condition", "replace the condition with true")
        f = self.new_id(node, "condition", "replace the condition with false")
        node.test = ast.BoolOp(op=ast.Or(), values=[
            on(t), ast.BoolOp(op=ast.And(), values=[ast.UnaryOp(op=ast.Not(), operand=on(f)), node.test])])
        return node

    def visit_If(self, node):
        self.generic_visit(node)
        return self.condition(node)

    def visit_While(self, node):
        self.generic_visit(node)
        return self.condition(node)

    def visit_Compare(self, node):
        self.generic_visit(node)
        if len(node.ops) != 1 or type(node.ops[0]) not in SWAPS or not self.wanted(node):
            return node
        swapped, before, after = SWAPS[type(node.ops[0])]
        mutant_id = self.new_id(node, "binary", "replace %s with %s" % (before, after))
        if not mutant_id:
            return node
        changed = ast.Compare(left=node.left, ops=[swapped()], comparators=node.comparators)
        return ast.IfExp(test=on(mutant_id), body=changed, orelse=node)

    def visit_BoolOp(self, node):
        self.generic_visit(node)
        if not self.wanted(node):
            return node
        before, after, other = ("and", "or", ast.Or) if isinstance(node.op, ast.And) else ("or", "and", ast.And)
        mutant_id = self.new_id(node, "binary", "replace %s with %s" % (before, after))
        if not mutant_id:
            return node
        return ast.IfExp(test=on(mutant_id), body=ast.BoolOp(op=other(), values=node.values), orelse=node)

    def visit_UnaryOp(self, node):
        self.generic_visit(node)
        if not isinstance(node.op, ast.Not) or not self.wanted(node):
            return node
        mutant_id = self.new_id(node, "unary", "delete not")
        if not mutant_id:
            return node
        return ast.IfExp(test=on(mutant_id), body=node.operand, orelse=node)


def add_import(tree):
    """`import testserver_mutant as _tsm`, after the docstring and any __future__ imports."""
    at = 0
    body = tree.body
    if body and isinstance(body[0], ast.Expr) and isinstance(getattr(body[0], "value", None), ast.Constant) \
            and isinstance(body[0].value.value, str):
        at = 1
    while at < len(body) and isinstance(body[at], ast.ImportFrom) and body[at].module == "__future__":
        at += 1
    body.insert(at, ast.Import(names=[ast.alias(name="testserver_mutant", asname=SWITCH)]))


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--root", default=".")
    parser.add_argument("--out", required=True)
    parser.add_argument("--first-id", type=int, default=1)
    parser.add_argument("--skip", default="")
    parser.add_argument("--only", default="")
    parser.add_argument("--roots", default="")
    parser.add_argument("--skip-methods", default="")
    parser.add_argument("--lines")
    parser.add_argument("files", nargs="*")
    args = parser.parse_args()
    split = lambda s: [p for p in s.split(",") if p.strip()]
    skip = {int(s) for s in split(args.skip)}
    lines = None
    if args.lines:
        with open(args.lines) as f:
            lines = {file: set(numbers) for file, numbers in json.load(f).items()}

    trees, every = {}, []
    for file in args.files:
        with open(os.path.join(args.root, file)) as f:
            trees[file] = ast.parse(f.read(), filename=file)
        every += functions_of(os.path.splitext(os.path.basename(file))[0], file, trees[file])
    kept = scope(every, split(args.only), split(args.roots), args.skip_methods)

    mutants, next_id, scope_lines = [], [args.first_id], {}
    for file in args.files:
        mine = [f for f in kept if f.file == file]
        if not mine:
            continue
        for f in mine:
            scope_lines.setdefault(file, []).extend(range(f.node.lineno, f.node.end_lineno + 1))
            file_lines = None if lines is None else lines.get(file, set())
            Mutator(file, ".".join(p for p in (f.owner, f.name) if p), file_lines, next_id, skip, mutants).visit(f.node)
        add_import(trees[file])
        ast.fix_missing_locations(trees[file])
        with open(os.path.join(args.root, file), "w") as out:
            out.write(ast.unparse(trees[file]) + "\n")
    with open(args.out, "w") as out:
        json.dump({"mutants": mutants, "skipped": {}, "scope": scope_lines}, out, indent=1)
    print("%d functions, %d mutants" % (len(kept), len(mutants)), file=sys.stderr)


if __name__ == "__main__":
    main()
