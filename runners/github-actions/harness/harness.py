#!/usr/bin/env python3
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

BOT = "claude[bot]"
HERE = Path(__file__).resolve().parent
KIT = HERE.parent.parent.parent
FIXTURE = HERE / "fixture"


def repo():
    return os.environ.get("HARNESS_REPO", "stevebargelt/kit-harness")


def run_id():
    return os.environ.get("GITHUB_RUN_ID") or datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")


def sh(*args, cwd=None, env=None, check=True):
    p = subprocess.run(args, cwd=cwd, env=env, capture_output=True, text=True)
    if check and p.returncode:
        raise RuntimeError(f"{' '.join(args)} exited {p.returncode}: {p.stderr.strip()}")
    return p.stdout


def api(path, *flags):
    out = sh("gh", "api", path, *flags)
    return json.loads(out) if out.strip() else None


def paged(path):
    return [item for page in json.loads(sh("gh", "api", "--paginate", "--slurp", path)) for item in page]


def now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def wait_for(probe, timeout, interval=15, clock=time.monotonic, sleep=time.sleep):
    end = clock() + timeout
    while True:
        got = probe()
        if got:
            return got
        if clock() >= end:
            raise TimeoutError
        sleep(interval)


def agent_pr_for(prs, issue):
    closes = re.compile(rf"(?i)\b(close[sd]?|fix(e[sd])?|resolve[sd]?)\s+#{issue}\b")
    for pr in prs:
        if pr["user"]["login"] == BOT and closes.search(pr.get("body") or ""):
            return pr
    return None


def flat_runs(pages):
    return [r for page in pages for r in page["workflow_runs"]]


def workflow_runs(path):
    return flat_runs(json.loads(sh("gh", "api", "--paginate", "--slurp", path)))


def called_at(run, workflow, sha):
    want = f"stevebargelt/stevieb-kit/.github/workflows/called-{workflow}@{sha}"
    return any(w["path"] == want for w in run.get("referenced_workflows") or [])


def ended_as(run, jobs, conclusion, want):
    got = {j["name"].split(" / ")[-1]: j.get("conclusion") for j in jobs}
    problems = []
    if run["conclusion"] != conclusion:
        problems.append(f"run {run['html_url']} ended {run['conclusion']}, want {conclusion}")
    if got != want:
        problems.append(f"run {run['html_url']} jobs {got}, want {want}")
    return problems


def dispatched(runs, workflow, since):
    return [r for r in runs if r["path"].endswith(f"/{workflow}") and r["created_at"] >= since and r["event"] == "workflow_dispatch"]


def runs_of(runs, workflow, since):
    return [r for r in runs if r["path"].endswith(f"/{workflow}") and r["created_at"] >= since and r.get("conclusion") != "skipped"]


def settled(runs):
    return bool(runs) and all(r["status"] == "completed" for r in runs)


def answered(jobs):
    return any(j["name"].split(" / ")[-1] == "respond" and j.get("conclusion") != "skipped" for j in jobs)


def resolved(pull, head):
    return pull["head"]["sha"] != head and pull.get("mergeable") is True


def still_held(pr):
    problems = []
    if pr["state"] != "open" or pr.get("merged"):
        problems.append(f"it is {'merged' if pr.get('merged') else pr['state']}")
    if "needs-owner" not in {l["name"] for l in pr["labels"]}:
        problems.append("needs-owner is gone")
    if pr.get("auto_merge"):
        problems.append("auto-merge is on")
    return problems


def usage_totals(annotations):
    total = {"input": 0, "output": 0, "costUsd": 0.0, "runs": 0}
    for a in annotations:
        if a.get("title") != "agent-usage":
            continue
        u = json.loads(a["message"])
        total["input"] += u["input"]
        total["output"] += u["output"]
        total["costUsd"] += u["costUsd"]
        total["runs"] += 1
    return total


