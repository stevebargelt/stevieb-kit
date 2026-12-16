#!/usr/bin/env python3
import os
import re
import sys

BEGIN = re.compile(r"<!-- kit-baseline:(begin|start)\b")
END = "<!-- kit-baseline:end -->"


def own_rules(text):
    lines = text.splitlines(keepends=True)
    begin = next((i for i, l in enumerate(lines) if BEGIN.match(l)), None)
    if begin is None:
        return text
    end = next((i for i in range(begin + 1, len(lines)) if lines[i].rstrip("\r\n") == END), None)
    if end is None:
        return text
    return "".join(lines[:begin] + lines[end + 1:])


def main(argv):
    if len(argv) != 4:
        print("usage: called-standards.py <kit baseline> <app CODING_STANDARDS.md, or - for none> <rules folder>", file=sys.stderr)
        return 2
    baseline, app, rules = argv[1:]
    os.makedirs(rules, exist_ok=True)
    with open(baseline, encoding="utf-8") as fh:
        kit = fh.read()
    with open(os.path.join(rules, "coding-standards.md"), "w", encoding="utf-8") as fh:
        fh.write(kit)
    mine = os.path.join(rules, "CODING_STANDARDS.md")
    if app == "-":
        if os.path.lexists(mine):
            os.remove(mine)
        return 0
    with open(app, encoding="utf-8", errors="replace") as fh:
        text = fh.read()
    with open(mine, "w", encoding="utf-8") as fh:
        fh.write(own_rules(text))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
