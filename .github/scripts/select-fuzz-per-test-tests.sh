#!/usr/bin/env bash
# Picks the Tests that a fuzz run's per-test coverage pass records: the Test
# classes that ran random examples, which the fuzz log of the run before it
# names. With none, the pass is skipped.
#
# Writes PER_TEST_RUN (true or false) and PER_TEST_TESTS (a comma-separated
# Gradle --tests filter) to $GITHUB_ENV.
#
# Environment:
#   PRODUCT   esdk, mpl, dbesdk or primitives
# Run from the commons checkout.
set -euo pipefail

log="$PRODUCT/test-server/tests/build/test-results/fuzz-log.jsonl"
if [ ! -s "$log" ]; then
  echo "PER_TEST_RUN=false" >> "$GITHUB_ENV"
  echo "No fuzz log at $log: skipping the per-test pass."
  exit 0
fi
tests=$(python3 -c '
import json, sys
names = {json.loads(line).get("test") for line in open(sys.argv[1]) if line.strip()}
print(",".join(sorted(n for n in names if n)))
' "$log")
if [ -z "$tests" ]; then
  echo "PER_TEST_RUN=false" >> "$GITHUB_ENV"
  echo "The fuzz log names no Test class: skipping the per-test pass."
else
  { echo "PER_TEST_RUN=true"; echo "PER_TEST_TESTS=$tests"; } >> "$GITHUB_ENV"
  echo "Recording the Tests that ran random examples: $tests"
fi
