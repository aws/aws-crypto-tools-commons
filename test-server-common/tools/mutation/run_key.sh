#!/usr/bin/env bash
# Prints the name for the saved results of one mutation run, from everything those results depend on.
# A later run with the same name would get the same results, so it can reuse them and build nothing.
#
# Usage: run_key.sh <library checkout> <commons checkout> <reusable workflow> [<setting>...]
#
# The name hashes the library checkout and the commons checkout (each without its CI, and commons
# without its dashboard), the reusable workflow file that runs the job, and each setting.
# Settings are what else changes the results, such as the job's inputs and toolchain versions.
# For example:
#   run_key.sh library commons commons/.github/workflows/mutation-mpl-reusable.yml "$INPUTS" "$RUSTUP_TOOLCHAIN"
set -euo pipefail
library=$1 commons=$2 workflow=$3
shift 3
here=$(dirname "$0")
{
  "$here/source_key.sh" "$library" . ':(exclude).github'
  "$here/source_key.sh" "$commons" . ':(exclude).github' ':(exclude)dashboard'
  sha256sum < "$workflow"
  printf '%s\n' "$@"
} | sha256sum | cut -c1-16
