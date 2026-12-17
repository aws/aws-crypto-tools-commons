#!/usr/bin/env bash
# Mutation testing of the Dafny-built Java MPL against one commons MPL test class, or all of them, run by hand.
#
# Usage:
#   MPL_REPO=<MPL checkout with test-server/mpl/java-v1-server> \
#   TEST_CLASS=AwsKmsKeyringTest \
#   TARGETS='*/dafny-generated/AwsKmsKeyring_Compile/*' \
#   test-server-common/tools/mutation/mpl_java_mutation.sh
#
# It transpiles the MPL from Dafny and builds it, runs the test class once to record which library
# lines each test runs, then runs those tests against each mutant of the TARGETS files.
# It uses the commons checkout that holds this script, and the MPL checkout as they are: it fetches nothing.
#
# A second run with nothing changed reuses the last run's work:
#   - the MPL build, saved under TOOLS by a hash of the MPL source (source_key.sh) and the Dafny version
#   - the coverage pass in OUT, when the MPL, the commons tests, the server and the settings are the same
#   - each mutant's result, in CACHE (see mutate_java.py --cache)
#
# Settings (environment variables):
#   MPL_REPO      required: the MPL checkout
#   TEST_CLASS    the commons MPL test class, a JUnit filter (default AwsKmsKeyringTest; empty runs every test)
#   TARGETS       comma-separated globs of the Java files to mutate, or empty for every file of the MPL
#   PART          with an empty TARGETS, <i>/<n>: mutate part i of the MPL's directories split n ways (shard.py)
#   ROOTS         mutate only the TARGETS methods these can call (see mutate_java.py --roots), such as
#                 'AwsKmsKeyring_Compile.*,AwsCryptographyMaterialProvidersOperations_Compile.__default#CreateAwsKmsKeyring'
#   SKIP_METHODS  a regex of method names never to mutate (default: Dafny's generated helpers, below)
#   REASONS       the reasons that no test catches some mutants, such as
#                 mpl/test-server/config/mutation-reasons/aws-kms-keyring.json (see reasons.py)
#   OUT           where results.json and the logs go (default ./mutation-out)
#   SERVERS       mutated servers to run at once (default: mutate_java.py picks from the CPUs and memory)
#   CACHE         the saved mutant results (default OUT/mutation-cache.json; empty for none)
#   SKIP_BUILD=1     don't transpile or build; use the MPL already in ~/.m2
#   SKIP_COVERAGE=1  reuse the last coverage pass in OUT, even if something changed
#   SKIP_MUTATION=1  reuse OUT/results.json and only group it by REASONS
# Without AWS credentials, the tests that call real KMS fail and are left out of the mutation run.
set -euo pipefail

COMMONS=$(cd "$(dirname "$0")/../../.." && pwd)
: "${MPL_REPO:?set MPL_REPO to the MPL checkout}"
MPL_REPO=$(cd "$MPL_REPO" && pwd)
TEST_CLASS=${TEST_CLASS-AwsKmsKeyringTest}
TARGETS=${TARGETS:-}
PART=${PART:-1/1}
ROOTS=${ROOTS:-}
# Dafny generates these for every type: type descriptors, default values, toString, equals,
# hashCode, and a datatype's constructors (create*), tests (is_*) and field getters (dtor_*).
# They hold none of the library's own logic, so breaking them doesn't test it.
SKIP_METHODS=${SKIP_METHODS-'_typeDescriptor|Default|toString|equals|hashCode|create(_.*)?|is_.*|dtor_.*|AllSingletonConstructors'}
OUT=$(mkdir -p "${OUT:-mutation-out}" && cd "${OUT:-mutation-out}" && pwd)
CACHE=${CACHE-$OUT/mutation-cache.json}
SERVERS=${SERVERS:-}
TOOLS=${TOOLS:-$HOME/.cache/test-server-mutation-tools}
DAFNY_VERSION=${DAFNY_VERSION:-4.9.0}
JACOCO_VERSION=0.8.13

mkdir -p "$OUT/logs" "$TOOLS"
log() { echo "[mpl_java_mutation] $*"; }

# dotnet 8 and Maven from mise when it has them, else from PATH. `mise where` first, because
# `mise env` installs a version it lacks.
for tool in dotnet@8 maven@3; do
  if command -v mise > /dev/null && mise where "$tool" > /dev/null 2>&1; then
    eval "$(mise env -s bash "$tool")"
  fi
done
for tool in dotnet mvn; do
  command -v "$tool" > /dev/null || { echo "$tool is not on PATH" >&2; exit 2; }
done
# JDK 17 for the MPL build, JDK 21 or later for the rest: JDK17 and JAVA_HOME, else jdk_home finds them.
. "$COMMONS/test-server-common/tools/mutation/jdk.sh"
JDK17=${JDK17:-$(jdk_home 17)} || { echo "found no JDK 17: set JDK17 to one" >&2; exit 2; }
if [ "$(java_major "${JAVA_HOME:-}")" -ge 21 ]; then
  JDK21=$JAVA_HOME
