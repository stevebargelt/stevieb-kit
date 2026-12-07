// @vitest-environment node
// runVerification with every AWS client mocked and a real temp-file store. Nothing reaches AWS.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const runtimeSend = vi.hoisted(() => vi.fn());
const runtimeConfigs = vi.hoisted(() => [] as unknown[]);
const bedrockSend = vi.hoisted(() => vi.fn());
const stsSend = vi.hoisted(() => vi.fn());

vi.mock('@aws-sdk/client-bedrock-runtime', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  BedrockRuntimeClient: vi.fn(function (this: any, config: unknown) { runtimeConfigs.push(config); this.send = runtimeSend; }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ConverseCommand: vi.fn(function (this: any, input: unknown) { this.input = input; }),
}));
vi.mock('@aws-sdk/client-bedrock', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  BedrockClient: vi.fn(function (this: any) { this.send = bedrockSend; }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ListFoundationModelsCommand: vi.fn(function (this: any, i: unknown) { this.cmd = 'models'; this.input = i; }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ListInferenceProfilesCommand: vi.fn(function (this: any, i: unknown) { this.cmd = 'profiles'; this.input = i; }),
}));
vi.mock('@aws-sdk/client-sts', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  STSClient: vi.fn(function (this: any) { this.send = stsSend; }),
  GetCallerIdentityCommand: vi.fn(),
}));

import { runVerification, __resetVerifyStateForTests, PlanDriftError } from './verify.js';
import { buildPlan, discover } from './discovery.js';
import { createFileStore, factsKey } from './store.js';
import { classifyProbe } from './classify.js';

const SONNET = 'anthropic.claude-sonnet-5-5';
const HAIKU = 'anthropic.claude-haiku-5-5';
const fm = (id: string) => `arn:aws:bedrock:us-east-1::foundation-model/${id}`;
const ID = { accountId: '123456789012', roleName: 'example-role' };

function awsError(name: string, message: string, status?: number) {
  return Object.assign(new Error(message), { name, $metadata: { httpStatusCode: status } });
}

let dir: string;
let store: ReturnType<typeof createFileStore>;
const noSleep = async () => {};
const fixedNow = () => Date.parse('2026-01-01T00:00:00Z');

