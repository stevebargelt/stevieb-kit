---
name: pin-bedrock-models
description: On Amazon Bedrock, verify which Claude models this machine's AWS role can actually call, with one real 1-token call per route, and pin Claude Code's model aliases (opus, fable, sonnet, haiku) to the newest usable ones. Use when subagents or the alias picker run an older model than expected, after an AWS access change, or when a new model ships.
disable-model-invocation: true
---

# Pin the model aliases on Bedrock

On Bedrock an unpinned alias resolves to an older built-in model, and an alias whose family the account
is denied falls back to that older model too. This skill pins each alias, in Claude Code's settings
file, to the newest route the owner's role has been seen to call. Nothing is pinned from a guess: every
route is proved with a real call first.

The work is done by a bundled script beside this file. Run it from here, never re-implement it. It
needs Node 20 or newer and nothing else (no `npm install`):

```sh
MV=<this skill's folder>/scripts/model-verify.cjs
node "$MV" check                 # is Claude Code on Bedrock here? No AWS call
node "$MV" plan --mask           # the routes `run` would call, as which identity. No model call
node "$MV" run --mask            # one real 1-token call per route; saves and prints the results
node "$MV" show --mask           # the saved results again. No AWS call
node "$MV" sync                  # the alias changes, as a dry run. No AWS call
node "$MV" sync --write          # apply them (backs the settings file up first)
```

Always pass `--mask` to `plan`, `run` and `show`: it prints the account id as its last four digits
and hides the role name, so the output is safe to paste. `sync` prints neither, with or without it.

The settings file is `settings.json` in `$CLAUDE_CONFIG_DIR` when that is set, else in `~/.claude`.
Results are saved to `~/.config/model-verify/results.json` (`--file <path>` to change it).
`plan` and `run` take `--regions us-east-1,us-west-2` and `--providers Anthropic` when the owner asks.

Work in the owner's shell, in a session with them. Stop at each confirmation below.

## 1. Check Claude Code is on Bedrock

Run `node "$MV" check` before anything else. When it exits non-zero, show the owner its one sentence
and stop: no AWS call, nothing changed. Off Bedrock, Bedrock route ids in the aliases would break
every alias, and `sync` refuses for the same reason.

## 2. Show the plan and ask

Run `node "$MV" plan --mask` and show the owner how many calls it makes and as which identity (account's
last four digits, region, providers). These are real, billed model calls that appear in the account's
Bedrock usage logs. Ask the owner to confirm before `run`; stop if they do not.

When `plan` fails on credentials, tell the owner to log in (for example `aws sso login`) and stop.
When it says AWS refused the role, tell them to check which AWS profile and role this shell uses.

## 3. Verify

Run `node "$MV" run --mask` and show the result per route: `verified usable`, `access denied`,
`throttled (retry)` and so on. A non-zero exit means some routes were not checked; say which, and
that a later `run` keeps every earlier definitive result.

## 4. Show the alias changes

Run `node "$MV" sync` (dry run). Show each alias's pick, which family stands in for an alias its own
family is denied, and the keys that would change. When it says nothing changes, say so and go to 6.

## 5. Write, on the owner's word

Only when the owner confirms, run `node "$MV" sync --write`. Tell them where the backup is. When it
says it deleted `cache/model-access.json` (Claude Code's remembered model refusals), tell them so:
that memory would otherwise keep a new session on the old model for up to a day.

## 6. Start a new session, and check

The new aliases apply only to a new session. Tell the owner to quit and start Claude with
`claude --model opus`, then run `/model` (or `/status`) and read which model the session reports: it
should be the route `sync` picked for `opus`. A subagent asked for `opus` now gets the same.
