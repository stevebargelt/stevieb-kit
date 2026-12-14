#!/usr/bin/env python3
"""kit-runner-holds.py: the Kit's hold rule for a pull request that changes the agent runner.

The Kit's own review (.github/workflows/agent-review.yml) runs main's copy of this file on the
pull request's diff, so a pull request cannot loosen the rule that reviews it. A runner change
merges itself after review and a green `check`, as any pull request does, unless it changes
(the Kit's issue #139, gate 3; docs/adr/0008):

  - the review's own rules: the review template (agent-review.yml), its hold rules (holds.py), the
    auto-merge rule (automerge-rule.sh), or anything the Kit's review runs from .github/agent-runner/,
    this file among them;
  - how secrets reach jobs, or what holds a pull request: an added or removed line under
    runners/github-actions/ (a binary file there always holds) that names a secret (secrets.*, WORKFLOW_INSTALL_TOKEN,
    CLAUDE_CODE_OAUTH_TOKEN, ANTHROPIC_API_KEY), the Claude login for the app, the transcript (its
    scrub, its encryption, its key), the hold paths, the needs-owner label, or `gh pr merge`.

Tests (bin/test-*, test/) and docs (*.md) never run with a secret and are not read: a golden file
only shows what the installer and templates, which are read, render. Nor is a comment line (#).

  kit-runner-holds.py --diff <unified diff>

prints one line per reason the pull request waits for the owner, or nothing. A diff it cannot
read holds: when it cannot decide, it holds.
"""
import argparse
import re
import sys

RUNNER = "runners/github-actions/"
# The review's own rules: any change to these files holds, whatever the change.
REVIEW_RULES = re.compile(
    r"^runners/github-actions/templates/agent-runner/(holds\.py|automerge-rule\.sh|agent-review\.yml)$"
    r"|^\.github/agent-runner/"
)
# Files under the runner that never run in a job with a secret: tests, fixtures, golden files, docs.
NOT_RUN = re.compile(r"^runners/github-actions/(test/|bin/test-)|\.md$")
# A changed line about how secrets reach jobs, or about what holds a pull request.
SENSITIVE = [
    (re.compile(r"\bsecrets\b|\\x73ecrets", re.I), "a secret"),
    (re.compile(r"WORKFLOW_INSTALL_TOKEN|CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_API_KEY"), "a secret"),
    (re.compile(r"claude[-_ ]login", re.I), "the Claude login for the app"),
    (re.compile(r"REDACT|TRANSCRIPT|AGENT_LOG_KEY|execution_file", re.I), "the transcript"),
    (re.compile(r"\bHOLD(_PATHS|_V)?\b|needs-owner|gh pr merge"), "what holds a pull request"),
]


BINARY = object()


def files_and_lines(diff):
    """Yields (path, None) for each file, (path, BINARY) for a binary one, and (path, line) for each
    added or removed line."""
    path, in_hunk = None, False
    for line in diff.splitlines():
        if line.startswith("diff --git "):
            m = re.match(r"diff --git a/(.+?) b/(.+)$", line)
            if not m:
                raise ValueError(line)
            # A rename touches both names.
            for p in dict.fromkeys(m.groups()):
                yield p, None
            path, in_hunk = m.group(2), False
        elif line.startswith("@@"):
            in_hunk = True
        elif not in_hunk:
            # A file's header ("--- a/…", "+++ b/…", "index", "rename"…). Inside a hunk an added
            # "++ x" is "+++ x", a line like any other.
            if line.startswith("Binary files "):
                yield path, BINARY
        elif line and line[0] in "+-" and path:
            yield path, line[1:]


def holds(diff):
    if not diff.strip():
        raise ValueError("it is empty")
    rules, secret = [], []
    for path, line in files_and_lines(diff):
        if line is None:
            if REVIEW_RULES.search(path) and path not in rules:
                rules.append(path)
            continue
        if not path.startswith(RUNNER) or NOT_RUN.search(path) or REVIEW_RULES.search(path):
            continue
        if line is BINARY:
            secret.append((path, "a binary file", ""))
            continue
        # A comment changes nothing a job does.
        if line.lstrip().startswith("#") and not line.lstrip().startswith("#!"):
            continue
        for pattern, what in SENSITIVE:
            if pattern.search(line):
                secret.append((path, what, line.strip()))
                break
    out = []
    if rules:
        out.append("it changes the review's own rules (" + ", ".join(rules[:5]) + ")")
    if secret:
        path, what, line = secret[0]
        more = f", and {len(secret) - 1} more line{'s' if len(secret) > 2 else ''}" if len(secret) > 1 else ""
        shown = f": `{line[:80]}`" if line else ""
        out.append(f"it changes how secrets reach jobs or what holds a pull request ({path}, {what}{shown}{more})")
    return out


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--diff", required=True)
    a = p.parse_args()
    try:
        with open(a.diff, encoding="utf-8", errors="replace") as f:
            diff = f.read()
        reasons = holds(diff)
    except (OSError, ValueError) as e:
        print(f"its diff could not be read ({e}), so the Kit's runner rule could not decide")
        return
    for r in reasons:
        print(r)


if __name__ == "__main__":
    sys.exit(main())
