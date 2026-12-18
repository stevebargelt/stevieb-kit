#!/usr/bin/env python3
"""promote.py: decide what promotion does next, so prod receives only commits proven on dev.

Installed by the Kit's runners/github-actions/bin/install-agent-action for an app with a dev
deploy; agent-promote.yml runs it. Change the template in the Kit, not the copy in the app.

  promote.py decide               read the state (JSON, below) on stdin, print the decision
  promote.py state                read main's newest commits from GitHub (gh), print the state
  promote.py next                 state, then decide: what agent-promote.yml runs
  promote.py tell '<decision>'    file what a decision needs, once per commit: a ready-for-human
                                  issue for wait, a ready-for-agent issue for freeze
  promote.py thaw                 read the state on stdin, close each open promotion-frozen issue
                                  once a commit newer than its offending one is dev-proven success

The state is main's commits, newest first, each:
  {"sha": "...", "proven": "success" | "failure" | null, "proven_at": ISO or null,
   "promoted": true when prod runs it (status prod-promoted), "one_way": true when its pull
   request carries the one-way-door label, "approved": true when the owner
   approved its promotion (status promotion-approved), "pr": its pull request number or null}

The decision is one JSON object with an "action":
  nothing   dev has proven nothing newer than what prod runs
  promote   "sha": the newest commit dev proved, reusing the build dev ran
  wait      "sha": a one-way door between prod and the newest proven commit: the owner decides.
            With "why": "reach", prod runs none of the newest DEPTH commits (a one-way door may be
            further back): "sha" is the newest proven commit, and the newest proven commit the
            owner approved is promoted
  freeze    dev's newest proof failed: prod stays where it is until a newer commit is proven;
            "since" lists the commits after the last green one, "offending" the oldest failing
            one, "red_since" when it failed
"""
import json
import os
import re
import subprocess
import sys

STATUS_PROVEN = "dev-proven"
STATUS_PROMOTED = "prod-promoted"
STATUS_APPROVED = "promotion-approved"
DEPTH = 50  # main's newest commits read: when prod runs none of them, promotion waits for the owner


def decide(commits):
    top = next((i for i, c in enumerate(commits) if c.get("promoted")), len(commits))
    pending = commits[:top]  # newer than what prod runs, newest first
    proven = [(i, c) for i, c in enumerate(pending) if c.get("proven")]
    if not proven:
        return {"action": "nothing"}
    i, newest = proven[0]
    if newest["proven"] == "failure":
        green = next((j for j, c in enumerate(commits) if c.get("proven") == "success"), len(commits))
        red = [c for c in commits[:green] if c.get("proven") == "failure"]
        offending = red[-1]
        since = [c["sha"] for c in commits[:green]]
        return {"action": "freeze", "offending": offending["sha"], "pr": offending.get("pr"),
                "red_since": offending.get("proven_at"), "since": since,
                "url": offending.get("url"), "description": offending.get("description"),
                "last_green": commits[green]["sha"] if green < len(commits) else None}
    if top == len(commits) >= DEPTH:
        # Prod runs none of the newest DEPTH commits, so a one-way door may sit further back
        # unseen: the owner picks the commit, by approving it, rather than promoting past it.
        ok = next((c for _, c in proven if c["proven"] == "success" and c.get("approved")), None)
        if ok:
            return {"action": "promote", "sha": ok["sha"], "pr": ok.get("pr")}
        return {"action": "wait", "sha": newest["sha"], "pr": newest.get("pr"), "why": "reach"}
    for c in reversed(pending[i:]):  # oldest first, up to the newest proven commit
        if c.get("one_way") and not c.get("approved"):
            return {"action": "wait", "sha": c["sha"], "pr": c.get("pr")}
    return {"action": "promote", "sha": newest["sha"], "pr": newest.get("pr")}


def tell_plan(d, issues):
    """What to file for a decision, as (kind, title, body, labels); None when it is already filed.
    issues are the promotion issues ({"number", "body", "state"}, open or closed): each commit's
    issue is filed once, so a closed issue is not filed again while the next proof is still to come."""
    a = d["action"]
    if a == "wait" and d.get("why") == "reach":
        marker = "<!-- promotion-reach -->"  # one open at a time, whichever commit is newest
        if any(marker in i["body"] and i["state"] == "OPEN" for i in issues):
            return None
        sha = d["sha"]
        return ("issue", "Promotion waits for the owner: prod is not among main's newest commits",
                f"<!-- promotion-hold: {sha} -->\n{marker}\nProd runs none of main's newest {DEPTH} commits, so a "
                f"one-way door may sit between it and {sha}, the newest commit proven on dev, unseen. Check the "
                f"pull requests merged since prod's commit, then comment `approve` here to promote {sha}; after "
                f"that promotion goes on by itself. Until then prod stays where it is.",
                ["promotion-hold", "ready-for-human"])
    if a == "wait":
        sha = d["sha"]
        marker = f"<!-- promotion-hold: {sha} -->"
        if any(marker in i["body"] for i in issues):
            return None
        pr = f"#{d['pr']}" if d.get("pr") else sha[:7]
        return ("issue", f"Promotion waits for the owner: {pr} is a one-way door",
                f"{marker}\nProd is held before {sha} ({pr}): its pull request carries `one-way-door`, so promotion "
                f"waits for you. Read the pull request, then comment `approve` here to promote it and the green "
                f"commits after it. Until then prod stays on its last promoted commit.",
                ["promotion-hold", "ready-for-human"])
    if a == "freeze":
        sha = d["offending"]
        marker = f"<!-- promotion-frozen: {sha} -->"
        if any(marker in i["body"] for i in issues):
            return None
        pr = f"#{d['pr']}" if d.get("pr") else sha[:7]
        since = "\n".join(f"- {s}" for s in d["since"])
        return ("issue", f"Promotion frozen: dev proof failed after {pr}",
                f"{marker}\n## What\n\nThe dev proof (`dev-proven`) of {sha} ({pr}) failed at {d.get('red_since')}: "
                f"{d.get('description') or 'see the commit status'} ({d.get('url') or 'no run linked'}).\n"
                f"Promotion is frozen: prod stays on its last promoted commit until dev is green again.\n\n"
                f"Last green commit: {d.get('last_green') or 'none in reach'}. Commits since:\n{since}\n\n"
                f"## Done when\n\n- [ ] dev's newest commit is `dev-proven` success again (fix forward).\n",
                ["promotion-frozen", "ready-for-agent"])
    return None


