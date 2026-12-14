#!/usr/bin/env python3
"""holds.py: the hold rules a machine can check in a pull request (agent-review.yml).

A hold stays only where no machine can stand in for the owner. This script reads what the pull
request does, not what its author says it does, and prints one line per reason the pull request
must wait for the owner, or nothing when none applies:

  holds.py check --diff <unified diff> --plans <dir> --base <default branch ref> [--root <dir>]
      - a destructive migration: what a pull request adds under migrations/, or SQL under
        supabase/, that drops, renames, deletes or truncates data or changes a column's type,
        or a rewrite of a migration already on main (its lines removed);
      - a Terraform plan (`terraform show -json`, one <root>.json per planned root in <dir>) that
        destroys or replaces a stateful resource (a database, storage account, key vault, managed
        identity and the like), or a root whose plan could not run (<root>.failed in <dir>; a
        resource with prevent_destroy fails the plan, so it holds too);
      - checks loosened: a test file deleted, a test removed or skipped, a coverage, mutation or
        other threshold lowered or removed, an assertion removed from a verify skill's journeys, or
        the review's own rules changed (.github/agent-runner/: this file and the scripts the
        review runs; the review workflow; the coding standards; in the Kit, the publishing of
        its called workflows and the checks on their text, with this file's template and their
        fixtures, the called workflows' and callers' sources, and the tests that run those
        checks: the installer's dry-run test and the staged-workflow move test);
      - in the Kit, a called workflow's source (runners/github-actions/called/<name>.yml, read
        from the checkout at --root, default .) that fails the staged-workflow policy against
        its published copy read from git at --base (.github/workflows/called-<name>.yml on the
        default branch), or adds any trigger or job; a source with no published copy yet, one
        that is a symlink, or a --base git cannot read, holds.

  holds.py called --base <ref> [--root <dir>]
      the last rule alone, on what the checkout changes under runners/github-actions/called/
      against <ref>: Kit CI's check, which prints the reasons (or "no hold") and exits 0, or 1
      when git cannot read <ref>.

  holds.py staged-workflow --name <file name> --staged <file> [--installed <file>]
      the policy a workflow staged under .github/staged-workflows/ must pass to merge without the
      owner (the Kit's docs/adr/0004), read against the copy it replaces on main: no new
      secrets.*, permissions not widened and no job's beyond the workflow's (or beyond what
      that job already had on main), no new
      pull_request_target, workflow_run, issue_comment or repository_dispatch trigger, every
      uses: pinned to a tag or SHA (but a caller's job running the Kit's called workflow at
      main, matched whole), no agent workflow (agent*.yml) and no published called workflow
      (called-*.yml). One line per rule it
      fails; a file that cannot be read as a workflow fails too.

  holds.py owner-steps --body <file> --base <ref> --out <file>
      reads every "🙋 Owner: do this before merging" section in the body, each from its heading
      to the next heading at its level or above, or the end of the body (a heading inside a
      fence or an HTML comment is no heading), writes them whole to --out (empty when the one
      section is the single line "Nothing, merges itself when green.") and prints what it asks:
        nothing   the nothing line, or only a staged workflow's own step;
        session   nothing but blocks of one "Apply this diff to `.claude/skills/<path>`:" line,
                  an optional "Why not automated" line and one fenced diff that only adds to or
                  modifies that regular, non-executable file and applies with `git apply
                  --check` to <ref>;
        power     the same blocks, but one makes a skill gain power (skill_gains_power);
        claude    the same blocks, but one edits .claude/ outside .claude/skills/;
        steps     anything else;
        many      more than one such section;
        missing   no such section.

  holds.py fix-lines <from> <to>
      prints how many lines of code (not tests or docs) the non-merge commits <from>..<to>
      changed on the branch itself (first parent: not main's commits a merge brought in): the
      review's own fixes. Over the workflow's REVIEW_FIX_LINES, they get a second
      review run on the new head before anything merges.

The review loads this file from the base branch (main), never from the pull request's branch,
so a pull request cannot change the rules that review it.
"""
import argparse
import json
import os
import re
import subprocess
import sys
import tempfile

# --- Migrations ---------------------------------------------------------------------------

# Migrations: anything under migrations/, and SQL under supabase/ (not its functions' code).
MIGRATION_PATH = re.compile(r"(^|/)migrations/|(^|/)supabase/.*\.sql$")
# A migration already on main: its lines removed rewrites history the database has run.
APPLIED_MIGRATION = re.compile(r"(^|/)migrations/[^/]*\.sql$|(^|/)migrations/.*/[^/]*\.sql$")
DESTRUCTIVE_SQL = [
    (re.compile(r"\bdrop\s+(table|column|schema|database|view|materialized\s+view|type|function|trigger|policy|sequence|index|constraint)\b", re.I), "drops"),
    (re.compile(r"\brename\s+(column\s+)?(\w+\s+)?to\b|\brename\s+column\b", re.I), "renames"),
    (re.compile(r"\bdelete\s+from\b", re.I), "deletes data"),
    (re.compile(r"\btruncate\b", re.I), "truncates"),
    # COLUMN is optional in ALTER TABLE: "ALTER TABLE t DROP notes" drops a column too.
    (re.compile(r"\balter\s+table\s+(if\s+exists\s+)?(only\s+)?\S+\s+drop\s+(?!constraint\b|default\b|not\b)", re.I), "drops"),
    (re.compile(r"\balter\s+(column\s+)?\S+\s+(set\s+data\s+)?type\b", re.I), "changes a column's type"),
]


