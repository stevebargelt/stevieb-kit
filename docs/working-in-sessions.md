# Working in sessions

A **session** is the owner working with a coding agent, watching. Where no agent runner runs (a
repository with no GitHub remote, or one whose tracker is not GitHub Issues), every ticket is
implemented in a session. This guide describes that loop and how a project leaves Forge for it. The
loop needs no Kit skill of its own: it uses Matt Pocock's `/implement` and `/code-review`, and the
Kit's baseline coding standards.

## The loop

Tickets are Matt Pocock's local-markdown format, committed in the repository:
`.scratch/<feature>/spec.md` and `.scratch/<feature>/issues/NN-<slug>.md`, each with a `Status:`
line and, when another ticket gates it, a `Blocked by:` line. Work that spans repositories, or
belongs to none yet, goes in the home repo's own `.scratch/`.

1. **Pick a ticket.** Its `Status:` is `ready-for-agent` and every ticket on its `Blocked by:` line
   is `resolved`.
2. **Give it its own branch in a worktree**, so `main` changes only when the owner merges:

   ```sh
   git worktree add ../<repo>-<NN>-<slug> -b ticket/<NN>-<slug> main
   cd ../<repo>-<NN>-<slug>
   ```

3. **Start a session there and run** `/implement .scratch/<feature>/issues/<NN>-<slug>.md`. It
   builds the ticket test-first where it can, runs `/code-review` (answer `main` when it asks for
   the fixed point), then commits on the ticket's branch.
4. **Read the review.** `/code-review` reports two axes, Standards (against
   `docs/agents/coding-standards.md` and the repository's own `CODING_STANDARDS.md`) and Spec
   (against the ticket). Ask for fixes in the same session until it is clean.
5. **Merge locally** and clean up:

   ```sh
   cd <repo>
   git merge --no-ff ticket/<NN>-<slug>
   git worktree remove ../<repo>-<NN>-<slug>
   git branch -d ticket/<NN>-<slug>
   ```

   Then set the ticket's `Status:` line to `resolved` and commit it.

A repository that later gains a GitHub remote opens a pull request from the ticket's
branch instead of step 5. Nothing else in the loop changes.

### The one-way-door stop

The baseline coding standards make a one-way door a blocking review finding: a migration, deleted or
rewritten data, or a destructive infrastructure change. In a session, nothing is committed while that
finding stands. `/implement` itself has no stop: its last step commits. The rule overrides that
step, so the agent stops after `/code-review`, says which change is the one-way door and why, and
leaves the work uncommitted on the ticket's branch. The owner reads the change (and makes
the backup, or writes the expand-then-contract plan, the change needs) and only then tells the
session to go ahead. The agent runner keeps the same hold through the `one-way-door` label on a pull
request.

The rule lives in the baseline (`runners/github-actions/coding-standards.md`), so every repository
that carries the baseline gets it. `setup-kit` writes it into `CODING_STANDARDS.md` at the root,
between `kit-baseline` markers, and the runner's installer, `install-agent-action`, also copies
it to `docs/agents/coding-standards.md`.

## Filing an issue

Every machine that installs the Kit gets a `PreToolUse` hook on Bash
(`hooks/check-duplicate-issue`, declared in `hooks/hooks.json`) that checks `gh issue create` for
duplicates before the issue exists. Checking later is too late: an issue filed is an issue queued,
and the runner builds it. On 2026-12-13 a second issue asked for a fix an open one already asked
for, and two agent runs built it twice.

