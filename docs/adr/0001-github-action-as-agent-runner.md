# The Claude Code GitHub Action is the agent runner

The apps' `ready-for-agent` issues are worked by the Claude Code GitHub Action (`anthropics/claude-code-action`), triggered by adding that label, authenticated with the owner's subscription token, and ending in a pull request the owner merges. Both serious candidates run Claude Code with the same prompt and review underneath, so the choice is about how the work is run: the Action runs while the Mac sleeps, needs only one workflow template kept up, and is maintained by Anthropic, where Sandcastle is a pre-1.0 library that would need a run script and a pull request step kept working on the owner's Mac. A smoke test on Pocket (#21 → PR #24, 2026-11-26) went from label to a reviewed pull request with green CI in three minutes.

## Considered Options

- **Sandcastle** (Matt Pocock's library): its planner orders issues that block one another. The Action's workflow does the same with a gate job (no open blocker, closed as completed) and a release job (closing an issue starts what it was blocking), so Sandcastle is not kept as a fallback.
- **Forge** (the owner's own): reads only its own backlog, not GitHub issues.
- **Paperclip**: retired 2026-11-25; picks up only newly created issues.
- **Claude Code cloud scheduled tasks**: rejected by the owner.

## Consequences

- Each app needs the workflow file, the `CLAUDE_CODE_OAUTH_TOKEN` secret and the Claude GitHub App. The app token is what lets the agent's pull requests start CI.
- The owner's local skills are not on GitHub's runners; the workflow installs `mattpocock-skills` from the official plugin marketplace.
- Each run gets macOS only when its work touches the iOS app, or for all work in a public app that opts in with `AGENT_RUNNER=macos`; everything else runs on Linux (ADR 0002).
- Nothing caps how many issues run at once across a repo; every unblocked issue labelled `ready-for-agent` runs. The repository variable `AGENT_PAUSED=true` stops it all.
- A fresh agent reviews each draft and marks it ready; then the review workflow's own step, never the agent, turns on auto-merge after it has enforced the holds (Kit #188). Auto-merge is held (`needs-owner`) when the app is not opted in (`AGENT_AUTOMERGE`), when the PR's "🙋 Owner: do this before merging" section lists steps (`needs-session` instead when every step is a `.claude/skills/` diff that applies and nothing else holds: a session agent applies it, Kit #139), or when it touches workflows, or a one-way door or loosened check shows in the diff itself ([ADR 0006](0006-verified-merge-promoted-prod.md) rule 3: Terraform and migrations hold only when destructive). The hold comment repeats those steps verbatim. A required-checks branch rule on `main` is what makes "merge when green" wait for green.
- The Claude App may not push under `.github/workflows/`, so an agent stages a workflow change as the whole file under `.github/staged-workflows/`. The owner reads it in the diff and merges; a workflow on `main` with the owner's `WORKFLOW_INSTALL_TOKEN` then moves it into place ([ADR 0004](0004-merge-installs-staged-workflows.md), 2026-12-07; before that, an approval or the `install-workflows` label installed it ahead of the merge). That keeps the owner's review of anything that will run with the repository's secrets, at one click (MeatGeek #544, 2026-12-01). Letting agents push workflows directly was rejected: their workflow would run with those secrets on the pull request before the owner saw it.
- Checks only the owner can make (a real phone, reading dev) don't hold a merge; they collect in one `Checks by hand: #<spec>` issue per spec, each with its exact steps or a link to them.
- Tickets can't predict which files they will share, so conflicts are fixed after the fact: every merge to `main` runs an agent on the agent's PRs that no longer merge cleanly, and sends any that had passed review back through it.
- An agent run has about an hour of GitHub access (the Claude App token's life). Tickets must be small enough to push inside that.
