#!/usr/bin/env python3
# Copyright Amazon.com Inc. or its affiliates. All Rights Reserved.
# SPDX-License-Identifier: Apache-2.0
"""Run on a local branch what CI runs on a pull request, and write the same findings.json.

Usage:
  local_check.py [--repo <checkout>] [--base <git ref>] [--commons <checkout>] [--results <dir>]
                 [--out <findings.json>] [--only <step>]... [--skip <step>]...
                 [--mutation-args "<mutate.py args>"] [--reach-args "<duvet_test_reach.py args>"]
                 [--pr <owner/repo#N>] [--list]

The branch is the checkout's working tree, uncommitted and untracked files too, against its merge base
with --base (default: origin/main). Each step runs the tool a CI job runs and writes its output into
--results, in a folder named like the artifact the CI job uploads. Then pr_findings.py reads those folders
the way it reads the artifacts of a pull request's runs, so the findings are the ones CI would comment.
A step whose command fails is a "check-failed" finding, as a failed check run is on a pull request.

The steps, each only where it applies:
  coverage     cargo llvm-cov of each Rust project the branch changes (CI: Patch coverage).
  branches     branch_gate.py on that coverage (CI: Patch coverage). Its findings come from the coverage.
  conformance  scripts/smithy-conformance/conform.py of each crate the branch changes (CI: Smithy conformance).
  dry-run      a test server dry run of each language whose server is in this repository, from --commons,
               then duvet_test_annotations.py on its feature-gate log (CI: test server duvet). In commons,
               a dry run of each product whose tests or config the branch changes, and the unit tests of the
               dashboard and of these tools where the branch changes them.
  mutation     mutate.py --changed-since the merge base, with --mutation-args (CI: Mutation testing). It
               needs a built server and per-test coverage, so it runs only when given its arguments.
  reach        duvet_test_reach.py --changed-since the merge base, with --reach-args (CI: duvet test reach).
  change       with --pr, the dashboard's own list of what is wrong with that open PR's change
               (dashboard/change/cli.js, from --commons or this checkout): the same lines the change page
               shows, from the PR's CI on GitHub, not from this working tree. They go in findings.json's
               "change", and a "bad" line is red.
A step that can't run here, like mutation with no arguments, is listed in findings.json's "missing", as CI
lists a check it read no results of. Folders already in --results, like artifacts downloaded from a CI run,
are read too.

Exit code 1 when a finding is "block" (red), else 0. A "warn" finding (yellow) is for a reviewer to read.
"""

import argparse
import collections
import json
import re
import shlex
import subprocess
import sys
import tempfile
import urllib.parse
from pathlib import Path

import pr_findings as pf

TOOLS = Path(__file__).resolve().parent


def git(repo, *args, check=True):
    got = subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True)
    if check and got.returncode:
        raise RuntimeError(f"git {' '.join(args)}: {got.stderr.strip()}")
    return got.stdout


class LocalGit:
    """The parts of pr_findings.GitHub that PR's checks call, answered from the checkout.

    The head is the working tree, so a file's head text is read from disk. Another repository's files
    can't be read here, which every caller already handles as an unreadable file.
    """

    def __init__(self, root, repo):
        self.root, self.repo = Path(root), repo

    def raw_file(self, repo, path, ref):
        if repo != self.repo:
            raise RuntimeError(f"{repo} isn't checked out here")
        if ref == LocalPR.WORKTREE:
            file = self.root / path
            if not file.is_file():
                raise RuntimeError(f"{path}: no such file")
            return file.read_text(errors="replace")
        got = subprocess.run(["git", "-C", str(self.root), "show", f"{ref}:{path}"], capture_output=True, text=True)
        if got.returncode:
            raise RuntimeError(got.stderr.strip())
        return got.stdout

    def get(self, path, **kw):
        # example_findings asks for another repository's default branch, then lists its folder.
        if re.fullmatch(r"repos/[^/]+/[^/]+", path):
            return {"default_branch": "main"}
        tree = re.fullmatch(rf"repos/{re.escape(self.repo)}/git/trees/([^?]+)\?recursive=1", path)
        if tree:
            ref, _, folder = urllib.parse.unquote(tree[1]).partition(":")
            listed = git(self.root, "ls-files", "--", folder) if ref == LocalPR.WORKTREE else \
                git(self.root, "ls-tree", "-r", "--name-only", ref, "--", folder)
            return {"tree": [{"path": p[len(folder) + 1:], "type": "blob"} for p in listed.splitlines() if p]}
        raise RuntimeError(f"not read locally: {path}")


