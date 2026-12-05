# The Kit: guide for engineers and agents

What every home repo installs and none owns: the skills, the agent runners, their installers and the
baseline coding standards, as one Claude Code plugin. Terms: [GLOSSARY.md](GLOSSARY.md). Decisions:
[docs/adr/](docs/adr/).

## Layout

| Path | What it is |
|---|---|
| `.claude-plugin/` | The plugin and its marketplace (`stevieb-kit@stevieb-kit`) |
| `skills/<name>/SKILL.md` | The Kit's own skills. A skill another plugin ships (Matt Pocock's, pstack) is never copied here |
| `test/test-*` | Tests for the skills' scripts, run by CI (`test/test-create-home`: `create-home`'s proof runs). Not `bin/`: a plugin's `bin/` ships as commands |
| `runners/github-actions/` | The GitHub Actions agent runner: templates, installer, tests (`bin/test-*`), baseline coding standards |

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
