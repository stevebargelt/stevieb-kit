# StevieB Kit

The Kit: what every home repo installs and none owns. Skills, agent runners, their installers and the baseline coding standards, as one Claude Code plugin.

| Skill | Use it to |
|---|---|
| `create-doc-map` | Write a repo's `docs/doc-map.md`: each doc that describes the running system, its source of truth, and how to check it |
| `maintain-docs` | Walk the doc map, check every claim against its source, and fix proven drift in one PR |
| `create-home` | Set up a home repo for a context on this machine: its pointers file, glossary, ADR folder, wiki, coding standards and tracker, its reference repos (read-only clones, a findings page each, a deny rule), the plugin set, the alias-only `pstack-models` rule, and the owner's step that turns on the Kit's auto-update. `skills/create-home/scripts/test-create-home` is its proof run |
| `setup-kit` | Bring a repository onto the Kit, once: tracker, labels and domain docs (through `/setup-matt-pocock-skills`), runner, verification skill, doc map, and `CODING_STANDARDS.md` as the Kit's baseline plus the repository's own rules. Run it again after the Kit's baseline changes to refresh it |
| `leave-forge` | Move one project off Forge, in its repository: its open Forge tickets become local-markdown tickets (`scripts/forge-to-scratch`), the owner confirms their blockers as one table, and what Forge left in the repository is listed and removed only as confirmed, as a second commit. `skills/leave-forge/scripts/test-leave-forge` is its test |
| `pin-bedrock-models` | On Amazon Bedrock, verify which Claude models this machine's AWS role can call (one real 1-token call per route, after the owner confirms the plan) and pin Claude Code's aliases (`opus`, `fable`, `sonnet`, `haiku`) to the newest usable ones. Refuses to write unless Claude Code is on Bedrock. Runs a committed bundle with plain `node`; `skills/pin-bedrock-models/scripts/test-pin-bedrock-models` is its test |

The plugin also carries one hook: `hooks/check-duplicate-issue` refuses `gh issue create` while an
issue or pull request like it exists, and lists them
([docs/working-in-sessions.md](docs/working-in-sessions.md#filing-an-issue)).

## Install

Interactive:

```sh
claude plugin marketplace add https://github.com/stevebargelt/stevieb-kit.git
claude plugin install stevieb-kit@stevieb-kit
```

Every machine follows `main`: the plugin has no version, so every merge is an update. Turn on the
marketplace's auto-update once per machine (`/plugin`, **Marketplaces** tab, `stevieb-kit`), since
it is off by default for a marketplace that is not Anthropic's
(<https://code.claude.com/docs/en/plugins/install.md#keep-plugins-updated>). How, and how to update
by hand or move a machine off a tag: [docs/working-in-sessions.md](docs/working-in-sessions.md#keeping-the-kit-up-to-date).
Why: [ADR 0005](docs/adr/0005-every-machine-follows-main.md).

In a `claude-code-action` workflow:

```yaml
plugin_marketplaces: https://github.com/stevebargelt/stevieb-kit.git
plugins: stevieb-kit@stevieb-kit
```

## Working in sessions

Where no agent runner runs, each ticket is implemented in a session: its own branch, `/implement`,
`/code-review`, a local merge, and a stop before committing a one-way door. How, and how a project
leaves Forge (`/stevieb-kit:leave-forge`): [docs/working-in-sessions.md](docs/working-in-sessions.md).

## Agent runner: GitHub Actions

`runners/github-actions/` holds the callers each app holds, the scripts and prompts the called
workflows (`.github/workflows/called-*.yml`) run, the installer and the baseline coding standards. `runners/github-actions/bin/install-agent-action <app> [--dry-run]` sets up the
app cloned at `$AGENT_CLONE_ROOT/<app>` (default `~/code/<app>`). Setup:
[runners/github-actions/docs/agent-runner-setup.md](runners/github-actions/docs/agent-runner-setup.md).
