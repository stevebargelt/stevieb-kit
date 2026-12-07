# Choosing an agent runner

Which **agent runner** (see [GLOSSARY.md](../../../GLOSSARY.md)) takes the apps' `ready-for-agent` issues and turns them into pull requests. Paper comparison, to decide whether a side-by-side test on Pocket is needed. The choice itself goes in an ADR.

Verified: 2026-11-26, including the smoke test below. Sources: Sandcastle repository and docs, `anthropics/claude-code-action` docs, the Forge checkout, the Paperclip archive in `archive/`. Items marked _unconfirmed_ were not found in the docs.

## Where a runner fits

The owner runs the planning skills in a session: `/wayfinder` → `/grill-with-docs` → `/to-spec` → `/to-tickets` → `/triage`. That ends in GitHub issues labelled `ready-for-agent`. Nothing picks them up today ("a label starts nothing", `docs/agents/triage-labels.md`). A runner does the next part: implement, review, open a pull request. The owner merges.

So the only thing a runner takes from Matt Pocock's skills is the `ready-for-agent` issue. It plays no part in grilling or specs.

## Gates

1. Work comes from GitHub Issues (`ready-for-agent`), not a separate backlog.
2. Each issue runs in its own worktree or sandbox and ends as a pull request. The owner merges.
3. Runs on the Claude subscription, not a per-token API key.
4. Works across 10–20 apps without hand setup per app.
5. No `supabase`, `az`, `terraform apply` or keychain by default. It can be negotiated for one task.

For every runner: reviews with `/code-review` (Standards and Spec), runs at most 3 issues at once, and parks an issue it cannot finish (a comment, `ready-for-agent` → `ready-for-human`). Nothing paces runs automatically.

## Ruled out

