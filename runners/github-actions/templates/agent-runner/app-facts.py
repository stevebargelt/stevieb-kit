#!/usr/bin/env python3
"""app-facts: everything an app differs by, as data (the Kit's #162, #164).

    app-facts.py <checkout> [--visibility PUBLIC|PRIVATE|INTERNAL] [--vars <file>] [--var NAME=VALUE ...]

Reads only the checkout (its tracked files, or every file when it is not a git work tree; a
symlink is never followed) and
the repository's variables it is given: --vars is a JSON object of them (a workflow's
`${{ toJSON(vars) }}`), --var adds one. A variable not given is unset, once any is given. It calls
no API and needs no token. It prints one JSON object:

  visibility           PUBLIC, PRIVATE or INTERNAL, as given (INTERNAL runs as PRIVATE does)
  toolchain            what to set up: xcode, node and go, each null when the app has none
  runner               the default runner, the macOS runner and the paths that pick it, whether
                       all work runs on macOS, and the verify Doctor's runner
  verify_skills        the app's verify skills, and whether the Skill tool can load each
  hold_paths           the paths whose changes always wait for the owner
  mutation             whether the app has a mutation workflow, whose findings the review acts on
  terraform_roots      the folders the review plans
  vercel               the web app on Vercel: its vercel.json, folder and Node version, or null;
                       its source_env (where its Vercel token lives) is always unknown here;
                       its bypass: the repository secret agents send past Deployment
                       Protection, and the workflows whose Claude jobs hold it (#219)
  dev_deploy_workflow  the name of the workflow that deploys dev, or null
  promotion            whether promotion applies (it does with a dev deploy)
  opt_ins              macos (AGENT_RUNNER=macos, public only) and claude_login (AGENT_CLAUDE_LOGIN)
  azure                reader (AZURE_READER_CLIENT_ID) and verify_identity
                       (AZURE_AGENT_VERIFY_CLIENT_ID)
  rules                the rules an agent run is told about its app, by name
  notes                what the owner should know, as the installer prints them

A fact it cannot work out from what it was given is {"unknown": "<why>"}, never a guess, and so is
every fact that rests on it: without --visibility, the runner, rules and notes of an app with an
Xcode project or AGENT_RUNNER=macos, and that opt-in; without any variables, the opt-ins, Azure,
the runner, the rules and the notes. A file name that is not valid UTF-8 is printed with U+FFFD in
place of what was not.

The installer (bin/install-agent-action) works out the same facts from the app's default branch;
bin/test-app-facts proves the two agree on every fixture.
"""
import json
import os
import re
import subprocess
import sys

MACOS = "macos-26"
LINUX = "ubuntu-latest"


# The workflows whose Claude jobs open a deployment, so hold the Vercel bypass (the Kit's #219):
# not agent-architecture.yml, agent-docs.yml, agent-update-branch.yml, nor agent-promote.yml (no
# Claude step).
BYPASS_WORKFLOWS = ["agent-checks.yml", "agent-mention.yml", "agent-review.yml", "agent-verify-doctor.yml",
                    "agent-verify-upkeep.yml", "agent.yml"]


def unknown(why):
    return {"unknown": why}


def is_unknown(v):
    return isinstance(v, dict) and set(v) == {"unknown"}


class Checkout:
    def __init__(self, root):
        self.root = root
        self.files = self._files()

    def _files(self):
        git = subprocess.run(["git", "-C", self.root, "ls-files", "-z"], capture_output=True)
        inside = subprocess.run(["git", "-C", self.root, "rev-parse", "--show-toplevel"], capture_output=True, text=True)
        if git.returncode == 0 and inside.stdout.strip() == os.path.realpath(self.root):
            # A name that is not valid UTF-8 stays readable: surrogateescape, as the file system does.
            names = [os.fsdecode(n) for n in git.stdout.split(b"\0") if n]
        else:
            names = []
            for d, dirs, files in os.walk(self.root):
                dirs[:] = [x for x in dirs if x != ".git"]
                names += [os.path.relpath(os.path.join(d, f), self.root) for f in files]
        # git ls-tree's order, which the installer reads in.
        return sorted(names, key=os.fsencode)

    def has(self, pattern):
        return any(re.search(pattern, f) for f in self.files)

    def first(self, pattern):
        return next((f for f in self.files if re.search(pattern, f)), None)

    def read(self, name):
        """The file's text, or "" when it is not a file inside the checkout: a symlink is never
        followed (the installer reads its blob, the link's target, not what it points to)."""
        path = os.path.join(self.root, name)
        inside = os.path.realpath(path).startswith(os.path.realpath(self.root) + os.sep)
        if os.path.islink(path) or not inside:
            return ""
        try:
            with open(path, encoding="utf-8", errors="replace") as f:
                return f.read()
        except OSError:
            return ""


