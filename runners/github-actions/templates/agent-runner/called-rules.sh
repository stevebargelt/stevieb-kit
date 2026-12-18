#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
. "$here/called-facts.sh"
[[ -n "${VISIBILITY:-}" ]] || VISIBILITY="$(gh api "repos/$REPO" --jq .visibility)"
[[ -n "$VISIBILITY" ]] || { echo "called-rules: the repository's visibility cannot be read" >&2; exit 1; }
export VISIBILITY
rules=" $(fact "$(app_facts .)" rules) "
t=""
if [[ "$rules" == *" macos-all-work "* ]]; then
  t+=" This runner is macOS (AGENT_RUNNER=macos) when this is a build, review, branch update, @claude or verify Doctor run; the scheduled check, docs and architecture runs are Linux. On macOS, where the app ships, run the app end to end as its verify skill says. There is no timeout command, sed is BSD sed (sed -i needs a suffix argument: sed -i ''), and stat, date, readlink and xargs take BSD flags."
fi
if [[ "$rules" == *" azure-read "* ]]; then
  t+=" Read Azure (logs, Application Insights, metrics, resource settings) with $RUNNER_TEMP/bin/azread <az arguments>, read-only: --granted lists the resource groups you can read, resource list -g <group> -o table their resources, and monitor app-insights query -g <group> --app <name> --offset 24h --analytics-query '<kusto>' queries logs (without --offset it searches only the last hour, whatever the query says). When an issue asks what the logs or metrics show, query them."
fi
if [[ "$rules" == *" agent-verify-identity "* ]]; then
  t+=" You can drive the real app against dev as your own test user: VERIFY_TOKEN_COMMAND ($RUNNER_TEMP/bin/agent-verify-token) prints a fresh API token for it, and AGENT_VERIFY_KIT_DIR ($RUNNER_TEMP/agent-verify/kit) holds its test kit. When the repository has a verify skill under .claude/skills, use it to prove a user-facing change in the real app and put its evidence in the pull request. Never print the token or copy it into a file, log, comment or pull request."
fi
if [[ "$rules" == *" claude-login "* ]]; then
  t+=" The app may call Claude, and you can run it end to end: run the app, its tests, or any command that needs a Claude login (claude itself, the app's dev server, a prototype's scripts) as $RUNNER_TEMP/bin/with-claude-login <command>, which hands that command the runner's Claude token; CLAUDE_LOGIN_COMMAND names the same wrapper. $RUNNER_TEMP/bin/with-claude-login claude auth status shows it logged in. When the repository has a verify skill under .claude/skills, use it to prove a change in the running app. Never print the token, read its file, or copy it into a file, log, comment or pull request."
fi
[[ "$t" != *'"'* && "$t" != *$'\n'* ]] || { echo "called-rules: the rules hold a double quote or a newline" >&2; exit 1; }
echo "text=$t" >> "$GITHUB_OUTPUT"
echo "Rules for this app:${t:- none beyond the standing ones}"
