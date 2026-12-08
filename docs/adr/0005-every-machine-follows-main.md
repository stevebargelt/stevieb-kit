# Every machine follows the Kit's main, and each one auto-updates

Until now a work machine pinned the Kit to a release tag (`v0.x.y`) and the plugin's manifest carried a `version` ([ADR 0003](0003-kit-installed-by-each-home.md)). Both kept machines behind. Claude Code computes a plugin's version from its manifest `version` first, which "keeps every user on the cached copy until its author changes the string, however many commits they push" (<https://code.claude.com/docs/en/plugins/loading.md#how-claude-code-computes-the-version>). The owner's personal machine, which followed `main`, was still on 0.1.0 four releases later (installed 2026-12-05, Kit #58). And the owner found tag pins harder to install than they were worth: each release needed a version bump, a tag, and a marketplace command whose `#` zsh reads as a glob.

Now there are no Kit versions. The manifest has no `version`, so Claude Code takes the version from the commit the plugin was installed at and every merge to `main` is an update ("To let users track commits instead, leave `version` out of both the manifest and the entry", same page). There are no release tags and no release-tag check in CI; the tags already made stay as history. Every machine, work or personal, adds the Kit's marketplace with no ref, and `create-home` ends its plan with the owner's step that turns on that marketplace's auto-update (`/plugin`, **Marketplaces** tab), which is off by default for a marketplace that is not Anthropic's (<https://code.claude.com/docs/en/plugins/install.md#keep-plugins-updated>).

`main` is gated enough to follow: CI's required `check`, an agent's review of every agent pull request, and the owner's merge of anything that changes a runner's workflows.

## Considered Options

- **Keep tags, bump the version each release**: what the Kit did. Every machine stayed on its cached copy until someone remembered the bump, the tag and the update, and the personal machine fell four releases behind anyway.
- **Keep the version, drop the pins**: a version string still holds every machine on its cached copy until the string changes, so each merge would need a bump to reach anyone.
- **Write `autoUpdate` into each home's settings**: the Kit does not edit a user's settings; turning it on is one toggle for the owner, once per machine.

## Consequences

- A merge to `main` reaches a machine with auto-update on after its next session's first message, within about ten minutes (<https://code.claude.com/docs/en/plugins/loading.md#when-auto-update-runs>). A machine with auto-update off, or with `DISABLE_AUTOUPDATER`, `DISABLE_UPDATES` or `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` set and no `FORCE_AUTOUPDATE_PLUGINS=1`, changes only when updated by hand.
- A bad merge reaches every machine, work included. The fix is another merge, or a revert, which reaches them the same way.
- A machine whose marketplace was added with a `#<tag>` stays there until moved: uninstall, remove the marketplace, add it with no ref, install ([docs/working-in-sessions.md](../working-in-sessions.md#keeping-the-kit-up-to-date)).
- `claude plugin list` shows a commit as the Kit's version, not a release number.
