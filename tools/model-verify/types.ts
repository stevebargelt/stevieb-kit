// Shared contract for the Settings "Models" section: which Bedrock models the dashboard
// server's own AWS role can actually invoke, verified by a real 1-token test call.
//
// Routes (Express, server/bedrock-models-routes.ts):
//   GET  /api/bedrock-models          stored last-good facts + derived statuses + free discovery + current
//                                     consent plan. Read-only: never invokes a model. ?refresh=true re-runs
//                                     free discovery only.
//   PUT  /api/bedrock-models/config   body BedrockModelsConfig; validated regions/providers.
//   POST /api/bedrock-models/verify   body VerifyRequest; the only path that spends money. Requires the
//                                     server-issued planHash. 409 drift/busy, 400 over cap, 429 min interval.
//
// Persistence stores raw FACTS (ProbeRecord is outcome-class-free); user-facing ModelStatus is derived at
// read time so classification rules can change without re-probing. Only accountId and roleName identify the
// caller - never an STS session name or full ARN.

export interface CallerIdentity {
  accountId: string;
  /** Role name parsed from the assumed-role ARN; null when the caller is not an assumed role. */
  roleName: string | null;
}

export type RouteKind = 'profile' | 'on-demand';

/** Model lifecycle as reported by ListFoundationModels. */
export type ModelLifecycle = 'ACTIVE' | 'LEGACY' | string;

/** Raw result of one real test call. No classification lives here. */
export interface ProbeRecord {
  ok: boolean;
  /** SDK error name (e.g. AccessDeniedException); absent when ok. */
  errorName?: string;
  httpStatus?: number;
  /** Sanitised (account ids/ARNs/session names stripped), length-capped. */
  message?: string;
  /** Calls made for this route in the run, including retries. */
  attempts: number;
  /** ISO timestamp of the attempt. */
  timestamp: string;
}

/** Persisted fact per (model route, region), merged by mergeProbe: transient failures never supersede definitive ones. */
export interface RouteFact {
  modelId: string;
  modelName: string;
  provider: string;
  lifecycle: ModelLifecycle;
  kind: RouteKind;
  /** The exact id to invoke (inference profile id/ARN id or bare model id). */
  routeId: string;
  region: string;
  /** Whether discovery listed this route in the region. */
  listed: boolean;
  /** Last definitive probe (verified, denied, not enabled, not in region), if any. */
  lastDefinitive?: ProbeRecord;
  /** Most recent attempt of any kind; differs from lastDefinitive when the latest attempt was transient. */
  latestAttempt?: ProbeRecord;
  /** ISO time of the last successful call. */
  lastVerifiedAt?: string;
}

/** A model with no invokable route in a region still gets an entry so it is reported honestly. */
export interface ModelFact {
  modelId: string;
  modelName: string;
  provider: string;
  lifecycle: ModelLifecycle;
  region: string;
  routes: RouteFact[];
}

/** Everything stored for one (accountId, roleName, region). */
export interface StoredRegionFacts {
  identity: CallerIdentity;
  region: string;
  models: ModelFact[];
  /** ISO time these facts were last written. */
  updatedAt: string;
}

export interface BedrockModelsConfig {
  /** Regions to check; default is the server's resolved region (AWS_REGION, else us-east-1). */
  regions: string[];
  /** Provider allowlist for the candidate set; default ['Anthropic']. */
  providers: string[];
}

export type RunLevelState =
  | 'ok'
  | 'credentials-expired'
  | 'no-role-access'
  | 'cannot-list'
  | 'aborted'
  | 'never-run';

/** Run-level state, stored separately from route facts. */
export interface RunState {
  state: RunLevelState;
  /** ISO time of the last completed (or aborted) verification run. */
  lastRunAt?: string;
  /** ISO time credentials were last seen expired. */
  credentialsExpiredAt?: string;
  /** Routes left unchecked when a run aborted. */
  notChecked?: number;
  /** Short human reason for cannot-list / aborted. */
  detail?: string;
}

/** User-facing vocabulary, derived at read time from raw facts. Only 'verified usable' means a real call succeeded. */
export type ModelStatus =
  | 'verified usable'
  | 'not enabled for account'
  | 'access denied'
  | 'access denied, reason unclear'
  | 'not available in region'
  | 'no invokable route in this region'
  | 'throttled (retry)'
  | 'credentials expired'
  | 'could not be determined'
  | 'not checked';

