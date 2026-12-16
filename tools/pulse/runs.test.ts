import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AGENT_JOB_NAMES, isAgentWorkflowRun, jobLabel, parseUsage, toAgentRuns, toStep, USAGE_TITLE, type GhJob, type GhRun } from './runs.js';

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TEMPLATES = path.join(KIT, 'runners/github-actions/templates/agent-runner');
const CALLED = path.join(KIT, '.github/workflows');

const run = (over: Partial<GhRun> = {}): GhRun => ({
  id: 7,
  name: 'Agent',
  display_title: 'Add CSV export',
  status: 'in_progress',
  conclusion: null,
  created_at: '2026-01-02T10:00:00Z',
  html_url: 'https://github.com/example/acorn/actions/runs/7',
  ...over,
});
const job = (over: Partial<GhJob> = {}): GhJob => ({
  id: 70,
  name: 'implement',
  status: 'in_progress',
  conclusion: null,
  started_at: '2026-01-02T10:01:00Z',
  completed_at: null,
  html_url: 'https://github.com/example/acorn/actions/runs/7/job/70',
  steps: [{ name: 'Set up job' }, { name: 'Run anthropics/claude-code-action@v1' }],
  ...over,
});

describe('the job names that hold the Claude step', () => {
  it('match the agent-runner templates and the called workflows, so a new or renamed job cannot drift', () => {
    const found = new Set<string>();
    const workflows = [
      ...fs.readdirSync(TEMPLATES).filter((f) => f.endsWith('.yml')).map((f) => path.join(TEMPLATES, f)),
      ...fs.readdirSync(CALLED).filter((f) => /^called-.*\.yml$/.test(f)).map((f) => path.join(CALLED, f)),
    ];
    expect(workflows.some((f) => f.endsWith('called-agent-review.yml'))).toBe(true);
    for (const f of workflows) {
      const text = fs.readFileSync(f, 'utf8');
      const jobsAt = text.indexOf('\njobs:\n');
      // Each job is a two-space key under `jobs:`; its body runs to the next one.
      const blocks = text.slice(jobsAt).split(/\n(?=  [A-Za-z0-9_-]+:\s*\n)/).slice(1);
      for (const b of blocks) {
        const name = /^ {2}([A-Za-z0-9_-]+):/.exec(b)![1];
        if (/^\s+uses: anthropics\/claude-code-action@/m.test(b)) found.add(name);
      }
    }
    expect([...found].sort()).toEqual([...AGENT_JOB_NAMES].sort());
    expect(found.size).toBeGreaterThan(3);
  });
});

describe('isAgentWorkflowRun', () => {
  it('keeps Agent workflows that were not skipped', () => {
    expect(isAgentWorkflowRun(run())).toBe(true);
    expect(isAgentWorkflowRun(run({ name: 'Agent review', status: 'completed', conclusion: 'success' }))).toBe(true);
  });
  it('drops skipped runs and other workflows', () => {
    expect(isAgentWorkflowRun(run({ status: 'completed', conclusion: 'skipped' }))).toBe(false);
    expect(isAgentWorkflowRun(run({ name: 'CI' }))).toBe(false);
    expect(isAgentWorkflowRun(run({ name: null }))).toBe(false);
  });
});