- **Forge** (the owner's own). Fails gate 1: it reads only its own `backlog/` tickets. Idle since 2026-10-03, only tag `v0.1.0`.
- **Paperclip**. Retired 2026-11-25. Its GitHub bot turns only *new* issues into tasks. Picking up an issue when a label is added would need a plugin.
- **Claude Code cloud scheduled tasks**. Ruled out by the owner.

## The two left

| | Sandcastle | Claude Code GitHub Action |
|---|---|---|
| What it is | TypeScript library (`@ai-hero/sandcastle`) by Matt Pocock; you write the run script | GitHub Action (`anthropics/claude-code-action`) by Anthropic |
| Runs on | The owner's Mac, in Docker Desktop (installed) | GitHub's runners |
| Mac must be awake | Yes | No |
| Started by | The owner, `bin/run-agent <app>` | Adding the `ready-for-agent` label (`issues: labeled` + `label_trigger`) |
| Picks issues | `gh issue list --label ready-for-agent`; its planner works out which issues block which and runs only the unblocked ones | One run per labelled issue; it knows nothing about blocking. The owner labels in order |
| Parallel | Built in: one sandbox per issue, then a reviewer pass each (`parallel-planner-with-review` template) | Each label starts its own workflow run; concurrency is set with GitHub's `concurrency:` |
| Ends as | Commits on a branch per issue; its templates merge locally. **Gap:** no pull request step. `bin/run-agent` pushes and runs `gh pr create` from the Mac | Pushes a branch and comments a link to a prefilled PR. **Gap:** opening the PR itself needs `gh pr create` allowed in `claude_args` and the prompt (_unconfirmed_) |
| Gate 3 auth | `CLAUDE_CODE_OAUTH_TOKEN` in `.sandcastle/.env` | `claude_code_oauth_token` input from `claude setup-token`, stored as a repo secret |
| Gate 4 setup per app | A gitignored `.sandcastle/.env` per app (`run({ cwd })` anchors there); prompts and image shared from this repo | A workflow file and a secret per repo, plus the Claude GitHub App. A personal account has no account-wide secrets. A script can install both |
| Gate 5 | The sandbox sees only what `.sandcastle/.env` gives it | The run sees only the repo's secrets |
| Toolchain | Linux in `docker()`. `seatbelt()` runs on macOS itself, so Xcode is in reach, but #1696 currently breaks it with Claude Code, and `xcodebuild`/simulators under it are _unconfirmed_ | Linux runner by default. macOS runners exist but use minutes at 10× |
| Cost beyond subscription | None | Actions minutes: free on public repos (Pocket, pixtron, MeatGeek, gauge), 2,000/month on private |
| Where you watch | The terminal and Sandcastle's logs | The Actions log and comments on the issue |
| Maturity | v0.14, pre-1.0, changes daily. Open macOS bugs in the native sandbox (#1696, #1689); Docker avoids them | Anthropic's maintained action |

Both run Claude Code underneath with the same model and prompt. So given the same prompt and the same `/code-review` step, the code they write should be about as good. They differ in how the work gets run, not in how good the code is.

## What actually tells them apart

1. **Mac awake or not.** The Action works while the Mac sleeps. Sandcastle needs the Mac.
2. **Issues that depend on each other.** `/to-tickets` writes issues that block each other. Sandcastle's planner respects that. With the Action, the owner adds `ready-for-agent` only to unblocked issues, or the prompt checks the issue's blockers and stops.
3. **Setup per app.** Sandcastle: one `.env` file. The Action: a workflow file, a secret and the app install. Both can be scripted from `bin/`.
4. **What is maintained.** Sandcastle needs a run script and a PR step that the owner keeps working against a library still changing every day. The Action needs one workflow template.
5. **Swift, for MeatGeek's iOS app.** Neither builds it on its default Linux machine. The Action can today, on a macOS runner. Sandcastle may, with `seatbelt()` once #1696 is fixed; Xcode under it is _unconfirmed_.

## Is the side-by-side test needed?

No. Both run the same agent and prompt underneath, so their code should come out about the same. A smoke test per runner was enough to show each one works end to end, and the Action's passed, so Sandcastle's was not run.

## Result

The Action was chosen; see [ADR 0001](../../../docs/adr/0001-github-action-as-agent-runner.md). To install and run it from a clone of the Kit: [agent-runner-setup.md](agent-runner-setup.md). The workflows come from `runners/github-actions/templates/agent-runner/`.

Smoke test, 2026-11-26, Pocket #21 → PR #24:

- The first run failed in one turn with nothing spent. It worked once the token secret was set again. The action hides the error text unless `display_report: true` is on.
- `gh` in the run authenticates as the Claude GitHub App: it opened the PR itself, and that PR started CI, which passed.
- `mattpocock-skills` installed from the official marketplace. The PR has a second commit of fixes after the first, which is what the review step should leave.
- 63 turns, about 3 minutes, on the action's default model (Sonnet 5.5). To use a different model, set `--model` in `claude_args`, by alias (`opus`, `sonnet`, `haiku`); the templates set `--model opus`.
- The run's own review missed one failure: its hatch overlay put the hottest key's label at 2.73:1. A `/code-review` from the owner's session caught it.

## Review fixes: `@claude` on the PR

Pocket's `.github/workflows/agent-mention.yml` runs the action in tag mode. When someone with write access comments `@claude` on an issue, a PR or a PR review, the agent pushes its fix to the PR branch and replies in the thread. Tested on #24 → `ee90e6f`: the label under a stripe went from 2.73:1 to 10.0:1, checked independently.

- The action refuses to run code on a PR whose author it does not count as having write access, and it counts `claude[bot]` that way. On the agent's own PRs the first run was denied every command. `restrict_untrusted_prs: "false"` turns this off. Fork PRs stay blocked (`allow_fork_prs` defaults to false). Do not `@claude` on a PR you have not read.

Each app needs both workflows (`agent.yml`, `agent-mention.yml`), the `CLAUDE_CODE_OAUTH_TOKEN` secret and the Claude GitHub App.
