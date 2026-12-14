#!/usr/bin/env bash
# review-hold.sh — the hold rules: whether a clean review may turn on auto-merge. Prints the
# reason auto-merge must wait, or nothing. The decision before the agent (review-start.sh) and
# the check after it (review-enforce.sh) run this same file.
#
#   bash "$RUNNER_TEMP/review-hold.sh"
#
# Reads PR, REPO, BASE, HEAD_REF, AUTOMERGE, HOLD_PATHS, MACOS_PATHS, TF_ROOTS and
# REVIEW_FIX_LINES, and after the review REVIEW_START, SECOND_START and SECOND_OUTCOME. Writes
# RUNNER_TEMP/owner-steps.md (the owner's steps, verbatim, for the hold comment), rule.txt (the
# rule that decided), rule-hold.txt (that rule's hold, if any) and hold-label (needs-session, when
# the only hold is .claude/ steps for a session agent; absent for any other hold, needs-owner).
#
# agent-review.yml runs the base branch's copy, which review-rules.sh puts in RUNNER_TEMP, so a
# pull request cannot change the script that reviews it. After a reviewer stops, it runs a copy
# read again into a new folder, so the reviewer cannot rewrite it in RUNNER_TEMP. (The read uses
# the checkout's git, which the reviewer could also change: issue #203.)
# Installed beside the other runner scripts by the Kit's
# runners/github-actions/bin/install-agent-action; change the template there.
# Tested by the Kit's runners/github-actions/bin/test-holds.

