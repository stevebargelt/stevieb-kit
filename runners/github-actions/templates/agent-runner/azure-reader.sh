#!/usr/bin/env bash
set -eo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
d="$RUNNER_TEMP/azure-reader"; mkdir -p "$d" "$RUNNER_TEMP/bin"
printf 'OIDC_URL=%q\nOIDC_TOKEN=%q\nCLIENT_ID=%q\nTENANT_ID=%q\n' \
  "$ACTIONS_ID_TOKEN_REQUEST_URL" "$ACTIONS_ID_TOKEN_REQUEST_TOKEN" "$CLIENT_ID" "$TENANT_ID" > "$d/oidc.env"
cat "$here/azread" > "$d/azread"
printf '#!/usr/bin/env bash\nexport AZREAD_CI_DIR=%q\nexec bash %q "$@"\n' "$d" "$d/azread" > "$RUNNER_TEMP/bin/azread"
chmod +x "$RUNNER_TEMP/bin/azread"
echo "Resource groups the agent can read:"; "$RUNNER_TEMP/bin/azread" --granted
