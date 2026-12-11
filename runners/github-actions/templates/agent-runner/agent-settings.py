#!/usr/bin/env python3
"""agent-settings.py: the repository settings the agent runner needs, in one place.

    agent-settings.py want  --repo O/R --ci <ci.yml>                       print the wanted settings (JSON)
    agent-settings.py apply --repo O/R --ci <ci.yml> [--vars-json J]       set what differs (install-agent-action)
    agent-settings.py check --repo O/R --ci <ci.yml> [--vars-json J] [--have F] [--dry-run]
        compare with the repository; on drift, file or update the one `ready-for-human` issue
        titled "Agent runner settings drifted", listing each difference and the command that fixes it.
        --have reads the repository's description from a file instead of GitHub (tests);
        --dry-run prints the issue instead of filing it. With no drift, it closes that issue.

The settings: auto-merge allowed, the default branch protected, the CI checks required on it (the
job names of the app's .github/workflows/ci.yml), the runner's labels, and the verify variables
when the repository has them (AZURE_AGENT_VERIFY_CLIENT_ID wants its tenant and scope beside it).
--vars-json is the repository's variables as a JSON object (a workflow's toJSON(vars)); without
it they come from `gh variable list`. A setting the token cannot read is reported as unreadable,
never as drift, and a run with an unreadable setting leaves an open drift issue open. Installed by the Kit's runners/github-actions/bin/install-agent-action.
"""
import argparse
import json
import re
import subprocess
import sys

TITLE = "Agent runner settings drifted"

LABELS = [
    ("ready-for-agent", "0e8a16", "Fully specified, ready for an AFK agent"),
    ("ready-for-human", "d93f0b", "Requires human implementation"),
    ("agent-working", "fbca04", "The agent is working on this now"),
    ("agent-review", "5319e7", "Run the review agent on this pull request"),
    ("needs-owner", "b60205", "Reviewed by the agent, but merging needs the owner"),
    ("owner-checks", "c5def5", "The one issue that lists every check after a merge"),
    ("grill-ready", "bfd4f2", "Discovery written down: grill it with /grill-with-docs before anyone builds it"),
    ("source:architecture-review", "5319e7", "Proposed by the weekday architecture review (agent-architecture.yml)"),
]

# A verify variable that is set wants these set beside it.
VERIFY_VARS = {"AZURE_AGENT_VERIFY_CLIENT_ID": ["AZURE_AGENT_VERIFY_TENANT_ID", "AZURE_AGENT_VERIFY_SCOPE"]}


def ci_checks(path):
    """The check names a ci.yml reports: each job's name, else its id. Empty without the file."""
    try:
        text = open(path).read()
    except OSError:
        return []
    checks, in_jobs, job = [], False, None
    for line in text.split("\n"):
        if re.match(r"^jobs:\s*$", line):
            in_jobs = True
            continue
        if in_jobs and re.match(r"^\S", line):
            in_jobs = False
        if not in_jobs:
            continue
        m = re.match(r"^  ([A-Za-z0-9_-]+):\s*$", line)
        if m:
            job = m.group(1)
            checks.append(job)
            continue
        m = re.match(r"^    name:\s*['\"]?([^'\"#]*?)['\"]?\s*$", line)
        if m and job and checks and checks[-1] == job and "${{" not in m.group(1):
            checks[-1] = m.group(1)
    return checks


def want(ci, variables):
    w = {"allow_auto_merge": True, "branch_protected": True,
         "required_checks": sorted(ci_checks(ci)), "labels": [name for name, _, _ in LABELS],
         "variables": []}
    for var, beside in VERIFY_VARS.items():
        if variables and variables.get(var):
            w["variables"] += beside
    return w


def gh(*args):
    p = subprocess.run(["gh", *args], capture_output=True, text=True)
    return p.stdout if p.returncode == 0 else None


def gh_json(*args):
    out = gh(*args)
    try:
        return json.loads(out) if out is not None else None
    except json.JSONDecodeError:
        return None


def describe(repo, variables):
    """The repository's description, the same shape a --have file holds."""
    r = gh_json("api", f"repos/{repo}") or {}
    branch = r.get("default_branch", "main")
    b = gh_json("api", f"repos/{repo}/branches/{branch}")
    rules = gh_json("api", f"repos/{repo}/rules/branches/{branch}")
    labels = gh_json("label", "list", "--repo", repo, "--limit", "200", "--json", "name")
    if variables is None:
        vs = gh_json("variable", "list", "--repo", repo, "--json", "name,value")
        variables = {v["name"]: v["value"] for v in vs} if vs is not None else None
    return {"repo": r, "branch": b, "rules": rules, "labels": labels, "variables": variables}


def have(desc):
    """What the repository has, None for what could not be read."""
    repo, b, rules = desc.get("repo") or {}, desc.get("branch"), desc.get("rules")
    checks = None
    if b is not None:
        checks = set(((b.get("protection") or {}).get("required_status_checks") or {}).get("contexts") or [])
        for rule in rules or []:
            if rule.get("type") == "required_status_checks":
                checks |= {c.get("context") for c in (rule.get("parameters") or {}).get("required_status_checks", [])}
    protected = None
    if b is not None:
        protected = bool(b.get("protected")) or any(r.get("type") == "required_status_checks" for r in rules or [])
    labels = desc.get("labels")
    return {"default_branch": repo.get("default_branch", "main"),
            "allow_auto_merge": repo.get("allow_auto_merge"),
            "branch_protected": protected,
            "required_checks": None if checks is None else sorted(checks),
            "labels": None if labels is None else [l["name"] for l in labels],
            "variables": desc.get("variables")}