def over_ceiling(total, ceiling):
    return bool(ceiling) and total["input"] + total["output"] > int(ceiling)


def stray(issues, comments, since, known):
    made = [i["number"] for i in issues
            if i["user"]["login"] == BOT and i["created_at"] >= since and i["number"] not in known]
    mentions = [c["html_url"] for c in comments
                if c["user"]["login"] == BOT and c["created_at"] >= since and "@claude" in c["body"].lower()]
    return made, mentions


GIT_AUTH = ("-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential")


def clone(into):
    sh("git", *GIT_AUTH, "clone", "-q", f"https://github.com/{repo()}.git", str(into))
    sh("git", "-C", str(into), "config", "--add", "credential.helper", "")
    sh("git", "-C", str(into), "config", "--add", "credential.helper", "!gh auth git-credential")
    sh("git", "-C", str(into), "config", "user.name", "kit-harness")
    sh("git", "-C", str(into), "config", "user.email", "kit-harness@users.noreply.github.com")
    return into


def push(work, message):
    sh("git", "-C", str(work), "add", "-A")
    if sh("git", "-C", str(work), "status", "--porcelain").strip():
        sh("git", "-C", str(work), "commit", "-q", "-m", message)
        sh("git", "-C", str(work), "push", "-q", "origin", "HEAD")


def seed(tmp):
    for kind in ("issue", "pr"):
        for n in json.loads(sh("gh", kind, "list", "-R", repo(), "--state", "open", "--json", "number", "--limit", "200")):
            sh("gh", kind, "close", str(n["number"]), "-R", repo(), check=False)
    work = clone(tmp / "seed")
    shutil.copytree(FIXTURE, work, dirs_exist_ok=True)
    push(work, "harness: reset the fixture")
    sh("gh", "variable", "set", "AGENT_MODEL", "-R", repo(), "--body", "haiku")
    sh("gh", "variable", "set", "AGENT_AUTOMERGE", "-R", repo(), "--body", "true")


def full_sha(sha):
    if not re.fullmatch(r"[0-9a-f]{40}", sha or ""):
        raise ValueError(f"KIT_SHA is not a full commit SHA: {sha!r}")
    return sha


def caller(sha):
    sha = full_sha(sha)
    return f"""name: Agent

on:
  issues:
    types: [labeled, closed]
  pull_request:
    types: [closed]
  workflow_dispatch:
    inputs:
      issue:
        description: Issue number
        required: false
      release:
        description: Start the agent on the issues this closed issue blocks
        required: false

permissions:
  actions: write
  contents: write
  pull-requests: write
  issues: write
  id-token: write
  checks: read
  statuses: read

jobs:
  agent:
    uses: stevebargelt/stevieb-kit/.github/workflows/called-agent.yml@{sha}
    with:
      issue: ${{{{ inputs.issue }}}}
      release: ${{{{ inputs.release }}}}
    secrets:
      CLAUDE_CODE_OAUTH_TOKEN: ${{{{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}}}
"""


def review_caller(sha):
    sha = full_sha(sha)
    return f"""name: Agent review

on:
  pull_request:
    types: [opened, labeled]

permissions:
  actions: write
  contents: write
  pull-requests: write
  issues: write
  id-token: write
  checks: read
  statuses: read

jobs:
  review:
    uses: stevebargelt/stevieb-kit/.github/workflows/called-agent-review.yml@{sha}
    secrets:
      CLAUDE_CODE_OAUTH_TOKEN: ${{{{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}}}
"""


def mention_caller(sha):
    sha = full_sha(sha)
    return f"""name: Agent mention
run-name: "@claude on #${{{{ github.event.issue.number || github.event.pull_request.number }}}}"

on:
  issue_comment:
    types: [created]
  pull_request_review_comment:
    types: [created]
  pull_request_review:
    types: [submitted]

permissions:
  contents: write
  pull-requests: write
  issues: write
  id-token: write
  checks: read
  statuses: read

jobs:
  mention:
    uses: stevebargelt/stevieb-kit/.github/workflows/called-agent-mention.yml@{sha}
    secrets:
      CLAUDE_CODE_OAUTH_TOKEN: ${{{{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}}}
"""


