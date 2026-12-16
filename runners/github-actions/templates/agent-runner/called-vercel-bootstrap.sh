#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
case "${1:-}" in
  read|fill|bypass) GH_TOKEN="${INSTALL_TOKEN:-}" exec bash "$here/vercel-bootstrap.sh" "$1" ;;
  *) echo "usage: called-vercel-bootstrap.sh read|fill|bypass" >&2; exit 2 ;;
esac
