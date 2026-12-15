#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
what="${1:-}"
case "$what" in
  vercel-preview|vercel-bootstrap|promote) ;;
  *) echo "usage: has-work.sh vercel-preview|vercel-bootstrap|promote [checkout]" >&2; exit 2 ;;
esac
python3 -I "$here/app-facts.py" "${2:-.}" | python3 -I -c '
import json, sys
what, f = sys.argv[1], json.load(sys.stdin)
out, why = [], ""
if what in ("vercel-preview", "vercel-bootstrap"):
    v = f["vercel"]
    if v is None:
        why = "no vercel.json in this app: no Vercel preview to " + ("build" if what == "vercel-preview" else "set up")
    else:
        out += ["work=true", "dir=" + v["dir"]]
        node = v["node"]
        if "file" in node:
            out.append("node_version_file=" + node["file"])
        else:
            out.append("node_version=" + str(node["value"]))
else:
    if f["promotion"] is not True:
        why = "no workflow named for a dev deploy in .github/workflows: nothing to prove or promote"
    else:
        out += ["work=true", "deploy_workflow=" + f["dev_deploy_workflow"]]
for line in out:
    if "\n" in line or "\r" in line:
        sys.exit("has-work: a value holds a newline")
if why:
    out = ["work=false"]
    print(why)
    print("Nothing to do: " + why, file=open(sys.argv[2], "a"))
print("\n".join(out), file=open(sys.argv[3], "a"))
print("\n".join(out))
' "$what" "$GITHUB_STEP_SUMMARY" "$GITHUB_OUTPUT"
