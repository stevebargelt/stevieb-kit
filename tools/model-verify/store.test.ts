// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFileStore, latestFacts, factsKey } from './store.js';
import { classifyProbe } from './classify.js';
import type { CallerIdentity, ProbeRecord } from './types.js';

const ME: CallerIdentity = { accountId: '123456789012', roleName: 'example-role' };
const OTHER: CallerIdentity = { accountId: '123456789012', roleName: 'other-role' };
const REGION = 'us-east-1';

let dir: string;
let file: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-verify-'));
  file = path.join(dir, 'results.json');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const route = (routeId: string, probe: ProbeRecord) => ({
  modelId: 'anthropic.claude-sonnet-5-5',
  modelName: 'Claude Sonnet 5.5',
  provider: 'Anthropic',
  lifecycle: 'ACTIVE',
  kind: 'profile' as const,
  routeId,
  probe,
});
const ok = (t: string): ProbeRecord => ({ ok: true, attempts: 1, timestamp: t });
const throttled = (t: string): ProbeRecord => ({ ok: false, errorName: 'ThrottlingException', httpStatus: 429, message: 'slow down', attempts: 3, timestamp: t });
/** A clock that reads each given time in turn, then stays on the last. No test reads the wall clock. */
const clock = (...times: string[]) => {
  let i = 0;
  return () => new Date(times[Math.min(i++, times.length - 1)]);
};
const at = (...times: string[]) => ({ now: clock(...times) });
const denied = (t: string, message = 'explicit deny in a service control policy'): ProbeRecord => ({ ok: false, errorName: 'AccessDeniedException', httpStatus: 403, message, attempts: 1, timestamp: t });

describe('file store', () => {
  it('starts empty, with default config, and creates the file only on first write', () => {
    const s = createFileStore(file, at('2026-01-01T00:00:00Z'));
    expect(s.load().facts).toEqual({});
    expect(s.getConfig().providers).toEqual(['Anthropic']);
    expect(fs.existsSync(file)).toBe(false);
    s.recordRunOutcome({ state: 'ok', notChecked: 0 });
    expect(fs.existsSync(file)).toBe(true);
  });

  it('records a probe and keeps it across a new store instance', () => {
    createFileStore(file, at('2026-01-01T00:00:00Z')).recordProbeResults(ME, REGION, [route('us.anthropic.claude-sonnet-5-5', ok('2026-01-01T00:00:00Z'))]);
    const facts = createFileStore(file).load().facts[factsKey(ME, REGION)];
    const r = facts.models[0].routes[0];
    expect(r.lastDefinitive?.ok).toBe(true);
    expect(r.lastVerifiedAt).toBe('2026-01-01T00:00:00Z');
  });

  it('a throttled later run never erases an earlier definitive result', () => {
    const s = createFileStore(file, at('2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'));
    s.recordProbeResults(ME, REGION, [route('r1', ok('2026-01-01T00:00:00Z'))]);
    s.recordProbeResults(ME, REGION, [route('r1', throttled('2026-01-02T00:00:00Z'))]);
    const r = s.load().facts[factsKey(ME, REGION)].models[0].routes[0];
    expect(r.lastDefinitive?.ok).toBe(true);
    expect(r.latestAttempt?.errorName).toBe('ThrottlingException');
    expect(r.lastVerifiedAt).toBe('2026-01-01T00:00:00Z');
  });

  it('a definitive failure replaces a success and clears lastVerifiedAt', () => {
    const s = createFileStore(file, at('2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'));
    s.recordProbeResults(ME, REGION, [route('r1', ok('2026-01-01T00:00:00Z'))]);
    s.recordProbeResults(ME, REGION, [route('r1', denied('2026-01-03T00:00:00Z'))]);
    const r = s.load().facts[factsKey(ME, REGION)].models[0].routes[0];
    expect(classifyProbe(r.lastDefinitive!)).toBe('access denied');
    expect(r.lastVerifiedAt).toBeUndefined();
  });

  it('sanitises messages before they reach disk', () => {
    const leaky = 'User: arn:aws:sts::999988887777:assumed-role/x/jane.doe@example.com is not authorized';
    createFileStore(file, at('2026-01-01T00:00:00Z')).recordProbeResults(ME, REGION, [route('r1', denied('2026-01-01T00:00:00Z', leaky))]);
    const text = fs.readFileSync(file, 'utf-8');
    for (const bad of ['jane.doe', '@example.com', 'assumed-role', 'arn:aws', '999988887777']) expect(text).not.toContain(bad);
  });

  it('keeps identities separate, and the newest write is the latest identity', () => {
    // Both writes inside the same millisecond would tie on the wall clock; the fixed clock orders them.
    const s = createFileStore(file, at('2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.001Z'));
    s.recordProbeResults(ME, REGION, [route('r1', ok('2026-01-01T00:00:00Z'))]);
    s.recordProbeResults(OTHER, REGION, [route('r1', denied('2026-01-02T00:00:00Z'))]);
    expect(Object.keys(s.load().facts)).toHaveLength(2);
    expect(latestFacts(s.load())![0].identity.roleName).toBe('other-role');
  });

  it('carries credentialsExpiredAt forward and records notChecked and a sanitised detail', () => {
    const s = createFileStore(file, at('2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'));
    s.recordRunOutcome({ state: 'credentials-expired', notChecked: 4 });
    const after = s.recordRunOutcome({ state: 'ok', notChecked: 0, detail: 'see arn:aws:iam::123456789012:role/x' });
    expect(after.credentialsExpiredAt).toBe('2026-01-01T00:00:00.000Z');
    expect(after.lastRunAt).toBe('2026-01-02T00:00:00.000Z');
    expect(after.detail).not.toContain('arn:aws');
  });

  it('refuses to overwrite a file it cannot read, and leaves it untouched', () => {
    fs.writeFileSync(file, '{not json');
    const s = createFileStore(file, at('2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'));
    expect(() => s.recordRunOutcome({ state: 'ok' })).toThrow(/not a valid results file/);
    expect(fs.readFileSync(file, 'utf-8')).toBe('{not json');
  });
});
