#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
facts() { if [[ -n "${FACTS:-}" ]]; then printf '%s\n' "$FACTS"; else python3 -I "$here/app-facts.py" "${1:-.}"; fi; }
facts "${1:-.}" | python3 -I -c '
import json, sys
t = json.load(sys.stdin)["toolchain"]
out = []
go = t.get("go")
if isinstance(go, dict) and go.get("version_file"):
    out.append("go_version_file=" + go["version_file"])
node = t.get("node")
if isinstance(node, dict) and isinstance(node.get("version"), dict):
    v = node["version"]
    if v.get("file"):
        out.append("node_version_file=" + v["file"])
    elif v.get("value"):
        out.append("node_version=" + str(v["value"]))
    out.append("package_manager=" + node["package_manager"])
    if node.get("package_manager_version") not in (None, "packageManager"):
        out.append("pnpm_version=" + str(node["package_manager_version"]))
    if node.get("cache"):
        out.append("node_cache=" + node["cache"])
    out.append("node_install=" + node["install"])
for line in out:
    if "\n" in line or "\r" in line:
        sys.exit("toolchain: a value holds a newline")
for line in out:
    print(line)
' | tee -a "$GITHUB_OUTPUT"