beforeEach(() => {
  __resetVerifyStateForTests();
  runtimeSend.mockReset();
  runtimeConfigs.length = 0;
  stsSend.mockResolvedValue({ Account: ID.accountId, Arn: `arn:aws:sts::${ID.accountId}:assumed-role/${ID.roleName}/session` });
  bedrockSend.mockImplementation(async (cmd: { cmd: string }) =>
    cmd.cmd === 'models'
      ? { modelSummaries: [
          { modelId: SONNET, modelName: 'Sonnet 5.5', providerName: 'Anthropic', modelLifecycle: { status: 'ACTIVE' }, inferenceTypesSupported: [] },
          { modelId: HAIKU, modelName: 'Haiku 5.5', providerName: 'Anthropic', modelLifecycle: { status: 'ACTIVE' }, inferenceTypesSupported: [] },
        ] }
      : { inferenceProfileSummaries: [
          { inferenceProfileId: 'us.anthropic.claude-sonnet-5-5', status: 'ACTIVE', models: [{ modelArn: fm(SONNET) }] },
          { inferenceProfileId: 'us.anthropic.claude-haiku-5-5', status: 'ACTIVE', models: [{ modelArn: fm(HAIKU) }] },
        ] },
  );
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-verify-'));
  store = createFileStore(path.join(dir, 'results.json'), { now: () => new Date('2026-01-01T00:00:00Z') });
  store.setConfig({ regions: ['us-east-1'], providers: ['Anthropic'] });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

async function planHash() {
  const built = buildPlan({}, await discover(store.getConfig()));
  if (!built.ok) throw new Error('no plan');
  return built.plan.planHash;
}
const statusOf = (routeId: string) => {
  for (const m of store.load().facts[factsKey(ID, 'us-east-1')].models)
    for (const r of m.routes) if (r.routeId === routeId) return classifyProbe((r.lastDefinitive ?? r.latestAttempt)!);
};

describe('runVerification', () => {
  it('sends one minimal Converse call per route with SDK retries off, and saves the facts to the file', async () => {
    runtimeSend.mockResolvedValue({});
    const r = await runVerification({ selection: {}, planHash: await planHash() }, { store, sleep: noSleep, now: fixedNow });
    expect(r.outcome).toBe('completed');
    expect(r.callsMade).toBe(2);
    const inputs = runtimeSend.mock.calls.map((c) => c[0].input);
    expect(inputs.map((i) => i.modelId).sort()).toEqual(['us.anthropic.claude-haiku-5-5', 'us.anthropic.claude-sonnet-5-5']);
    for (const i of inputs) {
      expect(i.inferenceConfig).toEqual({ maxTokens: 1 });
      expect(i.messages).toEqual([{ role: 'user', content: [{ text: 'Hi' }] }]);
    }
    expect((runtimeConfigs[0] as { maxAttempts: number }).maxAttempts).toBe(1);
    expect(statusOf('us.anthropic.claude-sonnet-5-5')).toBe('verified usable');
    expect(store.load().runState?.state).toBe('ok');
  });

  it('records an organisation-policy denial as access denied', async () => {
    runtimeSend.mockImplementation(async (cmd: { input: { modelId: string } }) => {
      if (cmd.input.modelId.includes('sonnet')) throw awsError('AccessDeniedException', 'with an explicit deny in a service control policy', 403);
      return {};
    });
    await runVerification({ selection: {}, planHash: await planHash() }, { store, sleep: noSleep, now: fixedNow });
    expect(statusOf('us.anthropic.claude-sonnet-5-5')).toBe('access denied');
    expect(statusOf('us.anthropic.claude-haiku-5-5')).toBe('verified usable');
  });

  it('retries a throttled route with backoff, counting every attempt', async () => {
    let n = 0;
    runtimeSend.mockImplementation(async (cmd: { input: { modelId: string } }) => {
      if (cmd.input.modelId.includes('sonnet') && n++ < 2) throw awsError('ThrottlingException', 'slow', 429);
      return {};
    });
    const r = await runVerification({ selection: {}, planHash: await planHash() }, { store, sleep: noSleep, now: fixedNow, random: () => 0.5 });
    expect(r.callsMade).toBe(4); // sonnet x3, haiku x1
    expect(statusOf('us.anthropic.claude-sonnet-5-5')).toBe('verified usable');
  });

  it('aborts on a credential error and leaves unprobed routes unchecked', async () => {
    runtimeSend.mockRejectedValue(awsError('ExpiredTokenException', 'The security token included in the request is expired'));
    const r = await runVerification({ selection: {}, planHash: await planHash() }, { store, sleep: noSleep, now: fixedNow });
    expect(r.outcome).toBe('credentials-expired');
    expect(store.load().runState?.state).toBe('credentials-expired');
  });

  it('refuses a stale plan hash before any model call', async () => {
    await expect(runVerification({ selection: {}, planHash: 'not-the-hash' }, { store, sleep: noSleep, now: fixedNow })).rejects.toBeInstanceOf(PlanDriftError);
    expect(runtimeSend).not.toHaveBeenCalled();
  });

  it('makes no model call and stores no facts when credentials are already expired', async () => {
    stsSend.mockRejectedValue(awsError('ExpiredToken', 'The security token included in the request is expired'));
    const r = await runVerification({ selection: {}, planHash: 'x' }, { store, sleep: noSleep, now: fixedNow });
    expect(r.outcome).toBe('credentials-expired');
    expect(runtimeSend).not.toHaveBeenCalled();
    expect(store.load().facts).toEqual({});
  });
});
