# The Kit is installed by each home, and work runs in sessions on markdown tickets

What every home repo shares (the owner's skills, the GitHub Actions agent runner, its installer and the baseline coding standards) lives in one repository, the Kit, shipped as one Claude Code plugin. Each context (personal, work) has its own home repo holding only that context's pointers and notes. A home installs the Kit; nothing flows from a home back into the Kit. The personal home follows the Kit's `main`; a work machine pins a release tag (`v0.x.y`), so a push to `main` changes nothing at work until the owner moves the pin. (Superseded by [ADR 0005](0005-every-machine-follows-main.md): every machine now follows `main`.)

At work there are no GitHub Issues to queue on, CI cannot reach public repositories, and Claude runs through Amazon Bedrock. So work runs in **sessions** (see `GLOSSARY.md`): tickets are Matt Pocock's local-markdown format committed in each repository (`.scratch/<feature>/issues/NN-<slug>.md`), each implemented on its own branch with `/implement`, reviewed with `/code-review`, and merged locally by the owner. No agent runner runs at work until one earns its place.

## Considered Options

- **Vendoring** (each home keeps its own copy of the skills, templates and installer): the copies drift, and a fix is made once per home or lost. That is how the personal home came to hold everything tangled with its own app list, wiki and scripts.
- **One shared home for both contexts**: work's apps, notes and decisions would sit beside personal ones in a repository that is public or personal, and personal context would ride along onto the work laptop. The two contexts must share nothing but the Kit.
- **Porting the GitHub Actions runner to work**: it assumes github.com, GitHub Issues as the queue, a personal OAuth token and CI that can reach public repositories, none of which hold there. Sessions on committed markdown tickets need none of those, and a local runner (scheduled headless runs on a branch, never merging) stays possible later because Bedrock credentials renew without a prompt.

## Consequences

- A fix to a skill, a template or the baseline is made once, in the Kit, and reaches every home that installs it: on every machine once it updates, since every machine now follows `main` ([ADR 0005](0005-every-machine-follows-main.md), 2026-12-08; before that, a work machine got it only at its next pin).
- The Kit names models only by alias (`opus`, `sonnet`, `haiku`); each machine maps an alias to a model in its own settings, so the same templates and skills work on Bedrock.
- No employer detail goes into the Kit, and nothing only one home needs. A home's own decisions (for example the personal home's owner-checks issue) stay in that home's `docs/adr/`.
- Skills another plugin ships (Matt Pocock's, pstack) are installed beside the Kit, never copied into it.
- The GitHub Actions runner is one runner option in the Kit (`runners/github-actions/`), installed from a clone of the Kit into apps on github.com whose tracker is GitHub Issues ([agent-runner-setup.md](../../runners/github-actions/docs/agent-runner-setup.md)).
- Work sessions keep the runner's holds by hand: `/implement` stops before committing a one-way-door change (a migration, deleted data, destructive infrastructure) and says why.