def env_value(text, name, pattern=r"([^'\" #]+)"):
    """The first `NAME: value` in text, as the installer's sed reads it."""
    for line in text.splitlines():
        m = re.match(rf"^\s*{name}:\s*['\"]?{pattern}", line)
        if m:
            return m.group(1)
    return ""


def ere_escape(text):
    """text as a literal in an extended regex, escaped as the installer escapes it."""
    return re.sub(r"[][\\.^$|?*+(){}]", lambda m: "\\" + m.group(0), text)


def clean(value):
    """value with every string made valid UTF-8: a name that was not shows U+FFFD where it was not."""
    if isinstance(value, str):
        return value.encode("utf-8", "surrogateescape").decode("utf-8", "replace")
    if isinstance(value, list):
        return [clean(v) for v in value]
    if isinstance(value, dict):
        return {k: clean(v) for k, v in value.items()}
    return value


def workflow_name(line):
    """The name a `name:` line gives, as the installer's sed reads it, or None. The same as
    re.match(r"^name:\\s*['"]?([^'"]*)['"]?\\s*$", line), read in one pass: that regex backtracks
    through runs of spaces, and a few thousand of them took it half a minute."""
    m = re.match(r"name:\s*", line)
    if not m:
        return None
    start = m.end() + (line[m.end():m.end() + 1] in ("'", '"'))
    end = start
    while end < len(line) and line[end] not in "'\"":
        end += 1
    after = end + (end < len(line))
    return line[start:end] if re.fullmatch(r"\s*", line[after:]) else None


def dirname(path):
    d = os.path.dirname(path)
    return d or "."


