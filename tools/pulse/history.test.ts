import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HistoryFile, historyPath, KEEP_MS, mergeHistory, parseHistory, pruneHistory, type History } from './history.js';
import type { AgentRun, GhJob } from './runs.js';

const now = new Date('2026-03-05T12:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
const H = 3600_000;
const run = (id: string, endAgo: number | null, extra: Partial<AgentRun> = {}): AgentRun => ({
  kind: 'run', id, project: 'acorn', repo: 'o/acorn', job: 'build', title: `t ${id}`,
  state: endAgo === null ? 'working' : 'done', conclusion: endAgo === null ? null : 'success',
  start: ago((endAgo ?? 0) + H), end: endAgo === null ? null : ago(endAgo), url: 'u', pr: null, step: null, usage: null, ...extra,
});
const job = (id: number): GhJob => ({ id, name: 'implement', status: 'completed', conclusion: 'success', started_at: null, completed_at: null, html_url: null, steps: [{ name: 'Run anthropics/claude-code-action@v1' }] });

describe('mergeHistory', () => {
  it('keeps completed runs and their jobs, oldest first, and leaves out runs still going', () => {
    const h = mergeHistory({ runs: [], jobs: {} }, [run('b', H), run('a', 3 * H), run('live', null)], { b: job(2), live: job(9) }, now);
    expect(h.runs.map((r) => r.id)).toEqual(['a', 'b']);
    expect(Object.keys(h.jobs)).toEqual(['b']);
  });

  it('replaces a stored run with a newer reading of the same id, and adds new ones', () => {
    const first = mergeHistory({ runs: [], jobs: {} }, [run('a', 2 * H)], {}, now);
    const h = mergeHistory(first, [run('a', 2 * H, { title: 'renamed' }), run('c', H)], { c: job(3) }, now);
    expect(h.runs.map((r) => [r.id, r.title])).toEqual([['a', 'renamed'], ['c', 't c']]);
    expect(h.jobs.c.id).toBe(3);
  });

  it('drops runs that ended more than 8 days ago, and their jobs', () => {
    const h = mergeHistory({ runs: [run('old', KEEP_MS + H)], jobs: { old: job(1) } }, [run('new', H)], {}, now);
    expect(h.runs.map((r) => r.id)).toEqual(['new']);
    expect(h.jobs).toEqual({});
    expect(pruneHistory({ runs: [run('edge', KEEP_MS - 1)], jobs: {} }, now).runs).toHaveLength(1);
  });
});

describe('parseHistory', () => {
  it('reads a store it wrote', () => {
    const h: History = { runs: [run('a', H)], jobs: { a: job(1) } };
    expect(parseHistory(JSON.stringify(h))).toEqual(h);
  });

  it('keeps a stored run’s usage, and null (reported nothing); a run stored before usage, or with a usage that is not one, has no usage key, so it is read again', () => {
    const usage = { turns: 41, costUsd: 1.23, input: 812_345, output: 20_311, durationMs: 604_000 };
    const { usage: _none, ...before } = run('before', H);
    const runs = [run('a', H, { usage }), run('b', H), before, { ...run('bad', H), usage: { turns: 'many' } }];
    const got = parseHistory(JSON.stringify({ runs, jobs: {} })).runs;
    expect(got.map((r) => [r.id, 'usage' in r ? r.usage : 'absent'])).toEqual([['a', usage], ['b', null], ['before', 'absent'], ['bad', 'absent']]);
  });

  it('ignores a corrupt or foreign file as an empty history', () => {
    for (const text of ['', '{"runs":[', 'null', '[]', '{"runs":{},"jobs":{}}', '{"runs":[],"jobs":[]}']) expect(parseHistory(text)).toEqual({ runs: [], jobs: {} });
    expect(parseHistory(JSON.stringify({ runs: [run('a', H), { id: 'half' }, null], jobs: {} })).runs.map((r) => r.id)).toEqual(['a']);
  });

  it('drops a stored job whose steps are not a list of steps, so the drawer never maps over them', () => {
    const jobs = { a: job(1), b: { ...job(2), steps: 5 }, c: null, d: { ...job(4), steps: [null] }, e: 'x' };
    expect(Object.keys(parseHistory(JSON.stringify({ runs: [run('a', H)], jobs })).jobs)).toEqual(['a']);
  });
});

describe('historyPath', () => {
  it('is ~/Library/Caches/pulse on macOS and $XDG_CACHE_HOME/pulse (else ~/.cache/pulse) elsewhere', () => {
    expect(historyPath('darwin', '/Users/o', { XDG_CACHE_HOME: '/x' })).toBe('/Users/o/Library/Caches/pulse/history.json');
    expect(historyPath('linux', '/home/o', { XDG_CACHE_HOME: '/x/cache' })).toBe('/x/cache/pulse/history.json');
    expect(historyPath('linux', '/home/o', {})).toBe('/home/o/.cache/pulse/history.json');
  });
});

describe('HistoryFile', () => {
  let dir: string;
  beforeEach(() => (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-hist-'))));
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('saves into a folder it makes, and loads what it saved', () => {
    const f = new HistoryFile(path.join(dir, 'pulse', 'history.json'));
    expect(f.load()).toEqual({ runs: [], jobs: {} });
    const h = { runs: [run('a', H)], jobs: {} };
    f.save(h);
    expect(f.load()).toEqual(h);
    expect(fs.readdirSync(path.join(dir, 'pulse'))).toEqual(['history.json']);
  });

  it('loads a corrupt store as empty, and rebuilds it at the next save', () => {
    const file = path.join(dir, 'history.json');
    fs.writeFileSync(file, '{"runs":[{"id":');
    const f = new HistoryFile(file);
    expect(f.load()).toEqual({ runs: [], jobs: {} });
    f.save(mergeHistory(f.load(), [run('a', H)], {}, now));
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).runs).toHaveLength(1);
  });
});
