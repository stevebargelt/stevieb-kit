#!/usr/bin/env bash
set -euo pipefail

echo "at=$(date -u +%H:%M) UTC" >> "$GITHUB_OUTPUT"
echo "stamp=$(date -u +%Y-%m-%dT%H:%M:%SZ)" >> "$GITHUB_OUTPUT"
