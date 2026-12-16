#!/usr/bin/env bash
# Mutation testing of the MPL's Dafny-generated Rust, Go, Python or C# against one commons MPL test class,
# or against all of them, run by hand or in CI. Java has its own script, mpl_java_mutation.sh.
#
# Usage:
#   MPL_REPO=<MPL checkout> LANGUAGE=rust-dafny TEST_CLASS=AwsKmsKeyringTest \
#   ONLY=_AwsKmsKeyring_Compile,_AwsArnParsing_Compile,_AwsKmsUtils_Compile \
#   ROOTS='_AwsKmsKeyring_Compile::*,_AwsCryptographyMaterialProvidersOperations_Compile::CreateAwsKmsKeyring' \
#   test-server-common/tools/mutation/mpl_mutation.sh
#
#   MPL_REPO=<MPL checkout> LANGUAGE=go TEST_CLASS=AwsKmsKeyringTest \
#   ONLY=AwsKmsKeyring,AwsArnParsing,AwsKmsUtils \
#   ROOTS='AwsKmsKeyring.*,AwsCryptographyMaterialProvidersOperations.CompanionStruct_Default___.CreateAwsKmsKeyring' \
#   test-server-common/tools/mutation/mpl_mutation.sh
#
#   MPL_REPO=<MPL checkout> LANGUAGE=python TEST_CLASS=AwsKmsKeyringTest \
#   ONLY=AwsKmsKeyring,AwsArnParsing,AwsKmsUtils \
#   ROOTS='AwsKmsKeyring.*,AwsCryptographyMaterialProvidersOperations.default__.CreateAwsKmsKeyring' \
#   test-server-common/tools/mutation/mpl_mutation.sh
#
#   MPL_REPO=<MPL checkout> LANGUAGE=net TEST_CLASS=AwsKmsKeyringTest \
#   ONLY=AwsKmsKeyring_Compile,AwsArnParsing_Compile,AwsKmsUtils_Compile \
#   ROOTS='AwsKmsKeyring_Compile.*,AwsCryptographyMaterialProvidersOperations_Compile.__default.CreateAwsKmsKeyring' \
#   test-server-common/tools/mutation/mpl_mutation.sh
#
#   MPL_REPO=<MPL checkout> LANGUAGE=python TEST_CLASS= PART=2/4 \
#   test-server-common/tools/mutation/mpl_mutation.sh
#
# The MPL commits its generated Rust under releases/rust/mpl and its generated Go under
# releases/go/mpl, so those are not transpiled. The coverage pass transpiles the Python and C# from
# Dafny, which needs dafny on PATH, and for Python black and docformatter; .NET needs dotnet and
# dotnet-coverage (TESTSERVER_DOTNET_COVERAGE). This runs the test class once against a coverage build
# of the language's server to record which library lines each test runs, then runs those tests
# against each mutant of the ONLY modules or packages.
# It uses the commons checkout that holds this script, and the MPL checkout as they are: it fetches nothing.
#
# Settings (environment variables):
#   MPL_REPO      required: the MPL checkout
#   LANGUAGE      rust-dafny, go, python or net (required)
#   TEST_CLASS    the commons MPL test class, a JUnit filter (default AwsKmsKeyringTest; empty runs every test)
#   ONLY          the modules or packages to mutate, or empty for every module of the MPL (shard.py lists them).
#                 rust-dafny: the Rust modules of implementation_from_dafny.rs (rust_scope.py --only);
#                 go: the package directories under releases/go/mpl (go-mutant-schemata --only);
#                 python: the generated modules (py-schemata.py --only);
#                 net: the namespaces of ImplementationFromDafny.cs (net-schemata --only)
#   ROOTS         mutate only the functions these can call (rust_scope.py, go-mutant-schemata or py-schemata.py --roots)
#   PART          with an empty ONLY, <i>/<n>: mutate part i of the MPL's modules split n ways (default 1/1)
#   REASONS       the reasons that no test catches some mutants (see reasons.py)
#   OUT           where results.json and the logs go (default ./mutation-out)
#   SERVERS       mutated servers to run at once (default: 4)
#   CACHE         the saved mutant results (default OUT/mutation-cache.json; empty for none)
#   SKIP_COVERAGE=1  reuse the last coverage pass in OUT, even if something changed
#   SKIP_MUTATION=1  reuse OUT/results.json and only group it by REASONS
# Without AWS credentials, the tests that call real KMS fail and are left out of the mutation run.
# A test that fails in the coverage pass leaves OUT/coverage/tests-failed behind.
set -euo pipefail

