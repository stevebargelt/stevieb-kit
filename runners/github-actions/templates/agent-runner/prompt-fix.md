Pull request #${{ needs.pick.outputs.pr }} in ${{ github.repository }} is red: its required workflow ${{ github.event.workflow_run.name }} failed on its head (run ${{ github.event.workflow_run.id }}). This checkout is its branch. Read AGENTS.md first.

1. Read what failed: `gh run view ${{ github.event.workflow_run.id }} --repo ${{ github.repository }} --log-failed`, and `gh pr view ${{ needs.pick.outputs.pr }}` for what the pull request is for.
2. Fix the cause on this branch, so the pull request still does what it says. Never delete, skip or loosen a test, a check or a threshold to make it pass: that is loosening its own checks, and the review holds it. When the failure is outside this pull request (a flaky test, the runner, a service), push nothing, add the `needs-owner` label and comment on the pull request in one line saying what failed and why it is not this change; then end the run.
3. Run the checks AGENTS.md lists for CI; they must pass here. Commit following AGENTS.md's conventions and push.
4. Send it back to review: run `gh pr merge ${{ needs.pick.outputs.pr }} --disable-auto` (ignore an error if auto-merge was off), then `@@RUNNER_SCRIPTS@@/request-review.sh ${{ needs.pick.outputs.pr }}`.
5. Comment on the pull request in two or three lines: what failed, and what you changed. Then end the run.
