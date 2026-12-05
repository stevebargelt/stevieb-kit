# The Kit: guide for engineers and agents

What every home repo installs and none owns: the skills, the agent runners, their installers and the
baseline coding standards, as one Claude Code plugin. Terms: [GLOSSARY.md](GLOSSARY.md). Decisions:
[docs/adr/](docs/adr/).

## Layout

| Path | What it is |
|---|---|
| `.claude-plugin/` | The plugin and its marketplace (`stevieb-kit@stevieb-kit`) |
| `skills/<name>/SKILL.md` | The Kit's own skills. A skill another plugin ships (Matt Pocock's, pstack) is never copied here |
| `runners/github-actions/` | The GitHub Actions agent runner: templates, installer, tests (`bin/test-*`), baseline coding standards |
| `docs/adr/` | The Kit's decisions |

## Docs

| Doc | Read it to |
|---|---|
| [runners/github-actions/docs/agent-runner-setup.md](runners/github-actions/docs/agent-runner-setup.md) | Set an app up for the GitHub Actions runner from a clone of the Kit, and use it day to day |
| [runners/github-actions/docs/agent-runners.md](runners/github-actions/docs/agent-runners.md) | See why the GitHub Action was chosen over the other runners |
| [docs/adr/0001-github-action-as-agent-runner.md](docs/adr/0001-github-action-as-agent-runner.md) | ADR 0001: the Claude Code GitHub Action is the agent runner |
| [docs/adr/0002-agent-runner-per-issue.md](docs/adr/0002-agent-runner-per-issue.md) | ADR 0002: an agent run gets macOS only for iOS work |
| [docs/adr/0003-kit-installed-by-each-home.md](docs/adr/0003-kit-installed-by-each-home.md) | ADR 0003: the Kit is installed by each home, and work runs in sessions on markdown tickets |

## Conventions

- Skills name models by alias only (`opus`, `sonnet`, `haiku`): each machine decides what an alias means.
- Nothing from a home flows back into the Kit: no app names, no employer details.
- Releases are tags (`v0.x.y`). The personal home follows `main`; a work machine pins a tag.
- `claude plugin validate .` passes before every push.

## Agent skills

### Issue tracker

GitHub Issues on `stevebargelt/stevieb-kit`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
