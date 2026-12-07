// The only spending code for the Settings "Models" verification.
//
// runVerification makes ONE real, minimal Bedrock Converse call per planned route (1 output token, one
// trivial text block, nothing else) and folds the raw outcome into the store. Guard rails, all enforced here:
//   - the caller must echo a server-issued plan hash; the plan is recomputed from fresh free discovery and a
//     mismatch is a drift error (nothing is called);
//   - one run in flight process-wide: an identical request coalesces onto it, a different one is "busy";
//     a minimum interval separates COMPLETED runs;
//   - a hard cap counts EVERY attempt including retries; SDK retries are off (maxAttempts 1) so the app owns
//     bounded backoff, and a retry is only allowed while every route still keeps its first attempt;
//   - a credential-class error aborts the rest of the run instead of fanning out identical failures, and a
//     failed/aborted run can only fold into stored facts through mergeProbe (never erases good results).
// Classification is NOT done at write time: raw facts (error name, status, sanitised message) are stored.
import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import { isCredentialError, isNoRoleAccess } from './classify.js';
import { sanitiseMessage } from './sanitise.js';
import {
  buildPlan,
  discover,
  NO_ROLE_ACCESS_DETAIL,
  PER_RUN_CAP,
  type BuildPlanResult,
} from './discovery.js';
import { createFileStore, type Store } from './store.js';
import type {
  CallerIdentity,
  DiscoveryResult,
  PlanRoute,
  ProbeRecord,
  RunState,
  VerifyPlan,
  VerifySelection,
} from './types.js';

/** Minimum gap between the end of one completed run and the start of the next. */
export const MIN_INTERVAL_MS = 30_000;
export const INITIAL_CONCURRENCY = 3;
/** First call plus at most two throttling retries per route. */
export const MAX_ATTEMPTS_PER_ROUTE = 3;
export const BACKOFF_BASE_MS = 500;
export const BACKOFF_MAX_MS = 8_000;
export const CALL_TIMEOUT_MS = 20_000;
const MAX_SELECTION_KEYS = 500;

/** The entire test prompt. Kept as a constant so the request shape is a single reviewable place. */
const PROBE_TEXT = 'Hi';
const PROBE_MAX_TOKENS = 1;

export class InvalidVerifyRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidVerifyRequestError';
  }
}

/** -> 409. The plan changed since the operator consented; `plan` is the fresh plan when one can be built. */
export class PlanDriftError extends Error {
  constructor(
    message: string,
    readonly plan?: VerifyPlan,
  ) {
    super(message);
    this.name = 'PlanDriftError';
  }
}

/** -> 409. A different verification is already running. */
export class VerifyBusyError extends Error {
  constructor() {
    super('A verification run is already in progress; wait for it to finish.');
    this.name = 'VerifyBusyError';
  }
}

/** -> 429. */
export class MinIntervalError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super(`A verification run finished recently; retry in ${retryAfterSeconds}s.`);
    this.name = 'MinIntervalError';
  }
}

/** -> 400. Refused, never truncated. */
export class OverCapError extends Error {
  constructor(
    readonly requested: number,
    readonly cap: number,
  ) {
    super(`Selection has ${requested} routes, over the per-run cap of ${cap}.`);
    this.name = 'OverCapError';
  }
}

export type VerifyOutcome = 'completed' | 'credentials-expired' | 'no-role-access' | 'cannot-list' | 'aborted';

export interface VerificationRunResult {
  outcome: VerifyOutcome;
  startedAt: string;
  finishedAt: string;
  /** Converse calls actually sent, including retries. */
  callsMade: number;
  /** Planned routes that got no result because the run aborted. */
  notChecked: number;
  /** True when this caller joined an identical in-flight run instead of starting one. */
  coalesced: boolean;
  identity: CallerIdentity | null;
  plan: VerifyPlan | null;
  runState: RunState | null;
  detail?: string;
}

export interface VerifyDeps {
  store?: Store;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
}

