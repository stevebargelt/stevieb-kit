// `pulse --sample`: a made-up busy day. Seeded and deterministic for a given `now`; reads no credentials or files.

import type { AgentRun } from './runs.js';
import { splitSegments, type Session } from './sessions.js';
import { makeState, type PulseState } from './state.js';

const PROJECTS = ['acorn', 'birch-app', 'cedar-api', 'driftwood'];
const JOBS = ['build', 'review', '@claude reply', 'dev checks', 'docs pass'];
const TITLES = ['Add CSV export to reports', 'Retry failed webhook deliveries', 'Dark mode for settings', 'Speed up the search index', 'Fix timezone on the weekly digest', 'Paginate the audit log'];

/** mulberry32: a small seeded generator, so the sample is the same on every run. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function sampleState(now: Date, seed = 4313): PulseState {
  const r = rng(seed);
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const nowMs = now.getTime();
  const iso = (ms: number) => new Date(ms).toISOString();
  const min = 60_000;
  const runs: AgentRun[] = [];
  for (let i = 0; i < 26; i++) {
    const project = pick(PROJECTS);
    const start = nowMs - Math.floor(r() * 23 * 60 + 40) * min;
    const end = start + Math.floor(4 + r() * 40) * min;
    runs.push({
      kind: 'run', id: `sample#${i}`, project, repo: `example/${project}`, job: pick(JOBS), title: pick(TITLES),
      state: 'done', conclusion: r() < 0.15 ? 'failure' : 'success', start: iso(start), end: iso(end),
      url: `https://github.com/example/${project}/actions`,
    });
  }
  runs.push(
    { kind: 'run', id: 'sample#w1', project: 'acorn', repo: 'example/acorn', job: 'build', title: 'Add CSV export to reports', state: 'working', conclusion: null, start: iso(nowMs - 11 * min), end: null, url: 'https://github.com/example/acorn/actions' },
    { kind: 'run', id: 'sample#w2', project: 'cedar-api', job: 'review', repo: 'example/cedar-api', title: 'Paginate the audit log', state: 'working', conclusion: null, start: iso(nowMs - 3 * min), end: null, url: 'https://github.com/example/cedar-api/actions' },
    { kind: 'run', id: 'sample#q1', project: 'birch-app', repo: 'example/birch-app', job: 'build', title: 'Dark mode for settings', state: 'waiting', conclusion: null, start: iso(nowMs - 292 * min), end: null, url: 'https://github.com/example/birch-app/actions' },
  );
  const session = (kind: 'claude' | 'codex', id: string, project: string, title: string, lastAgo: number, subagents: number, spans: [number, number][]): Session => {
    const ts: number[] = [];
    for (const [a, b] of spans) for (let t = a; t >= b; t -= 2) ts.push(nowMs - t * min);
    const state = lastAgo * min <= 90_000 ? 'working' : lastAgo <= 30 ? 'idle' : 'ended';
    return { kind, id, project, cwd: `/home/owner/code/${project}`, title, state, lastWrite: iso(nowMs - lastAgo * min), subagents, segments: splitSegments(ts) };
  };
  const sessions = [
    session('claude', 's1', 'acorn', 'Plan the reports export', 1, 2, [[600, 540], [90, 1]]),
    session('claude', 's2', 'driftwood', 'Grill the sync design', 7, 0, [[180, 120], [40, 7]]),
    session('codex', 's3', 'cedar-api', 'Codex session', 0, 0, [[25, 0]]),
    session('claude', 's4', 'birch-app', 'Triage the backlog', 400, 0, [[700, 400]]),
  ];
  return makeState({ sample: true, ready: true, repoCount: PROJECTS.length, rateRemaining: 4987, errors: [], runs, sessions }, now);
}
