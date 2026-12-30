#!/usr/bin/env bash
# Resolves the refs a test-server run checks out, including any
# Test-Server-Override lines in the pull request description.
#
#   ```
#   Test-Server-Override: <owner>/<repo>#<number>, https://github.com/<owner>/<repo>/pull/<number>
#   ```
#
# Only lines in the description's last code block count, so examples earlier
# in the description are ignored. A line takes a comma-separated list, and the
# block may have several lines.
#
# Each line runs that pull request's head in place of the repository's
# configured branch, for this run only. A pull request may name any number of
# repositories. Its own repository always runs from its checkout. Explicit
# workflow inputs win over override lines.
#
# Usage:
#   resolve-test-server-refs.sh resolve
#     Writes commons_ref, language_repository, language_ref and
#     language_branches ("<owner>/<repo> <commit> [<base branch>]" lines) to $GITHUB_OUTPUT.
#     Environment:
#       REPOSITORY, SHA        github.repository, github.sha
#       PR_NUMBER, EVENT_BODY  the pull request's number and description, if any
#       HEAD_REF, HEAD_SHA     github.head_ref and the pull request's head commit
#       GITHUB_EVENT_NAME, GITHUB_REF_NAME   set by Actions; a manual run on a pull request's
#                              branch finds that pull request
#       INPUT_COMMONS_REF, INPUT_LANGUAGE_REPOSITORY, INPUT_LANGUAGE_REF
#       GH_TOKEN               reads this repository's pull request
#   resolve-test-server-refs.sh apply
#     Points every server-config.json entry of each repository in
#     LANGUAGE_BRANCHES at its commit. When a line names a base branch that
#     the repository's entries use, only the entries on that branch move; for
#     example, a pull request into main-3.x leaves the servers on main alone.
#     Run from the commons checkout.
set -euo pipefail

COMMONS=aws/aws-crypto-tools-commons

# The branch at the bottom of a stack of pull requests: while an open pull request's head is the base
# branch, take that pull request's base. A pull request into main-3.x stacked on another one then moves
# the servers on main-3.x, like the pull request below it.
root_base() {
  local repo=$1 base=$2 parent i
  for i in 1 2 3 4 5 6 7 8; do
    [ -n "$base" ] || break
    parent=$(gh api "repos/$repo/pulls?state=open&head=${repo%%/*}:$base" --jq '.[0].base.ref // ""' 2>/dev/null || true)
    [ -n "$parent" ] || break
    base=$parent
  done
  printf '%s' "$base"
}