def strip_sql_comments(sql):
    return re.sub(r"/\*.*?\*/", " ", re.sub(r"--[^\n]*", "", sql), flags=re.S)


def migration_holds(files):
    reasons = []
    for f in files:
        if not MIGRATION_PATH.search(f["path"]):
            continue
        if APPLIED_MIGRATION.search(f["path"]) and f["removed"] and not f["new"]:
            reasons.append(f"it rewrites a migration already on main ({f['path']})")
            continue
        # The added SQL as one text, so a statement split over lines is read whole.
        code = strip_sql_comments("\n".join(f["added"]))
        for pattern, what in DESTRUCTIVE_SQL:
            m = pattern.search(code)
            if m:
                line = code[code.rfind("\n", 0, m.start()) + 1:].split("\n", 1)[0]
                reasons.append(f"its migration {what} ({f['path']}: {line.strip()[:80]})")
                break
    return reasons


# --- Terraform ----------------------------------------------------------------------------

STATEFUL = re.compile(
    r"(database|db_instance|rds_|_sql|sql_|postgres|mysql|mariadb|cosmosdb|redis|storage|bucket|"
    r"file_share|key_vault|kms_key|user_assigned_identity|managed_identity|"
    r"dynamodb|elasticache|efs_file_system|ebs_volume|disk|bigquery|spanner|firestore|"
    r"supabase_project|backup|recovery_services)", re.I)


def plan_holds(plans_dir):
    reasons = []
    if not plans_dir or not os.path.isdir(plans_dir):
        return reasons
    for name in sorted(os.listdir(plans_dir)):
        path = os.path.join(plans_dir, name)
        if name.endswith(".failed"):
            reasons.append(f"its Terraform plan for {name[:-7]} could not run, so nothing showed what it changes")
            continue
        if not name.endswith(".json"):
            continue
        try:
            with open(path) as fh:
                plan = json.load(fh)
        except (OSError, ValueError):
            reasons.append(f"its Terraform plan {name} could not be read")
            continue
        for rc in plan.get("resource_changes") or []:
            actions = (rc.get("change") or {}).get("actions") or []
            if "delete" not in actions:
                continue
            if rc.get("mode") == "data" or not STATEFUL.search(rc.get("type", "")):
                continue
            verb = "replaces" if "create" in actions else "destroys"
            reasons.append(f"its Terraform plan {verb} {rc.get('address', rc.get('type'))}")
    return reasons


# --- Loosened checks ----------------------------------------------------------------------

TEST_FILE = re.compile(
    r"(^|/)(tests?|spec|__tests__|e2e|[A-Za-z]*Tests|[A-Za-z]*UITests)/|\.(spec|test)\.[a-z]+$|_(test|spec)\.(go|py|rb)$|(^|/)test_[^/]+\.py$")
TEST_DEFINITION = re.compile(
    r"^\s*(it|test|describe)(\.\w+)*\s*\(|^\s*func\s+(Test|test)\w*\s*\(|^\s*(async\s+)?def\s+test_\w*|@Test\b|^\s*#\[test\]")
SKIP = re.compile(
    r"\b(it|test|describe)\.(skip|todo|fixme)\s*\(|\bx(it|describe|test)\s*\(|\bt\.Skip(Now|f)?\s*\(|"
    r"@pytest\.mark\.skip|@unittest\.skip|\bXCTSkip\w*\s*\(|@Disabled\b|#\[ignore\]|\btest\.fixme\b|"
    # .only runs one test and skips every other one in the file.
    r"\b(it|test|describe)\.only\s*\(|\bf(it|describe)\s*\(")
THRESHOLD = re.compile(r"\b(threshold\w*|coverage\w*|fail[_-]under|break|minimum|min_?\w*|high|low|lines|branches|functions|statements|mutation\w*|score)\b", re.I)
# A dependency's version ("^1.2", "1.2.3", "~> 2.0") is not a threshold, whatever the package is
# called; a quoted "80.0" still is.
VERSION = re.compile(r"[\"'](?:[~^<>=]+\s*v?\d|v?\d+\.\d+\.\d+)|~>")
NUMBER = re.compile(r"\d+(?:\.\d+)?")
# A setting whose whole value is a number (`lines: 90,`, `"break": 80`, `fail_under = 85`,
# `threshold: 1%  # drop`, a YAML list item `- lines: 90`), and the keys that name a threshold:
# the whole key, so "highlight.js" is not "high", and "minimist" or "minReplicas" is not a
# minimum. Not read: a key inside an inline object (`{ lines: 90 }`) or a flag
# (`--cov-fail-under=90`); those are left to the reviewer, whose prompt makes a lowered or
# removed threshold, in an inline object or a flag too, a finding (test-holds reads it there).
KEY_NUMBER = re.compile(
    r"""^\s*(?:-\s+)?["']?([\w.-]+)["']?\s*[:=]\s*["']?\d+(?:\.\d+)?%?["']?\s*,?\s*(?:(?://|#).*)?$""")
THRESHOLD_KEY = re.compile(
    r"\w*threshold\w*|\w*coverage\w*|fail[_-]under|break|high|low|lines|branches|functions|statements|"
    r"minimum\w*|min[_-]?(?:lines|branches|functions|statements|score|percent)\w*|mutation\w*|\w*score", re.I)
