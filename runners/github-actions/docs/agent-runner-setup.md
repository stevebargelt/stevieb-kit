# Setting an app up for the agent runner

How to put an app on the agent runner ([ADR 0001](../../../docs/adr/0001-github-action-as-agent-runner.md)), then use it day to day. Why this runner: [agent-runners.md](agent-runners.md). Why it lives in the Kit and runs only where the tracker is GitHub Issues: [ADR 0003](../../../docs/adr/0003-kit-installed-by-each-home.md).

Verified: 2026-11-27, on Pocket and MeatGeek, by running every step below.
- Not yet proven: a merge installing its staged workflow on `main` ([ADR 0004](../../../docs/adr/0004-merge-installs-staged-workflows.md)). The label that did it before was proven on MeatGeek (2026-12-01, draft #563).
- Blocker chain, on Pocket: #30 waited on #29, then closing #29 started #30 → PR #34.
- Full flow with review and auto-merge, on Pocket: #38 → draft #39 → the review agent found a stale doc comment and fixed it → ready for review → auto-merged by `claude[bot]` → #38 closed, and `main`'s CI and the release job ran on the merge.
- On MeatGeek: the macOS runner and the `@claude` fix loop (#258); a chain of spec #237's tickets run, reviewed and auto-merged one after another (#264, #266, #268, #273, #274, #275, #280, #281), each merge releasing the next; and the lock-screen Live Activity seen on a real iPhone.
- Not yet proven: `agent-update-branch` has run after every merge but has not yet met a conflicting PR. The conflicts so far (#268, #274) were fixed by `@claude` before it existed.

## Run it from a clone of the Kit

The installer runs from a clone of the Kit, not from the installed plugin, so its path does not change with each plugin version. It reads its templates and the baseline coding standards from that clone, and the app from a clone of its own beside the others:

```sh
git clone https://github.com/stevebargelt/stevieb-kit.git ~/code/stevieb-kit   # once per machine
cd ~/code/stevieb-kit/runners/github-actions
export AGENT_CLONE_ROOT=~/code      # where the apps are cloned; ~/code when unset
bin/install-agent-action <app> --dry-run
```

Every machine follows the Kit's `main` ([ADR 0005](../../../docs/adr/0005-every-machine-follows-main.md)), so pull the clone before installing (`git -C ~/code/stevieb-kit pull --ff-only`). The home's pointers file says where its Kit clone lives. Paths below (`bin/`, `templates/`, `test/`) are relative to `runners/github-actions/` in that clone.

## What gets installed

`bin/install-agent-action <app>` writes five workflows from `templates/agent-runner/`:

- **`agent.yml`.** Adding `ready-for-agent` to an issue starts a run, which ends in a **draft** PR. The body opens with `Closes #n` and a "🙋 Owner: do this before merging" section: numbered steps saying exactly what to edit or run and how to tell it worked, or "Nothing, merges itself when green." A gate job checks first: the issue is open, it is not `ready-for-human`, every blocker is closed as completed (GitHub's dependency links plus any `Blocked by: #n` line), and no open PR already closes it. A blocked issue is skipped in seconds, before Claude starts, and no comment is posted. Closing an issue as completed starts the issues it was blocking. A run ends in a PR or a parked issue (a comment and `ready-for-human`), and a result step enforces that.
- **`agent-review.yml`.** Starts when the agent opens its draft PR, or when anyone adds the `agent-review` label to a PR.
  - A fresh agent, not the one that wrote the code, reviews the PR with `code-review` against the issue.
  - It posts its findings as inline review comments, pushes fixes, replies to each comment, and marks the PR ready for review.
  - Then it turns on auto-merge, so the PR merges itself when the required checks pass. Instead the workflow adds `needs-owner` and comments the reason, followed by the owner steps verbatim (so the notification carries them), when:
    - the repository variable `AGENT_AUTOMERGE` is not `true`, or
    - the owner section lists steps (only what merging needs first: a missing step, a secret, a staged workflow), or
    - its Merge Danger says `**Door:** one-way` (a migration, deleted or rewritten data, a destructive infrastructure change: anything a revert does not undo), or
    - the PR changes a held path: `.github/workflows/`, `.github/staged-workflows/`, Terraform roots, `migrations/`, `supabase/`.
  - "Checks after merge" items don't hold the merge. Each starts with where it happens (`[dev]`, `[phone]`, `[browser]`, `[device]`, `[account]`, `[judgement]`) and gives the exact steps and what passing looks like, or links the doc section that has them.
  - Anything a machine can drive is automated, never handed to the owner: a page, a screen, a dropped or restored connection, the app in the background and back are a step in the app's automated live proof (Playwright against the deployed web app, XCUITest in the simulator, the post-deploy acceptance suite), and the check is `[dev]`, reading that proof's PASS line. A non-`[dev]` item is only for what no machine can do (physical hardware, behaviour only a real device shows, the owner's real accounts or portals, taste or judgement), and carries a `**Why not automated:**` line saying what. The reviewer treats an owner item a machine could drive as a finding: it adds the automated step, or files a `ready-for-agent` issue for it and removes the item.
  - After the agent, an "Enforce the holds" step runs the same rules against the body as the review left it. Where a hold applies, it turns auto-merge off if the agent turned it on, then adds `needs-owner` and posts the hold comment.
  - If the review can't get clean, the PR stays a draft with a comment.
- **`agent-update-branch.yml`.** Runs after every merge to `main`. It finds the agent's open PRs that no longer merge cleanly, and an agent merges `main` into each one, resolves the conflicts and runs the checks.
  - A PR that had already passed review gets auto-merge turned off and `agent-review` added, so a fresh reviewer checks the resolution before anything merges.
  - "Run workflow" with a PR number does one by hand.
  - Tickets can't reliably predict which files they'll share, so conflicts are fixed when they happen. Matt's Sandcastle does the same, with its merge agent.
- **`.github/agent-runner/wait-checks.sh <pr>`.** How every run waits for a PR's checks: only the required ones (the branch's required status checks, else `check`), including an aggregate job that does not exist until the jobs it gathers finish, which made `gh pr checks --watch --required` exit at once in 11 of 13 MeatGeek runs. Exits 0 passed, 1 failed (listing the failing checks), 2 after 45 minutes. Runs never wait on optional workflows (an iOS build) or after a merge.
- **A merged `Part of #n` PR restarts the agent on #n** (`agent.yml`'s restart job) when #n is still `ready-for-agent`, up to 3 partial PRs; the partial PR ends with a `## Left for the next run` list.
- **`agent-mention.yml`.** An `@claude` comment on an issue or PR, or in a review, starts a run. On a PR, that run pushes to the PR's branch.
- **`agent-install-workflows.yml`.** Merging a workflow change installs it ([ADR 0004](../../../docs/adr/0004-merge-installs-staged-workflows.md)).
  - GitHub refuses the Claude App anything under `.github/workflows/`, so an agent writes the whole file at `.github/staged-workflows/<name>.yml`. Such a PR is always held from auto-merge (a held path), and its owner step is always "Read the staged workflow in the diff, then merge." The merge is the approval.
  - On a push to `main` that leaves files under `.github/staged-workflows/`, the `install` job moves each into `.github/workflows/` and pushes that commit to `main` with the `WORKFLOW_INSTALL_TOKEN` secret. With nothing staged it does nothing, so its own push ends there. `main` moving between its fetch and its push makes it start again from `main`'s newest commit, three times at most. `main`'s branch rules must let the owner's token push.
  - The installed workflow first runs on `main`, not on the PR: a broken one shows as a red `main`. The PR's own workflow linters still read the staged file.
  - A staged copy is stale when its workflow changed on `main` after the copy was written: the copy is the whole file, so installing it would undo that change (home #24). On the PR, the `stale` job fails while a copy that PR writes is stale and comments once, as the owner, asking `@claude` to write the copy again from `main`'s workflow. A stale copy merged anyway is never installed: the `install` job fails, installs nothing, and files one `ready-for-agent` issue to write it again; it fails on every push to `main` until that merges.
  - `bin/test-install-workflows` runs both jobs' steps against scratch repositories, and shows `agent-review.yml`'s hold rules hold a PR that stages a workflow. Run it after changing them. Kit CI runs it too.
  - `bin/test-install-dry-run` runs the installer's dry run on the fixture apps in `test/fixtures/` (Node, pnpm, Go, neither) and compares it with `test/golden/`. Kit CI runs it, so a template change fails until its golden files change with it: `bin/test-install-dry-run --update`, then read the diff.
  - **The old pull_request_target policy.** The label ran on `pull_request_target`, which GitHub blocks on a public repository unless an Actions policy allows it, so older installers created "Allow pull_request_target for agent-install-workflows" (Settings > Actions > Policies). It is an allow-list for this workflow, so it would block `push` and `pull_request`: `bin/install-agent-action` now deletes it.
  - Neither job runs the PR's code: they read files with git, move them and push. Reading the YAML before merging is the review: once installed, the workflow runs with the repository's secrets.
  - **Taking this version in an app.** Reinstall (step 2), then: delete the old label (`gh label delete install-workflows --repo stevebargelt/<app> --yes`); check `main`'s branch rules let the owner push (Settings > Branches or Rules: no "Do not allow bypassing" for administrators, or the owner on a ruleset's bypass list); and an app whose own CI fails a PR for holding a staged file (meatgeekv2's `staged-workflows` job) replaces that gate with this workflow's `stale` check, made required if it was.
- **`agent-checks.yml` and `.github/agent-runner/owner-checks.py`.** Keep the app's one pinned `Owner checks` issue (why one issue: the personal home's own ADR on owner checks, which stays in that home). A merged PR's checks after merge join it; an owner item (any kind but `[dev]`) without a `**Why not automated:**` line joins as failed, with a note saying why, and `owner-checks.py add-pr` prints it, so it never reaches the owner unexamined (`bin/test-owner-checks` proves both cases; Kit CI runs it). After each deploy to dev (a workflow whose name says deploy and dev) that actually ran its acceptance job and leaves `[dev]` items to prove, once per deployed commit and item list, and daily, an agent proves the `[dev]` items, posts its evidence, ticks them, and files a `ready-for-agent` bug for a failure. It also closes older checks a newer one covers and parks what can't be done yet under Waiting. The owner's checks are grouped by sitting, most held-up first. The owner ticks a box when one passes, and comments `fail <id>: <what they saw>` (an agent files the bug), `wait <id>: <what it needs>` or `ready <id>`; the issue's header says so.
- **`agent-architecture.yml`.** Off unless the repository variable `AGENT_ARCHITECTURE_REVIEW` is `true` (MeatGeek's is). Each weekday an agent looks for one deepening opportunity (a shallow module worth making deep, in the codebase-design skill's terms) and publishes it as a spec labelled `grill-ready` and `source:architecture-review`. It publishes only Strong or Worth-exploring proposals, never one an earlier proposal covers, and skips while 10 are open. Closing one with a reason steers it away from that line for good. Adapted from mattpocock/course-video-manager.
- **`docs/agents/coding-standards.md`.** A copy of the Kit's baseline, `runners/github-actions/coding-standards.md`, which the agent checks its diff against before each push and the reviewer applies, along with the app's own `CODING_STANDARDS.md`. Change it in the Kit and reinstall.
- **Runs read Azure, read-only.** For an app whose repository the owner trusted with `bin/azure-reader trust <owner/repo>`, each job signs in as the reader identity (`paperclip-agents-reader`, `Monitoring Reader` on the granted resource groups) with GitHub's OIDC token, no secret stored. The agent reads logs, Application Insights and metrics through `$RUNNER_TEMP/bin/azread`, a copy of the home's `bin/azread` (not in the Kit yet: the installer reads it from `AGENT_HELPERS`), which signs in again every 4 minutes because az cannot renew a federated sign-in. What it can read is what `bin/azure-reader grant <resource-group>` allowed; `bin/azure-reader status` lists both.
- **Every run reports its usage.** Right after the Claude step, "Report the usage" reads the action's `execution_file` and writes one annotation on the job, titled `agent-usage`: `{"turns":41,"costUsd":1.23,"input":812345,"output":20311,"durationMs":604000}`, from the final `result` message (`num_turns`, `total_cost_usd`, `duration_ms`, and `usage`: tokens in are input plus cache reads and writes). No model is named. A missing file or field writes nothing, and the step never fails the job. The Kit's pulse reads it (`tools/pulse/README.md`).
- **Every run saves its transcript.** The last steps of each job encrypt the action's `execution_file` with `age` to the `AGENT_LOG_KEY` repository variable (the public half of `~/.config/home/agent-logs.key`) and upload it as a 30-day artifact, `agent-transcript-<n>-<workflow>-<run>-<attempt>`. Encrypted because a public repository's artifacts are public and a transcript holds every tool output. The private key is backed up in 1Password (vault `Personal`, document `github action agent logs key`); on a new machine: `op document get "github action agent logs key" --vault Personal --out-file ~/.config/home/agent-logs.key && chmod 600 ~/.config/home/agent-logs.key`.

Toolchain setup comes from what the app's `main` has: Node (`.nvmrc`, `.node-version`, or CI's `NODE_VERSION`; packages installed with the package manager `package.json`'s `packageManager` or the lockfile names: npm, pnpm or yarn, and setup-node's `package-manager-cache` is off so it never needs that one before it is set up) and Go (`go.mod`). A **public** app with an Xcode project can run the agent on `macos-26`, using the Xcode its CI names in `XCODE_APP`, but only for work that touches the iOS app; everything else runs on Linux, because GitHub runs at most 5 macOS jobs at once ([ADR 0002](../../../docs/adr/0002-agent-runner-per-issue.md)). A private one stays on Linux, because macOS runner minutes cost 10× there.

## Steps for a new app

The script does the steps marked (script). The owner does the others.

1. (script) `bin/install-agent-action <app> --dry-run` prints the workflows. Read them. `<app>` is a clone under `AGENT_CLONE_ROOT` (default `~/code`). An app with the Azure variables also needs `AGENT_HELPERS` set to the folder holding the home's `azread` and `agent-verify-token`.
2. (script) `bin/install-agent-action <app>` opens the PR, creates the labels (`ready-for-agent`, `ready-for-human`, `agent-working`, `agent-review`, `needs-owner`, `checks-by-hand`), and checks both secrets. With `WORKFLOW_INSTALL_TOKEN` in the environment it sets that secret itself.
3. **Token secret** (owner). Every app uses the same token, made once with `claude setup-token` and kept in the password manager. Paste it at `https://github.com/stevebargelt/<app>/settings/secrets/actions`, as `CLAUDE_CODE_OAUTH_TOKEN`, or with `gh secret set CLAUDE_CODE_OAUTH_TOKEN --repo stevebargelt/<app>` and paste at the prompt.
   - Not from a Claude Code session: `pbpaste` there reads an empty clipboard, and an empty secret fails every run at once ("CLAUDE_CODE_OAUTH_TOKEN … is required").
   - Paste it on one line. A line break in it fails the first turn with nothing spent.
4. **The workflow install token** (owner, once for every app):
   1. Go to https://github.com/settings/personal-access-tokens/new.
   2. Name it `workflow-install` and give it an expiration of 1 year.
   3. Set Resource owner to `stevebargelt`, and Repository access to **All repositories**, or only the apps. The default, Public repositories, is read-only and shows no permissions.
   4. Under Permissions, set Read and write for **Contents**, **Workflows**, **Pull requests** and **Issues**. With only the first two, the install's push works but its stale-copy issue and the PR's stale comment fail with "Resource not accessible by personal access token". A fine-grained token's permissions can be edited later without changing the secret.
   5. Generate it and keep it in 1Password.
   6. Store it per app with `gh secret set WORKFLOW_INSTALL_TOKEN --repo stevebargelt/<app>`, pasting at the prompt (not from a Claude Code session; see step 3). Or run step 2 with `WORKFLOW_INSTALL_TOKEN` exported.
   7. When it expires, the install after a merge fails with a 401 in the run. Make a new one and set it again in each app.
5. **Claude GitHub App** (owner): https://github.com/apps/claude → Configure → give it the repository. Its token is what lets the agent's PRs start CI.
6. **Azure, for an app on Azure** (owner), from the home repo (`azure-reader` is not in the Kit): `bin/azure-reader trust stevebargelt/<app>`, `bin/azure-reader grant <resource-group>` for each resource group whose logs and metrics the agents may read, then reinstall (step 2).
7. **Auto-merge** (owner, or Claude with the owner's go):
   - Turn the repo setting on: `gh api -X PATCH repos/stevebargelt/<app> -F allow_auto_merge=true`.
   - `main` needs a branch rule that requires the CI checks. Without one, "merge when green" merges straight away. Pocket requires `check`, and MeatGeek already required its checks.
   - Opt the app in: `gh variable set AGENT_AUTOMERGE --body true --repo stevebargelt/<app>`.
8. **Let owner sessions queue work** (owner, once per machine that runs owner sessions). In `~/.claude/settings.json`, add these two entries to the `permissions.allow` array:
   ```json
   "Bash(gh issue edit *)",
   "Bash(gh pr edit *)"
   ```
   When the file has no `permissions` key yet, add one at the top level instead: `"permissions": { "allow": ["Bash(gh issue edit *)", "Bash(gh pr edit *)"] }`. Check that the file is still valid JSON with `python3 -m json.tool ~/.claude/settings.json`: it prints the file back, with no error.
   Then a Claude Code session can add `ready-for-agent` to an issue and `agent-review` to a PR. The owner adds them by hand: a session that tries to grant itself permissions is refused, and that refusal is correct.
9. Merge the PR once CI is green. GitHub runs issue-triggered workflows only from the default branch.
10. Nothing starts on merge. Issues already labelled stay put until someone starts them: `gh workflow run agent.yml --repo stevebargelt/<app> -f issue=<n>`.

## Promotion: prod receives only commits proven on dev

An app with a deployed environment (a workflow whose name says deploy and dev) also gets `agent-promote.yml` and `.github/agent-runner/promote.py` (ADR 0006, rules 4 and 5). An app without one gets neither.

- **The dev proof record.** After the dev deploy, and after the `Agent checks` run it starts has proved the `[dev]` items, the `prove` job runs the app's standing suite against dev and records the commit status `dev-proven` on the commit dev runs: the head of the newest run of the dev deploy workflow that deployed (one that ended `success` with its acceptance, verify, smoke or test job run), not main's head, which may not have reached dev. Success when the suite passes and every `[dev]` item of the pull requests since the last decided proof is done; `pending`, so not promotable, while one is still open (the next deploy judges it again); failure when the suite or one of them failed. A `waiting` item needs something dev cannot give and does not hold the commit. A commit whose proof is already success or failure is not proved again. It runs in the `dev` environment, so the suite can read dev's secrets.
- **Promotion.** Hourly, and after each proof, `promote.py next` reads main's newest 50 commits and decides. The newest `dev-proven` commit newer than prod is promoted by the `promote` job, the only job with the `prod` environment and its secrets; no agent runs there. It runs the prod environment's `PROMOTE_COMMAND` with `SHA` set, then records `prod-promoted` on that commit, which is how the next decision knows what prod runs.
- **A one-way door waits.** A commit between prod and the newest proven one whose pull request says `**Door:** \`one-way\`` or carries the `one-way-door` label holds promotion there. One `ready-for-human` issue, labelled `promotion-hold`, asks the owner; their `approve` comment on it records `promotion-approved` on the commit and promotion goes on.
- **A red dev freezes promotion.** When dev's newest proof failed, prod stays on its last promoted commit, and one `ready-for-agent` issue, labelled `promotion-frozen`, names the failing proof and the commits since the last green one. Still red 4 hours after the first failure, a revert pull request of the offending merge opens (branch `promote/revert-<sha>`, label `agent-review`) and goes through review and CI like any other. Issues and the revert are made with `WORKFLOW_INSTALL_TOKEN`, so they start the agent and CI.
- **Runs don't cancel each other.** Only `decide` and `promote` share a concurrency group; `prove` has its own. A workflow-level group would keep one pending run, so any issue comment or the hourly run could cancel a queued proof.
- `bin/test-promote` covers the decision with a fake clock (newest green promoted, red freezes, one-way waits, 4 hours of red reverts), the `dev-proven` verdict, what each decision files, and `state` and `record` against a stand-in `gh`. `bin/test-install-dry-run` checks the wiring: prod secrets only in `promote`, the commit read from the dev deploy, `approve` only from the owner on a `promotion-hold` issue. Kit CI runs both.

How an app plugs in (owner, once per app, after the installer's pull request merges):

1. **The standing suite.** `gh variable set DEV_PROOF_COMMAND --env dev --repo stevebargelt/<app> --body '<command>'`, the command that runs the app's suite against the deployed dev (for example `npx playwright test --project=dev`). The `dev` environment must exist (Settings > Environments). Without it, only the `[dev]` items prove a commit.
2. **The promote command.** Create the `prod` environment, put prod's deploy secrets in it, and `gh variable set PROMOTE_COMMAND --env prod --repo stevebargelt/<app> --body '<command>'`. The command reuses the build dev ran for `$SHA`; `GH_TOKEN` is set, so it can look up dev's deployment. For Vercel it is `vercel promote <dev's deployment of $SHA> --yes --token "$VERCEL_TOKEN"`, with the deployment's URL looked up the way the app's dev deploy records it (a GitHub deployment for the commit, or `vercel ls`). Turn off any deploy that ships `main` to prod directly, or prod receives unproven commits.
3. **Check it.** `gh workflow run agent-promote.yml --repo stevebargelt/<app>`; the `decide` job's log prints the decision as JSON (`{"action": "promote", "sha": ...}` once a commit is proven).

Changing the template later: edit `templates/agent-runner/`, then rerun the script for each app. On an app that is already up to date it changes nothing.

## Day to day

| To | Do |
|---|---|
| Queue work | `/to-tickets` (or `/triage`) labels the tickets `ready-for-agent`. Label a whole set at once; blocked ones wait |
| Queue work from a Claude Code session | the session labels each issue with its own command, `gh issue edit <n> --add-label ready-for-agent`, one issue per command: a `for` loop does not match the allow rules. Needs `Bash(gh issue edit *)` and `Bash(gh pr edit *)` in `~/.claude/settings.json` (step 8 above) |
| Start one by hand | `gh workflow run agent.yml --repo stevebargelt/<app> -f issue=<n>` |
| See what's running | the `agent-working` label (on hover in a parent's sub-issue list); the "Agent started" comment links the run |
| Ask for changes on a PR | comment `@claude <what to change>` |
| Review a PR again | add the `agent-review` label (it also clears `needs-owner`) |
| Install a workflow an agent staged | read it in the PR's diff, then merge the PR |
| See what's waiting on you | the `needs-owner` label on PRs (the comment says why); the pinned `Owner checks` issue for checks after merges; `ready-for-human` issues |
| Let a one-way door reach prod | comment `approve` on its `promotion-hold` issue |
| Report a failed check | comment `fail <id>: <what you saw>` on the `Owner checks` issue |
| Read what an agent did | From home, `/retro on the last 20 agent runs` (or `on MeatGeek #450`). Behind it, `bin/agent-logs --last <n> [app...]` or `bin/agent-logs <app> <issue or PR>` fetches the transcripts into `agent-logs/<app>/<n>/` as JSON and Markdown and writes `agent-logs/index.md` (result, turns, time, cost, failed tool calls per run). Kept 30 days |
| Stop auto-merge only | `gh variable set AGENT_AUTOMERGE --body false --repo stevebargelt/<app>` |
| Retry a parked issue | swap `ready-for-human` back to `ready-for-agent`; the label event starts it |
| Stop everything | `gh variable set AGENT_PAUSED --body true --repo stevebargelt/<app>` |

## Things learned the hard way

- **A fresh reviewer beats self-review.** Reviewing its own work, the agent missed a contrast failure on Pocket #24 that `/code-review` caught. That's why review is a separate run. Holds keep workflows, infrastructure and migrations for the owner.
- **The owner's steps go at the top of the PR body, and in the hold comment.** MeatGeek #258 said that merging before the owner's Key Vault steps would break the dev deploy. The agent cannot edit workflow files (the GitHub App is not allowed to), so it lists those changes for the owner.
- **Flaky CI is not the agent's fault.** MeatGeek's iOS simulator sometimes crashes mid-test ("Restarting after unexpected exit"). Re-run the failed job before asking `@claude` to fix anything.
- **Swift on the runner.** The action sets `safe.bareRepository=explicit`, and SwiftPM's caches are bare repositories. So packages are resolved before the action, into a private folder, and the agent builds with the global cache and resolution turned off. The prompt names that folder with `${{ runner.temp }}`, because `RUNNER_TEMP` is not set in Claude's shell.
- **`@claude` on the agent's own PRs** needs `restrict_untrusted_prs: "false"`, because the action does not count `claude[bot]` as having write access. Do not `@claude` on a PR you have not read.
- **Runs started by the workflow itself** come from the `github-actions` bot, which `allowed_bots` lets through.
- **A PR runs the workflow version from its merge ref, not the latest `main`.** After a template change, an older PR still runs the old review. Update its branch first (`gh pr update-branch <n>`), then add `agent-review`.
  Worse: when the PR's copy of the agent workflow differs from `main`'s, `claude-code-action` skips entirely ("Workflow validation failed. The workflow file must exist and have identical content to the version on the repository's default branch") and the step still reports **success**, so the review ends with "(no transcript)" and the PR stays a draft. MeatGeek #398 and #420 sat like that for hours after #441/#447/#458 changed the agent workflows. After any agent-workflow change, update every open agent PR's branch.
- **An agent cannot resolve conflicts on a PR that changes workflows.** Merging `main` into it carries `main`'s `.github/workflows/` changes, and GitHub refuses the App's push ("refusing to allow a GitHub App to create or update workflow … without workflows permission"). `@claude` resolves it locally but cannot push; the owner's account must (MeatGeek #476). Staging keeps agent PRs out of `.github/workflows/` altogether: the install happens on `main`, after the merge.
- **The review uses `pull_request`, not `pull_request_target`.** The action gets its Claude App token by exchanging the run's OIDC token, and that exchange rejects `pull_request_target` ("Invalid OIDC token"). The built-in token is no substitute: its pushes and merges start no workflows.
- **An agent run has about an hour of GitHub access.** The Claude App's token expires after 60 minutes, and then `gh` and `git push` fail with 401. The prompts say to push by minute 50, and a ticket that needs longer should be split (MeatGeek #247 became #271 and #272).
- **Only an App token's merge starts the deploy.** Auto-merge is turned on by the review agent, which runs with the Claude App's token. A merge done with the built-in workflow token would not start `main`'s CI, the deploy, or the release job.
- **The owner's Claude Code session hands all fixes and features to the runner.** A PR opened from the owner's session never reviews itself (the review starts by itself only on `claude[bot]` drafts), so all fix and feature work goes through `ready-for-agent`. The session's own work is only what the runner cannot do: edits under `.claude/` (runner agents cannot write there), live verification and owner checks, triage, diagnosis and specs. A PR from that work gets `agent-review` once it is green. When adding a label is refused, the session stops and asks the owner; it never builds the work locally instead. On MeatGeek (2026-12-05/06), Claude Code's auto mode started refusing the label commands, the session built six fixes itself and opened them as the owner, and ten green PRs sat waiting for the owner.
- **Never find a PR with `gh pr list --search`** in these workflows. The search index lags a new PR, and that once parked an issue whose PR existed.
