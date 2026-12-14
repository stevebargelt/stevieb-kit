#!/usr/bin/env bash
# dependencies.sh — which issues block an issue, and which issues an issue blocks, for agent.yml's
# gate (agent-gate.sh) and release (agent-release.sh), which call it from beside them.
#
#   .github/agent-runner/dependencies.sh blocked-by <issue>   the issues <issue> is blocked by
#   .github/agent-runner/dependencies.sh blocking <issue>     the open ready-for-agent issues <issue> blocks
#   .github/agent-runner/dependencies.sh open-blockers <issue>  <issue>'s blockers not closed as completed
#
# blocked-by prints one blocker a line, sorted: a number for this repository's issue, owner/name#n
# for another repository's ("Blocked by: other/repo#3", or a blocked-by link across repositories),
# which is read from that repository. blocking prints this repository's issue numbers.
# open-blockers prints each blocker that is not closed as completed, as #n(open) or
# owner/name#n(closed, not_planned), and owner/name#n(unreadable) for one that answers 404 (no
# access, or not found): that one holds the issue too. All read GitHub's issue dependencies and the
# "Blocked by: #n" lines in issue bodies. An empty answer always means "none": a read that fails
# (gh erroring, grep failing) exits 1 and says which read on stderr, so a caller never takes a
# failure for "nothing blocks it". gh is asked 3 times before a read counts as failed, and each try is cut off after
# DEPENDENCIES_READ_TIMEOUT seconds (default 20): a hung read is a failed read.
#
# A 404 from the dependencies API (a GitHub without issue dependencies) counts as no
# dependencies there: the "Blocked by:" lines still count, and the script says so on stderr. The
# issue itself exists (the gate read it first), so the 404 is the API's, not the issue's.
#
# Needs GH_TOKEN and REPO (owner/name). Exits 2 on a usage error. Installed by the Kit's
# runners/github-actions/bin/install-agent-action.

set -euo pipefail

mode="${1:-}" issue="${2:-}"
[[ "$mode" =~ ^(blocked-by|blocking|open-blockers)$ && "$issue" =~ ^[0-9]+$ ]] \
  || { echo "usage: dependencies.sh blocked-by|blocking|open-blockers <issue number>" >&2; exit 2; }
: "${REPO:?REPO (owner/name) is required}"
# Seconds between tries of a failed gh call.
retry_wait="${DEPENDENCIES_RETRY_SECONDS:-5}"
# Seconds one try may take before it is cut off.
read_timeout="${DEPENDENCIES_READ_TIMEOUT:-20}"
# A "Blocked by:" line, case-insensitive, with any punctuation around the words. POSIX classes
# only: BSD grep (macOS runners) has no \W, \w or \b.
BLOCKED_BY='^[^[:alnum:]_]*blocked by[^[:alnum:]_]*:'

err=$(mktemp); trap 'rm -f "$err"' EXIT

# timed <command...>: the command, killed after $read_timeout seconds, saying so in $err. Not
# timeout(1): macOS runners have none.
timed() {
  local pid watcher rc=0
  "$@" & pid=$!
  ( sleep "$read_timeout"; kill -TERM "$pid" 2>/dev/null && echo "timed out after ${read_timeout}s" >&2 ) \
    >/dev/null 2>>"$err" & watcher=$!
  wait "$pid" || rc=$?
  kill "$watcher" 2>/dev/null || true
  wait "$watcher" 2>/dev/null || true
  return "$rc"
}

# gh_read [--404-ok] <what> <gh args...>: gh's output, tried 3 times. Exit 1 on failure, saying
# what failed. With --404-ok, a 404 exits 4 at once and says nothing: the caller decides what it
# means. Without it, a 404 is a failure like any other.
gh_read() {
  local ok404=0 what out try
  [[ "$1" == --404-ok ]] && { ok404=1; shift; }
  what="$1"; shift
  for try in 1 2 3; do
    : > "$err"
    if out=$(timed gh "$@" 2>>"$err"); then printf '%s\n' "$out"; return 0; fi
    (( ok404 )) && grep -q 'HTTP 404' "$err" && return 4
    (( try < 3 )) && sleep "$retry_wait"
  done
  echo "dependencies.sh: could not read $what: $(tr '\n' ' ' < "$err")" >&2
  return 1
}