export interface RouteView {
  routeId: string;
  kind: RouteKind;
  region: string;
  status: ModelStatus;
  /** Plain-language reason for statuses that benefit from one (e.g. an organisation-policy deny). */
  reason?: string;
  /** ISO time of the last successful call. */
  verifiedAt?: string;
  /** ISO time of the latest attempt when it differs from the status-defining probe. */
  latestAttemptAt?: string;
  /** Status of the latest attempt when it is transient and differs from `status`. */
  latestAttemptStatus?: ModelStatus;
}

export interface ModelView {
  modelId: string;
  modelName: string;
  provider: string;
  lifecycle: ModelLifecycle;
  region: string;
  /** 'usable via <exact route id>' listing every verified route, or a status string. */
  rollup: string;
  rollupStatus: ModelStatus;
  routes: RouteView[];
}

/** One route in the consent plan. */
export interface PlanRoute {
  modelId: string;
  modelName: string;
  provider: string;
  routeId: string;
  kind: RouteKind;
  region: string;
}

/** Server-authored consent plan: exactly what a verify run will call. */
export interface VerifyPlan {
  /** Deterministic hash over (identity, region set, sorted route ids, cap). POST must echo it. */
  planHash: string;
  identity: CallerIdentity;
  regions: string[];
  routes: PlanRoute[];
  /** Number of routes (one call each); retry headroom is stated in notes. */
  callCount: number;
  /** Hard server-side cap on total calls in a run, counting every retry attempt. */
  perRunCap: number;
  /** Dated worst-case cost ceiling in USD; an estimate, not a price table. */
  costCeilingUsd: number;
  costEstimateDate: string;
  notes: string[];
}

export interface VerifySelection {
  /** Route ids to verify, as `${region}:${routeId}`; omitted/empty means the whole candidate set. */
  routeKeys?: string[];
}

export interface VerifyRequest {
  selection: VerifySelection;
  planHash: string;
}

/** Why free discovery could not produce a candidate list. */
export type DiscoveryProblem = 'credentials-expired' | 'no-role-access' | 'cannot-list' | null;

export interface DiscoveryResult {
  identity: CallerIdentity | null;
  regions: string[];
  /** Candidate models/routes found by free read-only discovery, per region. */
  models: ModelFact[];
  problem: DiscoveryProblem;
  problemDetail?: string;
  /** ISO time of this discovery. */
  discoveredAt: string;
}

/** GET /api/bedrock-models */
export interface BedrockModelsResponse {
  config: BedrockModelsConfig;
  /** Current caller identity from STS, or null when it could not be determined. */
  identity: CallerIdentity | null;
  /** Identity the stored results belong to; may differ from `identity`. */
  storedIdentity: CallerIdentity | null;
  /** True when stored results belong to a different identity than the current one. */
  storedIdentityIsStale: boolean;
  /** Last-good results with statuses derived at read time. */
  models: ModelView[];
  /** ISO time the shown results were last written. */
  resultsAt: string | null;
  runState: RunState;
  discovery: { problem: DiscoveryProblem; problemDetail?: string; discoveredAt: string | null };
  /** Current consent plan for the default selection; null when none can be built. */
  plan: VerifyPlan | null;
  /** Set when the plan was refused (e.g. over the per-run cap). */
  planRefusal?: { reason: 'over-cap'; requested: number; cap: number };
}

/** POST /api/bedrock-models/verify (200). Credential failure is a run-level state, never an empty list. */
export interface VerifyResponse extends BedrockModelsResponse {
  run: {
    startedAt: string;
    finishedAt: string;
    callsMade: number;
    notChecked: number;
    coalesced: boolean;
  };
}

/** Error bodies: 409 drift/busy (drift carries the new plan), 400 over-cap, 429 min-interval. */
export interface VerifyErrorResponse {
  error: 'plan-drift' | 'busy' | 'over-cap' | 'min-interval' | 'bad-request';
  message: string;
  plan?: VerifyPlan;
  requested?: number;
  cap?: number;
  retryAfterSeconds?: number;
}
