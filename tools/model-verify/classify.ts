// Pure classification and merge logic for the Settings "Models" verification.
// No AWS SDK imports and no I/O: raw probe facts go in, user-facing statuses come out at read time.
// Only a successful real call (ProbeRecord.ok) earns 'verified usable'. An unrecognised error is
// always 'could not be determined' - never defaulted to 'not enabled' or 'denied'.

import type {
  ModelStatus,
  ProbeRecord,
  RouteFact,
  RouteView,
} from './types.js';

export type ProbeState = Pick<RouteFact, 'lastDefinitive' | 'latestAttempt' | 'lastVerifiedAt'>;

const CREDENTIAL_ERROR_NAMES = new Set([
  'ExpiredToken',
  'ExpiredTokenException',
  'UnrecognizedClientException',
  'InvalidClientTokenId',
  'InvalidSignatureException',
  'SignatureDoesNotMatch',
  'InvalidAccessKeyId',
  'AuthFailure',
  'TokenRefreshRequired',
  'CredentialsProviderError',
  'TokenProviderError',
]);

const CREDENTIAL_MESSAGE =
  /security token[^.]*\b(expired|invalid)\b|token (has )?expired|expired token|sso (session|token)[^.]*expired|could not load credentials|credentials?[^.]*\bexpired\b/i;

const THROTTLE_NAMES = new Set([
  'ThrottlingException',
  'Throttling',
  'TooManyRequestsException',
  'RequestLimitExceeded',
  'ServiceQuotaExceededException',
]);

const ACCESS_DENIED_NAMES = new Set(['AccessDeniedException', 'AccessDenied']);

const INVALID_IDENTIFIER =
  /model (identifier|id)\b[^.]{0,60}\binvalid\b|invalid model[ -]?(identifier|id)|could not resolve the foundation model/i;
const LEGACY_LOCKOUT = /marked by provider as legacy/i;

const EXPLICIT_DENY =
  /explicit deny|service control polic|\bscp\b|permissions? boundary|no (identity|resource)-based policy allows/i;
const NOT_ENABLED =
  /model access|access to the model|not (been )?(granted|enabled|subscribed)|don'?t have access|subscription|marketplace|use[- ]case|agreement|not subscribed/i;
const IAM_ACTION = /not authorized to perform|is not authorized|\b[a-z0-9-]+:[A-Z][A-Za-z]+\b/;

interface ErrorShape {
  name: string;
  message: string;
  httpStatus?: number;
}

function shapeOf(err: unknown): ErrorShape {
  if (err && typeof err === 'object') {
    const e = err as Record<string, unknown>;
    const meta = e.$metadata as { httpStatusCode?: unknown } | undefined;
    const name = typeof e.name === 'string' ? e.name : typeof e.Code === 'string' ? e.Code : '';
    const message = typeof e.message === 'string' ? e.message : '';
    const httpStatus = typeof meta?.httpStatusCode === 'number' ? meta.httpStatusCode : undefined;
    return { name, message, httpStatus };
  }
  return { name: '', message: typeof err === 'string' ? err : '' };
}

function isCredentialShape({ name, message }: ErrorShape): boolean {
  return CREDENTIAL_ERROR_NAMES.has(name) || CREDENTIAL_MESSAGE.test(message);
}

const SCP_DENY = /explicit deny in a service control polic/i;
const SCP_DENY_REASON =
  'Blocked by an organisation policy (a service control policy) that this role\'s own permissions cannot override. Ask whoever administers the AWS organisation.';

const NO_ROLE_ACCESS_NAMES = new Set(['ForbiddenException', 'UnauthorizedException']);
const NO_ROLE_ACCESS_MESSAGE = /\b(ForbiddenException|UnauthorizedException)\b|\bno access\b/i;
const EXPIRY_MESSAGE = /expired/i;

/**
 * The SSO login is valid but the profile's role/account is not assigned to it (GetRoleCredentials refused).
 * Re-login cannot fix this, so it must not read as expiry; genuine expiry wording always wins.
 */
export function isNoRoleAccess(err: unknown): boolean {
  const { name, message } = shapeOf(err);
  if (EXPIRY_MESSAGE.test(message)) return false;
  if (NO_ROLE_ACCESS_NAMES.has(name)) return true;
  return CREDENTIAL_ERROR_NAMES.has(name) && NO_ROLE_ACCESS_MESSAGE.test(message);
}

/** True for expired/invalid-credential class errors; a run aborts on the first one instead of fanning out. */
export function isCredentialError(err: unknown): boolean {
  return isCredentialShape(shapeOf(err));
}