COMMONS=$(cd "$(dirname "$0")/../../.." && pwd)
TOOLS_DIR=$COMMONS/test-server-common/tools
: "${MPL_REPO:?set MPL_REPO to the MPL checkout}"
: "${LANGUAGE:?set LANGUAGE to rust-dafny, go, python or net}"
MPL_REPO=$(cd "$MPL_REPO" && pwd)
TEST_CLASS=${TEST_CLASS-AwsKmsKeyringTest}
ONLY=${ONLY:-}
ROOTS=${ROOTS:-}
PART=${PART:-1/1}
OUT=$(mkdir -p "${OUT:-mutation-out}" && cd "${OUT:-mutation-out}" && pwd)
CACHE=${CACHE-$OUT/mutation-cache.json}
SERVERS=${SERVERS:-4}
# Dafny generates these functions for every type, in Go, Python and C#. They hold none of a component's own logic.
GO_SKIP_METHODS='New_.*|Equals|EqualsGeneric|String|Type_.*|Default|ParentTraits_|Is_.*|Dtor_.*|Get_.*|Create_.*_|AllSingletonConstructors.*|Companion_.*'
PY_SKIP_METHODS='__init__|__dafnystr__|__repr__|__eq__|__ne__|__hash__|default|AllSingletonConstructors|is_.*'
NET_SKIP_METHODS='_TypeDescriptor|Default|ToString|Equals|GetHashCode|create(_.*)?|is_.*|dtor_.*|AllSingletonConstructors|DowncastClone'

case "$LANGUAGE" in
  rust-dafny)
    LIBRARY_DIR=releases/rust/mpl
    KEY_DIRS=(releases/rust/mpl)
    GENERATED=releases/rust/mpl/src/implementation_from_dafny.rs
    SERVER=test-server/mpl/rust-dafny-v1-server:mpl-test-server
    ;;
  go)
    LIBRARY_DIR=releases/go/mpl
    KEY_DIRS=(releases/go/mpl)
    SERVER=test-server/mpl/go-v1-server:mpl-go-mutant-server
    ;;
  python)
    # Transpiled by the coverage pass, so git doesn't track it: the key reads the Dafny it comes from.
    LIBRARY_DIR=AwsCryptographicMaterialProviders/runtimes/python/src/aws_cryptographic_material_providers/internaldafny/generated
    KEY_DIRS=(AwsCryptographicMaterialProviders StandardLibrary ComAmazonawsKms ComAmazonawsDynamodb AwsCryptographyPrimitives)
    SERVER=test-server/mpl/python-v1-server:mpl_test_server
    ;;
  net)
    # Transpiled by the coverage pass, like the Python.
    LIBRARY_DIR=AwsCryptographicMaterialProviders/runtimes/net
    KEY_DIRS=(AwsCryptographicMaterialProviders StandardLibrary ComAmazonawsKms ComAmazonawsDynamodb AwsCryptographyPrimitives)
    SERVER=test-server/mpl/net-v2-server:bin/Release/net8.0/MplTestServer.dll
    ;;
  *)
    echo "LANGUAGE must be rust-dafny, go, python or net, not $LANGUAGE" >&2
    exit 2
    ;;
esac

mkdir -p "$OUT/logs"
if [ -n "$CACHE" ]; then mkdir -p "$(dirname "$CACHE")"; fi
log() { echo "[mpl_mutation $LANGUAGE] $*"; }

# The Rust coverage build needs a nightly compiler for branch coverage (RustLaunchPlan.COVERAGE_RUSTFLAGS).
# JDK 21 runs the orchestrator and the Tests: JAVA_HOME, else one jdk_home finds, else the java on PATH.
export RUSTUP_TOOLCHAIN=${RUSTUP_TOOLCHAIN:-nightly-2026-10-26}
export PATH=$HOME/.cargo/bin:$PATH
. "$TOOLS_DIR/mutation/jdk.sh"
if [ -z "${JAVA_HOME:-}" ] && JAVA_HOME=$(jdk_home 21); then
  export JAVA_HOME PATH=$JAVA_HOME/bin:$PATH
fi
export GRADLE_OPTS=-Dorg.gradle.daemon=false

COVERAGE=$OUT/coverage/test-server
# The coverage pass depends on the generated library and its server, the commons tests and orchestrator,
# and these settings.
COVERAGE_KEY=$("$TOOLS_DIR/mutation/source_key.sh" "$MPL_REPO" "${KEY_DIRS[@]}" "${SERVER%%:*}")-$(
  "$TOOLS_DIR/mutation/source_key.sh" "$COMMONS" mpl/test-server test-server-common \
  ':(exclude)test-server-common/tools/mutation')-$(
  printf '%s\n' "$TEST_CLASS" "$(env | grep '^TESTSERVER_' | sort || true)" "$(env | grep -o '^AWS_[A-Z_]*' | sort || true)" \
    | sha256sum | cut -c1-16)
if [ "${SKIP_COVERAGE:-}" = 1 ]; then
  python3 "$TOOLS_DIR/per_test_coverage.py" build "$COVERAGE" "$OUT/coverage/out"
elif [ "$(cat "$OUT/coverage/key" 2>/dev/null)" = "$COVERAGE_KEY" ] && [ -f "$OUT/coverage/out/$LANGUAGE.jsonl" ]; then
  log "reusing the coverage pass in $OUT/coverage: nothing it depends on changed"