VERIFY_SKILL = re.compile(r"(^|/)skills/verify[^/]*/")
ASSERTION = re.compile(r"\b(expect|assert\w*|toHave\w*|toBe\w*|toContain|toEqual|must|should|passes if|PASS)\b", re.I)
# The review's own rules. In the Kit also the publishing of its called workflows and the checks
# on their text (ADR 0008): a change to either is a change to the review's rules (#139's gate 3).
REVIEW_RULES = re.compile(
    r"(^|/)\.github/agent-runner/|(^|/)agent-review\.ya?ml$|(^|/)docs/agents/coding-standards\.md$|(^|/)CODING_STANDARDS\.md$"
    r"|^runners/github-actions/bin/(publish-called|check-called|test-publish-called|test-check-called|test-called-grammar|test-install-workflows)$"
    r"|^runners/github-actions/templates/agent-runner/holds\.py$|^runners/github-actions/test/called/"
    r"|^runners/github-actions/(called|callers)/|^runners/github-actions/bin/test-install-dry-run$"
    r"|^\.github/(staged-)?workflows/kit-publish-called\.ya?ml$")
CONFIG = re.compile(r"(^|/)([^/]*\.(json|ya?ml|toml|ini|cfg|config\.[a-z]+|conf\.[a-z]+)|\.[a-z]+rc(\.[a-z]+)?|Makefile|[^/]*\.mk)$")


def numbers(line):
    return [float(n) for n in NUMBER.findall(line)]


def threshold_setting(line):
    """The key of a `key: number` or `key = number` line whose key names a threshold, or None."""
    m = KEY_NUMBER.match(line)
    return m.group(1).lower() if m and THRESHOLD_KEY.fullmatch(m.group(1)) else None


def thresholds_lowered(f):
    """Pairs each removed line with an added line that reads the same but for its numbers, or
    else, for a threshold setting (`lines: 90,`), with an added setting of the same key however
    it is written. A threshold setting removed with none added in its place is a threshold
    removed."""
    added = {NUMBER.sub("#", a).strip(): a for a in f["added"]}
    settings = {}
    for a in f["added"]:
        key = threshold_setting(a)
        if key:
            settings.setdefault(key, a)
    for r in f["removed"]:
        if not THRESHOLD.search(r) or VERSION.search(r):
            continue
        a = added.get(NUMBER.sub("#", r).strip())
        key = threshold_setting(r)
        if a is None and key:
            a = settings.get(key)
            if a is None:
                return f"it removes a threshold ({f['path']}: {r.strip()[:60]})"
        if a is None:
            continue
        if any(new < old for old, new in zip(numbers(r), numbers(a))):
            return f"it lowers a threshold ({f['path']}: {r.strip()[:60]} -> {a.strip()[:60]})"
    return None


def loosened_holds(files):
    reasons = []
    for f in files:
        p = f["path"]
        if REVIEW_RULES.search(p):
            reasons.append(f"it changes the review's own rules ({p})")
            continue
        if TEST_FILE.search(p):
            if f["deleted"]:
                reasons.append(f"it deletes a test file ({p})")
                continue
            gone = sum(1 for l in f["removed"] if TEST_DEFINITION.search(l)) - sum(1 for l in f["added"] if TEST_DEFINITION.search(l))
            if gone > 0:
                reasons.append(f"it removes {gone} test{'s' if gone > 1 else ''} ({p})")
                continue
        skipped = [l for l in f["added"] if SKIP.search(l)]
        if skipped:
            reasons.append(f"it skips a test ({p}: {skipped[0].strip()[:60]})")
            continue
        if VERIFY_SKILL.search(p):
            gone = sum(1 for l in f["removed"] if ASSERTION.search(l)) - sum(1 for l in f["added"] if ASSERTION.search(l))
            if gone > 0 or f["deleted"]:
                reasons.append(f"it makes the verify skill's journeys assert less ({p})")
                continue
        if CONFIG.search(p):
            lowered = thresholds_lowered(f)
            if lowered:
                reasons.append(lowered)
    return reasons


# --- The diff -----------------------------------------------------------------------------


def parse_diff(text):
    """Splits a unified diff (git diff, gh pr diff) into one record per file."""
    files, cur, in_hunk = [], None, False
    for line in text.splitlines():
        if line.startswith("diff --git "):
            m = re.match(r"diff --git a/(.*) b/(.*)$", line)
            cur = {"path": m.group(2) if m else line[11:], "added": [], "removed": [], "deleted": False, "new": False}
            files.append(cur)
            in_hunk = False
        elif cur is None:
            continue
        elif line.startswith("@@"):
            in_hunk = True
        elif in_hunk and line[:1] in ("+", "-"):
            # Inside a hunk, "--- x" is a removed SQL comment, not a file header.
            (cur["added"] if line[0] == "+" else cur["removed"]).append(line[1:])
        elif line.startswith("deleted file mode"):
            cur["deleted"] = True
        elif line.startswith("new file mode"):
            cur["new"] = True
        elif line.startswith("+++ ") or line.startswith("--- "):
            if line.startswith("--- ") and line[4:] == "/dev/null":
                cur["new"] = True
    return files


def check(args):
    with open(args.diff) as fh:
        files = parse_diff(fh.read())
    reasons = migration_holds(files) + plan_holds(args.plans) + called_holds(files, args.root, args.base) + loosened_holds(files)
    for r in reasons:
        print(r)


# --- Staged workflows ---------------------------------------------------------------------