set -euo pipefail
# The folder this copy was read into: its sibling scripts and holds.py are the ones read with it.
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# The label a hold gets: needs-owner, unless the end of this script writes another.
rm -f "$RUNNER_TEMP/hold-label"
body=$(gh pr view "$PR" --repo "$REPO" --json body --jq '.body // ""')
# The owner's section holds: what the merge itself needs. "Checks after merge" does not.
# It starts at "🙋 Owner: do this before merging" (or the older "Left undone") and ends at
# the first blank line after its steps, the next heading, a Closes line, a --- rule, the
# generated-by footer or "Checks after merge" (older bodies: "Check by hand").
# Its steps go, verbatim, into the hold comment. Inside a fenced block (a diff for a session
# agent to apply), a blank line, a `---` or a `#` line is part of the step, not its end, and it
# is kept whole: only outside a fence is a "Nothing"/"None" line dropped.
# A fence closes only on a line of its own marker, as long or longer, and nothing else (as in
# Markdown): a diff of a Markdown file uses a longer fence (````diff), so a ``` context line in
# it does not end the block.
# shellcheck disable=SC2016 # awk source: its backticks are fence markers, not expansions.
fences='function fence_open(l) { if (!match(l, /^[[:space:]]*(```+|~~~+)/)) return ""; l = substr(l, RSTART, RLENGTH); sub(/^[[:space:]]+/, "", l); return l }
        function fence_close(l, mark) { gsub(/^[[:space:]]+|[[:space:]]+$/, "", l)
          return length(l) >= length(mark) && (substr(mark, 1, 1) == "`" ? l ~ /^`+$/ : l ~ /^~+$/) }'
awk "$fences"'
     function out(l) { if (tolower(l) !~ /^[^[:alnum:]_]*(nothing|none)([^[:alnum:]_]|$)/) print l }
     tolower($0) ~ /^[#* ]*(🙋 *)?(owner: do this before merging|left undone)/ {on=1; sub(/^.*([Mm]erging|[Ll]eft undone)[*: ]*/, ""); out($0); next}
     on && mark != "" && fence_close($0, mark) {mark=""; print; next}
     on && mark == "" && (m = fence_open($0)) != "" {mark=m; seen=1; print; next}
     on && mark != "" {print; next}
     on && seen && /^[[:space:]]*$/ {on=0}
     on && /[^[:space:]]/ {seen=1}
     on && (/^#/ || /^---/ || /Generated with/ || /claude\.ai\/code/ || tolower($0) ~ /check by hand|checks? after merge|^(close[sd]?|fix(e[sd])?|resolve[sd]?) #[0-9]/) {on=0} on {out($0)}' <<<"$body" \
  | sed -e '/./,$!d' | sed -e ':a' -e '/^\n*$/{$d;N;ba' -e '}' > "$RUNNER_TEMP/owner-steps.md" || true
# Which rule decides (.github/agent-runner/automerge-rule.sh): the old AGENT_AUTOMERGE until
# the app's Verification setup (its verify skill's Doctor) first passes here, then that setup.
# Its first line names the rule, for the summary; its second is the hold, if any. It runs the
# base branch's copy, so a pull request cannot rewrite or delete the rule that decides its own
# merge (ADR 0006). A base with no copy yet keeps the old rule.
rule=$(mktemp "$RUNNER_TEMP/automerge-rule.XXXXXX")
if git show "refs/remotes/origin/$BASE:.github/agent-runner/automerge-rule.sh" > "$rule" 2>/dev/null; then
  decided=$(bash "$rule")
else
  decided="old rule: $BASE has no .github/agent-runner/automerge-rule.sh"$'\n'
  [[ "$AUTOMERGE" == true ]] || decided+="this repository has not opted in to auto-merge"
fi
sed -n 1p <<<"$decided" > "$RUNNER_TEMP/rule.txt"
automerge_hold=$(sed -n 2p <<<"$decided")
printf '%s\n' "$automerge_hold" > "$RUNNER_TEMP/rule-hold.txt"
[[ -z "$automerge_hold" ]] || { echo "$automerge_hold"; exit 0; }
# A staged workflow's own step ("Read the staged workflow in the diff, then merge.") is no
# owner step: the staged-workflow policy below reads the workflow in the owner's place. Only a
# line that is that step alone (a list marker, the sentence) is dropped, never one that adds to it.
grep -viE '^[[:space:]]*([0-9]+[.)]|[-*])?[[:space:]]*read the staged workflow in the diff, then merge\.?[[:space:]]*$' "$RUNNER_TEMP/owner-steps.md" > "$RUNNER_TEMP/other-steps.md" || true
# Steps that are all .claude/ edits (the Kit's issue #139) need no owner: the runner may not
# write .claude/, so a session agent applies them, and the pull request waits for one with
# needs-session (written to hold-label; any other hold is needs-owner). They are .claude/
# edits when there is at least one fenced block, every fenced block is a `diff` (or `patch`)
# whose file headers (---, +++, diff --git, rename/copy) all name .claude/ (or /dev/null), with
# no `..` that climbs out of it, and every line outside the fences is one of exactly two kinds:
# "Apply this diff to `.claude/<file>`:" (a list marker and "(the runner may not write
# `.claude/`)" allowed), or "Why not automated: the runner may not write `.claude/`." A line
# that only names .claude/ while asking for something else (a secret, a command) is the
# owner's, as is any other fence (a script, a command) or a file outside .claude/. This hold
# is decided last: any other hold below comes first, and is the owner's.
session=""
if grep -qE '\w' "$RUNNER_TEMP/other-steps.md"; then
  if awk "$fences"'
          mark != "" && fence_close($0, mark) {mark=""; next}
          mark == "" && (m = fence_open($0)) != "" {if ($0 !~ /^[[:space:]]*(```+|~~~+)[[:space:]]*(diff|patch)[[:space:]]*$/) bad=1; mark=m; next}
          {fence = mark != ""}
          fence && /^[[:space:]]*(\+\+\+ |--- |rename |copy |diff )/ && /[[:space:]\/]\.\.(\/|[[:space:]]|$)/ {bad=1}
          fence && /^[[:space:]]*(\+\+\+|---) / {if ($0 !~ /^[[:space:]]*(\+\+\+|---) (([ab]\/)?\.claude\/|\/dev\/null)/) bad=1; if ($0 ~ /^[[:space:]]*\+\+\+ /) files++; next}
          fence && /^[[:space:]]*(rename|copy) (from|to) / {if ($0 !~ /^[[:space:]]*(rename|copy) (from|to) \.claude\//) bad=1; next}
          fence && /^[[:space:]]*diff / {if ($0 !~ /^[[:space:]]*diff --git a\/\.claude\/[^ ]* b\/\.claude\/[^ ]*[[:space:]]*$/) bad=1; next}
          fence || !/[^[:space:]]/ {next}
          {l = tolower($0)}
          l ~ /^[[:space:]]*([0-9]+[.)]|[-*])?[[:space:]]*apply this (diff|patch) to `?\.claude\/[^[:space:]`]+`?( \(the runner (cannot|may not) write `?\.claude\/`?\))?[[:space:]]*:?[[:space:]]*$/ {next}
          l ~ /^[[:space:]]*([0-9]+[.)]|[-*])?[[:space:]]*\**why not automated:?\**:?[[:space:]]*the runner (cannot|may not) write `?\.claude\/`?\.?[[:space:]]*$/ {next}
          {bad=1}
          END {exit bad || mark != "" || !files}' "$RUNNER_TEMP/other-steps.md"; then
    session="its owner steps are .claude/ edits, for a session agent to apply"
  else
    echo "the pull request has steps for the owner"; exit 0
  fi
fi
! grep -qiE '^\**door:?\**:?[[:space:]]*`?one-way' <<<"$body" || { echo "its Merge Danger says one-way door"; exit 0; }
# Every file, paged (GitHub lists up to 3000): `gh pr view --json files` stops at 100, and
# a large pull request's iOS or held files past that would get through.
files=$(gh api --paginate "repos/$REPO/pulls/$PR/files" --jq '.[].filename')
held=$(grep -E "$HOLD_PATHS" <<<"$files" | head -5 || true)
[[ -z "$held" ]] || { echo "it changes $(echo "$held" | paste -sd, - | sed 's/,/, /g')"; exit 0; }
# Staged workflows (the Kit's issue #139): the policy (holds.py staged-workflow, from the base
# branch) stands in for the owner's read. Each staged file on the branch is read against the
# copy it replaces on the base branch: no new secret, no wider permissions, no risky trigger,
# every action pinned, no agent workflow. A file it cannot read holds.
staged=$(grep -E '^\.github/staged-workflows/' <<<"$files" || true)
if [[ -n "$staged" ]]; then
  git fetch -q origin "+refs/heads/$BASE:refs/remotes/origin/$BASE" "+refs/heads/$HEAD_REF:refs/remotes/origin/$HEAD_REF" 2>/dev/null || { echo "its staged workflows could not be read, so the policy could not decide"; exit 0; }
  policy=""
  while IFS= read -r f; do
    name=${f##*/}
    # A staged file the branch deleted installs nothing.
    git cat-file -e "refs/remotes/origin/$HEAD_REF:$f" 2>/dev/null || continue
    if [[ ! "$name" =~ \.ya?ml$ ]]; then policy+="it stages $f, which is not a workflow file"$'\n'; continue; fi
    git show "refs/remotes/origin/$HEAD_REF:$f" > "$RUNNER_TEMP/staged.yml"
    installed=""
    if git show "refs/remotes/origin/$BASE:.github/workflows/$name" > "$RUNNER_TEMP/installed.yml" 2>/dev/null; then installed="$RUNNER_TEMP/installed.yml"; fi
    policy+=$(python3 "$here/holds.py" staged-workflow --name "$name" --staged "$RUNNER_TEMP/staged.yml" --installed "$installed" 2>/dev/null \
      || echo "the staged-workflow policy could not run on $name")$'\n'
  done <<<"$staged"
  policy=$(grep . <<<"$policy" | head -3 | paste -sd ';' - | sed 's/;/; /g' || true)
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
# The last grep reads all its input (no -q): under pipefail, an early exit would kill the grep
# before it with SIGPIPE on a long file list, fail the test and let the change through.
if [[ -n "${MACOS_PATHS:-}" ]] && grep -E "$MACOS_PATHS" <<<"$files" | grep -vE '\.(ya?ml|json|md)$' >/dev/null \
  && ! grep -qiE '^[-*>.0-9[:space:]]*`?verify:\**[[:space:]]*iOS[[:space:]]+[^:<]+:[[:space:]]*\**passed([^A-Za-z]|$)' <<<"$evidence"; then
  echo "iOS change not verified on a simulator"; exit 0
fi
# What the diff itself does (holds.py, from the base branch): destructive migrations,
# Terraform plans that destroy or replace stateful resources, loosened checks.
if ! gh pr diff "$PR" --repo "$REPO" > "$RUNNER_TEMP/pr.diff" 2>/dev/null; then
  # Too large for the API: the same diff from git.
  git fetch -q origin "+refs/heads/$BASE:refs/remotes/origin/$BASE" "+refs/heads/$HEAD_REF:refs/remotes/origin/$HEAD_REF" 2>/dev/null \
    && git diff "refs/remotes/origin/$BASE...refs/remotes/origin/$HEAD_REF" > "$RUNNER_TEMP/pr.diff" \
    || { echo "its diff could not be read, so nothing checked it"; exit 0; }
fi
# Terraform: plan each root the pull request changes and read the plan JSON, not the
# author's description of it. A root that cannot plan holds. The providers and the plan
# file stay in RUNNER_TEMP, out of the checkout the reviewer commits from (a plan file
# can hold secrets), and a lock file init wrote is removed again.
# A root is planned when the pull request changes Terraform in it; every root is planned
# when it changes a module (under modules/), which any root may use.
rm -rf "$RUNNER_TEMP/plans" "$RUNNER_TEMP/tf"; mkdir -p "$RUNNER_TEMP/plans"
tf_dirs=$(grep -E '\.(tf|tfvars|tfvars\.json)$|(^|/)\.terraform\.lock\.hcl$' <<<"$files" \
  | sed -E 's#/[^/]*$##; t; s#.*#.#' | sort -u || true)
modules=false; grep -qE '(^|/)modules(/|$)' <<<"$tf_dirs" && modules=true
for root in ${TF_ROOTS:-}; do
  [[ "$modules" == true ]] || grep -qxF "$root" <<<"$tf_dirs" || continue
  name=${root//\//_}; [[ "$root" != . ]] || name=top
  out="$RUNNER_TEMP/plans/$name"; lock="$root/.terraform.lock.hcl"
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
# Terraform in a folder that is neither a root the installer found (a root added since)
# nor a module is never planned, so it holds as a plan that could not run. So does a
# module change in an app with no root to plan it.
while IFS= read -r d; do
  [[ -n "$d" ]] || continue
  if [[ "$d" =~ (^|/)modules(/|$) ]]; then [[ -n "${TF_ROOTS// /}" ]] && continue
  else grep -qxF "$d" <<<"$(tr ' ' '\n' <<<"${TF_ROOTS:-}")" && continue; fi
  : > "$RUNNER_TEMP/plans/${d//\//_}.failed"
done < <(grep -E '\.tf$' <<<"$files" | sed -E 's#/[^/]*$##; t; s#.*#.#' | sort -u || true)
reason=$(python3 "$here/holds.py" check --diff "$RUNNER_TEMP/pr.diff" --plans "$RUNNER_TEMP/plans" | head -3 | paste -sd ';' - | sed 's/;/; /g') \
  || { echo "its hold rules could not run"; exit 0; }
[[ -z "$reason" ]] || { echo "$reason"; exit 0; }
# The review's large fixes merge only when their second review passed. That review's own
# fixes have no third review: over the limit, they wait for the owner.
if [[ -n "${SECOND_START:-}" && "${SECOND_OUTCOME:-success}" != success ]]; then
  echo "the second review of the review's own fixes did not finish ($SECOND_OUTCOME)"; exit 0
fi
# A second review that found what it could not fix does not write its "clean" file, and says
# why in a comment: that waits for the owner too, or the pull request would sit with neither.
if [[ -n "${SECOND_START:-}" && "$(cat "$RUNNER_TEMP/second-review-clean" 2>/dev/null || true)" != clean ]]; then
  echo "the second review of the review's own fixes did not find them clean (its comment says why)"; exit 0
fi
if [[ -n "${SECOND_START:-}" ]] && git fetch -q origin "$HEAD_REF" 2>/dev/null; then
  fixed=$(python3 "$here/holds.py" fix-lines "$SECOND_START" FETCH_HEAD)
  (( fixed <= REVIEW_FIX_LINES )) || { echo "the second review's own fixes changed $fixed lines of code (over $REVIEW_FIX_LINES), and nothing reviewed them"; exit 0; }
elif [[ -n "${REVIEW_START:-}" ]] && git fetch -q origin "$HEAD_REF" 2>/dev/null; then
  # No second review started (the first review failed or timed out after pushing, or
  # the fixes step did not finish): large fixes nobody reviewed wait for the owner.
  fixed=$(python3 "$here/holds.py" fix-lines "$REVIEW_START" FETCH_HEAD)
  (( fixed <= REVIEW_FIX_LINES )) || { echo "the first review's own fixes changed $fixed lines of code (over $REVIEW_FIX_LINES), and no second review ran"; exit 0; }
fi
# Nothing else holds: .claude/ steps wait for a session agent, not the owner.
if [[ -n "$session" ]]; then echo needs-session > "$RUNNER_TEMP/hold-label"; echo "$session"; fi
