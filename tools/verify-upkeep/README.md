# verify-upkeep

Keeps each app's verification skill honest as the app changes. Once a week, on the owner's Mac, it runs
pstack's `/maintain-verification-skill` on every app whose skill may be stale. That pass reads every feature
from source, drives every feature live, and opens at most one pull request of proven corrections. A stale
feature map makes the agent runner's verify step fail, or worse, prove the wrong thing.

It runs on the Mac, not in the GitHub Actions runner: the pass writes under `.claude/`, which runner agents
can't write, and it drives the real app with the owner's environment (dev credentials, the desktop app, the
iOS simulator).

```bash
tools/verify-upkeep/verify-upkeep                  # run every app that needs it
tools/verify-upkeep/verify-upkeep --dry-run        # say what would run and why; run nothing
tools/verify-upkeep/verify-upkeep --only <app>     # only <code root>/<app>
```

## What it does

For each repository under the code root (`~/code`; `VERIFY_UPKEEP_CODE_ROOT` overrides) that has
`.claude/skills/verify-*/SKILL.md`, one at a time:

1. `git fetch origin`. The **last upkeep** is the newest commit on `origin/main` touching
   `.claude/skills/verify-*`.
2. It **runs** when `origin/main` has commits since the last upkeep that change anything outside `.claude/`,
   `docs/` and tests (`test/`, `tests/`, `__tests__/`, `*Tests/`, `e2e/` directories and `*.test.*`,
   `*.spec.*`, `*_test.*` files), or when there has been no upkeep yet.
3. Otherwise it runs when there is **map drift**: a pull request merged since the last upkeep whose text says
   `map drift` (`gh pr list --state merged --search '"map drift" merged:>…'`). A runner verify step that
   fails because a feature isn't in the map, or a handle no longer exists, writes the Evidence line
   `verify: map drift, <feature>`.
4. Otherwise it **skips**, and prints why.

A run adds a fresh git worktree of `origin/main` in a temporary directory (never the owner's working copy)
and runs, there, with the repository's own committed settings and no model named:

```
claude -p "Run /pstack:maintain-verification-skill. Open at most one pull request; when it is green, add the agent-review label." --permission-mode acceptEdits
```

The worktree is removed afterwards, whether `claude` succeeded or not. Each run appends to
`~/Library/Logs/verify-upkeep/<app>.log`. The pass exits 1 if any run failed.

Only one pass runs at a time (a lock in `~/Library/Logs/verify-upkeep/.lock`): the iOS simulator and the app
instances must not run twice at once. A second pass started meanwhile exits 3 and runs nothing.

## Weekly on the Mac

A launchd agent runs it every Sunday at 03:00, with `--if-on-ac-power`: on battery it does nothing until the
next week. A Mac asleep at 03:00 runs it when it wakes. The pass logs to
`~/Library/Logs/verify-upkeep/verify-upkeep.log`. The agent records the `node`, `claude` and `PATH` of the
shell you install it from, so run it again after changing any of them:

```bash
tools/verify-upkeep/install-login-agent            # install; runs at the next Sunday 03:00
tools/verify-upkeep/install-login-agent --print    # show the plist, install nothing
tools/verify-upkeep/uninstall-login-agent          # stop and remove (keeps the logs)
```

## Tests

Run by CI, with stub `claude`, `gh` and `pmset` that record their calls; nothing reaches Claude Code or
GitHub:

```bash
tools/verify-upkeep/test-verify-upkeep   # the skip rule, map drift, the worktree, one pass at a time, --dry-run, --only
tools/verify-upkeep/test-login-agent     # the plist install-login-agent --print writes
```