def facts(root, visibility=None, variables=None):
    c = Checkout(root)
    ci = c.read(".github/workflows/ci.yml") if ".github/workflows/ci.yml" in c.files else ""
    # Every workflow on the default branch but the agent's own, ci.yml first.
    own = [f for f in c.files if re.fullmatch(r"\.github/workflows/[^/]+\.ya?ml", f)]
    others = [f for f in own if not re.search(r"/(ci|agent[^/]*)\.ya?ml$", f)]
    workflows = "\n".join([ci] + [c.read(f) for f in others])
    var = (lambda n: (variables or {}).get(n, "") or "") if variables is not None else None
    notes = []
    no_vars = "no repository variables were given, and AGENT_RUNNER, AGENT_CLAUDE_LOGIN and the Azure variables decide it"
    no_vis = "the repository's visibility was not given: macOS runs only in a public repository"

    # --- Xcode, and the runner it picks -------------------------------------------------------
    xcode = None
    macos_paths = ""
    runner_unknown = None
    if c.has(r"\.xcodeproj/"):
        if visibility is None:
            xcode = unknown(no_vis)
            runner_unknown = no_vis
        elif visibility == "PUBLIC":
            app = env_value(workflows, "XCODE_APP") or None
            if not app:
                notes.append("Xcode project found but no workflow names XCODE_APP: the runner's default Xcode is used.")
            sim = env_value(workflows, "IOS_SIMULATOR", r"([^'\"#]*[^'\" #])")
            dest = f"platform=iOS Simulator,name={sim},OS=latest" if sim else "generic/platform=iOS Simulator"
            proj = re.match(r"(?s)^.*\.xcodeproj/", c.first(r"\.xcodeproj/")).group(0).rstrip("/")
            xcdir = dirname(proj)
            if xcdir == ".":
                xcdir = dirname(c.first(r"\.swift$") or "")
            paths = [xcdir]
            for f in own:
                if re.search(r"/agent[^/]*\.ya?ml$", f):
                    continue
                wf = c.read(f)
                if not re.search(rf"^\s*-\s*['\"]?{re.escape(xcdir)}/\*\*", wf, re.M):
                    continue
                paths += re.findall(r"^\s*-\s*['\"]?([^'\" ]+)/\*\*['\"]?\s*$", wf, re.M)
            # Code point order, which the installer's `LC_ALL=C sort` gives on Linux and macOS alike.
            macos_paths = "|".join("^" + ere_escape(p) + "/" for p in sorted(set(p for p in paths if p)))
            xcode = {"project": proj, "scheme": os.path.basename(proj)[: -len(".xcodeproj")],
                     "xcode_app": app, "destination": dest}
        else:
            notes.append("Swift/Xcode found in a private repo: macOS runners cost 10x minutes there, so the agent runs on Linux and cannot build Swift.")

    # --- the macOS opt-in ---------------------------------------------------------------------
    macos_all = False
    opt_ins = None
    # Why the notes cannot be worked out: a note the installer would print rests on an unknown.
    notes_unknown = no_vis if c.has(r"\.xcodeproj/") and visibility is None else None
    if var is None:
        runner_unknown = runner_unknown or no_vars
        notes_unknown = notes_unknown or no_vars
    else:
        wanted = var("AGENT_RUNNER")
        if wanted == "macos":
            if visibility is None:
                runner_unknown = no_vis
                notes_unknown = no_vis
                macos_all = unknown(no_vis)
            elif visibility == "PUBLIC":
                macos_all = True
            else:
                notes.append("AGENT_RUNNER is macos but the repository is private: macOS runners cost 10x minutes there, so every agent job stays on Linux. Make the repository public, or unset AGENT_RUNNER.")
        elif wanted:
            notes.append(f"AGENT_RUNNER is '{wanted}', which the installer does not know (only macos): every agent job stays on Linux.")
        opt_ins = {"macos": macos_all, "claude_login": var("AGENT_CLAUDE_LOGIN") == "true"}

    if runner_unknown:
        runner = unknown(runner_unknown)
    else:
        on_mac = bool(isinstance(xcode, dict) and xcode) or macos_all is True
        runner = {"default": MACOS if on_mac else LINUX, "macos": MACOS if on_mac else None,
                  "macos_paths": macos_paths, "macos_always": macos_all,
                  "doctor": MACOS if macos_all else LINUX}

    # --- Node and Go --------------------------------------------------------------------------
    node = None
    if "package.json" in c.files:
        if ".nvmrc" in c.files:
            version = {"file": ".nvmrc"}
        elif ".node-version" in c.files:
            version = {"file": ".node-version"}
        elif env_value(ci, "NODE_VERSION"):
            version = {"value": env_value(ci, "NODE_VERSION")}
        else:
            version = {"value": "24"}
        declared = next((m.group(1) for m in (re.match(r'.*"packageManager"\s*:\s*"([a-z]+)@', l)
                         for l in c.read("package.json").splitlines()) if m), "")
        pm = declared or ("pnpm" if "pnpm-lock.yaml" in c.files else "yarn" if "yarn.lock" in c.files else "npm")
        cache = None
        pm_version = None
        if pm == "pnpm":
            pm_version = "packageManager" if declared else "10"
            locked = "pnpm-lock.yaml" in c.files
            install, cache = ("pnpm install --frozen-lockfile", "pnpm") if locked else ("pnpm install", None)
        elif pm == "yarn":
            install = "yarn install"
        else:
            locked = "package-lock.json" in c.files
            install, cache = ("npm ci", "npm") if locked else ("npm install", None)
        node = {"version": version, "package_manager": pm, "package_manager_version": pm_version,
                "install": install, "cache": cache}

    go = None
    mods = [f for f in c.files if re.search(r"(^|/)go\.mod$", f)]
    if mods:
        go = {"version_file": mods[0]}
        if len(mods) > 1:
            notes.append(f"Go version taken from {mods[0]}; the app has several go.mod files.")

    if not node and not go and not xcode:
        notes.append("No Node or Go found: the workflows set up no toolchain.")

    # --- holds, Terraform, mutation -----------------------------------------------------------
    hold = r"^\.github/workflows/"
    if c.has(r"(^|/)stryker\.(conf|config)\."):
        hold += r"|(^|/)stryker\."
    if c.has(r"^tools/mutation/"):
        hold += r"|^tools/mutation/"
    tf_roots = sorted({dirname(f) for f in c.files if f.endswith(".tf") and not re.search(r"(^|/)modules/", f)})

    # --- Azure --------------------------------------------------------------------------------
    azure = unknown(no_vars) if var is None else {
        "reader": bool(var("AZURE_READER_CLIENT_ID")),
        "verify_identity": bool(var("AZURE_AGENT_VERIFY_CLIENT_ID")),
    }

    # --- Vercel -------------------------------------------------------------------------------
    vercel = None
    configs = sorted((f for f in c.files if re.search(r"(^|/)vercel\.json$", f) and "node_modules/" not in f),
                     key=lambda f: (len(f), f))
    if configs:
        vdir = dirname(configs[0])
        if vdir != "." and f"{vdir}/.nvmrc" in c.files:
            vnode = {"file": f"{vdir}/.nvmrc"}
        elif ".nvmrc" in c.files:
            vnode = {"file": ".nvmrc"}
        else:
            vnode = {"value": "24"}
        # The environment agent-vercel-bootstrap.yml fills vercel-preview from: the installer
        # reads it from the repository's GitHub environments, which are not in the checkout.
        vercel = {"config": configs[0], "dir": vdir, "node": vnode,
                  "source_env": unknown("read from the repository's GitHub environments, which app facts is not given"),
                  "bypass": {"secret": "VERCEL_AUTOMATION_BYPASS_SECRET", "workflows": BYPASS_WORKFLOWS}}

    # --- the dev deploy -----------------------------------------------------------------------
    names = [n for n in map(workflow_name, workflows.splitlines()) if n is not None]
    deploy = next((n for n in names if re.search(r"deploy.*dev|dev.*deploy", n, re.I)), None)

    # --- verify skills ------------------------------------------------------------------------
    skills = []
    for s in c.files:
        if not re.fullmatch(r"\.claude/skills/verify-[^/]+/SKILL\.md", s):
            continue
        # Read as the installer reads it: line by line (c.read's text mode turns a CRLF into \n),
        # only the frontmatter, and the value any YAML true (true, True, TRUE), bare or quoted,
        # with an optional comment (YAML's # needs whitespace before it, so true#x is a string).
        lines = c.read(s).split("\n")
        front = []
        if lines[0] == "---":
            for l in lines[1:]:
                if l == "---":
                    break
                front.append(l)
        hidden = any(re.fullmatch(r"""disable-model-invocation:\s*(true|True|TRUE|"(true|True|TRUE)"|'(true|True|TRUE)')\s*(\s#.*)?""", l)
                     for l in front)
        skills.append({"name": s[len(".claude/skills/"):-len("/SKILL.md")], "path": s, "skill_tool_can_load": not hidden})
        if hidden:
            notes.append(f"{s} sets disable-model-invocation: true, so the Skill tool cannot load it and runner agents will write `verify: not run`. Remove that line from its frontmatter on the default branch.")

    # --- the rules an agent run is told about its app -----------------------------------------
    if is_unknown(runner) or is_unknown(azure):
        rules = unknown(runner["unknown"] if is_unknown(runner) else azure["unknown"])
    else:
        rules = []
        if runner["macos_paths"]:
            rules.append("ios-runner")
        if macos_all is True:
            rules.append("macos-all-work")
        if azure["reader"]:
            rules.append("azure-read")
        if azure["verify_identity"]:
            rules.append("agent-verify-identity")
        if vercel:
            rules.append("vercel-preview")
        if opt_ins["claude_login"]:
            rules.append("claude-login")

    return {
        "visibility": visibility if visibility is not None else unknown("not given"),
        "toolchain": {"xcode": xcode, "node": node, "go": go},
        "runner": runner,
        "verify_skills": skills,
        "hold_paths": hold,
        "mutation": c.has(r"^\.github/workflows/mutation\.ya?ml$"),
        "terraform_roots": tf_roots,
        "vercel": vercel,
        "dev_deploy_workflow": deploy,
        "promotion": deploy is not None,
        "opt_ins": opt_ins if opt_ins is not None else unknown(no_vars),
        "azure": azure,
        "rules": rules,
        "notes": unknown(notes_unknown) if notes_unknown else notes,
    }


