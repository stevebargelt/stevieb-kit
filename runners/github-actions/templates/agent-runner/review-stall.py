#!/usr/bin/env python3
import datetime
import json
import os
import re
import subprocess
import sys

USAGE = """usage:
  review-stall.py record --said <file>                    with PR and REPO set
  review-stall.py due (--issue <n> | --sha <sha> | --sweep)  with REPO set, and STALL_HOURS (default 6)
"""

MARK = "<!-- agent-stall "
MAX_TRIES = {"token": 2}
DEFAULT_TRIES = 3
TOKEN_WAIT = datetime.timedelta(minutes=10)
BOT = "claude[bot]"
TOKEN_RE = re.compile(r"(token|github access|access)\b.{0,80}\b(ran out|run out|runs out|running out|expired?)|minute 50", re.I | re.S)


def gh(*args, ok=(0,)):
    p = subprocess.run(["gh", *args], capture_output=True, text=True)
    if p.returncode not in ok:
        raise RuntimeError(f"gh {' '.join(args)}: {p.stderr.strip() or p.returncode}")
    return p.stdout


def parse_time(s):
    return datetime.datetime.strptime(s, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=datetime.timezone.utc)


def markers(repo, pr):
    out = gh("api", "--paginate", f"repos/{repo}/issues/{pr}/comments",
             "--jq", f'.[] | select(.body | contains({json.dumps(MARK)})) | [.created_at, .body] | @json')
    found = []
    for line in out.splitlines():
        if not line.strip():
            continue
        at, body = json.loads(line)
        m = re.search(re.escape(MARK) + r"(\{.*?\}) -->", body)
        if m:
            try:
                found.append(dict(json.loads(m.group(1)), at=at))
            except ValueError:
                pass
    return sorted(found, key=lambda x: x["at"])


def issue_state(repo, n):
    try:
        state, is_pr, created = gh("api", f"repos/{repo}/issues/{n}", "--jq",
                                   '"\\(.state) \\(.pull_request != null) \\(.created_at)"').split()
    except (RuntimeError, ValueError):
        return None
    return state, is_pr == "true", created


def checks(repo, pr, but_run=None):
    out = gh("pr", "checks", str(pr), "--repo", repo, "--json", "name,bucket,link", ok=(0, 1, 8))
    try:
        found = json.loads(out)
    except ValueError:
        return {}
    own = f"/actions/runs/{but_run}/" if but_run else None
    return {c["name"]: c["bucket"] for c in found if not (own and own in (c.get("link") or ""))}


def named_issues(said, repo):
    refs = re.findall(r"(?:(?<![\w/#])|" + re.escape(repo) + r")#(\d+)\b", said)
    return sorted({int(n) for n in refs})


def key(m):
    return m["reason"] + (":" + ",".join(map(str, m.get("issues", []))) if m["reason"] == "issue" else "")


def classify(said, own, open_issue, pending, repo):
    blockers = [n for n in named_issues(said, repo) if n not in own and open_issue(n)]
    if blockers:
        return {"reason": "issue", "issues": blockers}, "blocked by " + ", ".join(f"#{n}" for n in blockers)
    if pending:
        return {"reason": "check", "checks": sorted(pending)}, "waiting on pending checks: " + ", ".join(sorted(pending))
    if TOKEN_RE.search(said):
        return {"reason": "token"}, "the reviewer's GitHub access ran out mid-review"
    return {"reason": "none"}, "no outside blocker named"


def record(repo, pr, said, run_id=None, since=None):
    view = json.loads(gh("pr", "view", str(pr), "--repo", repo, "--json", "headRefName,headRefOid,closingIssuesReferences,labels"))
    if "needs-owner" in {label["name"] for label in view.get("labels") or []}:
        return {"marker": "", "hold": False, "held": True, "why": "it already waits for the owner (needs-owner)"}
    own = {int(pr)} | {i["number"] for i in view.get("closingIssuesReferences") or []}
    b = re.match(r"agent/(\d+)-", view.get("headRefName", ""))
    if b:
        own.add(int(b.group(1)))

    def open_issue(n):
        s = issue_state(repo, n)
        return s is not None and s[0] == "open" and not s[1] and not (since and s[2] >= since)

    pending = [n for n, bucket in checks(repo, pr, but_run=run_id).items() if bucket == "pending"]
    stall, why = classify(said, own, open_issue, pending, repo)
    stall["sha"] = view.get("headRefOid", "")
    earlier = markers(repo, pr)
    tries = 1
    for m in reversed(earlier):
        if key(m) != key(stall):
            break
        tries += 1
    stall["try"] = tries
    most = MAX_TRIES.get(stall["reason"], DEFAULT_TRIES)
    return {"marker": MARK + json.dumps(stall, separators=(",", ":")) + " -->", "hold": tries >= most, "held": False,
            "why": f"{why} (stall {tries} of {most} for this reason)"}


