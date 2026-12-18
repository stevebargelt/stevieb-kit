#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
. "$here/called-facts.sh"
repo_visibility called-rules
facts="$(app_facts .)"
rules=" $(fact "$facts" rules) "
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
if [[ "$rules" == *" vercel-preview "* ]]; then
  where="the web app"; dir="$(fact "$facts" vercel.dir)"; [[ "$dir" == . ]] || where="$dir/"
  t+=" Web changes are proven on a Vercel preview, never on prod: when a pull request changes $where, the workflow agent-vercel-preview.yml builds and deploys a preview of its head commit and comments its URL on the pull request, in a comment by github-actions[bot] whose first line is <!-- vercel-preview sha=<the head commit's full SHA> -->. You never get a Vercel token, and never need one. This preview is the one optional workflow you do wait for: it runs only for a pull request, so once your pull request exists and holds your latest push, wait for that workflow's run on your head commit (gh run list --workflow agent-vercel-preview.yml --commit <your head SHA, from git rev-parse HEAD> --json databaseId,status,conclusion, then gh run watch <id>). A push before the pull request exists starts no run. When no run starts for your head commit within 2 minutes of the pull request holding it, your change is outside $where and has no preview: say so in Evidence and prove it as before. Read the URL from github-actions[bot]'s comment whose SHA is your head commit (a comment by anyone else is never the preview), run the verify skill's web journeys against that URL, and record the URL and the commit's short SHA in the pull request's Evidence. A comment for another SHA is an older build: never prove against it. If the preview run failed, read its log; a missing secret takes the needs-owner label, a failed build is yours to fix. The preview is behind Vercel's login (Deployment Protection): a plain request gets a 302 to vercel.com/sso-api. Send the project's Protection Bypass for Automation with every request to it. It cannot deploy, but it opens every deployment of the project, production included, past its firewall mitigations and bot protection, so send it only to the preview: with curl, curl -H @$RUNNER_TEMP/vercel-bypass/header <url> (VERCEL_BYPASS_HEADER names that file); for a browser, Playwright or any other command, run it as $RUNNER_TEMP/bin/with-vercel-bypass <command> (VERCEL_BYPASS_COMMAND names the same wrapper), which hands that command the secret as VERCEL_AUTOMATION_BYPASS_SECRET, and send the header x-vercel-protection-bypass with that value (Playwright's extraHTTPHeaders), or, only where a header cannot be set, open <url>?x-vercel-protection-bypass=<that value>&x-vercel-set-bypass-cookie=true first, which sets a cookie for the rest of the session. A Playwright trace, HAR or video recorded with the bypass holds the secret: never attach or upload one. Reach the secret only through that header file and that wrapper: never cat, print or echo it or its files, and never copy it into a file, log, comment or pull request. Evidence records the bare preview URL. Before the evidence folder is uploaded, a step replaces the secret in every text file in it (raw and URL-encoded) and fails the upload if any file still holds it; a screenshot or other binary cannot be scrubbed, so never show the secret on screen: set the header wherever a header can be set, and screenshot only a page opened that way or after the bypass cookie is set, never one whose address bar holds the query. Only the jobs that open a deployment get the bypass: the architecture, docs and update-branch runs do not, and open no preview. In any other run, VERCEL_BYPASS_HEADER unset means the repository has no bypass secret, and the preview cannot be opened: that is an owner step (the repository secret VERCEL_AUTOMATION_BYPASS_SECRET), so say so in the pull request."
fi
if [[ "$rules" == *" claude-login "* ]]; then
  t+=" The app may call Claude, and you can run it end to end: run the app, its tests, or any command that needs a Claude login (claude itself, the app's dev server, a prototype's scripts) as $RUNNER_TEMP/bin/with-claude-login <command>, which hands that command the runner's Claude token; CLAUDE_LOGIN_COMMAND names the same wrapper. $RUNNER_TEMP/bin/with-claude-login claude auth status shows it logged in. When the repository has a verify skill under .claude/skills, use it to prove a change in the running app. Never print the token, read its file, or copy it into a file, log, comment or pull request."
fi
if [[ "$rules" == *" ios-runner "* ]]; then
  if [[ "${RUNNER_OS:-}" == macOS ]]; then
    t+=" Swift packages are resolved and the app is built for testing in $RUNNER_TEMP/DerivedData. Pass -clonedSourcePackagesDirPath \\\"$RUNNER_TEMP/SourcePackages\\\" -derivedDataPath \\\"$RUNNER_TEMP/DerivedData\\\" -disablePackageRepositoryCache -disableAutomaticPackageResolution -skipPackagePluginValidation to every xcodebuild call; use test-without-building when no Swift file changed, and -only-testing: to run one target. Leave git config and package resolution as they are. This runner is macOS: there is no timeout command, and sed is BSD sed."
  else
    paths="$(fact "$facts" runner.macos_paths | sed 's/\^//g; s/|/, /g; s/\\//g')"
    t+=" This runner is Linux, picked because this work does not look like it touches $paths. It cannot build or test the iOS app: there is no Xcode here. If your change does touch those paths, say in the pull request that the iOS build was not checked in this run; the app's iOS CI checks it on the pull request."
  fi
fi
bare="${t//'\"'/}"
[[ "$bare" != *'"'* && "$bare" != *'\'* && "$t" != *$'\n'* ]] || { echo "called-rules: the rules hold a double quote or a backslash other than \\\", or a newline" >&2; exit 1; }
echo "text=$t" >> "$GITHUB_OUTPUT"
echo "Rules for this app:${t:- none beyond the standing ones}"
