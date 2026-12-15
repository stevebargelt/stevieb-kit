import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sampleState } from './sample.js';
import { buildLanes, packRows } from './state.js';

const t = (h: number) => new Date(Date.parse('2026-01-01T00:00:00Z') + h * 3600_000).toISOString();

describe('packRows', () => {
  it('stacks bars that overlap in time and reuses a row once it is free', () => {
    const { bars, rows } = packRows(
      [
        { id: 'a', start: t(1), end: t(3) },
        { id: 'b', start: t(2), end: t(4) },
        { id: 'c', start: t(3), end: t(5) },
        { id: 'd', start: t(2.5), end: null },
      ],
      Date.parse(t(10)),
    );
    expect(Object.fromEntries(bars.map((b) => [b.id, b.row]))).toEqual({ a: 0, b: 1, d: 2, c: 0 });
    expect(rows).toBe(3);
  });
});

describe('buildLanes', () => {
  it('makes one lane per project, the busiest first, and draws a working session’s last bar to now', () => {
    const now = new Date(t(10));
    const lanes = buildLanes(
      [
        { kind: 'run', id: '1', project: 'quiet', repo: 'o/quiet', job: 'build', title: 'x', state: 'done', conclusion: 'failure', start: t(1), end: t(1.5), url: '', pr: null, step: null, usage: null },
      ],
      [
        { kind: 'claude', id: 's', project: 'busy', cwd: null, title: 'y', state: 'working', lastWrite: t(10), subagents: 0, segments: [{ start: t(2), end: t(3) }, { start: t(8), end: t(9.9) }], lastTool: null, lastText: null },
      ],
      now,
    );
    expect(lanes.map((l) => l.project)).toEqual(['busy', 'quiet']);
    expect(lanes[0].bars.map((b) => [b.state, b.end])).toEqual([['ended', t(3)], ['working', null]]);
    expect(lanes[1].bars[0]).toMatchObject({ failed: true, kind: 'run' });
  });

  it('marks a timed-out run failed, and does not count waiting time as activity', () => {
    const now = new Date(t(10));
    const run = (project: string, state: 'done' | 'waiting', start: number, end: number | null, conclusion: string | null) =>
      ({ kind: 'run' as const, id: project, project, repo: `o/${project}`, job: 'build', title: 'x', state, conclusion, start: t(start), end: end === null ? null : t(end), url: '', pr: null, step: null, usage: null });
    const lanes = buildLanes([run('queued', 'waiting', 0, null, null), run('worked', 'done', 8, 9, 'timed_out')], [], now);
    expect(lanes.map((l) => l.project)).toEqual(['worked', 'queued']);
    expect(lanes[0].bars[0]).toMatchObject({ failed: true });
  });
});

describe('the documented --json shape', () => {
  it('README.md lists exactly the keys a reading has, at the top and for each run, session and lane', () => {
    const readme = fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8');
    const block = /<!-- json-shape -->\s*```jsonc\n([\s\S]*?)```/.exec(readme)![1];
    const shape = JSON.parse(block.replace(/\s+\/\/ .*$/gm, ''));
    const s = sampleState(new Date(t(10)));
    const keys = (o: object) => Object.keys(o).sort();
    expect(keys(shape)).toEqual(keys(s));
    expect(keys(shape.runs[0])).toEqual(keys(s.runs[0]));
    expect(keys(shape.repos[0])).toEqual(keys(s.repos[0]));
    expect(keys(shape.repos[0].holds)).toEqual(keys(s.repos[0].holds!));
    expect(keys(shape.repos[0].holds.reasons[0])).toEqual(keys(s.repos[0].holds!.reasons[0]));
    expect(keys(shape.runs[0].usage)).toEqual(keys(s.runs.find((r) => r.usage)!.usage!));
    expect(keys(shape.sessions[0])).toEqual(keys(s.sessions[0]));
    expect(keys(shape.sessions[0].segments[0])).toEqual(keys(s.sessions[0].segments[0]));
    expect(keys(shape.lanes[0])).toEqual(keys(s.lanes[0]));
    expect(keys(shape.lanes[0].bars[0])).toEqual(keys(s.lanes[0].bars[0]));
    for (const item of s.items) expect(keys(item)).toEqual(keys(shape.items[0]));
    expect(keys(shape.items[0].events[0])).toEqual(keys(s.items[0].events[0]));
    expect(keys(shape.items[0].stuck)).toEqual(keys(s.items.find((i) => i.stuck)!.stuck!));
  });
});

describe('the sample pipeline', () => {
  it('has an item in every stage and one for every stuck rule', () => {
    const s = sampleState(new Date(t(10)));
    expect(new Set(s.items.map((i) => i.stage))).toEqual(new Set(['queued', 'building', 'checks', 'ready', 'review', 'merging', 'owner', 'session', 'parked', 'merged']));
    const why = s.items.map((i) => i.stuck?.why ?? '');
    for (const rule of [/^Queued /, /^Back in the queue for .* after a partial PR$/, /^Green for /, /^Checks red for /, /^Ready for /, /^Labelled agent-working for /, /^Held for a person, or a session agent with the owner's say-so: /,/^Held for a session agent: /, /^Agent parked it/]) {
      expect(why.some((w) => rule.test(w)), String(rule)).toBe(true);
    }
  });
});

describe('the sample usage', () => {
  it('gives most done runs a usage and leaves a few null, and no run still going has one', () => {
    const runs = sampleState(new Date(t(10))).runs;
    const done = runs.filter((r) => r.state === 'done');
    const reported = done.filter((r) => r.usage !== null).length;
    expect(reported).toBeGreaterThan(done.length * 0.8);
    expect(reported).toBeLessThan(done.length);
    expect(runs.filter((r) => r.state !== 'done').every((r) => r.usage === null)).toBe(true);
  });
});