interface InFlight {
  planHash: string;
  promise: Promise<VerificationRunResult>;
}

let inFlight: InFlight | null = null;
let lastCompletedAt: number | null = null;

/** Test hook: process-wide guard state is module-level by design (one run per server process). */
export function __resetVerifyStateForTests(): void {
  inFlight = null;
  lastCompletedAt = null;
}

let defaultStore: Store | undefined;
const storeOf = (deps: VerifyDeps): Store => deps.store ?? (defaultStore ??= createFileStore());

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function errorName(err: unknown): string {
  const n = (err as { name?: unknown } | null)?.name;
  return typeof n === 'string' && n ? n : 'Error';
}

function httpStatusOf(err: unknown): number | undefined {
  const s = (err as { $metadata?: { httpStatusCode?: unknown } } | null)?.$metadata?.httpStatusCode;
  return typeof s === 'number' ? s : undefined;
}

function isThrottle(err: unknown): boolean {
  const n = errorName(err);
  return (
    n === 'ThrottlingException' ||
    n === 'Throttling' ||
    n === 'TooManyRequestsException' ||
    n === 'RequestLimitExceeded' ||
    httpStatusOf(err) === 429
  );
}

function validateRequest(selection: VerifySelection, planHash: string): void {
  if (typeof planHash !== 'string' || planHash.length === 0 || planHash.length > 128) {
    throw new InvalidVerifyRequestError('planHash is required');
  }
  const keys = selection?.routeKeys;
  if (keys !== undefined) {
    if (!Array.isArray(keys) || keys.length > MAX_SELECTION_KEYS || keys.some((k) => typeof k !== 'string')) {
      throw new InvalidVerifyRequestError('selection.routeKeys must be an array of strings');
    }
  }
}

/**
 * Runs one verification. Throws InvalidVerifyRequestError / VerifyBusyError / MinIntervalError synchronously
 * (as a rejection) before any I/O, and PlanDriftError / OverCapError after fresh free discovery.
 */
export function runVerification(
  req: { selection: VerifySelection; planHash: string },
  deps: VerifyDeps = {},
): Promise<VerificationRunResult> {
  try {
    validateRequest(req.selection ?? {}, req.planHash);
  } catch (err) {
    return Promise.reject(err);
  }
  const nowMs = (deps.now ?? Date.now)();

  if (inFlight) {
    if (inFlight.planHash === req.planHash) {
      return inFlight.promise.then((r) => ({ ...r, coalesced: true }));
    }
    return Promise.reject(new VerifyBusyError());
  }
  if (lastCompletedAt !== null && nowMs - lastCompletedAt < MIN_INTERVAL_MS) {
    return Promise.reject(new MinIntervalError(Math.ceil((MIN_INTERVAL_MS - (nowMs - lastCompletedAt)) / 1000)));
  }

  // Registered before any await so a concurrent identical request is guaranteed to see it.
  const promise = execute(req.selection ?? {}, req.planHash, deps);
  const entry: InFlight = { planHash: req.planHash, promise };
  inFlight = entry;
  const release = () => {
    if (inFlight === entry) inFlight = null;
  };
  promise.then(release, release);
  return promise;
}

function failedBeforeSpending(
  outcome: VerifyOutcome,
  startedAt: string,
  identity: CallerIdentity | null,
  detail: string,
  deps: VerifyDeps,
  plan: VerifyPlan | null = null,
): VerificationRunResult {
  // Run-level state only: route facts are never touched, so good results stay exactly as they were.
  const runState = storeOf(deps).recordRunOutcome(
    {
      state:
        outcome === 'credentials-expired' || outcome === 'no-role-access' || outcome === 'cannot-list'
          ? outcome
          : 'aborted',
      detail: sanitiseMessage(detail, 200),
    },
  );
  return {
    outcome,
    startedAt,
    finishedAt: new Date().toISOString(),
    callsMade: 0,
    notChecked: plan?.callCount ?? 0,
    coalesced: false,
    identity,
    plan,
    runState,
    detail: runState.detail,
  };
}

