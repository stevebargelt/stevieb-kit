#!/usr/bin/env bash
set -euo pipefail

echo "at=$(date -u +%H:%M) UTC" >> "$GITHUB_OUTPUT"
