#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
prompt="$(python3 -I "$here/agent-prompt.py" "$@")"
delim="PROMPT_$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')"
{ echo "text<<$delim"; printf '%s\n' "$prompt"; echo "$delim"; } >> "$GITHUB_OUTPUT"
