#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"

setup() {
  local vercel
  vercel="$(python3 -I "$here/app-facts.py" . | python3 -I -c 'import json, sys; print("true" if json.load(sys.stdin)["vercel"] else "")')"
  [[ -n "$vercel" ]] || exit 0
  echo "vercel=true" >> "$GITHUB_OUTPUT"
  SECRET="$(printf '%s' "${SECRET:-}" | tr -d '\r\n')"
  [[ -n "$SECRET" ]] || { echo "::warning::VERCEL_AUTOMATION_BYPASS_SECRET is not set, so Vercel previews behind Deployment Protection cannot be opened (agent-vercel-bootstrap.yml sets it)"; exit 0; }
  d="$RUNNER_TEMP/vercel-bypass"; mkdir -p "$d" "$RUNNER_TEMP/bin"; chmod 700 "$d"
  (umask 077; printf '%s' "$SECRET" > "$d/secret"; printf 'x-vercel-protection-bypass: %s' "$SECRET" > "$d/header")
  printf '#!/usr/bin/env bash\nVERCEL_AUTOMATION_BYPASS_SECRET="$(cat %q)"\nexport VERCEL_AUTOMATION_BYPASS_SECRET\nexec "$@"\n' "$d/secret" > "$RUNNER_TEMP/bin/with-vercel-bypass"
  chmod +x "$RUNNER_TEMP/bin/with-vercel-bypass"
  { echo "VERCEL_BYPASS_HEADER=$d/header"; echo "VERCEL_BYPASS_COMMAND=$RUNNER_TEMP/bin/with-vercel-bypass"; } >> "$GITHUB_ENV"
  echo "Vercel preview bypass: curl -H @$d/header <url>, or $RUNNER_TEMP/bin/with-vercel-bypass <command>"
}

transcript() {
  f="$RUNNER_TEMP/vercel-bypass/secret"
  [[ -s "$f" && -f "${EXECUTION_FILE:-}" ]] || exit 0
  if grep -qF -f "$f" "$EXECUTION_FILE"; then
    python3 -c 'import sys; t = open(sys.argv[1]).read(); p = sys.argv[2]; s = open(p).read(); open(p, "w").write(s.replace(t, "***"))' "$f" "$EXECUTION_FILE"
    echo "::warning::The transcript held the Vercel bypass secret; it is replaced with *** before it is read or saved."
  else
    echo "Vercel bypass secret: not in the transcript"
  fi
}

evidence() {
  SECRET="$(printf '%s' "${SECRET:-}" | tr -d '\r\n')"; e="$RUNNER_TEMP/agent-evidence"
  [[ -n "$SECRET" && -d "$e" ]] || exit 0
  SECRET="$SECRET" python3 - "$e" <<"PY" || { chmod -R u+rwX "$e" 2>/dev/null || true; rm -rf "$e"; echo "::error::Nothing is uploaded: the evidence held the Vercel bypass secret where it cannot be scrubbed, or the scrub failed."; exit 1; }
import gzip, io, os, re, sys, urllib.parse, zipfile
secret = os.environ["SECRET"]
forms = {secret, urllib.parse.quote(secret, safe=""), urllib.parse.quote_plus(secret)}
forms |= {re.sub("%[0-9A-F]{2}", lambda m: m.group().lower(), f) for f in forms}
forms = sorted({f.encode() for f in forms}, key=len, reverse=True)
def unpacked(data):
    out = [data]
    try:
        if data[:2] == b"\x1f\x8b":
            out.append(gzip.decompress(data))
        if data[:2] == b"PK":
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                out += [z.read(i) for i in z.infolist()]
    except Exception:
        pass
    return out
top = os.path.realpath(sys.argv[1]); seen = set()
scrubbed, left = [], []
for root, dirs, files in os.walk(sys.argv[1], followlinks=True):
    if os.path.realpath(root) in seen:
        dirs[:] = []; continue
    seen.add(os.path.realpath(root))
    for name in files:
        p = os.path.join(root, name)
        try:
            data = open(p, "rb").read()
        except OSError:
            left.append(p); continue
        inside = not os.path.islink(p) and os.path.realpath(p).startswith(top + os.sep)
        if inside and b"\0" not in data:
            try:
                text = data.decode()
            except UnicodeDecodeError:
                text = None
            if text is not None:
                new = text
                for f in forms:
                    new = new.replace(f.decode(), "***")
                if new != text:
                    open(p, "w").write(new); scrubbed.append(p); data = new.encode()
        if any(f in d for d in unpacked(data) for f in forms):
            left.append(p)
for p in scrubbed:
    print("::warning::" + os.path.relpath(p, sys.argv[1]) + " held the Vercel bypass secret; it is replaced with *** before the upload.")
if left:
    print("::error::The evidence still holds the Vercel bypass secret in " + ", ".join(os.path.relpath(p, sys.argv[1]) for p in left) + ", which cannot be scrubbed: nothing is uploaded.")
    sys.exit(1)
print("Vercel bypass secret: not in the evidence")
PY
}

case "${1:-}" in
  setup) setup ;;
  transcript) transcript ;;
  evidence) evidence ;;
  *) echo "vercel-bypass: setup, transcript or evidence, not '${1:-}'" >&2; exit 2 ;;
esac
