#!/usr/bin/env python3
import argparse
import re
import subprocess
import sys

SCOPE = ("runners/github-actions/", ".github/agent-runner/")

BACKSTOP = [
    (re.compile(r"\bsecrets\b|\\x73ecrets", re.I), "names a secret"),
    (re.compile(r"[A-Z0-9]_(TOKEN|KEY|SECRET|PASSWORD)\b"), "names a token"),
    (re.compile(r"github\.token|persist-credentials|oauth", re.I), "names a token"),
    (re.compile(r"\bgh\s+pr\s+merge\b"), "merges a pull request (gh pr merge)"),
    (re.compile(r"pulls/[^\s'\"]*/merge\b|/merges\b"), "merges a pull request (the REST merge endpoint)"),
    (re.compile(r"mergePullRequest|enablePullRequestAutoMerge|mergeBranch|enqueuePullRequest", re.I),
     "merges a pull request (GraphQL)"),
    (re.compile(r"\bgit\s+(?:-\S+\s+(?:\S+\s+)?)*push\b|git-push"), "pushes (git push)"),
    (re.compile(r"/git/refs|/contents/|createCommitOnBranch|updateRef", re.I), "pushes (the API)"),
]


def glob_re(glob):
    out, i = "", 0
    while i < len(glob):
        if glob.startswith("**", i):
            out, i = out + ".*", i + 2
        elif glob[i] == "*":
            out, i = out + "[^/]*", i + 1
        elif glob[i] == "?":
            out, i = out + "[^/]", i + 1
        else:
            out, i = out + re.escape(glob[i]), i + 1
    return re.compile(out + r"\Z")


def load_manifest(path):
    kinds = {"held": [], "free": []}
    with open(path, encoding="utf-8") as f:
        for n, line in enumerate(f, 1):
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            parts = line.split()
            if len(parts) != 2 or parts[0] not in kinds:
                raise ValueError(f"{path}:{n} is not `held <glob>` or `free <glob>`")
            kinds[parts[0]].append(glob_re(parts[1]))
    if not kinds["held"]:
        raise ValueError(f"{path} lists nothing held")
    return kinds


def classify(manifest, path):
    if not path.startswith(SCOPE):
        return None
    if any(r.match(path) for r in manifest["held"]):
        return "held"
    if any(r.match(path) for r in manifest["free"]):
        return "free"
    return "unlisted"


def lines_ending_at_newline_only(diff):
    return [line.removesuffix("\r") for line in diff.removesuffix("\n").split("\n")]


def split_unambiguous_header(line):
    m = re.match(r"diff --git a/(.+?) b/(.+)$", line)
    if not m or line.count(" b/") > 1:
        raise ValueError(f"a file name it cannot read: {line[:120]}")
    return m.groups()


def diff_files(diff):
    names, odd, current, in_hunk = [], set(), None, False
    for line in lines_ending_at_newline_only(diff):
        if line.startswith("diff --git "):
            current, in_hunk = split_unambiguous_header(line), False
            names += current
        elif line.startswith("@@"):
            in_hunk = True
        elif current and not in_hunk and re.match(r"(new file|deleted file|old|new) mode 1[26]0000\b|index \S+ 1[26]0000\b", line):
            odd.add(current[1])
    if not names:
        raise ValueError("it is not a diff")
    return set(names), odd


def listed(paths, n=5):
    paths = sorted(paths)
    more = f", and {len(paths) - n} more" if len(paths) > n else ""
    return ", ".join(paths[:n]) + more


def holds(manifest, files, diff):
    files = {f.strip() for f in files.splitlines() if f.strip()}
    if not files:
        raise ValueError("its file list is empty")
    named, odd = diff_files(diff)
    out = []
    missing = {f for f in files ^ named if f.startswith(SCOPE)}
    if missing:
        out.append(f"its diff and its file list do not name the same runner files ({listed(missing)}), so the Kit's runner rule could not decide")
    kinds = {}
    for f in files | named:
        kinds.setdefault(classify(manifest, f), set()).add(f)
    if kinds.get("held"):
        out.append(f"it changes runner files the Kit holds for the owner ({listed(kinds['held'])})")
    odd = {f for f in odd if f.startswith(SCOPE)}
    if odd:
        out.append(f"it makes, changes or removes a symlink or submodule under the runner ({listed(odd)})")
    if kinds.get("unlisted"):
        out.append(f"it changes runner files .github/agent-runner/kit-runner-files.txt does not list ({listed(kinds['unlisted'])})")
    return out


def check(manifest, root):
    ls = subprocess.run(["git", "-C", root, "ls-files", "-s", "-z", "--", *SCOPE],
                        capture_output=True, check=True).stdout.decode("utf-8", "replace")
    entries = {}
    for entry in ls.split("\0"):
        if entry:
            meta, path = entry.split("\t", 1)
            entries[path] = meta.split()
    out = []
    for path in sorted(entries):
        mode, obj = entries[path][0], entries[path][1]
        kind = classify(manifest, path)
        if kind == "unlisted":
            out.append(f"{path}: listed neither held nor free in .github/agent-runner/kit-runner-files.txt")
        elif kind == "free":
            if mode == "120000":
                out.append(f"{path}: listed free, but a symlink, so it is not what it reads as: list it held")
                continue
            if mode == "160000":
                out.append(f"{path}: listed free, but a submodule, so nothing can read it: list it held")
                continue
            data = subprocess.run(["git", "-C", root, "cat-file", "blob", obj],
                                  capture_output=True, check=True).stdout
            if b"\0" in data:
                out.append(f"{path}: listed free, but binary, so nothing can read it: list it held")
                continue
            text = re.sub(r"\\\r?\n\s*", " ", data.decode("utf-8", "replace"))
            for pattern, what in BACKSTOP:
                m = pattern.search(text)
                if m:
                    out.append(f"{path}: listed free, but {what} (`{m.group(0)}`): list it held")
                    break
    return out


def main():
    p = argparse.ArgumentParser(description="The Kit's hold rule for a pull request that changes the agent runner, and check's side of it.")
    p.add_argument("--manifest", required=True)
    p.add_argument("--files")
    p.add_argument("--diff")
    p.add_argument("--check", metavar="REPOSITORY")
    a = p.parse_args()
    if a.check:
        reasons = check(load_manifest(a.manifest), a.check)
        for r in reasons:
            print(r)
        return 1 if reasons else 0
    try:
        manifest = load_manifest(a.manifest)
        with open(a.files, encoding="utf-8", errors="replace") as f:
            files = f.read()
        with open(a.diff, encoding="utf-8", errors="replace") as f:
            diff = f.read()
        reasons = holds(manifest, files, diff)
    except (OSError, TypeError, ValueError) as e:
        print(f"the Kit's runner rule could not decide ({e})")
        return 0
    for r in reasons:
        print(r)
    return 0


if __name__ == "__main__":
    sys.exit(main())
