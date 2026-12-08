# model-verify

Bedrock model verification and alias pinning, a command-line tool run in the owner's shell. It makes one
real 1-token `Converse` call per candidate route as the AWS identity this shell uses, saves what worked to
a JSON file, and pins Claude Code's model aliases to the newest usable routes. No database.

The owner runs it through the Kit's `pin-bedrock-models` skill (`skills/pin-bedrock-models/SKILL.md`),
which runs the bundled build `skills/pin-bedrock-models/scripts/model-verify.cjs` with plain `node`
(Node 20 or newer; no install):

```bash
node model-verify.cjs check            # is Claude Code on Bedrock here? (no AWS calls)
node model-verify.cjs plan --mask      # list the routes it would call (no model calls)
node model-verify.cjs run --mask       # verify every route, save, print the results
node model-verify.cjs show --mask      # print saved results (no AWS calls)
node model-verify.cjs sync             # the alias changes, as a dry run (no AWS calls)
node model-verify.cjs sync --write     # apply them, backing the settings file up first
```

Options: `--regions us-east-1,us-west-2`, `--providers Anthropic,Amazon`, `--file <path>`, `--mask`
(prints the account id as its last four digits and no role name), and for `sync`, `--prefix global.`.
Results file: `$MODEL_VERIFY_FILE`, else `~/.config/model-verify/results.json`.
Credentials come from the AWS SDK default chain (`AWS_PROFILE`, env vars, SSO). Log in first.

## Pipeline

1. `run` writes the results file.
2. `sync` reads it and sets the Claude Code aliases (`ANTHROPIC_DEFAULT_{OPUS,FABLE,SONNET,HAIKU}_MODEL*`) in
   `settings.json` in `$CLAUDE_CONFIG_DIR`, else `~/.claude`. Dry run by default; `--write` applies.
   It refuses, writing nothing, unless Claude Code is on Bedrock (`CLAUDE_CODE_USE_BEDROCK` on in the shell
   or in the settings file's `env`). After a write that changed something it deletes
   `cache/model-access.json` in the same folder, Claude Code's remembered model refusals, when it exists.

## Developing

From the repository root:

```bash
npm ci --prefix tools/model-verify
npm test --prefix tools/model-verify                  # vitest
npm run typecheck --prefix tools/model-verify         # tsc
npm start --prefix tools/model-verify -- show --mask  # run from source
tools/model-verify/build-bundle                       # rebuild the skill's bundle; commit it with the change
tools/model-verify/build-bundle --check               # what CI runs: fails when the bundle is stale
```

## Files

| File | Role |
|---|---|
| `main.ts` | The one entry point; reads argv, env, the home folder, the console and the clock and passes them to the commands |
| `cli.ts` | `plan`, `run`, `show`, and `--mask` |
| `sync.ts` | `check` and `sync`: the Bedrock guard, the alias write, the refusals cache |
| `aliases.ts` | Picks each alias's route (newest usable of its family, else a stand-in) and merges it into settings `env` |
| `discovery.ts` | Free calls: STS identity, `ListFoundationModels`, `ListInferenceProfiles`; builds the route list |
| `verify.ts` | The only code that calls models: probes, retries with backoff, call cap, aborts on credential errors |
| `classify.ts` | Raw probe to status (`verified usable`, `access denied`, `throttled (retry)`, ...), merge, rollup |
| `store.ts` | The results file: facts per account, role and region, run state, config. Atomic writes; an injectable clock |
| `sanitise.ts` | Strips ARNs, emails, key ids and account ids from error text before saving |
| `io.ts`, `types.ts` | Shared types |
| `build-bundle` | Builds `main.ts` into the skill's `model-verify.cjs` with the pinned esbuild |

A result that is not definitive (throttled, credentials expired, timeout) never overwrites an earlier
definitive one: it is kept as `latestAttempt` only. See the comments in `classify.ts` (`mergeProbe`).
