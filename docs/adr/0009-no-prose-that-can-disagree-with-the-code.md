# Code carries no prose comments, and a doc that describes the system is checked or deleted

Prose that sits beside code drifts from it, and the review pays for the drift. In a sample of 261 review findings on agent pull requests (the Kit and one app, December 2026), the largest class was a comment or doc claiming what the code does not do: 54 findings, among them 25 in comments and 25 in markdown docs. Of the 25 comments, 22 restated the code or described something in another file; 3 explained an odd choice. About 15% of the non-blank lines in both repositories were comments. So the Kit's baseline standard removes the prose instead of asking the review to keep it true.

## The rules

1. **No prose comments in code.** The only comments allowed are instructions to a tool: a suppression with the reason its tool requires, a shebang, a tag a tool reads. No bare references to an ADR or an issue either.
2. **A comment that explains odd code is a finding against the code.** The fix is to write the code plainly, never to reword the comment.
3. **Where the oddness is the platform's, a name states it and a test pins it.** Some code is right and only looks wrong because of how a platform behaves. It gets a function or step named for the behaviour, and a test that fails when someone undoes it.
4. **A markdown file that describes the running system exists only if the doc map lists it with its source and a check, or it is generated from a machine source.** ADRs, the glossary and the standards stay: they record decisions, not behaviour. Docs keep what a person or a session does (steps, commands, lessons) and drop what a workflow or script does: the script and its test say that.

## How it is enforced

A **Kit check** counts, per file, the comment lines that are not an allowed form, against a baseline that only shrinks. A new file allows none. A file a pull request touches leaves with no more than it came with. The check covers every language a repository holds, and reaches every app at once with a baseline of that day's count.

The comments that exist are then swept out in batches a review can read, one folder or project at a time, the Kit first and the largest app last. A second check fails a pull request that adds a system doc the doc map does not list.

## Considered options

- **Allow comments that say why.** Rejected: the comment answers a question the code should not raise, and only 3 of 25 were of this kind. Rule 3 covers the ones a rewrite cannot remove.
- **Allow a bare reference to an ADR or issue.** Rejected: with it the check needs a second allowed form, and a name plus a test carries the same knowledge where it cannot be skipped.
- **Leave it to the review.** Rejected: that is what produced the findings.
- **Let the baseline shrink only as files are touched.** Rejected: it keeps new comments out and leaves nearly all the old ones in place.

## Consequences

- **A suppression's reason is still prose, and can still drift.** It is kept because the tool requires it and each one is counted.
- **The sweep is the costly part to undo.** History keeps every deleted line, but nobody will put them back.
- **An app's own standards that require a comment change.** Each such rule becomes a check or goes.
- **Workflow files lose their comments as their logic leaves.** The called workflows hold no logic ([ADR 0008](0008-apps-call-the-kits-workflows.md)), so what a comment described there is in a tested script.