function planOrThrow(result: BuildPlanResult, discovery: DiscoveryResult): VerifyPlan {
  if (result.ok) return result.plan;
  if (result.reason === 'over-cap') throw new OverCapError(result.requested, result.cap);
  if (result.reason === 'unknown-routes') {
    const fresh = buildPlan({}, discovery);
    throw new PlanDriftError(
      `Selected routes are no longer available: ${result.unknown.slice(0, 5).join(', ')}`,
      fresh.ok ? fresh.plan : undefined,
    );
  }
  if (result.reason === 'no-routes') throw new InvalidVerifyRequestError('No routes to verify for this selection.');
  throw new InvalidVerifyRequestError('Caller identity could not be determined.');
}

async function execute(selection: VerifySelection, planHash: string, deps: VerifyDeps): Promise<VerificationRunResult> {
  const startedAt = new Date().toISOString();
  const config = storeOf(deps).getConfig();

  // Free discovery doubles as the STS preflight: no identity means no model call is ever attempted.
  const discovery = await discover(config);
  if (discovery.problem === 'credentials-expired') {
    return failedBeforeSpending('credentials-expired', startedAt, discovery.identity, discovery.problemDetail ?? 'credentials expired', deps);
  }
  if (discovery.problem === 'no-role-access') {
    return failedBeforeSpending('no-role-access', startedAt, discovery.identity, discovery.problemDetail ?? NO_ROLE_ACCESS_DETAIL, deps);
  }
  if (!discovery.identity) {
    return failedBeforeSpending('aborted', startedAt, null, discovery.problemDetail ?? 'caller identity unavailable', deps);
  }
  if (discovery.problem === 'cannot-list' && discovery.models.length === 0) {
    return failedBeforeSpending('cannot-list', startedAt, discovery.identity, discovery.problemDetail ?? 'cannot list models', deps);
  }

  const plan = planOrThrow(buildPlan(selection, discovery), discovery);
  if (plan.planHash !== planHash) {
    throw new PlanDriftError('The plan changed since it was shown; review the new plan before confirming.', plan);
  }

  const result = await spend(plan, discovery, discovery.identity, startedAt, deps);
  if (result.callsMade > 0) lastCompletedAt = (deps.now ?? Date.now)();
  return result;
}

interface RouteJob {
  route: PlanRoute;
  lifecycle: string;
}

