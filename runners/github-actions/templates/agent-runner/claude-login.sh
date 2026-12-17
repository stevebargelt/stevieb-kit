#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
d="$RUNNER_TEMP/claude-login"; mkdir -p "$d" "$RUNNER_TEMP/bin"; chmod 700 "$d"
[[ -f "$here/redact-token.sh" ]] || { echo "::error::redact-token.sh is not in the Kit's checkout, so the app gets no Claude login: nothing could keep the token out of the transcript"; exit 1; }
[[ -n "${TOKEN:-}" ]] || { echo "::warning::CLAUDE_CODE_OAUTH_TOKEN is not set, so the app gets no Claude login"; exit 0; }
(umask 077; printf '%s' "$TOKEN" > "$d/token")
printf '#!/usr/bin/env bash\nCLAUDE_CODE_OAUTH_TOKEN="$(cat %q)"\nexport CLAUDE_CODE_OAUTH_TOKEN\nexec "$@"\n' "$d/token" > "$RUNNER_TEMP/bin/with-claude-login"
chmod +x "$RUNNER_TEMP/bin/with-claude-login"
echo "CLAUDE_LOGIN_COMMAND=$RUNNER_TEMP/bin/with-claude-login" >> "$GITHUB_ENV"
echo "Claude login for the app: $RUNNER_TEMP/bin/with-claude-login <command>"
