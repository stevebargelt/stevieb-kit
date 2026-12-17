#!/usr/bin/env bash
set -euo pipefail

case "${INSTALL:-}" in
  "npm ci") npm ci ;;
  "npm install") npm install ;;
  "pnpm install --frozen-lockfile") pnpm install --frozen-lockfile ;;
  "pnpm install") pnpm install ;;
  "yarn install") corepack enable; yarn install ;;
  *) echo "package-install: '${INSTALL:-}' is not an install app facts gives" >&2; exit 1 ;;
esac