def main(argv):
    args = argv[1:]
    root, visibility, variables = None, None, None
    usage = "usage: app-facts.py <checkout> [--visibility PUBLIC|PRIVATE|INTERNAL] [--vars <file>] [--var NAME=VALUE ...]"
    while args:
        a = args.pop(0)
        if a == "--visibility" and args:
            visibility = args.pop(0).upper()
            if visibility not in ("PUBLIC", "PRIVATE", "INTERNAL"):
                print(f"app-facts: --visibility is PUBLIC, PRIVATE or INTERNAL, not {visibility}", file=sys.stderr)
                return 2
        elif a == "--vars" and args:
            with open(args.pop(0)) as f:
                given = json.load(f)
            if not isinstance(given, dict):
                print("app-facts: --vars holds a JSON object of the repository's variables", file=sys.stderr)
                return 2
            variables = {**(variables or {}), **{k: str(v) for k, v in given.items()}}
        elif a == "--var" and args and "=" in args[0]:
            k, v = args.pop(0).split("=", 1)
            variables = {**(variables or {}), k: v}
        elif root is None and not a.startswith("-"):
            root = a
        else:
            print(usage, file=sys.stderr)
            return 2
    if root is None or not os.path.isdir(root):
        print(usage, file=sys.stderr)
        return 2
    json.dump(clean(facts(root, visibility, variables)), sys.stdout, indent=2)
    print()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
