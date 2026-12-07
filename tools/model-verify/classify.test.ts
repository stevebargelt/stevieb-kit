import { describe, it, expect } from 'vitest';
import {
  classifyProbe,
  isCredentialError,
  isNoRoleAccess,
  isDefinitiveStatus,
  mergeProbe,
  deriveRouteView,
  rollupModel,
} from './classify.js';
import { sanitiseMessage } from './sanitise.js';
import type { ModelStatus, ProbeRecord, RouteFact } from './types.js';

const T1 = '2026-11-01T10:00:00.000Z';
const T2 = '2026-11-02T10:00:00.000Z';
const T3 = '2026-11-03T10:00:00.000Z';

function fail(errorName: string | undefined, message: string, httpStatus?: number, timestamp = T1): ProbeRecord {
  return { ok: false, errorName, httpStatus, message, attempts: 1, timestamp };
}
function ok(timestamp = T1): ProbeRecord {
  return { ok: true, httpStatus: 200, attempts: 1, timestamp };
}

describe('classifyProbe', () => {
  it('a successful call is the only way to be verified usable', () => {
    expect(classifyProbe(ok())).toBe('verified usable');
  });

  it('never reports verified for a failure, even with a 2xx-looking status', () => {
    expect(classifyProbe(fail('SomeError', 'weird', 200))).toBe('could not be determined');
  });

  describe('ValidationException', () => {
    it.each([
      'The provided model identifier is invalid.',
      'Invalid model identifier us.anthropic.claude-sonnet-5-5',
      'The model ID is invalid for this region',
      'Could not resolve the foundation model from the provided model identifier.',
    ])('invalid identifier wording -> not available in region (%s)', (message) => {
      expect(classifyProbe(fail('ValidationException', message, 400))).toBe('not available in region');
    });

    it.each([
      'Malformed input request, please reformat your input and try again.',
      "Invocation of model ID anthropic.claude-x with on-demand throughput isn't supported. Retry with an inference profile.",
      'maxTokens must be at least 1',
      '',
    ])('other validation failures are never read as denial (%s)', (message) => {
      expect(classifyProbe(fail('ValidationException', message, 400))).toBe('could not be determined');
    });
  });

  describe('AccessDeniedException', () => {
    it('explicit deny -> access denied', () => {
      expect(
        classifyProbe(
          fail(
            'AccessDeniedException',
            'User: [arn] is not authorized to perform: bedrock:InvokeModel on resource: [arn] with an explicit deny in a service control policy',
            403,
          ),
        ),
      ).toBe('access denied');
    });

    const SCP_RAW =
      'User: arn:aws:sts::123456789012:assumed-role/some-role/jane.doe@example.com is not authorized to perform: bedrock:InvokeModel on resource: arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-x with an explicit deny in a service control policy: arn:aws:organizations::111122223333:policy/o-abc123/service_control_policy/p-xyz';

    it('an organisation (SCP) deny keeps the status and adds a plain-language reason, with sanitisation intact', () => {
      const message = sanitiseMessage(SCP_RAW);
      expect(message).not.toMatch(/jane\.doe|example\.com|123456789012|111122223333|arn:aws/);
      const probe = fail('AccessDeniedException', message, 403);
      expect(classifyProbe(probe)).toBe('access denied');
      const view = deriveRouteView(route('r', withProbes(probe)));
      expect(view.status).toBe('access denied');
      expect(view.reason).toMatch(/organisation policy \(a service control policy\)/);
      expect(view.reason).toMatch(/permissions cannot override/);
      expect(view.reason).toMatch(/administers the AWS organisation/);
      expect(view.reason).not.toMatch(/jane\.doe|example\.com|123456789012|arn:aws/);
    });

    it('matches the SCP wording case-insensitively', () => {
      const probe = fail('AccessDeniedException', 'with an Explicit Deny in a Service Control Policy: [arn]', 403);
      expect(deriveRouteView(route('r', withProbes(probe))).reason).toMatch(/organisation policy/);
    });

    it.each([
      ['an identity-based explicit deny', 'User: [arn] is not authorized to perform: bedrock:InvokeModel with an explicit deny in an identity-based policy', 'access denied'],
      ['an unexplained denial', 'nope', 'access denied, reason unclear'],
      ['missing model access', 'You do not have access to the model with the specified model ID', 'not enabled for account'],
    ])('does not add an organisation-policy reason for %s', (_label, message, status) => {
      const view = deriveRouteView(route('r', withProbes(fail('AccessDeniedException', message, 403))));
      expect(view.status).toBe(status);
      expect(view.reason).toBeUndefined();
    });

    it('no identity-based policy allows the action -> access denied', () => {
      expect(
        classifyProbe(
          fail(
            'AccessDeniedException',
            'User: [arn] is not authorized to perform: bedrock:InvokeModel because no identity-based policy allows the bedrock:InvokeModel action',
            403,
          ),
        ),
      ).toBe('access denied');
    });

    it('not authorized to perform a named IAM action -> access denied', () => {
      expect(
        classifyProbe(fail('AccessDeniedException', 'not authorized to perform: bedrock:InvokeModel on resource', 403)),
      ).toBe('access denied');
    });

    it.each([
      "You don't have access to the model with the specified model ID.",
      'Model access is denied due to IAM user or service role is not authorized to perform the required AWS Marketplace actions (aws-marketplace:ViewSubscriptions)',
      'Model use case details have not been submitted for this account.',
      'Your account is not subscribed to this model',
    ])('missing model access / subscription / use case -> not enabled for account (%s)', (message) => {
      expect(classifyProbe(fail('AccessDeniedException', message, 403))).toBe('not enabled for account');
    });

    it('an explicit deny wins over model-access wording', () => {
      expect(
        classifyProbe(
          fail('AccessDeniedException', 'Access to the model denied with an explicit deny in an identity-based policy', 403),
        ),
      ).toBe('access denied');
    });

    it.each(['', 'Access denied', 'Forbidden'])('anything else -> access denied, reason unclear (%j)', (message) => {
      expect(classifyProbe(fail('AccessDeniedException', message, 403))).toBe('access denied, reason unclear');
    });

    it('also recognises the bare AccessDenied name', () => {
      expect(classifyProbe(fail('AccessDenied', '', 403))).toBe('access denied, reason unclear');
    });
  });

  describe('throttling', () => {
    it.each(['ThrottlingException', 'TooManyRequestsException', 'ServiceQuotaExceededException'])(
      '%s -> throttled (retry)',
      (name) => {
        expect(classifyProbe(fail(name, 'Too many requests', 429))).toBe('throttled (retry)');
      },
    );

    it('HTTP 429 with an unknown name -> throttled (retry)', () => {
      expect(classifyProbe(fail('WeirdName', 'slow down', 429))).toBe('throttled (retry)');
    });
  });

  describe('credentials', () => {
    it.each([
      'ExpiredTokenException',
      'ExpiredToken',
      'UnrecognizedClientException',
      'InvalidSignatureException',
      'CredentialsProviderError',
      'TokenProviderError',
    ])('%s -> credentials expired', (name) => {
      expect(classifyProbe(fail(name, 'x', 403))).toBe('credentials expired');
    });

    it('credential wording under another error name -> credentials expired', () => {
      expect(
        classifyProbe(fail('AccessDeniedException', 'The security token included in the request is expired', 403)),
      ).toBe('credentials expired');
    });

    it('SSO session expiry wording -> credentials expired', () => {
      expect(classifyProbe(fail('Error', 'The SSO session associated with this profile has expired', undefined))).toBe(
        'credentials expired',
      );
    });
  });

  describe('no role access (SSO GetRoleCredentials refused)', () => {
    it.each([
      ['CredentialsProviderError', 'ForbiddenException: No access'],
      ['CredentialsProviderError', 'UnauthorizedException: Session token not found or invalid'],
      ['ForbiddenException', 'No access'],
      ['UnauthorizedException', 'Unauthorized'],
    ])('%s / %s is no-role-access, not expiry', (name, message) => {
      expect(isNoRoleAccess({ name, message })).toBe(true);
    });

    it.each([
      ['CredentialsProviderError', "Token is expired. To refresh this SSO session run 'aws sso login' with the corresponding profile."],
      ['CredentialsProviderError', 'The SSO session associated with this profile has expired or is otherwise invalid'],
      ['ExpiredTokenException', 'The security token included in the request is expired'],
      ['CredentialsProviderError', 'Could not load credentials from any providers'],
      ['AccessDeniedException', 'No access to this model'],
    ])('%s / %s is not no-role-access', (name, message) => {
      expect(isNoRoleAccess({ name, message })).toBe(false);
    });

    it('genuine expiry still counts as a credential error', () => {
      expect(isCredentialError({ name: 'CredentialsProviderError', message: "Token is expired. To refresh this SSO session run 'aws sso login'" })).toBe(true);
    });
  });

  describe('ResourceNotFoundException', () => {
    it('-> not available in region', () => {
      expect(classifyProbe(fail('ResourceNotFoundException', 'Model not found', 404))).toBe('not available in region');
    });

    it('provider-legacy lockout is not claimed as a region problem', () => {
      expect(
        classifyProbe(
          fail('ResourceNotFoundException', 'This Model is marked by provider as Legacy and you have not been actively using it', 404),
        ),
      ).toBe('could not be determined');
    });
  });

  describe('everything else stays undetermined', () => {
    it.each([
      ['TimeoutError', 'Request timed out', undefined],
      ['AbortError', 'The operation was aborted', undefined],
      ['InternalServerException', 'boom', 500],
      ['ServiceUnavailableException', 'try later', 503],
      ['ModelTimeoutException', 'model timed out', 408],
      ['ModelNotReadyException', 'not ready', 400],
      ['ECONNRESET', 'socket hang up', undefined],
    ] as const)('%s -> could not be determined', (name, message, status) => {
      expect(classifyProbe(fail(name, message, status))).toBe('could not be determined');
    });

    it('hold-out: an unrecognised error is never defaulted to not enabled or denied', () => {
      const unknowns: ProbeRecord[] = [
        fail('SomethingNew', 'model access is weird', 418),
        fail(undefined, 'not authorized', 403),
        fail('', '', undefined),
        fail('NovelException', 'The provided model identifier is invalid', 500),
      ];
      for (const p of unknowns) {
        expect(classifyProbe(p)).toBe('could not be determined');
      }
    });
  });
});

