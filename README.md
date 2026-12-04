# StevieB Skills

Agent skills for Claude Code, packaged as a plugin marketplace.

| Skill | Use it to |
|---|---|
| `create-doc-map` | Write a repo's `docs/doc-map.md`: each doc that describes the running system, its source of truth, and how to check it |
| `maintain-docs` | Walk the doc map, check every claim against its source, and fix proven drift in one PR |

## Install

Interactive:

```sh
claude plugin marketplace add https://github.com/stevebargelt/stevieb-skills.git
claude plugin install stevieb-skills@stevieb-skills
```

In a `claude-code-action` workflow:

```yaml
plugin_marketplaces: https://github.com/stevebargelt/stevieb-skills.git
plugins: stevieb-skills@stevieb-skills
```

The scheduled doc pass, `agent-docs.yml`, is a template in the home repo, installed by its
`bin/install-agent-action`.
