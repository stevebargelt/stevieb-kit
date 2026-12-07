# Issue tracker: Local Markdown

Work that spans this home's apps, or belongs to no app yet, lives as markdown files in this home's
`.scratch/`. Work for one app goes in that app's own tracker. The files are committed, not ignored,
so every worktree an agent works in can see them.

## Conventions

- One feature per directory: `.scratch/<feature-slug>/`
- The spec is `.scratch/<feature-slug>/spec.md`
- Implementation issues are one file per ticket at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`
- Triage state is a `Status:` line near the top of each issue file
- A ticket another one must wait for is named on a `Blocked by: NN, NN` line near the top
- Comments and conversation history append to the bottom of the file under a `## Comments` heading

## When a skill says "publish to the issue tracker"

Create a new file under `.scratch/<feature-slug>/` (creating the directory if needed).

## When a skill says "fetch the relevant ticket"

Read the file at the referenced path. The owner will normally pass the path or the issue number.
