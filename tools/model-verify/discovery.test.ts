// @vitest-environment node
//
// Discovery + consent-plan tests for server/bedrock-models-discovery.ts. All AWS clients are mocked;
// no test reaches real AWS.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'fs';

const bedrockSend = vi.hoisted(() => vi.fn());
const stsSend = vi.hoisted(() => vi.fn());
const clientConfigs = vi.hoisted(() => ({ bedrock: [] as unknown[], sts: [] as unknown[] }));

vi.mock('@aws-sdk/client-bedrock', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  BedrockClient: vi.fn(function BedrockClient(this: any, config: unknown) {
    clientConfigs.bedrock.push(config);
    this.send = (cmd: unknown) => bedrockSend(cmd, (config as { region: string }).region);
  }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ListFoundationModelsCommand: vi.fn(function ListFoundationModelsCommand(this: any, input: unknown) {
    this.cmd = 'ListFoundationModels';
    this.input = input;
  }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ListInferenceProfilesCommand: vi.fn(function ListInferenceProfilesCommand(this: any, input: unknown) {
    this.cmd = 'ListInferenceProfiles';
    this.input = input;
  }),
}));

vi.mock('@aws-sdk/client-sts', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  STSClient: vi.fn(function STSClient(this: any, config: unknown) {
    clientConfigs.sts.push(config);
    this.send = stsSend;
  }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  GetCallerIdentityCommand: vi.fn(function GetCallerIdentityCommand(this: any, input: unknown) {
    this.cmd = 'GetCallerIdentity';
    this.input = input;
  }),
}));

import {
  discover,
  buildPlan,
  getCallerIdentity,
  parseCallerIdentity,
  resolveDefaultRegion,
  routeKey,
  PER_RUN_CAP,
  COST_ESTIMATE_DATE,
  NO_ROLE_ACCESS_DETAIL,
} from './discovery.js';
import type { DiscoveryResult } from './types.js';

const ROLE_ARN = 'arn:aws:sts::123456789012:assumed-role/example-role/someone@example.com';
const SONNET55 = 'anthropic.claude-sonnet-5-5-v1:0';
const HAIKU45 = 'anthropic.claude-haiku-4-5-20251001-v1:0';
const OLD = 'anthropic.claude-2-v1';
const EMBED_LIKE = 'amazon.nova-pro-v1:0';

const LEAKY_ARN = 'arn:aws:sts::123456789012:assumed-role/example-role/jane.doe@example.com';

const fm = (arn: string) => `arn:aws:bedrock:us-east-1::foundation-model/${arn}`;

function foundationModels() {
  return {
    modelSummaries: [
      { modelId: SONNET55, modelName: 'Claude Sonnet 5.5', providerName: 'Anthropic', modelLifecycle: { status: 'ACTIVE' }, inferenceTypesSupported: ['INFERENCE_PROFILE'] },
      { modelId: HAIKU45, modelName: 'Claude Haiku 4.5', providerName: 'Anthropic', modelLifecycle: { status: 'ACTIVE' }, inferenceTypesSupported: ['INFERENCE_PROFILE'] },
      { modelId: OLD, modelName: 'Claude 2', providerName: 'Anthropic', modelLifecycle: { status: 'LEGACY' }, inferenceTypesSupported: ['ON_DEMAND'] },
      { modelId: 'anthropic.claude-no-route-v1:0', modelName: 'Claude No Route', providerName: 'Anthropic', modelLifecycle: { status: 'ACTIVE' }, inferenceTypesSupported: ['INFERENCE_PROFILE'] },
      { modelId: EMBED_LIKE, modelName: 'Nova Pro', providerName: 'Amazon', modelLifecycle: { status: 'ACTIVE' }, inferenceTypesSupported: ['ON_DEMAND'] },
    ],
  };
}