def differences(repo, w, h):
    """[(what, fix command)] for each setting that differs; unreadable settings say so."""
    out, branch = [], h["default_branch"]
    if h["allow_auto_merge"] is None:
        out.append(("auto-merge allowed: could not be read with this token", None))
    elif h["allow_auto_merge"] is not True:
        out.append(("auto-merge is not allowed (wanted: allowed)", f"gh api -X PATCH repos/{repo} -F allow_auto_merge=true"))
    if h["branch_protected"] is None:
        out.append((f"branch protection on {branch}: could not be read with this token", None))
    elif not h["branch_protected"]:
        body = json.dumps({"required_status_checks": {"strict": False, "contexts": w["required_checks"]},
                           "enforce_admins": False, "required_pull_request_reviews": None, "restrictions": None})
        out.append((f"{branch} has no branch protection (wanted: it requires {', '.join(w['required_checks']) or 'the CI checks'})",
                    f"echo '{body}' | gh api -X PUT repos/{repo}/branches/{branch}/protection --input -"))
    if h["branch_protected"] and h["required_checks"] is not None:
        missing = [c for c in w["required_checks"] if c not in h["required_checks"]]
        if missing:
            args = " ".join(f"-f 'contexts[]={c}'" for c in missing)
            out.append((f"{branch} does not require the check{'s' if len(missing) > 1 else ''} {', '.join(missing)}",
                        f"gh api -X POST repos/{repo}/branches/{branch}/protection/required_status_checks/contexts {args}"))
    if h["labels"] is not None:
        for name, color, desc in LABELS:
            if name not in h["labels"]:
                out.append((f"label {name} is missing", f"gh label create {name} --repo {repo} --color {color} --description \"{desc}\""))
    if h["variables"] is not None:
        for var in w["variables"]:
            if not h["variables"].get(var):
                out.append((f"variable {var} is not set (the verify identity needs it)", f"gh variable set {var} --repo {repo} --body <value>"))
    return out


def issue_body(repo, diffs):
    lines = ["The agent runner's weekly settings check (agent-settings-check.yml) found settings that differ from what "
             "the Kit's `install-agent-action` sets. Run each command, or reinstall the runner; the next check that "
             "finds no drift closes this issue.", ""]
    for what, fix in diffs:
        lines.append(f"- {what}")
        if fix:
            lines += ["  ```", f"  {fix}", "  ```"]
    return "\n".join(lines) + "\n"


def file_issue(repo, body, dry):
    found = gh_json("issue", "list", "--repo", repo, "--state", "open", "--search", f'"{TITLE}" in:title',
                    "--json", "number,title") if not dry else None
    number = next((i["number"] for i in found or [] if i["title"] == TITLE), None)
    if dry:
        print(f"would file or update the issue \"{TITLE}\" (ready-for-human):\n")
        print(body)
        return True
    # A failed write fails the run: a green check that filed nothing hides the drift.
    if number:
        if gh("issue", "edit", str(number), "--repo", repo, "--body", body) is None:
            print(f"could not update #{number}")
            return False
        print(f"updated #{number}")
    else:
        url = gh("issue", "create", "--repo", repo, "--title", TITLE, "--label", "ready-for-human", "--body", body)
        if url is None:
            print(f"could not file the issue \"{TITLE}\"")
            return False
        print(f"filed {url.strip()}")
    return True


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("command", choices=["want", "apply", "check"])
    ap.add_argument("--repo", required=True)
    ap.add_argument("--ci", required=True)
    ap.add_argument("--vars-json")
    ap.add_argument("--have")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    variables = json.loads(a.vars_json) if a.vars_json else None
    if a.have:
        desc = json.load(open(a.have))
    elif a.command == "want":
        desc = {"variables": variables}
    else:
        desc = describe(a.repo, variables)
    w = want(a.ci, desc.get("variables"))
    if a.command == "want":
        print(json.dumps(w, indent=2))
        return 0
    diffs = differences(a.repo, w, have(desc))
    drift = [d for d in diffs if d[1]]
    if a.command == "apply":
        for what, fix in diffs:
            if not fix or "<value>" in fix:
                print(f"settings: {what}")
            elif a.dry_run:
                print(f"settings: {what}; would run: {fix}")
            else:
                ok = subprocess.run(fix, shell=True, capture_output=True).returncode == 0
                print(f"settings: {what}; {'fixed' if ok else 'could not fix, run: ' + fix}")
        if not diffs:
            print("settings: as the runner needs them")
        return 0
    for what, fix in diffs:
        print(f"{'drift' if fix else 'note '}  {what}")
    if not drift:
        print("settings: no drift")
        # Only a week that read every setting may close the issue: an unreadable one may still drift.
        if any(not fix for _, fix in diffs):
            print("settings: some could not be read, so an open drift issue stays open")
        elif a.dry_run:
            print(f"would close the issue \"{TITLE}\" if one is open")
        else:
            for i in gh_json("issue", "list", "--repo", a.repo, "--state", "open", "--search", f'"{TITLE}" in:title',
                             "--json", "number,title") or []:
                if i["title"] == TITLE:
                    gh("issue", "close", str(i["number"]), "--repo", a.repo, "--comment", "The weekly settings check found no drift.")
                    print(f"closed #{i['number']}")
        return 0
    return 0 if file_issue(a.repo, issue_body(a.repo, diffs), a.dry_run) else 1


if __name__ == "__main__":
    sys.exit(main())
