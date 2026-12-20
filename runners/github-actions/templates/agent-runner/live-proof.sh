#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
CONTEXT=ios-live-proof

status() {
  gh api -X POST "repos/$REPO/statuses/$1" -f state="$2" -f context="$CONTEXT" -f description="$3" \
    -f target_url="$RUN_URL" > /dev/null
}

out() { printf '%s\n' "$@" >> "$GITHUB_OUTPUT"; }

say() { echo "$1" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"; }

app_script() {
  [[ "$1" =~ ^[A-Za-z0-9_][A-Za-z0-9_./-]*$ && "$1" != *..* ]] || { echo "::error::$2 '$1' is not a path inside the repository"; exit 1; }
  [[ -f "$1" && ! -L "$1" ]] || { echo "::error::$2 '$1' is not a file in the checkout"; exit 1; }
}

pick() {
  . "$here/called-facts.sh"
  runner_env "$(app_facts .)"
  case "$EVENT" in
    pull_request)
      out run=false
      [[ "$HEAD_REPO" == "$REPO" ]] || { say "A fork's pull request: no live proof."; return; }
      [[ "$DRAFT" != true ]] || { say "A draft: the live proof runs when it is ready for review."; return; }
      [[ "$PR" =~ ^[0-9]+$ && "$HEAD_SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "::error::no pull request number or head"; exit 1; }
      if [[ -z "$MACOS_RUNNER" || "$("$here/pick-runner.sh" pr "$PR")" != "$MACOS_RUNNER" ]]; then
        status "$HEAD_SHA" success "No iOS change"
        say "#$PR changes nothing in the iOS app: $CONTEXT passes."
        return
      fi
      status "$HEAD_SHA" pending "Proving from $DEFAULT_BRANCH"
      gh workflow run ios-live-proof.yml --repo "$REPO" --ref "$DEFAULT_BRANCH" -f sha="$HEAD_SHA" -f pr="$PR"
      say "#$PR: dispatched the live proof of ${HEAD_SHA:0:7} from $DEFAULT_BRANCH." ;;
    workflow_run)
      if [[ "$WR_CONCLUSION" != success || "$WR_BRANCH" != "$DEFAULT_BRANCH" || "$WR_EVENT" == pull_request ]]; then
        out run=false
        say "The deploy run is not a success on $DEFAULT_BRANCH: no live proof."
        return
      fi
      [[ "$WR_SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "::error::the deploy run has no head commit"; exit 1; }
      prove_out "$WR_SHA" "" ;;
    workflow_dispatch)
      [[ "$REF" == "refs/heads/$DEFAULT_BRANCH" ]] || { echo "::error::the live proof is dispatched from $DEFAULT_BRANCH only, not $REF"; exit 1; }
      local sha="$IN_SHA"
      [[ -n "$sha" ]] || sha="$(gh api "repos/$REPO/commits/$DEFAULT_BRANCH" --jq .sha)"
      [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "::error::sha must be a full commit SHA"; exit 1; }
      [[ -z "$IN_PR" || "$IN_PR" =~ ^[0-9]+$ ]] || { echo "::error::pr must be a number"; exit 1; }
      status "$sha" pending "Proving"
      prove_out "$sha" "$IN_PR" ;;
    *) out run=false; say "The live proof does not run on $EVENT." ;;
  esac
}

prove_out() {
  [[ -n "$MACOS_RUNNER" ]] || { echo "::error::the app has no macOS runner"; exit 1; }
  out run=true "sha=$1" "pr=$2" "runner=$MACOS_RUNNER"
  say "Proving ${1:0:7}${2:+ for #$2} on $MACOS_RUNNER."
}

signin() {
  [[ -n "${CLIENT_ID:-}" ]] || return 0
  local tok
  tok="$(curl -fsS -H "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" \
    "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=api://AzureADTokenExchange" | jq -r .value)"
  echo "::add-mask::$tok"
  az login --service-principal -u "$CLIENT_ID" --tenant "$TENANT_ID" --federated-token "$tok" --allow-no-subscriptions -o none
  [[ -z "${SUBSCRIPTION_ID:-}" ]] || az account set -s "$SUBSCRIPTION_ID"
  export ARM_CLIENT_ID="$CLIENT_ID" ARM_TENANT_ID="$TENANT_ID" ARM_SUBSCRIPTION_ID="${SUBSCRIPTION_ID:-}" ARM_USE_OIDC=true
}

resolve() {
  app_script "$RESOLVE" LIVE_PROOF_RESOLVE
  signin
  local raw="$RUNNER_TEMP/live-proof-resolved.txt"
  "./$RESOLVE" > "$raw"
  if grep -vqE '^([A-Z][A-Z0-9_]*=.*)?$' "$raw"; then
    echo "::error::$RESOLVE printed a line that is not KEY=value on stdout; it writes its log to stderr"; exit 1
  fi
  local values
  values="$(jq -Rnc '[inputs | capture("^(?<key>[^=]+)=(?<value>.*)$")] | from_entries' < <(grep -E . "$raw" || true))"
  out "values=$values"
  say "Resolved: $(jq -r 'keys | join(", ")' <<<"$values")"
}

prove() {
  app_script "$PROVE" LIVE_PROOF_PROVE
  local d="$RUNNER_TEMP/live-proof"
  umask 077
  mkdir -p "$d" "$RUNNER_TEMP/live-proof-evidence"
  printf '%s\n' "$TEST_ACCOUNT" > "$d/account.env"
  unset TEST_ACCOUNT
  sed -nE 's/^[A-Za-z_][A-Za-z0-9_]*=//p' "$d/account.env" | while IFS= read -r v; do
    [[ -z "$v" ]] || echo "::add-mask::$v"
  done
  jq -r 'to_entries[] | "\(.key)=\(.value)"' <<<"${RESOLVED:-"{}"}" > "$d/resolved.env"
  export LIVE_PROOF_ACCOUNT="$d/account.env" LIVE_PROOF_RESOLVED="$d/resolved.env" \
    LIVE_PROOF_EVIDENCE="$RUNNER_TEMP/live-proof-evidence" LIVE_PROOF_SHA="$SHA" LIVE_PROOF_PR="${PR:-}"
  out "started=$(date -u +%s)"
  "./$PROVE"
  out "finished=$(date -u +%s)"
}

verify() {
  app_script "$VERIFY" LIVE_PROOF_VERIFY
  signin
  local d="$RUNNER_TEMP/live-proof"
  mkdir -p "$d"
  jq -r 'to_entries[] | "\(.key)=\(.value)"' <<<"${RESOLVED:-"{}"}" > "$d/resolved.env"
  export LIVE_PROOF_RESOLVED="$d/resolved.env" LIVE_PROOF_SHA="$SHA" \
    LIVE_PROOF_STARTED="${STARTED:-}" LIVE_PROOF_FINISHED="${FINISHED:-}"
  "./$VERIFY"
}

requeue() {
  local n sha state
  while read -r n sha; do
    [[ "$n" =~ ^[0-9]+$ && "$sha" =~ ^[0-9a-f]{40}$ ]] || continue
    state="$(gh api "repos/$REPO/commits/$sha/status" --jq \
      "[.statuses[] | select(.context == \"$CONTEXT\")][0].state // \"none\"")"
    [[ "$state" == error ]] || continue
    status "$sha" pending "Proving again from $DEFAULT_BRANCH"
    gh workflow run ios-live-proof.yml --repo "$REPO" --ref "$DEFAULT_BRANCH" -f sha="$sha" -f pr="$n"
    say "#$n: its proof of ${sha:0:7} was cancelled in the queue; dispatched it again."
    return 0
  done < <(gh pr list --repo "$REPO" --state open --limit 100 --json number,headRefOid,createdAt,isDraft \
    --jq 'map(select(.isDraft | not)) | sort_by(.createdAt) | .[] | "\(.number) \(.headRefOid)"')
}

report() {
  local state description
  [[ "$RESULT" != success || "${VERIFY_RESULT:-skipped}" =~ ^(success|skipped)$ ]] || RESULT="$VERIFY_RESULT"
  case "$RESULT" in
    success) state=success description="Passed" ;;
    cancelled) state=error description="Cancelled in the queue: proved again when a proof finishes" ;;
    *) state=failure description="Failed" ;;
  esac
  [[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "::error::no commit to report on"; exit 1; }
  status "$SHA" "$state" "$description"
  say "$CONTEXT on ${SHA:0:7}: $state."
  if [[ "$state" == failure && -n "${PR:-}" ]]; then
    if gh workflow run agent-fix.yml --repo "$REPO" --ref "$DEFAULT_BRANCH" -f sha="$SHA" -f status="$CONTEXT"; then
      say "Dispatched agent-fix for #$PR."
    else
      echo "::warning::could not dispatch agent-fix.yml for #$PR"
    fi
  fi
  [[ "$state" == error ]] || requeue
  [[ "$state" == failure && -z "${PR:-}" ]] || return 0
  local title="ios-live-proof: the live iOS proof failed on $DEFAULT_BRANCH"
  local body="The live iOS proof of \`${SHA:0:7}\` on $DEFAULT_BRANCH failed: $RUN_URL"
  local open
  open="$(gh issue list --repo "$REPO" --state open --limit 1000 --json number,title \
    --jq "[.[] | select(.title == \"$title\") | .number] | first // empty")"
  if [[ -n "$open" ]]; then
    gh issue comment "$open" --repo "$REPO" --body "$body" > /dev/null
    say "Commented on #$open."
  else
    say "Filed $(gh issue create --repo "$REPO" --title "$title" --label ready-for-agent --body "$body")."
  fi
}

case "${1:-}" in
  pick) pick ;;
  resolve) resolve ;;
  prove) prove ;;
  verify) verify ;;
  report) report ;;
  *) echo "usage: live-proof.sh pick|resolve|prove|verify|report" >&2; exit 2 ;;
esac