# Triggers that run a workflow with secrets on what someone else wrote.
RISKY_TRIGGERS = ("pull_request_target", "workflow_run", "issue_comment", "repository_dispatch")
# A permission's levels, from least to most.
LEVEL = {"none": 0, "read": 1, "write": 2}
# Every scope a token can hold, for write-all and read-all.
SCOPES = ("actions", "attestations", "checks", "contents", "deployments", "discussions", "id-token",
          "issues", "models", "packages", "pages", "pull-requests", "repository-projects",
          "security-events", "statuses")
READ_ALL = {s: LEVEL["read"] for s in SCOPES}
WRITE_ALL = {s: LEVEL["write"] for s in SCOPES}
LEVEL_NAME = {lvl: name for name, lvl in LEVEL.items()}
# secrets.NAME, secrets['NAME'], or secrets as a whole (secrets.*, toJSON(secrets), secrets[expr]).
# Expressions ignore case, so this does too.
SECRET_REF = re.compile(r"\bsecrets\s*(?:\.\s*([A-Za-z_][\w-]*)|\[\s*['\"]([^'\"]+)['\"]\s*\]|(\.\s*\*|\[|\)|\s*\}\}))", re.I)
# Inside an expression, any `secrets` that is not secrets.NAME or secrets['NAME'] passes the
# whole context somewhere: toJSON(secrets || github), join(secrets, ','), contains(secrets, 'x').
SECRET_WHOLE = re.compile(r"\bsecrets\b(?!\s*(?:\.\s*[A-Za-z_]|\[\s*['\"]))", re.I)
EXPRESSION = re.compile(r"\$\{\{(.*?)\}\}", re.S)
# A tag (v4, v1.2.3, 1.2) or a full commit SHA. A branch name (main, master, a feature branch) is neither.
PINNED = re.compile(r"^(v?\d+(\.\d+)*([-+][\w.]+)?|[0-9a-f]{40})$")
AGENT_WORKFLOW = re.compile(r"^agent[^/]*\.ya?ml$", re.I)
# The Kit's called workflows at main: what every caller runs (the Kit's ADR 0008). Published
# under .github/workflows/ as called-<name>.yml only by the Kit's publish job, from
# runners/github-actions/called/.
KIT_CALLED = re.compile(r"stevebargelt/stevieb-kit/\.github/workflows/called-[a-z0-9][a-z0-9-]*\.yml@main")
PUBLISHED_CALLED = re.compile(r"^called-[^/]*\.ya?ml$", re.I)


def load_workflow(text):
    """The workflow as data, or None when it is not a YAML mapping. YAML reads `on:` as True."""
    import yaml  # PyYAML, on every GitHub-hosted runner
    try:
        data = yaml.safe_load(text)
    except yaml.YAMLError:
        return None
    if not isinstance(data, dict):
        return None
    if True in data:
        # Both `on:` and `"on":` in one file: read the triggers of each.
        unquoted = data.pop(True)
        data["on"] = sorted(triggers(unquoted) | triggers(data["on"])) if "on" in data else unquoted
    return data


def permissions(value):
    """A permissions block as {scope: level}, or None when it is absent (the repository's
    default, which may be write-all). An unknown form reads as write on every scope."""
    if value is None:
        return None
    if value == "write-all":
        return dict(WRITE_ALL)
    if value == "read-all":
        return dict(READ_ALL)
    if value == {} or value == "":
        return {}
    if isinstance(value, dict):
        return {str(k): LEVEL.get(str(v), LEVEL["write"]) for k, v in value.items()}
    return dict(WRITE_ALL)


def wider(new, old):
    """The scopes `new` grants above `old`. Dropping a block for the repository default may widen
    it (that default can be write-all); an old copy that had none is read as read-all (GitHub's
    default for a new repository), so a write the new copy adds still counts."""
    if new is None:
        return [] if old is None else ["the repository default (no permissions block)"]
    old = READ_ALL if old is None else old
    return sorted(f"{s}: {LEVEL_NAME[lvl]}" for s, lvl in new.items() if lvl > old.get(s, 0))


def triggers(on):
    if isinstance(on, str):
        return {on}
    if isinstance(on, (list, dict)):
        return {str(t) for t in on}
    return set()


def yaml_strings(node):
    """Every key and string value in the parsed workflow, with YAML's quoting and escapes undone."""
    if isinstance(node, dict):
        for k, v in node.items():
            yield str(k)
            yield from yaml_strings(v)
    elif isinstance(node, list):
        for v in node:
            yield from yaml_strings(v)
    elif isinstance(node, str):
        yield node


def expressions(node, key=None):
    """Every expression in the parsed workflow: each ${{ }} in a key or string, and each `if:`
    value (an expression with or without ${{ }})."""
    if isinstance(node, dict):
        for k, v in node.items():
            yield from expressions(str(k))
            yield from expressions(v, str(k).lower())
    elif isinstance(node, list):
        for v in node:
            yield from expressions(v)
    elif isinstance(node, str):
        yield from EXPRESSION.findall(node)
        if key == "if":
            yield node


def inherits_secrets(node):
    """Whether any job passes `secrets: inherit`, however it is quoted or written."""
    if isinstance(node, dict):
        return any((str(k).lower() == "secrets" and str(v).strip().lower() == "inherit") or inherits_secrets(v)
                   for k, v in node.items())
    if isinstance(node, list):
        return any(inherits_secrets(v) for v in node)
    return False


