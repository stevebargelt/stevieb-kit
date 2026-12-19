Pull request #${{ matrix.pr }} in ${{ github.repository }} ${{ github.event.inputs.review == 'true' && 'needs' || 'no longer merges cleanly with' }}
`${{ github.event.repository.default_branch }}`${{ github.event.inputs.review == 'true' && ' merged in: its review skipped because the agent workflows changed there after its branch was made' || '' }}. This checkout is its branch. Read AGENTS.md first.

1. `git fetch origin` and merge `origin/${{ github.event.repository.default_branch }}` into this branch.
   If it is already up to date (another run merged it first), go straight to step 5.
2. Resolve every conflict so both sides keep working: what the default branch gained, and what this
   pull request adds (`gh pr view ${{ matrix.pr }}` says what that is). Never drop either side's change.
3. When `.github/agent-runner/refresh-generated` exists, run it and read what it changes. Run the checks AGENTS.md lists for CI and fix what fails. Commit the merge and push.
4. Comment on the pull request: which files conflicted and how you resolved each.
5. ${{ github.event.inputs.review == 'true' && format('Its review is due again. Only once the merge is pushed, run `gh pr merge {0} --disable-auto` (ignore an error if auto-merge was off), then `@@RUNNER_SCRIPTS@@/request-review.sh {0}`.', matrix.pr) || steps.pr.outputs.draft == 'false' && format('It had already passed review, so send it back: run `gh pr merge {0} --disable-auto` (ignore an error if auto-merge was off), then `@@RUNNER_SCRIPTS@@/request-review.sh {0}`.', matrix.pr) || format('It is a draft: run `@@RUNNER_SCRIPTS@@/request-review.sh {0}`. It adds agent-review unless a review of it is already queued or in progress; GitHub runs no review while a pull request conflicts, so one may never have started.', matrix.pr) }}

If you cannot resolve it with the checks passing, push nothing and comment on the pull request with
what conflicts and why.