else
  log "running ${TEST_CLASS:-every test} once against the $LANGUAGE server, recording lines per test (log: $OUT/logs/coverage-pass.log)"
  rm -rf "$OUT/coverage"
  # A failed test only drops out of the mutation run.
  TESTSERVER_COVERAGE_DIR=$COVERAGE TESTSERVER_PER_TEST_COVERAGE=1 TESTSERVER_READY_TIMEOUT_SECONDS=1800 \
    make -C "$COMMONS/mpl/test-server" orchestrate MPL_JAVA_REPO="$MPL_REPO" TESTS="$TEST_CLASS" \
      ORCHESTRATE_ARGS="languages=$LANGUAGE workingTreeLanguages=$LANGUAGE" > "$OUT/logs/coverage-pass.log" 2>&1 \
    || { log "some tests failed; the end of $OUT/logs/coverage-pass.log:"; tail -n 60 "$OUT/logs/coverage-pass.log"
         mkdir -p "$OUT/coverage" && touch "$OUT/coverage/tests-failed"; }
  if [ "$LANGUAGE" = rust-dafny ]; then
    # llvm-cov reads only the generated file, which halves the time.
    python3 "$TOOLS_DIR/per_test_coverage.py" build "$COVERAGE" "$OUT/coverage/out" --files <(echo "$GENERATED")
  else
    python3 "$TOOLS_DIR/per_test_coverage.py" build "$COVERAGE" "$OUT/coverage/out"
  fi
  echo "$COVERAGE_KEY" > "$OUT/coverage/key"
fi

if [ "${SKIP_MUTATION:-}" != 1 ]; then
  args=() scope_args=()
  if [ -z "$ONLY" ]; then
    if [ -n "$ROOTS" ]; then echo "ROOTS needs ONLY" >&2; exit 2; fi
    # The Python and C# are transpiled by the coverage pass, so their modules exist only now.
    ONLY=$(python3 "$TOOLS_DIR/mutation/shard.py" --language "$LANGUAGE" --repo "$MPL_REPO" \
      --path "${GENERATED:-$LIBRARY_DIR}" --part "$PART")
    # The generated Rust also holds the MPL's dependencies, such as the standard library,
    # in modules that can have the same name as one of the MPL's own.
    if [ "$LANGUAGE" = rust-dafny ]; then scope_args+=(--own); fi
  fi
  if [ "$LANGUAGE" = rust-dafny ]; then
    log "finding the functions of $ONLY to mutate"
    python3 "$TOOLS_DIR/mutation/rust_scope.py" --repo "$MPL_REPO" --file "$GENERATED" --only "$ONLY" \
      --roots "$ROOTS" "${scope_args[@]}" --out "$OUT/scope.json" | tee "$OUT/logs/scope.log"
    args+=(--control-crate "$TOOLS_DIR/mutation/rust-control" --scope "$OUT/scope.json")
  elif [ "$LANGUAGE" = net ]; then
    args+=(--language net --only "$ONLY" --roots "$ROOTS" --skip-methods "$NET_SKIP_METHODS")
  elif [ "$LANGUAGE" = python ]; then
    only=()
    IFS=, read -ra parts <<< "$ONLY"
    for part in "${parts[@]}"; do only+=("$LIBRARY_DIR/$part.py"); done
    # The coverage pass's server venv has the library and the server installed.
    python=$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["python"])' "$COVERAGE/python/meta.json")
    args+=(--language python --only "$(IFS=,; echo "${only[*]}")" --roots "$ROOTS" --skip-methods "$PY_SKIP_METHODS"
      --python "$python" --python-source AwsCryptographicMaterialProviders/runtimes/python/src)
  else
    only=() roots=()
    IFS=, read -ra parts <<< "$ONLY"
    for part in "${parts[@]}"; do only+=("$LIBRARY_DIR/$part"); done
    IFS=, read -ra parts <<< "$ROOTS"
    for part in "${parts[@]}"; do roots+=("$LIBRARY_DIR/$part"); done
    args+=(--language go --only "$(IFS=,; echo "${only[*]}")" --roots "$(IFS=,; echo "${roots[*]:-}")"
      --skip-methods "$GO_SKIP_METHODS")
  fi
  log "running the mutants (log: $OUT/logs/mutate.log)"
  python3 "$TOOLS_DIR/mutation/mutate.py" \
    --repo "$MPL_REPO" --repository aws/aws-cryptographic-material-providers-library --library mpl \
    --crates "$LIBRARY_DIR" --server "$SERVER" --target-language "$LANGUAGE" "${args[@]}" \
    --tests-jvm "$COVERAGE/tests-jvm.json" --per-test "$OUT/coverage/out/$LANGUAGE.jsonl" \
    --tests-source "$COMMONS/mpl/test-server/tests" \
    --servers "$SERVERS" ${CACHE:+--cache "$CACHE"} \
    --work "$OUT/work" --out "$OUT/results.json" 2>&1 | tee "$OUT/logs/mutate.log"
fi

if [ -n "${REASONS:-}" ]; then
  python3 "$TOOLS_DIR/mutation/reasons.py" "$OUT/results.json" "$REASONS" --out "$OUT/results.json"
fi
log "done: $OUT/results.json"
