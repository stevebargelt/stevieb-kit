# pulse

A local dashboard that answers **"is agent work moving?"** for one home. It shows every agent run (this
Kit's GitHub Actions runner) across the owner's repositories and every Claude Code or Codex session on this
machine, now and over the last 7 days. Served on `http://127.0.0.1:4313` (bound to 127.0.0.1 only, and answering only requests addressed to
`127.0.0.1` or `localhost`, so another web page cannot read it by DNS rebinding).
Read-only: it never writes to GitHub or to a transcript. The one file it writes is its own
[history store](#the-history-store).

It runs from the committed bundle `tools/pulse/pulse.cjs` with plain `node` (Node 20 or newer; no install):

```bash
tools/pulse/pulse                    # serve on http://127.0.0.1:4313 ($PULSE_PORT overrides)
tools/pulse/pulse --json             # one reading on stdout, then exit (for sessions and skills)
tools/pulse/pulse --sample           # a made-up busy day, marked SAMPLE DATA: reads no credentials or files
tools/pulse/pulse --sample --json    # the same day as JSON
PULSE_SAMPLE_PIPELINE_DELAY_MS=60000 tools/pulse/pulse --sample   # the sample, its pipeline held back a minute
```

### The live proof

`tools/pulse/live-proof` drives the page in headless Chromium with Playwright (`live-proof.pw.ts`): it starts
`pulse --sample` (the committed bundle) on a free `PULSE_PORT`, prints an `ok` line per check, and ends with
`PASS pulse live proof`. CI's `check` job runs it on every pull request and on `main`. Run it here after
`npm ci` and, once, `npx playwright install chromium`.

### The verify skill

`.claude/skills/verify-pulse` is the Kit's own verify skill, the one the agent runner's verify step loads: its
`drive` starts `pulse --sample` the same way, runs the journeys of its feature map in headless Chromium and saves a
screenshot and an accessibility-tree excerpt per journey for the pull request's Evidence. `tools/pulse/test-verify-skill`
runs every journey, and checks that the Kit's `agent.yml` and `agent-review.yml` load the skill and upload its evidence.

Started at login on macOS by a launchd agent that keeps it running and logs to
`~/Library/Logs/pulse/pulse.log`, where each start logs, once, how long its first reading took (sessions,
agent runs and pipeline). It records the `node` and `PATH` of the shell you install it from, so run
it again after changing either:

```bash
tools/pulse/install-login-agent            # install and start
tools/pulse/install-login-agent --print    # show the plist, install nothing
tools/pulse/uninstall-login-agent          # stop and remove (keeps the logs)
```

## What it reads

**GitHub**, as the account `gh` is signed in as (token from `gh auth token`; never logged or served):

- Repositories: your own (`/user/repos?affiliation=owner`), not archived, pushed in the last 60 days, with
  `.github/workflows/agent.yml`. Rechecked every 15 minutes, with each one's auto-merge rule: whether
  `agent-verify-doctor.yml` has a successful dispatched run on its default branch (a push only starts one)
  (`/repos/{repo}/actions/workflows/agent-verify-doctor.yml/runs?branch=…&status=success&event=workflow_dispatch&per_page=1`), and
  whether it has **promotion** (`.github/workflows/agent-promote.yml`).
- Each promoting repository's **last promoted commit**, every 60 s with the pipeline: its default branch's newest
  50 commits (`/repos/{repo}/commits?sha=…&per_page=50`, as many as the runner's `promote.py` reads), newest
  first, and each one's statuses (`/repos/{repo}/commits/{sha}/statuses`) until one whose newest
  `prod-promoted` status is success (agent-promote.yml records it when it promotes). A failed read is one
  `promotion:` line in `errors` (each failing repository's message, joined by `; `); that repository keeps its
  last reading, and the others still update.
- Each repository's **holds line** (see [The holds line](#the-holds-line)), at most once an hour per repository: it rides
  the 60-second read but reads nothing until a repository's hour is up, so most ticks add no request. Its pull requests newest created first
  (`/repos/{repo}/pulls?state=all&sort=created&direction=desc&per_page=100`, paged until one is older than 14 days)
  and every comment since 14 days ago (`/repos/{repo}/issues/comments?since=…&per_page=100`, paged), at most 10
  pages of each (comments that fill all 10 are a failed read, not an undercount). A failed read is one `holds:` line in `errors`; that repository keeps its last line and is read
  again an hour later, and the others still update.
- Each repository's **owner checks**, every 60 s with the pipeline: its newest 100 issues and pull requests labelled
  `owner-check` (`/repos/{repo}/issues?labels=owner-check&state=all&sort=created&direction=desc&per_page=100`),
  keeping the pull requests that are open or merged. The label says that after the merge a check remains that only
  the owner can do; it gates nothing. A failed read is one `owner checks:` line in `errors`; that repository keeps
  its last list, and the others still update.
- Every 30 s per repository, 4 repositories at a time: the workflow runs created since the UTC date of 24 hours ago (up to 5 pages),
  keeping `Agent…` workflows that were not skipped, and their jobs (a completed run's jobs are cached for
  good). Every request sends `If-None-Match`, so an unchanged answer is a 304 that costs no rate limit.
- Each public repository's **interaction limit** (`/repos/{repo}/interaction-limits`), every 15 minutes: the
  Kit's `runners/github-actions/bin/repo-lockdown` sets it to collaborators only for 6 months, GitHub's longest,
  and a workflow cannot renew it. From 30 days before it lapses, or when it is gone, the page and `--json` show
  one `lockdown:` line in `errors` with the command that renews it: per repository, or one line for an
  account-wide limit (origin `user`) naming the repositories it covers; an organization-wide one (origin
  `organization`) gets the `orgs/{org}/interaction-limits` command. A repository the account cannot read
  it for (a 404) is left out.
- Each completed agent run's **usage**, once: its job's annotations
  (`/repos/{repo}/check-runs/{job id}/annotations`), where the runner's "Report the usage" step leaves one
  titled `agent-usage` whose message is `{"turns":41,"costUsd":1.23,"input":812345,"output":20311,"durationMs":604000}`
  (tokens in count input plus cache reads and writes). The first such annotation is the run's `usage`; a job
  without one (a run from before the runner reported usage) has `usage: null`. The answer is kept as long as
  the history store keeps the run, and stored with it, so neither the next read nor a restart asks again; a
  read that fails is tried again at the next read, and the run is stored without `usage` meanwhile, so a restart
  reads it again too.
- Once per start, a **backfill**: the completed workflow runs created since the UTC date of 7 days ago (up to
  20 pages of 100 per repository) and the jobs of each completed `Agent…` run. What it finds, and every
  agent run that completes while pulse runs, goes into the [history store](#the-history-store). It starts
  after the first read is on the page, which meanwhile shows the store; the 30 s reads wait for it. A
  repository it cannot read is named on a `history:` line, the others are kept, and it is not tried again
  until the next start.
- An **agent run** is a job, not skipped, with a step whose name contains `claude-code-action`, or a queued
  job with no steps yet named like a Claude job in `runners/github-actions/templates/agent-runner/` (a
  matrix job's values after the name, as in `resolve (123)`, are ignored).
  In progress is **working**, completed is **done**, queued is **waiting**. A run that is not completed and
  has no job started is one **waiting** item, timed from when the run was created.

**The pipeline** (`pipeline.ts` decides, `github.ts` reads), every 60 s per repository, 4 repositories at a
time and 4 items at a time in each, each request with `If-None-Match`: open issues labelled `ready-for-agent`, `agent-working` or `ready-for-human`; open pull
requests and the last 50 closed (merged in the last 24 h), with 50 more a page, up to 200, until they reach
back 7 days (for the merged-per-day sparkline); each open pull request's check runs, leaving out
those of an `Agent…` workflow run (the agent's own review is not a check), kept for the drawer; each issue's and pull request's
events (when each label was added); and its blockers (GitHub's blocked-by links and `Blocked by: #n` lines,
as the runner's gate reads them). A pull request belongs to the issue its body `Closes`, `Fixes` or
`Resolves`, or is `Part of` (a pull request that does only part of an issue; the runner starts the issue
again when it merges). An issue can have several: its merged partial ones and an open one. The stage below
reads the open one; only a merged pull request that closes the issue makes it `merged`, and only those count
in the sparkline. A closed issue (read because a pull request names it, or still listed under a label while its
close settles) is only ever `merged`: any other closed issue, one with only `Part of` pull requests or closed
without one, is not an item, whatever labels it kept. Each **pipeline item** gets a stage, first match wins:

| Stage | When | Since |
|---|---|---|
| `merged` | a PR that closes it merged in the last 24 h | `merged_at` |
| `owner` | open PR labelled `needs-owner` | that label |
| `session` | open PR labelled `needs-session` (agent-review's hold when its only owner steps are `.claude/` edits, for a session agent to apply, then merge) | that label |
| `parked` | issue labelled `ready-for-human` | that label |
| `merging` | open PR with auto-merge set | PR updated |
| `review` | open PR labelled `agent-review`, or an `Agent review` run on it | that label, or the run's start |
| `ready` | open PR, not a draft | it left draft |
| `checks` | open draft PR | checks turned green or red, else PR opened |
| `building` | issue labelled `agent-working` | that label |
| `queued` | issue labelled `ready-for-agent` | that label, or the last `agent-working` removal when later |

An item is **stuck** (high: a nudge moves it; med: it needs a decision) when it is queued and not blocked
for over 30 min with no agent run (any `Agent…` workflow, working or waiting) on the issue or one of its pull
requests (an issue built before says `Back in the queue for 40m after a partial PR`, or `after an agent
run`), green in `checks` for over 15 min, red for over 30 min, `ready` for over 15 min, `building` for over 90 min with no agent run working on it, held for a person, or a session agent with the owner's say-so, or parked; a **frozen promotion** (an issue labelled `promotion-frozen`, which the
runner's agent-promote.yml files when a dev proof fails, so prod stays on its last promoted commit) is stuck
(med) at once, in any stage before `merged`. A `session` item carries `Held for a session agent: <reason>` (the
reason from the pull request's body's `Held for a session agent: … A session agent …` line, else what the label
means: `its owner steps are .claude/ edits, for a session agent to apply`) the same way, but it waits on a session
agent, not the owner: the page keeps it out of the verdict and Needs you, and shows it in its own column. A frozen
promotion or red checks on a `session` item come first and are the owner's, in Needs you as usual. The thresholds are
`STUCK_AFTER_MS` in `pipeline.ts`; each stuck item carries the `gh` command that unsticks it.

**This machine's sessions**, from transcripts (not processes), every 10 s, reading only what was appended:

- Claude Code: `$CLAUDE_CONFIG_DIR/projects/*/*.jsonl`, else `~/.claude/projects/*/*.jsonl`. Codex:
  `~/.codex/sessions/<yyyy>/<mm>/<dd>/*.jsonl` for today and the 7 days before. Files changed in the last 7 days.
  The first read of a file starts at most 16 MB from its end.
- **working**: written in the last 90 s; **idle** (waiting on you): in the last 30 minutes; else ended.
  Claude subagents working now: `<session>/subagents/*.jsonl` written in the last 90 s.
- While reading, each session keeps its usage, its latest tool call and its latest assistant text (for
  the Now cards and the drawer), parsing only assistant, Codex `response_item`, `token_count` and
  `turn_context` lines.
- Project from the session's `cwd`: `<code root>/worktrees/<app>/…` or `<code root>/<app>/…` gives `<app>`,
  else the folder name. The code root is `~/code`; `PULSE_CODE_ROOT` overrides.

A source that fails shows one line in the header; the other still shows. The page shows once the sessions and
the agent runs are read; the pipeline, which on a cold start takes hundreds of requests, fills in after, and
until then Needs you and Pipeline say "Reading the pipeline…" and the verdict is "–", never "All moving". The
pipeline is read only after the agent runs were read without an error, so while GitHub fails from the start the
page keeps "Reading the pipeline…" beside the `github:` error line, and the first reading is logged once it succeeds.

## The history store

Completed agent runs (with their usage) and their jobs (the drawer's steps), so the timeline shows 7 days at
once after a restart. `pulse` (the dashboard) reads it before it fetches anything, merges the backfill and each
30 s read into it, and writes it whenever it gains or drops a run or a run's usage changes. A run stored before
pulse read usage has no `usage` key: it shows as not reported until the backfill reads its annotations once. `--json` and `--sample` neither read nor write it.

- Where: `~/Library/Caches/pulse/history.json` on macOS; elsewhere `$XDG_CACHE_HOME/pulse/history.json`,
  else `~/.cache/pulse/history.json`.
- Runs that ended more than 8 days ago are dropped. It is a cache: a missing, corrupt or foreign file is
  read as empty and rebuilt by the next write (written to `history.json.tmp`, then renamed over it).
- To clear it, stop pulse, delete the file and start pulse again; the backfill refills the last 7 days:

  ```bash
  tools/pulse/uninstall-login-agent && rm -f ~/Library/Caches/pulse/history.json && tools/pulse/install-login-agent
  ```

## `pulse --json`

`/api/state` serves the same reading, and the page re-renders from it every 10 s. `runs`, `sessions`
and `lanes` reach back 7 days: with `--sample` (7 days of seeded history, 119 agent runs and 6 sessions)
`/api/state` is about 81 KB. The drawer's detail is
not in it: see [The drawer](#the-drawer). `state.test.ts` checks
that these keys are exactly the ones a reading has.

<!-- json-shape -->
```jsonc
{
  "updatedAt": "2026-01-02T12:00:00.000Z", // when this reading was made
  "sample": false,                          // true for --sample
  "ready": true,                            // false until the first reading of the sessions and agent runs is in
  "pipelineReady": true,                    // false until the first pipeline read is in (items is empty until then)
  "repoCount": 3,                           // repositories with the agent runner
  "repos": [{ "repo": "owner/acorn", "rule": "old", // each one's auto-merge rule: "old" (AGENT_AUTOMERGE) until its
                                            // Verification setup's Doctor (agent-verify-doctor.yml) passed, then "verification"
    "prod": { "sha": "3f9c2e1a…", "at": "2026-01-02T10:25:00Z", "behind": 2 }, // only with promotion: its last
                                            // promoted commit, when, and the commits newer on the default branch;
                                            // sha and at null when none of the newest 50 is promoted
    "holds": { "days": 14, "opened": 20, "held": 9, // the holds line, once read: pull requests opened in the 14 days,
                                            // and how many of them a hold stopped
      "reasons": [{ "kind": "staged-workflow", "reason": "a staged workflow to read", // by reason, the most held first;
                                            // kind: staged-workflow, held-path, owner-steps, one-way, loosened, review
                                            // or other (then reason is the Why: line itself)
        "held": 4, "merged": 4, "medianWaitHours": 26.5 }] }, // merged: those of them merged; the median hours
                                            // from the hold to the merge over those, null when none
    "ownerChecks": [{ "number": 41, "title": "Pair the thermometer", // once read: its pull requests labelled
                                            // owner-check, open or merged, newest first
      "url": "https://github.com/owner/acorn/pull/41", "merged": false, "created": "2026-01-02T09:00:00Z" }] }],
  "rateRemaining": 4987,                    // GitHub's x-ratelimit-remaining, or null
  "errors": ["github: GitHub 502 for /user/repos"], // one line per failing source
  "runs": [{
    "kind": "run",
    "id": "owner/acorn#job70",
    "project": "acorn",
    "repo": "owner/acorn",
    "job": "build",                         // build, review, @claude reply, docs pass, verify doctor, architecture, branch update
    "title": "Add CSV export",              // the run's display title
    "state": "working",                     // working | waiting | done
    "conclusion": null,                     // the job's conclusion when done (success, failure, cancelled...)
    "start": "2026-01-02T11:49:00Z",
    "end": null,                            // null until done
    "url": "https://github.com/owner/acorn/actions/runs/7/job/70",
    "pr": 52,                               // the pull request the run is on, else null
    "step": "Run anthropics/claude-code-action@v1", // the step in progress while working, else null
    "usage": { "turns": 41, "costUsd": 1.23, "input": 812345, "output": 20311, "durationMs": 604000 } // its agent-usage annotation once done, else null
  }],
  "sessions": [{
    "kind": "claude",                       // claude | codex
    "id": "0b5c…",                          // the transcript's file name
    "project": "acorn",
    "cwd": "/Users/owner/code/acorn",
    "title": "Plan the reports export",     // customTitle, else aiTitle; "Codex session" for Codex
    "state": "idle",                        // working | idle | ended
    "lastWrite": "2026-01-02T11:53:00.000Z",
    "subagents": 0,                         // Claude subagents working now
    "segments": [{ "start": "2026-01-02T11:20:00.000Z", "end": "2026-01-02T11:53:00.000Z" }],
    "lastTool": "Read · /Users/owner/code/acorn/src/reports.ts", // the latest tool call, or null
    "lastText": "Which side wins a conflict on notes?" // the latest assistant text (first 300 chars), or null
  }],
  "items": [{                               // the pipeline: one per issue between ready-for-agent and merged
    "id": "owner/acorn#39",                 // repo#issue
    "project": "acorn",
    "repo": "owner/acorn",
    "issue": 39,
    "title": "Retry webhook on 502",
    "pr": 52,                               // the open pull request, else the latest merged one, else null
    "prs": [48, 52],                        // its open pull requests and those merged in the last 24 h (Closes or Part of #n), oldest first
    "stage": "checks",                      // queued | building | checks | ready | review | merging | owner | session | parked | merged
    "since": "2026-01-02T09:50:00Z",        // entered this stage
    "blockedBy": [],                        // open issue numbers
    "checks": "green",                      // none | pending | green | red, or null (no open PR)
    "failing": [],                          // names of failing checks
    "events": [{ "at": "2026-01-02T09:00:00Z", "what": "labelled ready-for-agent" }], // label and PR events, oldest first
    "stuck": { "sev": "high", "why": "Green for 2h 10m; waiting on nothing but the agent-review label", "fix": "gh pr edit 52 --repo owner/acorn --add-label agent-review" } // or null
  }],
  "merged7d": [3, 5, 2, 6, 4, 7, 5],        // issues closed by a merged PR per 24 h over 7 days, oldest first; last is the 24 h up to now
  "lanes": [{                               // the timeline's 7 days: one lane per project, busiest first
    "project": "acorn",
    "rows": 2,
    "bars": [{
      "id": "example/acorn#job123",         // the agent run's or session's id: a click opens its drawer
      "kind": "run",                        // run | claude | codex
      "label": "build",
      "title": "Add CSV export",
      "state": "working",
      "failed": false,
      "start": "2026-01-02T11:49:00Z",
      "end": null,                          // null while it is still going
      "row": 0                              // bars that overlap in time get different rows
    }]
  }]
}
```

## The page

Top to bottom:

- **Header**: repos, last update, GitHub API calls left, any source error.
- **Hero**: the verdict first, **N stuck** in red ("N blocked on nothing but a nudge · N need your
  decision", the `high` and `med` counts) or **All moving** in green (**–** while the pipeline is still being read); then **working now** (agent runs and
  sessions, with subagents), **issues in flight** (items not merged: queued, in PR), **merged in 24 h**
  with a sparkline of `merged7d` (today the bright bar), and **runner time in 24 h** (hours agent runs
  worked inside the window; agent runs finished and waiting under it, then **$N agent spend**: the sum of
  `usage.costUsd` over the agent runs that ended in the last 24 h, with "(N runs not reported)" for those
  whose `usage` is null).
- **Needs you**: a row per stuck item (not `session`), `high` first, then the longest stuck: a red or amber severity bar,
  the project with `#issue · PR #n`, why with the title, and the `gh` command that unsticks it with a
  **Copy** button. "Nothing is stuck." when there is none.
- **Pipeline**: a row per project with items, a column per stage group (Queued, Building, PR checks, Review
  = `review` + `ready`, **Needs you** = `owner` + `parked`, Session agent = `session`, Merging, Merged 24h), each with its
  count. A chip per item, oldest first, shows `#issue` and its time in the stage: red edge stuck (`high`),
  amber needs you (`med`; a `session` chip has no edge, and its tooltip says why it waits), blue edge an agent run is working on it, dashed blocked, dimmed merged. Hovering
  shows its title, PR, blockers, time and why it is stuck, in one shared tooltip.
- **Now**: a card per working or waiting agent run (its `#issue` and `PR #n` on the job line; a wait over
  30 min in red) and per working or idle session. Under each, a monospace "right now" line: a working
  agent run's step in progress, "Queued: no runner has picked it up" for a waiting one, a working
  session's latest tool call, or "Waiting on you: …" and the first 80 chars of an idle session's last
  assistant text.
- **Timeline**, full width. One row of controls above the chart: **zoom** `1h` · `6h` · `24h` · `7d`
  (default `24h`); **kind** chips `Agent runs` · `Claude` · `Codex`, each with its colour, so they are the
  legend; a **project** chip per project; and on the right the legend for working (outlined), waiting
  (faint, dashed outline) and failed (red outline). A chip click toggles it, but the last kind or project
  on stays on; a click on a lane's name shows that project alone, and a second click shows all again. The
  zoom and filters are kept in `localStorage` (`pulse.timeline`), so they survive the 10 s refresh and a
  reload.
  The chart is an SVG 1400 units wide: a lane per project with activity in the window, ordered by time
  worked there (not time waiting), its name over "N runs · N sessions" in the window, every other lane on
  a faint band. Bars are 14 units tall on 18-unit rows, packed into rows within the window. Ticks: every
  10 min at `1h`, hourly at `6h`, on the clock's 3-hour marks at `24h`, at midnights (`Mon 8`) at `7d`; "now"
  is right-aligned at the now line, and a tick label within 46 units of it is dropped. A failed or timed-out
  run is outlined red, with a `✕` inside when the bar is at least 10 units wide. Hovering a bar shows the
  shared tooltip (project · job, title, `HH:MM–HH:MM`, dated at `7d`, duration, state, `✕ failed`, "click
  for details"); clicking it opens its drawer.
- **Repositories**: a row per repository with the agent runner, saying which rule decides its auto-merge
  (agent-review's `.github/agent-runner/automerge-rule.sh`): **old rule (AGENT_AUTOMERGE)** until the
  repository's verify skill has passed its Doctor in the runner, then **follows Verification setup**. A
  repository with promotion adds what prod runs: `prod runs 3f9c2e1, promoted 1h 35m ago, 2 commits behind`,
  or `prod runs none of the newest 50 commits`. Every row adds its [holds line](#the-holds-line):
  `held 9 of 20 pull requests in 14 days (45%)`; hovering it lists the reasons, each with how many it held and its
  median wait to the merge (`a staged workflow to read: 4 held, median 26h 30m to merge (4 merged)`). A row with
  pull requests labelled `owner-check` lists them, newest first, each linked to its pull request with its title on
  hover: `owner checks: #41 open, #37 merged`.

### The holds line

How much a repository's agent-review holds, and why: the check that the hold rules let what is safe merge itself.

- **What it counts**: the pull requests opened in the last 14 days, and how many of them were held.
- **Held**: a pull request with agent-review's hold comment (the one starting `## 🙋 Needs a person, or a
  session agent with the owner's say-so, before merging`, or `## 🙋 Needs the owner before merging`),
  whether or not it still has the `needs-owner` label: the owner takes the label off. A pull
  request held more than once counts once, by its first hold comment.
- **Why**: the comment's `Why:` line, grouped into a few kinds: **a staged workflow to read** (the staged-workflow
  policy's reasons, a held path under `.github/staged-workflows/`, or owner steps that are only "Read the staged
  workflow in the diff, then merge."), **a held path** (`it changes <paths>`), **other owner steps** (any other
  step, even listed with the staged workflow's, or `it carries needs-owner`), **a one-way door** (the `one-way-door`
  label, the Merge Danger of an older pull request, a migration rewritten or
  destroying data, or a Terraform plan that destroys or replaces a stateful resource), **a loosened check** (a lowered threshold, a removed or skipped test, journeys
  that assert less, the review's own rules), **a review that did not finish or whose fixes were too large**
  (including one that skipped the code-review skill), and anything else, shown as the `Why:` line itself (a
  comment with none shows as `no Why: line`).
- **Wait**: per reason, the median hours from the first hold comment to the merge, over the held pull requests
  that merged.

### The drawer

Clicking a Needs-you row, a chip, a Now card or a timeline bar opens a **drawer** on the right (`min(560px, 100vw)` wide,
over a dimmed page) with its detail. It is routed by `location.hash = <id>`, so a reload or a shared link
reopens it; Back, Esc, the close button or a click on the dim background closes it (a close replaces the
history entry, so Back does not reopen it). Each 10 s refresh fetches it again and keeps its scroll. An id
no longer in the reading shows "Not in the current reading"; when pulse does not answer, the drawer says so.

- **Issue** (a pipeline item): links to the issue and its PR; when stuck, a red (`high`) or amber (`med`)
  alert with why and the `fix` command with Copy (a `session` item held only for its session agent says "Waits on
  a session agent", not "Needs you"); **Path to merge**, a stepper from `ready-for-agent` to Merged (done steps green with their time
  from `events`, the current one "for 2h 10m", red when stuck `high`, amber `med`, green when merged; a
  `session` item's step is "Held for a session agent: <reason>", not amber); **Checks on PR #p** (✓ ✕ ● ○, the word in the tooltip, each
  with its duration, a failing one in red); **Agent runs for #n**, the last 5, each opening its own drawer.
- **Agent run**: its job, state, `HH:MM–HH:MM` and duration; links to the job log, the issue's drawer
  (only when the run is on a pipeline item: a run carries no issue number of its own) and the PR; **Right now**, the step in progress; **Usage**, its turns, tokens in, tokens out and
  cost (from `usage`; "not reported" when it is null); **Steps**, the job's steps;
  and its issue's path to merge.
- **Session**: its state, start and "running 25m" or "last write 7m ago"; the folder, the subagents
  working now and the transcript's file name; **Usage**, summed over what pulse has read of the transcript (at most its last 16 MB at the start, then
  each append) (Claude:
  assistant messages as turns, tokens in = input + cache read + cache creation, tokens out, and **context
  now**, the latest message's tokens in; Codex: the same from its `token_count` events, left out without
  them; the latest model as written); **Latest activity**, the last 12 user and assistant texts and tool
  calls (`Read · <file_path, command or description>`, 120 chars; text cut at 300) from the transcript's
  last 256 KB, read when the drawer asks. Tool results, images, thinking and system lines are left out.

The detail comes from `GET /api/item/<url-encoded id>` (`detail.ts`; a 404 for an id not in the reading),
so `/api/state` stays lean. It answers only `127.0.0.1` and `localhost`, like `/api/state`: a transcript
never leaves this machine. `--sample` serves detail for every sample item.

`renderBody` in `page.ts` renders the page on the server and, from its own source shipped in the page, in
the browser; `renderDrawer` renders the drawer in the browser; `wire` does the same for Copy and the
tooltip, and `wireDrawer` for the drawer's routing.

## Developing

From the repository root:

```bash
npm ci --prefix tools/pulse
npm test --prefix tools/pulse                 # vitest
npm run typecheck --prefix tools/pulse        # tsc
tools/pulse/build-bundle                      # rebuild pulse.cjs after any change; commit it
tools/pulse/build-bundle --check              # CI: the committed bundle matches a fresh build
tools/pulse/test-login-agent                  # CI: the launchd plist install-login-agent writes
```

`main.ts` is the one module that reads the environment, `gh`, `fetch` and the clock; the rest is handed
what it needs.
