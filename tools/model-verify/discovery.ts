// Free, read-only Bedrock discovery plus consent-plan construction.
//
// Only control-plane List* calls and STS GetCallerIdentity happen here; nothing in this module can invoke a
// model (it does not import the runtime client). Routes come from ListInferenceProfiles (SYSTEM_DEFINED) and
// ListFoundationModels - never from string-prefixing model ids, because `global.` vs `us.` availability
// differs per model and per account.
import { createHash } from 'crypto';
import {
  BedrockClient,
  ListFoundationModelsCommand,
  ListInferenceProfilesCommand,
} from '@aws-sdk/client-bedrock';
import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import { isNoRoleAccess } from './classify.js';
import { sanitiseMessage } from './sanitise.js';
import type {
  BedrockModelsConfig,
  CallerIdentity,
  DiscoveryProblem,
  DiscoveryResult,
  ModelFact,
  PlanRoute,
  RouteFact,
  VerifyPlan,
  VerifySelection,
} from './types.js';

/** Hard server-side cap on calls in one verification run (counts every attempt, including retries). */
export const PER_RUN_CAP = 50;
export const DEFAULT_PROVIDERS = ['Anthropic'];
const FALLBACK_REGION = 'us-east-1';
const MAX_PROFILE_PAGES = 50;

// Cost ceiling basis. These are deliberately rounded-UP assumptions for the most expensive current text model,
// not a price table and not a quote; review against current Bedrock list prices when changing the date.
export const COST_ESTIMATE_DATE = '2026-11-12';
export const COST_INPUT_TOKENS_CEILING = 50;
export const COST_INPUT_USD_PER_MTOK = 30;
export const COST_OUTPUT_USD_PER_MTOK = 150;
const COST_OUTPUT_TOKENS = 1;

export function resolveDefaultRegion(): string {
  return process.env.AWS_REGION || FALLBACK_REGION;
}

export function routeKey(region: string, routeId: string): string {
  return `${region}:${routeId}`;
}

function errName(err: unknown): string {
  return (err as { name?: string } | null)?.name ?? 'Error';
}

function errMessage(err: unknown): string {
  const m = (err as { message?: string } | null)?.message;
  return typeof m === 'string' ? m : String(err);
}

const CREDENTIAL_ERROR_NAMES = new Set([
  'ExpiredToken',
  'ExpiredTokenException',
  'UnrecognizedClientException',
  'InvalidClientTokenId',
  'InvalidSignatureException',
  'SignatureDoesNotMatch',
  'AuthFailure',
  'CredentialsProviderError',
  'TokenProviderError',
]);

/** Expired/missing/invalid credentials. AccessDenied is deliberately NOT here: that is a permission answer. */
export function isCredentialFailure(err: unknown): boolean {
  if (CREDENTIAL_ERROR_NAMES.has(errName(err))) return true;
  return /security token.*(expired|invalid)|token.*expired|expired.*token|sso.*(expired|login)|could not load credentials/i.test(
    errMessage(err),
  );
}

