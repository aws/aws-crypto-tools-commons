#!/usr/bin/env bash
# Prints a hash of the files git tracks in a checkout, including uncommitted changes to them,
# to name a saved build of that checkout.
#
# Usage: source_key.sh <checkout> [<git pathspec>...]
#
# Each tracked file counts by its content, and each submodule by its commit.
# For example, the MPL's Dafny build reads everything except its CI and test servers:
#   source_key.sh "$MPL_REPO" . ':(exclude).github' ':(exclude)test-server'
set -euo pipefail
repo=$1
shift
{
  git -C "$repo" ls-files -s -- "$@"
  git -C "$repo" diff -- "$@"
} | sha256sum | cut -c1-16