async function spend(
  plan: VerifyPlan,
  discovery: DiscoveryResult,
  identity: CallerIdentity,
  startedAt: string,
  deps: VerifyDeps,
): Promise<VerificationRunResult> {
  const sleep = deps.sleep ?? defaultSleep;
  const random = deps.random ?? Math.random;
  const cap = Math.min(plan.perRunCap, PER_RUN_CAP);

  const clients = new Map<string, BedrockRuntimeClient>();
  const clientFor = (region: string) => {
    let c = clients.get(region);
    if (!c) {
      c = new BedrockRuntimeClient({ region, maxAttempts: 1 });
      clients.set(region, c);
    }
    return c;
  };

  const lifecycleOf = new Map(discovery.models.map((m) => [`${m.region}:${m.modelId}`, m.lifecycle]));
  const queue: RouteJob[] = plan.routes.map((route) => ({
    route,
    lifecycle: lifecycleOf.get(`${route.region}:${route.modelId}`) ?? 'UNKNOWN',
  }));
  let callsMade = 0;
  let pendingFirst = queue.length;
  let aborted = false;
  let credentialAborted = false;
  let noRoleAccess = false;
  let persistError: unknown = null;
  let limit = INITIAL_CONCURRENCY;
  let active = 0;
  let completed = 0;

  // Reserves one attempt against the hard cap. A retry may only use headroom that is not needed for the
  // first attempt of a route that has not started yet.
  const reserve = (isRetry: boolean): boolean => {
    const reservedForFirsts = isRetry ? pendingFirst : 0;
    if (callsMade + reservedForFirsts >= cap) return false;
    callsMade++;
    return true;
  };

  const converse = async (client: BedrockRuntimeClient, routeId: string): Promise<void> => {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, CALL_TIMEOUT_MS);
    try {
      await client.send(
        new ConverseCommand({
          modelId: routeId,
          messages: [{ role: 'user', content: [{ text: PROBE_TEXT }] }],
          inferenceConfig: { maxTokens: PROBE_MAX_TOKENS },
        }),
        { abortSignal: controller.signal },
      );
    } catch (err) {
      if (timedOut) {
        throw Object.assign(new Error(`no response within ${CALL_TIMEOUT_MS / 1000}s`), { name: 'TimeoutError' });
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  };

  const probeRoute = async (job: RouteJob): Promise<ProbeRecord | null> => {
    const client = clientFor(job.route.region);
    let attempts = 0;
    let last: ProbeRecord | null = null;
    pendingFirst--;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS_PER_ROUTE; attempt++) {
      if (!reserve(attempt > 1)) break;
      attempts++;
      try {
        await converse(client, job.route.routeId);
        return { ok: true, attempts, timestamp: new Date().toISOString() };
      } catch (err) {
        const message = (err as { message?: unknown } | null)?.message;
        last = {
          ok: false,
          errorName: errorName(err),
          httpStatus: httpStatusOf(err),
          message: sanitiseMessage(typeof message === 'string' ? message : String(err)),
          attempts,
          timestamp: new Date().toISOString(),
        };
        if (isCredentialError(err)) {
          aborted = true;
          credentialAborted = true;
          noRoleAccess = isNoRoleAccess(err);
          return last;
        }
        if (!isThrottle(err)) return last;
        limit = Math.max(1, limit - 1);
        if (attempt === MAX_ATTEMPTS_PER_ROUTE || aborted) break;
        const delay = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (attempt - 1)) * (0.5 + random() / 2);
        await sleep(delay);
        if (aborted) break;
      }
    }
    return last && { ...last, attempts };
  };

  await new Promise<void>((resolve) => {
    const pump = () => {
      while (!aborted && active < limit && queue.length > 0) {
        const job = queue.shift()!;
        active++;
        probeRoute(job)
          .then((probe) => {
            if (probe) {
              storeOf(deps).recordProbeResults(
                identity,
                job.route.region,
                [
                  {
                    modelId: job.route.modelId,
                    modelName: job.route.modelName,
                    provider: job.route.provider,
                    lifecycle: job.lifecycle,
                    kind: job.route.kind,
                    routeId: job.route.routeId,
                    probe,
                  },
                ],
              );
              completed++;
            }
          })
          .catch((err) => {
            // A local persistence failure stops further spending rather than calling models blind.
            aborted = true;
            persistError = err;
          })
          .finally(() => {
            active--;
            pump();
          });
      }
      if (active === 0 && (aborted || queue.length === 0)) resolve();
    };
    pump();
  });

  if (persistError) throw persistError;

  const notChecked = plan.routes.length - completed;
  const outcome: VerifyOutcome = credentialAborted ? (noRoleAccess ? 'no-role-access' : 'credentials-expired') : 'completed';
  const runState = storeOf(deps).recordRunOutcome(
    noRoleAccess
      ? { state: 'no-role-access', notChecked, detail: `${notChecked} route(s) not checked. ${NO_ROLE_ACCESS_DETAIL}` }
      : credentialAborted
      ? { state: 'credentials-expired', notChecked, detail: `${notChecked} route(s) not checked after credentials expired` }
      : { state: 'ok', notChecked: 0 },
  );
  return {
    outcome,
    startedAt,
    finishedAt: new Date().toISOString(),
    callsMade,
    notChecked,
    coalesced: false,
    identity,
    plan,
    runState,
  };
}
