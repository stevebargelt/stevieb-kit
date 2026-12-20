# The runner defends against a pull request, not against its own reviewer

The runner's review had grown defences against a reviewer agent that turns hostile mid-run (hashing its environment, re-reading its own scripts, a hook against merging, a separate runner for the merge) and retries for races measured in seconds. They were about 430 lines of the review, and most of the findings on the runner's own pull requests were inside them.

## In scope

- **A pull request cannot change what judges it.** The review reads its rules, its scripts and the instruction files from the base branch, and a pull request that changes them, or loosens a check, holds for the owner.
- **A pull request cannot reach secrets.** Secrets reach only the jobs the called workflows grant them to, and a change to how they reach jobs holds for the owner.

## Out of scope

- **A reviewer agent turning hostile mid-run.**
- **Races shorter than a minute** between GitHub events.

An out-of-scope threat is a line on #233 and is never built. Code that exists only for one is deleted.

## Considered options

- **Keep the defences**: they guarded against an agent the Kit already trusts to write the code, and their own bugs were the runner's largest source of findings.
- **Retry on races**: a retry hides the race and turns a rare failure into a slow one. Work moves on events instead.

## Consequences

- The review is one agent run, and a failure in it shows as a red run, not as a retry.
- A threat that moves into scope needs a new decision before any code.

## Amended 2026-12-20

- **A pull request's code may hold an app's dev test account, and nothing else** ([#313](https://github.com/stevebargelt/stevieb-kit/issues/313)). The account signs in to dev only and is rotated by replacing one secret. The iOS live proof runs a pull request's code in the `live-proof` environment, whose only secret is that account, with `contents: read` and no `id-token`. Anything that needs an Azure or deploy identity runs main's code in the app's trusted environment, which admits only the default branch, and hands on values that are not secrets.
