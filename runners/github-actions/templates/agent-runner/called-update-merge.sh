#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
GH_TOKEN="${INSTALL_TOKEN:-}" GENERATED_MERGE_FROM=kit exec "$here/update-merge.sh"
