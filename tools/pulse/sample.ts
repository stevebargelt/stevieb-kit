// `pulse --sample`: a made-up busy day. Seeded and deterministic for a given `now`; reads no credentials or files.

import { itemDetail, type ItemDetail } from './detail.js';
import { stuckOf, type Checks, type PipelineItem, type Stage } from './pipeline.js';
import type { AgentRun, Step, Usage } from './runs.js';
import { splitSegments, type Session } from './sessions.js';
import type { Entry } from './transcripts.js';
import { makeState, type Holds, type OwnerCheck, type PulseState } from './state.js';

const PROJECTS = ['acorn', 'birch-app', 'cedar-api', 'driftwood'];
const JOBS = ['build', 'review', '@claude reply', 'verify doctor', 'docs pass'];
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

/** A sample done run's usage, from its index and length alone (no draw from the random streams, so the runs
 * stay as they were): every 7th reports nothing, as a run from before the runner reported usage would. */
function sampleUsage(i: number, start: number, end: number): Usage | null {
  if (i % 7 === 3) return null;
  const durationMs = end - start;
  const turns = 12 + ((i * 17) % 48);
  return { turns, costUsd: Math.round(turns * (2.1 + (i % 5) * 0.6)) / 100, input: turns * (14_000 + (i % 3) * 5_000), output: turns * (420 + (i % 4) * 90), durationMs };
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
      url: `https://github.com/example/${project}/actions`, pr: null, step: null, usage: sampleUsage(i, start, end),
    });
  }
  runs.push(
    { kind: 'run', id: 'sample#w1', project: 'acorn', repo: 'example/acorn', job: 'build', title: 'Add CSV export to reports', state: 'working', conclusion: null, start: iso(nowMs - 11 * min), end: null, url: 'https://github.com/example/acorn/actions', pr: null, step: 'Run anthropics/claude-code-action@v1', usage: null },
    { kind: 'run', id: 'sample#w2', project: 'cedar-api', job: 'review', repo: 'example/cedar-api', title: 'Paginate the audit log', state: 'working', conclusion: null, start: iso(nowMs - 3 * min), end: null, url: 'https://github.com/example/cedar-api/actions', pr: 61, step: 'Gate: pull request ready for review', usage: null },
    { kind: 'run', id: 'sample#q1', project: 'birch-app', repo: 'example/birch-app', job: 'build', title: 'Dark mode for settings', state: 'waiting', conclusion: null, start: iso(nowMs - 292 * min), end: null, url: 'https://github.com/example/birch-app/actions', pr: null, step: null, usage: null },
  );
  // The 6 days before: finished agent runs only, from a stream of their own so the last 24 hours stay as they were.
  const rh = rng(seed + 1);
  const older: AgentRun[] = [];
  for (let i = 0; i < 90; i++) {
    const project = PROJECTS[Math.floor(rh() * PROJECTS.length)];
    const start = nowMs - Math.floor(24 * 60 + 60 + rh() * 6 * 24 * 60) * min;
    const end = start + Math.floor(4 + rh() * 40) * min;
    older.push({
      kind: 'run', id: `sample#h${i}`, project, repo: `example/${project}`, job: JOBS[Math.floor(rh() * JOBS.length)], title: TITLES[Math.floor(rh() * TITLES.length)],
      state: 'done', conclusion: rh() < 0.12 ? 'failure' : 'success', start: iso(start), end: iso(end),
      url: `https://github.com/example/${project}/actions`, pr: null, step: null, usage: sampleUsage(i, start, end),
    });
  }
  const session = (kind: 'claude' | 'codex', id: string, project: string, title: string, lastAgo: number, subagents: number, spans: [number, number][], tx: Entry[]): Session => {
    const ts: number[] = [];
    for (const [a, b] of spans) for (let t = a; t >= b; t -= 2) ts.push(nowMs - t * min);
    const state = lastAgo * min <= 90_000 ? 'working' : lastAgo <= 30 ? 'idle' : 'ended';
    const lastTool = [...tx].reverse().find((e) => e.who === 'tool')?.text ?? null;
    const lastText = [...tx].reverse().find((e) => e.who === 'assistant')?.text ?? null;
    return { kind, id, project, cwd: `/home/owner/code/${project}`, title, state, lastWrite: iso(nowMs - lastAgo * min), subagents, segments: splitSegments(ts), lastTool, lastText };
  };
  const sessions = [
    session('claude', 's1', 'acorn', 'Plan the reports export', 1, 2, [[600, 540], [90, 1]], TX.s1),
    session('claude', 's2', 'driftwood', 'Grill the sync design', 7, 0, [[180, 120], [40, 7]], TX.s2),
    session('codex', 's3', 'cedar-api', 'Codex session', 0, 0, [[25, 0]], TX.s3),
    session('claude', 's4', 'birch-app', 'Triage the backlog', 400, 0, [[700, 400]], TX.s4),
    session('claude', 's5', 'driftwood', 'Refactor the sync queue', 3 * 1440, 0, [[4 * 1440 + 200, 4 * 1440], [3 * 1440 + 90, 3 * 1440]], []),
    session('codex', 's6', 'acorn', 'Codex session', 5 * 1440, 0, [[5 * 1440 + 120, 5 * 1440]], []),
  ];
  const items = sampleItems(now, runs);
  const merged7d = [3, 5, 2, 6, 4, 7, items.filter((i) => i.stage === 'merged').length];
  // acorn promotes (agent-promote.yml), 2 commits behind main; birch-app promotes, but prod is none of main's newest 50 commits.
  const prods = [{ sha: '3f9c2e1a7b', at: new Date(now.getTime() - 95 * 60_000).toISOString(), behind: 2 }, { sha: null, at: null, behind: 50 }];
  // Each repository's holds line over 14 days: acorn held 9 of 20, for four reasons; birch-app held none of 6; cedar-api
  // held 1 of 3, still open; driftwood opened none.
  const holds: Holds[] = [
    { days: 14, opened: 20, held: 9, reasons: [
      { kind: 'staged-workflow', reason: 'a staged workflow to read', held: 4, merged: 4, medianWaitHours: 26.5 },
      { kind: 'held-path', reason: 'a held path', held: 3, merged: 2, medianWaitHours: 3.2 },
      { kind: 'review', reason: 'a review that did not finish or whose fixes were too large', held: 1, merged: 1, medianWaitHours: 0.8 },
      { kind: 'other', reason: 'iOS change not verified on a simulator', held: 1, merged: 0, medianWaitHours: null },
    ] },
    { days: 14, opened: 6, held: 0, reasons: [] },
    { days: 14, opened: 3, held: 1, reasons: [{ kind: 'owner-steps', reason: 'other owner steps', held: 1, merged: 0, medianWaitHours: null }] },
    { days: 14, opened: 0, held: 0, reasons: [] },
  ];
  // acorn has two pull requests labelled owner-check, the newer still open; cedar-api one, merged; the others none.
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();
  const ownerChecks: OwnerCheck[][] = [
    [
      { number: 41, title: 'Pair the thermometer over Bluetooth', url: 'https://github.com/owner/acorn/pull/41', merged: false, created: hoursAgo(3) },
      { number: 37, title: 'Sign in with the new Apple ID flow', url: 'https://github.com/owner/acorn/pull/37', merged: true, created: hoursAgo(30) },
    ],
    [],
    [{ number: 12, title: 'Tune the dashboard colours', url: 'https://github.com/owner/cedar-api/pull/12', merged: true, created: hoursAgo(50) }],
    [],
  ];
  const repos = PROJECTS.map((p, i) => ({ repo: `owner/${p}`, rule: i % 2 ? ('old' as const) : ('verification' as const), ...(prods[i] ? { prod: prods[i] } : {}), holds: holds[i], ownerChecks: ownerChecks[i] }));
  return makeState({ sample: true, ready: true, pipelineReady: true, repoCount: PROJECTS.length, repos, rateRemaining: 4987, errors: [], runs: [...older, ...runs], sessions, items, merged7d }, now);
}