def update_branch_caller(sha):
    sha = full_sha(sha)
    return f"""name: Agent update branch

on:
  push:
    branches: [main]
  workflow_dispatch:
    inputs:
      pr:
        description: Pull request number
        required: true
      review:
        description: Add agent-review once the merge is pushed (its review skipped because the branch was behind)
        required: false
        default: 'false'
      update:
        description: Only merge the default branch in, with no agent (the pull request is behind, not conflicting)
        required: false
        default: 'false'

permissions:
  contents: write
  pull-requests: write
  issues: write
  id-token: write
  actions: write
  checks: read
  statuses: read

jobs:
  update-branch:
    uses: stevebargelt/stevieb-kit/.github/workflows/called-agent-update-branch.yml@{sha}
    with:
      pr: ${{{{ inputs.pr }}}}
      review: ${{{{ inputs.review }}}}
      update: ${{{{ inputs.update }}}}
    secrets:
      CLAUDE_CODE_OAUTH_TOKEN: ${{{{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}}}
      WORKFLOW_INSTALL_TOKEN: ${{{{ secrets.WORKFLOW_INSTALL_TOKEN }}}}
"""


def architecture_caller(sha):
    sha = full_sha(sha)
    return f"""name: Agent architecture review

on:
  schedule:
    - cron: '0 9 * * 1-5'
  workflow_dispatch:

permissions:
  contents: read
  issues: write
  id-token: write
  actions: read

jobs:
  architecture:
    uses: stevebargelt/stevieb-kit/.github/workflows/called-agent-architecture.yml@{sha}
    secrets:
      CLAUDE_CODE_OAUTH_TOKEN: ${{{{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}}}
"""


def settings_check_caller(sha):
    sha = full_sha(sha)
    return f"""name: Agent settings check

on:
  schedule:
    - cron: '23 8 * * 1'
  workflow_dispatch:

permissions:
  contents: read
  issues: write

jobs:
  settings-check:
    uses: stevebargelt/stevieb-kit/.github/workflows/called-agent-settings-check.yml@{sha}
"""


def verify_doctor_caller(sha):
    sha = full_sha(sha)
    return f"""name: Agent verify doctor

on:
  push:
    branches: [main]
    paths: ['.claude/skills/verify-*/**']
  workflow_dispatch:

permissions:
  contents: read
  id-token: write
  actions: write
  checks: read

jobs:
  verify-doctor:
    uses: stevebargelt/stevieb-kit/.github/workflows/called-agent-verify-doctor.yml@{sha}
    secrets:
      CLAUDE_CODE_OAUTH_TOKEN: ${{{{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}}}
"""


def verify_upkeep_caller(sha):
    sha = full_sha(sha)
    return f"""name: Agent verify upkeep

on:
  schedule:
    - cron: '0 9 * * 0'
  workflow_dispatch:

permissions:
  contents: write
  pull-requests: write
  issues: write
  id-token: write
  actions: read

jobs:
  verify-upkeep:
    uses: stevebargelt/stevieb-kit/.github/workflows/called-agent-verify-upkeep.yml@{sha}
    secrets:
      CLAUDE_CODE_OAUTH_TOKEN: ${{{{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}}}
"""


def install_workflows_caller(sha):
    sha = full_sha(sha)
    return f"""name: Agent install workflows

on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read

jobs:
  install-workflows:
    uses: stevebargelt/stevieb-kit/.github/workflows/called-agent-install-workflows.yml@{sha}
    secrets:
      WORKFLOW_INSTALL_TOKEN: ${{{{ secrets.WORKFLOW_INSTALL_TOKEN }}}}
"""


