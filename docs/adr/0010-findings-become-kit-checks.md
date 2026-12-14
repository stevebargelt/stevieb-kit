# Review findings become checks, and the review is lightened only on evidence

The review finds something on nine in ten agent pull requests (91% in one app, 94% in the Kit, December 2026), on docs-only changes too. So no kind of change can skip it today. But the review should not keep finding what a machine could: in a sample of 261 findings, a deterministic check could have caught 29% in the app and 4% in the Kit outright, and a narrower form of a further 18% and 14%. Nothing turned a finding into a check: it was fixed on the branch and forgotten. This decision sets the loop that does, and the bar for trusting its result.

## The loop

1. **The review tags every finding.** One machine-readable line says whether a deterministic check could have caught it, and what kind. A finding about behaviour names where its **proof** belongs, in this order: a test in the diff, a step in the app's scripted live proof, a journey in the verify skill.
2. **A weekly agent in each repository turns tags into checks.** It reads the tagged **findings** and the **escapes** since its last run, groups them by class, and files a ticket for the largest class with two or more. Escapes rank above findings. The ticket is `ready-for-agent`: build the check, fix or baseline today's violations, and replay the findings that prompted it. It stops filing while three of its tickets are open.
3. **What it did not file is in view.** One standing issue per repository lists every class waiting, with its counts and the check it would be. Pulse shows how many are waiting and how old the oldest is.
4. **A check starts where its findings were.** It moves into the Kit when the same class has prompted a check in two repositories. **Kit checks** run as one called workflow on every app's pull requests and report one required status.
5. **A raised baseline is a loosened check, and holds.** A count that rises, or a new entry in a baseline or allowlist file, holds the pull request, naming the file and the count. The rule knows such a file by its shape, so no app keeps a list.
6. **Pulse shows whether it works.** Per repository over 14 days: findings per pull request, split into those a machine could have caught and those that needed judgement.

## The bar for a lighter review

A kind of change may skip the review only after 30 pull requests of that kind in a row with no findings. When one meets the bar, the weekly agent files a proposal that waits for the owner. Nothing lightens the review by itself.

## Considered options

- **Skip the review where deterministic gates already cover the change.** Rejected on the numbers above: no kind of change comes out clean.
- **Code owners on the gate files.** Rejected: it works only by requiring the owner's approval, which is a hold on the owner. Rule 5 is the machine form.
- **An issue for every finding.** Rejected: at four to six findings a pull request it buries the queue.
- **Every check in the Kit from the start.** Rejected: most findings are about one app's code.

## Consequences

- **The tag is the reviewer's judgement, and will sometimes be wrong.** The replay in each ticket is what catches a check that could not have caught its findings.
- **The ceiling is known.** Checks can take about half of one app's findings and under a fifth of the Kit's, whose findings are mostly reasoning about shell, YAML and Python. The review gets narrower and cheaper. It does not go away.
- **Tagging starts at once; the weekly agent waits for the callers.** Built before the apps are on callers ([ADR 0008](0008-apps-call-the-kits-workflows.md)), it would be one more copied workflow to reinstall and then convert.