// Sonnet 5.5 exists only as global.; Haiku 4.5 only as us. - routes must come from this list, not from prefixing.
const profilePages = [
  {
    inferenceProfileSummaries: [
      { inferenceProfileId: 'global.anthropic.claude-sonnet-5-5-v1:0', status: 'ACTIVE', type: 'SYSTEM_DEFINED', models: [{ modelArn: fm(SONNET55) }, { modelArn: `arn:aws:bedrock:eu-west-1::foundation-model/${SONNET55}` }] },
    ],
    nextToken: 'page2',
  },
  {
    inferenceProfileSummaries: [
      { inferenceProfileId: 'us.anthropic.claude-haiku-4-5-20251001-v1:0', status: 'ACTIVE', type: 'SYSTEM_DEFINED', models: [{ modelArn: fm(HAIKU45) }] },
      { inferenceProfileId: 'us.amazon.nova-pro-v1:0', status: 'ACTIVE', type: 'SYSTEM_DEFINED', models: [{ modelArn: fm(EMBED_LIKE) }] },
      // A different model whose id merely starts with the same text must not match.
      { inferenceProfileId: 'us.anthropic.claude-haiku-4-5-20251001-v1:0-extended', status: 'ACTIVE', type: 'SYSTEM_DEFINED', models: [{ modelArn: fm(`${HAIKU45}-extended`) }] },
    ],
  },
];

function wireBedrock(opts: { models?: unknown; pages?: Array<Record<string, unknown>> } = {}) {
  const pages = opts.pages ?? profilePages;
  bedrockSend.mockImplementation(async (cmd: { cmd: string; input: { nextToken?: string } }) => {
    if (cmd.cmd === 'ListFoundationModels') return opts.models ?? foundationModels();
    if (cmd.cmd === 'ListInferenceProfiles') return cmd.input.nextToken ? pages[1] : pages[0];
    throw new Error(`unexpected command ${cmd.cmd}`);
  });
}

function awsError(name: string, message: string, status?: number) {
  return Object.assign(new Error(message), { name, $metadata: { httpStatusCode: status } });
}

const ORIGINAL_REGION = process.env.AWS_REGION;

beforeEach(() => {
  bedrockSend.mockReset();
  stsSend.mockReset();
  clientConfigs.bedrock.length = 0;
  clientConfigs.sts.length = 0;
  stsSend.mockResolvedValue({ Account: '123456789012', Arn: ROLE_ARN });
  delete process.env.AWS_REGION;
});

afterEach(() => {
  if (ORIGINAL_REGION === undefined) delete process.env.AWS_REGION;
  else process.env.AWS_REGION = ORIGINAL_REGION;
});

describe('caller identity', () => {
  it('reduces an assumed-role ARN to account id and role name, dropping the session name', async () => {
    const id = await getCallerIdentity();
    expect(id).toEqual({ accountId: '123456789012', roleName: 'example-role' });
    expect(JSON.stringify(id)).not.toContain('someone@example.com');
  });

  it('yields a null role name for a non-assumed-role principal', () => {
    expect(parseCallerIdentity('123456789012', 'arn:aws:iam::123456789012:user/bob')).toEqual({
      accountId: '123456789012',
      roleName: null,
    });
  });
});

