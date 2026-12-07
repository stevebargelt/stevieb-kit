// @vitest-environment node
// check and sync against a throwaway home and a made-up results file. No AWS, no wall clock.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCheck, runSync } from './sync.js';
import { createFileStore } from './store.js';
import type { Io } from './io.js';
import type { ProbeRecord } from './types.js';

const T = '2026-01-01T00:00:00Z';
const NOW = new Date('2026-01-02T03:04:05Z');
const ok: ProbeRecord = { ok: true, attempts: 1, timestamp: T };
const denied: ProbeRecord = { ok: false, errorName: 'AccessDeniedException', httpStatus: 403, message: 'explicit deny', attempts: 1, timestamp: T };
const route = (family: string, version: string, probe: ProbeRecord) => ({
  modelId: `anthropic.claude-${family}-${version}`,
  modelName: `${family} ${version}`,
  provider: 'Anthropic',
  lifecycle: 'ACTIVE',
  kind: 'profile' as const,
  routeId: `us.anthropic.claude-${family}-${version}`,
  probe,
});

let home: string;
let results: string;
let lines: string[];

function io(args: string[], env: Record<string, string | undefined> = {}): Io {
  return { args: [...args, '--file', results], env, homeDir: home, out: (l) => lines.push(l), err: (l) => lines.push(l), now: () => NOW };
}
const claudeDir = () => path.join(home, '.claude');
const settingsPath = () => path.join(claudeDir(), 'settings.json');
const writeSettings = (settings: unknown, dir = claudeDir()) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(settings, null, 2) + '\n');
};
const backups = (dir = claudeDir()) => fs.readdirSync(dir).filter((f) => f.includes('.bak-'));
const BEDROCK_SETTINGS = {
  model: 'opus',
  permissions: { allow: ['Bash(ls)'] },
  env: { CLAUDE_CODE_USE_BEDROCK: '1', AWS_PROFILE: 'work', ANTHROPIC_DEFAULT_SONNET_MODEL: 'old' },
};

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'model-verify-home-'));
  results = path.join(home, 'results.json');
  lines = [];
  // Sonnet and Haiku usable; Opus and Fable denied. Two of each usable family: the newest must win.
  createFileStore(results, { now: () => new Date(T) }).recordProbeResults({ accountId: '123456789012', roleName: 'example-role' }, 'us-east-1', [
    route('sonnet', '5-5', ok),
    route('sonnet', '5', ok),
    route('haiku', '5-5', ok),
    route('haiku', '4-5', ok),
    route('opus', '5-5', denied),
    route('fable', '5-2', denied),
  ]);
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe('the Bedrock guard', () => {
  it('refuses a write when Claude Code is not on Bedrock: exit 1, settings byte-for-byte unchanged, no backup', () => {
    writeSettings({ model: 'opus', env: { AWS_PROFILE: 'work' } });
    const before = fs.readFileSync(settingsPath());
    expect(runSync(io(['--write']))).toBe(1);
    expect(fs.readFileSync(settingsPath()).equals(before)).toBe(true);
    expect(backups()).toEqual([]);
    expect(lines).toEqual([expect.stringMatching(/^Claude Code is not on Bedrock here .*nothing was written\.$/)]);
  });

  it('refuses the dry run the same way, and check says so too', () => {
    writeSettings({ env: { CLAUDE_CODE_USE_BEDROCK: '0' } });
    expect(runSync(io([]))).toBe(1);
    expect(runCheck(io([]))).toBe(1);
    expect(lines).toHaveLength(2);
    expect(lines.every((l) => l.startsWith('Claude Code is not on Bedrock here'))).toBe(true);
  });

  it('refuses a missing settings file in one plain sentence, not a stack trace', () => {
    expect(runSync(io(['--write'], { CLAUDE_CODE_USE_BEDROCK: '1' }))).toBe(1);
    expect(lines).toEqual([expect.stringMatching(/^No Claude Code settings file at .*nothing was written\.$/)]);
    expect(fs.existsSync(claudeDir())).toBe(false);
  });

  it('accepts Bedrock turned on in the shell instead of the settings file', () => {
    writeSettings({ env: {} });
    expect(runCheck(io([], { CLAUDE_CODE_USE_BEDROCK: 'true' }))).toBe(0);
    expect(runSync(io([], { CLAUDE_CODE_USE_BEDROCK: 'true' }))).toBe(0);
  });

  it('refuses when the shell turns Bedrock on but the settings file turns it off, since the file wins', () => {
    writeSettings({ env: { CLAUDE_CODE_USE_BEDROCK: '0' } });
    const before = fs.readFileSync(settingsPath());
    expect(runSync(io(['--write'], { CLAUDE_CODE_USE_BEDROCK: '1' }))).toBe(1);
    expect(runCheck(io([], { CLAUDE_CODE_USE_BEDROCK: '1' }))).toBe(1);
    expect(fs.readFileSync(settingsPath())).toEqual(before);
    expect(backups()).toEqual([]);
  });
});