else
  JDK21=$(jdk_home 21) || { echo "found no JDK 21: set JAVA_HOME to one" >&2; exit 2; }
fi
# Dafny as a dotnet tool.
if [ ! -x "$TOOLS/dafny-$DAFNY_VERSION/dafny" ]; then
  dotnet tool install --tool-path "$TOOLS/dafny-$DAFNY_VERSION" dafny --version "$DAFNY_VERSION"
fi
export PATH=$TOOLS/dafny-$DAFNY_VERSION:$JDK21/bin:$PATH
export JAVA_HOME=$JDK21
export GRADLE_OPTS=-Dorg.gradle.daemon=false

# The MPL's Dafny build reads everything in its checkout except its CI and test servers.
BUILD_KEY=dafny$DAFNY_VERSION-$("$COMMONS/test-server-common/tools/mutation/source_key.sh" "$MPL_REPO" . \
  ':(exclude).github' ':(exclude)test-server')
SAVED_BUILD=$TOOLS/mpl-java-build/$BUILD_KEY
M2=software/amazon/cryptography
if [ "${SKIP_BUILD:-}" = 1 ]; then
  :
elif [ -f "$SAVED_BUILD/m2.tar" ]; then
  log "restoring the MPL build saved as $SAVED_BUILD"
  rm -rf "$HOME/.m2/repository/$M2"
  mkdir -p "$HOME/.m2/repository"
  tar -xf "$SAVED_BUILD/m2.tar" -C "$HOME/.m2/repository"
  tar -xf "$SAVED_BUILD/generated.tar" -C "$MPL_REPO"
else
  log "transpiling the MPL from Dafny and publishing it to ~/.m2 (log: $OUT/logs/dafny-build.log)"
  (
    export JAVA_HOME=$JDK17 PATH=$JDK17/bin:$PATH
    cd "$MPL_REPO"
    make -C smithy-dafny mvn_local_deploy_polymorph_dependencies
    # Download Gradle first. Its "Downloading" output would break the build's Dafny version check.
    make -C StandardLibrary setup_net
    make -C AwsCryptographicMaterialProviders build_java mvn_local_deploy CORES="$(nproc)"
  ) > "$OUT/logs/dafny-build.log" 2>&1 || { tail -40 "$OUT/logs/dafny-build.log"; exit 1; }
  log "saving the MPL build as $SAVED_BUILD"
  # Keep only this build, so old builds don't pile up.
  rm -rf "$TOOLS/mpl-java-build"
  mkdir -p "$SAVED_BUILD"
  tar -cf "$SAVED_BUILD/m2.tar" -C "$HOME/.m2/repository" "$M2"
  (cd "$MPL_REPO" && find . -path '*/runtimes/java/src/main/dafny-generated' -prune -print0 \
    | tar -cf "$SAVED_BUILD/generated.tar" --null -T -)
fi

# The orchestrator builds the MPL again unless this file holds the MPL commit and the tree is clean.
STAMP=$MPL_REPO/AwsCryptographicMaterialProviders/.java-library-build-stamp
EXCLUDE=$(git -C "$MPL_REPO" rev-parse --git-path info/exclude)
mkdir -p "$(dirname "$EXCLUDE")"
grep -qx '.java-library-build-stamp' "$EXCLUDE" 2>/dev/null || echo '.java-library-build-stamp' >> "$EXCLUDE"
if [ -n "$(git -C "$MPL_REPO" status --porcelain)" ]; then
  log "warning: $MPL_REPO has uncommitted changes, so the orchestrator will build the MPL again"
fi
git -C "$MPL_REPO" rev-parse HEAD > "$STAMP"

# JaCoCo records which library lines each test runs.
JACOCO=$TOOLS/jacoco-$JACOCO_VERSION
if [ ! -f "$JACOCO/jacococli.jar" ]; then
  mkdir -p "$JACOCO"
  base=https://repo1.maven.org/maven2/org/jacoco
  curl -sSfL -o "$JACOCO/jacocoagent.jar" "$base/org.jacoco.agent/$JACOCO_VERSION/org.jacoco.agent-$JACOCO_VERSION-runtime.jar"
  curl -sSfL -o "$JACOCO/jacococli.jar" "$base/org.jacoco.cli/$JACOCO_VERSION/org.jacoco.cli-$JACOCO_VERSION-nodeps.jar"
  printf '%s  %s\n' \
    47e700ccb0fdb9e27c5241353f8161938f4e53c3561dd35e063c5fe88dc3349b jacocoagent.jar \
    8f748683833d4dc4d72cea5d6b43f49344687b831e0582c97bcb9b984e3de0a3 jacococli.jar > "$JACOCO/SHA256SUMS"
  (cd "$JACOCO" && sha256sum -c SHA256SUMS)
