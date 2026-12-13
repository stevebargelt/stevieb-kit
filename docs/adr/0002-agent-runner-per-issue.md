# An agent run gets macOS for iOS work, or for all work where the app opts in

The agent runner (ADR 0001) picks the machine for each run: `macos-26` when the work touches the app's iOS code, `ubuntu-latest` otherwise. `agent.yml` decides from the issue: its title, body, labels or comments name an iOS path or an iOS word (iOS, iPhone, iPad, Swift, SwiftUI, Xcode, xcodebuild, TestFlight). `agent-review.yml` and `agent-update-branch.yml` decide from the pull request's changed files. The iOS paths are the Xcode project's folder plus the `<dir>/**` path filters of the workflows that build it; `runners/github-actions/bin/install-agent-action` writes them into each workflow as `MACOS_PATHS`. `agent-mention.yml` stays on macOS, because an `@claude` comment's work can't be known ahead.

Until 2026-11-30, a public app with an Xcode project ran every agent job on macOS, so that any run could build and test the iOS app. On MeatGeek that queued most runs: GitHub runs at most 5 macOS jobs at once on Free, Pro and Team plans (Linux allows 20 or more), each `implement` job waited 20 to 45 minutes for a slot, and each run also spent about 10 minutes on Xcode setup and an iOS build, even for a Terraform or circuit-board ticket. Checked against 23 of MeatGeek's open issues, the rule sends 17 to Linux; the 6 it keeps on macOS are all iOS work.

## Considered Options

- **macOS for every run** (the old behaviour): never wrong, but the 5-job cap is the queue.
- **A self-hosted Mac runner**: no cap, but it ties runs to the owner's Mac being awake, which ADR 0001 chose the Action to avoid.
- **A label the owner adds by hand** (`needs-macos`): exact, but one more thing to remember on every iOS ticket. The rule reads labels too, so an `ios` label still works.

## Consequences

- A miss (iOS work that runs on Linux) can't build Swift. The agent is told so in its prompt and says in the pull request that the iOS build wasn't checked. The app's iOS CI (MeatGeek's `ios.yml`), which runs on those same paths, catches the build on the pull request, and the review agent runs on macOS because the PR now touches iOS paths.
- A false hit (an issue that mentions iOS in passing) only costs a macOS slot, as before.
- Tickets that will touch iOS should say so, by path or by word. The apps' issue-sizing guides say this.
- Apps with no Xcode project, and private ones, are unchanged: every job runs on Linux, unless a public one opts in (below).

## macOS for verification, where the app opts in (2026-12-13)

An app that ships for macOS but is not an Xcode project (riffbook, an Electron app) needs macOS for any change, not for work under some paths: its verify skill runs the app end to end in the runner, and on Linux it can't show a prototype, because `@anthropic-ai/sandbox-runtime` gives the prototype's dev server its own network namespace, out of the app window's reach (riffbook #127). On macOS the sandbox is Seatbelt, which is what the app ships with. The owner ruled to run its agent on macOS rather than weaken the Linux sandbox.

So an app opts in with the repository variable `AGENT_RUNNER` set to `macos`, which the installer reads as it reads `AGENT_CLAUDE_LOGIN` (ADR 0007). Then every agent job that runs the app runs on `macos-26` for all work: the build (`agent.yml`), review, branch update and `@claude` jobs, and the verify Doctor, which checks the setup those jobs verify with. The runner pickers keep their path rules and end on `runner=$MACOS_RUNNER`. The scheduled check, docs and architecture runs, which never run the app, stay on Linux. Public repositories only, as for Xcode: for a private one the installer refuses with a note and installs the Linux workflows. An app that has not opted in renders the same workflows as before.

- The 5-job macOS cap applies to such an app's every run. Riffbook is one app with few runs at once, and its CI already runs a `sandbox-macos` job on `macos-latest`.
- Read at install time, not at run time: the runner is picked before any job starts. Turning it off is `gh variable delete AGENT_RUNNER` and a reinstall.
- The Claude login step and the transcript scrub use nothing GNU-only (no `sed -i`, `stat -c` or `timeout`), and `$RUNNER_TEMP` is set on macOS as on Linux; `bin/test-macos-runner` runs both from a `RUNNER_TEMP` with a space in it.
