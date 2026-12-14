#!/usr/bin/env bash
# review-hold.sh — the hold rules: whether a clean review may turn on auto-merge. Prints the
# reason auto-merge must wait, or nothing. The decision before the agent (review-start.sh) and
# the check after it (review-enforce.sh) run this same file.
#
#   bash "$RUNNER_TEMP/review-hold.sh"
#   bash "$REVIEW_SCRIPTS/review-hold.sh" plan   the plan job: only the Terraform plans, into
#                                              RUNNER_TEMP/plans, and no holds
#
# Reads PR, REPO, BASE, HEAD_REF, AUTOMERGE, HOLD_PATHS, MACOS_PATHS, TF_ROOTS and
# REVIEW_FIX_LINES, in the merge job TF_PLANS and PLANNED_HEAD (the plan job's plans and the
# commit it planned), and after the review REVIEW_START, SECOND_START, SECOND_OUTCOME and
# SECOND_CLEAN (the second review's "clean" word, which the review job passes on). Writes
# RUNNER_TEMP/owner-steps.md (the owner's steps, verbatim, for the hold comment), rule.txt (the
# rule that decided) and rule-hold.txt (that rule's hold, if any).
#
# agent-review.yml runs the base branch's copy, which review-rules.sh puts in RUNNER_TEMP, so a
# pull request cannot change the script that reviews it. After a reviewer stops, it runs a copy
# read again from GitHub's API into a new folder, so the reviewer cannot change it either. The
# files it compares (the auto-merge rule, each staged workflow and the installed copy it
# replaces), the diff (a pull request too large for `gh pr diff` gets the compare API's) and the
# review's own fixes (holds.py fix-lines --repo) come from GitHub's API too, never from the
# checkout's git, which the reviewer can change. After the reviews it runs in agent-review.yml's
# merge job, on a runner no reviewer ran on (issue #210).
# Installed beside the other runner scripts by the Kit's
# runners/github-actions/bin/install-agent-action; change the template there.
# Tested by the Kit's runners/github-actions/bin/test-holds.