describe('isCredentialError', () => {
  it('detects SDK-shaped credential errors', () => {
    const err = Object.assign(new Error('The security token included in the request is invalid.'), {
      name: 'UnrecognizedClientException',
      $metadata: { httpStatusCode: 403 },
    });
    expect(isCredentialError(err)).toBe(true);
  });

  it('detects credential-provider errors by name', () => {
    expect(isCredentialError(Object.assign(new Error('Could not load credentials from any providers'), { name: 'CredentialsProviderError' }))).toBe(true);
  });

  it('detects credential wording without a recognised name', () => {
    expect(isCredentialError({ name: 'Error', message: 'Token has expired and refresh failed' })).toBe(true);
  });

  it('does not treat ordinary denials, throttles or non-errors as credential failures', () => {
    expect(isCredentialError(Object.assign(new Error('not authorized to perform'), { name: 'AccessDeniedException' }))).toBe(false);
    expect(isCredentialError(Object.assign(new Error('slow'), { name: 'ThrottlingException' }))).toBe(false);
    expect(isCredentialError(null)).toBe(false);
    expect(isCredentialError(undefined)).toBe(false);
    expect(isCredentialError('boom')).toBe(false);
  });

  it('reads Code when name is absent', () => {
    expect(isCredentialError({ Code: 'ExpiredToken', message: 'x' })).toBe(true);
  });
});

