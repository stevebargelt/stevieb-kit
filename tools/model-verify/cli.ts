/**
 * Bedrock model verification: one real 1-token Converse call per candidate route as the AWS identity this
 * shell uses, and a record of what worked. Results go to one JSON file.
 *
 *   model-verify plan     list what `run` would call, as which identity (no model calls)
 *   model-verify run      discover routes, verify them all, save, print
 *   model-verify show     print the saved results (no AWS calls)
 *
 * Options:
 *   --regions us-east-1,us-west-2   regions to check (default: AWS_REGION, else us-east-1)
 *   --providers Anthropic,Amazon    providers to include (default: Anthropic)
 *   --file <path>                   results file (default: $MODEL_VERIFY_FILE, else ~/.config/model-verify/results.json)
 *   --mask                          print neither the AWS account id (only its last four digits) nor the role name
 *
 * Credentials: the AWS SDK default chain (AWS_PROFILE, env vars, SSO). Log in first, e.g. `aws sso login`.
 */
import { buildPlan, discover } from './discovery.js';
import { deriveRouteView, rollupModel } from './classify.js';
import { createFileStore, latestFacts, type Store } from './store.js';
import { runVerification } from './verify.js';
import { defaultResultsPath } from './sync.js';
import { flag, type Io } from './io.js';
import type { BedrockModelsConfig, CallerIdentity } from './types.js';

const list = (v: string | undefined) => v?.split(',').map((s) => s.trim()).filter(Boolean);

/** An account id shown as its last four digits only. */
export const maskAccount = (accountId: string) => `…${accountId.slice(-4)}`;
const HIDDEN_ROLE = '(role hidden)';

/**
 * With --mask, every printed line passes through here: any 12-digit number becomes its last four digits,
 * and each role name seen so far becomes "(role hidden)". Without it, lines pass unchanged.
 */
function printer(io: Io, mask: boolean) {
  const roles = new Set<string>();
  const scrub = (line: string) => {
    if (!mask) return line;
    let out = line.replace(/\b\d{12}\b/g, maskAccount);
    for (const role of roles) out = out.split(role).join(HIDDEN_ROLE);
    return out;
  };
  return {
    know(identity: CallerIdentity | null | undefined) {
      if (identity?.roleName) roles.add(identity.roleName);
    },
    out: (line: string) => io.out(scrub(line)),
    err: (line: string) => io.err(scrub(line)),
  };
}

function printResults(store: Store, p: ReturnType<typeof printer>): boolean {
  const data = store.load();
  const regions = latestFacts(data);
  if (!regions) {
    p.out(`No saved results in ${store.path}. Run the \`run\` command first.`);
    return false;
  }
  const id = regions[0].identity;
  p.know(id);
  p.out(`Account ${id.accountId}, role ${id.roleName ?? '(none)'}  (file: ${store.path})`);
  if (data.runState) p.out(`Last run: ${data.runState.state} at ${data.runState.lastRunAt ?? '?'}${data.runState.detail ? ` - ${data.runState.detail}` : ''}`);
  for (const r of regions) {
    p.out(`\n${r.region}  (written ${r.updatedAt})`);
    for (const m of [...r.models].sort((a, b) => a.modelId.localeCompare(b.modelId))) {
      p.out(`  ${m.modelName}  [${rollupModel(m.routes).rollup}]`);
      for (const route of m.routes) {
        const v = deriveRouteView(route);
        p.out(`      ${v.routeId.padEnd(52)} ${v.status}${v.reason ? `  (${v.reason})` : ''}`);
      }
    }
  }
  return true;
}

/** Runs `plan`, `run` or `show`. Returns the exit code. */
export async function runCli(command: string, io: Io): Promise<number> {
  const { args } = io;
  const p = printer(io, args.includes('--mask'));
  const store = createFileStore(flag(args, 'file') ?? io.env.MODEL_VERIFY_FILE ?? defaultResultsPath(io), { now: io.now });

  // Show what is saved without reading config: a damaged results file still prints its own error once.
  if (command === 'show') return printResults(store, p) ? 0 : 1;
  if (command !== 'plan' && command !== 'run') {
    io.err(`Unknown command "${command}". Use: plan | run | show | check | sync`);
    return 1;
  }

  const stored = store.getConfig();
  const config: BedrockModelsConfig = {
    regions: list(flag(args, 'regions')) ?? stored.regions,
    providers: list(flag(args, 'providers')) ?? stored.providers,
  };
  const discovery = await discover(config);
  p.know(discovery.identity);
  if (discovery.problem && discovery.models.length === 0) {
    p.err(`Discovery failed: ${discovery.problem}${discovery.problemDetail ? ` - ${discovery.problemDetail}` : ''}`);
    return 1;
  }
  const built = buildPlan({}, discovery, { now: io.now() });
  if (!built.ok) {
    p.err(`Cannot build a plan: ${built.reason}${built.reason === 'over-cap' ? ` (${built.requested} routes, cap ${built.cap}; narrow --providers or --regions)` : ''}`);
    return 1;
  }
  const { plan } = built;
  p.know(plan.identity);
  p.out(`Identity: account ${plan.identity.accountId}, role ${plan.identity.roleName ?? '(none)'}`);
  p.out(`Regions: ${plan.regions.join(', ')}   Providers: ${config.providers.join(', ')}`);
  p.out(`${plan.callCount} route(s), so ${plan.callCount} real model call(s):`);
  for (const r of plan.routes) p.out(`  ${r.region}  ${r.routeId}`);
  for (const note of plan.notes) p.out(`- ${note}`);
  if (command === 'plan') return 0;

  p.out('\nVerifying...');
  const result = await runVerification({ selection: {}, planHash: plan.planHash }, { store, now: () => io.now().getTime() });
  p.know(result.identity);
  p.out(`\nOutcome: ${result.outcome}  (${result.callsMade} call(s), ${result.notChecked} not checked)${result.detail ? `\n${result.detail}` : ''}\n`);
  printResults(store, p);
  return result.outcome === 'completed' ? 0 : 1;
}
