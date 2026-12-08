#!/usr/bin/env bash
# Mutation testing of the MPL's Dafny-generated Rust against one commons MPL test class, run by hand or in CI.
#
# Usage:
#   MPL_REPO=<MPL checkout with test-server/mpl/rust-dafny-v1-server> \
#   TEST_CLASS=AwsKmsKeyringTest \
#   ONLY=_AwsKmsKeyring_Compile,_AwsArnParsing_Compile,_AwsKmsUtils_Compile \
#   ROOTS='_AwsKmsKeyring_Compile::*,_AwsCryptographyMaterialProvidersOperations_Compile::CreateAwsKmsKeyring' \
#   test-server-common/tools/mutation/mpl_rust_dafny_mutation.sh
#
# The MPL commits its generated Rust under releases/rust/mpl, so nothing is transpiled. This runs the
# test class once against a coverage build of the rust-dafny-v1-server to record which library lines
# each test runs, then runs those tests against each mutant of the ONLY modules (see rust_scope.py).
# It uses the commons checkout that holds this script, and the MPL checkout as they are: it fetches nothing.
#
# Settings (environment variables):
#   MPL_REPO      required: the MPL checkout
#   TEST_CLASS    the commons MPL test class, a JUnit filter (default AwsKmsKeyringTest)
#   ONLY          comma-separated Rust modules of implementation_from_dafny.rs to mutate (required)
#   ROOTS         mutate only the functions these can call (see rust_scope.py --roots)
#   REASONS       the reasons that no test catches some mutants (see reasons.py)
#   OUT           where results.json and the logs go (default ./mutation-out)
#   SERVERS       mutated servers to run at once (default: 4)
#   CACHE         the saved mutant results (default OUT/mutation-cache.json; empty for none)
#   SKIP_COVERAGE=1  reuse the last coverage pass in OUT, even if something changed
#   SKIP_MUTATION=1  reuse OUT/results.json and only group it by REASONS
# Without AWS credentials, the tests that call real KMS fail and are left out of the mutation run.
set -euo pipefail

COMMONS=$(cd "$(dirname "$0")/../../.." && pwd)
TOOLS_DIR=$COMMONS/test-server-common/tools
: "${MPL_REPO:?set MPL_REPO to the MPL checkout}"
: "${ONLY:?set ONLY to the Rust modules to mutate}"
MPL_REPO=$(cd "$MPL_REPO" && pwd)
TEST_CLASS=${TEST_CLASS:-AwsKmsKeyringTest}
ROOTS=${ROOTS:-}
OUT=$(mkdir -p "${OUT:-mutation-out}" && cd "${OUT:-mutation-out}" && pwd)
CACHE=${CACHE-$OUT/mutation-cache.json}
SERVERS=${SERVERS:-4}
GENERATED=releases/rust/mpl/src/implementation_from_dafny.rs
SERVER=test-server/mpl/rust-dafny-v1-server

mkdir -p "$OUT/logs"
if [ -n "$CACHE" ]; then mkdir -p "$(dirname "$CACHE")"; fi
log() { echo "[mpl_rust_dafny_mutation] $*"; }

# The coverage build needs a nightly compiler for branch coverage (RustLaunchPlan.COVERAGE_RUSTFLAGS),
# JDK 21 runs the orchestrator and the Tests.
export RUSTUP_TOOLCHAIN=${RUSTUP_TOOLCHAIN:-nightly-2026-10-26}
export PATH=$HOME/.cargo/bin:$PATH
if command -v mise > /dev/null && [ -z "${JAVA_HOME:-}" ]; then
  JAVA_HOME=$(mise where "java@temurin-21.0.13+9.0.LTS")
  export JAVA_HOME PATH=$JAVA_HOME/bin:$PATH
fi
export GRADLE_OPTS=-Dorg.gradle.daemon=false

COVERAGE=$OUT/coverage/test-server
# The coverage pass depends on the MPL's Rust and its server, the commons tests and orchestrator, and these settings.
COVERAGE_KEY=$("$TOOLS_DIR/mutation/source_key.sh" "$MPL_REPO" releases/rust/mpl "$SERVER")-$(
  "$TOOLS_DIR/mutation/source_key.sh" "$COMMONS" mpl/test-server test-server-common \
  ':(exclude)test-server-common/tools/mutation')-$(
  printf '%s\n' "$TEST_CLASS" "$(env | grep '^TESTSERVER_' | sort || true)" "$(env | grep -o '^AWS_[A-Z_]*' | sort || true)" \
    | sha256sum | cut -c1-16)
if [ "${SKIP_COVERAGE:-}" = 1 ]; then
  python3 "$TOOLS_DIR/per_test_coverage.py" build "$COVERAGE" "$OUT/coverage/out"
elif [ "$(cat "$OUT/coverage/key" 2>/dev/null)" = "$COVERAGE_KEY" ] && [ -f "$OUT/coverage/out/rust-dafny.jsonl" ]; then
  log "reusing the coverage pass in $OUT/coverage: nothing it depends on changed"
else
  log "running $TEST_CLASS once against the rust-dafny-v1-server, recording lines per test (log: $OUT/logs/coverage-pass.log)"
  rm -rf "$OUT/coverage"
  # A failed test only drops out of the mutation run.
  TESTSERVER_COVERAGE_DIR=$COVERAGE TESTSERVER_PER_TEST_COVERAGE=1 TESTSERVER_READY_TIMEOUT_SECONDS=1800 \
    make -C "$COMMONS/mpl/test-server" orchestrate MPL_JAVA_REPO="$MPL_REPO" TESTS="$TEST_CLASS" \
      ORCHESTRATE_ARGS="languages=rust-dafny workingTreeLanguages=rust-dafny" > "$OUT/logs/coverage-pass.log" 2>&1 \
    || log "some tests failed; see $OUT/logs/coverage-pass.log"
  python3 "$TOOLS_DIR/per_test_coverage.py" build "$COVERAGE" "$OUT/coverage/out" --files <(echo "$GENERATED")
  echo "$COVERAGE_KEY" > "$OUT/coverage/key"
fi

if [ "${SKIP_MUTATION:-}" != 1 ]; then
  log "finding the functions of $ONLY to mutate"
  python3 "$TOOLS_DIR/mutation/rust_scope.py" --repo "$MPL_REPO" --file "$GENERATED" --only "$ONLY" \
    --roots "$ROOTS" --out "$OUT/scope.json" | tee "$OUT/logs/scope.log"
  log "running the mutants (log: $OUT/logs/mutate.log)"
  python3 "$TOOLS_DIR/mutation/mutate.py" \
    --repo "$MPL_REPO" --repository aws/aws-cryptographic-material-providers-library --library mpl \
    --crates releases/rust/mpl --server "$SERVER:mpl-test-server" --target-language rust-dafny \
    --control-crate "$TOOLS_DIR/mutation/rust-control" --scope "$OUT/scope.json" \
    --tests-jvm "$COVERAGE/tests-jvm.json" --per-test "$OUT/coverage/out/rust-dafny.jsonl" \
    --tests-source "$COMMONS/mpl/test-server/tests" \
    --servers "$SERVERS" ${CACHE:+--cache "$CACHE"} \
    --work "$OUT/work" --out "$OUT/results.json" 2>&1 | tee "$OUT/logs/mutate.log"
fi

if [ -n "${REASONS:-}" ]; then
  python3 "$TOOLS_DIR/mutation/reasons.py" "$OUT/results.json" "$REASONS" --out "$OUT/results.json"
fi
log "done: $OUT/results.json"
