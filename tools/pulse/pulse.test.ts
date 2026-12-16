import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GitHubClient, GitHubSource } from './github.js';
import type { History } from './history.js';
import { renderBody } from './page.js';
import type { PipelineItem } from './pipeline.js';
import { Pulse } from './pulse.js';
import type { AgentRun, GhJob } from './runs.js';
import { SessionSource } from './sessions.js';

const now = new Date('2026-01-02T12:00:00Z');
// A real SessionSource over folders that do not exist: no sessions.
const nowhere = path.join(os.tmpdir(), 'pulse-no-such-dir');
const sessions = new SessionSource({ claudeDir: nowhere, codexDir: nowhere, codeRoot: nowhere });

describe('Pulse', () => {
  it('gives the drawer a session’s usage and latest activity, and null for an id not in the reading', async () => {
    const claude = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-d-'));
    try {
      fs.mkdirSync(path.join(claude, 'projects', 'x'), { recursive: true });
      const msg = { type: 'assistant', timestamp: now.toISOString(), message: { id: 'm', model: 'm1', content: [{ type: 'text', text: 'Hi' }], usage: { input_tokens: 3, output_tokens: 1 } } };
      fs.writeFileSync(path.join(claude, 'projects', 'x', 'sess.jsonl'), JSON.stringify(msg) + '\n');
      const p = new Pulse({ github: null, githubError: null, sessions: new SessionSource({ claudeDir: claude, codexDir: nowhere, codeRoot: nowhere }) });
      await p.tick(now);
      expect(p.detail('sess', now)).toMatchObject({ kind: 'session', detail: { usage: { turns: 1, tokensIn: 3 }, activity: [{ who: 'assistant', text: 'Hi' }] } });
      expect(p.detail('nope', now)).toBeNull();
    } finally {
      fs.rmSync(claude, { recursive: true, force: true });
    }
  });

  it('is not ready before its first reading', () => {
    const p = new Pulse({ github: null, githubError: null, sessions });
    expect(p.state(now).ready).toBe(false);
  });

  it('shows a GitHub error in one line and still reads the sessions', async () => {
    const client = new GitHubClient(async () => new Response('{}', { status: 502 }), 't');
    const p = new Pulse({ github: { client, source: new GitHubSource(client) }, githubError: null, sessions });
    await p.tick(now);
    expect(p.state(now)).toMatchObject({ ready: true, errors: ['github: GitHub 502 for /user/repos'] });
  });

  it('keeps reading sessions while a slow GitHub read is still going, and does not start it twice', async () => {
    const claude = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-p-'));
    try {
      let calls = 0;
      const client = new GitHubClient(() => (calls++, new Promise<Response>(() => {})), 't');
      const live = new SessionSource({ claudeDir: claude, codexDir: nowhere, codeRoot: nowhere });
      const p = new Pulse({ github: { client, source: new GitHubSource(client) }, githubError: null, sessions: live });
      void p.tick(now);
      fs.mkdirSync(path.join(claude, 'projects', 'x'), { recursive: true });
      fs.writeFileSync(path.join(claude, 'projects', 'x', 's.jsonl'), `{"timestamp":"${now.toISOString()}"}\n`);
      const later = new Date(now.getTime() + 40_000);
      await p.tick(later);
      expect(p.state(later).sessions).toHaveLength(1);
      expect(calls).toBe(1);
    } finally {
      fs.rmSync(claude, { recursive: true, force: true });
    }
  });

  it('shows a failing pipeline read in one line, keeps the runs, and reads the pipeline every 60 s', async () => {
    const urls: string[] = [];
    const client = new GitHubClient(async (url) => {
      urls.push(url);
      const p = new URL(url).pathname;
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (p === '/user/repos') return json([{ full_name: 'o/acorn', archived: false, pushed_at: now.toISOString() }]);
      if (p.endsWith('/agent.yml')) return json({});
      if (p.endsWith('/actions/runs')) return json({ workflow_runs: [{ id: 1, name: 'Agent', display_title: 'x', status: 'in_progress', conclusion: null, created_at: now.toISOString(), html_url: '' }] });
      if (p.endsWith('/jobs')) return json({ jobs: [] });
      if (p.endsWith('/interaction-limits')) return json({ limit: 'collaborators_only', origin: 'repository', expires_at: '2026-06-01T00:00:00Z' });
      if (p.endsWith('/pulls') || p.endsWith('/issues/comments') || url.includes('labels=owner-check')) return json([]);
      return new Response(null, { status: 502 });
    }, 't');
    const p = new Pulse({ github: { client, source: new GitHubSource(client) }, githubError: null, sessions });
    await p.tick(now);
    expect(p.state(now)).toMatchObject({ ready: true, pipelineReady: true, items: [], errors: ['pipeline: GitHub 502 for /repos/o/acorn/issues'] });
    expect(p.state(now).runs).toHaveLength(1);
    const pipelineReads = () => urls.filter((u) => u.includes('/issues?') && !u.includes('labels=owner-check')).length;
    await p.tick(new Date(now.getTime() + 30_000));
    expect(pipelineReads()).toBe(1);
    await p.tick(new Date(now.getTime() + 60_000));
    expect(pipelineReads()).toBe(2);
  });

  it('shows each promoting repository’s last promoted commit, and a failed read of it in its own line (#109)', async () => {
    let down = false;
    const client = new GitHubClient(async (url) => {
      const p = new URL(url).pathname;
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (p === '/user/repos') return json([{ full_name: 'o/acorn', archived: false, private: true, pushed_at: now.toISOString() }]);
      if (p.endsWith('/agent.yml') || p.endsWith('/agent-promote.yml')) return json({});
      if (p.endsWith('/actions/runs')) return json({ workflow_runs: [] });
      if (p === '/repos/o/acorn/commits') return down ? new Response(null, { status: 502 }) : json([{ sha: 'c2' }, { sha: 'c1' }]);
      if (p === '/repos/o/acorn/commits/c1/statuses') return json([{ context: 'prod-promoted', state: 'success', updated_at: '2026-01-02T10:00:00Z' }]);
      return json([]);
    }, 't');
    const p = new Pulse({ github: { client, source: new GitHubSource(client) }, githubError: null, sessions });
    await p.tick(now);
    expect(p.state(now)).toMatchObject({ errors: [], repos: [{ repo: 'o/acorn', rule: 'old', prod: { sha: 'c1', at: '2026-01-02T10:00:00Z', behind: 1 } }] });
    down = true;
    await p.tick(new Date(now.getTime() + 60_000));
    expect(p.state(now).errors).toEqual(['promotion: GitHub 502 for /repos/o/acorn/commits']);
    // The last reading stays on the page.
    expect(p.state(now).repos[0].prod).toEqual({ sha: 'c1', at: '2026-01-02T10:00:00Z', behind: 1 });
  });

  it('one promoting repository’s failed read keeps its last reading and leaves the others’ fresh (#109)', async () => {
    let down = false;
    let birchHead = 'b1';
    const client = new GitHubClient(async (url) => {
      const p = new URL(url).pathname;
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (p === '/user/repos') return json(['acorn', 'birch'].map((n) => ({ full_name: `o/${n}`, archived: false, private: true, pushed_at: now.toISOString() })));
      if (p.endsWith('/agent.yml') || p.endsWith('/agent-promote.yml')) return json({});
      if (p.endsWith('/actions/runs')) return json({ workflow_runs: [] });
      if (p === '/repos/o/acorn/commits') return down ? new Response(null, { status: 502 }) : json([{ sha: 'a1' }]);
      if (p === '/repos/o/birch/commits') return json(birchHead === 'b1' ? [{ sha: 'b1' }] : [{ sha: 'b2' }, { sha: 'b1' }]);
      if (p.endsWith('/commits/a1/statuses') || p.endsWith('/commits/b1/statuses')) return json([{ context: 'prod-promoted', state: 'success', updated_at: '2026-01-02T10:00:00Z' }]);
      return json([]);
    }, 't');
    const p = new Pulse({ github: { client, source: new GitHubSource(client) }, githubError: null, sessions });
    await p.tick(now);
    down = true;
    birchHead = 'b2';
    await p.tick(new Date(now.getTime() + 60_000));
    expect(p.state(now).errors).toEqual(['promotion: GitHub 502 for /repos/o/acorn/commits']);
    expect(p.state(now).repos.map((r) => [r.repo, r.prod])).toEqual([
      ['o/acorn', { sha: 'a1', at: '2026-01-02T10:00:00Z', behind: 0 }],
      ['o/birch', { sha: 'b1', at: '2026-01-02T10:00:00Z', behind: 1 }],
    ]);
  });

  it('reads each repository’s holds line at most once an hour, never with the 30 s and 60 s reads, and keeps it when a read fails (#182)', async () => {
    const urls: string[] = [];
    let down = false;
    const client = new GitHubClient(async (url) => {
      urls.push(url);
      const p = new URL(url).pathname;
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (p === '/user/repos') return json([{ full_name: 'o/acorn', archived: false, private: true, pushed_at: now.toISOString() }]);
      if (p.endsWith('/agent.yml')) return json({});
      if (p.endsWith('/actions/runs')) return json({ workflow_runs: [] });
      if (p === '/repos/o/acorn/pulls' && url.includes('sort=created')) return down ? new Response(null, { status: 502 }) : json([
        { number: 1, created_at: '2026-01-01T00:00:00Z', merged_at: '2026-01-02T00:00:00Z' },
        { number: 2, created_at: '2026-01-01T00:00:00Z', merged_at: null },
      ]);
      if (p === '/repos/o/acorn/issues/comments') return json([
        { issue_url: 'https://api.github.com/repos/o/acorn/issues/1', created_at: '2026-01-01T12:00:00Z', body: '## 🙋 Needs the owner before merging\n\nWhy: its Merge Danger says one-way door.' },
      ]);
      return json([]);
    }, 't');
    const p = new Pulse({ github: { client, source: new GitHubSource(client) }, githubError: null, sessions });
    const holdReads = () => urls.filter((u) => u.includes('/pulls?state=all&sort=created') || u.includes('/issues/comments?since'));
    await p.tick(now);
    const line = { days: 14, opened: 2, held: 1, reasons: [{ kind: 'one-way', reason: 'a one-way door', held: 1, merged: 1, medianWaitHours: 12 }] };
    expect(p.state(now)).toMatchObject({ errors: [], repos: [{ repo: 'o/acorn', holds: line }] });
    expect(holdReads()).toHaveLength(2);
    // The 30 s runs and 60 s pipeline reads of the next hour read no holds.
    for (let s = 30; s < 3600; s += 30) await p.tick(new Date(now.getTime() + s * 1000));
    expect(holdReads()).toHaveLength(2);
    down = true;
    const hour = new Date(now.getTime() + 3600_000);
    await p.tick(hour);
    expect(p.state(hour).errors).toEqual(['holds: GitHub 502 for /repos/o/acorn/pulls']);
    expect(p.state(hour).repos[0].holds).toEqual(line);
    // A failed read waits its hour too.
    await p.tick(new Date(hour.getTime() + 60_000));
    expect(holdReads()).toHaveLength(3);
  });

  it('warns in one line when a public repository’s interaction limit lapses within 30 days, with the command that renews it', async () => {
    const client = new GitHubClient(async (url) => {
      const p = new URL(url).pathname;
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (p === '/user/repos') return json([{ full_name: 'o/acorn', archived: false, private: false, pushed_at: now.toISOString() }]);
      if (p.endsWith('/agent.yml')) return json({});
      if (p.endsWith('/actions/runs')) return json({ workflow_runs: [] });
      if (p.endsWith('/interaction-limits')) return json({ limit: 'collaborators_only', origin: 'repository', expires_at: '2026-01-22T12:00:00Z' });
      return json([]);
    }, 't');
    const p = new Pulse({ github: { client, source: new GitHubSource(client) }, githubError: null, sessions });
    await p.tick(now);
    expect(p.state(now).errors).toEqual([
      "lockdown: o/acorn's interaction limit lapses in 20 days, on 2026-01-22. Renew it: gh api -X PUT repos/o/acorn/interaction-limits -f limit=collaborators_only -f expiry=six_months",
    ]);
  });

  it('without a gh token says so and reads only the sessions', async () => {
    const p = new Pulse({ github: null, githubError: 'no GitHub token: run `gh auth login`', sessions });
    await p.tick(now);
    expect(p.state(now)).toMatchObject({ ready: true, pipelineReady: true, repoCount: 0, rateRemaining: null, errors: ['github: no GitHub token: run `gh auth login`'] });
  });
});

