#!/usr/bin/env python3
"""generated-merge.py — is a refresh of generated files only the merge of both sides?

    generated-merge.py <base> <head> <patch>

agent-update-branch.yml merges the default branch into a pull request that is behind it, runs the
repository's .github/agent-runner/refresh-generated (golden files, snapshots: whatever it writes
from the sources), and holds what that changed as <patch>, a `git diff` from the plain merge.
<base> is the merge base and <head> the pull request's head before the merge.

The refresh is taken only when it is exactly the merge of both sides: the default branch's
generated files, with the pull request's own change made to them. So every line the patch adds
must be a line the pull request added somewhere (base..head), and every line it removes one the
pull request removed. A line from anywhere else, such as a generated file the default branch left
stale, is beyond both sides. And no file under .github/ may be touched: the update pushes with the
owner's token, which can write workflows, and the patch comes from a runner that ran the pull
request's code.

Exits 0 when the patch is only the merge of both sides, 1 when it is not (it prints the lines
that are beyond both sides), 2 on bad use. Run from the repository, with both commits fetched.
"""
import subprocess
import sys


def changed_lines(diff):
    """The lines a unified diff adds and removes, as two sets, file headers left out."""
    added, removed, in_hunk = set(), set(), False
    for line in diff.splitlines():
        if line.startswith("diff --git "):
            in_hunk = False
        elif line.startswith("@@"):
            in_hunk = True
        elif in_hunk and line.startswith("+"):
            added.add(line[1:])
        elif in_hunk and line.startswith("-"):
            removed.add(line[1:])
    return added, removed


def guarded(diff):
    """Each file header line of a git diff (diff --git, ---, +++, rename, copy) that names .github,
    however git spelled or quoted the path."""
    found, in_hunk = [], False
    for line in diff.splitlines():
        if line.startswith("diff --git "):
            in_hunk = False
        elif line.startswith("@@"):
            in_hunk = True
            continue
        if not in_hunk and ".github" in line:
            found.append(line)
    return found


def main(argv):
    if len(argv) != 3 or argv[0] in ("-h", "--help"):
        print(__doc__.strip(), file=sys.stderr if len(argv) != 1 else sys.stdout)
        return 0 if argv[:1] in (["-h"], ["--help"]) else 2
    base, head, patch = argv
    ours = subprocess.run(["git", "diff", "--no-color", "--no-ext-diff", "-U0", base, head],
                          check=True, capture_output=True, text=True).stdout
    pr_added, pr_removed = changed_lines(ours)
    with open(patch) as f:
        text = f.read()
    headers = guarded(text)
    if headers:
        print("The refresh touches files under .github/, which it may never change:")
        for h in headers[:20]:
            print(f"    {h}")
        return 1
    added, removed = changed_lines(text)
    beyond = [f"+{l}" for l in sorted(added - pr_added)] + [f"-{l}" for l in sorted(removed - pr_removed)]
    if not beyond:
        return 0
    print(f"The refresh changes {len(beyond)} line(s) the pull request itself never changed:")
    for l in beyond[:20]:
        print(f"    {l}")
    if len(beyond) > 20:
        print(f"    ... and {len(beyond) - 20} more")
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
