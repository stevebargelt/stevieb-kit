#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
GH_TOKEN="${INSTALL_TOKEN:-}" exec "$here/staged-copies.sh" install
