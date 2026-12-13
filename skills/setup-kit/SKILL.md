---
name: setup-kit
description: Bring a repository onto the Kit, once per repository: its issue tracker, labels and domain docs (through /setup-matt-pocock-skills), its agent runner, verification skill and doc map, and its CODING_STANDARDS.md as the Kit's baseline plus the repository's own rules. Use on a new or existing repository, or again after the Kit's baseline changes to refresh it.
disable-model-invocation: true
---

# Set up a repository for the Kit

A prompt-driven skill, in the style of `/setup-matt-pocock-skills`: explore, present what you
found, confirm one section at a time, then write. Never write a file the user has not seen.

The parts that must come out the same every time are a script beside this file. Run it from
here, never re-implement it:

```sh
SK=<this skill's folder>/scripts/setup-kit
"$SK" explore                            # facts about the repository, one "key: value" a line
"$SK" standards                          # writes CODING_STANDARDS.md (baseline + this repository's section)
"$SK" runner <none|github-actions>       # refuses github-actions unless the tracker is GitHub Issues
```

Run them from the repository's root (or pass its path last).

## 1. Explore

Run `"$SK" explore` and read what it prints:

- `remote:` `github <owner/name>`, `other <url>` or `none`.
- `tracker-suggested:` `github` only where the remote is GitHub, otherwise `local`.
- `tracker:` what `docs/agents/issue-tracker.md` records today (`none` before setup).
- `runner:`, `doc-map:` what is installed today.
- `standards:` `missing`, `current`, `stale` (the Kit's baseline changed since),
  `unmanaged` (a `CODING_STANDARDS.md` written before the Kit), or `broken` (the begin marker
  is there but its end marker is not).

On a re-run where `tracker` is set, `standards` is `current` and the user wants no other
change, say so and stop: an up-to-date repository is left as it is.

## 2. Tracker, labels and domain docs

Run `/setup-matt-pocock-skills`. It owns this section; do not repeat its work. When it is
already set up (`tracker` is not `none`), ask whether to keep it; keep it by default.

When it cannot be invoked as a skill (it is marked for the user to invoke), read its `SKILL.md`
from the installed `mattpocock-skills` plugin and follow it here, in place. Either way, give it
the suggestion from step 1: GitHub Issues when `tracker-suggested: github`, local markdown
(`.scratch/`) otherwise. Local markdown tickets are committed, not ignored.

**Done when** `"$SK" explore` shows `tracker:` set.

## 3. Runner

Ask: **none** (recommended unless the repository is on GitHub with GitHub Issues), or
**GitHub Actions**. Offer GitHub Actions only when `tracker: github`.

Run `"$SK" runner <choice>`. It refuses `github-actions` for any other tracker; pass the
refusal on and do not install. When it accepts, it prints the installer's dry-run command:
the installer runs from a clone of the Kit, not from the plugin cache. Show the user that
command and the setup guide, `runners/github-actions/docs/agent-runner-setup.md` in the Kit.
Run the dry run when a Kit clone is at hand, and leave the real install (it opens a pull
request and needs the owner's secrets) to the user.

## 4. Verification skill

Skip when the repository already has `.claude/skills/verify-*/SKILL.md`. Otherwise ask:
**now** (recommended) or **later**. The agent runner proves a user-facing change in the real
app with this skill (stevebargelt/stevieb-kit#85), and a runner agent cannot write under
`.claude/`, so only an owner session can make it. Once the skill is on `main` and the runner is
installed again, every agent run drives the real app with it to prove its change, and the
reviewer runs it again.

- **Now:** run pstack's `/create-verification-skill`, and prove the new skill end to end (its
  own step 4) before it is committed.
- **Later:** file an issue in this repository, in the tracker from step 2, so it is not lost.
  Its title is exactly `Create the verification skill`: `install-agent-action` looks for an
  open issue with that title and files its own when there is none. With GitHub Issues, first
  run the installer's own lookup (no `--search`: GitHub's search index can miss an issue filed
  seconds ago):

  ```sh
  gh issue list --state open --limit 1000 --json number,title --jq '.[] | select(.title == "Create the verification skill") | .number'
  ```

  When it prints a number, that issue already tracks the skill: name it and go on. When it
  prints nothing, run:

  ```sh
  gh issue create --title "Create the verification skill" --label ready-for-human --body "$(cat <<'EOF'
  This repository has no verification skill (`.claude/skills/verify-<app>/SKILL.md`).

  - **Why:** the agent runner proves a user-facing change in the real app with it, and puts that evidence in its pull request (stevebargelt/stevieb-kit#85). A runner agent cannot write under `.claude/`, so it cannot make one itself: this is owner-session work.
  - **How:** run `/create-verification-skill` (pstack) in a Claude Code session in this repository.
  - **Before merging:** prove the new skill end to end, as the skill's own step 4 says: run it against the real app and see it pass.

  Close this issue when the skill is on `main`.
  EOF
  )"
  ```

  With local markdown tickets, write the same title and body as a ticket labelled
  `ready-for-human`, the way `docs/agents/issue-tracker.md` says.

## 5. Doc map

Skip when `doc-map: yes`. Otherwise ask: **now** or **later**. Now: run `/create-doc-map`.
Later: name it and go on.

## 6. Coding standards

`CODING_STANDARDS.md` at the root is the file `/code-review` reads, and the runner's agent and
review read it too. It is the Kit's baseline between `kit-baseline` markers, then
`## This repository`: that repository's own rules, which setup-kit never touches. Anything above
the begin marker (a title, a badge) is kept as well.

With the GitHub Actions runner installed, the repository also has the installer's own copy of
the baseline, `docs/agents/coding-standards.md`, which the runner reads alongside this file.
`"$SK" standards` does not refresh that copy: after the Kit's baseline changes, tell the user to re-run the
installer too.

- `missing`: show the user the baseline's headings and the empty repository section, then run
  `"$SK" standards`.
- `stale`: show `git diff` after running `"$SK" standards`; only the baseline part may change.
- `unmanaged`: tell the user their file becomes the repository's section, word for word, below
  the baseline; run it only when they agree.
- `broken`: `"$SK" standards` refuses it and writes nothing. Show the user the file and ask
  them to put `<!-- kit-baseline:end -->` back after the baseline, or to delete the begin
  marker so the whole file is adopted as the repository's section; then run it again.
- `current`: nothing to do.

Ask the user for any rule of this repository's own to add under `## This repository`. Rules a
tool can check belong in that tool instead.

## 7. Done

List what was written or changed, and what was left for later (verification skill, with the
issue filed for it; doc map; the runner's real install), with the command for each. Leave committing to the user.
