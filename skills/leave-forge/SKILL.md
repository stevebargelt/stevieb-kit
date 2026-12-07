---
name: leave-forge
description: Move one project off Forge in one run, in that project's repository. Writes its open Forge tickets as local-markdown tickets in .scratch/, confirms their blockers with the owner as one table, commits them, then lists what Forge left in the repository and removes only what the owner confirms, as a second commit. Use once per project that still keeps its backlog in Forge.
disable-model-invocation: true
---

# Leave Forge

Run in the project's repository, in a session with the owner. One project per run. The background
and the manual steps are "Leaving Forge" in the Kit's `docs/working-in-sessions.md`.

The ticket conversion is a script beside this file. Run it from the repository's root, never
re-implement it:

```sh
F2S=<this skill's folder>/scripts/forge-to-scratch
"$F2S"     # writes .scratch/<epic>/spec.md and .scratch/<epic>/issues/NN-<slug>.md; prints each path
```

It reads every open ticket (`active`, `blocked`, `deferred`) with `forge backlog list` and
`forge backlog show` before it writes anything, writes nothing that is already there, and exits 1
with Forge's error, having written nothing, when `forge` fails.

This skill never changes anything outside the repository. Removing Forge from the machine (the
user-level `forge-*` skills and commands) stays a step in the guide, for after the last project.

## 1. Preconditions

- `forge backlog list --status active --json` runs here and prints JSON.
- `docs/agents/issue-tracker.md` exists. If it does not, run the Kit's `setup-kit` first and choose
  local markdown (`.scratch/`) as the tracker.
- That file says the tracker is local markdown. If it names a real issue tracker (GitHub Issues,
  GitLab, Jira or any other), **stop** and tell the owner: this skill writes local-markdown tickets
  only.

**Done when** the `forge` command printed JSON and `docs/agents/issue-tracker.md` says local markdown.

## 2. Write the tickets

Run `"$F2S"` from the repository's root. Show the owner the paths it printed and its last line
(`N written, M already there`). If it exits 1, show its error and stop: nothing was written.

**Done when** the script exited 0 and the owner has seen what it wrote.

## 3. Blockers, as one table

Read every ticket the script wrote and build **one** table for the owner:

| Ticket | Seems to wait for | Because (quoted) |
|---|---|---|

Rows come from three sources:

- a ticket body that says it waits for, needs or follows another ticket;
- each `**Related in Forge:**` line (map the Forge ids to the ticket files the script wrote);
- every ticket whose `**Blocked by:**` is `? (blocked in Forge; on what?)`: Forge marked it blocked
  without saying on what. Give it a row even when nothing names a blocker; quote that.

The owner corrects the table in one pass. Then edit the tickets:

- a confirmed row becomes `**Blocked by:** NN` (the blocker's file in the same folder, or its path
  when it is in another);
- an unconfirmed `on what?` becomes `**Blocked by:** None (can start immediately)`, with the
  ticket's `**Status:**` set to `needs-info`;
- any other row the owner did not confirm leaves its ticket as the script wrote it.

**Done when** no ticket under `.scratch/` still has the script's "on what?" line
(`grep -rlF '**Blocked by:** ? (blocked in Forge; on what?)' .scratch` prints nothing).

## 4. Commit the tickets

Stage `.scratch/` by name (`git add .scratch`) and commit it on its own: nothing else in this
commit. `.scratch/` is committed, never git-ignored. From now on, add none of the project's work to
Forge.

**Done when** `git status --short .scratch` prints nothing and `git log -1 --stat` shows only
`.scratch/` files.

## 5. Remove what Forge left

**List, then confirm.** Find everything below, and list each path and each line you would change.
Delete nothing until the owner says go; the owner may strike items from the list, and only what is
confirmed is removed.

- the file backlog folder, `backlog/`;
- the project config folder, `.forge/`;
- Forge's lines in `.gitignore`;
- the Forge orient and handoff skills or commands under `.claude/` and `.agents/`;
- each mention of Forge in the pointers file (`AGENTS.md` or `CLAUDE.md`) and the docs
  (`git grep -n -i forge`).

Remove what was confirmed and commit it as **one** commit, separate from and after the tickets'
commit. If the project kept its tickets in Forge's database (there was no `backlog/` folder), tell
the owner that `~/.forge/forge.db` holds its closed tickets and is kept; never touch it.

**Done when** the removal commit exists, or the owner declined every item on the list.

## 6. Done

Check, and report each to the owner:

- `"$F2S"` run again prints `0 written`;
- the leftover list from step 5 is empty, or what remains on it was declined;
- the tickets' commit and, unless everything was declined, the removal commit both exist
  (`git log --oneline -2`).

Tell the owner what was declined, item by item, and that removing Forge from the machine waits
until the last project has moved (the guide's "Removing what Forge left behind", step 3).

**Done when** all three hold and the owner has heard what was declined.
