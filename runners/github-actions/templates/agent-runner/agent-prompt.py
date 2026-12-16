#!/usr/bin/env python3
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ENV = ("ISSUE", "DEFAULT_BRANCH", "GITHUB_REPOSITORY", "GITHUB_SERVER_URL", "GITHUB_RUN_ID",
       "GITHUB_RUN_ATTEMPT", "RUNNER_TEMP", "RUNNER_OS")


def verify_block(text, skills):
    if skills:
        text = re.sub(r"^@@VERIFY\|@@\n.*?(?=^@@VERIFY\}@@\n)", "", text, flags=re.M | re.S)
        text = re.sub(r"^@@VERIFY[{}]@@\n", "", text, flags=re.M)
        return text.replace("@@VERIFY_SKILLS@@", skills)
    text = re.sub(r"^@@VERIFY\{@@\n.*?^@@VERIFY[|}]@@\n", "", text, flags=re.M | re.S)
    return re.sub(r"^@@VERIFY\}@@\n", "", text, flags=re.M)


def prompt_block(text):
    lines = text.split("\n")
    start = next(i for i, l in enumerate(lines) if l.endswith("          prompt: |")) + 1
    out = []
    for l in lines[start:]:
        if l.strip() and not l.startswith(" " * 12):
            break
        out.append(l[12:])
    while out and not out[-1].strip():
        out.pop()
    return "\n".join(out) + "\n"


def render(template, skills, env):
    values = {
        "needs.gate.outputs.issue": env["ISSUE"],
        "github.repository": env["GITHUB_REPOSITORY"],
        "github.event.repository.default_branch": env["DEFAULT_BRANCH"],
        "github.server_url": env["GITHUB_SERVER_URL"],
        "github.run_id": env["GITHUB_RUN_ID"],
        "github.run_attempt": env["GITHUB_RUN_ATTEMPT"],
        "runner.temp": env["RUNNER_TEMP"],
        "runner.os": env["RUNNER_OS"],
    }
    text = prompt_block(verify_block(template, skills))
    return re.sub(r"\$\{\{ ([a-z_.]+) \}\}", lambda m: values.get(m.group(1), m.group(0)), text)


def main(argv):
    if len(argv) != 2:
        print("usage: agent-prompt.py <checkout>", file=sys.stderr)
        return 2
    env = {k: os.environ.get(k, "") for k in ENV}
    missing = [k for k, v in env.items() if not v]
    if missing or not re.fullmatch(r"[0-9]+", env["ISSUE"]):
        print(f"agent-prompt: needs {', '.join(missing) or 'ISSUE as a number'}", file=sys.stderr)
        return 1
    facts = json.loads(subprocess.run([sys.executable, "-I", os.path.join(HERE, "app-facts.py"), argv[1]],
                                      check=True, capture_output=True, text=True).stdout)
    skills = " and ".join(f"`{s['name']}` ({s['path']})" for s in facts["verify_skills"])
    with open(os.path.join(HERE, "agent.yml"), encoding="utf-8") as fh:
        text = render(fh.read(), skills, env)
    left = sorted(set(re.findall(r"\$\{\{.*?\}\}|@@[A-Z_{}|]+@@", text)))
    if left:
        print(f"agent-prompt: left unfilled: {', '.join(left)}", file=sys.stderr)
        return 1
    sys.stdout.write(text)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
