# The Kit: guide for engineers and agents

What every home repo installs and none owns: the skills, the agent runners, their installers and the
baseline coding standards, as one Claude Code plugin. Terms: [GLOSSARY.md](GLOSSARY.md). Decisions:
[docs/adr/](docs/adr/).

## Layout

| Path | What it is |
|---|---|
| `.claude-plugin/` | The plugin and its marketplace (`stevieb-kit@stevieb-kit`) |
| `skills/<name>/SKILL.md` | The Kit's own skills. A skill another plugin ships (Matt Pocock's, pstack) is never copied here |
| `skills/<name>/scripts/` | A skill's scripts and their tests (`test-<name>`), run by CI. Not a root `bin/`: a plugin's `bin/` ships as commands |
| `hooks/` | The plugin's hooks (`hooks.json`), their scripts and tests (`test-<name>`), run by CI |
| `tools/model-verify/` | The Bedrock model verifier and alias sync (TypeScript, tests, `build-bundle`). The `pin-bedrock-models` skill runs its committed bundle |
| `tools/pulse/` | The local dashboard of agent runs and sessions, now and over 24 hours (TypeScript, tests, `build-bundle`, launchd installer, Playwright `live-proof`). Runs from its committed bundle `pulse.cjs` |
| `tools/forbidden-names/` | The check that keeps the owner's names out of the Kit: `hashes` holds only their SHA-256 hashes, `forbidden-names hash < name` prints one, `forbidden-names check` fails on a tracked line holding one, and `test-forbidden-names` runs in CI |
| `tools/zizmor/` | `zizmor-check` runs zizmor at a pinned version over the Kit's workflows with `.github/zizmor.yml`; `test-zizmor`, run in CI, proves it passes on the Kit and fails on a planted finding |
| `.claude/skills/verify-pulse/` | The Kit's own verify skill: a session proves a pulse change by driving its page with it |
| `runners/github-actions/` | The GitHub Actions agent runner: the callers each app holds (`callers/`), the scripts and prompts the called workflows run (`templates/agent-runner/`), the installer, tests (`bin/test-*`), baseline coding standards |
| `docs/adr/` | The Kit's decisions |

## Docs

| Doc | Read it to |
|---|---|
| [runners/github-actions/docs/agent-runner-setup.md](runners/github-actions/docs/agent-runner-setup.md) | Set an app up for the GitHub Actions runner from a clone of the Kit, and use it day to day |
| [runners/github-actions/docs/agent-runners.md](runners/github-actions/docs/agent-runners.md) | See why the GitHub Action was chosen over the other runners |
| [docs/adr/0001-github-action-as-agent-runner.md](docs/adr/0001-github-action-as-agent-runner.md) | ADR 0001: the Claude Code GitHub Action is the agent runner |
| [docs/adr/0002-agent-runner-per-issue.md](docs/adr/0002-agent-runner-per-issue.md) | ADR 0002: an agent run gets macOS for iOS work, or for all work where the app opts in (`AGENT_RUNNER=macos`) |
| [docs/adr/0003-kit-installed-by-each-home.md](docs/adr/0003-kit-installed-by-each-home.md) | ADR 0003: the Kit is installed by each home, and work runs in sessions on markdown tickets |
| [docs/adr/0004-merge-installs-staged-workflows.md](docs/adr/0004-merge-installs-staged-workflows.md) | ADR 0004: merging a pull request installs its staged workflows |
| [docs/adr/0005-every-machine-follows-main.md](docs/adr/0005-every-machine-follows-main.md) | ADR 0005: every machine follows the Kit's `main`, and each one auto-updates |
| [docs/adr/0006-verified-merge-promoted-prod.md](docs/adr/0006-verified-merge-promoted-prod.md) | ADR 0006: agents merge to `main` when Verified; prod receives only promoted commits |
| [docs/adr/0007-claude-login-for-the-app.md](docs/adr/0007-claude-login-for-the-app.md) | ADR 0007: an app that opts in gets a Claude login for what the agent runs |
| [docs/adr/0008-apps-call-the-kits-workflows.md](docs/adr/0008-apps-call-the-kits-workflows.md) | ADR 0008: each app calls the Kit's agent runner workflows at `main`; a merge that changes a called workflow changes every app's runner with no pull request in the app |
| [docs/adr/0009-no-prose-that-can-disagree-with-the-code.md](docs/adr/0009-no-prose-that-can-disagree-with-the-code.md) | ADR 0009: code carries no prose comments, and a doc that describes the system is checked or deleted |
| [docs/adr/0010-findings-become-kit-checks.md](docs/adr/0010-findings-become-kit-checks.md) | ADR 0010: review findings become checks, and the review is lightened only on evidence |
| [docs/adr/0011-runner-threat-model.md](docs/adr/0011-runner-threat-model.md) | ADR 0011: the runner defends against a pull request, not against its own reviewer |

## Conventions

- Skills, templates and installer output name models by alias only (`opus`, `sonnet`, `haiku`),
  never by full model ID: each machine decides what an alias means. On the Anthropic API an alias
  resolves to Claude Code's current model for it. A machine that wants another model, or runs on
  Amazon Bedrock (`CLAUDE_CODE_USE_BEDROCK=1`, where an Anthropic model ID does not resolve), maps
  each alias in its own Claude Code settings (`~/.claude/settings.json`, under `env`):
  `ANTHROPIC_DEFAULT_OPUS_MODEL`, `ANTHROPIC_DEFAULT_FABLE_MODEL`, `ANTHROPIC_DEFAULT_SONNET_MODEL`
  and `ANTHROPIC_DEFAULT_HAIKU_MODEL`, each set to the Bedrock model ID or inference profile; the
  `pin-bedrock-models` skill verifies which ones the machine's AWS role can call and sets them. A
  GitHub Actions runner has no `~/.claude`: it sets the same variables under `env` in its
  workflow's `settings` input. Enforced by `runners/github-actions/bin/test-install-dry-run`, which fails on a full model ID
  in the templates, the called workflows, the baseline or the skills.
- Nothing from a home flows back into the Kit: no app names, no employer details. Kit CI fails on a
  name whose hash is in `tools/forbidden-names/hashes`; add one with `forbidden-names hash`, never the name.
- Every merge to `main` is an update, and every machine follows `main` ([ADR 0005](docs/adr/0005-every-machine-follows-main.md)).
  `.claude-plugin/plugin.json` and the marketplace entry carry no `version`: Claude Code then takes
  the plugin's version from its commit, and a `version` would hold every machine on its cached copy
  until the string changed (<https://code.claude.com/docs/en/plugins/loading.md#how-claude-code-computes-the-version>).
- An issue is checked for duplicates before it is filed. The plugin's `PreToolUse` hook
  (`hooks/check-duplicate-issue`) refuses `gh issue create` while issues (open, or closed in the
  last 90 days) or open pull requests like it exist, and lists them: comment on or extend the
  existing issue instead. When it really is new, file it again with a body line
  `Not a duplicate of: #n, #m (<why>)` naming every candidate listed. A failing `gh` refuses too.
  See [docs/working-in-sessions.md](docs/working-in-sessions.md#filing-an-issue).
- `claude plugin validate .` passes before every push.
- The Kit runs no agent runner of its own: no workflow starts on an issue, a label or a comment
  (`ci.yml` fails on one). Kit work runs in a session; the runner is proven on `kit-harness` and on
  the apps.

## Agent skills

### Issue tracker

GitHub Issues on `stevebargelt/stevieb-kit`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