/** The sample reading before its first pipeline read is in, as pulse serves it while GitHub's pipeline is still being
 * read: sessions and agent runs, no items. `pulse --sample` serves it for $PULSE_SAMPLE_PIPELINE_DELAY_MS. */
export function sampleBeforePipeline(now: Date, seed = 4313): PulseState {
  return { ...sampleState(now, seed), pipelineReady: false, items: [] };
}

const say = (who: Entry['who'], text: string): Entry => ({ who, text });
/** Each sample session's latest activity, as the drawer shows it. */
const TX: Record<string, Entry[]> = {
  s1: [
    say('user', 'Plan the reports export: CSV first, PDF later.'),
    say('assistant', 'Two subagents: one maps every export path, one reads the report query layer.'),
    say('tool', 'Agent · Explore: find every export path'),
    say('tool', 'Agent · Explore: read src/reports/query.ts'),
    say('tool', 'Read · /home/owner/code/acorn/src/reports/index.ts'),
    say('assistant', 'Export lives in three places today. Proposing one `exportReport(format)` seam.'),
  ],
  s2: [
    say('user', 'Grill me on the sync design.'),
    say('assistant', 'First: when the same record changes offline on two devices, which side wins?'),
    say('user', 'Last write wins, mostly.'),
    say('tool', 'Read · /home/owner/code/driftwood/docs/sync.md'),
    say('assistant', 'Which side wins a conflict on `notes`: the server or the device?'),
  ],
  s3: [
    say('user', 'Tighten the audit log index; queries over 30 days are slow.'),
    say('assistant', 'Checking the query plan for the audit list endpoint.'),
    say('tool', 'shell · psql -c "EXPLAIN ANALYZE SELECT * FROM audit_events WHERE org_id = 1"'),
    say('assistant', 'Seq scan on audit_events. Adding a composite index on (org_id, created_at).'),
    say('tool', 'shell · npm test -- audit'),
  ],
  s4: [say('user', 'Triage the backlog.'), say('assistant', 'Labelled 6 issues ready-for-agent and 2 ready-for-human.')],
};

