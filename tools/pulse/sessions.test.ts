import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { projectFromCwd, sessionState, SessionSource, splitSegments } from './sessions.js';

describe('sessionState', () => {
  const now = 1_000_000_000;
  it('is working within 90 s of the last write, idle within 30 min, else ended', () => {
    expect(sessionState(now - 90_000, now)).toBe('working');
    expect(sessionState(now - 91_000, now)).toBe('idle');
    expect(sessionState(now - 30 * 60_000, now)).toBe('idle');
    expect(sessionState(now - 30 * 60_000 - 1, now)).toBe('ended');
  });
});

describe('splitSegments', () => {
  const m = (min: number) => Date.parse('2026-01-01T10:00:00Z') + min * 60_000;
  const iso = (min: number) => new Date(m(min)).toISOString();
  it('splits at gaps over 10 minutes', () => {
    expect(splitSegments([m(0), m(5), m(15), m(26), m(30)])).toEqual([
      { start: iso(0), end: iso(15) },
      { start: iso(26), end: iso(30) },
    ]);
  });
  it('makes every bar at least a minute long, and sorts first', () => {
    expect(splitSegments([m(40), m(0)])).toEqual([
      { start: iso(0), end: iso(1) },
      { start: iso(40), end: iso(41) },
    ]);
    expect(splitSegments([])).toEqual([]);
  });
});

describe('projectFromCwd', () => {
  it('takes the app from a worktree, then from the code root, else the folder name', () => {
    expect(projectFromCwd('/home/o/code/worktrees/acorn/feat-x/src', '/home/o/code')).toBe('acorn');
    expect(projectFromCwd('/home/o/code/acorn/src', '/home/o/code/')).toBe('acorn');
    expect(projectFromCwd('/tmp/scratch/birch', '/home/o/code')).toBe('birch');
    expect(projectFromCwd('/home/o/codex/x', '/home/o/code')).toBe('x');
    expect(projectFromCwd(null, '/home/o/code')).toBe('unknown');
  });
});

describe('SessionSource', () => {
  let home: string;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-home-'));
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  const write = (file: string, text: string, mtime: Date) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    fs.utimesSync(file, mtime, mtime);
  };

  it('finds Claude and Codex transcripts changed in the last 24 h, with titles, state and working subagents', () => {
    const now = new Date('2026-03-05T12:00:00Z');
    const ago = (ms: number) => new Date(now.getTime() - ms);
    const claude = path.join(home, 'claude');
    const proj = path.join(claude, 'projects', '-home-o-code-acorn');
    write(
      path.join(proj, 'abc.jsonl'),
      [
        { timestamp: '2026-03-05T11:58:00Z', cwd: '/home/o/code/acorn', aiTitle: 'AI title' },
        { timestamp: '2026-03-05T11:59:30Z', customTitle: 'My title' },
        { timestamp: '2026-03-03T00:00:00Z' },
      ].map((o) => JSON.stringify(o)).join('\n') + '\n',
      ago(30_000),
    );
    write(path.join(proj, 'abc', 'subagents', 'a1.jsonl'), '{}\n', ago(10_000));
    write(path.join(proj, 'abc', 'subagents', 'a2.jsonl'), '{}\n', ago(10 * 60_000));
    write(path.join(proj, 'idle.jsonl'), JSON.stringify({ timestamp: '2026-03-05T11:50:00Z', cwd: '/home/o/code/worktrees/birch/x', aiTitle: 'Idle one' }) + '\n', ago(10 * 60_000));
    write(path.join(proj, 'stale.jsonl'), '{}\n', ago(25 * 3600_000));
    const codex = path.join(home, 'codex');
    write(path.join(codex, 'sessions', '2026', '03', '04', 'rollout-1.jsonl'), JSON.stringify({ timestamp: '2026-03-04T23:00:00Z', payload: { cwd: '/srv/cedar' } }) + '\n', ago(13 * 3600_000));

    const src = new SessionSource({ claudeDir: claude, codexDir: codex, codeRoot: '/home/o/code' });
    const got = src.read(now).sort((a, b) => a.id.localeCompare(b.id));
    expect(got.map((s) => [s.kind, s.id, s.project, s.title, s.state, s.subagents])).toEqual([
      ['claude', 'abc', 'acorn', 'My title', 'working', 1],
      ['claude', 'idle', 'birch', 'Idle one', 'idle', 0],
      ['codex', 'rollout-1', 'cedar', 'Codex session', 'ended', 0],
    ]);
    // the timestamp older than 24 h is dropped from the bars
    expect(got[0].segments).toEqual([{ start: '2026-03-05T11:58:00.000Z', end: '2026-03-05T11:59:30.000Z' }]);
  });
});
