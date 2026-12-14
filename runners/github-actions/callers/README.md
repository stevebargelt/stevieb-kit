# Callers

The caller the installer writes into each app, one per runner workflow, the same file in every
app (ADR 0008). A caller holds only what GitHub reads before a run starts: its triggers, its
permissions and the secrets it hands over (`secrets: inherit`). Each job runs the Kit's called
workflow of the same name at `main`:
`uses: stevebargelt/stevieb-kit/.github/workflows/called-<name>.yml@main`. That reference is the
one `uses:` allowed unpinned, matched whole, here and in the staged-workflow policy.

`bin/check-called` fails a caller with a job of steps, any other `uses:` not pinned to a full
commit SHA, or a caller that is a symlink, and fails when
the Kit's own caller in `.github/workflows/` differs from the file of the same name here.
