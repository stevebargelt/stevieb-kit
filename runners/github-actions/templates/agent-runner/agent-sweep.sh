#!/usr/bin/env bash

set -euo pipefail

deps() { "$(dirname "$0")/dependencies.sh" "$@"; }

ready=$(deps read "the open ready-for-agent issues" issue list --repo "$REPO" --state open --label ready-for-agent \
  --limit 200 --json number,labels --jq '.[] | select([(.labels // [])[].name] | index("agent-working") | not) | .number')

failed=""
for n in $ready; do
  blockers=$(deps blocked-by "$n") || { failed+=" #$n"; continue; }
  [[ "$blockers" == */* ]] || continue
  open=$(deps open-blockers "$n") || { failed+=" #$n"; continue; }
  [[ -z "$(awk '!/\(not a repository\)$/' <<<"$open")" ]] || continue
  marker="<!-- agent-sweep: started after $(paste -sd ' ' - <<<"$blockers") -->"
  said=$(deps read "#$n's comments" api "repos/$REPO/issues/$n/comments" --paginate --jq '.[].body') || { failed+=" #$n"; continue; }
  [[ "$said" != *"$marker"* ]] || continue
  echo "#$n: its blockers in other repositories are closed: starting the agent"
  if gh workflow run agent.yml --repo "$REPO" --ref "$DEFAULT_BRANCH" -f issue="$n"; then
    gh issue comment "$n" --repo "$REPO" --body "Its blockers in other repositories are closed: the sweep started the agent on it."$'\n\n'"$marker" >/dev/null \
      || failed+=" #$n"
  else
    failed+=" #$n"
  fi
done
[[ -z "$failed" ]] || { echo "::error::the sweep could not read or start:$failed (the next sweep tries again)"; exit 1; }