def thaw_plan(commits, issues):
    """The open promotion-frozen issues to close, as (number, comment): each one whose offending
    commit has a newer commit dev-proven success, or is out of reach behind a green commit.
    commits are the state (newest first) and issues the promotion issues ({"number", "body", "state"})."""
    green = next((j for j, c in enumerate(commits) if c.get("proven") == "success"), None)
    if green is None:
        return []
    order = {c["sha"]: j for j, c in enumerate(commits)}
    out = []
    for i in issues:
        m = re.search(r"<!-- promotion-frozen: (\S+) -->", i["body"])
        if i["state"] != "OPEN" or not m or order.get(m.group(1), len(commits)) <= green:
            continue
        out.append((i["number"], f"Dev is green again: {commits[green]['sha']} is `{STATUS_PROVEN}` success, "
                                 f"newer than {m.group(1)}, so promotion goes on."))
    return out


def gh(*args):
    return json.loads(subprocess.run(["gh", "api", *args], check=True, capture_output=True, text=True).stdout)


def run(*args):
    return subprocess.run(args, check=True, capture_output=True, text=True).stdout


def promotion_issues(repo):
    return json.loads(run("gh", "issue", "list", "-R", repo, "--state", "all", "--limit", "100",
                          "--search", "Promotion in:title", "--json", "number,body,state"))


def thaw(repo, commits):
    """Close the open promotion-frozen issues dev's green proof has lifted (thaw_plan)."""
    for number, comment in thaw_plan(commits, promotion_issues(repo)):
        run("gh", "issue", "close", str(number), "-R", repo, "--reason", "completed", "--comment", comment)
        print(f"closed #{number}: {comment}")
    return 0


def tell(repo, d):
    plan = tell_plan(d, promotion_issues(repo))
    if plan is None:
        print("already filed")
        return 0
    _, title, body, labels = plan
    print(run("gh", "issue", "create", "-R", repo, "--title", title, "--body", body, "--label", ",".join(labels)))
    return 0


def state(repo, branch):
    commits = []
    for c in gh(f"repos/{repo}/commits?sha={branch}&per_page={DEPTH}"):
        sha = c["sha"]
        statuses = {}
        for s in gh(f"repos/{repo}/commits/{sha}/statuses?per_page=100"):
            statuses.setdefault(s["context"], s)  # newest first: keep the newest per context
        proven = statuses.get(STATUS_PROVEN)
        proven = proven if proven and proven["state"] in ("success", "failure") else None
        prs = [p for p in gh(f"repos/{repo}/commits/{sha}/pulls") if p.get("merged_at")]
        pr = prs[0] if prs else None
        labels = {l["name"] for l in (pr or {}).get("labels", [])}
        commits.append({
            "sha": sha,
            "proven": proven["state"] if proven else None,
            "proven_at": proven["updated_at"] if proven else None,
            "url": proven.get("target_url") if proven else None,
            "description": proven.get("description") if proven else None,
            "promoted": statuses.get(STATUS_PROMOTED, {}).get("state") == "success",
            "one_way": "one-way-door" in labels,
            "approved": statuses.get(STATUS_APPROVED, {}).get("state") == "success",
            "pr": pr["number"] if pr else None,
        })
    return commits


def main(argv):
    if not argv or argv[0] in ("-h", "--help"):
        print(__doc__)
        return 0
    cmd = argv[0]
    if cmd == "decide":
        print(json.dumps(decide(json.load(sys.stdin))))
    elif cmd == "tell":
        return tell(os.environ["GITHUB_REPOSITORY"], json.loads(argv[1]))
    elif cmd == "thaw":
        return thaw(os.environ["GITHUB_REPOSITORY"], json.load(sys.stdin))
    elif cmd in ("state", "next"):
        s = state(os.environ["GITHUB_REPOSITORY"], os.environ.get("BRANCH", "main"))
        print(json.dumps(s if cmd == "state" else decide(s)))
    else:
        print(f"unknown command {cmd}; see --help", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
