#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
. "$here/called-facts.sh"
facts="$(app_facts "${1:-.}")"
runner_env "$facts"
exec "$here/update-find.sh"
