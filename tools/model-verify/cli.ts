#!/usr/bin/env npx tsx
/**
 * Standalone Bedrock model verification. Makes one real 1-token Converse call per candidate route as the
 * current AWS identity and records what worked. No server, no database: results go to one JSON file.
 *
 *   npx tsx tools/model-verify/cli.ts run                 # discover routes, verify them all, save, print
 *   npx tsx tools/model-verify/cli.ts show                # print the saved results, no AWS calls
 *   npx tsx tools/model-verify/cli.ts plan                # list what `run` would call, no model calls
 *
 * Options:
 *   --regions us-east-1,us-west-2   regions to check (default: AWS_REGION, else us-east-1)
 *   --providers Anthropic,Amazon    providers to include (default: Anthropic)
 *   --file <path>                   results file (default: $MODEL_VERIFY_FILE, else ~/.config/model-verify/results.json)
 *
 * Credentials: the AWS SDK default chain (AWS_PROFILE, env vars, SSO). Log in first, e.g. `aws sso login`.
 */
import { buildPlan, discover } from './discovery.js';
import { deriveRouteView, rollupModel } from './classify.js';
import { createFileStore, latestFacts } from './store.js';
import { runVerification } from './verify.js';
import type { BedrockModelsConfig } from './types.js';

const argv = process.argv.slice(2);
const command = argv.find((a) => !a.startsWith('--')) ?? 'run';

function flag(name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}
const list = (v: string | undefined) => v?.split(',').map((s) => s.trim()).filter(Boolean);

const store = createFileStore(flag('file'));
const stored = store.getConfig();
const config: BedrockModelsConfig = {
  regions: list(flag('regions')) ?? stored.regions,
  providers: list(flag('providers')) ?? stored.providers,
};

function printResults(): boolean {
  const data = store.load();
  const regions = latestFacts(data);
  if (!regions) {
    console.log(`No saved results in ${store.path}. Run: npx tsx tools/model-verify/cli.ts run`);
    return false;
  }
  const id = regions[0].identity;
  console.log(`Account ${id.accountId}, role ${id.roleName ?? '(none)'}  (file: ${store.path})`);
  if (data.runState) console.log(`Last run: ${data.runState.state} at ${data.runState.lastRunAt ?? '?'}${data.runState.detail ? ` - ${data.runState.detail}` : ''}`);
  for (const r of regions) {
    console.log(`\n${r.region}  (written ${r.updatedAt})`);
    for (const m of [...r.models].sort((a, b) => a.modelId.localeCompare(b.modelId))) {
      console.log(`  ${m.modelName}  [${rollupModel(m.routes).rollup}]`);
      for (const route of m.routes) {
        const v = deriveRouteView(route);
        console.log(`      ${v.routeId.padEnd(52)} ${v.status}${v.reason ? `  (${v.reason})` : ''}`);
      }
    }
  }
  return true;
}

async function main(): Promise<number> {
  if (command === 'show') return printResults() ? 0 : 1;

  if (command === 'plan' || command === 'run') {
    const discovery = await discover(config);
    if (discovery.problem && discovery.models.length === 0) {
      console.error(`Discovery failed: ${discovery.problem}${discovery.problemDetail ? ` - ${discovery.problemDetail}` : ''}`);
      return 1;
    }
    const built = buildPlan({}, discovery);
    if (!built.ok) {
      console.error(`Cannot build a plan: ${built.reason}${built.reason === 'over-cap' ? ` (${built.requested} routes, cap ${built.cap}; narrow --providers or --regions)` : ''}`);
      return 1;
    }
    const { plan } = built;
    console.log(`Identity: account ${plan.identity.accountId}, role ${plan.identity.roleName ?? '(none)'}`);
    console.log(`Regions: ${plan.regions.join(', ')}   Providers: ${config.providers.join(', ')}`);
    console.log(`${plan.callCount} route(s):`);
    for (const r of plan.routes) console.log(`  ${r.region}  ${r.routeId}`);
    if (command === 'plan') return 0;

    console.log('\nVerifying...');
    const result = await runVerification({ selection: {}, planHash: plan.planHash }, { store });
    console.log(`\nOutcome: ${result.outcome}  (${result.callsMade} call(s), ${result.notChecked} not checked)${result.detail ? `\n${result.detail}` : ''}\n`);
    printResults();
    return result.outcome === 'completed' ? 0 : 1;
  }

  console.error(`Unknown command "${command}". Use: run | show | plan`);
  return 1;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
