---
name: create-home
description: Set up a home repo for a context (personal, work) on this machine, once per context. Scaffolds its pointers file, app list and reference repos (read, never changed), glossary with the Kit's terms, ADR folder, wiki readme, coding standards extending the Kit's baseline and local-markdown tracker; installs the Kit, Matt Pocock's skills and pstack; writes the alias-only pstack-models rule; and records that this machine follows the Kit's main, with the owner's step that turns on its auto-update. Re-run it to refresh the baseline.
disable-model-invocation: true
---

# Create a home

A **home repo** is where sessions that span one context's apps start: it points at each app and
holds no app code. This skill sets one up, or brings an existing one up to date, on this machine.

This is a prompt-driven skill. Explore, present what you found, confirm one section at a time,
then write. **Nothing is written that the owner has not seen**: the files come from
[scaffold-home](scripts/scaffold-home), in this skill's `scripts/` folder, which writes nothing without `--write`
and changes an existing file only when `--accept` names it.

## 1. Explore

Read, don't assume:

- The home folder the owner names. Does it exist? Is it a git repository, with a remote?
- In it: `AGENTS.md`, `CLAUDE.md`, `GLOSSARY.md`, `docs/adr/`, `wiki/`, `docs/coding-standards.md`,
  `docs/agents/`, `.scratch/`. Each one that exists is merged, never replaced.
- `claude plugin marketplace list` and `claude plugin list`: which of the Kit, Matt Pocock's
  skills (`mattpocock-skills@claude-plugins-official`) and pstack are installed, and at what ref.
- The pstack-models rule, `~/.claude/pstack-models.md` unless pstack's own setup skill names
  another path: does it exist, and does it name a full model ID?
- Where this machine's clone of the Kit lives (`~/code/stevieb-kit` by default).

## 2. Ask, one section at a time

Lead each with the recommended answer, so the owner can accept it in a word.

- **Context**: the name the home is for (`personal`, `work`). It titles the pointers file and glossary.
- **Apps**: each app's name and where it lives (a remote, or a local path). Zero is fine.
- **Reference repos**: repositories the owner reads to understand and never changes, each with
  its name, what it is and its remote. Zero is fine. Never run `setup-kit` on one. Ask, too, where
  their clones live: one folder, `~/code/ref` unless the owner names another (a `~/` or `/` path).
- **pstack**: the marketplace it installs from and its `<plugin>@<marketplace>` name. The default
  is marketplace `cursor/plugins`, plugin `pstack@cursor-plugins`; ask only whether the owner wants
  another, and pass `--pstack-marketplace` or `--pstack-plugin` only for what differs.

Never write an employer's name, a work repository or anything else from this home into the Kit.

## 3. Show the plan

Run `scaffold-home` without `--write`:

```sh
<this skill's folder>/scripts/scaffold-home <home> --context <name> \
  --kit-clone <path> [--pstack-marketplace <source>] [--pstack-plugin <plugin@marketplace>] \
  --app <name>=<where> ... [--models-file <path>] \
  [--ref <name>=<remote>=<what it is> ... --ref-dir <~/code/ref>]
```

It prints each file as a diff: `== new`, `== change` (an existing file, merged) or `== same`,
then the plugin commands, then the owner's auto-update step. A `note:` line under a file's diff tells the owner something the diff
cannot show, such as an Apps section of the home's own that gets no second app list: read it out
with that file. A standards file with no baseline markers keeps as its own rules only what an
older copy of the baseline does not hold. Walk the owner through the plan one section at a time:
the new files, then each `== change` on its own, then the pstack-models rule, then the plugin commands. Record which
changes the owner accepts. If it refuses the pstack-models rule for a full model ID it cannot turn
into an alias, show the owner the line and fix it with them first.

## 4. Write

Run the same command with `--write`, plus `--accept <file>` for each change the owner accepted
(the file as the plan printed it). New files are written; existing files change only when
accepted. If the home folder is not a git repository, ask before `git init`.

Then run the plugin commands it printed, once the owner confirms them, exactly as printed: a work
machine and a personal machine install the Kit the same way, following its `main` ([ADR
0005](../../docs/adr/0005-every-machine-follows-main.md)). Keep any quotes: zsh reads an unquoted
`#` as a glob and refuses the command with `no matches found`. If pstack's own setup imports the
pstack-models rule into `~/.claude/CLAUDE.md`, make sure that import is there.

Then walk the owner through the plan's last section, the auto-update step: in a Claude Code
session, `/plugin`, the **Marketplaces** tab, select `stevieb-kit`, turn auto-update on. It is the
owner's to do: the Kit never edits a user's settings. Auto-update is off by default for a
marketplace that is not Anthropic's, and `DISABLE_AUTOUPDATER`, `DISABLE_UPDATES` or
`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` turn it off unless `FORCE_AUTOUPDATE_PLUGINS=1` is set
too (<https://code.claude.com/docs/en/plugins/install.md#keep-plugins-updated>,
<https://code.claude.com/docs/en/plugins/loading.md#when-auto-update-runs>). A machine whose Kit
marketplace was added with a `#<tag>` moves to `main` with the commands in
[docs/working-in-sessions.md](../../docs/working-in-sessions.md#keeping-the-kit-up-to-date).

## 5. Prove it

Run `scaffold-home` once more without `--write`. **Done when** it prints `== same` for every file
the owner accepted, `claude plugin list` shows all three plugins, and
`grep -iE 'claude-((opus|sonnet|haiku|fable)-)?[0-9]|anthropic\.claude' <pstack-models file>`
prints nothing (the same pattern `scaffold-home` refuses).
For each reference repo, clone it read-only with the command the pointers file's Reference repos
section prints (`clone-ref`, in this skill's `scripts/` folder; on an existing clone it only
disables the push URL), and check that `git -C <clone> remote get-url --push origin` prints
`/dev/null/reference-repo-read-only`.
Tell the owner which changes they declined. Each app is set up next with the Kit's `setup-kit`
skill.