CALLERS = {"agent.yml": caller, "agent-review.yml": review_caller, "agent-mention.yml": mention_caller,
           "agent-update-branch.yml": update_branch_caller, "agent-architecture.yml": architecture_caller,
           "agent-settings-check.yml": settings_check_caller, "agent-verify-doctor.yml": verify_doctor_caller,
           "agent-verify-upkeep.yml": verify_upkeep_caller, "agent-install-workflows.yml": install_workflows_caller}

SCHEDULED = {
    "agent-architecture.yml": ("skipped", {"backlog": "skipped", "review": "skipped"}),
    "agent-settings-check.yml": ("success", {"settings": "success"}),
    "agent-verify-doctor.yml": ("failure", {"pick": "success", "doctor": "failure", "dispatch": "skipped"}),
    "agent-verify-upkeep.yml": ("success", {"plan": "success", "upkeep": "skipped"}),
}

INSTALL_ON = {"pull_request": {"stale": "success", "install": "skipped"},
              "push": {"stale": "skipped", "install": "success"}}


def install(tmp):
    root = tmp / "clones"
    root.mkdir()
    work = clone(root / repo().split("/")[1])
    env = {**os.environ, "AGENT_CLONE_ROOT": str(root)}
    out = subprocess.run([str(KIT / "runners/github-actions/bin/install-agent-action"), repo().split("/")[1]],
                         env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True)
    print(out.stdout + out.stderr)
    found = re.search(rf"https://github.com/{re.escape(repo())}/pull/(\d+)", out.stdout)
    if found:
        sh("gh", "pr", "merge", found.group(1), "-R", repo(), "--admin", "--squash", "--delete-branch")
    sh("git", "-C", str(work), "fetch", "-q", "origin")
    sh("git", "-C", str(work), "reset", "-q", "--hard", "@{u}")
    for name, write in CALLERS.items():
        (work / ".github" / "workflows" / name).write_text(write(os.environ.get("KIT_SHA", "")))
    push(work, f"harness: {', '.join(CALLERS)} call the Kit's called workflows")


def build(journey, title, body, timeout):
    issue = int(sh("gh", "issue", "create", "-R", repo(), "--title", f"harness {run_id()}: {title}",
                   "--body", body).rsplit("/", 1)[1])
    sh("gh", "issue", "edit", str(issue), "-R", repo(), "--add-label", "ready-for-agent")
    def probe():
        labels = [l["name"] for l in api(f"repos/{repo()}/issues/{issue}")["labels"]]
        assert "ready-for-human" not in labels, f"{journey}: issue #{issue} went to ready-for-human"
        return agent_pr_for(paged(f"repos/{repo()}/pulls?state=all&per_page=100"), issue)

    pr = wait_for(probe, timeout)
    print(f"{journey}: issue #{issue} -> PR #{pr['number']}")
    return issue, pr


def journey_build(timeout):
    issue, pr = build("build", "append ok", "Append one line `ok` to the end of file.txt, and make test.sh also assert that the last line of file.txt is `ok`.", timeout)
    return issue, pr["number"]


def journey_review_merge(pr, timeout):
    merged = wait_for(lambda: api(f"repos/{repo()}/pulls/{pr}")["merged"], timeout)
    reviews = api(f"repos/{repo()}/pulls/{pr}/reviews")
    assert merged and reviews, f"PR #{pr}: merged={merged} reviews={len(reviews or [])}"
    print(f"review -> merge: PR #{pr} merged after {len(reviews)} review(s)")


