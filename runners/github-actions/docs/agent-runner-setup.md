# Setting an app up for the agent runner

How to put an app on the agent runner ([ADR 0001](../../../docs/adr/0001-github-action-as-agent-runner.md)), then use it day to day. Why this runner: [agent-runners.md](agent-runners.md). Why it lives in the Kit and runs only where the tracker is GitHub Issues: [ADR 0003](../../../docs/adr/0003-kit-installed-by-each-home.md).

Verified: 2026-11-27, on Pocket and MeatGeek, by running every step below.
- Not yet proven: a merge installing its staged workflow on `main` ([ADR 0004](../../../docs/adr/0004-merge-installs-staged-workflows.md)). The label that did it before was proven on MeatGeek (2026-12-01, draft #563).
- Blocker chain, on Pocket: #30 waited on #29, then closing #29 started #30 → PR #34.
- Full flow with review and auto-merge, on Pocket: #38 → draft #39 → the review agent found a stale doc comment and fixed it → ready for review → auto-merged by `claude[bot]` → #38 closed, and `main`'s CI and the release job ran on the merge.
- On MeatGeek: the macOS runner and the `@claude` fix loop (#258); a chain of spec #237's tickets run, reviewed and auto-merged one after another (#264, #266, #268, #273, #274, #275, #280, #281), each merge releasing the next; and the lock-screen Live Activity seen on a real iPhone.
- Not yet proven: `agent-update-branch` has run after every merge but has not yet met a conflicting PR. The conflicts so far (#268, #274) were fixed by `@claude` before it existed.

## Run it from a clone of the Kit

The installer runs from a clone of the Kit, not from the installed plugin, so its path does not change with each plugin version. It reads its callers from that clone, and the app from a clone of its own beside the others:

```sh
git clone https://github.com/stevebargelt/stevieb-kit.git ~/code/stevieb-kit   # once per machine
cd ~/code/stevieb-kit/runners/github-actions
export AGENT_CLONE_ROOT=~/code      # where the apps are cloned; ~/code when unset
bin/install-agent-action <app> --dry-run
```

Every machine follows the Kit's `main` ([ADR 0005](../../../docs/adr/0005-every-machine-follows-main.md)), so pull the clone before installing (`git -C ~/code/stevieb-kit pull --ff-only`). The home's pointers file says where its Kit clone lives. Paths below (`bin/`, `templates/`, `test/`) are relative to `runners/github-actions/` in that clone.

## Steps for a new app

The script does the steps marked (script). The owner does the others.

1. (script) `bin/install-agent-action <app> --dry-run` prints, for each runner workflow, the caller it would write (`new`, `unchanged`, or `differs` with the diff), each file it would remove, the settings, and the verification skill issue it would file (step 9). Read them. Callers call the Kit at `stable`; `--ref main` for pocket. `<app>` is a clone under `AGENT_CLONE_ROOT` (default `~/code`).
2. (script) `bin/install-agent-action <app>` opens the PR, creates the labels, checks both secrets, and makes a public repository collaborators-only (it exits 1 when a setting did not take). With `WORKFLOW_INSTALL_TOKEN` in the environment it sets that secret itself.
3. **Token secret** (owner). Every app uses the same token, made once with `claude setup-token` and kept in the password manager. Paste it at `https://github.com/stevebargelt/<app>/settings/secrets/actions`, as `CLAUDE_CODE_OAUTH_TOKEN`, or with `gh secret set CLAUDE_CODE_OAUTH_TOKEN --repo stevebargelt/<app>` and paste at the prompt.
   - Not from a Claude Code session: `pbpaste` there reads an empty clipboard, and an empty secret fails every run at once ("CLAUDE_CODE_OAUTH_TOKEN … is required").
   - Paste it on one line. A line break in it fails the first turn with nothing spent.
4. **The workflow install token** (owner, once for every app):
   1. Go to https://github.com/settings/personal-access-tokens/new.
   2. Name it `workflow-install` and give it an expiration of 1 year.
   3. Set Resource owner to `stevebargelt`, and Repository access to **All repositories**, or only the apps. The default, Public repositories, is read-only and shows no permissions.
   4. Under Permissions, set Read and write for **Contents**, **Workflows**, **Pull requests** and **Issues**. The same token brings PRs that are only behind `main` up to date (`agent-update-branch.yml`). With only the first two, the install's push works but its stale-copy issue and the PR's stale comment fail with "Resource not accessible by personal access token". A fine-grained token's permissions can be edited later without changing the secret. For an app on Vercel whose token is already in another environment, add Read and write for **Secrets**, **Environments** and **Administration** too: `agent-vercel-bootstrap.yml` creates `vercel-preview` and fills it with them.
   5. Generate it and keep it in 1Password.
   6. Store it per app with `gh secret set WORKFLOW_INSTALL_TOKEN --repo stevebargelt/<app>`, pasting at the prompt (not from a Claude Code session; see step 3). Or run step 2 with `WORKFLOW_INSTALL_TOKEN` exported.
   7. When it expires, the install after a merge fails with a 401 in the run. Make a new one and set it again in each app.
5. **Claude GitHub App** (owner): https://github.com/apps/claude → Configure → give it the repository. Its token is what lets the agent's PRs start CI.
6. **Azure, for an app on Azure** (owner), from the home repo, whose `azure-reader` tool grants and trusts the identity (the Kit's `azure-reader.sh` only sets up a run): `bin/azure-reader trust stevebargelt/<app>`, `bin/azure-reader grant <resource-group>` for each resource group whose logs and metrics the agents may read, then reinstall (step 2).
7. **Auto-merge** (owner, or Claude with the owner's go):
   - The installer (step 2) allows auto-merge and protects `main`, requiring the jobs of its `ci.yml`, and creates the labels. Without a required check, "merge when green" merges straight away. Its output's `settings:` lines say what it set, and anything it could not.
   - Opt the app in: `gh variable set AGENT_AUTOMERGE --body true --repo stevebargelt/<app>`.
8. **Let owner sessions queue work** (owner, once per machine that runs owner sessions). In `~/.claude/settings.json`, add these two entries to the `permissions.allow` array:
   ```json
   "Bash(gh issue edit *)",
   "Bash(gh pr edit *)"
   ```
   When the file has no `permissions` key yet, add one at the top level instead: `"permissions": { "allow": ["Bash(gh issue edit *)", "Bash(gh pr edit *)"] }`. Check that the file is still valid JSON with `python3 -m json.tool ~/.claude/settings.json`: it prints the file back, with no error.
   Then a Claude Code session can add `ready-for-agent` to an issue and `agent-review` to a PR. The owner adds them by hand: a session that tries to grant itself permissions is refused, and that refusal is correct.
9. **Verification skill** (owner, in a Claude Code session in the app). Run pstack's `/create-verification-skill`, prove the new skill end to end (its own step 4), and commit it as `.claude/skills/verify-<app>/SKILL.md`. Runner agents drive the real app with it to prove a user-facing change ([#85](https://github.com/stevebargelt/stevieb-kit/issues/85)), and cannot write under `.claude/`, so only an owner session can make it. Until it is on `main`, step 2 warns and files a `ready-for-human` issue titled `Create the verification skill` (once: not while one is open), which pulse shows under Needs you. Close that issue when the skill is merged.
10. Merge the PR once CI is green. GitHub runs issue-triggered workflows only from the default branch.
11. Nothing starts on merge. Issues already labelled stay put until someone starts them: `gh workflow run agent.yml --repo stevebargelt/<app> -f issue=<n>`.

## Promotion: prod receives only commits proven on dev

An app with a deployed environment (a workflow whose name says deploy and dev) gets the promotion caller ([ADR 0006](../../../docs/adr/0006-verified-merge-promoted-prod.md)). How an app plugs in (owner, once per app, after the installer's pull request merges):

1. **The e2e, if the app has one.** Run it in the dev deploy workflow, after the deploy, in a job named for it (acceptance, e2e, smoke, verify or test). Without one, the deploy alone proves a commit.
2. **The promote command.** Create the `prod` environment, put the secret the command needs in it as `PROMOTE_SECRET` (`gh secret set PROMOTE_SECRET --env prod --repo stevebargelt/<app>`; for several, put JSON or dotenv in it and parse it in the command), and `gh variable set PROMOTE_COMMAND --env prod --repo stevebargelt/<app> --body '<command>'`. The command sees `$SHA`, `$PROMOTE_SECRET` and `GH_TOKEN` (to look up dev's deployment), and no other secret: GitHub passes a job's secrets only as its workflow maps them. It reuses the build dev ran for `$SHA`. For Vercel it is `vercel promote <dev's deployment of $SHA> --yes --token "$PROMOTE_SECRET"`, with the deployment's URL looked up the way the app's dev deploy records it (the GitHub deployment the dev deploy workflow made for the commit, or `vercel ls`). Not just any deployment for `$SHA`: the `promote` job, being in the `prod` environment, also creates one, for main's head at the time and with no URL. Turn off any deploy that ships `main` to prod directly, or prod receives unproven commits.
3. **Check it.** `gh workflow run agent-promote.yml --repo stevebargelt/<app>`; the `decide` job's log prints the decision as JSON (`{"action": "promote", "sha": ...}` once a commit is proven).

## iOS live proof: the app in the simulator against dev

An iOS app with a macOS runner and a dev deploy gets `ios-live-proof.yml` once it sets `LIVE_PROOF_PROVE` ([#313](https://github.com/stevebargelt/stevieb-kit/issues/313), [ADR 0011](../../../docs/adr/0011-runner-threat-model.md)). It proves each iOS pull request (dispatched from main, reported as the commit status `ios-live-proof`), each dev deploy that succeeds, and a dispatch. A red proof on main files one `ready-for-agent` issue. Owner, once per app:

1. **The scripts.** `LIVE_PROOF_PROVE` (repository variable): the path of the app's prove script. It runs at the commit under proof on the macOS runner, with `LIVE_PROOF_ACCOUNT` and `LIVE_PROOF_RESOLVED` (files of `KEY=value` lines), `LIVE_PROOF_EVIDENCE` (a folder the run uploads: put only what is safe to publish there, never an xcresult), `LIVE_PROOF_SHA` and `LIVE_PROOF_PR`. Optional `LIVE_PROOF_RESOLVE`: the path of a script run from the default branch that prints `KEY=value` lines on stdout, never a secret. Optional `LIVE_PROOF_VERIFY`: the path of a script run from the default branch after a passing proof, never the pull request's code and never the test account, with `LIVE_PROOF_RESOLVED`, `LIVE_PROOF_SHA`, and `LIVE_PROOF_STARTED` and `LIVE_PROOF_FINISHED` (the proof's start and end, Unix seconds) to scope a metrics query; its failure fails the proof.
2. **The trusted environment**, only with `LIVE_PROOF_RESOLVE` or `LIVE_PROOF_VERIFY`: `LIVE_PROOF_TRUSTED_ENV` names an environment that admits only the default branch. The resolve and verify jobs sign in to Azure over OIDC when it holds `LIVE_PROOF_AZURE_CLIENT_ID`, `LIVE_PROOF_AZURE_TENANT_ID` and `LIVE_PROOF_AZURE_SUBSCRIPTION_ID`.
3. **The test account.** Create the environment `live-proof` (any branch) with one secret, `LIVE_PROOF_ENV`: the dev test account as `KEY=value` lines. Nothing else goes in it: it runs the pull request's code.
4. **Sharing the account.** `LIVE_PROOF_GROUP` (default `ios-live-proof`) is the proof's concurrency group: the same name as the web proof's when they share a TOTP user.
5. **Rerun the installer** and merge its pull request. The installer makes `ios-live-proof` a required check on the default branch, as it does the CI jobs. A red proof on an open `claude[bot]` pull request starts `agent-fix.yml`, with the same cap of two fix runs.

## Options and owner steps

- **A Claude login for the app** ([ADR 0007](../../../docs/adr/0007-claude-login-for-the-app.md)). On: `gh variable set AGENT_CLAUDE_LOGIN --body true --repo stevebargelt/<app>`. Off: `gh variable set AGENT_CLAUDE_LOGIN --body false --repo stevebargelt/<app>`. Read at run time.
- **macOS for all of an app's agent work** ([ADR 0002](../../../docs/adr/0002-agent-runner-per-issue.md)), public repositories only. On: `gh variable set AGENT_RUNNER --body macos --repo stevebargelt/<app>`. Off: `gh variable delete AGENT_RUNNER --repo stevebargelt/<app>`.
- **The Vercel preview environment**, when the installer says it is missing and no other environment holds the token: `gh api -X PUT repos/stevebargelt/<app>/environments/vercel-preview`, `gh secret set VERCEL_TOKEN --env vercel-preview --repo stevebargelt/<app>`, `gh variable set VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` with `--env vercel-preview` (the `orgId` and `projectId` from `.vercel/project.json` after `vercel link`), and `gh secret set VERCEL_AUTOMATION_BYPASS_SECRET --repo stevebargelt/<app>` with the project's Protection Bypass for Automation. In Vercel, the project's Preview environment variables point at the dev API.
- **Rotating the Vercel bypass secret.** In the Vercel project, Settings > Deployment Protection > Protection Bypass for Automation, generate a new secret and revoke the old one; then `gh secret set VERCEL_AUTOMATION_BYPASS_SECRET --repo stevebargelt/<app>` with it (or `gh secret delete VERCEL_AUTOMATION_BYPASS_SECRET --repo stevebargelt/<app>` and `gh workflow run agent-vercel-bootstrap.yml --repo stevebargelt/<app>`). Set the new value wherever else the project's secret is sent.
- **Renewing the interaction limit.** When pulse shows a `lockdown:` line, run the command it gives, or one of these, or rerun the installer:
  - an account-wide limit: `gh api -X PUT user/interaction-limits -f limit=collaborators_only -f expiry=six_months`
  - a repository's own: `gh api -X PUT repos/stevebargelt/<app>/interaction-limits -f limit=collaborators_only -f expiry=six_months`
  - an organization-wide limit: `gh api -X PUT orgs/<org>/interaction-limits -f limit=collaborators_only -f expiry=six_months`
- **The transcript key on a new machine.** `op document get "github action agent logs key" --vault Personal --out-file ~/.config/home/agent-logs.key && chmod 600 ~/.config/home/agent-logs.key`.
- **zizmor exceptions.** The installer writes the callers' reviewed exceptions into the app's `.github/zizmor.yml` and keeps the app's own.
- **A change to a caller** (`callers/<name>.yml`) needs `bin/install-agent-action <app>` again in each app. A change to a called workflow needs nothing in the apps.

## Day to day

| To | Do |
|---|---|
| Queue work | `/to-tickets` (or `/triage`) labels the tickets `ready-for-agent`. Label a whole set at once; blocked ones wait |
| Queue work from a Claude Code session | the session labels each issue with its own command, `gh issue edit <n> --add-label ready-for-agent`, one issue per command: a `for` loop does not match the allow rules. Needs `Bash(gh issue edit *)` and `Bash(gh pr edit *)` in `~/.claude/settings.json` (step 8 above) |
| Start one by hand | `gh workflow run agent.yml --repo stevebargelt/<app> -f issue=<n>` |
| See what's running | the `agent-working` label (on hover in a parent's sub-issue list); the "Agent started" comment links the run |
| Ask for changes on a PR | comment `@claude <what to change>` |
| Review a PR again | add the `agent-review` label; a PR that carries `needs-owner` stays held until you remove that label |
| Install a workflow an agent staged | nothing when it passes the staged-workflow policy (it merges itself); when held, read it in the PR's diff, then merge the PR |
| See what's waiting on you | the `needs-owner` label on PRs and on issues past the partial-PR cap (the comment says why); the `owner-check` label for checks after merges (pulse lists them); `ready-for-human` issues |
| Let a one-way door reach prod | comment `approve` on its `promotion-hold` issue |
| Read what an agent did | From home, `/retro on the last 20 agent runs` (or `on MeatGeek #450`). Behind it, `bin/agent-logs --last <n> [app...]` or `bin/agent-logs <app> <issue or PR>` fetches the transcripts into `agent-logs/<app>/<n>/` as JSON and Markdown and writes `agent-logs/index.md` (result, turns, time, cost, failed tool calls per run). Kept 30 days |
| Stop auto-merge only | before the app's verify skill first passes its Doctor: `gh variable set AGENT_AUTOMERGE --body false --repo stevebargelt/<app>`. After that, `AGENT_AUTOMERGE` is ignored; `gh variable set AGENT_PAUSED --body true` stops every run |
| Check the Verification setup | `gh workflow run agent-verify-doctor.yml --repo stevebargelt/<app>` runs each verify skill's Doctor in the runner; agent-review auto-merges only while its latest run passed |
| Retry a parked issue | swap `ready-for-human` back to `ready-for-agent`; the label event starts it |
| Renew the interaction limit | when pulse shows a `lockdown:` line, run the command it gives (see "Renewing the interaction limit" above) |
| Stop everything | `gh variable set AGENT_PAUSED --body true --repo stevebargelt/<app>` |

## Things learned the hard way

- **A fresh reviewer beats self-review.** Reviewing its own work, the agent missed a contrast failure on Pocket #24 that `/code-review` caught. That's why review is a separate run. Holds keep workflows, and only the one-way doors in infrastructure and migrations, for a person, or a session agent with the owner's say-so (`needs-owner`).
- **The owner's steps go at the top of the PR body, and in the hold comment.** MeatGeek #258 said that merging before the owner's Key Vault steps would break the dev deploy. The agent cannot edit workflow files (the GitHub App is not allowed to), so it lists those changes for the owner.
- **Flaky CI is not the agent's fault.** MeatGeek's iOS simulator sometimes crashes mid-test ("Restarting after unexpected exit"). Re-run the failed job before asking `@claude` to fix anything.
- **Swift on the runner.** The action sets `safe.bareRepository=explicit`, and SwiftPM's caches are bare repositories. So packages are resolved before the action, into a private folder, and the agent builds with the global cache and resolution turned off. The prompt names that folder with `${{ runner.temp }}`, because `RUNNER_TEMP` is not set in Claude's shell.
- **`@claude` on the agent's own PRs** needs `restrict_untrusted_prs: "false"`, because the action does not count `claude[bot]` as having write access. Do not `@claude` on a PR you have not read.
- **Runs started by the workflow itself** come from the `github-actions` bot, which `allowed_bots` lets through.
- **A PR runs the workflow version from its merge ref, not the latest `main`.** When the PR's copy of the agent workflow differs from `main`'s, `claude-code-action` skips entirely ("Workflow validation failed. The workflow file must exist and have identical content to the version on the repository's default branch") and its step still reports **success**. MeatGeek #398 and #420 sat like that for hours after #441/#447/#458 changed the agent workflows, and meatgeekv2 #906's review passed without reviewing anything after a Kit update. So every workflow that runs Claude checks, right after the action, that Claude ran (the `Check that Claude ran` step, which runs the Kit's `agent-ran.sh`, read from the default branch on GitHub), and fails when it did not:
  - `agent-review` comments "Not reviewed" on the PR and starts `agent-update-branch` with `review=true`, which merges `main` in (resolving conflicts, or saying it could not) and adds `agent-review` to review it again. It does this once per head commit; a second skip at the same commit asks the owner to update the branch by hand.
  - `agent-mention` fails red with the reason, and nothing runs it again. A comment in the PR's conversation runs `main`'s copy, so asking again is enough. For an `@claude` in a PR review, which runs the PR's copy, merge `main` into the branch first (`gh pr update-branch <n>`), then ask again.
  - `agent.yml` starts itself again from `main`'s copy.
  - A PR that changes the agent workflow itself cannot be fixed by a merge: the comment says to stage the change under `.github/staged-workflows/` instead.
- **An agent cannot resolve conflicts on a PR that changes workflows.** Merging `main` into it carries `main`'s `.github/workflows/` changes, and GitHub refuses the App's push ("refusing to allow a GitHub App to create or update workflow … without workflows permission"). `@claude` resolves it locally but cannot push; the owner's account must (MeatGeek #476). Staging keeps agent PRs out of `.github/workflows/` altogether: the install happens on `main`, after the merge.
- **The review uses `pull_request`, not `pull_request_target`.** The action gets its Claude App token by exchanging the run's OIDC token, and that exchange rejects `pull_request_target` ("Invalid OIDC token"). The built-in token is no substitute: its pushes and merges start no workflows.
- **An agent run has about an hour of GitHub access.** The Claude App's token expires after 60 minutes, and then `gh` and `git push` fail with 401. The prompts say to push by minute 50, and a ticket that needs longer should be split (MeatGeek #247 became #271 and #272).
- **Only an App token's merge starts the deploy.** Auto-merge is turned on by agent-review's own "Merge when nothing holds" step, with a Claude App token it exchanges for the run's OIDC token (as `claude-code-action` does). A merge done with the built-in workflow token would not start `main`'s CI, the deploy, or the release job.
- **The reviewer merged a held PR before the holds ran** (meatgeekv2 #961, 2026-12-14). The hold rules said the Terraform plan for a changed module could not run, a hold; the review agent then ran `gh pr merge --auto` itself, and with green checks the PR merged at once. "Check the result" and "Enforce the holds" ran 16 seconds later on a merged PR and did nothing: no `needs-owner`, no hold comment. #938 and #922 merged the same way, seconds before the checks. Only a sentence in the prompt had stopped it. Now merging is the workflow's: a hook refuses the agent's merge commands, and the workflow's own step merges after the holds are enforced (`bin/test-holds` replays #961).
- **The owner's Claude Code session hands all fixes and features to the runner.** A PR opened from the owner's session never reviews itself (the review starts by itself only on PRs `claude[bot]` opens), so all fix and feature work goes through `ready-for-agent`. The session's own work is only what the runner cannot do: edits under `.claude/` (runner agents cannot write there), live verification and owner checks, triage, diagnosis and specs. A PR from that work gets `agent-review` once it is green. When adding a label is refused, the session stops and asks the owner; it never builds the work locally instead. On MeatGeek (2026-12-05/06), Claude Code's auto mode started refusing the label commands, the session built six fixes itself and opened them as the owner, and ten green PRs sat waiting for the owner.
- **Never find a PR with `gh pr list --search`** in these workflows. The search index lags a new PR, and that once parked an issue whose PR existed.
- **What a called workflow can and cannot rely on** (ADR 0008). Shown live on 2026-12-14 with a private caller and a public called workflow on one personal account, on two scratch repositories since deleted; the runs are listed on issue #163.
  - `secrets: inherit` hands the caller's repository secrets to a called workflow in another repository of the same account.
  - A called job with `environment:` reads that environment's secrets and variables from the caller's repository. The caller passes nothing more.
  - Repository variables (`vars.*`) are the caller's.
  - `job.workflow_repository` and `job.workflow_sha` name the called repository and the exact commit that was called. A step checks the Kit out at that commit with them. `github.workflow_ref` and `github.workflow_sha` are still the caller's.
  - A check run is named `<caller job> / <called job>`. A context an app requires of its CI must be that full name.
  - The Claude App's token exchange works from a private caller.
  - `claude-code-action` compares the **caller** file with the default branch. A change to the called workflow on `main` while a pull request is open does not trip it: the next run uses the new commit. A pull request that changes a caller does trip it: the action skips and its job still ends in success.
- **A private repository on a free account has no branch protection and no auto-merge.** Both need a paid plan or a public repository. Nothing that depends on a required check protects such an app.