def secret_names(text, data):
    """The secrets a workflow reads, from its text and its parsed strings (names ignore case)."""
    names = set()
    for chunk in [text, *yaml_strings(data)]:
        for m in SECRET_REF.finditer(chunk):
            names.add((m.group(1) or m.group(2) or "").upper() or "secrets as a whole")
    if any(SECRET_WHOLE.search(e) for e in expressions(data)):
        names.add("secrets as a whole")
    if inherits_secrets(data):
        names.add("secrets: inherit")
    return names


def uses_refs(data):
    """Every `uses:` in the workflow with where it is: (ref, True) for a reusable workflow job's,
    (ref, False) for a step's."""
    out = []
    for job in (data.get("jobs") or {}).values():
        if not isinstance(job, dict):
            continue
        if isinstance(job.get("uses"), str):
            out.append((job["uses"], True))
        for step in job.get("steps") or []:
            if isinstance(step, dict) and isinstance(step.get("uses"), str):
                out.append((step["uses"], False))
    return out


def loose_uses(data):
    """The `uses:` not pinned to a tag or SHA. The one exception (the Kit's ADR 0008): a caller's
    job that runs one of the Kit's own called workflows at main, matched whole. A step's `uses:`
    of the same text is not a caller's and is held to the rule."""
    return [ref for ref, is_job in uses_refs(data)
            if unpinned(ref) and not (is_job and KIT_CALLED.fullmatch(ref))]


def unpinned(ref):
    if ref.startswith("./"):
        return False  # this repository's own action, at this commit
    if ref.startswith("docker://"):
        # A digest, or a tag held to the same rule as an action's (alpine:3.19, node:20-alpine):
        # latest, main or a missing tag moves.
        image = ref[len("docker://"):]
        if "@sha256:" in image:
            return False
        last = image.split("/")[-1]
        return ":" not in last or not PINNED.match(last.rsplit(":", 1)[1])
    return "@" not in ref or not PINNED.match(ref.rsplit("@", 1)[1])


def workflow_policy(name, staged, installed):
    """The policy rules a staged workflow fails against the one it replaces (None: a new
    workflow), one line each. No line: the staged workflow may merge without the owner."""
    if AGENT_WORKFLOW.match(name):
        return [f"it changes an agent workflow ({name}), which runs the agents and their review"]
    if PUBLISHED_CALLED.match(name):
        return [f"it writes a published called workflow ({name}); change its source in the Kit's runners/github-actions/called/ instead"]
    return text_policy(name, staged, installed)


def text_policy(name, staged, installed):
    """workflow_policy's rules on a workflow's text against the copy it replaces, whatever its name."""
    new = load_workflow(staged)
    old = load_workflow(installed) if installed is not None else {}
    if new is None or old is None:
        return [f"its staged workflow {name} could not be read as a workflow, so the policy could not decide"]
    reasons = []
    added = sorted(secret_names(staged, new) - (secret_names(installed, old) if installed is not None else set()))
    if added:
        reasons.append(f"it references a new secret ({name}: {', '.join(added)})")
    # A new workflow is read against read-all: reading is what CI does, and only a write is new.
    old_top = permissions(old.get("permissions")) if installed is not None else READ_ALL
    new_top = permissions(new.get("permissions"))
    grown = wider(new_top, old_top)
    if grown:
        reasons.append(f"it widens the workflow's permissions ({name}: {', '.join(grown)})")
    old_jobs = old.get("jobs") if isinstance(old.get("jobs"), dict) else {}
    for job_id, job in (new.get("jobs") or {}).items():
        if not isinstance(job, dict) or "permissions" not in job:
            continue
        mine = permissions(job.get("permissions")) or {}
        # Beyond the workflow's own, unless the installed copy of the same job already had them.
        # A workflow with no block of its own is read as read-all, as in wider().
        allowed = dict(new_top if new_top is not None else READ_ALL)
        before = old_jobs.get(job_id) if isinstance(old_jobs.get(job_id), dict) else {}
        for s, lvl in (permissions(before.get("permissions")) or {}).items():
            allowed[s] = max(allowed.get(s, 0), lvl)
        grown = wider(mine, allowed)
        if grown:
            reasons.append(f"its job {job_id} has permissions beyond the workflow's ({name}: {', '.join(grown)})")
    risky = sorted((triggers(new.get("on")) - triggers(old.get("on"))) & set(RISKY_TRIGGERS))
    if risky:
        reasons.append(f"it adds a trigger that runs with secrets on others' input ({name}: {', '.join(risky)})")
    loose = loose_uses(new)
    if loose:
        reasons.append(f"it uses an action not pinned to a tag or SHA ({name}: {', '.join(loose[:3])})")
    return reasons


# A called workflow's source in the Kit (ADR 0008): what the publish job copies to
# .github/workflows/called-<name>.yml on the merge, with no owner's read in between.
CALLED_SOURCE = re.compile(r"^runners/github-actions/called/([^/]+\.ya?ml)$")


def called_policy(name, source, published):
    """The rules a called workflow's source fails against its published copy (None: none yet).
    A staged workflow's policy, plus any trigger added; a source with no published copy holds."""
    label = f"called/{name}"
    if published is None:
        return [f"it adds a called workflow ({label}) with no published copy yet; the owner reads it before the merge publishes it"]
    reasons = text_policy(label, source, published)
    new, old = load_workflow(source), load_workflow(published)
    if new is not None and old is not None:
        added = sorted((triggers(new.get("on")) - triggers(old.get("on"))) - set(RISKY_TRIGGERS))
        if added:
            reasons.append(f"it adds a trigger to a called workflow ({label}: {', '.join(added)})")
        jobs_of = lambda d: set(d.get("jobs") or {}) if isinstance(d.get("jobs"), dict) else set()
        added = sorted(map(str, jobs_of(new) - jobs_of(old)))
        if added:
            reasons.append(f"it adds a job to a called workflow ({label}: {', '.join(added)})")
    return reasons


