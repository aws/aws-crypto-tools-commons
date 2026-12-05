#!/usr/bin/env python3
"""Apply a component's mutation skip list to a mutation run's results.json.

A skip list is a JSON file such as mpl/test-server/config/mutation-skips/aws-kms-keyring.json:

    {
      "component": "aws-kms-keyring",
      "skips": [
        {"mutant": "<file>:<line>", "mutation": "<description from results.json>", "reason": "<plain reason>"},
        {"mutant": "<file>:<line>", "reason": "<plain reason that covers every mutant on the line>"}
      ]
    }

An entry without "mutation" skips every mutant on that line.
Every entry needs a reason, so a reader can check that no real gap was skipped.

Usage:
    skips.py <results.json> <skip-list.json> [--out <summary.json>] [--fail-on-left]

Prints the counts and every mutant that is left: survived or not covered, and not skipped.
Also prints skip entries that match no mutant, because the code under them moved or went away.
--fail-on-left exits 1 when any mutant is left.
"""

import argparse
import collections
import json
import sys

LEFT = ("survived", "not_covered")


def load_skips(path):
    with open(path) as f:
        data = json.load(f)
    skips = data.get("skips", [])
    for entry in skips:
        if not entry.get("mutant") or ":" not in entry["mutant"]:
            raise SystemExit("skip entry without '<file>:<line>' mutant: %r" % (entry,))
        if not str(entry.get("reason", "")).strip():
            raise SystemExit("skip entry without a reason: %r" % (entry,))
    return skips


def skips_for(mutant, by_line):
    """Every skip entry that covers this mutant.

    A line can hold two mutants with the same description, so it can need two entries that look the same.
    """
    key = "%s:%d" % (mutant["file"], mutant["line"])
    return [entry for entry in by_line.get(key, [])
            if "mutation" not in entry or entry["mutation"] == mutant["description"]]


def apply(results, skips):
    by_line = collections.defaultdict(list)
    for entry in skips:
        by_line[entry["mutant"]].append(entry)
    used = set()
    left, skipped = [], []
    for mutant in results["mutants"]:
        if mutant["status"] not in LEFT:
            continue
        entries = skips_for(mutant, by_line)
        if not entries:
            left.append(mutant)
        else:
            used.update(id(entry) for entry in entries)
            skipped.append(dict(mutant, skip_reason=entries[0]["reason"]))
    stale = [entry for entry in skips if id(entry) not in used]
    counts = collections.Counter(m["status"] for m in results["mutants"])
    return {
        "killed": counts["killed"],
        "survived": counts["survived"],
        "not_covered": counts["not_covered"],
        "skipped": len(skipped),
        "left_survived": sum(1 for m in left if m["status"] == "survived"),
        "left_not_covered": sum(1 for m in left if m["status"] == "not_covered"),
        "left": left,
        "stale_skips": stale,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("results")
    parser.add_argument("skips")
    parser.add_argument("--out")
    parser.add_argument("--fail-on-left", action="store_true")
    args = parser.parse_args()

    with open(args.results) as f:
        results = json.load(f)
    summary = apply(results, load_skips(args.skips))

    print("killed %(killed)d, survived %(survived)d, not covered %(not_covered)d, skipped %(skipped)d" % summary)
    print("left: %(left_survived)d survived, %(left_not_covered)d not covered" % summary)
    for m in summary["left"]:
        print("LEFT %s %s:%d %s | %s" % (m["status"], m["file"], m["line"], m["description"], m.get("source_line", "")))
    for entry in summary["stale_skips"]:
        print("STALE SKIP %s %s" % (entry["mutant"], entry.get("mutation", "(whole line)")))
    if args.out:
        with open(args.out, "w") as f:
            json.dump(summary, f, indent=1)
    if args.fail_on_left and summary["left"]:
        sys.exit(1)


if __name__ == "__main__":
    main()
