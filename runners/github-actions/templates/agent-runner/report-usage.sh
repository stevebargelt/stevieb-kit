#!/usr/bin/env bash
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
python3 -I "$here/agent-usage.py" "${EXECUTION_FILE:-}" || true