describe('sanitiseMessage', () => {
  it('strips ARNs, including assumed-role session names', () => {
    const out = sanitiseMessage(
      'User: arn:aws:sts::123456789012:assumed-role/example-role/jane.doe@example.com is not authorized to perform: bedrock:InvokeModel on resource: arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-x.',
    );
    expect(out).not.toMatch(/123456789012/);
    expect(out).not.toMatch(/jane/);
    expect(out).not.toMatch(/arn:aws/);
    expect(out).toContain('bedrock:InvokeModel');
    expect(out.endsWith('.')).toBe(true);
  });

  it('strips bare assumed-role paths, emails, bare account ids and key ids', () => {
    const out = sanitiseMessage('role assumed-role/MyRole/bob@corp.io acct 999988887777 key ASIAABCDEFGHIJKLMNOP');
    expect(out).not.toMatch(/bob|corp\.io|999988887777|ASIAABCDEFGHIJKLMNOP/);
    expect(out).toContain('[assumed-role]');
    expect(out).toContain('[account]');
  });

  it('collapses whitespace and caps the length', () => {
    const out = sanitiseMessage('a\n\n  b ' + 'x'.repeat(1000), 50);
    expect(out.length).toBe(50);
    expect(out.endsWith('…')).toBe(true);
    expect(out.startsWith('a b ')).toBe(true);
  });

  it('returns an empty string for missing input', () => {
    expect(sanitiseMessage(undefined)).toBe('');
    expect(sanitiseMessage(null)).toBe('');
  });

  it('keeps classification wording intact after sanitising', () => {
    const raw = "You don't have access to the model with the specified model ID. User: arn:aws:sts::123456789012:assumed-role/R/s";
    expect(classifyProbe(fail('AccessDeniedException', sanitiseMessage(raw), 403))).toBe('not enabled for account');
  });
});