class DirZip:
    """An artifact folder that reads like the zip of the artifact."""

    def __init__(self, folder):
        self.folder = Path(folder)

    def namelist(self):
        return sorted(str(p.relative_to(self.folder)) for p in self.folder.rglob("*") if p.is_file())

    def read(self, name):
        return (self.folder / name).read_bytes()


class LocalPR(pf.PR):
    """pr_findings.PR for the working tree of a checkout, with --results folders as its artifacts."""

    WORKTREE = "WORKTREE"

    def __init__(self, root, repo, base, results, excludes=()):
        self.root, self.results = Path(root), Path(results)
        self.gh, self.repo, self.n, self.excludes, self.fuzz_count = LocalGit(root, repo), repo, None, list(excludes), None
        branch = git(root, "rev-parse", "--abbrev-ref", "HEAD").strip()
        self.merge_base = git(root, "merge-base", base, "HEAD").strip()
        self.pr = {"title": branch, "html_url": ""}
        self.head, self.base_ref = self.WORKTREE, base
        self.files = self._diff()
        self.rows = {f["file"]: f["rows"] for f in self.files}
        self.wanted = set(self.rows)
        self.checks, self.runs = [], []
        self._init_state()
        self._arts = [{"name": p.name, "path": p, "created_at": "", "run": 0, "attempt": 1} for p in sorted(self.results.iterdir()) if p.is_dir()] \
            if self.results.is_dir() else []
        self._read_all()

    def _init_state(self):
        self.texts, self.base_texts = {}, {}
        self.read, self.missing, self.errors, self.ci_commit = collections.defaultdict(list), [], [], None
        self.checked = collections.defaultdict(set)
        self.local, self.server = collections.defaultdict(dict), collections.defaultdict(dict)
        self.branches = collections.defaultdict(dict)
        self.mutants = collections.defaultdict(lambda: collections.defaultdict(list))
        self.tests = {"names": [], "at": {}}
        self.reach, self.servers, self.fuzz, self.conformance = [], {}, {}, []
        self.api, self.blocks = {}, {}
        self._spec, self.spec_files = "unread", {}

    def _diff(self):
        """The branch's files as GitHub lists a pull request's: tracked changes since the merge base, and
        untracked files as added."""
        files = []
        for row in git(self.root, "diff", "--name-status", "-M", self.merge_base).splitlines():
            status, *paths = row.split("\t")
            path = paths[-1]
            patch = git(self.root, "diff", "-M", "--no-color", self.merge_base, "--", *paths)
            hunks = patch[patch.find("\n@@") + 1:] if "\n@@" in patch else ""
            files.append({"file": path, "rows": pf.diff_rows(hunks), "previous": paths[0] if len(paths) > 1 else None,
                          "status": {"A": "added", "D": "removed", "R": "renamed"}.get(status[0], "modified")})
        for path in git(self.root, "ls-files", "--others", "--exclude-standard").splitlines():
            try:
                lines = (self.root / path).read_text().split("\n")
            except (OSError, UnicodeDecodeError):
                continue
            if lines and lines[-1] == "":
                lines.pop()
            hunk = f"@@ -0,0 +1,{len(lines)} @@\n" + "".join(f"+{x}\n" for x in lines)
            files.append({"file": path, "status": "added", "rows": pf.diff_rows(hunk), "previous": None})
        return files

    def zip(self, art):
        return DirZip(art["path"])

    def dashboard(self, base, kind=None):
        # A local branch has no pull request for the dashboard's PR box: the link opens the check's page.
        page = next((p for k, p in pf.DASHBOARD_PAGES if kind and re.match(k, kind)), "all-checks")
        return f"{base.split('#')[0]}#{page}"

    def ci_url(self, check=None):
        return ""