describe('Pulse with the history store', () => {
  const H = 3600_000;
  const run = (id: string, endAgo: number | null): AgentRun => ({
    kind: 'run', id, project: 'acorn', repo: 'o/acorn', job: 'build', title: id, state: endAgo === null ? 'working' : 'done',
    conclusion: endAgo === null ? null : 'success', start: new Date(now.getTime() - (endAgo ?? 0) - H).toISOString(),
    end: endAgo === null ? null : new Date(now.getTime() - endAgo).toISOString(), url: '', pr: null, step: null, usage: null,
  });
  const job = (id: number): GhJob => ({ id, name: 'implement', status: 'completed', conclusion: 'success', started_at: null, completed_at: null, html_url: null, steps: [{ name: 'Checkout', status: 'completed', conclusion: 'success' }] });
  /** A GitHub source that answers from lists, counting what it was asked; `read` waits on `gate`, `backfill` on
   * `backGate` and `readPipeline` on `pipeGate` when given them. */
  const fakeSource = (live: AgentRun[], back: { runs: AgentRun[]; jobs: Record<string, GhJob>; failed?: string[] }, gate?: Promise<void>, backGate?: Promise<void>, pipeGate?: Promise<void>) => {
    const asked = { read: 0, backfill: 0, pipeline: 0 };
    const known: AgentRun[] = [];
    const source = {
      known,
      knowUsage: (runs: AgentRun[]) => void known.push(...runs),
      repoCount: 1,
      mergedAt: [],
      read: async () => (asked.read++, await gate, live),
      backfill: async () => (asked.backfill++, await backGate, { failed: [], ...back }),
      readPipeline: async () => (asked.pipeline++, await pipeGate, [item]),
      readLimits: async () => [],
      readProd: async () => {},
      readHolds: async () => {},
      readOwnerChecks: async () => {},
      job: (id: string) => (id === 'live-done' ? job(7) : undefined),
      steps: () => [],
      checkRuns: () => [],
    };
    return { asked, known, github: { source: source as unknown as GitHubSource, client: { rateRemaining: 1 } as unknown as GitHubClient } };
  };
  const item = { id: 'o/acorn#39', project: 'acorn', repo: 'o/acorn', issue: 39, title: 'x', pr: null, prs: [], stage: 'queued', since: now.toISOString(), blockedBy: [], checks: null, failing: [], events: [], stuck: null } as PipelineItem;
  const memoryStore = (start: History) => {
    const saved: History[] = [];
    let loads = 0;
    return { saved, loads: () => loads, store: { load: () => (loads++, start), save: (h: History) => void saved.push(h) } };
  };

  it('is ready with the runs and sessions before the pipeline read finishes, and signals the first read once it has (#81)', async () => {
    let open = () => {};
    const f = fakeSource([run('live', null)], { runs: [], jobs: {} }, undefined, undefined, new Promise<void>((r) => (open = r)));
    const p = new Pulse({ github: f.github, githubError: null, sessions, history: null });
    let firstRead = false;
    void p.firstRead.then(() => (firstRead = true));
    const first = p.tick(now);
    for (let i = 0; i < 10 && f.asked.pipeline === 0; i++) await Promise.resolve();
    expect(f.asked.pipeline).toBe(1);
    expect(p.state(now)).toMatchObject({ ready: true, pipelineReady: false, items: [] });
    expect(p.state(now).runs.map((r) => r.id)).toEqual(['live']);
    expect(renderBody(p.state(now), now.getTime())).toContain('<section id="needs"><h2>Needs you</h2><p class="quiet">Reading the pipeline…</p></section>');
    await Promise.resolve();
    expect(firstRead).toBe(false);
    open();
    await first;
    expect(firstRead).toBe(true);
    expect(p.state(now)).toMatchObject({ ready: true, pipelineReady: true, items: [{ id: 'o/acorn#39' }] });
    expect(renderBody(p.state(now), now.getTime())).not.toContain('Reading the pipeline…');
  });

  it('while the agent runs cannot be read, keeps "Reading the pipeline…" beside the error, and reads the pipeline once they can (#81)', async () => {
    const f = fakeSource([run('live', null)], { runs: [], jobs: {} });
    let down = true;
    const read = f.github.source.read.bind(f.github.source);
    (f.github.source as unknown as { read: GitHubSource['read'] }).read = async (at) => {
      if (down) throw new Error('GitHub 502 for /user/repos');
      return read(at);
    };
    const p = new Pulse({ github: f.github, githubError: null, sessions, history: null });
    let firstRead = false;
    void p.firstRead.then(() => (firstRead = true));
    await p.tick(now);
    await Promise.resolve();
    expect(p.state(now)).toMatchObject({ ready: true, pipelineReady: false, items: [], errors: ['github: GitHub 502 for /user/repos'] });
    expect(f.asked.pipeline).toBe(0);
    expect(firstRead).toBe(false);
    const html = renderBody(p.state(now), now.getTime());
    expect(html).toContain('<div class="verdict"><b>–</b><span>Reading the pipeline…</span></div>');
    expect(html).not.toContain('All moving');
    down = false;
    const later = new Date(now.getTime() + 30_000);
    await p.tick(later);
    expect(firstRead).toBe(true);
    expect(p.state(later)).toMatchObject({ ready: true, pipelineReady: true, items: [{ id: 'o/acorn#39' }], errors: [] });
  });

  it('backfills once per start, merges it with the live runs into the store, and shows 7 days', async () => {
    const f = fakeSource([run('live-done', H), run('live', null)], { runs: [run('day3', 3 * 24 * H), run('day9', 9 * 24 * H)], jobs: { day3: job(3) } });
    const m = memoryStore({ runs: [], jobs: {} });
    const p = new Pulse({ github: f.github, githubError: null, sessions, history: m.store });
    await p.tick(now);
    await p.tick(new Date(now.getTime() + 30_000));
    await p.tick(new Date(now.getTime() + 60_000));
    expect(f.asked).toEqual({ read: 3, backfill: 1, pipeline: 2 });
    expect(m.loads()).toBe(1);
    const last = m.saved[m.saved.length - 1];
    expect(last.runs.map((r) => r.id)).toEqual(['day3', 'live-done']);
    expect(Object.keys(last.jobs).sort()).toEqual(['day3', 'live-done']);
    expect(p.state(now).runs.map((r) => r.id).sort()).toEqual(['day3', 'live', 'live-done']);
    expect(p.state(now).lanes[0].bars.map((b) => b.id).sort()).toEqual(['day3', 'live', 'live-done']);
  });

  it('reads the store before it fetches anything, so a restart shows the stored days while GitHub is still answering', async () => {
    let open = () => {};
    const f = fakeSource([], { runs: [], jobs: {} }, new Promise<void>((r) => (open = r)));
    const m = memoryStore({ runs: [run('stored', 2 * 24 * H), run('too-old', 7 * 24 * H + H)], jobs: { stored: job(5) } });
    const p = new Pulse({ github: f.github, githubError: null, sessions, history: m.store });
    const first = p.tick(now);
    await Promise.resolve();
    expect(m.loads()).toBe(1);
    expect(f.asked.backfill).toBe(0);
    expect(p.state(now).runs.map((r) => r.id)).toEqual(['stored']);
    // The drawer gets a stored run's steps from its stored job.
    expect(p.detail('stored', now)).toMatchObject({ kind: 'run', steps: [{ name: 'Checkout', state: 'done' }] });
    open();
    await first;
    expect(f.asked.backfill).toBe(1);
  });

  it('is ready with the store and the live read while the backfill is still going', async () => {
    let open = () => {};
    const f = fakeSource([run('live', null)], { runs: [run('day3', 3 * 24 * H)], jobs: {} }, undefined, new Promise<void>((r) => (open = r)));
    const p = new Pulse({ github: f.github, githubError: null, sessions, history: memoryStore({ runs: [run('stored', 2 * 24 * H)], jobs: {} }).store });
    const first = p.tick(now);
    for (let i = 0; i < 10 && f.asked.backfill === 0; i++) await Promise.resolve();
    expect(f.asked.backfill).toBe(1);
    expect(p.state(now)).toMatchObject({ ready: true });
    expect(p.state(now).runs.map((r) => r.id)).toEqual(['stored', 'live']);
    // A tick while the backfill runs reads the sessions but starts no second GitHub read.
    await p.tick(new Date(now.getTime() + 30_000));
    expect(f.asked.read).toBe(1);
    open();
    await first;
    expect(p.state(now).runs.map((r) => r.id)).toEqual(['day3', 'stored', 'live']);
  });

  it('keeps what a partly failed backfill found, and names the repositories it could not read', async () => {
    const f = fakeSource([], { runs: [run('day3', 3 * 24 * H)], jobs: {}, failed: ['o/birch: GitHub 502 for /repos/o/birch/actions/runs'] });
    const p = new Pulse({ github: f.github, githubError: null, sessions, history: memoryStore({ runs: [], jobs: {} }).store });
    await p.tick(now);
    expect(p.state(now)).toMatchObject({ errors: ['history: o/birch: GitHub 502 for /repos/o/birch/actions/runs'] });
    expect(p.state(now).runs.map((r) => r.id)).toEqual(['day3']);
  });

  it('hands the stored runs’ usage to the source, shows a run stored without usage as not reported, and saves when its usage arrives', async () => {
    const usage = { turns: 41, costUsd: 1.23, input: 812_345, output: 20_311, durationMs: 604_000 };
    // A run stored before pulse read usage has no `usage` key at all.
    const { usage: _none, ...old } = run('old', 3 * 24 * H);
    const stored = run('stored', 2 * 24 * H);
    stored.usage = usage;
    let open = () => {};
    const f = fakeSource([], { runs: [{ ...run('old', 3 * 24 * H), usage }], jobs: {} }, undefined, new Promise<void>((r) => (open = r)));
    const m = memoryStore({ runs: [old as AgentRun, stored], jobs: {} });
    const p = new Pulse({ github: f.github, githubError: null, sessions, history: m.store });
    const first = p.tick(now);
    for (let i = 0; i < 10 && f.asked.backfill === 0; i++) await Promise.resolve();
    expect(f.known.map((r) => [r.id, r.usage])).toEqual([['old', undefined], ['stored', usage]]);
    expect(p.state(now).runs.map((r) => [r.id, r.usage])).toEqual([['old', null], ['stored', usage]]);
    expect(m.saved).toHaveLength(0);
    open();
    await first;
    // The same runs, but `old` now has its usage: the store is written.
    expect(m.saved).toHaveLength(1);
    expect(m.saved[0].runs.map((r) => [r.id, r.usage])).toEqual([['old', usage], ['stored', usage]]);
  });

  it('shows a failing backfill in one line, keeps the live runs, and does not retry it', async () => {
    const f = fakeSource([run('live', null)], { runs: [], jobs: {} });
    (f.github.source as unknown as { backfill: () => Promise<never> }).backfill = async () => (f.asked.backfill++, Promise.reject(new Error('GitHub 502 for /repos/o/acorn/actions/runs')));
    const p = new Pulse({ github: f.github, githubError: null, sessions, history: memoryStore({ runs: [], jobs: {} }).store });
    await p.tick(now);
    await p.tick(new Date(now.getTime() + 30_000));
    expect(f.asked.backfill).toBe(1);
    expect(p.state(now)).toMatchObject({ errors: ['history: GitHub 502 for /repos/o/acorn/actions/runs'] });
    expect(p.state(now).runs.map((r) => r.id)).toEqual(['live']);
  });
});