/** Derives the user-facing status of one probe. Only `ok` yields 'verified usable'. */
export function classifyProbe(probe: ProbeRecord): ModelStatus {
  if (probe.ok) return 'verified usable';

  const shape: ErrorShape = {
    name: probe.errorName ?? '',
    message: probe.message ?? '',
    httpStatus: probe.httpStatus,
  };
  const { name, message, httpStatus } = shape;

  if (isCredentialShape(shape)) return 'credentials expired';
  if (THROTTLE_NAMES.has(name) || httpStatus === 429) return 'throttled (retry)';

  if (ACCESS_DENIED_NAMES.has(name)) {
    if (EXPLICIT_DENY.test(message)) return 'access denied';
    if (NOT_ENABLED.test(message)) return 'not enabled for account';
    if (IAM_ACTION.test(message)) return 'access denied';
    return 'access denied, reason unclear';
  }

  if (name === 'ValidationException') {
    // Any other validation failure is a request-shape problem, never evidence of denial.
    return INVALID_IDENTIFIER.test(message) ? 'not available in region' : 'could not be determined';
  }

  if (name === 'ResourceNotFoundException') {
    // A provider-legacy lockout is not a region problem; do not claim one.
    return LEGACY_LOCKOUT.test(message) ? 'could not be determined' : 'not available in region';
  }

  // Timeouts, aborts, 5xx service errors and anything unrecognised.
  return 'could not be determined';
}

/** Outcomes that reflect the real state of the route; everything else is a transient attempt result. */
const DEFINITIVE: ReadonlySet<ModelStatus> = new Set<ModelStatus>([
  'verified usable',
  'access denied',
  'access denied, reason unclear',
  'not enabled for account',
  'not available in region',
]);

export function isDefinitiveStatus(status: ModelStatus): boolean {
  return DEFINITIVE.has(status);
}

function compact(state: ProbeState): ProbeState {
  const out: ProbeState = {};
  if (state.lastDefinitive) out.lastDefinitive = state.lastDefinitive;
  if (state.latestAttempt) out.latestAttempt = state.latestAttempt;
  if (state.lastVerifiedAt) out.lastVerifiedAt = state.lastVerifiedAt;
  return out;
}

/**
 * Folds a new probe into a route's stored state. A transient outcome (throttled, credentials,
 * undetermined) never supersedes a prior definitive one; it is kept as latestAttempt. A definitive
 * outcome supersedes, and a definitive failure clears lastVerifiedAt so a stale success is not shown.
 */
export function mergeProbe(prev: ProbeState | undefined, next: ProbeRecord): ProbeState {
  if (isDefinitiveStatus(classifyProbe(next))) {
    return compact({
      lastDefinitive: next,
      latestAttempt: next,
      lastVerifiedAt: next.ok ? next.timestamp : undefined,
    });
  }
  return compact({
    lastDefinitive: prev?.lastDefinitive,
    latestAttempt: next,
    lastVerifiedAt: prev?.lastVerifiedAt,
  });
}

/** Read-time view of one route: the definitive probe defines the status, else the latest attempt. */
export function deriveRouteView(fact: RouteFact): RouteView {
  const defining = fact.lastDefinitive ?? fact.latestAttempt;
  const status: ModelStatus = defining ? classifyProbe(defining) : 'not checked';
  const view: RouteView = {
    routeId: fact.routeId,
    kind: fact.kind,
    region: fact.region,
    status,
  };
  if (status === 'verified usable') {
    view.verifiedAt = fact.lastVerifiedAt ?? defining?.timestamp;
  }
  if (status === 'access denied' && defining?.message && SCP_DENY.test(defining.message)) {
    view.reason = SCP_DENY_REASON;
  }
  const latest = fact.latestAttempt;
  if (fact.lastDefinitive && latest && latest.timestamp !== fact.lastDefinitive.timestamp) {
    const latestStatus = classifyProbe(latest);
    if (latestStatus !== status) {
      view.latestAttemptAt = latest.timestamp;
      view.latestAttemptStatus = latestStatus;
    }
  }
  return view;
}

// When no route is verified, the least conclusive status wins: a throttled or unchecked route might
// still work, so the model must not read as denied while any route is unresolved.
const ROLLUP_PRECEDENCE: readonly ModelStatus[] = [
  'throttled (retry)',
  'credentials expired',
  'could not be determined',
  'not checked',
  'not enabled for account',
  'access denied',
  'access denied, reason unclear',
  'not available in region',
];

export interface ModelRollup {
  rollup: string;
  status: ModelStatus;
}

/** One model across its routes. Lists every verified route; no route is preferred. */
export function rollupModel(routes: RouteFact[]): ModelRollup {
  if (routes.length === 0) {
    return { rollup: 'no invokable route in this region', status: 'no invokable route in this region' };
  }
  const views = routes.map(deriveRouteView);
  const verified = views
    .filter((v) => v.status === 'verified usable')
    .map((v) => v.routeId)
    .sort();
  if (verified.length > 0) {
    return { rollup: `usable via ${verified.join(', ')}`, status: 'verified usable' };
  }
  const present = new Set(views.map((v) => v.status));
  const status = ROLLUP_PRECEDENCE.find((s) => present.has(s)) ?? 'could not be determined';
  return { rollup: status, status };
}