describe('isDefinitiveStatus', () => {
  it('splits definitive outcomes from transient ones', () => {
    const definitive: ModelStatus[] = [
      'verified usable',
      'access denied',
      'access denied, reason unclear',
      'not enabled for account',
      'not available in region',
    ];
    const transient: ModelStatus[] = ['throttled (retry)', 'credentials expired', 'could not be determined', 'not checked'];
    definitive.forEach((s) => expect(isDefinitiveStatus(s)).toBe(true));
    transient.forEach((s) => expect(isDefinitiveStatus(s)).toBe(false));
  });
});

describe('mergeProbe matrix', () => {
  const verifiedState = mergeProbe(undefined, ok(T1));
  const deniedState = mergeProbe(undefined, fail('AccessDeniedException', 'not authorized to perform: bedrock:InvokeModel', 403, T1));

  const transients: [string, ProbeRecord][] = [
    ['throttled', fail('ThrottlingException', 'x', 429, T2)],
    ['credentials expired', fail('ExpiredTokenException', 'x', 403, T2)],
    ['undetermined', fail('InternalServerException', 'x', 500, T2)],
    ['timeout', fail('TimeoutError', 'x', undefined, T2)],
  ];

  it('first probe with no prior state is recorded as both definitive and latest when definitive', () => {
    expect(verifiedState).toEqual({ lastDefinitive: ok(T1), latestAttempt: ok(T1), lastVerifiedAt: T1 });
  });

  it('first probe with no prior state keeps a transient only as latestAttempt', () => {
    const next = fail('ThrottlingException', 'x', 429, T1);
    expect(mergeProbe(undefined, next)).toEqual({ latestAttempt: next });
  });

  describe.each(transients)('transient (%s) after a verified result', (_label, next) => {
    it('keeps the verified result and its timestamp, records the attempt', () => {
      const merged = mergeProbe(verifiedState, next);
      expect(merged.lastDefinitive).toEqual(ok(T1));
      expect(merged.lastVerifiedAt).toBe(T1);
      expect(merged.latestAttempt).toEqual(next);
    });
  });

  describe.each(transients)('transient (%s) after a definitive denial', (_label, next) => {
    it('keeps the denial', () => {
      const merged = mergeProbe(deniedState, next);
      expect(merged.lastDefinitive).toEqual(deniedState.lastDefinitive);
      expect(merged.latestAttempt).toEqual(next);
      expect(merged.lastVerifiedAt).toBeUndefined();
    });
  });

  it.each([
    ['access denied', fail('AccessDeniedException', 'with an explicit deny', 403, T2)],
    ['not enabled', fail('AccessDeniedException', "You don't have access to the model", 403, T2)],
    ['not in region', fail('ValidationException', 'The provided model identifier is invalid.', 400, T2)],
    ['resource not found', fail('ResourceNotFoundException', 'nope', 404, T2)],
  ])('a definitive failure (%s) supersedes a verified result and clears lastVerifiedAt', (_l, next) => {
    const merged = mergeProbe(verifiedState, next);
    expect(merged.lastDefinitive).toEqual(next);
    expect(merged.latestAttempt).toEqual(next);
    expect(merged.lastVerifiedAt).toBeUndefined();
  });

  it('a success supersedes a prior denial and stamps lastVerifiedAt', () => {
    const merged = mergeProbe(deniedState, ok(T2));
    expect(merged.lastDefinitive).toEqual(ok(T2));
    expect(merged.lastVerifiedAt).toBe(T2);
  });

  it('a definitive result supersedes a prior transient-only state', () => {
    const transientOnly = mergeProbe(undefined, fail('ThrottlingException', 'x', 429, T1));
    const merged = mergeProbe(transientOnly, ok(T2));
    expect(merged.lastDefinitive).toEqual(ok(T2));
    expect(merged.lastVerifiedAt).toBe(T2);
  });

  it('a later success after a transient keeps the new verification time', () => {
    const afterTransient = mergeProbe(verifiedState, transients[0][1]);
    const merged = mergeProbe(afterTransient, ok(T3));
    expect(merged.lastVerifiedAt).toBe(T3);
    expect(merged.latestAttempt).toEqual(ok(T3));
  });

  it('does not mutate the previous state', () => {
    const snapshot = JSON.parse(JSON.stringify(verifiedState));
    mergeProbe(verifiedState, transients[0][1]);
    expect(verifiedState).toEqual(snapshot);
  });
});

