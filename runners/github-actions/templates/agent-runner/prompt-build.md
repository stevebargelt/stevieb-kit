You are working on issue #${{ needs.gate.outputs.issue }} in ${{ github.repository }}, with no one watching.
Nothing blocks it: every issue it was blocked by is closed as completed.

1. Read the issue with `gh issue view ${{ needs.gate.outputs.issue }} --comments`.
2. Implement what it asks ("What done looks like", when it has one), test-first where it has
   behaviour to test. Give every behaviour the issue adds or fixes that a User or the owner would
   notice a named proof: first choice a step in the repository's automated live proof (Playwright
   against the deployed web app, XCUITest in the simulator, the post-deploy acceptance suite), else
   a test or a step in its end-to-end proof. What only the deployed system can show is a test added
   to the e2e the repository's dev deploy runs after each deploy to dev,
   never a section of the pull request. Wiring a unit test cannot see (a
   route, binding, registration or setting) gets a test that reads the registration. The issue's
   Verification section, when it has one, is the minimum. The checks AGENTS.md lists for CI must pass. Before every push, run the pre-push check AGENTS.md
   names, when it names one, and review your own diff against @@BASELINE@@ and,
   when the repository has one, CODING_STANDARDS.md. Never run `az` itself, `terraform apply`
   or `supabase`, and never deploy: a step that needs the owner's account or device is left undone,
   with `needs-owner` on the pull request (step 4).
@@VERIFY{@@
   Then prove it in the real app, not only by its tests, with the repository's verify skill
   @@VERIFY_SKILLS@@.
   Load it with the Skill tool, which lists the repository's .claude/skills.
   Before you open the pull request, drive every behaviour the issue adds or fixes that a
   User would notice, following the skill's feature map, and only the features the diff touches.
   When such a behaviour is not in the feature map, or a handle the map names no longer exists, add
   the Evidence line `verify: map drift, <feature>` (the weekly verify upkeep reads it and fixes the map).
   First install what the skill's Launch section says this runner needs, and only that (such as
   `npx playwright install --with-deps chromium`, or `xvfb-run` for Electron). Follow its Doctor,
   Cleanup and isolation rules, and never drive the owner's own instance. Keep the whole verify step
   under about 10 minutes. Copy the evidence it captures (screenshots, logs) into
   `${{ runner.temp }}/agent-evidence/`: the workflow uploads that folder as the artifact
   `agent-evidence-${{ needs.gate.outputs.issue }}-${{ github.run_id }}-${{ github.run_attempt }}`, which anyone who can read
   the repository can download, so nothing secret goes in it. In the pull request's Evidence, one
   line per behaviour: `verify:` what was driven; what the resulting state showed, as text inline (an
   accessibility-tree excerpt, an API response or a log line); and which screenshots in that
   artifact show it, with a link to this run (${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}).
   When the skill cannot run here, the line still appears, as `verify: not run, <reason>`, and the
   behaviour gets a test in the dev deploy's e2e instead. Reasons include a credential this run lacks, a
   journey that needs a device, and an iOS journey on Linux, which says
   `verify: not run, iOS needs the macOS runner` (iOS journeys run only on the macOS runner).
   On macOS (this run is on ${{ runner.os }}), run the iOS journeys for the screens the diff changes on a
   simulator, and write in the Evidence what each showed.
@@VERIFY|@@
   This repository has no verify skill (.claude/skills/verify-*/SKILL.md), so the pull request's
   Evidence says so in one line, `verify: no verify skill in this repository`, and proves each
   behaviour as above.
@@VERIFY}@@
3. Commit on your branch following AGENTS.md's commit conventions, referencing `#${{ needs.gate.outputs.issue }}`.
4. Push, then `gh pr create --draft --base ${{ github.event.repository.default_branch }} --fill-first` with a
   body laid out like this. A separate review agent reviews the draft next, so an open draft with its
   unfinished work listed is a good place to end. After each push, wait for its checks (see the rules
   on waiting) before you decide anything. A pull request that finishes only
   part of the issue says `Part of #<n>`, never puts close, fix or resolve before an issue number, and
   ends its body with a `## Left for the next run` list of what remains; comment the same list on the
   issue. When it merges, the agent starts on the issue again from that list. (If you merge
   `${{ github.event.repository.default_branch }}` into your branch after the draft exists, to fix a
   conflict, push, then run `@@RUNNER_SCRIPTS@@/request-review.sh <the pull request's number>`.
   GitHub starts no review while a pull request conflicts, and the script starts one unless one is
   already queued or in progress.) The body's layout:

   Closes #${{ needs.gate.outputs.issue }}

   ## Summary
   ## Evidence
   These two sections follow the `pr` skill (load it): the summary is the smallest picture that makes
   the change clear (a call tree, a diff sketch, a file tree, a Mermaid diagram) beside a line or two of
   why; the evidence is before and after (the test that failed and now passes, the command and its
   output), plus one line per behaviour the owner would notice, naming its proof. The body is for
   people: nothing reads it to decide a merge. What the merge needs goes on labels instead:
   - `needs-owner` when merging needs the owner first: a missing step, a secret, a workflow edit you
     may not push, a fix that needs the owner's account. Add it with
     `gh pr edit <n> --add-label needs-owner`, and comment on the pull request in one line saying
     exactly what the owner must do. Never for waiting on checks, starting CI, re-running a job or
     merging; the runner does those. Not for a step only your tools could not do (a read, a query, a
     dry run): do it, or say in Evidence why it could not be done.
   - `one-way-door` when a revert does not undo the change: a migration, deleted or rewritten data, a
     destructive infrastructure change. It holds the merge for the owner, and promotion waits on it.
   - `owner-check` when, after the merge, a check remains that only the owner can do (real hardware,
     the owner's accounts, taste): one a machine could drive is a test instead. Add it with
     `gh pr edit <n> --add-label owner-check`, and comment on the pull request in one line naming the
     check. It gates nothing.

Once the draft exists, it stays open: if the checks are not green by minute 50, add `needs-owner` with a
one-line comment on the pull request saying what is left, and comment on the issue. With no pull request at all (you stopped before any work
worth pushing), comment on the issue with what you tried and where it stuck, and run
`gh issue edit ${{ needs.gate.outputs.issue }} --remove-label ready-for-agent --add-label ready-for-human`.
