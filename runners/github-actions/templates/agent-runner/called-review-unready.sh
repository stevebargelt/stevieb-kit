#!/usr/bin/env bash
set -uo pipefail

why="the merge job could not check out the pull request, so the holds could not run"
gh pr merge "$PR" --repo "$REPO" --disable-auto || true
gh pr edit "$PR" --repo "$REPO" --add-label needs-owner
gh pr comment "$PR" --repo "$REPO" --body "## 🙋 Needs a person, or a session agent with the owner's say-so, before merging"$'\n\n'"Why: $why. Auto-merge is off ($RUN_URL). Remove \`needs-owner\` and add \`agent-review\` to review it again, or merge it."
echo "::error title=Held::$why"
exit 1