const SESSION_USAGE: Record<string, { turns: number; tokensIn: number; tokensOut: number; context: number; model: string } | null> = {
  s1: { turns: 84, tokensIn: 6_420_000, tokensOut: 61_000, context: 142_000, model: 'opus' },
  s2: { turns: 37, tokensIn: 1_910_000, tokensOut: 22_400, context: 88_000, model: 'sonnet' },
  s3: { turns: 12, tokensIn: 310_000, tokensOut: 9_800, context: 41_000, model: 'gpt-5-codex' },
  s4: null,
};

const RUN_STEPS = ['Set up job', 'Checkout', 'Gate: issue ready, nothing blocking', 'Mint App token', 'Run anthropics/claude-code-action@v1', 'Open draft PR', 'Post summary', 'Complete job'];

/** A sample agent run's steps: the Claude step working, or failed, or all done. */
function sampleSteps(run: AgentRun, nowMs: number): Step[] {
  if (run.state === 'waiting') return [];
  const span = (run.end ? Date.parse(run.end) : nowMs) - Date.parse(run.start);
  const at = 4;
  const failed = run.conclusion === 'failure';
  return RUN_STEPS.map((name, i) => {
    const state = i < at ? 'done' : i === at ? (run.state === 'working' ? 'working' : failed ? 'failed' : 'done') : run.state === 'working' ? 'waiting' : failed ? 'skipped' : 'done';
    return { name, state, durationMs: state === 'waiting' || state === 'skipped' ? null : Math.round((i === at ? 0.75 : 0.035) * span) };
  });
}

/** A sample item's check runs, agreeing with its rollup and failing checks. */
function sampleChecks(item: PipelineItem): Step[] {
  const names = ['lint', 'typecheck', 'test (node 20)', 'test (node 22)', 'e2e'];
  return names.map((name, i) => {
    const state = item.failing.includes(name) ? 'failed' : item.checks === 'pending' && i >= 3 ? 'working' : 'done';
    return { name, state, durationMs: (1 + i) * 60_000 };
  });
}

/** `pulse --sample`'s detail for every sample item, agent run and session; null for an id not in it. */
export function sampleDetail(now: Date, id: string, seed = 4313): ItemDetail | null {
  const state = sampleState(now, seed);
  return itemDetail(state, id, {
    checkRuns: (itemId) => {
      const item = state.items.find((i) => i.id === itemId);
      return item && item.checks !== null ? sampleChecks(item) : [];
    },
    steps: (runId) => {
      const run = state.runs.find((r) => r.id === runId);
      return run ? sampleSteps(run, now.getTime()) : [];
    },
    session: (sid) => (sid in TX ? { transcript: `${sid}.jsonl`, usage: SESSION_USAGE[sid], activity: TX[sid] } : null),
  });
}

/** The prototype's pipeline (#61), plus a `ready` item, a `building` item no run is working on, a partial PR in
 * review after an earlier one merged, an issue back in the queue after a partial PR, and a queued issue with no
 * run (#18's run is waiting, so #18 is not stuck): every stage and every stuck rule. */
