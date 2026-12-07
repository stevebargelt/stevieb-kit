# model-verify

Standalone Bedrock model verification. It makes one real 1-token `Converse` call per candidate route as the
current AWS identity and saves what worked to a JSON file. No server, no database.

Install its dependencies once, from the repository root: `npm ci --prefix tools/model-verify`.

```bash
npx tsx tools/model-verify/cli.ts plan   # list the routes it would call (no model calls)
npx tsx tools/model-verify/cli.ts run    # verify every route, save, print the results
npx tsx tools/model-verify/cli.ts show   # print saved results (no AWS calls)
```

Options: `--regions us-east-1,us-west-2`, `--providers Anthropic,Amazon`, `--file <path>`.
Results file: `$MODEL_VERIFY_FILE`, else `~/.config/model-verify/results.json`.

Credentials come from the AWS SDK default chain (`AWS_PROFILE`, env vars, SSO). Log in first.

## Pipeline

1. `run` writes the results file.
2. `npx tsx tools/model-verify/sync.ts` reads it and sets the Claude Code aliases
   (`ANTHROPIC_DEFAULT_{OPUS,FABLE,SONNET,HAIKU}_MODEL*`) in `~/.claude/settings.json`. Dry run by default; `--write` applies.

## Files

| File | Role |
|---|---|
| `discovery.ts` | Free calls: STS identity, `ListFoundationModels`, `ListInferenceProfiles`; builds the route list |
| `verify.ts` | The only code that calls models: probes, retries with backoff, call cap, aborts on credential errors |
| `classify.ts` | Raw probe to status (`verified usable`, `access denied`, `throttled (retry)`, ...), merge, rollup |
| `store.ts` | The results file: facts per account, role and region, run state, config. Atomic writes |
| `sanitise.ts` | Strips ARNs, emails, key ids and account ids from error text before saving |
| `types.ts` | Shared types |
| `cli.ts` | The commands above |
| `aliases.ts` | Picks each alias's route (newest usable of its family, else a stand-in) and merges it into settings `env` |
| `sync.ts` | The alias sync above: reads the results file, prints the changes, writes them with `--write` |

A result that is not definitive (throttled, credentials expired, timeout) never overwrites an earlier
definitive one: it is kept as `latestAttempt` only. See the comments in `classify.ts` (`mergeProbe`).
