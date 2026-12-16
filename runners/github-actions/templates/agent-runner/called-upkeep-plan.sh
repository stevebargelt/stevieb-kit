#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
. "$here/called-facts.sh"
facts="$(app_facts .)"
runner_env "$facts"
exec "$here/verify-upkeep.sh" plan
