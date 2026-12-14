# Apps call the Kit's agent runner workflows at main

Until now the installer copied the agent runner's workflows and scripts into each app, rendered for that app. Every change to them then needed a reinstall pull request in every app, and the owner merged each one, because it changes `.github/workflows/`. meatgeekv2 took 23 of them in two weeks (2026-11-30 to 2026-12-14). Five repositories run the runner, and 10 to 20 will.

Now each app holds one **caller** per runner workflow: a small file, the same in every app, that runs the Kit's **called workflow** of the same name with `uses: stevebargelt/stevieb-kit/.github/workflows/<name>.yml@main`. A merge to the Kit's `main` that changes a called workflow changes every app's runner at its next run, with no pull request in any app. This is [ADR 0005](0005-every-machine-follows-main.md)'s rule for the plugin, applied to the runner.

- **A caller holds only what GitHub reads before a run starts**: the triggers, the permissions and the secrets handed over. A called workflow works out everything else about the app when it runs, from the checkout (`go.mod`, `vercel.json`, the Terraform roots, the verify skill) and from repository variables.
- **An app has no copy of the runner's scripts or of the baseline coding standards.** Each run reads them from the Kit at the commit it was called at (`job.workflow_repository`, `job.workflow_sha`). The app keeps what is its own: `CODING_STANDARDS.md`, which the review still applies, and its `refresh-generated` hook. A run ignores the `kit-baseline` block in `CODING_STANDARDS.md` and applies the Kit's current baseline; the block stays for sessions.
- **The source stays in `runners/github-actions/`**, where an agent can change it. GitHub runs a called workflow only from `.github/workflows/`, where the Claude App may not push, so a job on each merge to `main` copies the source there with `WORKFLOW_INSTALL_TOKEN`.
- **The Kit is its own first app.** It uses the same caller at `@main`, so a Kit pull request that changes the review is reviewed by `main`'s review, and a bad merge shows in the Kit's next run.
- **A Kit pull request that changes the runner merges after review and a green `check`, unless it changes the review's rules or how secrets reach jobs.** That is the hold rule issue #139 sets for runner changes, and this decision adds none of its own, though no reinstall pull request stands behind a runner change any more. #139 isn't built yet: until it is, the Kit holds every pull request that changes `runners/github-actions/` for the owner.
- **A called workflow holds no logic of its own.** Every decision (which toolchain, which runner, what holds, what to wait for) is in a script with a test Kit CI runs. The workflows are linted and otherwise only call those scripts. The installer's golden files go with the rendering they tested.

## Considered Options

- **Keep copying**: what the Kit did. One owner-merged pull request per app per change.
- **A promoted ref** (apps call `@runner-live`, which advances only to a commit a real agent run has passed on in the Kit): a bad merge would stop at the Kit. The Kit merged 74 pull requests in those two weeks, so the ref would always be behind, and it is one more place for work to get stuck. Take it up after the first bad merge that reaches an app unnoticed.
- **Pin each caller to a commit**: every change is a pull request in every app again.
- **The installer writes the app's differences into the caller as inputs**: a reinstall returns with each new input.
- **One caller for every trigger**, with the Kit deciding what runs: a new workflow would need no install either, but it runs on every event, renames the workflows pulse and the day-to-day commands name, and puts every job's permissions in one file.

## Consequences

- A bad merge reaches every app at once, and runs there with that app's secrets, read by no person first. What stands against it is the review, the rule that a called workflow holds no logic, the hold on review rules and secret handling, and the Kit running each change first. The fix is a revert, which reaches every app the same way; `AGENT_PAUSED` stops one app.
- The rule that every `uses:` is pinned to a tag or commit gets one exception, named exactly: the Kit's own called workflows at `@main`. It applies in the Kit's staged-workflow policy and in any app that lints its workflows.
- A caller grants every permission the runner uses, and each called job narrows them. A new permission, secret or trigger, or a new runner workflow, still needs one install round across the apps: the caller changes.
- The helpers an Azure app's runs need (`azread`, `agent-verify-token`) move from the owner's home into the Kit, with anything of the owner's accounts read from repository variables.
- `claude-code-action` gets its Claude App token from a called workflow in another repository of the same account (<https://github.com/anthropics/claude-code-action/issues/443>). Not yet proven, and settled by a live spike before anything is built: `secrets: inherit` on a personal account (GitHub documents it for organizations), an environment's secret inside a called workflow, that a called job can read the Kit commit it runs at (`job.workflow_repository`, `job.workflow_sha`) to fetch the scripts and baseline, which file the action compares with the default branch, and a private app calling the public Kit.
- Apps move one at a time, the Kit first and the busiest last, each after one issue in the one before has gone from `ready-for-agent` to merged on callers. Copy-install leaves the installer after the last one. The installer keeps its one-time setup: callers, labels, branch rules, the secrets check, the lockdown.
- [ADR 0004](0004-merge-installs-staged-workflows.md) still installs the workflows an app's agents stage for the app's own CI.
