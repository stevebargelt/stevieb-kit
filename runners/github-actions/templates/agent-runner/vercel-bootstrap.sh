#!/usr/bin/env bash
# vercel-bootstrap.sh — the steps of agent-vercel-bootstrap.yml, with GH_TOKEN the owner's
# WORKFLOW_INSTALL_TOKEN, on repository REPO. Each job reads this file from the default branch
# into $RUNNER_TEMP and runs it from there: no checkout and no action. Nothing it reads is
# echoed: gh's error names the call and its HTTP status, never a value; values go by stdin or env.
#
#   vercel-bootstrap.sh read   writes complete=true to GITHUB_OUTPUT when the environment
#                              vercel-preview holds the secret VERCEL_TOKEN and the variables
#                              VERCEL_ORG_ID and VERCEL_PROJECT_ID, else complete=false. Only a
#                              missing environment or a missing name reads as incomplete: a read
#                              that fails (no token, a missing scope) fails, naming the scopes, so
#                              fill never enters the source environment only to be refused
#   vercel-bootstrap.sh fill   from the source environment SOURCE's VERCEL_TOKEN, VERCEL_ORG_ID and
#                              VERCEL_PROJECT_ID: creates vercel-preview if missing and sets only
#                              what it lacks, so a token the owner put there is never replaced
# Installed by the Kit's runners/github-actions/bin/install-agent-action; change the template there.
set -uo pipefail

scopes='WORKFLOW_INSTALL_TOKEN needs Read and write for "Secrets" and "Environments" (and "Administration" to create an environment) on a fine-grained token: edit it at https://github.com/settings/personal-access-tokens'
fail() { echo "::error::$1 ($(head -1 "$RUNNER_TEMP/gh.err")). $scopes"; exit 1; }
need_token() { [[ -n "${GH_TOKEN:-}" ]] || { echo "::error::the WORKFLOW_INSTALL_TOKEN secret is not set. $scopes"; exit 1; }; }
list() { # secret|variable -> the names vercel-preview holds
  gh "$1" list --env vercel-preview --repo "$REPO" --json name -q '.[].name' 2> "$RUNNER_TEMP/gh.err"
}

read_env() {
  need_token
  local complete=false secrets vars
  if gh api "repos/$REPO/environments/vercel-preview" > /dev/null 2> "$RUNNER_TEMP/gh.err"; then
    secrets="$(list secret)" || fail "could not list vercel-preview's secrets"
    vars="$(list variable)" || fail "could not list vercel-preview's variables"
    if grep -qx VERCEL_TOKEN <<<"$secrets" && [[ "$(grep -cxE 'VERCEL_(ORG|PROJECT)_ID' <<<"$vars")" == 2 ]]; then
      complete=true
      echo "vercel-preview holds VERCEL_TOKEN, VERCEL_ORG_ID and VERCEL_PROJECT_ID: nothing to do"
    fi
  else
    grep -q 'HTTP 404' "$RUNNER_TEMP/gh.err" || fail "could not read the environment vercel-preview"
  fi
  echo "complete=$complete" >> "$GITHUB_OUTPUT"
}

fill() {
  set -e
  need_token
  local v secrets vars
  for v in VERCEL_TOKEN VERCEL_ORG_ID VERCEL_PROJECT_ID; do
    [[ -n "${!v:-}" ]] || { echo "::error::the $SOURCE environment has no $v (a secret, or for an ID a variable)"; exit 1; }
  done
  if ! gh api "repos/$REPO/environments/vercel-preview" > /dev/null 2> "$RUNNER_TEMP/gh.err"; then
    grep -q 'HTTP 404' "$RUNNER_TEMP/gh.err" || fail "could not read the environment vercel-preview"
    gh api -X PUT "repos/$REPO/environments/vercel-preview" > /dev/null 2> "$RUNNER_TEMP/gh.err" || fail "could not create the environment vercel-preview"
    echo "vercel-preview: created"
  fi
  secrets="$(list secret)" || fail "could not list vercel-preview's secrets"
  vars="$(list variable)" || fail "could not list vercel-preview's variables"
  if grep -qx VERCEL_TOKEN <<<"$secrets"; then
    echo "secret VERCEL_TOKEN: already set, left as it is"
  else
    printf '%s' "$VERCEL_TOKEN" | gh secret set VERCEL_TOKEN --env vercel-preview --repo "$REPO" > /dev/null 2> "$RUNNER_TEMP/gh.err" || fail "could not set the secret VERCEL_TOKEN"
    echo "secret VERCEL_TOKEN: set from $SOURCE"
  fi
  for v in VERCEL_ORG_ID VERCEL_PROJECT_ID; do
    if grep -qx "$v" <<<"$vars"; then
      echo "variable $v: already set, left as it is"
    else
      gh variable set "$v" --env vercel-preview --repo "$REPO" --body "${!v}" > /dev/null 2> "$RUNNER_TEMP/gh.err" || fail "could not set the variable $v"
      echo "variable $v: set from $SOURCE"
    fi
  done
}

case "${1:-}" in
  read) read_env ;;
  fill) fill ;;
  *) echo "usage: vercel-bootstrap.sh read|fill" >&2; exit 2 ;;
esac