def review_runs(repo, branch):
    out = gh("api", f"repos/{repo}/actions/workflows/agent-review.yml/runs?branch={branch}&per_page=100",
             "--jq", '.workflow_runs[] | select(.conclusion != "skipped") | .created_at')
    return sorted(line.strip() for line in out.splitlines() if line.strip())


def due(repo, now, issue=None, sha=None, sweep=False, hours=6.0):
    out = gh("api", "--paginate", f"repos/{repo}/pulls?state=open&per_page=100",
             "--jq", '.[] | [.number, .draft, .user.login, .head.ref, .head.sha, ([.labels[].name] | join(","))] | @json')
    picked = []
    for line in out.splitlines():
        if not line.strip():
            continue
        n, draft, login, branch, head, labels = json.loads(line)
        if not draft or login != BOT or "needs-owner" in labels.split(","):
            continue
        runs = review_runs(repo, branch)
        last = runs[-1] if runs else None
        found = markers(repo, n)
        m = found[-1] if found else None
        if m and last and last > m["at"]:
            m = None
        why = None
        if m and m["reason"] == "issue" and (sweep or issue in m.get("issues", [])):
            states = [issue_state(repo, i) for i in m.get("issues", [])]
            if all(s is not None and s[0] == "closed" for s in states):
                why = "every issue its review named is closed: " + ", ".join(f"#{i}" for i in m["issues"])
        elif m and m["reason"] == "check" and (sweep or (sha and sha == head)):
            if not any(b == "pending" for b in checks(repo, n).values()):
                why = "the checks its review waited on finished"
        elif m and m["reason"] == "token" and sweep and now - parse_time(m["at"]) >= TOKEN_WAIT:
            why = "its review ran out of GitHub access: one more run"
        if why is None and sweep:
            quiet = last is None or now - parse_time(last) >= datetime.timedelta(hours=hours)
            if quiet:
                buckets = checks(repo, n).values()
                green = all(b in ("pass", "skipping") for b in buckets)
                clean = gh("pr", "view", str(n), "--repo", repo, "--json", "mergeable", "--jq", ".mergeable").strip() == "MERGEABLE"
                if green and clean:
                    why = f"a clean, green draft with no review for {hours:g} hours"
        if why:
            print(f"#{n}: {why}", file=sys.stderr)
            picked.append(n)
    return picked


def main(argv):
    now_env = os.environ.get("STALL_NOW")
    now = parse_time(now_env) if now_env else datetime.datetime.now(datetime.timezone.utc)
    repo = os.environ["REPO"]
    if argv[:1] == ["record"] and len(argv) == 3 and argv[1] == "--said":
        with open(argv[2], encoding="utf-8", errors="replace") as f:
            said = f.read()
        print(json.dumps(record(repo, os.environ["PR"], said, os.environ.get("GITHUB_RUN_ID"), os.environ.get("REVIEW_SINCE"))))
        return 0
    if argv[:1] == ["due"] and len(argv) in (2, 3):
        hours = float(os.environ.get("STALL_HOURS") or 6)
        if argv[1] == "--issue" and len(argv) == 3:
            picked = due(repo, now, issue=int(argv[2]), hours=hours)
        elif argv[1] == "--sha" and len(argv) == 3:
            picked = due(repo, now, sha=argv[2], hours=hours)
        elif argv[1] == "--sweep" and len(argv) == 2:
            picked = due(repo, now, sweep=True, hours=hours)
        else:
            return usage()
        for n in picked:
            print(n)
        return 0
    return usage()


def usage():
    print(USAGE, file=sys.stderr, end="")
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