describe('discover: routes', () => {
  it('builds routes from system-defined profile lists, never by prefixing model ids', async () => {
    wireBedrock();
    const d = await discover({ regions: ['us-east-1'], providers: ['Anthropic'] });
    expect(d.problem).toBeNull();
    expect(d.identity).toEqual({ accountId: '123456789012', roleName: 'example-role' });

    const sonnet = d.models.find(m => m.modelId === SONNET55)!;
    expect(sonnet.routes.map(r => r.routeId)).toEqual(['global.anthropic.claude-sonnet-5-5-v1:0']);
    expect(sonnet.routes[0]).toMatchObject({ kind: 'profile', region: 'us-east-1', listed: true });
    const allIds = d.models.flatMap(m => m.routes.map(r => r.routeId));
    expect(allIds).not.toContain('us.anthropic.claude-sonnet-5-5-v1:0');

    const haiku = d.models.find(m => m.modelId === HAIKU45)!;
    expect(haiku.routes.map(r => r.routeId)).toEqual(['us.anthropic.claude-haiku-4-5-20251001-v1:0']);
    expect(allIds).not.toContain('global.anthropic.claude-haiku-4-5-20251001-v1:0');
    expect(allIds).not.toContain('us.anthropic.claude-haiku-4-5-20251001-v1:0-extended');
  });

  it('asks Bedrock for text models and system-defined profiles, and follows pagination', async () => {
    wireBedrock();
    await discover({ regions: ['us-east-1'], providers: ['Anthropic'] });
    const cmds = bedrockSend.mock.calls.map(c => c[0] as { cmd: string; input: Record<string, unknown> });
    expect(cmds.find(c => c.cmd === 'ListFoundationModels')!.input).toEqual({ byOutputModality: 'TEXT' });
    const profileCalls = cmds.filter(c => c.cmd === 'ListInferenceProfiles');
    expect(profileCalls).toHaveLength(2);
    expect(profileCalls.every(c => c.input.typeEquals === 'SYSTEM_DEFINED')).toBe(true);
    expect(profileCalls[1].input.nextToken).toBe('page2');
  });

  it('adds a bare on-demand route only when ListFoundationModels reports ON_DEMAND', async () => {
    wireBedrock();
    const d = await discover({ regions: ['us-east-1'], providers: ['Anthropic', 'Amazon'] }, { includeLegacy: true });
    const nova = d.models.find(m => m.modelId === EMBED_LIKE)!;
    expect(nova.routes.map(r => [r.kind, r.routeId])).toEqual([
      ['on-demand', EMBED_LIKE],
      ['profile', 'us.amazon.nova-pro-v1:0'],
    ]);
    const legacy = d.models.find(m => m.modelId === OLD)!;
    expect(legacy.routes.map(r => r.kind)).toEqual(['on-demand']);
    const sonnet = d.models.find(m => m.modelId === SONNET55)!;
    expect(sonnet.routes.some(r => r.kind === 'on-demand')).toBe(false);
  });

  it('excludes LEGACY models by default and includes them on request', async () => {
    wireBedrock();
    const def = await discover({ regions: ['us-east-1'], providers: ['Anthropic'] });
    expect(def.models.map(m => m.modelId)).not.toContain(OLD);
    const withLegacy = await discover({ regions: ['us-east-1'], providers: ['Anthropic'] }, { includeLegacy: true });
    expect(withLegacy.models.map(m => m.modelId)).toContain(OLD);
  });

  it('filters to the provider allowlist, case-insensitively, defaulting to Anthropic', async () => {
    wireBedrock();
    const ci = await discover({ regions: ['us-east-1'], providers: ['anthropic'] });
    expect(ci.models.every(m => m.provider === 'Anthropic')).toBe(true);
    const def = await discover({ regions: ['us-east-1'], providers: [] });
    expect(def.models.map(m => m.modelId)).not.toContain(EMBED_LIKE);
    expect(def.models.length).toBeGreaterThan(0);
  });

  it('returns a model with zero routes as present with an empty route list', async () => {
    wireBedrock();
    const d = await discover({ regions: ['us-east-1'], providers: ['Anthropic'] });
    const none = d.models.find(m => m.modelId === 'anthropic.claude-no-route-v1:0')!;
    expect(none).toBeDefined();
    expect(none.routes).toEqual([]);
  });

  it('defaults to the resolved region and builds one client per configured region', async () => {
    wireBedrock();
    expect(resolveDefaultRegion()).toBe('us-east-1');
    process.env.AWS_REGION = 'eu-west-1';
    expect(resolveDefaultRegion()).toBe('eu-west-1');
    const d = await discover({ regions: [], providers: ['Anthropic'] });
    expect(d.regions).toEqual(['eu-west-1']);
    expect(clientConfigs.bedrock).toEqual([{ region: 'eu-west-1' }]);

    clientConfigs.bedrock.length = 0;
    const multi = await discover({ regions: ['us-east-1', 'us-west-2'], providers: ['Anthropic'] });
    expect(clientConfigs.bedrock).toEqual([{ region: 'us-east-1' }, { region: 'us-west-2' }]);
    expect(new Set(multi.models.map(m => m.region))).toEqual(new Set(['us-east-1', 'us-west-2']));
  });
});