function sampleItems(now: Date, runs: AgentRun[]): PipelineItem[] {
  const nowMs = now.getTime();
  const min = 60_000;
  const hr = 60 * min;
  const iso = (ms: number) => new Date(ms).toISOString();
  const live = runs.filter((r) => r.state !== 'done').map((r) => ({ workflow: r.job === 'build' ? 'Agent' : 'Agent review', title: r.title, prs: [], state: r.state as 'working' | 'waiting', start: r.start }));
  const ENTERED: Record<Stage, string> = {
    queued: 'labelled ready-for-agent', building: 'labelled agent-working', checks: 'opened pull request', ready: 'ready for review',
    review: 'labelled agent-review', merging: 'auto-merge enabled', owner: 'labelled needs-owner', session: 'labelled needs-session', parked: 'labelled ready-for-human', merged: 'merged',
  };
  const I = (project: string, issue: number, title: string, stage: Stage, ago: number, o: { pr?: number; partOf?: number[]; checks?: Checks; failing?: string[]; blockedBy?: number[]; held?: string } = {}): PipelineItem => {
    const repo = `example/${project}`;
    const since = iso(nowMs - ago);
    // `partOf`: the issue's partial pull requests that merged, before `pr` (open) or with the issue back in the queue.
    const partOf = o.partOf ?? [];
    const pr = o.pr ?? partOf[partOf.length - 1] ?? null;
    const open = o.pr !== undefined && stage !== 'merged';
    const checks = open ? (o.checks ?? 'pending') : null;
    const events = [{ at: iso(nowMs - ago - 40 * min - partOf.length * 2 * hr), what: 'labelled ready-for-agent' }];
    partOf.forEach((n, i) => {
      const at = nowMs - ago - (partOf.length - i) * 2 * hr;
      events.push({ at: iso(at), what: `opened pull request #${n}` }, { at: iso(at + hr), what: `#${n}: merged` });
    });
    if (partOf.length && stage === 'queued') events.push({ at: since, what: 'unlabelled agent-working' });
    if (stage !== 'queued') events.push({ at: since, what: ENTERED[stage] });
    const item: PipelineItem = {
      id: `${repo}#${issue}`, project, repo, issue, title, pr, prs: [...partOf, ...(o.pr === undefined ? [] : [o.pr])], stage, since, blockedBy: o.blockedBy ?? [],
      checks, failing: o.failing ?? [], events, stuck: null,
    };
    const prBody = !o.held
      ? null
      : stage === 'session'
        ? `Held for a session agent: ${o.held}. A session agent applies the .claude/ steps, then merges it.`
        : `Held for a person, or a session agent with the owner's say-so: ${o.held}. Read it, then merge it.`;
    const back = stage === 'queued' && partOf.length ? 'partial' : null;
    item.stuck = stuckOf(item, { rollupAt: checks === 'red' || checks === 'green' ? since : null, prBody, runs: live, back, frozen: false }, now);
    return item;
  };
  return [
    I('acorn', 44, 'Add CSV export to reports', 'building', 11 * min),
    I('acorn', 42, 'Speed up the search index', 'building', 2 * hr),
    I('acorn', 39, 'Retry webhook on 502', 'checks', 2 * hr + 10 * min, { pr: 52, checks: 'green' }),
    I('acorn', 37, 'Paginate the reports list', 'review', 9 * min, { pr: 50, checks: 'green' }),
    I('acorn', 33, 'Bulk invite users', 'review', 25 * min, { pr: 46, partOf: [43], checks: 'green' }),
    I('acorn', 31, 'Audit trail for exports', 'queued', 55 * min, { partOf: [45] }),
    I('acorn', 36, 'Fix timezone in charts', 'merged', 3 * hr, { pr: 49 }),
    I('acorn', 35, 'Cache the dashboard query', 'merged', 9 * hr, { pr: 47 }),
    I('birch-app', 18, 'Dark mode for settings', 'queued', 4 * hr + 52 * min),
    I('birch-app', 21, 'Offline cache for feed', 'queued', 6 * min, { blockedBy: [18] }),
    I('birch-app', 15, 'Upgrade Expo SDK', 'owner', hr + 35 * min, { pr: 30, checks: 'green', held: 'changes .github/workflows/ci.yml and eas.json' }),
    I('birch-app', 14, 'Haptics on pull-to-refresh', 'merged', 14 * hr, { pr: 28 }),
    I('cedar-api', 27, 'Paginate the audit log', 'review', 3 * min, { pr: 61, checks: 'green' }),
    I('cedar-api', 26, 'Format on save hook', 'session', 50 * min, { pr: 60, checks: 'green', held: 'its owner steps are .claude/ edits, for a session agent to apply' }),
    I('cedar-api', 25, 'Rate-limit the export endpoint', 'checks', hr + 20 * min, { pr: 58, checks: 'red', failing: ['test (node 20)'] }),
    I('cedar-api', 24, 'Structured logs for jobs', 'merging', 5 * min, { pr: 57, checks: 'pending' }),
    I('cedar-api', 22, 'Drop the legacy v1 routes', 'merged', hr, { pr: 55 }),
    I('cedar-api', 21, 'Fix CORS on preview deploys', 'merged', 6 * hr, { pr: 54 }),
    I('driftwood', 11, 'Fix flaky sync test', 'ready', 40 * min, { pr: 14, checks: 'green' }),
    I('driftwood', 12, 'Export notes as Markdown', 'queued', 50 * min),
    I('driftwood', 9, 'Sync conflict resolution', 'parked', 40 * min),
    I('driftwood', 8, 'Import from CSV', 'merged', 20 * hr, { pr: 12 }),
  ];
}
