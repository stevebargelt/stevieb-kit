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
session to go ahead. The agent runner keeps the same hold through `**Door:** one-way` on a pull
request.

The rule lives in the baseline (`runners/github-actions/coding-standards.md`), so every repository
that carries the baseline gets it. `setup-kit` writes it into `CODING_STANDARDS.md` at the root,
between `kit-baseline` markers, and the runner's installer, `install-agent-action`, also copies
it to `docs/agents/coding-standards.md`.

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

## Leaving Forge

There is no migration tool. A project moves off Forge the next time the owner works on it, in a
session in that project's repository:

1. **Read the open tickets:** `forge backlog`. Note each ticket's epic, its status and any ticket
   its text says it waits for.
2. **Write one local-markdown ticket per open Forge ticket.** The epic becomes the feature folder,
   `.scratch/<epic-slug>/`, and the tickets become `.scratch/<epic-slug>/issues/NN-<slug>.md`,
   numbered from `01` with blockers first. Keep the title, the description and the acceptance
   criteria. Set `Status:` from the triage vocabulary (`ready-for-agent`, `ready-for-human`,
   `needs-info`, `needs-triage`). A ticket with no epic goes in a folder named for what it is about.
3. **Confirm the blockers with the owner.** Forge's ticket files have no blocker field, so a ticket
   that looks blocked is listed for the owner first, with the ticket it seems to wait for. Only a
   blocker the owner confirms becomes a `Blocked by: NN` line.
4. **Commit the tickets** (`.scratch/` is committed, never git-ignored, so every worktree sees them)
   and stop adding the project's work to Forge, so there is one backlog.

Closed Forge tickets are not converted: git history and Forge keep them.