# ---------- the steps ----------

def run(cmd, cwd, log):
    """Runs cmd, with its output in log, and says whether it passed."""
    print(f"$ {cmd if isinstance(cmd, str) else shlex.join(map(str, cmd))}  (in {cwd})", file=sys.stderr)
    with open(log, "a") as out:
        got = subprocess.run(cmd, cwd=cwd, shell=isinstance(cmd, str), stdout=out, stderr=subprocess.STDOUT)
    return got.returncode == 0


def top_folders(files):
    """The top folders of the changed files, like mpl and esdk."""
    return sorted({f["file"].split("/")[0] for f in files if "/" in f["file"]})


def origin_repo(root):
    url = git(root, "remote", "get-url", "origin", check=False).strip()
    got = re.search(r"github\.com[:/]([^/]+/[^/]+?)(?:\.git)?/?$", url)
    return got[1] if got else Path(root).resolve().name


def plan(ctx):
    """[(step, command or None, why it can't run)] for the steps that apply to this branch."""
    root, files, out = ctx["root"], ctx["files"], ctx["results"]
    changed = [f["file"] for f in files]
    steps = []
    rust = [p for p in top_folders(files) if (root / p / "Cargo.toml").is_file()
            and any(c.startswith(p + "/") and c.endswith(".rs") for c in changed)]
    for p in rust:
        lcov = out / f"local-coverage-{p}" / f"{p}.lcov"
        # --branch needs a nightly compiler, as in CI. Inside an #[async_trait] body rustc counts only
        # branches, so --fill-branch-lines gives those lines a count, as CI does; else they read as not run.
        cmd = (f"mkdir -p {shlex.quote(str(lcov.parent))} && cd {shlex.quote(p)} && cargo +nightly llvm-cov{pf.feature_flags(p)} --workspace "
               f"--branch --lcov --skip-functions --remap-path-prefix --output-path {shlex.quote(str(lcov))} "
               f"&& sed -i 's|^SF:|SF:{p}/|' {shlex.quote(str(lcov))} "
               f"&& {shlex.quote(sys.executable)} {shlex.quote(str(TOOLS / 'coverage_report.py'))} --fill-branch-lines {shlex.quote(str(lcov))}")
        steps.append(("coverage", f"Patch coverage ({p})", cmd, None))
        steps.append(("branches", f"Patch coverage ({p}) branches",
                      [sys.executable, TOOLS / "branch_gate.py", "--base", ctx["merge_base"], "--exclude", "*/test-server/*",
                       "--exclude", "*/test-server-control/*", "--exclude", "test-server-control/*", lcov], None))
    conform = root / "scripts" / "smithy-conformance" / "conform.py"
    if conform.is_file():
        try:
            crates = json.loads(subprocess.run([sys.executable, conform, "--list"], cwd=root, capture_output=True,
                                               text=True, check=True).stdout)
        except (subprocess.CalledProcessError, ValueError):
            crates = []
        for crate in [c for c in crates if any(x.startswith(c.rstrip("/") + "/") for x in changed)]:
            folder = out / ("smithy-conformance-" + crate.replace("/", "-"))
            steps.append(("conformance", f"Smithy conformance ({crate})",
                          [sys.executable, conform, "--crate", crate, "--out", folder], None))
    commons = ctx["commons"]
    if ctx["repo"] == pf.COMMONS:
        for product in sorted({c.split("/")[0] for c in changed if re.match(r"[^/]+/test-server/(tests|config)/", c)}):
            steps.append(("dry-run", f"Test server dry run ({product})",
                          'make orchestrate ORCHESTRATE_ARGS="dryRun=true"', None, root / product / "test-server"))
        if any(c.startswith("dashboard/") for c in changed):
            tests = " ".join(shlex.quote(t[len("dashboard/"):]) for t in git(root, "ls-files", "dashboard/*.test.js").split())
            steps.append(("dry-run", "Dashboard tests", f"node --test {tests}", None, root / "dashboard"))
        if any(c.startswith("test-server-common/tools/") for c in changed):
            steps.append(("dry-run", "Test server tools tests",
                          [sys.executable, "-m", "unittest", "discover", "-s", "test-server-common/tools"], None, root))
    elif commons:
        for product, lang, config in servers_in(commons, ctx["repo"]):
            name = ctx["repo"].split("/")[1]
            steps.append(("dry-run", f"Test server dry run ({product} {lang})",
                          f'make orchestrate ORCHESTRATE_ARGS="workingTreeOverlay.{name}={shlex.quote(str(root))} '
                          f'workingTreeLanguages={lang} languages={lang} dryRun=true"', None, commons / product / "test-server"))
            log = commons / product / "test-server" / "tests" / "build" / "test-results" / "feature-gate-log.jsonl"
            steps.append(("dry-run", f"Test annotations ({product} {lang})",
                          [sys.executable, TOOLS / "duvet_test_annotations.py", "--gate-log", log,
                           "--tests-dir", commons / product / "test-server" / "tests" / "src" / "test" / "java",
                           "--bug-config", root / config / "bug-config.json", "--out", out / f"annotations-{product}-{lang}.java"],
                          None, commons))
    else:
        steps.append(("dry-run", "Test server dry run", None, "needs --commons, a checkout of aws-crypto-tools-commons"))
    lib = next((p for p in rust), None)
    if ctx["mutation_args"]:
        steps.append(("mutation", f"Mutation testing ({lib or 'library'})",
                      f"{shlex.quote(sys.executable)} {shlex.quote(str(TOOLS / 'mutation' / 'mutate.py'))} {ctx['mutation_args']} "
                      f"--changed-since {ctx['merge_base']} --out {shlex.quote(str(out / f'mutation-results-{lib or 'library'}' / 'results.json'))}", None))
    elif rust:
        steps.append(("mutation", "Mutation testing", None, "needs --mutation-args: a built mutated server and per-test coverage"))
    if ctx["reach_args"]:
        steps.append(("reach", f"duvet test reach ({lib or 'library'})",
                      f"{shlex.quote(sys.executable)} {shlex.quote(str(TOOLS / 'duvet_test_reach.py'))} {ctx['reach_args']} "
                      f"--changed-since {ctx['merge_base']} --out {shlex.quote(str(out / f'duvet-test-reach-{lib or 'library'}' / 'report.json'))}", None))
    elif rust:
        steps.append(("reach", "duvet test reach", None, "needs --reach-args: per-test coverage of the test server run"))
    return [s if len(s) == 5 else (*s, root) for s in steps]