def git(root, *args):
    return subprocess.run(["git", "-C", root, *args], capture_output=True, text=True)


def called_holds(files, root, base):
    """Each called workflow's source the diff changes, read from the checkout at <root>, judged
    against its published copy on <base> (the default branch, read from git, not the checkout)."""
    changed = [(m.group(1), f["path"]) for f in files for m in [CALLED_SOURCE.match(f["path"])] if m and not f["deleted"]]
    if not changed:
        return []
    if git(root, "rev-parse", "--verify", "--quiet", base + "^{commit}").returncode != 0:
        return [f"the default branch ({base}) could not be read, so the called workflows' policy could not decide"]
    reasons = []
    for name, rel in changed:
        path = os.path.join(root, rel)
        if os.path.islink(path):
            reasons.append(f"its called workflow's source is a symlink (called/{name})")
            continue
        if not os.path.isfile(path):
            reasons.append(f"its called workflow's source could not be read (called/{name}), so the policy could not decide")
            continue
        with open(path, encoding="utf-8") as fh:
            source = fh.read()
        published = f"{base}:.github/workflows/called-{name}"
        shown = git(root, "show", published) if git(root, "cat-file", "-e", published).returncode == 0 else None
        if shown is not None and shown.returncode != 0:
            reasons.append(f"its called workflow's published copy on {base} could not be read (called/{name}), so the policy could not decide")
            continue
        reasons += called_policy(name, source, shown.stdout if shown is not None else None)
    return reasons


def called(args):
    names = git(args.root, "diff", "--no-renames", "--name-only", args.base, "--", "runners/github-actions/called/")
    if names.returncode != 0:
        print(f"the default branch ({args.base}) could not be read, so the called workflows' policy could not decide")
        return 1
    files = [{"path": p, "deleted": not os.path.lexists(os.path.join(args.root, p))} for p in names.stdout.split()]
    reasons = called_holds(files, args.root, args.base)
    for r in reasons:
        print(r)
    if not reasons:
        print(f"no hold: {len(files)} called workflow sources changed against {args.base}")
    return 0


def staged_workflow(args):
    with open(args.staged) as fh:
        staged = fh.read()
    installed = None
    if args.installed:
        with open(args.installed) as fh:
            installed = fh.read()
    for r in workflow_policy(args.name, staged, installed):
        print(r)


# --- The review's own fixes ---------------------------------------------------------------

# Tests (TEST_FILE, the same paths the loosened-check rules read as tests), fixtures and docs.
NOT_CODE = re.compile(TEST_FILE.pattern + r"|(^|/)fixtures/|\.testing\.[a-z]+$|\.(md|snap)$")


def fix_lines(args):
    out = subprocess.run(["git", "log", "--first-parent", "--no-merges", "--numstat", "--format=", f"{args.since}..{args.to}"],
                         capture_output=True, text=True, check=True).stdout
    n = 0
    for line in out.splitlines():
        parts = line.split("\t")
        if len(parts) == 3 and parts[0].isdigit() and not NOT_CODE.search(parts[2]):
            n += int(parts[0]) + int(parts[1])
    print(n)


OWNER_HEADING = re.compile(r"^[#* ]*(🙋 *)?(owner: do this before merging|left undone)", re.I)
OWNER_HEADING_END = re.compile(r"merging|left undone", re.I)
HEADING = re.compile(r"^(#{1,6})(\s|$)")
FENCE_OPEN = re.compile(r"^( *)(`{3,}|~{3,})(.*)$")
FOOTER = re.compile(r"^\s*🤖 Generated with \[Claude Code\]\(https://claude\.(com|ai)/(claude-)?code\)\s*$")
NOTHING = re.compile(r"^\s*\**Nothing, merges itself when green\.?\**\s*$")
STAGED_STEP = re.compile(r"^\s*([0-9]+[.)]|[-*])?\s*read the staged workflow in the diff, then merge\.?\s*$", re.I)
LIST = r"\s*(?:[0-9]+[.)]|[-*])?\s*"
APPLY = re.compile(r"^" + LIST + r"Apply this diff to `(\.claude/[A-Za-z0-9._/-]+)`:\s*$")
WHY = re.compile(r"^\s*\**Why not automated:\**:?\s*the runner may not write `\.claude/`\.\s*$")
HUNK = re.compile(r"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@$")
INDEX = re.compile(r"^index [0-9a-f]{7,40}\.\.[0-9a-f]{7,40}( 100644)?$")


def fence_close(line, mark):
    l = line.strip()
    return len(l) >= len(mark) and set(l) == {mark[0]}


def fence_open(line):
    m = FENCE_OPEN.match(line)
    return m if m and not (m.group(2)[0] == "`" and "`" in m.group(3)) else None


