# StevieB Kit

The Kit: what every home repo installs and none owns. Skills, agent runners, their installers and the baseline coding standards, as one Claude Code plugin.

| Skill | Use it to |
|---|---|
| `create-doc-map` | Write a repo's `docs/doc-map.md`: each doc that describes the running system, its source of truth, and how to check it |
| `maintain-docs` | Walk the doc map, check every claim against its source, and fix proven drift in one PR |

## Install

Interactive:

```sh
claude plugin marketplace add https://github.com/stevebargelt/stevieb-kit.git
claude plugin install stevieb-kit@stevieb-kit
```

In a `claude-code-action` workflow:

```yaml
plugin_marketplaces: https://github.com/stevebargelt/stevieb-kit.git
plugins: stevieb-kit@stevieb-kit
```

The scheduled doc pass, `agent-docs.yml`, is a template in the home repo, installed by its
`bin/install-agent-action`.