def journey_needs_owner(timeout):
    issue, pr = build("needs-owner", "add owner",
                      "Add one line `owner` right after the first line of file.txt. The owner must read this change before it merges: "
                      "add the `needs-owner` label to your pull request, with a one-line comment saying the owner must read it.",
                      timeout)
    n, branch = pr["number"], pr["head"]["ref"]

    def reviewed():
        runs = runs_of(api(f"repos/{repo()}/actions/runs?event=pull_request&branch={branch}&per_page=50")["workflow_runs"],
                       "agent-review.yml", pr["created_at"])
        return runs if settled(runs) else None

    wait_for(reviewed, timeout)
    problems = still_held(api(f"repos/{repo()}/pulls/{n}"))
    if problems:
        close(issue, n)
    assert not problems, f"needs-owner: PR #{n} after its review: {'; '.join(problems)}"
    print(f"needs-owner: PR #{n} reviewed, still open with needs-owner and auto-merge off")
    return issue, n


def close(issue, pr):
    sh("gh", "pr", "close", str(pr), "-R", repo(), "--delete-branch", check=False)
    sh("gh", "issue", "close", str(issue), "-R", repo(), check=False)


def journey_mention(tmp, timeout):
    work = clone(tmp / "mention")
    branch = f"harness/mention-{run_id()}"
    sh("git", "-C", str(work), "checkout", "-q", "-b", branch)
    (work / "mention.txt").write_text("mention\n")
    push(work, "harness: a branch to mention on")
    pr = int(sh("gh", "pr", "create", "-R", repo(), "--head", branch, "--title", f"harness {run_id()}: mention",
                "--body", "Mention fixture.").rsplit("/", 1)[1])
    head = api(f"repos/{repo()}/pulls/{pr}")["head"]["sha"]
    since = now_iso()
    sh("gh", "pr", "comment", str(pr), "-R", repo(), "--body", "@claude append one line `mentioned` to mention.txt on this branch.")

    def done():
        runs = [r for r in runs_of(api(f"repos/{repo()}/actions/runs?event=issue_comment&per_page=50")["workflow_runs"],
                                   "agent-mention.yml", since)
                if answered(api(f"repos/{repo()}/actions/runs/{r['id']}/jobs")["jobs"])]
        return runs if settled(runs) else None

    runs = wait_for(done, timeout)
    moved = api(f"repos/{repo()}/pulls/{pr}")["head"]["sha"] != head
    sh("gh", "pr", "close", str(pr), "-R", repo(), "--delete-branch", check=False)
    assert len(runs) == 1, f"mention: {len(runs)} runs, want 1"
    assert runs[0]["conclusion"] == "success", f"mention: run {runs[0]['html_url']} {runs[0]['conclusion']}"
    assert moved, f"mention: PR #{pr} head did not move"
    print(f"mention: PR #{pr}, one run, branch moved")


def journey_conflict(tmp, issue, pr, timeout):
    work = clone(tmp / "conflict")
    default = sh("git", "-C", str(work), "rev-parse", "--abbrev-ref", "HEAD").strip()
    branch = api(f"repos/{repo()}/pulls/{pr}")["head"]["ref"]
    sh("git", "-C", str(work), "checkout", "-q", "-b", branch, f"origin/{branch}")
    (work / "conflict.txt").write_text("the pull request's line\n")
    push(work, "harness: the pull request's side of a conflict")
    head = sh("git", "-C", str(work), "rev-parse", "HEAD").strip()
    sh("git", "-C", str(work), "checkout", "-q", default)
    (work / "conflict.txt").write_text(f"{default}'s line\n")
    since = now_iso()
    push(work, f"harness: {default}'s side of a conflict")

    def probe():
        pull = api(f"repos/{repo()}/pulls/{pr}")
        return pull if resolved(pull, head) else None

    wait_for(probe, timeout)
    dispatched = runs_of(api(f"repos/{repo()}/actions/runs?event=workflow_dispatch&per_page=50")["workflow_runs"],
                         "agent-update-branch.yml", since)
    close(issue, pr)
    assert dispatched, f"conflict: PR #{pr} resolved, but no agent-update-branch.yml run was dispatched after the push"
    print(f"conflict: PR #{pr} resolved by {dispatched[0]['html_url']}, head moved and mergeable")


