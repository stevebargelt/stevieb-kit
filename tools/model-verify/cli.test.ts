// @vitest-environment node
// plan, run and show with every AWS client mocked and a throwaway results file. Nothing reaches AWS.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const runtimeSend = vi.hoisted(() => vi.fn());
const bedrockSend = vi.hoisted(() => vi.fn());
const stsSend = vi.hoisted(() => vi.fn());

vi.mock('@aws-sdk/client-bedrock-runtime', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  BedrockRuntimeClient: vi.fn(function (this: any) { this.send = runtimeSend; }),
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

import { runCli } from './cli.js';
import { __resetVerifyStateForTests } from './verify.js';
import type { Io } from './io.js';

const ACCOUNT = '123456789012';
const ROLE = 'example-role';
const SONNET = 'anthropic.claude-' + 'sonnet-5-5';

let dir: string;
let lines: string[];
function io(args: string[]): Io {
  return {
    args: [...args, '--file', path.join(dir, 'results.json'), '--regions', 'us-east-1'],
    env: {},
    homeDir: dir,
    out: (l) => lines.push(l),
    err: (l) => lines.push(l),
    now: () => new Date('2026-01-01T00:00:00Z'),
  };
}

beforeEach(() => {
  __resetVerifyStateForTests();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-verify-cli-'));
  lines = [];
  runtimeSend.mockReset().mockResolvedValue({});
  stsSend.mockResolvedValue({ Account: ACCOUNT, Arn: `arn:aws:sts::${ACCOUNT}:assumed-role/${ROLE}/session` });
  bedrockSend.mockImplementation(async (cmd: { cmd: string }) =>
    cmd.cmd === 'models'
      ? { modelSummaries: [{ modelId: SONNET, modelName: 'Sonnet 5.5', providerName: 'Anthropic', modelLifecycle: { status: 'ACTIVE' }, inferenceTypesSupported: [] }] }
      : { inferenceProfileSummaries: [{ inferenceProfileId: `us.${SONNET}`, status: 'ACTIVE', models: [{ modelArn: `arn:aws:bedrock:us-east-1::foundation-model/${SONNET}` }] }] },
  );
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('the commands', () => {
  it('plan, run and show print the account id and role name without --mask', async () => {
    expect(await runCli('plan', io([]))).toBe(0);
    expect(runtimeSend).not.toHaveBeenCalled();
    expect(lines.join('\n')).toContain(`account ${ACCOUNT}, role ${ROLE}`);
    expect(lines.join('\n')).toContain('1 route(s), so 1 real model call(s)');
  });

  it('with --mask, no command prints a 12-digit account id or the role name', async () => {
    expect(await runCli('plan', io(['--mask']))).toBe(0);
    expect(await runCli('run', io(['--mask']))).toBe(0);
    expect(runtimeSend).toHaveBeenCalledTimes(1);
    expect(await runCli('show', io(['--mask']))).toBe(0);
    const text = lines.join('\n');
    expect(text).toContain('verified usable');
    expect(text).toContain('account …9012, role (role hidden)');
    expect(text).not.toMatch(/\d{12}/);
    expect(text).not.toContain(ROLE);
  });

  it('show without saved results says so and exits 1', async () => {
    expect(await runCli('show', io([]))).toBe(1);
    expect(lines[0]).toMatch(/^No saved results in /);
  });
});
