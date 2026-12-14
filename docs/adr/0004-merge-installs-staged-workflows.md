# Merging a pull request installs its staged workflows

The Claude App may not push under `.github/workflows/`, so an agent stages a workflow change as the whole file under `.github/staged-workflows/` ([ADR 0001](0001-github-action-as-agent-runner.md)). Until now the owner installed it by approving the pull request or adding the `install-workflows` label, and only then merged. Merging is the owner's habit, so three pull requests merged with their staged workflow never installed (Kit #16 and #32, meatgeekv2 #752), each needing a hand-made follow-up (Kit #37, 2026-12-07).

Now the merge installs it. `agent-install-workflows.yml` runs on every push to `main`: when `main` holds staged files, it moves each into `.github/workflows/` and pushes that commit to `main` with the owner's `WORKFLOW_INSTALL_TOKEN`. With nothing staged it does nothing, so its own push ends the loop. The label, the approval trigger and the `pull_request_target` Actions policy they needed are gone.

A machine check is the approval (Kit #139, 2026-12-13: "I do not want to keep anything for me"). Until then the owner's merge was, and every pull request that staged a workflow was held from auto-merge. Now the review reads each staged file against the copy it replaces on `main` (`holds.py staged-workflow`, run from the base branch's copy, so a pull request cannot loosen it) and a staged file that passes merges itself after review like any pull request. It passes when it references no new `secrets.*`, widens no `permissions` and gives no job more than the workflow's (or than that job already had on `main`), adds none of the triggers `pull_request_target`, `workflow_run`, `issue_comment` or `repository_dispatch`, pins every `uses:` to a tag or SHA, and is no agent workflow (`agent*.yml`, which runs the agents and their review). One that fails is held for the owner with the failing rule named, and so is one the policy cannot read. The owner step stays "Read the staged workflow in the diff, then merge."; the review does not count it as an owner step, and when the policy fails, the owner's merge is still the approval.

A staged copy is a whole file, so a copy written before `main` changed that workflow would undo the change. The refusal stays, earlier and later:

- On the pull request, the `stale` job fails while a staged copy that pull request writes is stale, and comments once (as the owner, so it starts a run) asking `@claude` to write the copy again from `main`'s file.
- After a merge, a stale copy is never installed: the install fails, installs nothing, and files one `ready-for-agent` issue to write it again. Which commit wrote the copy comes from the merged pull request's head, since a squash merge leaves only its own commit on `main`; when that lookup fails, the install fails and installs nothing rather than guess.

## Considered Options

- **Keep the label, remind the owner** (a check that fails while a staged file is uninstalled): meatgeekv2 did this with its own `staged-workflows` job. It stops the merge but still needs the second click, and the owner's habit is one click.
- **Install on the pull request's branch when it is marked ready**: the workflow would run on the pull request with the repository's secrets before the owner read it, which ADR 0001 rejected.

## Consequences

- A staged workflow that passes the policy runs on `main` with nobody having read it. The policy holds what could reach a secret the workflow did not already reach, or run on someone else's input with one; a change inside those bounds (a new job, a new step) is the review's to judge, as code is.

- An installed workflow first runs on `main`, not on the pull request, so a broken one shows as a red `main`. The pull request's own workflow linters still read the staged file.
- The install pushes straight to `main`. `main`'s branch rules must let the owner's token push (an admin with branch protection that does not include administrators, or a ruleset bypass for the owner).
- A stale copy merged anyway sits on `main`, failing the install on every push, until the agent's fix merges. The issue it files is the one place that says so.
- An app whose own CI failed a pull request for holding a staged file (meatgeekv2's `staged-workflows` job) replaces that gate with the `stale` check when it takes this version.

## Amendment: staged skills (2026-12-10, Kit #91)

An agent run may not write under `.claude/` either, and `agent-verify-upkeep.yml` must correct the app's verify skill in `.claude/skills/verify-<app>/`. So merging also installs staged skills, through the same workflow, so there is one install path: the run writes the whole corrected skill folder at `.github/staged-skills/<name>/`, and on the push to `main` the `install` job replaces `.claude/skills/<name>/` with it (a file the corrected copy dropped goes too) in the same commit as any staged workflows. The `stale` rule is the same: a staged skill is stale when anything in `.claude/skills/<name>/` changed on `main` after the copy was written.

A staged skill is not held at all, where a staged workflow is held when it fails the policy. The upkeep proves each correction by driving the app, `agent-review` reviews the pull request, and a skill runs with no more than the agent's own permissions, so it may auto-merge like any agent pull request.

## Amendment: a staged skill that gains power holds (2026-12-14, Kit #228)

A skill is not only prose: its `allowed-tools` grants tools with no prompt, its `hooks` run commands on its events, and a `` !`command` `` runs when it loads, on every machine that loads it. The amendment above let a steered agent stage all three past only the reviewing agent. So a staged skill that gains power over the installed copy (a new skill is read against nothing) is held for the owner, `needs-owner`, by `holds.py staged-skills`: `allowed-tools` or `hooks` added or changed other than by removing entries, a `` !`command` `` added or changed in any of its Markdown files, or frontmatter a YAML parser cannot read, with a repeated key or a key the rule does not know. Prose and scripts still merge themselves: a script runs only when an agent runs it.