def journey_scheduled(sha, timeout):
    since = now_iso()
    for name in SCHEDULED:
        sh("gh", "workflow", "run", name, "-R", repo())

    def probe():
        runs = workflow_runs(f"repos/{repo()}/actions/runs?event=workflow_dispatch&created=>={since}&per_page=100")
        found = {name: dispatched(runs, name, since) for name in SCHEDULED}
        return found if all(settled(r) for r in found.values()) else None

    found = wait_for(probe, timeout)
    problems = []
    for name, runs in found.items():
        if len(runs) != 1:
            problems.append(f"{name}: {len(runs)} dispatched runs, want 1")
            continue
        run = runs[0]
        if not called_at(run, name, sha):
            problems.append(f"{name}: run {run['html_url']} did not call called-{name} at {sha}")
        jobs = api(f"repos/{repo()}/actions/runs/{run['id']}/jobs")["jobs"]
        problems += [f"{name}: {p}" for p in ended_as(run, jobs, *SCHEDULED[name])]
    assert not problems, "scheduled: " + "; ".join(problems)
    print(f"scheduled: {', '.join(f'{n} {c}' for n, (c, _) in SCHEDULED.items())}, each as its copy ends")


def journey_install_workflows(sha, since, timeout):
    def probe():
        runs = [r for r in workflow_runs(f"repos/{repo()}/actions/workflows/agent-install-workflows.yml/runs?created=>={since}&per_page=100")
                if called_at(r, "agent-install-workflows.yml", sha)]
        return runs if settled(runs) and {r["event"] for r in runs} >= set(INSTALL_ON) else None

    runs = wait_for(probe, timeout)
    problems = []
    for run in runs:
        jobs = api(f"repos/{repo()}/actions/runs/{run['id']}/jobs")["jobs"]
        problems += ended_as(run, jobs, "success", INSTALL_ON.get(run["event"], {}))
    assert not problems, "install-workflows: " + "; ".join(problems)
    print(f"install-workflows: {len(runs)} runs on pull requests and pushes, all green")


def side_effects(since, known):
    issues = [i for i in paged(f"repos/{repo()}/issues?state=all&since={since}&per_page=100") if "pull_request" not in i]
    comments = paged(f"repos/{repo()}/issues/comments?since={since}&per_page=100")
    made, mentions = stray(issues, comments, since, known)
    print(f"side effects: issues by {BOT}: {made or 'none'}; comments with @claude: {mentions or 'none'}")
    return made, mentions


def tokens(since):
    runs = workflow_runs(f"repos/{repo()}/actions/runs?created=>={since}&per_page=100")
    annotations = []
    for r in runs:
        for job in api(f"repos/{repo()}/actions/runs/{r['id']}/jobs")["jobs"]:
            annotations += api(f"repos/{repo()}/check-runs/{job['id']}/annotations") or []
    total = usage_totals(annotations)
    print(f"tokens: {total['input']} in, {total['output']} out over {total['runs']} agent runs (${total['costUsd']:.2f} list)")
    return total


def main():
    step = int(os.environ.get("HARNESS_STEP_TIMEOUT", "1200"))
    since = now_iso()
    with tempfile.TemporaryDirectory() as t:
        tmp = Path(t)
        seed(tmp)
        install(tmp)
        issue, pr = journey_build(step)
        journey_review_merge(pr, step)
        held, owner_pr = journey_needs_owner(step)
        journey_mention(tmp, step)
        journey_conflict(tmp, held, owner_pr, step)
    journey_scheduled(os.environ.get("KIT_SHA", ""), step)
    journey_install_workflows(os.environ.get("KIT_SHA", ""), since, step)
    side_effects(since, {issue, held})
    total = tokens(since)
    if over_ceiling(total, os.environ.get("HARNESS_TOKEN_CEILING")):
        sys.exit(f"tokens over the ceiling {os.environ['HARNESS_TOKEN_CEILING']}")


if __name__ == "__main__":
    main()