describe('toAgentRuns', () => {
  it('a job with the claude-code-action step that is in progress is working, linked to the job', () => {
    const [a, ...rest] = toAgentRuns('example/acorn', run(), [job()]);
    expect(rest).toEqual([]);
    expect(a).toMatchObject({ project: 'acorn', job: 'build', title: 'Add CSV export', state: 'working', start: '2026-01-02T10:01:00Z', end: null, url: 'https://github.com/example/acorn/actions/runs/7/job/70' });
  });

  it('names the step in progress while working, and none when done or waiting', () => {
    const steps = [{ name: 'Set up job', status: 'completed' }, { name: 'Run anthropics/claude-code-action@v1', status: 'in_progress' }];
    expect(toAgentRuns('example/acorn', run(), [job({ steps })])[0].step).toBe('Run anthropics/claude-code-action@v1');
    expect(toAgentRuns('example/acorn', run(), [job({ status: 'completed', conclusion: 'success', steps })])[0].step).toBeNull();
    expect(toAgentRuns('example/acorn', run({ status: 'queued' }), [])[0].step).toBeNull();
  });

  it('carries the pull request the run is on, else null', () => {
    expect(toAgentRuns('example/acorn', run({ pull_requests: [{ number: 52 }] }), [job()])[0].pr).toBe(52);
    expect(toAgentRuns('example/acorn', run(), [job()])[0].pr).toBeNull();
  });

  it('a completed job is done and keeps its conclusion', () => {
    const [a] = toAgentRuns('example/acorn', run({ status: 'completed', conclusion: 'failure' }), [
      job({ status: 'completed', conclusion: 'failure', completed_at: '2026-01-02T10:20:00Z' }),
    ]);
    expect(a).toMatchObject({ state: 'done', conclusion: 'failure', end: '2026-01-02T10:20:00Z' });
  });

  it('skips skipped jobs and jobs without the Claude step', () => {
    const jobs = [
      job({ id: 1, status: 'completed', conclusion: 'skipped', steps: [{ name: 'Run anthropics/claude-code-action@v1' }] }),
      job({ id: 2, name: 'gate', status: 'completed', conclusion: 'success', steps: [{ name: 'Check labels' }] }),
    ];
    expect(toAgentRuns('example/acorn', run({ status: 'completed', conclusion: 'success' }), jobs)).toEqual([]);
  });

  it('matches the step by name containing claude-code-action', () => {
    const [a] = toAgentRuns('example/acorn', run(), [job({ name: 'anything', steps: [{ name: 'Run anthropics/claude-code-action@v2' }] })]);
    expect(a?.state).toBe('working');
  });

  it('a queued job with no steps yet counts only when its name is an agent job, as waiting from the run', () => {
    const r = run({ status: 'queued' });
    const queued = (name: string) => job({ name, status: 'queued', started_at: null, steps: [] });
    const [a] = toAgentRuns('example/acorn', r, [queued('review')]);
    expect(a).toMatchObject({ state: 'waiting', start: r.created_at });
    // a queued non-agent job leaves the run with nothing started: one whole-run waiting item
    // a matrix job held by its concurrency group: GitHub names it `<key> (<values>)`
    expect(toAgentRuns('example/acorn', r, [job({ name: 'find', status: 'completed', conclusion: 'success', steps: [{ name: 'Find' }] }), queued('resolve (123)')])).toEqual([
      expect.objectContaining({ state: 'waiting' }),
    ]);
    const whole = toAgentRuns('example/acorn', r, [queued('gate')]);
    expect(whole).toHaveLength(1);
    expect(whole[0]).toMatchObject({ id: 'example/acorn#run7', state: 'waiting', url: r.html_url });
  });

  it('a queued job of a called workflow, named `<caller job> / <called job>`, counts by its called job', () => {
    const r = run({ status: 'queued' });
    const queued = (name: string) => job({ name, status: 'queued', started_at: null, steps: [] });
    const [called] = toAgentRuns('example/acorn', r, [job({ name: 'agent / gate', status: 'completed', conclusion: 'success', steps: [{ name: 'Gate' }] }), queued('agent / implement')]);
    expect(called).toMatchObject({ state: 'waiting', start: r.created_at, url: 'https://github.com/example/acorn/actions/runs/7/job/70' });
    expect(toAgentRuns('example/acorn', r, [queued('agent / resolve (123)')])[0]).toMatchObject({ state: 'waiting', url: 'https://github.com/example/acorn/actions/runs/7/job/70' });
    expect(toAgentRuns('example/acorn', r, [queued('agent / gate')])[0]).toMatchObject({ id: 'example/acorn#run7', url: r.html_url });
  });

  it('a queued review of the called review, `review / review`, counts, and its pick and merge jobs do not', () => {
    const r = run({ name: 'Agent review', status: 'queued' });
    const queued = (name: string) => job({ name, status: 'queued', started_at: null, steps: [] });
    const done = (name: string) => job({ name, status: 'completed', conclusion: 'success', steps: [{ name: 'Set up job' }] });
    expect(toAgentRuns('example/acorn', r, [done('review / pick'), queued('review / review')])[0]).toMatchObject({ state: 'waiting', url: 'https://github.com/example/acorn/actions/runs/7/job/70' });
    expect(toAgentRuns('example/acorn', r, [queued('review / pick')])[0]).toMatchObject({ id: 'example/acorn#run7', url: r.html_url });
    expect(toAgentRuns('example/acorn', r, [done('review / pick'), queued('review / merge')])).toEqual([]);
  });

  it('a queued agent job of the called mention and branch update, `mention / respond` and `update-branch / resolve`, counts', () => {
    const queued = (name: string) => job({ name, status: 'queued', started_at: null, steps: [] });
    const done = (name: string) => job({ name, status: 'completed', conclusion: 'success', steps: [{ name: 'Set up job' }] });
    const mention = run({ name: 'Agent mention', status: 'queued' });
    expect(toAgentRuns('example/acorn', mention, [done('mention / pick'), queued('mention / respond')])[0]).toMatchObject({ state: 'waiting', url: 'https://github.com/example/acorn/actions/runs/7/job/70' });
    const update = run({ name: 'Agent update branch', status: 'queued' });
    expect(toAgentRuns('example/acorn', update, [done('update-branch / find'), queued('update-branch / resolve')])[0]).toMatchObject({ state: 'waiting' });
    expect(toAgentRuns('example/acorn', update, [done('update-branch / find'), done('update-branch / refresh'), queued('update-branch / update')])).toEqual([]);
  });

  it('a run not completed with no job started or completed is one waiting item, timed from its creation', () => {
    const r = run({ status: 'pending', created_at: '2026-01-02T05:00:00Z' });
    expect(toAgentRuns('example/acorn', r, [])).toEqual([
      expect.objectContaining({ state: 'waiting', start: '2026-01-02T05:00:00Z', end: null, url: r.html_url }),
    ]);
  });

  it('a run with a started non-agent job and no agent job is not waiting', () => {
    const r = run({ status: 'in_progress' });
    expect(toAgentRuns('example/acorn', r, [job({ name: 'gate', steps: [{ name: 'Check' }] })])).toEqual([]);
  });
});

