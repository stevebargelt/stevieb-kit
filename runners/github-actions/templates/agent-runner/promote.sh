#!/usr/bin/env bash
# promote.sh — the steps of agent-promote.yml around promote.py. next and tell run from a checkout
# of main and call promote.py from this script's own folder; the prove, approve and promote jobs
# read this file from the default branch into $RUNNER_TEMP and run it from there.
#
#   promote.sh prove   records dev-proven on SHA from the dev deploy run that started this one
#                      (RUN_ID, HEAD_BRANCH, CONCLUSION, linking RUN_URL), when it ran on BRANCH and
#                      the commit's dev-proven is not yet success or failure
#   promote.sh approve the owner's approve on issue ISSUE (body BODY): records promotion-approved
#                      on the commit its <!-- promotion-hold: <sha> --> names and closes the issue;
#                      fails when it names none
#   promote.sh prod    runs the prod environment's PROMOTE_COMMAND (SHA and PROMOTE_SECRET set);
#                      fails when there is none
#   promote.sh promoted records prod-promoted on SHA, linking RUN_URL
#   promote.sh next    writes promote.py state to $RUNNER_TEMP/state.json, decides from it, prints
#                      the decision and writes action=, sha= (the commit to promote, or the
#                      offending one) and decision= (the JSON) to GITHUB_OUTPUT
#   promote.sh tell    files the decision's issue (promote.py tell DECISION) with GH_TOKEN, the
#                      owner's WORKFLOW_INSTALL_TOKEN; fails when it is not set
# Installed by the Kit's runners/github-actions/bin/install-agent-action; change the template there.
set -euo pipefail

p="$(dirname "$0")/promote.py"

prove() {
  local decided state desc ran
  [[ "$HEAD_BRANCH" == "$BRANCH" ]] || { echo "the deploy ran on $HEAD_BRANCH, not $BRANCH: nothing to prove"; exit 0; }
  decided=$(gh api "repos/$GITHUB_REPOSITORY/commits/$SHA/statuses?per_page=100" \
    -q '[.[] | select(.context == "dev-proven")][0].state // ""')
  if [[ "$decided" == success || "$decided" == failure ]]; then echo "$SHA is already dev-proven $decided"; exit 0; fi
  case "$CONCLUSION" in
    success)
      ran=$(gh run view "$RUN_ID" -R "$GITHUB_REPOSITORY" --json jobs --jq '
        [.jobs[] | select(.name | test("accept|verif|smoke|test|e2e"; "i"))] as $e
        | (if ($e | length) > 0 then $e else .jobs end)
        | map(select(.conclusion != "skipped")) | length')
      (( ran > 0 )) || { echo "the deploy of $SHA skipped its proof: nothing to prove"; exit 0; }
      state=success; desc="The dev deploy passed" ;;
    failure) state=failure; desc="The dev deploy failed" ;;
    *) echo "the deploy of $SHA ended $CONCLUSION: nothing to prove"; exit 0 ;;
  esac
  gh api "repos/$GITHUB_REPOSITORY/statuses/$SHA" -f state="$state" -f context=dev-proven \
    -f description="$desc" -f target_url="$RUN_URL" >/dev/null
  echo "dev-proven $state: $desc"
}

approve() {
  local sha
  sha="$(sed -nE 's/.*<!-- promotion-hold: ([0-9a-f]{40}) -->.*/\1/p' <<<"$BODY" | head -1)"
  [[ -n "$sha" ]] || { echo "::error::issue #$ISSUE names no commit"; exit 1; }
  gh api "repos/$GITHUB_REPOSITORY/statuses/$sha" -f state=success -f context=promotion-approved \
    -f description="The owner approved promoting this one-way door (#$ISSUE)" >/dev/null
  gh issue close "$ISSUE" -R "$GITHUB_REPOSITORY" --reason completed --comment "Approved: promotion goes on."
}

prod() {
  [[ -n "$PROMOTE_COMMAND" ]] || { echo "::error::the prod environment has no PROMOTE_COMMAND variable"; exit 1; }
  bash -c "$PROMOTE_COMMAND"
}

promoted() {
  gh api "repos/$GITHUB_REPOSITORY/statuses/$SHA" -f state=success -f context=prod-promoted \
    -f target_url="$RUN_URL" -f description="Promoted to prod" >/dev/null
}

next() {
  local d
  python3 "$p" state > "$RUNNER_TEMP/state.json"
  d="$(python3 "$p" decide < "$RUNNER_TEMP/state.json")"
  echo "$d"
  echo "action=$(jq -r .action <<<"$d")" >> "$GITHUB_OUTPUT"
  echo "sha=$(jq -r '.sha // .offending // ""' <<<"$d")" >> "$GITHUB_OUTPUT"
  echo "decision=$(jq -c . <<<"$d")" >> "$GITHUB_OUTPUT"
}

tell() {
  [[ -n "${GH_TOKEN:-}" ]] || { echo "::error::the WORKFLOW_INSTALL_TOKEN secret is not set"; exit 1; }
  python3 "$p" tell "$DECISION"
}

case "${1:-}" in
  prove|approve|prod|promoted|next|tell) "$1" ;;
  *) echo "usage: promote.sh prove|approve|prod|promoted|next|tell" >&2; exit 2 ;;
esac
