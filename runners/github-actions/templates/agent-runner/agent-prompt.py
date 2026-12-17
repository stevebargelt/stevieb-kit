#!/usr/bin/env python3
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
COMMON = {
    "github.repository": "GITHUB_REPOSITORY",
    "github.server_url": "GITHUB_SERVER_URL",
    "github.run_id": "GITHUB_RUN_ID",
    "github.run_attempt": "GITHUB_RUN_ATTEMPT",
    "runner.temp": "RUNNER_TEMP",
    "runner.os": "RUNNER_OS",
}
BUILD = {
    "template": "agent.yml",
    "values": {**COMMON, "needs.gate.outputs.issue": "ISSUE",
               "github.event.repository.default_branch": "DEFAULT_BRANCH"},
    "numbers": ("ISSUE",),
}
REVIEW = {
    "template": "agent-review.yml",
    "values": {**COMMON, "github.event.pull_request.number": "PR", "github.event.pull_request.base.ref": "BASE",
               "steps.hold.outputs.issue": "ISSUE", "steps.hold.outputs.automerge": "AUTOMERGE_HOLD"},
    "numbers": ("PR",),
    "facts": "FACTS",
}
UPDATE = {
    "template": "agent-update-branch.yml",
    "values": {**COMMON, "matrix.pr": "PR", "github.event.repository.default_branch": "DEFAULT_BRANCH",
               "github.event.inputs.review": "REVIEW", "steps.pr.outputs.draft": "DRAFT"},
    "numbers": ("PR",),
}
MODES = {"--review": REVIEW, "--update": UPDATE}
EXPRESSION = re.compile(r"\s*('(?:[^']|'')*'|&&|\|\||==|!=|\(|\)|,|[A-Za-z_][A-Za-z0-9_.-]*)")


class Unknown(Exception):
    pass


class Expression:
    def __init__(self, text, filled):
        self.tokens, self.at, self.filled = [], 0, filled
        pos = 0
        while text[pos:].strip():
            m = EXPRESSION.match(text, pos)
            if not m:
                raise Unknown(text)
            self.tokens.append(m.group(1))
            pos = m.end()

    def peek(self):
        return self.tokens[self.at] if self.at < len(self.tokens) else None

    def take(self, want=None):
        tok = self.peek()
        if tok is None or (want is not None and tok != want):
            raise Unknown(want)
        self.at += 1
        return tok

    def value(self):
        v = self.disjunction()
        if self.peek() is not None:
            raise Unknown(self.peek())
        return v

    def disjunction(self):
        v = self.conjunction()
        while self.peek() == "||":
            self.take()
            right = self.conjunction()
            v = v or right
        return v

    def conjunction(self):
        v = self.comparison()
        while self.peek() == "&&":
            self.take()
            right = self.comparison()
            v = v and right
        return v

    def comparison(self):
        left = self.operand()
        if self.peek() not in ("==", "!="):
            return left
        op = self.take()
        same = left.lower() == self.operand().lower()
        return "true" if same == (op == "==") else ""

    def operand(self):
        tok = self.take()
        if tok == "(":
            v = self.disjunction()
            self.take(")")
            return v
        if tok.startswith("'"):
            return tok[1:-1].replace("''", "'")
        if tok == "format" and self.peek() == "(":
            self.take("(")
            args = [self.disjunction()]
            while self.peek() == ",":
                self.take()
                args.append(self.disjunction())
            self.take(")")
            return re.sub(r"\{(\d+)\}", lambda m: args[1 + int(m.group(1))], args[0])
        if tok in self.filled:
            return self.filled[tok]
        raise Unknown(tok)


def evaluate(text, filled, unfilled):
    try:
        return Expression(text, filled).value()
    except (Unknown, IndexError):
        return unfilled


def verify_block(text, skills):
    if skills:
        text = re.sub(r"^@@VERIFY\|@@\n.*?(?=^@@VERIFY\}@@\n)", "", text, flags=re.M | re.S)
        text = re.sub(r"^@@VERIFY[{}]@@\n", "", text, flags=re.M)
        return text.replace("@@VERIFY_SKILLS@@", skills)
    text = re.sub(r"^@@VERIFY\{@@\n.*?^@@VERIFY[|}]@@\n", "", text, flags=re.M | re.S)
    return re.sub(r"^@@VERIFY\}@@\n", "", text, flags=re.M)


def mutation_block(text, mutation):
    findings = ""
    if mutation:
        with open(os.path.join(HERE, "mutation-findings.txt"), encoding="utf-8") as fh:
            findings = fh.read()
    return re.sub(r"^@@MUTATION@@", lambda m: findings, text, flags=re.M)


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


def render(template, facts, env, values):
    skills = " and ".join(f"`{s['name']}` ({s['path']})" for s in facts["verify_skills"])
    text = prompt_block(verify_block(mutation_block(template, facts.get("mutation") is True), skills))
    kit = env["RUNNER_TEMP"] + "/kit/runners/github-actions"
    text = text.replace("@@RUNNER_SCRIPTS@@", kit + "/templates/agent-runner").replace("@@BASELINE@@", kit + "/coding-standards.md")
    filled = {expr: env[name] for expr, name in values.items()}
    return re.sub(r"\$\{\{ (.*?) \}\}", lambda m: evaluate(m.group(1), filled, m.group(0)), text)


def app_facts(mode, checkout):
    if mode is REVIEW:
        return json.loads(os.environ["FACTS"])
    return json.loads(subprocess.run([sys.executable, "-I", os.path.join(HERE, "app-facts.py"), checkout],
                                     check=True, capture_output=True, text=True).stdout)


def main(argv):
    mode = MODES.get(argv[1], BUILD) if len(argv) > 1 else BUILD
    argv = [argv[0]] + ([a for a in argv[1:] if a not in MODES] or ["."])
    if len(argv) != 2:
        print("usage: agent-prompt.py [--review | --update] <checkout>", file=sys.stderr)
        return 2
    names = list(mode["values"].values()) + ([mode["facts"]] if "facts" in mode else [])
    env = {name: os.environ.get(name, "") for name in names}
    missing = [k for k, v in env.items() if not v]
    bad = [k for k in mode["numbers"] if env[k] and not re.fullmatch(r"[0-9]+", env[k])]
    if missing or bad:
        print(f"agent-prompt: needs {', '.join(missing + [f'{k} as a number' for k in bad])}", file=sys.stderr)
        return 1
    with open(os.path.join(HERE, mode["template"]), encoding="utf-8") as fh:
        text = render(fh.read(), app_facts(mode, argv[1]), env, mode["values"])
    left = sorted(set(re.findall(r"\$\{\{.*?\}\}|@@[A-Z_{}|]+@@", text)))
    if left:
        print(f"agent-prompt: left unfilled: {', '.join(left)}", file=sys.stderr)
        return 1
    sys.stdout.write(text)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