# native <blocked_by|blocking>: the issue's dependencies in GitHub's API, or none on a 404. A
# dependency in another repository is owner/name#n.
native() {
  local rc=0
  gh_read --404-ok "#$issue's $1 dependencies" api "repos/$REPO/issues/$issue/dependencies/$1" --paginate \
    --jq ".[] | (.repository_url // \"\" | sub(\"^.*/repos/\"; \"\")) as \$r | if \$r == \"\" or (\$r | ascii_downcase) == (\"$REPO\" | ascii_downcase) then \"\(.number)\" else \"\(\$r)#\(.number)\" end" || rc=$?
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

# written <body>: the issues its "Blocked by:" lines name: a number for this repository's
# (#3, or this repository's owner/name#3), owner/name#n for another's.
written() {
  local lines refs ref
  lines=$(match -iE "$BLOCKED_BY" <<<"$1") || return 1
  [[ -n "$lines" ]] || return 0
  refs=$(match -oE '([[:alnum:]_.-]+/[[:alnum:]_.-]+)?#[0-9]+' <<<"$lines") || return 1
  for ref in $refs; do
    if [[ "$ref" == \#* ]]; then echo "${ref#\#}"
    elif [[ "$(tr '[:upper:]' '[:lower:]' <<<"${ref%#*}")" == "$(tr '[:upper:]' '[:lower:]' <<<"$REPO")" ]]; then echo "${ref##*#}"
    else echo "$ref"; fi
  done
}

# blocked_by: the issue's blockers, one a line, sorted, without the issue itself.
blocked_by() {
  local from_api body from_body
  from_api=$(native blocked_by) || return 1
  body=$(gh_read "#$issue's body" api "repos/$REPO/issues/$issue" --jq '.body // ""') || return 1
  from_body=$(written "$body") || return 1
  printf '%s\n' $from_api $from_body | match -vx "$issue" | sort -u | sed '/^$/d'
}

case "$mode" in
  blocked-by)
    blocked_by
    ;;
  open-blockers)
    blockers=$(blocked_by) || exit 1
    for b in $blockers; do
      if [[ "$b" == *#* ]]; then repo=${b%#*} n=${b##*#} name=$b; else repo=$REPO n=$b name="#$b"; fi
      rc=0
      state=$(gh_read --404-ok "$name's state" api "repos/$repo/issues/$n" --jq '"\(.state) \(.state_reason // "none")"') || rc=$?
      if (( rc == 4 )); then echo "$name(unreadable)"; continue; fi
      (( rc == 0 )) || exit 1
      read -r bs reason <<<"$state"
      [[ "$bs" == closed && "$reason" == completed ]] || echo "$name($bs, $reason)"
    done
    ;;
  blocking)
    # Only this repository's: the release starts the agent here.
    from_api=$(native blocking) || exit 1
    from_api=$(match -vF '#' <<<"$from_api") || exit 1
    list=$(gh_read "the open ready-for-agent issues" issue list --repo "$REPO" --state open --label ready-for-agent \
      --limit 200 --json number,body --jq '.[] | "\(.number) \(.body // "" | @base64)"') || exit 1
    from_body=""
    while read -r n b; do
      [[ -n "$n" ]] || continue
      body=$(base64 -d <<<"$b")
      refs=$(written "$body") || exit 1
      [[ $'\n'"$refs"$'\n' == *$'\n'"$issue"$'\n'* ]] && from_body+="$n"$'\n'
    done <<<"$list"
    printf '%s\n' $from_api $from_body | sort -un | sed '/^$/d'
    ;;
esac