function isAccessDenied(err: unknown): boolean {
  return /^AccessDenied/.test(errName(err)) || (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode === 403;
}

export const NO_ROLE_ACCESS_DETAIL =
  'AWS refused this role: your login has no access to it. Logging in again will not fix this; check which AWS profile and role the dashboard server runs as.';

/** Name plus the message through the shared sanitiser (ARNs, session names, emails, account ids), capped at 200. */
function describeError(err: unknown): string {
  return `${errName(err)}: ${sanitiseMessage(errMessage(err), 200)}`;
}

/** Account id and role name only; the assumed-role session name (may be an email) is dropped. */
export function parseCallerIdentity(account: string, arn: string): CallerIdentity {
  const m = /^arn:[^:]*:sts::\d+:assumed-role\/([^/]+)\/.+$/.exec(arn);
  return { accountId: account, roleName: m ? m[1] : null };
}

/** STS GetCallerIdentity via the default credential chain. Throws the SDK error on failure. */
export async function getCallerIdentity(): Promise<CallerIdentity> {
  const sts = new STSClient({ region: resolveDefaultRegion() });
  const out = await sts.send(new GetCallerIdentityCommand({}));
  if (!out.Account || !out.Arn) throw new Error('STS GetCallerIdentity returned no account/ARN');
  return parseCallerIdentity(out.Account, out.Arn);
}

/** Model id at the end of a foundation-model ARN (ids may contain ':' and '.'). */
function modelIdFromArn(arn: string | undefined): string | null {
  if (!arn) return null;
  const marker = 'foundation-model/';
  const i = arn.indexOf(marker);
  return i >= 0 ? arn.slice(i + marker.length) : null;
}

export interface DiscoveryOptions {
  includeLegacy?: boolean;
}

interface RegionDiscovery {
  models: ModelFact[];
}

async function listAllSystemProfiles(client: BedrockClient) {
  const profiles = [];
  let nextToken: string | undefined;
  for (let page = 0; page < MAX_PROFILE_PAGES; page++) {
    const out = await client.send(
      new ListInferenceProfilesCommand({ typeEquals: 'SYSTEM_DEFINED', nextToken }),
    );
    profiles.push(...(out.inferenceProfileSummaries ?? []));
    nextToken = out.nextToken;
    if (!nextToken) break;
  }
  return profiles;
}

async function discoverRegion(
  region: string,
  providers: Set<string>,
  opts: DiscoveryOptions,
): Promise<RegionDiscovery> {
  const client = new BedrockClient({ region });
  const [foundation, profiles] = await Promise.all([
    client.send(new ListFoundationModelsCommand({ byOutputModality: 'TEXT' })),
    listAllSystemProfiles(client),
  ]);

  const models: ModelFact[] = [];
  for (const m of foundation.modelSummaries ?? []) {
    if (!m.modelId) continue;
    const provider = m.providerName ?? '';
    if (!providers.has(provider.toLowerCase())) continue;
    const lifecycle = m.modelLifecycle?.status ?? 'UNKNOWN';
    if (lifecycle === 'LEGACY' && !opts.includeLegacy) continue;
    const modelName = m.modelName ?? m.modelId;

    const routes: RouteFact[] = [];
    const base = { modelId: m.modelId, modelName, provider, lifecycle, region, listed: true };
    for (const p of profiles) {
      if (!p.inferenceProfileId) continue;
      if (p.status && p.status !== 'ACTIVE') continue;
      if (!(p.models ?? []).some(pm => modelIdFromArn(pm.modelArn) === m.modelId)) continue;
      routes.push({ ...base, kind: 'profile', routeId: p.inferenceProfileId });
    }
    if ((m.inferenceTypesSupported ?? []).includes('ON_DEMAND')) {
      routes.push({ ...base, kind: 'on-demand', routeId: m.modelId });
    }
    routes.sort((a, b) => a.routeId.localeCompare(b.routeId));
    models.push({ modelId: m.modelId, modelName, provider, lifecycle, region, routes });
  }
  models.sort((a, b) => a.modelId.localeCompare(b.modelId));
  return { models };
}

/**
 * Free discovery. A credential failure or listing denial is reported as a `problem`, never as an empty
 * list. Regions that listed successfully still contribute models when another region failed.
 */
export async function discover(
  config: BedrockModelsConfig,
  opts: DiscoveryOptions = {},
): Promise<DiscoveryResult> {
  const regions = [...new Set(config.regions.length ? config.regions : [resolveDefaultRegion()])];
  const providers = new Set(
    (config.providers.length ? config.providers : DEFAULT_PROVIDERS).map(p => p.toLowerCase()),
  );
  const discoveredAt = new Date().toISOString();
  const result = (
    identity: CallerIdentity | null,
    models: ModelFact[],
    problem: DiscoveryProblem,
    problemDetail?: string,
  ): DiscoveryResult => ({ identity, regions, models, problem, problemDetail, discoveredAt });

  let identity: CallerIdentity;
  try {
    identity = await getCallerIdentity();
  } catch (err) {
    if (isNoRoleAccess(err)) return result(null, [], 'no-role-access', NO_ROLE_ACCESS_DETAIL);
    if (isCredentialFailure(err)) return result(null, [], 'credentials-expired', describeError(err));
    return result(null, [], 'cannot-list', `Could not determine caller identity - ${describeError(err)}`);
  }

  const settled = await Promise.all(
    regions.map(async region => {
      try {
        return { region, ok: true as const, ...(await discoverRegion(region, providers, opts)) };
      } catch (err) {
        return { region, ok: false as const, err };
      }
    }),
  );

  const noAccess = settled.find(s => !s.ok && isNoRoleAccess(s.err));
  if (noAccess) return result(identity, [], 'no-role-access', NO_ROLE_ACCESS_DETAIL);

  const credFail = settled.find(s => !s.ok && isCredentialFailure(s.err));
  if (credFail && !credFail.ok) {
    return result(identity, [], 'credentials-expired', describeError(credFail.err));
  }

  const models: ModelFact[] = [];
  const failures: string[] = [];
  for (const s of settled) {
    if (s.ok) models.push(...s.models);
    else {
      const kind = isAccessDenied(s.err) ? 'listing denied' : 'listing failed';
      failures.push(`${s.region}: ${kind} - ${describeError(s.err)}`);
    }
  }
  models.sort((a, b) => a.region.localeCompare(b.region) || a.modelId.localeCompare(b.modelId));
  return failures.length
    ? result(identity, models, 'cannot-list', failures.join('; '))
    : result(identity, models, null);
}

export type BuildPlanResult =
  | { ok: true; plan: VerifyPlan }
  | { ok: false; reason: 'over-cap'; requested: number; cap: number }
  | { ok: false; reason: 'no-identity' }
  | { ok: false; reason: 'no-routes' }
  | { ok: false; reason: 'unknown-routes'; unknown: string[] };

export interface BuildPlanOptions {
  cap?: number;
  now?: Date;
}

function costCeilingUsd(callCount: number): number {
  const perCall =
    (COST_INPUT_TOKENS_CEILING * COST_INPUT_USD_PER_MTOK + COST_OUTPUT_TOKENS * COST_OUTPUT_USD_PER_MTOK) /
    1_000_000;
  return Math.round(perCall * callCount * 1e6) / 1e6;
}

function hashPlan(identity: CallerIdentity, regions: string[], keys: string[], cap: number): string {
  const payload = JSON.stringify({
    accountId: identity.accountId,
    roleName: identity.roleName,
    regions,
    routes: keys,
    cap,
  });
  return createHash('sha256').update(payload).digest('hex');
}

/**
 * Server-authored consent plan for a selection against a discovery result. Over-cap selections are
 * refused with the count, never truncated; route keys outside the candidate set are refused, not dropped.
 */
export function buildPlan(
  selection: VerifySelection,
  discovery: DiscoveryResult,
  opts: BuildPlanOptions = {},
): BuildPlanResult {
  const cap = opts.cap ?? PER_RUN_CAP;
  const identity = discovery.identity;
  if (!identity) return { ok: false, reason: 'no-identity' };

  const candidates = new Map<string, PlanRoute>();
  for (const model of discovery.models) {
    for (const r of model.routes) {
      const key = routeKey(r.region, r.routeId);
      if (candidates.has(key)) continue;
      candidates.set(key, {
        modelId: r.modelId,
        modelName: r.modelName,
        provider: r.provider,
        routeId: r.routeId,
        kind: r.kind,
        region: r.region,
      });
    }
  }

  const requestedKeys = [...new Set(selection.routeKeys ?? [])];
  let keys: string[];
  if (requestedKeys.length === 0) {
    keys = [...candidates.keys()];
  } else {
    const unknown = requestedKeys.filter(k => !candidates.has(k));
    if (unknown.length) return { ok: false, reason: 'unknown-routes', unknown };
    keys = requestedKeys;
  }
  keys.sort();

  if (keys.length === 0) return { ok: false, reason: 'no-routes' };
  if (keys.length > cap) return { ok: false, reason: 'over-cap', requested: keys.length, cap };

  const routes = keys.map(k => candidates.get(k)!);
  const regions = [...new Set(discovery.regions)].sort();
  const callCount = routes.length;
  const role = identity.roleName ?? 'a non-role principal';
  const planDate = (opts.now ?? new Date()).toISOString().slice(0, 10);
  const plan: VerifyPlan = {
    planHash: hashPlan(identity, regions, keys, cap),
    identity,
    regions,
    routes,
    callCount,
    perRunCap: cap,
    costCeilingUsd: costCeilingUsd(callCount),
    costEstimateDate: COST_ESTIMATE_DATE,
    notes: [
      `Makes ${callCount} real Bedrock Converse call(s), one per route listed, each a 1-token text request (max output 1 token), as ${role} in account ${identity.accountId}.`,
      `A throttled call may be retried with backoff, but every attempt counts toward a hard cap of ${cap} calls per run.`,
      `Cost ceiling is an estimate dated ${COST_ESTIMATE_DATE} (up to ${COST_INPUT_TOKENS_CEILING} input tokens at an assumed $${COST_INPUT_USD_PER_MTOK}/M plus ${COST_OUTPUT_TOKENS} output token at an assumed $${COST_OUTPUT_USD_PER_MTOK}/M, per call), not a quote. Failed or throttled calls are generally not billed.`,
      'These calls appear in Bedrock usage logs and invocation logging under the server role, and are not filtered out of the existing Bedrock usage views.',
      `Plan computed ${planDate}.`,
    ],
  };
  return { ok: true, plan };
}
