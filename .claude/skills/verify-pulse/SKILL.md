---
name: verify-pulse
description: Prove a change to pulse (tools/pulse) in the running dashboard, not only by its tests. Starts `pulse --sample` from the committed bundle, drives the page in headless Chromium the way the owner does, and saves screenshots and accessibility-tree text as evidence. Use when a change touches tools/pulse, or when the agent runner's verify step asks for this repository's verify skill.
---

# verify-pulse

Pulse is the Kit's local dashboard of agent runs and sessions (`tools/pulse/README.md`). This skill runs it
the way the owner sees it and captures what the page shows. The Kit's other parts (skills, hooks, runner
templates, model-verify) have no app to run: a change to them gets the Evidence line
`verify: not run, no app in <path>` and is proven by its tests.

## Launch

Run from the repository root. Needs Node 20 or newer and, in `tools/pulse`, its packages and Playwright's
Chromium:

```bash
(cd tools/pulse && npm ci && npx playwright install --with-deps chromium)
```

`drive` starts `tools/pulse/pulse --sample` (the committed bundle) on a free port on 127.0.0.1 with
`HOME=/nonexistent`, so it reads no credentials, no transcripts and no history store. A change to pulse's
TypeScript reaches the bundle only after `tools/pulse/build-bundle`, which the change must run anyway.

## Doctor

Run from the repository root, on a fresh clone too: it installs Launch's packages and Chromium first.

```bash
(cd tools/pulse && npm ci && npx playwright install --with-deps chromium)
.claude/skills/verify-pulse/drive --doctor
```

Prints `doctor: ok, <url> shows SAMPLE DATA` once the sample page answers, else what is missing (the
packages, Chromium, or a pulse that does not start, which `drive` stops after 15 s). Fix what it names
before driving.

## Feature map

| Feature | What changes it | Handle on the page | Journey |
|---|---|---|---|
| layout | `page.ts`: the sections and their order | `#hero`, `#needs`, `#pipeline`, `#now`, `#day`, `#repos` | `layout` |
| hero | the hero line and agent spend | `#hero .spend` | `hero` |
| drawer | `detail.ts`: the item drawer | `#needs .row[data-open="example/acorn#39"] .why`, `#drawer h3` | `drawer` |
| pipeline | `pipeline.ts`: the stage columns | `#pipeline .colh`, `#pipeline .chip` | `pipeline` |
| now | `runs.ts`, `sessions.ts`: the Now cards | `#now .card` | `now` |
| timeline | `history.ts`: the 24h and 7d chart | `button[data-zoom="7d"]`, `#day text.tick` | `timeline` |
| repos | `github.ts`, `lockdown.ts`: Repositories and promotion | `#repos li .prod` | `repos` |
| holds | `holds.ts`: each repository's holds line and its tooltip | `#repos li .holds`, `#tip` | `holds` |
| ownerchecks | `github.ts`, `page.ts`: each repository's pull requests labelled `owner-check` | `#repos li .owner-checks a` | `ownerchecks` |

Drive only the features the diff touches. A behaviour the map has no row for, or a handle that no longer
matches, is map drift: add the Evidence line `verify: map drift, <feature>`.

## Drive

```bash
.claude/skills/verify-pulse/drive <evidence-dir> <journey>...   # e.g. drive "$RUNNER_TEMP/agent-evidence" drawer repos
.claude/skills/verify-pulse/drive <evidence-dir> all
```

For each journey it saves `<journey>.png` (a screenshot) and `<journey>.txt` (the accessibility-tree excerpt
of the feature's handle), and prints one line each: `PASS <journey>: <what the page showed>` or
`FAIL <journey>: <why>`. It exits 1 when any journey fails. Write each line into the pull request's Evidence
as `verify: <journey>: passed, <what it showed>, <journey>.png`.

## Isolation and cleanup

- Never drive the owner's own pulse: never port 4313, never without `--sample`. `drive` picks its own port.
- The sample is made-up data, so nothing secret reaches the evidence folder.
- `drive` stops the pulse it started when it exits, on failure too. Nothing else to clean up.

## Time

The Doctor and all journeys take under a minute once Launch's install is done.