set -euo pipefail
# The folder this copy was read into: its sibling scripts and holds.py are the ones read with it.
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# A grep that finds nothing (status 1) is an answer; one that fails (status 2: a bad
# pattern, a missing file) is not. Never `|| true` where nothing found means nothing to
# hold: a failure would read as nothing to hold, and the change would merge unchecked.
found() { grep "$@" || (( $? == 1 )); }
# The folder of each file in $2 matching the pattern $1, "." for one at the top: the
# Terraform roots it touches. Plain awk, the same under GNU and BSD tools (GNU sed's
# `t; s#…#` is refused by macOS's sed, the Kit's issue #195).
tf_dirs_of() { found -E "$1" <<<"$2" | awk '{ if (!sub(/\/[^\/]*$/, "")) $0 = "."; print }' | sort -u; }
# gh_file <branch> <path> <file>: writes GitHub's copy of the path on that branch to the file.
# Returns 2 when the branch has no such file (404), 1 when it could not be read.
gh_file() {
  local err
  err=$(gh api -H "Accept: application/vnd.github.raw" \
    "repos/$REPO/contents/$(jq -rn --arg p "$2" '$p | split("/") | map(@uri) | join("/")')?ref=$(jq -rn --arg r "refs/heads/$1" '$r | @uri')" \
    2>&1 >"$3") && return 0
  [[ "$err" == *"HTTP 404"* ]] && return 2 || return 1
}
# Terraform: plan each root the pull request changes and read the plan JSON, not the
# author's description of it. A root that cannot plan holds. The providers and the plan
# file stay in RUNNER_TEMP, out of the checkout the reviewer commits from (a plan file
# can hold secrets), and a lock file init wrote is removed again.
# A root is planned when the pull request changes Terraform in it; every root is planned
# when it changes a module (under modules/), which any root may use.
# With TF_PLANS set (the merge job), nothing is planned here: init and plan run the pull
# request's own providers and modules, so they run in the plan job, and this copies only each
# root's plan JSON from TF_PLANS, made on PLANNED_HEAD. A root with no JSON there, or plans made
# on another commit than the head the holds read, holds as a plan that could not run.
plan_roots() {
  local files=$1 tf_dirs modules=false root name out lock now
  rm -rf "$RUNNER_TEMP/plans" "$RUNNER_TEMP/tf"; mkdir -p "$RUNNER_TEMP/plans"
  # Roots that cannot be worked out return 1, and hold: an empty list would plan nothing and hold nothing.
  tf_dirs=$(tf_dirs_of '\.(tf|tfvars|tfvars\.json)$|(^|/)\.terraform\.lock\.hcl$' "$files") || return 1
  tf_file_dirs=$(tf_dirs_of '\.tf$' "$files") || return 1
  grep -qE '(^|/)modules(/|$)' <<<"$tf_dirs" && modules=true
  if [[ -n "${TF_PLANS:-}" ]]; then
    now=$(gh pr view "$PR" --repo "$REPO" --json headRefOid --jq .headRefOid 2>/dev/null) || now=""
  fi
  for root in ${TF_ROOTS:-}; do
    [[ "$modules" == true ]] || grep -qxF "$root" <<<"$tf_dirs" || continue
    name=${root//\//_}; [[ "$root" != . ]] || name=top
    out="$RUNNER_TEMP/plans/$name"; lock="$root/.terraform.lock.hcl"
    if [[ -n "${TF_PLANS:-}" ]]; then
      if [[ -n "$now" && "$now" == "${PLANNED_HEAD:-}" && -f "$TF_PLANS/$name.json" && ! -L "$TF_PLANS/$name.json" ]]; then
        cp "$TF_PLANS/$name.json" "$out.json"
      else : > "$out.failed"; fi
      continue
    fi
    # init may write or rewrite the lock file: it goes back as it was after the plan.
    rm -f "$RUNNER_TEMP/lock.hcl"; [[ ! -e "$lock" ]] || cp "$lock" "$RUNNER_TEMP/lock.hcl"
    tf() { TF_DATA_DIR="$RUNNER_TEMP/tf/$name" terraform -chdir="$root" "$@"; }
    if command -v terraform >/dev/null \
      && tf init -input=false -lock=false >"$out.log" 2>&1 \
      && tf plan -input=false -lock=false -out="$out.tfplan" >>"$out.log" 2>&1 \
      && tf show -json "$out.tfplan" > "$out.json" 2>>"$out.log"; then :
    else rm -f "$out.json"; : > "$out.failed"; fi
    if [[ -e "$RUNNER_TEMP/lock.hcl" ]]; then cp "$RUNNER_TEMP/lock.hcl" "$lock"; else rm -f "$lock"; fi
  done
}
# `review-hold.sh plan` (the plan job): only the plans, into RUNNER_TEMP/plans, and no holds.
if [[ "${1:-}" == plan ]]; then
  plan_files=$(gh api --paginate "repos/$REPO/pulls/$PR/files" --jq '.[].filename')
  plan_roots "$plan_files"
  exit
fi
body=$(gh pr view "$PR" --repo "$REPO" --json body --jq '.body // ""')
# The owner's section holds: what the merge itself needs. "Checks after merge" does not.
# It starts at "🙋 Owner: do this before merging" (or the older "Left undone") and ends at
# the first blank line after its steps, the next heading, a Closes line, a --- rule, the
# generated-by footer or "Checks after merge" (older bodies: "Check by hand").
# Its steps go, verbatim, into the hold comment.
awk 'tolower($0) ~ /^[#* ]*(🙋 *)?(owner: do this before merging|left undone)/ {on=1; sub(/^.*([Mm]erging|[Ll]eft undone)[*: ]*/, ""); print; next}
     on && seen && /^[[:space:]]*$/ {on=0}
     on && /[^[:space:]]/ {seen=1}
     on && (/^#/ || /^---/ || /Generated with/ || /claude\.ai\/code/ || tolower($0) ~ /check by hand|checks? after merge|^(close[sd]?|fix(e[sd])?|resolve[sd]?) #[0-9]/) {on=0} on' <<<"$body" \
  | found -viE '^[^[:alnum:]_]*(nothing|none)([^[:alnum:]_]|$)' | sed -e '/./,$!d' | sed -e ':a' -e '/^\n*$/{$d;N;ba' -e '}' > "$RUNNER_TEMP/owner-steps.md" \
  || { echo "its owner steps could not be read"; exit 0; }
# Which rule decides (.github/agent-runner/automerge-rule.sh): the old AGENT_AUTOMERGE until
# the app's Verification setup (its verify skill's Doctor) first passes here, then that setup.
# Its first line names the rule, for the summary; its second is the hold, if any. It runs the
# base branch's copy, so a pull request cannot rewrite or delete the rule that decides its own
# merge (ADR 0006). A base with no copy yet (a 404) keeps the old rule; a copy GitHub could
# not serve (a 500, a rate limit) holds, or a failed read would fall back to the old rule.
rule=$(mktemp "$RUNNER_TEMP/automerge-rule.XXXXXX")
rc=0; gh_file "$BASE" .github/agent-runner/automerge-rule.sh "$rule" || rc=$?
if (( rc == 0 )); then
  decided=$(bash "$rule")
elif (( rc == 2 )); then
  decided="old rule: $BASE has no .github/agent-runner/automerge-rule.sh"$'\n'
  [[ "$AUTOMERGE" == true ]] || decided+="this repository has not opted in to auto-merge"
else
  decided="unknown: $BASE's .github/agent-runner/automerge-rule.sh could not be read"$'\n'
  decided+="$BASE's auto-merge rule could not be read, so it is not known whether it may merge"
fi
sed -n 1p <<<"$decided" > "$RUNNER_TEMP/rule.txt"
automerge_hold=$(sed -n 2p <<<"$decided")
printf '%s\n' "$automerge_hold" > "$RUNNER_TEMP/rule-hold.txt"
[[ -z "$automerge_hold" ]] || { echo "$automerge_hold"; exit 0; }
# A staged workflow's own step ("Read the staged workflow in the diff, then merge.") is no
# owner step: the staged-workflow policy below reads the workflow in the owner's place. Only a
# line that is that step alone (a list marker, the sentence) is dropped, never one that adds to it.
found -viE '^[[:space:]]*([0-9]+[.)]|[-*])?[[:space:]]*read the staged workflow in the diff, then merge\.?[[:space:]]*$' "$RUNNER_TEMP/owner-steps.md" > "$RUNNER_TEMP/other-steps.md" \
  || { echo "its owner steps could not be read"; exit 0; }
! grep -qE '[[:alnum:]_]' "$RUNNER_TEMP/other-steps.md" || { echo "the pull request has steps for the owner"; exit 0; }
! grep -qiE '^\**door:?\**:?[[:space:]]*`?one-way' <<<"$body" || { echo "its Merge Danger says one-way door"; exit 0; }
# Every file, paged (GitHub lists up to 3000): `gh pr view --json files` stops at 100, and
# a large pull request's iOS or held files past that would get through.
files=$(gh api --paginate "repos/$REPO/pulls/$PR/files" --jq '.[].filename')
# All of grep's output is read (no head): head closing early would kill grep with SIGPIPE.
held=$(found -E "$HOLD_PATHS" <<<"$files" | awk 'NR <= 5') \
  || { echo "its held paths could not be checked, so nothing checked what it changes"; exit 0; }
[[ -z "$held" ]] || { echo "it changes $(echo "$held" | paste -sd, - | sed 's/,/, /g')"; exit 0; }
# Staged workflows (the Kit's issue #139): the policy (holds.py staged-workflow, from the base
# branch) stands in for the owner's read. Each staged file on the branch is read against the
# copy it replaces on the base branch: no new secret, no wider permissions, no risky trigger,
# every action pinned, no agent workflow. A file it cannot read holds.
staged=$(found -E '^\.github/staged-workflows/' <<<"$files")
if [[ -n "$staged" ]]; then
  policy=""
  while IFS= read -r f; do
    name=${f##*/}
    # A staged file the branch deleted installs nothing: GitHub has no such file on the branch.
    rc=0; gh_file "$HEAD_REF" "$f" "$RUNNER_TEMP/staged.yml" || rc=$?
    (( rc != 2 )) || continue
    (( rc == 0 )) || { policy+="its staged workflows could not be read, so the policy could not decide"$'\n'; break; }
    if [[ ! "$name" =~ \.ya?ml$ ]]; then policy+="it stages $f, which is not a workflow file"$'\n'; continue; fi
    installed=$RUNNER_TEMP/installed.yml; rc=0; gh_file "$BASE" ".github/workflows/$name" "$installed" || rc=$?
    (( rc != 2 )) || installed=""
    (( rc == 0 || rc == 2 )) || { policy+="its staged workflows could not be read, so the policy could not decide"$'\n'; break; }
    policy+=$(python3 "$here/holds.py" staged-workflow --name "$name" --staged "$RUNNER_TEMP/staged.yml" --installed "$installed" 2>/dev/null \
      || echo "the staged-workflow policy could not run on $name")$'\n'
  done <<<"$staged"
  policy=$(found . <<<"$policy" | awk 'NR <= 3' | paste -sd ';' - | sed 's/;/; /g') \
    || { echo "the staged-workflow policy's findings could not be read"; exit 0; }
  [[ -z "$policy" ]] || { echo "$policy"; exit 0; }
fi
# iOS is proven on a simulator, not best-effort: a change to iOS source (MACOS_PATHS, by pick's
# filter) needs a passing iOS verify line in the Evidence, `verify: iOS <screen>: passed, ...`,
# which the macOS reviewer writes. `verify: not run` is not one. The status is the word right
# after the screen, so a passing line's evidence may say "failed" ("shows 2 failed attempts").
# Only the Evidence section counts, and a screen is a name, not the format's `<screen>`: a
# Summary that quotes the format proves nothing. A `#` line inside a fenced block (a shell
# comment in pasted output) is not a heading, so it does not end the section, and nor does a
# sub-heading inside it (`### iOS` under `## Evidence`): only one at its level or above.
# A heading is `#`s then a space: a line such as `#85 fixed it` is text, not a heading.
evidence=$(awk '/^[[:space:]]*(```|~~~)/ {fence = !fence} h = (!fence && /^#+([[:space:]]|$)/) {match($0, /^#+/); d = RLENGTH}
                h && tolower($0) ~ /^#+[[:space:]]*evidence/ {on=1; level=d; next}
                h && d <= level {on=0} on' <<<"$body")
# The iOS files are read in full (no -q, no head): under pipefail, an early exit would kill the
# grep before it with SIGPIPE. A grep that fails (an unreadable MACOS_PATHS) holds: read as "no
# iOS change", an unverified one would merge.
ios_files=""
if [[ -n "${MACOS_PATHS:-}" ]]; then
  ios_files=$(found -E "$MACOS_PATHS" <<<"$files" | found -vE '\.(ya?ml|json|md)$') \
    || { echo "its iOS paths could not be checked, so nothing checked it was verified on a simulator"; exit 0; }
fi
if [[ -n "$ios_files" ]] \
  && ! grep -qiE '^[-*>.0-9[:space:]]*`?verify:\**[[:space:]]*iOS[[:space:]]+[^:<]+:[[:space:]]*\**passed([^A-Za-z]|$)' <<<"$evidence"; then
  echo "iOS change not verified on a simulator"; exit 0
fi
# What the diff itself does (holds.py, from the base branch): destructive migrations,
# Terraform plans that destroy or replace stateful resources, loosened checks.
if ! gh pr diff "$PR" --repo "$REPO" > "$RUNNER_TEMP/pr.diff" 2>/dev/null; then
  # Too large for `gh pr diff`: the compare API's diff of the same branches. Never the checkout's
  # git, which a reviewer can change; and after the reviews there is no checkout to read.
  gh api -H "Accept: application/vnd.github.diff" \
    "repos/$REPO/compare/$(jq -rn --arg b "$BASE" --arg h "$HEAD_REF" '"\($b | @uri)...\($h | @uri)"')" > "$RUNNER_TEMP/pr.diff" 2>/dev/null \
    || { echo "its diff could not be read, so nothing checked it"; exit 0; }
fi
no_roots="its Terraform roots could not be worked out, so nothing planned what it changes"
plan_roots "$files" || { echo "$no_roots"; exit 0; }
# Terraform in a folder that is neither a root the installer found (a root added since)
# nor a module is never planned, so it holds as a plan that could not run. So does a
# module change in an app with no root to plan it.
while IFS= read -r d; do
  [[ -n "$d" ]] || continue
  if [[ "$d" =~ (^|/)modules(/|$) ]]; then [[ -n "${TF_ROOTS// /}" ]] && continue
  else grep -qxF "$d" <<<"$(tr ' ' '\n' <<<"${TF_ROOTS:-}")" && continue; fi
  : > "$RUNNER_TEMP/plans/${d//\//_}.failed"
done <<<"$tf_file_dirs"
reason=$(python3 "$here/holds.py" check --diff "$RUNNER_TEMP/pr.diff" --plans "$RUNNER_TEMP/plans" | awk 'NR <= 3' | paste -sd ';' - | sed 's/;/; /g') \
  || { echo "its hold rules could not run"; exit 0; }
[[ -z "$reason" ]] || { echo "$reason"; exit 0; }
# The review's large fixes merge only when their second review passed. That review's own
# fixes have no third review: over the limit, they wait for the owner.
if [[ -n "${SECOND_START:-}" && "${SECOND_OUTCOME:-success}" != success ]]; then
  echo "the second review of the review's own fixes did not finish ($SECOND_OUTCOME)"; exit 0
fi
# A second review that found what it could not fix does not write its "clean" file, and
# says why in a comment: that waits for the owner too, or the pull request would sit with neither.
if [[ -n "${SECOND_START:-}" && "${SECOND_CLEAN:-}" != clean ]]; then
  echo "the second review of the review's own fixes did not find them clean (its comment says why)"; exit 0
fi
# The fixes are measured from GitHub's copy of the branch (holds.py fix-lines --repo): a head or
# commit GitHub cannot serve holds, since the fixes' size is unknown.
if [[ -n "${SECOND_START:-}${REVIEW_START:-}" ]]; then
  head=$(gh pr view "$PR" --repo "$REPO" --json headRefOid --jq .headRefOid 2>/dev/null) || head=""
  from=${SECOND_START:-$REVIEW_START}
  if [[ -z "$head" ]] || ! fixed=$(python3 "$here/holds.py" fix-lines --repo "$REPO" "$from" "$head" 2>/dev/null); then
    echo "the review's own fixes could not be read, so nothing measured them"
  elif [[ -n "${SECOND_START:-}" ]]; then
    (( fixed <= REVIEW_FIX_LINES )) || echo "the second review's own fixes changed $fixed lines of code (over $REVIEW_FIX_LINES), and nothing reviewed them"
  else
    # No second review started (the first review failed or timed out after pushing, or
    # the fixes step did not finish): large fixes nobody reviewed wait for the owner.
    (( fixed <= REVIEW_FIX_LINES )) || echo "the first review's own fixes changed $fixed lines of code (over $REVIEW_FIX_LINES), and no second review ran"
  fi
fi