def servers_in(commons, repo):
    """(product, language, config folder) of each commons test server entry whose server is in repo."""
    for config in sorted(Path(commons).glob("*/test-server/config/server-config.json")):
        try:
            entries = json.loads(config.read_text()).get("entries") or []
        except ValueError:
            continue
        for e in entries:
            got = re.search(r"github\.com[:/](.+?)(?:\.git)?$", (e.get("serverLocation") or {}).get("url", ""))
            if got and got[1] == repo:
                yield config.parts[-4], e["language"], e.get("configPath", "")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--repo", type=Path, default=Path.cwd())
    parser.add_argument("--repository", help="owner/name; defaults to the checkout's origin")
    parser.add_argument("--base", default="origin/main")
    parser.add_argument("--commons", type=Path, help="a checkout of aws-crypto-tools-commons, for the test server dry run")
    parser.add_argument("--results", type=Path, help="where the steps write their output (default: a new temp folder)")
    parser.add_argument("--out", type=Path, default=Path("findings.json"))
    parser.add_argument("--only", action="append", default=[], help="run only this step; repeat for more")
    parser.add_argument("--skip", action="append", default=[], help="don't run this step; repeat for more")
    parser.add_argument("--mutation-args", default="")
    parser.add_argument("--reach-args", default="")
    parser.add_argument("--exclude", action="append", default=[], help="a glob of files the line checks leave out")
    parser.add_argument("--pr", help="an open PR, owner/repo#N, whose change the dashboard's checks read from GitHub")
    parser.add_argument("--list", action="store_true", help="print the steps and stop")
    args = parser.parse_args(argv)

    root = args.repo.resolve()
    repo = args.repository or origin_repo(root)
    results = (args.results or Path(tempfile.mkdtemp(prefix="local-check-"))).resolve()
    results.mkdir(parents=True, exist_ok=True)
    merge_base = git(root, "merge-base", args.base, "HEAD").strip()
    probe = LocalPR.__new__(LocalPR)
    probe.root, probe.merge_base = root, merge_base
    ctx = {"root": root, "repo": repo, "results": results, "merge_base": merge_base, "files": probe._diff(),
           "commons": args.commons.resolve() if args.commons else None,
           "mutation_args": args.mutation_args, "reach_args": args.reach_args}
    steps = [s for s in plan(ctx) if (not args.only or s[0] in args.only) and s[0] not in args.skip]
    if args.list:
        for step, name, cmd, why, cwd in steps:
            print(f"{step}: {name}: {why or (cmd if isinstance(cmd, str) else shlex.join(map(str, cmd)))}")
        return 0

    failed, missing = [], []
    log = results / "local-check.log"
    for step, name, cmd, why, cwd in steps:
        if cmd is None:
            missing.append(f"{name}: {why}")
        elif not run(cmd, cwd, log):
            failed.append(name)

    pr = LocalPR(root, repo, args.base, results, excludes=args.exclude)
    data = pf.findings_file(pr)
    for name in failed:
        f = pf.finding("checks", "check-failed", "block", "Check failed", f"`{name}` failed.",
                       fix=f"Read {log} to see why it failed.", key_parts=[name], evidence={"conclusion": "failure"})
        f["links"].update({"dashboard": pr.dashboard(pf.DASHBOARD), "ci": "", "ci_name": name})
        data["findings"].insert(0, f)
    data["missing"] += missing
    change = change_lines(args.pr, ctx["commons"] or root, missing) if args.pr else []
    data["change"] = change
    data["missing"] = list(dict.fromkeys(data["missing"] + missing))
    data["local"] = {"results": str(results), "log": str(log), "steps": [s[1] for s in steps if s[2] is not None]}
    args.out.write_text(json.dumps(data, indent=1) + "\n")
    red = [f for f in data["findings"] if f["level"] == "block"]
    print(f"{args.out}: {pf.plural(len(data['findings']), 'finding')}, {len(red)} red", file=sys.stderr)
    for f in red:
        where = f"{f['file']}:{f['line']} " if f["file"] and f["line"] else f"{f['file']} " if f["file"] else ""
        print(f"  red: {where}{f['title']}: {f['what']}", file=sys.stderr)
    for line in change:
        if line["severity"] in ("bad", "warn"):
            print(f"  {'red' if line['severity'] == 'bad' else 'yellow'}: {args.pr}: {line['text']}", file=sys.stderr)
    for m in data["missing"]:
        print(f"  not checked: {m}", file=sys.stderr)
    return 1 if red or any(line["severity"] == "bad" for line in change) else 0


def change_lines(pr, commons, missing):
    """The change page's lines for pr, from the dashboard's own code (dashboard/change/cli.js)."""
    cli = commons / "dashboard" / "change" / "cli.js"
    if not cli.exists():
        missing.append(f"the dashboard's checks of {pr}: {cli} isn't there; pass --commons")
        return []
    done = subprocess.run(["node", str(cli), pr, "--json"], capture_output=True, text=True)
    if done.returncode not in (0, 1):
        missing.append(f"the dashboard's checks of {pr}: {(done.stderr.strip().splitlines() or ['cli.js failed'])[-1]}")
        return []
    read = json.loads(done.stdout)
    missing += [f"the dashboard couldn't read {e['what']}: {e['why']}" for e in read["read_errors"]]
    return read["lines"]


if __name__ == "__main__":
    sys.exit(main())
