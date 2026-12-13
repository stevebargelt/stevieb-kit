// The commands as the owner runs them: the committed bundle (pulse.cjs) with plain node, so main.ts's wiring of
// flags and environment (--json, --sample, PULSE_PORT, CLAUDE_CONFIG_DIR, PULSE_CODE_ROOT) is what is tested.

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const BUNDLE = fileURLToPath(new URL('./pulse.cjs', import.meta.url));
let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-cli-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

/** Runs the bundle with no `gh` on PATH and a made-up home, so nothing of this machine is read. */
const env = (extra: Record<string, string> = {}) => ({ PATH: '', HOME: path.join(dir, 'home'), ...extra });

/** A free port on 127.0.0.1. */
const freePort = () =>
  new Promise<number>((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(p));
    });
  });

describe('pulse', () => {
  it('--sample --json prints the sample reading', () => {
    const out = JSON.parse(execFileSync(process.execPath, [BUNDLE, '--sample', '--json'], { env: env(), encoding: 'utf8' }));
    expect(out).toMatchObject({ sample: true, ready: true });
    expect(out.lanes.length).toBeGreaterThan(0);
  });

  it('--json reads sessions from $CLAUDE_CONFIG_DIR, names the project under $PULSE_CODE_ROOT, and says GitHub has no token', () => {
    const claude = path.join(dir, 'claude');
    const root = path.join(dir, 'src');
    fs.mkdirSync(path.join(claude, 'projects', 'p'), { recursive: true });
    const ts = new Date().toISOString();
    fs.writeFileSync(path.join(claude, 'projects', 'p', 's1.jsonl'), JSON.stringify({ timestamp: ts, cwd: path.join(root, 'acorn', 'web'), aiTitle: 'Fix it' }) + '\n');
    const out = JSON.parse(
      execFileSync(process.execPath, [BUNDLE, '--json'], { env: env({ CLAUDE_CONFIG_DIR: claude, PULSE_CODE_ROOT: root }), encoding: 'utf8' }),
    );
    expect(out).toMatchObject({ sample: false, ready: true, errors: ['github: no GitHub token: run `gh auth login`'] });
    expect(out.sessions).toEqual([expect.objectContaining({ kind: 'claude', project: 'acorn', title: 'Fix it', state: 'working' })]);
  });

  it('serves on $PULSE_PORT, bound to 127.0.0.1', async () => {
    const port = await new Promise<number>((resolve) => {
      const s = net.createServer().listen(0, '127.0.0.1', () => {
        const p = (s.address() as net.AddressInfo).port;
        s.close(() => resolve(p));
      });
    });
    const child = spawn(process.execPath, [BUNDLE, '--sample'], { env: env({ PULSE_PORT: String(port) }) });
    try {
      const line = await new Promise<string>((resolve, reject) => {
        child.stdout.on('data', (d: Buffer) => resolve(d.toString()));
        child.on('exit', (code) => reject(new Error(`pulse exited ${code}`)));
      });
      expect(line).toContain(`on http://127.0.0.1:${port}`);
      expect(await (await fetch(`http://127.0.0.1:${port}/api/state`)).json()).toMatchObject({ sample: true });
      // main.ts wires the sample's detail to /api/item.
      expect(await (await fetch(`http://127.0.0.1:${port}/api/item/${encodeURIComponent('example/acorn#39')}`)).json()).toMatchObject({ kind: 'issue', item: { issue: 39 } });
      expect((await fetch(`http://127.0.0.1:${port}/api/item/nope`)).status).toBe(404);
    } finally {
      child.kill();
    }
  });

  it('--sample holds back its pipeline for $PULSE_SAMPLE_PIPELINE_DELAY_MS (the live proof of #81)', async () => {
    const port = await freePort();
    const child = spawn(process.execPath, [BUNDLE, '--sample'], { env: env({ PULSE_PORT: String(port), PULSE_SAMPLE_PIPELINE_DELAY_MS: '600000' }) });
    try {
      await new Promise<string>((resolve, reject) => {
        child.stdout.on('data', (d: Buffer) => resolve(d.toString()));
        child.on('exit', (code) => reject(new Error(`pulse exited ${code}`)));
      });
      const state = await (await fetch(`http://127.0.0.1:${port}/api/state`)).json();
      expect(state).toMatchObject({ sample: true, ready: true, pipelineReady: false, items: [] });
      expect(state.sessions.length).toBeGreaterThan(0);
    } finally {
      child.kill();
    }
  });

  it('logs, once, how long its first reading took (#81)', async () => {
    const port = await freePort();
    const nowhere = path.join(dir, 'none');
    const child = spawn(process.execPath, [BUNDLE], { env: env({ PULSE_PORT: String(port), XDG_CACHE_HOME: path.join(dir, 'cache'), CLAUDE_CONFIG_DIR: nowhere, PULSE_CODE_ROOT: nowhere }) });
    try {
      let out = '';
      await new Promise<void>((resolve, reject) => {
        child.stdout.on('data', (d: Buffer) => {
          out += d.toString();
          if (out.includes(`on http://127.0.0.1:${port}`) && out.includes('first reading')) resolve();
        });
        child.on('exit', (code) => reject(new Error(`pulse exited ${code}`)));
      });
      expect(out).toMatch(/^pulse: first reading \(sessions, agent runs and pipeline\) in \d+\.\d s$/m);
      expect(out.match(/first reading/g)).toHaveLength(1);
    } finally {
      child.kill();
    }
  });

  it('serves the runs in the history store (~/Library/Caches/pulse on macOS, else $XDG_CACHE_HOME/pulse), read before anything is fetched', async () => {
    const port = await freePort();
    const cache = path.join(dir, 'cache');
    const store = process.platform === 'darwin' ? path.join(dir, 'home', 'Library', 'Caches', 'pulse') : path.join(cache, 'pulse');
    fs.mkdirSync(store, { recursive: true });
    const end = new Date(Date.now() - 3 * 24 * 3600_000);
    const stored = { kind: 'run', id: 'o/acorn#job1', project: 'acorn', repo: 'o/acorn', job: 'build', title: 'Three days ago', state: 'done', conclusion: 'success', start: new Date(end.getTime() - 600_000).toISOString(), end: end.toISOString(), url: '', pr: null, step: null };
    fs.writeFileSync(path.join(store, 'history.json'), JSON.stringify({ runs: [stored], jobs: {} }));
    const nowhere = path.join(dir, 'none');
    const child = spawn(process.execPath, [BUNDLE], { env: env({ PULSE_PORT: String(port), XDG_CACHE_HOME: cache, CLAUDE_CONFIG_DIR: nowhere, PULSE_CODE_ROOT: nowhere }) });
    try {
      await new Promise<string>((resolve, reject) => {
        child.stdout.on('data', (d: Buffer) => resolve(d.toString()));
        child.on('exit', (code) => reject(new Error(`pulse exited ${code}`)));
      });
      const state = await (await fetch(`http://127.0.0.1:${port}/api/state`)).json();
      expect(state.runs.map((r: { id: string }) => r.id)).toEqual(['o/acorn#job1']);
    } finally {
      child.kill();
    }
  });
});