def owner_sections(body):
    sections, mark, start, comment = [], "", None, False
    for line in body.split("\n"):
        line = line.rstrip("\r")
        if start is not None:
            if not mark and not comment and (m := HEADING.match(line)) and len(m.group(1)) <= start:
                start = None
            else:
                if comment:
                    comment = "-->" not in line
                elif mark and fence_close(line, mark):
                    mark = ""
                elif not mark and (m := fence_open(line)):
                    mark = m.group(2)
                elif not mark and "<!--" in line:
                    comment = "-->" not in line.split("<!--")[-1]
                elif not mark and FOOTER.match(line):
                    continue
                sections[-1].append(line)
                continue
        if comment:
            comment = "-->" not in line
            continue
        if mark:
            if fence_close(line, mark):
                mark = ""
            continue
        if m := fence_open(line):
            mark = m.group(2)
            continue
        if "<!--" in line:
            comment = "-->" not in line.split("<!--")[-1]
            continue
        if OWNER_HEADING.match(line):
            h = HEADING.match(line)
            start = len(h.group(1)) if h else 7
            rest = line[OWNER_HEADING_END.search(line).end():].lstrip("*: ")
            sections.append([rest] if rest.strip() else [])
    for section in sections:
        while section and not section[0].strip():
            section.pop(0)
        while section and not section[-1].strip():
            section.pop()
    return sections


def diff_of(lines, path):
    p = re.escape(path)
    i, new = 0, False
    if i < len(lines) and lines[i].startswith("diff "):
        if not re.fullmatch(rf"diff --git a/{p} b/{p}", lines[i]):
            return None
        i += 1
        if i < len(lines) and lines[i] == "new file mode 100644":
            new = True
            i += 1
        if i < len(lines) and lines[i].startswith("index "):
            if not INDEX.match(lines[i]):
                return None
            i += 1
    if i + 1 >= len(lines):
        return None
    head = i
    old_ok = lines[i] == f"--- a/{path}" and not new
    if lines[i] == "--- /dev/null":
        old_ok, new = True, True
    if not old_ok or lines[i + 1] != f"+++ b/{path}":
        return None
    i += 2
    hunks = 0
    while i < len(lines):
        h = HUNK.match(lines[i])
        if not h:
            return None
        old = int(h.group(2) if h.group(2) is not None else 1)
        add = int(h.group(4) if h.group(4) is not None else 1)
        if new and (h.group(1), old) != ("0", 0):
            return None
        i += 1
        hunks += 1
        while old or add:
            if i >= len(lines):
                return None
            c = lines[i][:1]
            if c in (" ", ""):
                old, add = old - 1, add - 1
            elif c == "-":
                old -= 1
            elif c == "+":
                add -= 1
            else:
                return None
            i += 1
            if i < len(lines) and lines[i] == "\\ No newline at end of file":
                i += 1
    if not hunks:
        return None
    return "\n".join(lines[head:]) + "\n", new


def applied(patch, path, new, base):
    """The file's text on <base> ("" for a new file) and after the patch, or None when the
    patch does not apply there to a regular, non-executable file."""
    with tempfile.TemporaryDirectory() as tmp:
        env = dict(os.environ, GIT_INDEX_FILE=os.path.join(tmp, "index"))
        subprocess.run(["git", "read-tree", base], env=env, check=True, capture_output=True)
        listed = subprocess.run(["git", "ls-files", "-s", "--", path], env=env, check=True, capture_output=True, text=True).stdout
        if new != (listed == "") or (listed and not listed.startswith("100644 ")):
            return None
        before = "" if new else subprocess.run(["git", "show", ":" + path], env=env, check=True, capture_output=True, text=True).stdout
        if subprocess.run(["git", "apply", "--cached", "-"], input=patch, env=env, capture_output=True, text=True).returncode != 0:
            return None
        after = subprocess.run(["git", "show", ":" + path], env=env, check=True, capture_output=True, text=True).stdout
        return before, after


SKILL_KEYS = {"name", "description", "allowed-tools", "hooks", "model", "license", "metadata", "argument-hint",
              "disable-model-invocation", "user-invocable", "when_to_use", "version"}
COMMAND = re.compile(r"!`")


def frontmatter(text):
    """A SKILL.md's frontmatter as a mapping ({} for none); ValueError when it cannot be read,
    holds a duplicate key, or a key SKILL_KEYS does not know."""
    import yaml  # PyYAML, on every GitHub-hosted runner

    class Strict(yaml.SafeLoader):
        pass

    def mapping(loader, node, deep=False):
        keys = [loader.construct_object(k, deep=deep) for k, _ in node.value]
        if len(keys) != len(set(map(repr, keys))):
            raise ValueError("a duplicate key")
        return loader.construct_mapping(node, deep=deep)

    Strict.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG, mapping)
    lines = text.split("\n")
    if not lines or lines[0].rstrip() != "---":
        return {}
    end = next((i for i in range(1, len(lines)) if lines[i].rstrip() in ("---", "...")), None)
    if end is None:
        raise ValueError("no end")
    try:
        data = yaml.load("\n".join(lines[1:end]), Loader=Strict)
    except yaml.YAMLError as e:
        raise ValueError(str(e))
    data = {} if data is None else data
    if not isinstance(data, dict) or not all(isinstance(k, str) and k in SKILL_KEYS for k in data):
        raise ValueError("a key it does not know")
    return data


def tools_of(v):
    if v is None:
        return set()
    if isinstance(v, str):
        return {t for t in re.split(r",|\s+(?![^()]*\))", v) if t.strip()}
    if isinstance(v, list) and all(isinstance(t, str) for t in v):
        return {t.strip() for t in v}
    raise ValueError("allowed-tools it cannot read")


def hooks_of(v):
    if v is None:
        return set()
    if not isinstance(v, dict) or not all(isinstance(e, list) for e in v.values()):
        raise ValueError("hooks it cannot read")
    return {json.dumps([k, e], sort_keys=True) for k, es in v.items() for e in es}


