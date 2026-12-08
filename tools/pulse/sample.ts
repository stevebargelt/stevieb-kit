// `pulse --sample`: a made-up busy day. Seeded and deterministic for a given `now`; reads no credentials or files.

import { stuckOf, type Checks, type PipelineItem, type Stage } from './pipeline.js';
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
      url: `https://github.com/example/${project}/actions`, pr: null,
    });
  }
  runs.push(
    { kind: 'run', id: 'sample#w1', project: 'acorn', repo: 'example/acorn', job: 'build', title: 'Add CSV export to reports', state: 'working', conclusion: null, start: iso(nowMs - 11 * min), end: null, url: 'https://github.com/example/acorn/actions', pr: null },
    { kind: 'run', id: 'sample#w2', project: 'cedar-api', job: 'review', repo: 'example/cedar-api', title: 'Paginate the audit log', state: 'working', conclusion: null, start: iso(nowMs - 3 * min), end: null, url: 'https://github.com/example/cedar-api/actions', pr: 61 },
    { kind: 'run', id: 'sample#q1', project: 'birch-app', repo: 'example/birch-app', job: 'build', title: 'Dark mode for settings', state: 'waiting', conclusion: null, start: iso(nowMs - 292 * min), end: null, url: 'https://github.com/example/birch-app/actions', pr: null },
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
  const items = sampleItems(now, runs);
  const merged7d = [3, 5, 2, 6, 4, 7, items.filter((i) => i.stage === 'merged').length];
  return makeState({ sample: true, ready: true, repoCount: PROJECTS.length, rateRemaining: 4987, errors: [], runs, sessions, items, merged7d }, now);
}

/** The prototype's pipeline (#61), plus a `ready` item and a `building` item no run is working on: every stage
 * and every stuck rule. */
function sampleItems(now: Date, runs: AgentRun[]): PipelineItem[] {
  const nowMs = now.getTime();
  const min = 60_000;
  const hr = 60 * min;
  const iso = (ms: number) => new Date(ms).toISOString();
  const live = runs.filter((r) => r.state !== 'done').map((r) => ({ workflow: r.job === 'build' ? 'Agent' : 'Agent review', title: r.title, prs: [], state: r.state as 'working' | 'waiting', start: r.start }));
  const ENTERED: Record<Stage, string> = {
    queued: 'labelled ready-for-agent', building: 'labelled agent-working', checks: 'opened pull request', ready: 'ready for review',
    review: 'labelled agent-review', merging: 'auto-merge enabled', owner: 'labelled needs-owner', parked: 'labelled ready-for-human', merged: 'merged',
  };
  const I = (project: string, issue: number, title: string, stage: Stage, ago: number, o: { pr?: number; checks?: Checks; failing?: string[]; blockedBy?: number[]; held?: string } = {}): PipelineItem => {
    const repo = `example/${project}`;
    const since = iso(nowMs - ago);
    const checks = o.pr && stage !== 'merged' ? (o.checks ?? 'pending') : null;
    const events = [{ at: iso(nowMs - ago - 40 * min), what: 'labelled ready-for-agent' }];
    if (stage !== 'queued') events.push({ at: since, what: ENTERED[stage] });
    const item: PipelineItem = {
      id: `${repo}#${issue}`, project, repo, issue, title, pr: o.pr ?? null, stage, since, blockedBy: o.blockedBy ?? [],
      checks, failing: o.failing ?? [], events, stuck: null,
    };
    const prBody = o.held ? `Held for the owner: ${o.held}. Read it, then merge it yourself.` : null;
    item.stuck = stuckOf(item, { rollupAt: checks === 'red' || checks === 'green' ? since : null, prBody, runs: live }, now);
    return item;
  };
  return [
    I('acorn', 44, 'Add CSV export to reports', 'building', 11 * min),
    I('acorn', 42, 'Speed up the search index', 'building', 2 * hr),
    I('acorn', 39, 'Retry webhook on 502', 'checks', 2 * hr + 10 * min, { pr: 52, checks: 'green' }),
    I('acorn', 37, 'Paginate the reports list', 'review', 9 * min, { pr: 50, checks: 'green' }),
    I('acorn', 36, 'Fix timezone in charts', 'merged', 3 * hr, { pr: 49 }),
    I('acorn', 35, 'Cache the dashboard query', 'merged', 9 * hr, { pr: 47 }),
    I('birch-app', 18, 'Dark mode for settings', 'queued', 4 * hr + 52 * min),
    I('birch-app', 21, 'Offline cache for feed', 'queued', 6 * min, { blockedBy: [18] }),
    I('birch-app', 15, 'Upgrade Expo SDK', 'owner', hr + 35 * min, { pr: 30, checks: 'green', held: 'changes .github/workflows/ci.yml and eas.json' }),
    I('birch-app', 14, 'Haptics on pull-to-refresh', 'merged', 14 * hr, { pr: 28 }),
    I('cedar-api', 27, 'Paginate the audit log', 'review', 3 * min, { pr: 61, checks: 'green' }),
    I('cedar-api', 25, 'Rate-limit the export endpoint', 'checks', hr + 20 * min, { pr: 58, checks: 'red', failing: ['test (node 20)'] }),
    I('cedar-api', 24, 'Structured logs for jobs', 'merging', 5 * min, { pr: 57, checks: 'pending' }),
    I('cedar-api', 22, 'Drop the legacy v1 routes', 'merged', hr, { pr: 55 }),
    I('cedar-api', 21, 'Fix CORS on preview deploys', 'merged', 6 * hr, { pr: 54 }),
    I('driftwood', 11, 'Fix flaky sync test', 'ready', 40 * min, { pr: 14, checks: 'green' }),
    I('driftwood', 9, 'Sync conflict resolution', 'parked', 40 * min),
    I('driftwood', 8, 'Import from CSV', 'merged', 20 * hr, { pr: 12 }),
  ];
}