The hook reads the command's `--repo`/`-R`, `--title`/`-t` and `--body`/`--body-file` (a heredoc
body too), and runs at most three searches in that repository: issues matching the title's longest
significant words, issues matching the file, workflow or command names in the title (else the
body's first), and open pull requests matching the title's words. A result is a candidate when its
title shares at least half of the new title's significant words (two or more), because GitHub's
search alone returns loose matches for almost any title. An issue counts while it is open, or for
90 days after it closes.

- **Something like it exists:** the call is refused, with each candidate as `#n state title url`.
  Comment on or extend that issue instead. If the new one really is different, file it again with
  a body line naming every candidate listed and why: `Not a duplicate of: #128, #77 (<why>)`. A
  line that leaves one out is refused again.
- **Nothing like it:** the issue is filed, and the searches the hook ran are printed so the
  transcript shows the check happened.
- **`gh` missing, or a search failing:** refused, with the error. Fix `gh` (sign in, network, the
  repository name) and file again. A command with no `--title`, a title the shell expands
  (`--title "$TITLE"`), or one the hook cannot read, is refused too: write the title out, put the
  body in a file and use `--body-file`. The hook itself failing refuses as well.

It checks `gh issue new` (gh's alias) and a `gh` called by path the same way. It runs `gh` in the
session's working directory, so a create without `--repo` is checked against the repository it
files in, and a relative `--body-file` is read from there. It does not follow a `cd` earlier in
the same command, and does not see a `gh issue create` inside `bash -c "..."`: file issues with a
plain `gh issue create` and `--repo`.

Its test, `hooks/test-check-duplicate-issue`, runs in CI's `check` against a stand-in `gh`.

## Working with a reference repo

A **reference repo** is one the owner reads to understand and never changes. Its work starts in
the home, not in the reference repo: a session there reads the clone and writes only in the home.
The home's pointers file lists them under Reference repos, with the folder their clones live in
(`~/code/ref/` by default).

1. **Clone it once**, read-only, with the command the pointers file prints:
   `<Kit clone>/skills/create-home/scripts/clone-ref ~/code/ref <name> <remote>`. It disables the
   clone's push URL, so a stray commit cannot leave the machine. Run on an existing clone (without
   `<remote>`), it only disables the push URL.
2. **Fetch and fast-forward before reading:** `git -C ~/code/ref/<name> pull --ff-only`.
3. **Read, and record findings in the home**, on the repo's page `wiki/ref/<name>.md`: what it
   is, its architecture, where things live, and the commit it was last read at.
4. **Track changes from that commit:** `git -C ~/code/ref/<name> log --oneline <last read>..HEAD`
   is what changed. Record what matters on the page, then set its **Last read at** to the new
   commit (`git -C ~/code/ref/<name> rev-parse HEAD`) and commit the page.

The home's `.claude/settings.json` denies every edit and write under the reference folder (one
rule, such as `Edit(~/code/ref/**)`), so a session cannot change a clone through Claude Code's
file tools. Never run `setup-kit` on a reference repo, and never open a ticket or pull request in
it from the home.

## Keeping the Kit up to date