describe('jobLabel', () => {
  it('names each Agent workflow', () => {
    expect(['Agent', 'Agent review', 'Agent mention', 'Agent docs pass', 'Agent architecture review', 'Agent update branch', 'Agent verify upkeep'].map(jobLabel)).toEqual([
      'build', 'review', '@claude reply', 'docs pass', 'architecture', 'branch update', 'verify upkeep',
    ]);
    expect(jobLabel('Agent Something New')).toBe('something new');
  });
});

describe('toStep', () => {
  const t = (m: number) => new Date(Date.parse('2026-01-02T10:00:00Z') + m * 60_000).toISOString();
  const nowMs = Date.parse(t(10));
  it('says done, failed, skipped, working or waiting, with a duration once started', () => {
    expect(toStep({ name: 'a', status: 'completed', conclusion: 'success', started_at: t(0), completed_at: t(2) }, nowMs)).toEqual({ name: 'a', state: 'done', durationMs: 120_000 });
    expect(toStep({ name: 'b', status: 'completed', conclusion: 'failure', started_at: t(0), completed_at: t(1) }, nowMs).state).toBe('failed');
    expect(toStep({ name: 'b', status: 'completed', conclusion: 'timed_out', started_at: t(0), completed_at: t(1) }, nowMs).state).toBe('failed');
    expect(toStep({ name: 'c', status: 'completed', conclusion: 'skipped', started_at: null, completed_at: null }, nowMs)).toEqual({ name: 'c', state: 'skipped', durationMs: null });
    expect(toStep({ name: 'd', status: 'in_progress', conclusion: null, started_at: t(4), completed_at: null }, nowMs)).toEqual({ name: 'd', state: 'working', durationMs: 6 * 60_000 });
    expect(toStep({ name: 'e', status: 'queued' }, nowMs)).toEqual({ name: 'e', state: 'waiting', durationMs: null });
  });
});

describe('parseUsage', () => {
  const usage = { turns: 41, costUsd: 1.23, input: 812_345, output: 20_311, durationMs: 604_000 };
  const note = (message: string, title = USAGE_TITLE) => ({ title, message });

  it('reads the first agent-usage annotation, the line the runner’s Report the usage step writes', () => {
    const line = '{"turns":41,"costUsd":1.23,"input":812345,"output":20311,"durationMs":604000}';
    expect(parseUsage([note('Node 20 is deprecated', 'Deprecation'), note(line), note('{"turns":1,"costUsd":9,"input":1,"output":1,"durationMs":1}')])).toEqual(usage);
  });

  it('is null for a job that reported nothing, a message that is not JSON, or one missing a number', () => {
    expect(parseUsage([])).toBeNull();
    expect(parseUsage([note('{"turns":41,', USAGE_TITLE)])).toBeNull();
    expect(parseUsage([note(JSON.stringify({ ...usage, costUsd: undefined }))])).toBeNull();
    expect(parseUsage([note(JSON.stringify({ ...usage, turns: '41' }))])).toBeNull();
    expect(parseUsage([{ title: USAGE_TITLE, message: null }])).toBeNull();
  });
});
