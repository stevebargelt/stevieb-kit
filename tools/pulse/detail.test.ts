import { describe, expect, it } from 'vitest';
import { itemDetail, ISSUE_RUNS, type DetailSource } from './detail.js';
import { sampleDetail, sampleState } from './sample.js';

const now = new Date('2026-01-02T12:00:00Z');
const src: DetailSource = {
  checkRuns: (id) => [{ name: `checks of ${id}`, state: 'done', durationMs: 1 }],
  steps: (id) => [{ name: `steps of ${id}`, state: 'working', durationMs: 2 }],
  session: (id) => ({ transcript: `${id}.jsonl`, usage: null, activity: [] }),
};

describe('itemDetail', () => {
  const state = sampleState(now);

  it('gives an issue its check runs and its last agent runs, newest first', () => {
    const s = structuredClone(state);
    const base = s.runs.find((r) => r.id === 'sample#w1')!;
    s.runs = s.runs.filter((r) => r === base || r.title !== base.title);
    // Seven runs titled as issue #44 (no pull request): the drawer keeps the newest five.
    s.runs.push(...Array.from({ length: 6 }, (_, i) => ({ ...base, id: `r${i}`, state: 'done' as const, start: new Date(now.getTime() - (i + 2) * 3600_000).toISOString() })));
    const d = itemDetail(s, 'example/acorn#44', src);
    expect(d?.kind).toBe('issue');
    if (d?.kind !== 'issue') return;
    expect(d.runs.map((r) => r.id)).toEqual(['sample#w1', 'r0', 'r1', 'r2', 'r3']);
    expect(d.runs).toHaveLength(ISSUE_RUNS);
    // No pull request, no check runs asked for.
    expect(d.checkRuns).toEqual([]);
    expect(itemDetail(s, 'example/acorn#39', src)).toMatchObject({ checkRuns: [{ name: 'checks of example/acorn#39' }] });
  });

  it('gives an agent run its steps and the pipeline item it is on, by pull request', () => {
    expect(itemDetail(state, 'sample#w2', src)).toMatchObject({ kind: 'run', steps: [{ name: 'steps of sample#w2' }], item: { id: 'example/cedar-api#27', pr: 61 } });
  });

  it('matches a run on an issue’s earlier partial pull request to that issue, both ways', () => {
    const s = structuredClone(state);
    const base = s.runs.find((r) => r.id === 'sample#w2')!;
    // acorn #33's open PR is #46; #43 is its merged partial one.
    s.runs.push({ ...base, id: 'p43', project: 'acorn', repo: 'example/acorn', title: 'First half of bulk invite', state: 'done', pr: 43 });
    expect(itemDetail(s, 'p43', src)).toMatchObject({ kind: 'run', item: { id: 'example/acorn#33', pr: 46, prs: [43, 46] } });
    const d = itemDetail(s, 'example/acorn#33', src);
    expect(d?.kind === 'issue' && d.runs.map((r) => r.id)).toContain('p43');
  });

  it('gives a session its detail, and null for an id not in the reading', () => {
    expect(itemDetail(state, 's2', src)).toMatchObject({ kind: 'session', session: { id: 's2' }, detail: { transcript: 's2.jsonl' } });
    expect(itemDetail(state, 'gone', src)).toBeNull();
  });
});

describe('sampleDetail', () => {
  it('has detail for every sample item, agent run and session', () => {
    const state = sampleState(now);
    for (const id of [...state.items.map((i) => i.id), ...state.runs.map((r) => r.id), ...state.sessions.map((s) => s.id)]) {
      expect(sampleDetail(now, id), id).not.toBeNull();
    }
    const red = sampleDetail(now, 'example/cedar-api#25');
    expect(red?.kind === 'issue' && red.checkRuns.filter((c) => c.state === 'failed').map((c) => c.name)).toEqual(['test (node 20)']);
  });
});
