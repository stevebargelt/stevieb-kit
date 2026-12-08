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

  it('finds Claude and Codex transcripts changed in the last 7 days, with titles, state and working subagents', () => {
    const now = new Date('2026-03-05T12:00:00Z');
    const ago = (ms: number) => new Date(now.getTime() - ms);
    const claude = path.join(home, 'claude');
    const proj = path.join(claude, 'projects', '-home-o-code-acorn');
    write(
      path.join(proj, 'abc.jsonl'),
      [
        { timestamp: '2026-03-05T11:58:00Z', cwd: '/home/o/code/acorn', aiTitle: 'AI title' },
        { timestamp: '2026-03-05T11:59:30Z', customTitle: 'My title' },
        { timestamp: '2026-02-20T00:00:00Z' },
      ].map((o) => JSON.stringify(o)).join('\n') + '\n',
      ago(30_000),
    );
    write(path.join(proj, 'abc', 'subagents', 'a1.jsonl'), '{}\n', ago(10_000));
    write(path.join(proj, 'abc', 'subagents', 'a2.jsonl'), '{}\n', ago(10 * 60_000));
    write(path.join(proj, 'idle.jsonl'), JSON.stringify({ timestamp: '2026-03-05T11:50:00Z', cwd: '/home/o/code/worktrees/birch/x', aiTitle: 'Idle one' }) + '\n', ago(10 * 60_000));
    write(path.join(proj, 'stale.jsonl'), '{}\n', ago(8 * 24 * 3600_000));
    write(path.join(proj, 'lastweek.jsonl'), JSON.stringify({ timestamp: '2026-02-27T10:00:00Z', cwd: '/home/o/code/acorn', aiTitle: 'Six days ago' }) + '\n', ago(6 * 24 * 3600_000));
    const codex = path.join(home, 'codex');
    write(path.join(codex, 'sessions', '2026', '03', '04', 'rollout-1.jsonl'), JSON.stringify({ timestamp: '2026-03-04T23:00:00Z', payload: { cwd: '/srv/cedar' } }) + '\n', ago(13 * 3600_000));
    write(path.join(codex, 'sessions', '2026', '02', '26', 'rollout-old.jsonl'), JSON.stringify({ timestamp: '2026-02-26T13:00:00Z', payload: { cwd: '/srv/cedar' } }) + '\n', ago(6.9 * 24 * 3600_000));
    write(path.join(codex, 'sessions', '2026', '02', '25', 'rollout-gone.jsonl'), JSON.stringify({ timestamp: '2026-02-25T13:00:00Z', payload: { cwd: '/srv/cedar' } }) + '\n', ago(6.9 * 24 * 3600_000));

    const src = new SessionSource({ claudeDir: claude, codexDir: codex, codeRoot: '/home/o/code' });
    const got = src.read(now).sort((a, b) => a.id.localeCompare(b.id));
    expect(got.map((s) => [s.kind, s.id, s.project, s.title, s.state, s.subagents])).toEqual([
      ['claude', 'abc', 'acorn', 'My title', 'working', 1],
      ['claude', 'idle', 'birch', 'Idle one', 'idle', 0],
      ['claude', 'lastweek', 'acorn', 'Six days ago', 'ended', 0],
      ['codex', 'rollout-1', 'cedar', 'Codex session', 'ended', 0],
      // Codex: today's folder and the 7 days before, not the 8th.
      ['codex', 'rollout-old', 'cedar', 'Codex session', 'ended', 0],
    ]);
    // the timestamp older than 7 days is dropped from the bars
    expect(got[0].segments).toEqual([{ start: '2026-03-05T11:58:00.000Z', end: '2026-03-05T11:59:30.000Z' }]);
  });

  it('keeps the latest tool call and assistant text for the cards, and serves usage and the latest activity on demand', () => {
    const now = new Date('2026-03-05T12:00:00Z');
    const claude = path.join(home, 'claude');
    const file = path.join(claude, 'projects', '-home-o-code-acorn', 'sess.jsonl');
    const usage = { input_tokens: 2, cache_read_input_tokens: 100, cache_creation_input_tokens: 0, output_tokens: 4 };
    write(
      file,
      [
        { type: 'user', timestamp: '2026-03-05T11:59:00Z', cwd: '/home/o/code/acorn', message: { content: 'Fix the build' } },
        { type: 'assistant', timestamp: '2026-03-05T11:59:10Z', message: { id: 'm1', model: 'claude-y', content: [{ type: 'text', text: 'Looking.' }], usage } },
        { type: 'assistant', timestamp: '2026-03-05T11:59:10Z', message: { id: 'm1', model: 'claude-y', content: [{ type: 'tool_use', name: 'Bash', input: { command: 'npm test' } }], usage } },
        { type: 'user', timestamp: '2026-03-05T11:59:20Z', message: { content: [{ type: 'tool_result', content: 'ok' }] } },
      ].map((o) => JSON.stringify(o)).join('\n') + '\n',
      new Date(now.getTime() - 30_000),
    );
    const src = new SessionSource({ claudeDir: claude, codexDir: path.join(home, 'codex'), codeRoot: '/home/o/code' });
    const [s] = src.read(now);
    expect([s.lastTool, s.lastText]).toEqual(['Bash · npm test', 'Looking.']);
    expect(src.detail('sess')).toEqual({
      transcript: 'sess.jsonl',
      usage: { turns: 1, tokensIn: 102, tokensOut: 4, context: 102, model: 'claude-y' },
      activity: [
        { who: 'user', text: 'Fix the build' },
        { who: 'assistant', text: 'Looking.' },
        { who: 'tool', text: 'Bash · npm test' },
      ],
    });
    expect(src.detail('nope')).toBeNull();
  });
});