function route(routeId: string, state: Partial<RouteFact> = {}): RouteFact {
  return {
    modelId: 'anthropic.claude-sonnet-5-5',
    modelName: 'Claude Sonnet 5.5',
    provider: 'Anthropic',
    lifecycle: 'ACTIVE',
    kind: 'profile',
    routeId,
    region: 'us-east-1',
    listed: true,
    ...state,
  };
}
const withProbes = (...probes: ProbeRecord[]): Partial<RouteFact> =>
  probes.reduce<Partial<RouteFact>>((acc, p) => ({ ...acc, ...mergeProbe(acc, p) }), {});

describe('deriveRouteView', () => {
  it('unprobed route is not checked', () => {
    expect(deriveRouteView(route('r')).status).toBe('not checked');
  });

  it('verified route carries verifiedAt', () => {
    const v = deriveRouteView(route('r', withProbes(ok(T1))));
    expect(v).toMatchObject({ routeId: 'r', status: 'verified usable', verifiedAt: T1 });
    expect(v.latestAttemptAt).toBeUndefined();
  });

  it('a transient after verified keeps the status and surfaces the latest attempt separately', () => {
    const v = deriveRouteView(route('r', withProbes(ok(T1), fail('ThrottlingException', 'x', 429, T2))));
    expect(v.status).toBe('verified usable');
    expect(v.verifiedAt).toBe(T1);
    expect(v.latestAttemptAt).toBe(T2);
    expect(v.latestAttemptStatus).toBe('throttled (retry)');
  });

  it('transient-only route shows the transient status without a separate latest attempt', () => {
    const v = deriveRouteView(route('r', withProbes(fail('ExpiredTokenException', 'x', 403, T2))));
    expect(v.status).toBe('credentials expired');
    expect(v.latestAttemptAt).toBeUndefined();
  });

  it('reclassifies stored raw facts at read time without re-probing', () => {
    const stored = route('r', withProbes(fail('ValidationException', 'The provided model identifier is invalid.', 400, T1)));
    expect(deriveRouteView(stored).status).toBe('not available in region');
  });
});

describe('rollupModel', () => {
  it('no routes -> no invokable route in this region', () => {
    expect(rollupModel([])).toEqual({
      rollup: 'no invokable route in this region',
      status: 'no invokable route in this region',
    });
  });

  it('lists the exact id of a single verified route', () => {
    const r = rollupModel([route('global.anthropic.claude-sonnet-5-5', withProbes(ok(T1)))]);
    expect(r).toEqual({ rollup: 'usable via global.anthropic.claude-sonnet-5-5', status: 'verified usable' });
  });

  it('lists every verified route, sorted, with no preferred pick', () => {
    const r = rollupModel([
      route('us.anthropic.claude-sonnet-5-5', withProbes(ok(T1))),
      route('global.anthropic.claude-sonnet-5-5', withProbes(ok(T1))),
      route('eu.anthropic.claude-sonnet-5-5', withProbes(fail('ResourceNotFoundException', 'x', 404))),
    ]);
    expect(r.status).toBe('verified usable');
    expect(r.rollup).toBe('usable via global.anthropic.claude-sonnet-5-5, us.anthropic.claude-sonnet-5-5');
  });

  it('the known us.-fails / global.-works case is usable via global only', () => {
    const r = rollupModel([
      route('us.anthropic.claude-sonnet-5-5', withProbes(fail('ValidationException', 'The provided model identifier is invalid.', 400))),
      route('global.anthropic.claude-sonnet-5-5', withProbes(ok(T1))),
    ]);
    expect(r.rollup).toBe('usable via global.anthropic.claude-sonnet-5-5');
  });

  it('an unresolved route keeps the model from reading as denied', () => {
    const r = rollupModel([
      route('a', withProbes(fail('AccessDeniedException', "You don't have access to the model", 403))),
      route('b', withProbes(fail('ThrottlingException', 'x', 429, T2))),
    ]);
    expect(r.status).toBe('throttled (retry)');
  });

  it('an unchecked route outranks denials', () => {
    const r = rollupModel([
      route('a', withProbes(fail('AccessDeniedException', "You don't have access to the model", 403))),
      route('b'),
    ]);
    expect(r.status).toBe('not checked');
  });

  it('all routes denied for the same reason -> that status', () => {
    const r = rollupModel([
      route('a', withProbes(fail('AccessDeniedException', "You don't have access to the model", 403))),
      route('b', withProbes(fail('AccessDeniedException', "You don't have access to the model", 403))),
    ]);
    expect(r).toEqual({ rollup: 'not enabled for account', status: 'not enabled for account' });
  });

  it('all routes not in region -> not available in region', () => {
    expect(rollupModel([route('a', withProbes(fail('ResourceNotFoundException', 'x', 404)))]).status).toBe(
      'not available in region',
    );
  });
});