describe('sync on Bedrock', () => {
  it('dry run changes nothing; the write pins the aliases and keeps everything else; a second write changes nothing', () => {
    writeSettings(BEDROCK_SETTINGS);
    const before = fs.readFileSync(settingsPath());

    expect(runSync(io([]))).toBe(0);
    expect(fs.readFileSync(settingsPath()).equals(before)).toBe(true);
    expect(backups()).toEqual([]);

    expect(runSync(io(['--write']))).toBe(0);
    expect(backups()).toEqual(['settings.json.bak-2026-01-02T03-04-05-000Z']);
    expect(fs.readFileSync(path.join(claudeDir(), backups()[0])).equals(before)).toBe(true);
    const after = JSON.parse(fs.readFileSync(settingsPath(), 'utf-8'));
    const sonnet = 'us.anthropic.claude-' + 'sonnet-5-5';
    expect(after.env).toEqual({
      CLAUDE_CODE_USE_BEDROCK: '1',
      AWS_PROFILE: 'work',
      ANTHROPIC_DEFAULT_OPUS_MODEL: sonnet,
      ANTHROPIC_DEFAULT_OPUS_MODEL_NAME: 'Sonnet 5.5',
      ANTHROPIC_DEFAULT_OPUS_MODEL_DESCRIPTION: 'Opus unavailable — using Sonnet 5.5',
      ANTHROPIC_DEFAULT_FABLE_MODEL: sonnet,
      ANTHROPIC_DEFAULT_FABLE_MODEL_NAME: 'Sonnet 5.5',
      ANTHROPIC_DEFAULT_FABLE_MODEL_DESCRIPTION: 'Fable unavailable — using Sonnet 5.5',
      ANTHROPIC_DEFAULT_SONNET_MODEL: sonnet,
      ANTHROPIC_DEFAULT_SONNET_MODEL_NAME: 'Sonnet 5.5',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'us.anthropic.claude-' + 'haiku-5-5',
      ANTHROPIC_DEFAULT_HAIKU_MODEL_NAME: 'Haiku 5.5',
    });
    const { env: _env, ...rest } = after;
    const { env: _was, ...restBefore } = BEDROCK_SETTINGS;
    expect(rest).toEqual(restBefore);

    const written = fs.readFileSync(settingsPath());
    lines = [];
    expect(runSync(io(['--write']))).toBe(0);
    expect(fs.readFileSync(settingsPath()).equals(written)).toBe(true);
    expect(backups()).toHaveLength(1);
    expect(lines.at(-1)).toMatch(/already matches\. Nothing to change\.$/);
  });

  it("deletes Claude Code's remembered refusals after a write that changed something, and only then", () => {
    writeSettings(BEDROCK_SETTINGS);
    const cache = path.join(claudeDir(), 'cache', 'model-access.json');
    fs.mkdirSync(path.dirname(cache), { recursive: true });

    fs.writeFileSync(cache, '{}');
    expect(runSync(io([]))).toBe(0);
    expect(fs.existsSync(cache)).toBe(true); // a dry run leaves it

    expect(runSync(io(['--write']))).toBe(0);
    expect(fs.existsSync(cache)).toBe(false);
    expect(lines.some((l) => l.startsWith(`Deleted ${cache}`))).toBe(true);

    fs.writeFileSync(cache, '{}');
    expect(runSync(io(['--write']))).toBe(0); // nothing changed this time
    expect(fs.existsSync(cache)).toBe(true);
  });

  it('a write without the cache file is not an error', () => {
    writeSettings(BEDROCK_SETTINGS);
    expect(runSync(io(['--write']))).toBe(0);
    expect(lines.some((l) => l.startsWith('Deleted'))).toBe(false);
  });

  it('reads and writes $CLAUDE_CONFIG_DIR when it is set, and leaves ~/.claude untouched', () => {
    const configDir = path.join(home, 'elsewhere');
    writeSettings(BEDROCK_SETTINGS, configDir);
    writeSettings({ env: { CLAUDE_CODE_USE_BEDROCK: '1' } }); // ~/.claude, which must not be read or written
    const homeBefore = fs.readFileSync(settingsPath());
    const cache = path.join(configDir, 'cache', 'model-access.json');
    fs.mkdirSync(path.dirname(cache), { recursive: true });
    fs.writeFileSync(cache, '{}');
    const homeCache = path.join(claudeDir(), 'cache', 'model-access.json');
    fs.mkdirSync(path.dirname(homeCache), { recursive: true });
    fs.writeFileSync(homeCache, '{}');

    expect(runSync(io(['--write'], { CLAUDE_CONFIG_DIR: configDir }))).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(configDir, 'settings.json'), 'utf-8')).env.ANTHROPIC_DEFAULT_HAIKU_MODEL).toContain('haiku');
    expect(backups(configDir)).toHaveLength(1);
    expect(fs.existsSync(cache)).toBe(false);
    expect(fs.readFileSync(settingsPath()).equals(homeBefore)).toBe(true);
    expect(backups()).toEqual([]);
    expect(fs.existsSync(homeCache)).toBe(true);
  });

  it('never prints the account id or the role name', () => {
    writeSettings(BEDROCK_SETTINGS);
    runSync(io([]));
    runSync(io(['--write']));
    const text = lines.join('\n');
    expect(text).not.toMatch(/\d{12}/);
    expect(text).not.toContain('example-role');
  });
});
