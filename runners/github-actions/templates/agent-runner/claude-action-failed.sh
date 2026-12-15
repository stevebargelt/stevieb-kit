#!/usr/bin/env bash
set -euo pipefail

echo "::error title=claude-code-action failed::Claude ran, then claude-code-action failed. Read the run's log."
exit 1
