# An agent run gets macOS only for iOS work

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
- Apps with no Xcode project, and private ones, are unchanged: every job runs on Linux.
