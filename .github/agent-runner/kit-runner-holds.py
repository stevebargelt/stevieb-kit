#!/usr/bin/env python3
"""kit-runner-holds.py: the Kit's hold rule for a pull request that changes the agent runner.

Every file under runners/github-actions/ and the Kit's .github/agent-runner/ is listed, held or
free, by path or glob, in .github/agent-runner/kit-runner-files.txt (the Kit's issue #139, gate 3;
docs/adr/0008). The rule decides by path alone, never by what a changed line says:

  kit-runner-holds.py --manifest <list> --files <changed files> --diff <unified diff>

prints one line per reason the pull request waits for the owner, or nothing. The Kit's review
(.github/workflows/agent-review.yml) runs main's copy of this file with main's copy of the list,
so a pull request cannot loosen the rule that reviews it. A changed file listed held holds; one
listed neither holds; one listed free does not. The changed files come from GitHub's file list,
which names a renamed file's old name too, and the diff must name the same files under the runner:
a list or a diff that cannot be read, text that is not a diff, a diff that does not name a listed
file, or a symlink or submodule under the runner holds, saying why. When the rule cannot decide,
it holds.

  kit-runner-holds.py --manifest <list> --check <repository>

is `check`'s side (runners/github-actions/bin/test-holds): it fails, naming each file, while a file
under those folders is listed neither held nor free, or while a file listed free is a symlink, a
submodule or binary, or names a token or a secret, merges a pull request or turns on auto-merge by any route (`gh pr
merge`, the REST merge endpoint, the GraphQL mutations), or pushes. Those words only ever move a file to held; they never
let one merge.
"""
import argparse
import re
import subprocess
import sys

SCOPE = ("runners/github-actions/", ".github/agent-runner/")

# A free file that matches any of these fails `check` until it is listed held. Read over the whole
# file, with shell line continuations joined, so a command split over lines still matches.
BACKSTOP = [
    (re.compile(r"\bsecrets\b|\\x73ecrets", re.I), "names a secret"),
    # GH_TOKEN, GITHUB_TOKEN, WORKFLOW_INSTALL_TOKEN, CLAUDE_CODE_OAUTH_TOKEN, AGENT_LOG_KEY…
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
    """A glob as a regular expression: `**` matches across folders, `*` within one."""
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
    """{"held": [regex…], "free": [regex…]}. A line it cannot read is an error: a
    list that cannot be read cannot decide."""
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
    """held, free, unlisted, or None for a file outside the runner. Held wins over free."""
    if not path.startswith(SCOPE):
        return None
    if any(r.match(path) for r in manifest["held"]):
        return "held"
    if any(r.match(path) for r in manifest["free"]):
        return "free"
    return "unlisted"


def diff_files(diff):
    """Every file name a unified diff names (both names of a renamed one), and the ones it makes or
    leaves a symlink or a submodule."""
    names, odd, current, in_hunk = [], set(), None, False
    # Lines end at "\n" only: splitlines() also splits on a form feed or "\r" inside a hunk line,
    # which would read that line's tail as a header.
    for line in diff.removesuffix("\n").split("\n"):
        line = line.removesuffix("\r")
        if line.startswith("diff --git "):
            m = re.match(r"diff --git a/(.+?) b/(.+)$", line)
            # A quoted name, or one holding " b/", cannot be split for certain.
            if not m or line.count(" b/") > 1:
                raise ValueError(f"a file name it cannot read: {line[:120]}")
            names += m.groups()
            current, in_hunk = m.groups(), False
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
    # Every runner file in the file list is in the diff, and every one in the diff is in the list.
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
    """Each reason `check` fails, one per file."""
    # `ls-files -s`: "<mode> <object> <stage>\t<path>", so a symlink (120000) or a submodule
    # (160000) is named, not followed or opened.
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
            # The blob git tracks, not the working tree: what is read is what merges.
            data = subprocess.run(["git", "-C", root, "cat-file", "blob", obj],
                                  capture_output=True, check=True).stdout
            if b"\0" in data:
                out.append(f"{path}: listed {kind}, but binary, so nothing can read it: list it held")
                continue
            text = re.sub(r"\\\r?\n\s*", " ", data.decode("utf-8", "replace"))
            for pattern, what in BACKSTOP:
                m = pattern.search(text)
                if m:
                    out.append(f"{path}: listed {kind}, but {what} (`{m.group(0)}`): list it held")
                    break
    return out


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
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