def skill_gains_power(path, before, after):
    """Why a skill file's change from <before> ("" for none) to <after> takes effect on the
    machine that loads it without asking, or None. Gaining power: emptying the file, adding or
    changing a !`command` line, or, in a SKILL.md, frontmatter that cannot be read or adds to
    allowed-tools or hooks."""
    if not after.strip():
        return "it empties the file"
    old = [l for l in before.split("\n") if COMMAND.search(l)]
    if any(COMMAND.search(l) and l not in old for l in after.split("\n")):
        return "it adds a !`command` line"
    if os.path.basename(path) != "SKILL.md":
        return None
    try:
        new = frontmatter(after)
        new_tools, new_hooks = tools_of(new.get("allowed-tools")), hooks_of(new.get("hooks"))
    except ValueError as e:
        return f"its frontmatter cannot be read ({e})"
    try:
        old = frontmatter(before)
        old_tools, old_hooks = tools_of(old.get("allowed-tools")), hooks_of(old.get("hooks"))
    except ValueError:
        old_tools, old_hooks = set(), set()
    if not new_tools <= old_tools:
        return "it adds to allowed-tools"
    if not new_hooks <= old_hooks:
        return "it adds hooks"
    return None


def path_ok(path):
    return all(x not in ("", ".", "..") for x in path.split("/"))


def owner_kind(section, base):
    if section is None:
        return "missing"
    if len(section) == 1 and NOTHING.match(section[0]):
        return "nothing"
    rest = [l for l in section if not STAGED_STEP.match(l)]
    if len(rest) < len(section) and not any(l.strip() for l in rest):
        return "nothing"
    i, paths, skills, power = 0, set(), True, False
    while i < len(rest):
        if not rest[i].strip():
            i += 1
            continue
        a = APPLY.match(rest[i])
        if not a or not path_ok(a.group(1)) or a.group(1) in paths:
            return "steps"
        path = a.group(1)
        paths.add(path)
        i += 1
        why = False
        if i < len(rest) and WHY.match(rest[i]):
            why, i = True, i + 1
        f = fence_open(rest[i]) if i < len(rest) else None
        if not f or f.group(3).strip() not in ("diff", "patch"):
            return "steps"
        indent, mark, i, body = len(f.group(1)), f.group(2), i + 1, []
        while i < len(rest) and not fence_close(rest[i], mark):
            l = rest[i]
            body.append(l[min(indent, len(l) - len(l.lstrip(" "))):])
            i += 1
        if i >= len(rest):
            return "steps"
        i += 1
        if not why and i < len(rest) and WHY.match(rest[i]):
            i += 1
        got = diff_of(body, path)
        if got is None:
            return "steps"
        patch, new = got
        try:
            texts = applied(patch, path, new, base)
        except (subprocess.CalledProcessError, OSError, UnicodeDecodeError):
            return "steps"
        if texts is None:
            return "steps"
        if not path.startswith(".claude/skills/"):
            skills = False
        elif skill_gains_power(path, *texts):
            power = True
    if not paths:
        return "steps"
    return "power" if power else "session" if skills else "claude"


def owner_steps(args):
    with open(args.body, encoding="utf-8") as f:
        sections = owner_sections(f.read())
    if len(sections) > 1:
        kind, shown = "many", [l for s in sections for l in s + [""]][:-1]
    else:
        section = sections[0] if sections else None
        kind = owner_kind(section, args.base)
        shown = [] if section is None or (len(section) == 1 and NOTHING.match(section[0])) else section
    with open(args.out, "w", encoding="utf-8") as f:
        f.write("".join(l + "\n" for l in shown))
    print(kind)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("check", help="print one line per hold reason")
    c.add_argument("--diff", required=True, help="the pull request's unified diff against its base")
    c.add_argument("--plans", required=True, help="folder of <root>.json Terraform plans and <root>.failed markers")
    c.add_argument("--root", default=".", help="the pull request's checkout, where a called workflow's source is read (the Kit)")
    c.add_argument("--base", required=True, help="the default branch's ref (origin/main), where a called workflow's published copy is read")
    c.set_defaults(func=check)
    k = sub.add_parser("called", help="print the called workflows' policy on the checkout's changes against --base (Kit CI)")
    k.add_argument("--base", required=True, help="the default branch's commit (origin/main)")
    k.add_argument("--root", default=".", help="the Kit's checkout")
    k.set_defaults(func=called)
    w = sub.add_parser("staged-workflow", help="print one line per policy rule a staged workflow fails")
    w.add_argument("--name", required=True, help="the workflow's file name (ci.yml)")
    w.add_argument("--staged", required=True, help="the staged copy (.github/staged-workflows/<name>)")
    w.add_argument("--installed", default="", help="the installed copy on the base branch; empty for a new workflow")
    w.set_defaults(func=staged_workflow)
    o = sub.add_parser("owner-steps", help="write the body's Owner section and print what it asks")
    o.add_argument("--body", required=True, help="the pull request's body")
    o.add_argument("--base", required=True, help="the base branch's ref, which a .claude/ diff must apply to")
    o.add_argument("--out", required=True, help="where the Owner section goes, whole")
    o.set_defaults(func=owner_steps)
    f = sub.add_parser("fix-lines", help="count the lines of code commits <since>..<to> changed")
    f.add_argument("since")
    f.add_argument("to")
    f.set_defaults(func=fix_lines)
    args = ap.parse_args()
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