fi
export TESTSERVER_JACOCO_AGENT=$JACOCO/jacocoagent.jar
export TESTSERVER_JACOCO_CLI=$JACOCO/jacococli.jar

COVERAGE=$OUT/coverage/test-server
# The coverage pass depends on the MPL, the commons tests and orchestrator, the Java server and these settings.
COVERAGE_KEY=$BUILD_KEY-$("$COMMONS/test-server-common/tools/mutation/source_key.sh" "$COMMONS" mpl/test-server \
  test-server-common ':(exclude)test-server-common/tools/mutation')-$("$COMMONS/test-server-common/tools/mutation/source_key.sh" \
  "$MPL_REPO" test-server/mpl/java-v1-server)-$(
  # Which AWS credentials exist decides whether the tests that call real KMS pass.
  printf '%s\n' "$TEST_CLASS" "$(env | grep '^TESTSERVER_' | sort || true)" "$(env | grep -o '^AWS_[A-Z_]*' | sort || true)" \
    "$(stat -c %Y "$HOME/.aws/credentials" "$HOME/.aws/config" 2>/dev/null || true)" | sha256sum | cut -c1-16)
if [ "${SKIP_COVERAGE:-}" = 1 ]; then
  python3 "$COMMONS/test-server-common/tools/per_test_coverage.py" build "$COVERAGE" "$OUT/coverage/out"
elif [ "$(cat "$OUT/coverage/key" 2>/dev/null)" = "$COVERAGE_KEY" ] && [ -f "$OUT/coverage/out/java.jsonl" ]; then
  log "reusing the coverage pass in $OUT/coverage: nothing it depends on changed"
else
  log "running ${TEST_CLASS:-every test} once against the java-v1-server, recording lines per test (log: $OUT/logs/coverage-pass.log)"
  rm -rf "$OUT/coverage"
  # A failed test only drops out of the mutation run.
  TESTSERVER_COVERAGE_DIR=$COVERAGE TESTSERVER_PER_TEST_COVERAGE=1 TESTSERVER_READY_TIMEOUT_SECONDS=900 \
    make -C "$COMMONS/mpl/test-server" orchestrate MPL_JAVA_REPO="$MPL_REPO" TESTS="$TEST_CLASS" \
      ORCHESTRATE_ARGS="languages=java workingTreeLanguages=java" > "$OUT/logs/coverage-pass.log" 2>&1 \
    || log "some tests failed; see $OUT/logs/coverage-pass.log"
  python3 "$COMMONS/test-server-common/tools/per_test_coverage.py" build "$COVERAGE" "$OUT/coverage/out"
  echo "$COVERAGE_KEY" > "$OUT/coverage/key"
fi

if [ "${SKIP_MUTATION:-}" != 1 ]; then
  log "building the mutant switch agent"
  (
    cd "$COMMONS/test-server-common/tools/mutation/jvm-mutants"
    mvn -q -B package -Dmaven.test.skip=true
    mvn -q -B dependency:build-classpath -Dmdep.outputFile=target/classpath.txt
  )
  SOURCES=AwsCryptographicMaterialProviders/runtimes/java/src/main/dafny-generated
  SOURCES=$SOURCES,AwsCryptographicMaterialProviders/runtimes/java/src/main/smithy-generated
  SOURCES=$SOURCES,AwsCryptographicMaterialProviders/runtimes/java/src/main/java
  if [ -z "$TARGETS" ]; then
    python3 "$COMMONS/test-server-common/tools/mutation/shard.py" --language java --repo "$MPL_REPO" \
      --path "$SOURCES" --part "$PART" > "$OUT/targets.txt"
    TARGETS=@$OUT/targets.txt
  fi
  log "running the mutants (log: $OUT/logs/mutate.log)"
  python3 "$COMMONS/test-server-common/tools/mutation/mutate_java.py" \
    --repo "$MPL_REPO" --repository aws/aws-cryptographic-material-providers-library --library mpl \
    --sources "$SOURCES" --only "$TARGETS" --roots "$ROOTS" --skip-methods "$SKIP_METHODS" \
    --coverage-dir "$COVERAGE" --per-test "$OUT/coverage/out/java.jsonl" \
    --tools "$COMMONS/test-server-common/tools/mutation/jvm-mutants" \
    ${SERVERS:+--servers "$SERVERS"} ${CACHE:+--cache "$CACHE"} \
    --work "$OUT/work" --out "$OUT/results.json" 2>&1 | tee "$OUT/logs/mutate.log"
fi

if [ -n "${REASONS:-}" ]; then
  python3 "$COMMONS/test-server-common/tools/mutation/reasons.py" "$OUT/results.json" "$REASONS" --out "$OUT/results.json"
fi
log "done: $OUT/results.json"