Every machine follows the Kit's `main`, and every merge to `main` is an update ([ADR
0005](adr/0005-every-machine-follows-main.md)). The plugin's manifest carries no `version`, so
Claude Code takes the plugin's version from the commit it was installed at: "To let users track
commits instead, leave `version` out of both the manifest and the entry"
(<https://code.claude.com/docs/en/plugins/loading.md#how-claude-code-computes-the-version>).
`claude plugin list` shows that version on each plugin's `Version` line
(<https://code.claude.com/docs/en/plugins/install.md#install-a-plugin>).

**Turn on auto-update, once per machine.** It is off by default for every marketplace that is not
Anthropic's (<https://code.claude.com/docs/en/plugins/install.md#keep-plugins-updated>). In a
Claude Code session, run `/plugin`, go to the **Marketplaces** tab, select `stevieb-kit` to open its
menu, and turn auto-update on
(<https://code.claude.com/docs/en/plugins/install.md#turn-auto-update-on-or-off-for-a-marketplace>).
From then on, after a session's first message, Claude Code waits a random delay of up to ten
minutes, refreshes the marketplace and updates the plugins installed from it; run
`/reload-plugins`, or start a new session, to load them. `DISABLE_UPDATES=1`,
`DISABLE_AUTOUPDATER=1` or `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` turns the whole pass off and
hides the toggle, unless `FORCE_AUTOUPDATE_PLUGINS=1` is set too
(<https://code.claude.com/docs/en/plugins/loading.md#when-auto-update-runs>).

**Update by hand**, the marketplace's listing first, then the plugin
(<https://code.claude.com/docs/en/plugins/install.md#manage-marketplaces>,
<https://code.claude.com/docs/en/plugins/install.md#update-plugins-now>):

```sh
claude plugin marketplace update stevieb-kit
claude plugin update stevieb-kit@stevieb-kit
```

**Move a machine from a tag to `main`.** A machine whose Kit marketplace was added with a `#v0.x.y`
ref stays on that tag: Claude Code's marketplace commands list, update and remove a marketplace,
and none of them changes its source's ref
(<https://code.claude.com/docs/en/plugins/install.md#manage-marketplaces>). Remove the
marketplace (which also uninstalls the plugins installed from it,
<https://code.claude.com/docs/en/plugins/install.md#manage-marketplaces>), add it again with no ref,
install, then turn on auto-update as above:

```sh
claude plugin uninstall stevieb-kit@stevieb-kit
claude plugin marketplace remove stevieb-kit
claude plugin marketplace add https://github.com/stevebargelt/stevieb-kit.git
claude plugin install stevieb-kit@stevieb-kit
```

`claude plugin marketplace list` then shows the source with no `#`, and `claude plugin list` shows
a commit as the Kit's version. Re-run `create-home` in the machine's home afterwards: it rewrites
the pointers file's line naming the tag to say the machine follows `main`.

## Leaving Forge

Run `/stevieb-kit:leave-forge` in the project's repository, in a session, once per project. It
does everything below up to the machine: the tickets, their blockers as one table for the owner,
the tickets' commit, and the list-then-confirm removal of what Forge left in the repository, as a
second commit. The steps stay here as reference for what it does.

A project moves off Forge the next time the owner works on it. When the repository has no
`docs/agents/issue-tracker.md`, run `setup-kit` there first and choose local markdown (`.scratch/`)
as the tracker. Then:

1. **Read the open tickets.** Open means three statuses:

   ```sh
   forge backlog list --status active --json
   forge backlog list --status blocked --json
   forge backlog list --status deferred --json
   ```

   `forge backlog show <id> --json` prints one ticket whole: its body, its epic and its related
   tickets.
2. **Write one local-markdown ticket per open Forge ticket**, with the skill's script, from the
   repository's root:

   ```sh
   <Kit>/skills/leave-forge/scripts/forge-to-scratch
   ```

   Each epic becomes the feature folder, `.scratch/<epic-id>-<epic-slug>/` with a `spec.md`, and
   its ideas and stories become `.scratch/<epic-id>-<epic-slug>/issues/NN-<slug>.md`, numbered from
   `01`. A ticket whose epic is closed still goes in that epic's folder; one with no epic goes in
   `.scratch/no-epic/`. Each keeps its title and body, with a `Forge: <id>` line. `Status:` is
   `ready-for-agent` for an active or blocked story and `needs-triage` for an idea or a deferred
   ticket. Run again, it writes only tickets that are not there yet.
3. **Confirm the blockers with the owner.** Forge records only that a ticket is blocked, never on
   what, so its `Blocked by:` asks "on what?". A ticket that looks blocked (by its status, its
   body or a `Related in Forge:` line) is listed for the owner in one table, with the ticket it
   seems to wait for and the line that says so. Only a blocker the owner confirms becomes a
   `Blocked by: NN` line; an unconfirmed "on what?" becomes `None`, with the ticket's status set
   to `needs-info`.
4. **Commit the tickets** (`.scratch/` is committed, never git-ignored, so every worktree sees them)
   and stop adding the project's work to Forge, so there is one backlog.

Closed Forge tickets are not converted. Where they are kept depends on where the project kept its
tickets:

- **As files** (`backlog/`): git history keeps them, so removing `backlog/` loses nothing.
- **In Forge's database:** only `~/.forge/forge.db` keeps them. Keep that file after Forge is gone,
  and after its last project has moved; it is the only record of those tickets.

### Removing what Forge left behind

The order keeps `forge backlog` working until it is no longer needed: **tickets first, removal
second, the machine last.**

1. **Tickets first.** Steps 1 to 4 above, ending in the ticket commit. Nothing is removed before it.
2. **The repository second, as its own commit after the ticket commit.** The session looks for:
   - the file backlog folder, `backlog/`;
   - the project config folder, `.forge/`;
   - Forge's lines in `.gitignore`;
   - the Forge orient and handoff skills or commands under `.claude/` and `.agents/`;
   - each mention of Forge in the pointers file (`AGENTS.md` or `CLAUDE.md`) and the docs.

   **List, then confirm.** The session lists everything it found, with each path and each line it
   would change, and deletes nothing until the owner confirms the list. The owner may strike items
   from it; only what is confirmed is removed.
3. **The machine last, after the last project has moved off Forge.** The session looks for the
   user-level `forge-*` skills and Forge's orient, handoff and status commands, under `~/.claude/`
   and `~/.agents/`. The same list-then-confirm rule applies. `~/.forge/forge.db` stays (see above)
   when any project kept its tickets in it.

### The command

Start a session in the project's repository and run, once per project:

```text
/stevieb-kit:leave-forge
```

It never touches anything outside the repository, `~/.forge/forge.db` included. After the last
project has moved, do step 3 of "Removing what Forge left behind" by hand, in a session: list the
user-level `forge-*` skills and Forge's orient, handoff and status commands under `~/.claude/` and
`~/.agents/`, and delete nothing until the owner confirms that list.