resolve() {
  # The description is fetched fresh because a re-run replays the original
  # event, which carries the description as it was when the run was triggered.
  local body=""
  # A manual run on a pull request's branch uses that pull request's description, as its own runs do.
  if [ -z "${PR_NUMBER:-}" ] && [ "${GITHUB_EVENT_NAME:-}" = workflow_dispatch ] && [ -n "${GITHUB_REF_NAME:-}" ]; then
    PR_NUMBER=$(gh api "repos/$REPOSITORY/pulls?state=open&head=${REPOSITORY%%/*}:$GITHUB_REF_NAME" \
      --jq '.[0].number // ""' 2>/dev/null || true)
    HEAD_REF=${HEAD_REF:-$GITHUB_REF_NAME}
    if [ -n "$PR_NUMBER" ]; then echo "A manual run on the branch of #$PR_NUMBER: reading its Test-Server-Override lines."; fi
  fi
  if [ -n "${PR_NUMBER:-}" ]; then
    if ! body=$(gh api "repos/$REPOSITORY/pulls/$PR_NUMBER" --jq '.body // ""' 2>/dev/null); then
      echo "Could not fetch the description of #$PR_NUMBER; using the triggering event's copy."
      body=${EVENT_BODY:-}
    fi
  fi

  local dep_commons="" branches="" line repo number remote sha items
  # This pull request's own base, at the bottom of its stack.
  local own_base
  own_base=$(root_base "$REPOSITORY" "${GITHUB_BASE_REF:-}")
  # The lines of the last fenced code block.
  body=$(awk '/^[[:space:]]*```/ { if (fenced) { last = block; fenced = 0 } else { block = ""; fenced = 1 } next }
              fenced { block = block $0 "\n" }
              END { printf "%s", last }' <<< "$body")

  local refs=() item
  while IFS= read -r line; do
    line=${line%$'\r'}
    [[ $line =~ ^[[:space:]]*[Tt]est-[Ss]erver-[Oo]verride:(.*)$ ]] || continue
    IFS=, read -ra items <<< "${BASH_REMATCH[1]}"
    for item in "${items[@]}"; do
      item=$(xargs <<< "$item")
      [ -n "$item" ] || continue
      if ! [[ $item =~ ^(https://github\.com/)?([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)(#|/pull/)([0-9]+)$ ]]; then
        echo "::error::Test-Server-Override: '$item' is not <owner>/<repo>#<number> or a pull request URL."
        exit 1
      fi
      refs+=("${BASH_REMATCH[2]} ${BASH_REMATCH[4]}")
    done
  done <<< "$body"

  for item in ${refs[@]+"${refs[@]}"}; do
    read -r repo number <<< "$item"
    remote="https://github.com/$repo.git"
    sha=$(cd "${RUNNER_TEMP:-/tmp}" && git ls-remote "$remote" "refs/pull/$number/head" | cut -f1)
    if [ -z "$sha" ]; then
      echo "::error::Test-Server-Override: $repo#$number has no head commit."
      exit 1
    fi
    # The base branch goes with the commit, so two pull requests into one
    # repository's different branches (main and main-3.x) each move only the
    # servers on their own branch.
    base=$(root_base "$repo" "$(gh api "repos/$repo/pulls/$number" --jq '.base.ref' 2>/dev/null || true)")
    # A pull request into this repository's own base branch is the checkout
    # itself. One into another branch, such as main-3.x from a main pull
    # request, moves the servers on that branch.
    if [ "$repo" = "$REPOSITORY" ] && { [ -z "$base" ] || [ "$base" = "$own_base" ]; }; then
      echo "Test-Server-Override: $repo#$number ignored: $repo runs from this pull request's checkout."
      continue
    fi
    if [ "$repo" = "$COMMONS" ]; then
      echo "Test-Server-Override: $repo#$number -> $sha"
      dep_commons=$sha
      continue
    fi
    # The servers fetch this commit, so a later push to the pull request
    # cannot change what this run's later jobs build.
    echo "Test-Server-Override: $repo#$number -> $sha${base:+ (base $base)}"
    branches+="$repo $sha${base:+ $base}"$'\n'
  done

  # The pull request's own repository runs every server it hosts from the
  # pull request's branch, not only the ones built from the checkout.
  # Its commit is read once here, so every job builds the same commit.
  # The pull request's base branch goes with it, so apply moves only the
  # servers configured on that branch when the repository hosts servers on
  # several branches.
  if [ "$REPOSITORY" != "$COMMONS" ] && [ -n "${HEAD_REF:-}" ]; then
    sha=${HEAD_SHA:-$(cd "${RUNNER_TEMP:-/tmp}" && git ls-remote "https://github.com/$REPOSITORY.git" "refs/heads/$HEAD_REF" | cut -f1)}
    if [ -n "$sha" ]; then
      branches+="$REPOSITORY $sha${own_base:+ $own_base}"$'\n'
    fi
  fi

  local commons_ref language_repository language_ref
  if [ "$REPOSITORY" = "$COMMONS" ]; then
    commons_ref=$SHA
  else
    commons_ref=${dep_commons:-${INPUT_COMMONS_REF:-main}}
    # Every job checks out this commit, so a push to the commons branch during the run changes nothing.
    if ! [[ $commons_ref =~ ^[0-9a-f]{40}$ ]]; then
      sha=$(cd "${RUNNER_TEMP:-/tmp}" && git ls-remote "https://github.com/$COMMONS.git" "refs/heads/$commons_ref" | cut -f1)
      if [ -z "$sha" ]; then
        echo "::error::$COMMONS has no branch $commons_ref."
        exit 1
      fi
      echo "commons $commons_ref -> $sha"
      commons_ref=$sha
    fi
  fi
  language_repository=${INPUT_LANGUAGE_REPOSITORY:-}
  if [ -z "$language_repository" ] && [ "$REPOSITORY" != "$COMMONS" ]; then
    language_repository=$REPOSITORY
  fi
  language_ref=${INPUT_LANGUAGE_REF:-}
  if [ -z "$language_ref" ] && [ "$language_repository" = "$REPOSITORY" ]; then
    language_ref=$SHA
  fi

  {
    echo "commons_ref=$commons_ref"
    echo "language_repository=$language_repository"
    echo "language_ref=$language_ref"
    echo "language_branches<<EOF"
    printf '%s' "$branches"
    echo "EOF"
  } | tee -a "${GITHUB_OUTPUT:-/dev/null}"
}

apply() {
  [ -n "${LANGUAGE_BRANCHES//[[:space:]]/}" ] || return 0
  python3 - "$LANGUAGE_BRANCHES" */test-server/config/server-config.json <<'PY'
import json, re, sys

# "<owner>/<repo> <commit> [<base branch>]" -> [(commit, base branch or None), ...]
branches = {}
for line in sys.argv[1].splitlines():
    parts = line.split()
    if parts:
        branches.setdefault(parts[0], []).append((parts[1], parts[2] if len(parts) > 2 else None))

LOCATIONS = (("libraryRepository", "branch"), ("serverLocation", "ref"))

def repo_of(url):
    return re.sub(r"^(git@github\.com:|https://github\.com/)|\.git$|/$", "", url)

for path in sys.argv[2:]:
    with open(path) as f:
        config = json.load(f)
    entries = config.get("entries", [])
    configured = {}
    for entry in entries:
        for key, field in LOCATIONS:
            location = entry.get(key) or {}
            configured.setdefault(repo_of(location.get("url", "")), set()).add(location.get(field))
    changed = False
    for entry in entries:
        for key, field in LOCATIONS:
            location = entry.get(key) or {}
            repo = repo_of(location.get("url", ""))
            if repo not in branches:
                continue
            # A commit whose base branch the repository's entries use moves only
            # the entries on that branch. A commit with any other base (or none)
            # moves the entries no such commit claims.
            current = location.get(field)
            on_branch = [commit for commit, base in branches[repo] if base == current]
            loose = [commit for commit, base in branches[repo] if base not in configured[repo]]
            if on_branch:
                branch = on_branch[-1]
            elif loose:
                branch = loose[-1]
            else:
                print(f"{path}: {entry['language']} {key}.{field} stays {current}")
                continue
            location[field] = branch
            changed = True
            print(f"{path}: {entry['language']} {key}.{field} -> {branch}")
    if changed:
        with open(path, "w") as f:
            json.dump(config, f, indent=2)
            f.write("\n")
PY
}

case "${1:-}" in
  resolve) resolve ;;
  apply) apply ;;
  *) echo "usage: $0 resolve|apply" >&2; exit 2 ;;
esac