describe('discover: failure is never an empty list', () => {
  it('reports a listing AccessDenied as cannot-list, not as zero models', async () => {
    bedrockSend.mockRejectedValue(awsError('AccessDeniedException', 'User: arn:aws:sts::123456789012:assumed-role/r/s is not authorized to perform: bedrock:ListFoundationModels', 403));
    const d = await discover({ regions: ['us-east-1'], providers: ['Anthropic'] });
    expect(d.problem).toBe('cannot-list');
    expect(d.problemDetail).toContain('listing denied');
    expect(d.problemDetail).not.toContain('123456789012');
    expect(d.problemDetail).not.toContain('arn:aws');
    expect(d.identity).not.toBeNull();
  });

  it('strips emails and assumed-role ARNs from problemDetail on every failure path, and caps the length', async () => {
    const raw = `User: ${LEAKY_ARN} is not authorized to perform: bedrock:ListFoundationModels (requested by jane.doe@example.com) ` + 'x'.repeat(500);
    const expectClean = (detail: string | undefined) => {
      expect(detail).toBeTruthy();
      expect(detail).not.toContain('jane.doe@example.com');
      expect(detail).not.toContain('@example.com');
      expect(detail).not.toContain('assumed-role');
      expect(detail).not.toContain('arn:aws');
      expect(detail).not.toContain('123456789012');
      expect(detail!.length).toBeLessThanOrEqual(300);
    };

    stsSend.mockRejectedValue(awsError('AccessDeniedException', raw, 403));
    const identityFailure = await discover({ regions: ['us-east-1'], providers: ['Anthropic'] });
    expect(identityFailure.problem).toBe('cannot-list');
    expectClean(identityFailure.problemDetail);

    stsSend.mockRejectedValue(awsError('ExpiredToken', `The security token for ${LEAKY_ARN} is expired`, 403));
    const stsExpired = await discover({ regions: ['us-east-1'], providers: ['Anthropic'] });
    expect(stsExpired.problem).toBe('credentials-expired');
    expectClean(stsExpired.problemDetail);

    stsSend.mockResolvedValue({ Account: '123456789012', Arn: ROLE_ARN });
    bedrockSend.mockRejectedValue(awsError('AccessDeniedException', raw, 403));
    const listingDenied = await discover({ regions: ['us-east-1', 'us-west-2'], providers: ['Anthropic'] });
    expect(listingDenied.problem).toBe('cannot-list');
    expect(listingDenied.problemDetail).toContain('listing denied');
    expect(listingDenied.problemDetail).toContain('us-west-2');
    for (const part of listingDenied.problemDetail!.split('; ')) expectClean(part);

    bedrockSend.mockRejectedValue(awsError('ExpiredTokenException', `token expired for jane.doe@example.com ${LEAKY_ARN}`, 403));
    const listingExpired = await discover({ regions: ['us-east-1'], providers: ['Anthropic'] });
    expect(listingExpired.problem).toBe('credentials-expired');
    expectClean(listingExpired.problemDetail);
  });

  it('keeps models from regions that listed when another region is denied', async () => {
    wireBedrock();
    const base = bedrockSend.getMockImplementation()!;
    bedrockSend.mockImplementation(async (cmd: unknown, region: string) => {
      if (region === 'us-west-2') throw awsError('AccessDeniedException', 'nope', 403);
      return base(cmd as never, region as never);
    });
    const d = await discover({ regions: ['us-east-1', 'us-west-2'], providers: ['Anthropic'] });
    expect(d.problem).toBe('cannot-list');
    expect(d.problemDetail).toContain('us-west-2');
    expect(d.models.some(m => m.region === 'us-east-1')).toBe(true);
    expect(d.models.some(m => m.region === 'us-west-2')).toBe(false);
  });

  it('reports expired credentials at STS as credentials-expired and makes no Bedrock call', async () => {
    stsSend.mockRejectedValue(awsError('ExpiredToken', 'The security token included in the request is expired', 403));
    const d = await discover({ regions: ['us-east-1'], providers: ['Anthropic'] });
    expect(d.problem).toBe('credentials-expired');
    expect(d.identity).toBeNull();
    expect(d.models).toEqual([]);
    expect(bedrockSend).not.toHaveBeenCalled();
  });

  it('reports expired credentials at listing as credentials-expired, not cannot-list', async () => {
    bedrockSend.mockRejectedValue(awsError('UnrecognizedClientException', 'The security token included in the request is invalid', 403));
    const d = await discover({ regions: ['us-east-1'], providers: ['Anthropic'] });
    expect(d.problem).toBe('credentials-expired');
    expect(d.models).toEqual([]);
  });

  it('treats an SSO credential-provider failure as credentials-expired', async () => {
    stsSend.mockRejectedValue(awsError('CredentialsProviderError', 'Could not load credentials from any providers'));
    const d = await discover({ regions: ['us-east-1'], providers: ['Anthropic'] });
    expect(d.problem).toBe('credentials-expired');
  });

  it('reports a refused role (SSO GetRoleCredentials ForbiddenException) as no-role-access with a plain detail', async () => {
    stsSend.mockRejectedValue(awsError('CredentialsProviderError', 'ForbiddenException: No access'));
    const d = await discover({ regions: ['us-east-1'], providers: ['Anthropic'] });
    expect(d.problem).toBe('no-role-access');
    expect(d.identity).toBeNull();
    expect(d.models).toEqual([]);
    expect(d.problemDetail).toBe(NO_ROLE_ACCESS_DETAIL);
    expect(d.problemDetail).toMatch(/Logging in again will not fix this/);
    expect(bedrockSend).not.toHaveBeenCalled();
  });

  it('reports a refused role at listing as no-role-access too', async () => {
    bedrockSend.mockRejectedValue(awsError('CredentialsProviderError', 'ForbiddenException: No access'));
    const d = await discover({ regions: ['us-east-1'], providers: ['Anthropic'] });
    expect(d.problem).toBe('no-role-access');
    expect(d.models).toEqual([]);
  });

  it('keeps genuine SSO expiry as credentials-expired with its own wording', async () => {
    stsSend.mockRejectedValue(
      awsError('CredentialsProviderError', "Token is expired. To refresh this SSO session run 'aws sso login' with the corresponding profile."),
    );
    const d = await discover({ regions: ['us-east-1'], providers: ['Anthropic'] });
    expect(d.problem).toBe('credentials-expired');
    expect(d.problemDetail).toMatch(/Token is expired/);
    expect(d.problemDetail).not.toBe(NO_ROLE_ACCESS_DETAIL);
  });

  it('reports an unrelated STS failure as a problem, never as an empty discovery', async () => {
    stsSend.mockRejectedValue(awsError('TimeoutError', 'connect ETIMEDOUT'));
    const d = await discover({ regions: ['us-east-1'], providers: ['Anthropic'] });
    expect(d.problem).toBe('cannot-list');
    expect(d.identity).toBeNull();
  });
});

