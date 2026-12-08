#!/usr/bin/env python3
"""Group a mutation run's not caught mutants by the reason no test catches them.

A reasons file is a JSON file such as mpl/test-server/config/mutation-reasons/aws-kms-keyring.json:

    {
      "component": "aws-kms-keyring",
      "name": "AWS KMS keyring",
      "languages": {
        "<language>": {
          "reasons": [
            {"title": "<short plain title>", "why": "<one plain sentence>",
             "mutants": [{"file": "<file>", "line": <line>, "change": "<description from results.json>",
                          "method": "<function from results.json>", "note": "<optional detail>"}]}
          ]
        }
      }
    }

Each language that has a mutation run has its own section, because each language's generated code
has its own files and its own breaks. A results.json uses the section of its summary's language.
A file of one language may instead have its "reasons" at the top level.

A reason only explains a mutant. It never changes the mutant's status: a survived or not covered mutant stays not caught.
A not caught mutant that no entry lists has no reason yet.
An entry whose mutant is now caught, or that matches no mutant, is stale.

Usage:
    reasons.py <results.json> <reasons.json> [--out <results.json>] [--check]

Prints each reason with its mutants, then the mutants with no reason yet and the stale entries.
--out writes the results with the reasons attached, for the dashboard:
each not caught mutant that an entry lists gets "reason" (the reason's title) and "note",
and the top level gets "reasons": {"component", "name", "file", "list": [{title, why}], "stale": [...]}.
--check exits 1 when a mutant has no reason yet or an entry is stale.
"""

import argparse
import collections
import json
import sys

NOT_CAUGHT = ("survived", "not_covered")


def load(path, language=None):
    """The reasons file's component, name and the reasons of one language."""
    with open(path) as f:
        data = json.load(f)
    if "languages" in data:
        section = data["languages"].get(language, {})
        data = dict({k: v for k, v in data.items() if k != "languages"}, language=language,
                    reasons=section.get("reasons", []))
    titles = set()
    for reason in data.get("reasons", []):
        if not str(reason.get("title", "")).strip() or not str(reason.get("why", "")).strip():
            raise SystemExit("reason without a title or why: %r" % (reason.get("title"),))
        if reason["title"] in titles:
            raise SystemExit("two reasons with the title %r" % reason["title"])
        titles.add(reason["title"])
        for entry in reason.get("mutants", []):
            if not entry.get("file") or not isinstance(entry.get("line"), int) or not entry.get("change"):
                raise SystemExit("entry without a file, line and change under %r: %r" % (reason["title"], entry))
    return data


def join(results, data, path=""):
    """The results with each not caught mutant's reason, and the reasons file's stale entries.

    A line can hold two mutants with the same change, so it needs two entries that look the same.
    Each entry explains one mutant.
    """
    entries = collections.defaultdict(list)
    for reason in data.get("reasons", []):
        for entry in reason.get("mutants", []):
            entries[(entry["file"], entry["line"], entry["change"])].append((reason["title"], entry))
    mutants = []
    for mutant in results.get("mutants", []):
        mutant = {key: value for key, value in mutant.items() if key not in ("reason", "note")}
        key = (mutant["file"], mutant["line"], mutant["description"])
        if mutant["status"] in NOT_CAUGHT and entries.get(key):
            title, entry = entries[key].pop(0)
            mutant["reason"] = title
            if entry.get("note"):
                mutant["note"] = entry["note"]
        mutants.append(mutant)

    # What is left of the entries matches no not caught mutant: the mutant is caught now, or gone.
    status = collections.defaultdict(list)
    for mutant in mutants:
        status[(mutant["file"], mutant["line"], mutant["description"])].append(mutant["status"])
    stale = []
    for key, left in entries.items():
        for title, entry in left:
            now = "caught" if any(s not in NOT_CAUGHT for s in status.get(key, [])) else "gone"
            stale.append(dict(entry, reason=title, now=now))

    attached = {
        "component": data.get("component", ""),
        "name": data.get("name", ""),
        "file": path,
        "list": [{"title": r["title"], "why": r["why"]} for r in data.get("reasons", [])],
        "stale": stale,
    }
    return dict(results, mutants=mutants, reasons=attached)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("results")
    parser.add_argument("reasons")
    parser.add_argument("--out")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()

    with open(args.results) as f:
        results = json.load(f)
    language = results.get("summary", {}).get("language")
    joined = join(results, load(args.reasons, language), args.reasons)

    not_caught = [m for m in joined["mutants"] if m["status"] in NOT_CAUGHT]
    print("not caught: %d" % len(not_caught))
    for reason in joined["reasons"]["list"]:
        mine = [m for m in not_caught if m.get("reason") == reason["title"]]
        print("\n%s (%d): %s" % (reason["title"], len(mine), reason["why"]))
        for m in mine:
            print("  %s:%d %s (%s)%s" % (m["file"], m["line"], m["description"], m.get("function", ""),
                                        " -- " + m["note"] if m.get("note") else ""))
    none = [m for m in not_caught if "reason" not in m]
    print("\nNo reason yet (%d)" % len(none))
    for m in none:
        print("  %s %s:%d %s (%s) | %s" % (m["status"], m["file"], m["line"], m["description"],
                                           m.get("function", ""), m.get("source_line", "")))
    stale = joined["reasons"]["stale"]
    if stale:
        print("\nStale (%d)" % len(stale))
        for entry in stale:
            print("  %s %s:%d %s (%s)" % (entry["now"], entry["file"], entry["line"], entry["change"], entry["reason"]))
    if args.out:
        with open(args.out, "w") as f:
            json.dump(joined, f, indent=1)
    if args.check and (none or stale):
        sys.exit(1)


if __name__ == "__main__":
    main()
