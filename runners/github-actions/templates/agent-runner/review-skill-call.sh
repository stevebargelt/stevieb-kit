#!/usr/bin/env bash
# review-skill-call.sh — whether a reviewer's transcript shows it calling the code-review skill.
#
#   bash "$REVIEW_SCRIPTS/review-skill-call.sh" <execution file>
#
# Prints "used" when the transcript has a Skill tool call for code-review (the plugin's
# mattpocock-skills:code-review or a bare code-review) that did not fail. Otherwise prints what
# it found instead: "no transcript", "an unreadable transcript" or "no call to it in its
# transcript". Always exits 0: review-skill.sh holds on anything but "used".
#
# agent-review.yml runs it right after each reviewer, on that reviewer's execution file, and passes
# the answer on as a step output (skill-first, skill-second), which review-skill.sh reads as
# FIRST_SKILL and SECOND_SKILL in both jobs. It reads what the run did, not the headings the review
# wrote, which the prompt asks for and any reviewer can write.
# Installed beside the other runner scripts by the Kit's
# runners/github-actions/bin/install-agent-action; change the template there.
# Tested by the Kit's runners/github-actions/bin/test-install-workflows, on the transcripts in
# runners/github-actions/test/review-skill/.

set -uo pipefail
f=${1:-}
[[ -n "$f" && -f "$f" ]] || { echo "no transcript"; exit 0; }
n=$(jq -r '
  if type != "array" then error("not a transcript") else . end
  | [.[] | select(type == "object" and .type == "assistant") | .message.content[]?
      | select(type == "object" and .type == "tool_use" and .name == "Skill"
               and ((.input.skill? // "") | type == "string" and test("(^|:)code-review$")))
      | .id] as $calls
  | [.[] | select(type == "object" and .type == "user") | .message.content[]?
      | select(type == "object" and .type == "tool_result" and (.tool_use_id as $id | any($calls[]; . == $id)) and (.is_error // false) != true)]
  | length' "$f" 2>/dev/null) || { echo "an unreadable transcript"; exit 0; }
if [[ "$n" =~ ^[0-9]+$ ]] && (( n > 0 )); then echo used; else echo "no call to it in its transcript"; fi