describe('buildPlan', () => {
  async function discovery(): Promise<DiscoveryResult> {
    wireBedrock();
    return discover({ regions: ['us-east-1'], providers: ['Anthropic'] });
  }
  const NOW = new Date('2026-11-12T10:00:00Z');

  it('plans the whole candidate set by default with exact route ids, identity and a dated cost ceiling', async () => {
    const d = await discovery();
    const r = buildPlan({}, d, { now: NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.routes.map(x => x.routeId)).toEqual([
      'global.anthropic.claude-sonnet-5-5-v1:0',
      'us.anthropic.claude-haiku-4-5-20251001-v1:0',
    ]);
    expect(r.plan.callCount).toBe(2);
    expect(r.plan.perRunCap).toBe(PER_RUN_CAP);
    expect(r.plan.regions).toEqual(['us-east-1']);
    expect(r.plan.identity).toEqual({ accountId: '123456789012', roleName: 'example-role' });
    expect(r.plan.costEstimateDate).toBe(COST_ESTIMATE_DATE);
    expect(r.plan.costCeilingUsd).toBeGreaterThan(0);
    const notes = r.plan.notes.join('\n');
    expect(notes).toMatch(/estimate/i);
    expect(notes).toMatch(/usage logs/i);
    expect(notes).toMatch(/retried/i);
    expect(notes).toContain('example-role');
  });

  it('scales the cost ceiling linearly with call count', async () => {
    const d = await discovery();
    const all = buildPlan({}, d, { now: NOW });
    const one = buildPlan({ routeKeys: [routeKey('us-east-1', 'global.anthropic.claude-sonnet-5-5-v1:0')] }, d, { now: NOW });
    if (!all.ok || !one.ok) throw new Error('expected plans');
    expect(one.plan.callCount).toBe(1);
    expect(all.plan.costCeilingUsd).toBeCloseTo(one.plan.costCeilingUsd * 2, 6);
  });

  it('refuses an over-cap selection with the count rather than truncating', async () => {
    const d = await discovery();
    const r = buildPlan({}, d, { cap: 1 });
    expect(r).toEqual({ ok: false, reason: 'over-cap', requested: 2, cap: 1 });
  });

  it('refuses unknown route keys instead of silently dropping them', async () => {
    const d = await discovery();
    const r = buildPlan(
      { routeKeys: [routeKey('us-east-1', 'us.anthropic.claude-sonnet-5-5-v1:0'), routeKey('us-east-1', 'global.anthropic.claude-sonnet-5-5-v1:0')] },
      d,
    );
    expect(r).toEqual({ ok: false, reason: 'unknown-routes', unknown: ['us-east-1:us.anthropic.claude-sonnet-5-5-v1:0'] });
  });

  it('refuses when there is no identity or no routes', async () => {
    const d = await discovery();
    expect(buildPlan({}, { ...d, identity: null })).toEqual({ ok: false, reason: 'no-identity' });
    expect(buildPlan({}, { ...d, models: d.models.map(m => ({ ...m, routes: [] })) })).toEqual({ ok: false, reason: 'no-routes' });
  });

  it('produces a stable hash independent of selection order and plan time', async () => {
    const d = await discovery();
    const keys = [
      routeKey('us-east-1', 'us.anthropic.claude-haiku-4-5-20251001-v1:0'),
      routeKey('us-east-1', 'global.anthropic.claude-sonnet-5-5-v1:0'),
    ];
    const a = buildPlan({ routeKeys: keys }, d, { now: NOW });
    const b = buildPlan({ routeKeys: [...keys].reverse() }, d, { now: new Date('2027-01-01T00:00:00Z') });
    const c = buildPlan({}, d, { now: NOW });
    if (!a.ok || !b.ok || !c.ok) throw new Error('expected plans');
    expect(a.plan.planHash).toBe(b.plan.planHash);
    expect(a.plan.planHash).toBe(c.plan.planHash);
    expect(a.plan.planHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes the hash when the route set, identity, region set or cap drifts', async () => {
    const d = await discovery();
    const base = buildPlan({}, d);
    if (!base.ok) throw new Error('expected plan');
    const hash = (r: ReturnType<typeof buildPlan>) => (r.ok ? r.plan.planHash : 'refused');

    const fewer = { ...d, models: d.models.map(m => ({ ...m, routes: m.routes.filter(r => !r.routeId.startsWith('us.')) })) };
    expect(hash(buildPlan({}, fewer))).not.toBe(base.plan.planHash);

    const otherRole = { ...d, identity: { accountId: '123456789012', roleName: 'other-role' } };
    expect(hash(buildPlan({}, otherRole))).not.toBe(base.plan.planHash);

    const otherAccount = { ...d, identity: { accountId: '999999999999', roleName: 'example-role' } };
    expect(hash(buildPlan({}, otherAccount))).not.toBe(base.plan.planHash);

    const otherRegions = { ...d, regions: ['us-east-1', 'us-west-2'] };
    expect(hash(buildPlan({}, otherRegions))).not.toBe(base.plan.planHash);

    expect(hash(buildPlan({}, d, { cap: 10 }))).not.toBe(base.plan.planHash);
  });
});

describe('module boundary', () => {
  it('imports no runtime (spend-capable) client and no IAM client', () => {
    const src = readFileSync(new URL('./discovery.ts', import.meta.url), 'utf8');
    const imports = src.split('\n').filter(l => /^\s*\} from |^import /.test(l)).join('\n');
    expect(imports).not.toMatch(/client-bedrock-runtime/);
    expect(imports).not.toMatch(/client-iam/);
    expect(imports).not.toMatch(/Converse|InvokeModel/);
  });
});
