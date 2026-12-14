#!/usr/bin/env bash
# dependencies.sh — which issues block an issue, and which issues an issue blocks, for agent.yml's
# gate (agent-gate.sh) and release (agent-release.sh), which call it from beside them.
#
#   .github/agent-runner/dependencies.sh blocked-by <issue>   the issues <issue> is blocked by
#   .github/agent-runner/dependencies.sh blocking <issue>     the open ready-for-agent issues <issue> blocks
#
# Prints issue numbers, one a line, sorted. Both read GitHub's issue dependencies and the
# "Blocked by: #n" lines in issue bodies. An empty answer always means "none": a read that fails
# (gh erroring, grep failing) exits 1 and says which read on stderr, so a caller never takes a
# failure for "nothing blocks it". gh is asked 3 times before a read counts as failed.
#
# A 404 from the dependencies API (a GitHub without issue dependencies) counts as no
# dependencies there: the "Blocked by:" lines still count, and the script says so on stderr. The
# issue itself exists (the gate read it first), so the 404 is the API's, not the issue's.
#
# Needs GH_TOKEN and REPO (owner/name). Exits 2 on a usage error. Installed by the Kit's
# runners/github-actions/bin/install-agent-action.

set -euo pipefail

mode="${1:-}" issue="${2:-}"
[[ "$mode" =~ ^(blocked-by|blocking)$ && "$issue" =~ ^[0-9]+$ ]] \
  || { echo "usage: dependencies.sh blocked-by|blocking <issue number>" >&2; exit 2; }
: "${REPO:?REPO (owner/name) is required}"
# Seconds between tries of a failed gh call.
retry_wait="${DEPENDENCIES_RETRY_SECONDS:-5}"
# A "Blocked by:" line, case-insensitive, with any punctuation around the words. POSIX classes
# only: BSD grep (macOS runners) has no \W, \w or \b.
BLOCKED_BY='^[^[:alnum:]_]*blocked by[^[:alnum:]_]*:'

err=$(mktemp); trap 'rm -f "$err"' EXIT

# gh_read [--404-ok] <what> <gh args...>: gh's output, tried 3 times. Exit 1 on failure, saying
# what failed. With --404-ok, a 404 exits 4 at once and says nothing: the caller decides what it
# means. Without it, a 404 is a failure like any other.
gh_read() {
  local ok404=0 what out try
  [[ "$1" == --404-ok ]] && { ok404=1; shift; }
  what="$1"; shift
  for try in 1 2 3; do
    if out=$(gh "$@" 2>"$err"); then printf '%s\n' "$out"; return 0; fi
    (( ok404 )) && grep -q 'HTTP 404' "$err" && return 4
    (( try < 3 )) && sleep "$retry_wait"
  done
  echo "dependencies.sh: could not read $what: $(tr '\n' ' ' < "$err")" >&2
  return 1
}

# native <blocked_by|blocking>: the issue's dependencies in GitHub's API, or none on a 404.
native() {
  local rc=0
  gh_read --404-ok "#$issue's $1 dependencies" api "repos/$REPO/issues/$issue/dependencies/$1" --paginate --jq '.[].number' || rc=$?
  if (( rc == 4 )); then
    echo "dependencies.sh: $REPO has no issue dependencies API (HTTP 404): counting none there, reading only Blocked by lines" >&2
    return 0
  fi
  return "$rc"
}

# match <grep args...>: grep, where no match is not a failure and an error (status 2) is.
match() {
  local rc=0
  grep "$@" || rc=$?
  (( rc <= 1 )) || { echo "dependencies.sh: grep $* failed (status $rc)" >&2; return 1; }
}

# written <body>: the issue numbers its "Blocked by:" lines name.
written() {
  local lines
  lines=$(match -iE "$BLOCKED_BY" <<<"$1") || return 1
  [[ -n "$lines" ]] || return 0
  match -oE '#[0-9]+' <<<"$lines" | tr -d '#'
}

case "$mode" in
  blocked-by)
    from_api=$(native blocked_by)
    body=$(gh_read "#$issue's body" api "repos/$REPO/issues/$issue" --jq '.body // ""') || exit 1
    from_body=$(written "$body")
    printf '%s\n' $from_api $from_body | match -vx "$issue" | sort -un | sed '/^$/d'
    ;;
  blocking)
    from_api=$(native blocking)
    list=$(gh_read "the open ready-for-agent issues" issue list --repo "$REPO" --state open --label ready-for-agent \
      --limit 200 --json number,body --jq '.[] | "\(.number) \(.body // "" | @base64)"') || exit 1
    from_body=""
    while read -r n b; do
      [[ -n "$n" ]] || continue
      body=$(base64 -d <<<"$b")
      refs=$(written "$body")
      [[ $'\n'"$refs"$'\n' == *$'\n'"$issue"$'\n'* ]] && from_body+="$n"$'\n'
    done <<<"$list"
    printf '%s\n' $from_api $from_body | sort -un | sed '/^$/d'
    ;;
esac
