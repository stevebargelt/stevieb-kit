#!/usr/bin/env bash
# save-transcript.sh — a Claude run's transcript, encrypted to the owner's age key, ready for the
# artifact step after it (agent-transcript-<label>-<run>-<attempt>, 30 days). A public
# repository's artifacts are public, so the transcript never leaves the runner unencrypted; the
# home repo's bin/agent-logs fetches and decrypts it. Run by the step "Save the transcript" after
# each Claude run, which reads it from the default branch on GitHub.
#
#   bash "$RUNNER_TEMP/transcript-scripts/save-transcript.sh"
#
# Environment: EXECUTION_FILE (the transcript), KEY (the repository variable AGENT_LOG_KEY, an age
# recipient), RUNNER_TEMP, RUNNER_OS, RUNNER_ARCH. Writes $RUNNER_TEMP/transcript.json.age. With no
# transcript it does nothing; with no key it warns and does nothing. Fails when age cannot be had
# or the encryption fails.
# Tested by the Kit's runners/github-actions/bin/test-install-dry-run.
# Installed by the Kit's runners/github-actions/bin/install-agent-action; change it there.

set -euo pipefail

[[ -f "${EXECUTION_FILE:-}" ]] || { echo "no transcript"; exit 0; }
[[ -n "${KEY:-}" ]] || { echo "::warning::AGENT_LOG_KEY is not set, so the transcript is not saved"; exit 0; }
case "$RUNNER_OS-$RUNNER_ARCH" in
  Linux-X64) p=linux-amd64 ;; Linux-ARM64) p=linux-arm64 ;; macOS-ARM64) p=darwin-arm64 ;; *) p=darwin-amd64 ;;
esac
curl -fsSL "https://github.com/FiloSottile/age/releases/download/v1.2.1/age-v1.2.1-$p.tar.gz" | tar -xz -C "$RUNNER_TEMP"
"$RUNNER_TEMP/age/age" -r "$KEY" -o "$RUNNER_TEMP/transcript.json.age" "$EXECUTION_FILE"
