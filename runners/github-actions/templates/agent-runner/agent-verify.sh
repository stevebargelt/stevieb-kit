#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
d="$RUNNER_TEMP/agent-verify"; mkdir -p "$d/kit" "$RUNNER_TEMP/bin"; chmod 700 "$d"
printf 'OIDC_URL=%q\nOIDC_TOKEN=%q\nCLIENT_ID=%q\nTENANT_ID=%q\nSCOPE=%q\n' \
  "$ACTIONS_ID_TOKEN_REQUEST_URL" "$ACTIONS_ID_TOKEN_REQUEST_TOKEN" "$CLIENT_ID" "$TENANT_ID" "$SCOPE" > "$d/oidc.env"
cat "$here/agent-verify-token" > "$d/agent-verify-token"
printf '#!/usr/bin/env bash\nexport AGENT_VERIFY_DIR=%q\nexec bash %q "$@"\n' "$d" "$d/agent-verify-token" > "$RUNNER_TEMP/bin/agent-verify-token"
chmod +x "$RUNNER_TEMP/bin/agent-verify-token"
if [ -n "$KIT" ]; then base64 -d <<<"$KIT" | tar -xz -C "$d/kit"; echo "kit: $(ls "$d/kit" | paste -sd' ' -)"; fi
{ echo "VERIFY_TOKEN_COMMAND=$RUNNER_TEMP/bin/agent-verify-token"; echo "AGENT_VERIFY_KIT_DIR=$d/kit"; } >> "$GITHUB_ENV"
"$RUNNER_TEMP/bin/agent-verify-token" >/dev/null && echo "agent verify identity: token OK"
