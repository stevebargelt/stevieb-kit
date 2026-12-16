import { describe, expect, it } from 'vitest';
import { createdFloor, GitHubClient, GitHubSource, mapLimit, type Fetch } from './github.js';

type Reply = { status: number; body?: unknown; etag?: string };

/** A fake GitHub: routes by path (without the query string), records each request's headers. */
export function fakeGitHub(routes: Record<string, Reply | ((headers: Record<string, string>) => Reply)>, etags = false) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetchFn: Fetch = async (url, init) => {
    calls.push({ url, headers: init.headers });
    const u = new URL(url);
    const route = routes[u.pathname + u.search] ?? routes[u.pathname];
    let r = typeof route === 'function' ? route(init.headers) : (route ?? { status: 404 });
    // With `etags`, every answer has one, and a request that sends it back gets a 304.
    if (etags && r.status === 200) r = init.headers['If-None-Match'] === `"${url}"` ? { status: 304 } : { ...r, etag: `"${url}"` };
    const headers: Record<string, string> = { 'x-ratelimit-remaining': '4999' };
    if (r.etag) headers.etag = r.etag;
    return new Response(r.status === 304 || r.status === 404 ? null : JSON.stringify(r.body), { status: r.status, headers });
  };
  return { fetchFn, calls };
}

describe('GitHubClient', () => {
  it('sends If-None-Match with the remembered ETag and reuses the cached body on 304', async () => {
    const { fetchFn, calls } = fakeGitHub({
      '/x': (h) => (h['If-None-Match'] === '"v1"' ? { status: 304 } : { status: 200, body: { n: 1 }, etag: '"v1"' }),
    });
    const gh = new GitHubClient(fetchFn, 'secret-token');
    expect((await gh.get('/x')).body).toEqual({ n: 1 });
    expect((await gh.get('/x')).body).toEqual({ n: 1 });
    expect(calls[0].headers['If-None-Match']).toBeUndefined();
    expect(calls[1].headers['If-None-Match']).toBe('"v1"');
    expect(gh.rateRemaining).toBe(4999);
  });

  it('forgets, at a sweep, the answers not asked for since the last sweep', async () => {
    const reply = (): Reply => ({ status: 200, body: {}, etag: '"e"' });
    const { fetchFn, calls } = fakeGitHub({ '/a': reply, '/b': reply });
    const gh = new GitHubClient(fetchFn, 't');
    await gh.get('/a');
    await gh.get('/b');
    gh.sweep();
    await gh.get('/a');
    gh.sweep();
    await gh.get('/a');
    await gh.get('/b');
    expect(calls.slice(-2).map((c) => c.headers['If-None-Match'])).toEqual(['"e"', undefined]);
  });

  it('reports a 404 as a status, and other errors without the token or the query', async () => {
    const { fetchFn } = fakeGitHub({ '/boom': { status: 502 } });
    const gh = new GitHubClient(fetchFn, 'secret-token');
    expect((await gh.get('/nope')).status).toBe(404);
    await expect(gh.get('/boom?x=1')).rejects.toThrow(/^GitHub 502 for \/boom$/);
  });
});

describe('createdFloor', () => {
  it('is the UTC date of now minus 24 hours, so the URL is stable within a day', () => {
    expect(createdFloor(new Date('2026-03-05T00:10:00Z'))).toBe('2026-03-04');
    expect(createdFloor(new Date('2026-03-05T23:50:00Z'))).toBe('2026-03-04');
  });
});

describe('GitHubSource', () => {
  const now = new Date('2026-03-05T12:00:00Z');
  const routes = () => ({
    '/user/repos': { status: 200, body: [
      { full_name: 'owner/acorn', archived: false, pushed_at: '2026-03-04T00:00:00Z' },
      { full_name: 'owner/birch', archived: false, pushed_at: '2026-03-04T00:00:00Z' },
      { full_name: 'owner/old', archived: false, pushed_at: '2025-11-01T00:00:00Z' },
      { full_name: 'owner/frozen', archived: true, pushed_at: '2026-03-04T00:00:00Z' },
    ] },
    '/repos/owner/acorn/contents/.github/workflows/agent.yml': { status: 200, body: {} },
    '/repos/owner/old/contents/.github/workflows/agent.yml': { status: 200, body: {} },
    '/repos/owner/frozen/contents/.github/workflows/agent.yml': { status: 200, body: {} },
    '/repos/owner/acorn/actions/runs': { status: 200, body: { workflow_runs: [
      { id: 1, name: 'Agent', display_title: 'Done one', status: 'completed', conclusion: 'success', created_at: '2026-03-05T09:00:00Z', html_url: 'u1' },
      { id: 2, name: 'Agent', display_title: 'Skipped', status: 'completed', conclusion: 'skipped', created_at: '2026-03-05T09:00:00Z', html_url: 'u2' },
      { id: 3, name: 'CI', display_title: 'Not agent', status: 'completed', conclusion: 'success', created_at: '2026-03-05T09:00:00Z', html_url: 'u3' },
    ] } },
    '/repos/owner/acorn/actions/runs/1/jobs': { status: 200, body: { jobs: [
      { id: 10, name: 'implement', status: 'completed', conclusion: 'success', started_at: '2026-03-05T09:01:00Z', completed_at: '2026-03-05T09:30:00Z', html_url: 'j10', steps: [{ name: 'Run anthropics/claude-code-action@v1' }] },
    ] } },
  });

  it('reads only active, unarchived repos with agent.yml, and agent runs from Agent workflows that were not skipped', async () => {
    const { fetchFn, calls } = fakeGitHub(routes());
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    const runs = await src.read(now);
    expect(src.repoCount).toBe(1);
    expect(runs.map((r) => [r.project, r.title, r.state])).toEqual([['acorn', 'Done one', 'done']]);
    expect(calls.some((c) => c.url.includes('/runs/2/jobs') || c.url.includes('/runs/3/jobs'))).toBe(false);
    expect(calls.find((c) => c.url.includes('/actions/runs?'))!.url).toContain('created=%3E%3D2026-03-04');
  });

  it('gives each repository its auto-merge rule: Verification setup once its Doctor passed, else the old rule (#107)', async () => {
    const r = routes() as Record<string, Reply>;
    r['/repos/owner/birch/contents/.github/workflows/agent.yml'] = { status: 200, body: {} };
    r['/repos/owner/acorn/actions/workflows/agent-verify-doctor.yml/runs'] = { status: 200, body: { total_count: 2, workflow_runs: [] } };
    r['/repos/owner/birch/actions/workflows/agent-verify-doctor.yml/runs'] = { status: 200, body: { total_count: 0, workflow_runs: [] } };
    const { fetchFn, calls } = fakeGitHub(r);
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    await src.listRepos(now);
    expect(src.repoRules).toEqual([{ repo: 'owner/acorn', rule: 'verification' }, { repo: 'owner/birch', rule: 'old' }]);
    expect(calls.find((c) => c.url.includes('/owner/acorn/actions/workflows/agent-verify-doctor.yml/runs'))!.url).toContain('branch=main&status=success&event=workflow_dispatch');
  });

  it('reads the holds line from the pull requests opened in 14 days, paged until one reaches back past them, and the comments since (#182)', async () => {
    const r = routes() as Record<string, Reply>;
    const pr = (number: number, daysAgo: number) => ({ number, created_at: new Date(now.getTime() - daysAgo * 24 * 3600_000).toISOString(), merged_at: null });
    // A full first page, all inside the 14 days: the second is read, and it reaches back past them, so no third.
    r['/repos/owner/acorn/pulls?state=all&sort=created&direction=desc&per_page=100&page=1'] = { status: 200, body: Array.from({ length: 100 }, (_, i) => pr(200 - i, 1)) };
    r['/repos/owner/acorn/pulls?state=all&sort=created&direction=desc&per_page=100&page=2'] = { status: 200, body: Array.from({ length: 100 }, (_, i) => pr(100 - i, i < 50 ? 2 : 20)) };
    r['/repos/owner/acorn/issues/comments'] = { status: 200, body: [
      { issue_url: 'https://api.github.com/repos/owner/acorn/issues/200', created_at: now.toISOString(), body: '## 🙋 Needs the owner before merging\n\nWhy: it changes a.yml.' },
      { issue_url: 'https://api.github.com/repos/owner/acorn/issues/199', created_at: now.toISOString(), body: null },
    ] };
    const { fetchFn, calls } = fakeGitHub(r);
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    await src.listRepos(now);
    await src.readHolds(now);
    expect(src.repoRules[0]).toEqual({ repo: 'owner/acorn', rule: 'old', holds: { days: 14, opened: 150, held: 1, reasons: [{ kind: 'held-path', reason: 'a held path', held: 1, merged: 0, medianWaitHours: null }] } });
    expect(calls.filter((c) => c.url.includes('/pulls?')).map((c) => new URL(c.url).searchParams.get('page'))).toEqual(['1', '2']);
    expect(calls.find((c) => c.url.includes('/issues/comments?'))!.url).toContain('since=2026-02-19T12:00:00.000Z&per_page=100&page=1');
  });

  it('refuses a holds line when the comments fill every page, keeping the last line: the newest holds would be missed (#182)', async () => {
    const r = routes() as Record<string, Reply>;
    r['/repos/owner/acorn/pulls'] = { status: 200, body: [] };
    r['/repos/owner/acorn/issues/comments'] = { status: 200, body: Array.from({ length: 100 }, () => ({ issue_url: 'https://api.github.com/repos/owner/acorn/issues/1', created_at: now.toISOString(), body: 'ok' })) };
    const { fetchFn } = fakeGitHub(r);
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    await src.listRepos(now);
    await expect(src.readHolds(now)).rejects.toThrow('owner/acorn: more than 1000 comments in 14 days, so its holds line would undercount');
    expect(src.repoRules[0].holds).toBeUndefined();
  });

  it('reads each repository’s pull requests labelled owner-check, open or merged, newest first, leaving out issues and closed ones, and keeps the last list when a read fails (#253)', async () => {
    const r = routes() as Record<string, Reply>;
    const item = (number: number, state: string, pr: { merged_at: string | null } | undefined) => ({ number, title: `t${number}`, html_url: `https://github.com/owner/acorn/pull/${number}`, state, created_at: `2026-03-0${number}T00:00:00Z`, ...(pr ? { pull_request: pr } : {}) });
    r['/repos/owner/acorn/issues'] = { status: 200, body: [item(4, 'open', { merged_at: null }), item(3, 'closed', { merged_at: '2026-03-04T00:00:00Z' }), item(2, 'closed', { merged_at: null }), item(1, 'open', undefined)] };
    const { fetchFn, calls } = fakeGitHub(r);
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    await src.listRepos(now);
    await src.readOwnerChecks();
    expect(src.repoRules.map((x) => x.ownerChecks)).toEqual([[
      { number: 4, title: 't4', url: 'https://github.com/owner/acorn/pull/4', merged: false, created: '2026-03-04T00:00:00Z' },
      { number: 3, title: 't3', url: 'https://github.com/owner/acorn/pull/3', merged: true, created: '2026-03-03T00:00:00Z' },
    ]]);
    expect(calls.find((c) => c.url.includes('/owner/acorn/issues?'))!.url).toContain('labels=owner-check&state=all&sort=created&direction=desc&per_page=100');
    r['/repos/owner/acorn/issues'] = { status: 502 };
    await expect(src.readOwnerChecks()).rejects.toThrow('GitHub 502 for /repos/owner/acorn/issues');
    expect(src.repoRules[0].ownerChecks).toHaveLength(2);
  });

  it('reads the last promoted commit of each repository with agent-promote.yml: the newest of main’s commits whose prod-promoted is success (#109)', async () => {
    const r = routes() as Record<string, Reply>;
    r['/user/repos'] = { status: 200, body: [
      { full_name: 'owner/acorn', archived: false, default_branch: 'trunk', pushed_at: '2026-03-04T00:00:00Z' },
      { full_name: 'owner/birch', archived: false, pushed_at: '2026-03-04T00:00:00Z' },
      { full_name: 'owner/cedar', archived: false, pushed_at: '2026-03-04T00:00:00Z' },
    ] };
    for (const n of ['birch', 'cedar']) r[`/repos/owner/${n}/contents/.github/workflows/agent.yml`] = { status: 200, body: {} };
    for (const n of ['acorn', 'birch']) r[`/repos/owner/${n}/contents/.github/workflows/agent-promote.yml`] = { status: 200, body: {} };
    const st = (context: string, state: string, updated_at: string) => ({ context, state, updated_at });
    r['/repos/owner/acorn/commits'] = { status: 200, body: [{ sha: 'a3' }, { sha: 'a2' }, { sha: 'a1' }, { sha: 'a0' }] };
    r['/repos/owner/acorn/commits/a3/statuses'] = { status: 200, body: [st('dev-proven', 'success', '2026-03-05T11:00:00Z')] };
    // A newer failed prod-promoted is not a promotion: the newest status of the context is what counts.
    r['/repos/owner/acorn/commits/a2/statuses'] = { status: 200, body: [st('prod-promoted', 'failure', '2026-03-05T10:30:00Z'), st('prod-promoted', 'success', '2026-03-05T10:00:00Z')] };
    r['/repos/owner/acorn/commits/a1/statuses'] = { status: 200, body: [st('dev-proven', 'success', '2026-03-05T09:30:00Z'), st('prod-promoted', 'success', '2026-03-05T09:00:00Z')] };
    r['/repos/owner/birch/commits'] = { status: 200, body: [{ sha: 'b1' }] };
    const { fetchFn, calls } = fakeGitHub(r);
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    await src.listRepos(now);
    expect(src.repoRules).toEqual([{ repo: 'owner/acorn', rule: 'old' }, { repo: 'owner/birch', rule: 'old' }, { repo: 'owner/cedar', rule: 'old' }]);
    await src.readProd();
    expect(src.repoRules).toEqual([
      { repo: 'owner/acorn', rule: 'old', prod: { sha: 'a1', at: '2026-03-05T09:00:00Z', behind: 2 } },
      // None of main's newest commits is promoted: prod is further back, or was never promoted.
      { repo: 'owner/birch', rule: 'old', prod: { sha: null, at: null, behind: 1 } },
      { repo: 'owner/cedar', rule: 'old' },
    ]);
    expect(calls.find((c) => c.url.includes('/owner/acorn/commits?'))!.url).toContain('sha=trunk&per_page=50');
    // The walk stops at the promoted commit.
    expect(calls.some((c) => c.url.includes('/commits/a0/statuses'))).toBe(false);
    expect(calls.some((c) => c.url.includes('/owner/cedar/commits'))).toBe(false);
  });

  it('caches a completed run’s jobs for good and rechecks repos only after 15 minutes', async () => {
    const { fetchFn, calls } = fakeGitHub(routes());
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    await src.read(now);
    await src.read(new Date(now.getTime() + 30_000));
    expect(calls.filter((c) => c.url.includes('/runs/1/jobs'))).toHaveLength(1);
    expect(calls.filter((c) => c.url.includes('/user/repos'))).toHaveLength(1);
    await src.read(new Date(now.getTime() + 15 * 60_000));
    expect(calls.filter((c) => c.url.includes('/user/repos'))).toHaveLength(2);
  });

  it('reads the interaction limit of each public agent-runner repository, leaves out one it may not read, and reads again after 15 minutes', async () => {
    const r = routes() as Record<string, unknown>;
    r['/user/repos'] = { status: 200, body: [
      { full_name: 'owner/acorn', archived: false, private: false, pushed_at: '2026-03-04T00:00:00Z' },
      { full_name: 'owner/cedar', archived: false, private: false, pushed_at: '2026-03-04T00:00:00Z' },
      { full_name: 'owner/hidden', archived: false, private: true, pushed_at: '2026-03-04T00:00:00Z' },
    ] };
    for (const name of ['cedar', 'hidden']) r[`/repos/owner/${name}/contents/.github/workflows/agent.yml`] = { status: 200, body: {} };
    const limit = { limit: 'collaborators_only', origin: 'repository', expires_at: '2026-03-25T00:00:00Z' };
    r['/repos/owner/acorn/interaction-limits'] = { status: 200, body: limit };
    r['/repos/owner/hidden/interaction-limits'] = { status: 200, body: limit };
    const { fetchFn, calls } = fakeGitHub(r as Parameters<typeof fakeGitHub>[0]);
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    expect(await src.readLimits(now)).toEqual([{ repo: 'owner/acorn', limit }]);
    await src.readLimits(new Date(now.getTime() + 60_000));
    const reads = () => calls.filter((c) => c.url.endsWith('/interaction-limits')).map((c) => new URL(c.url).pathname);
    expect(reads()).toEqual(['/repos/owner/acorn/interaction-limits', '/repos/owner/cedar/interaction-limits']);
    await src.readLimits(new Date(now.getTime() + 15 * 60_000));
    expect(reads()).toHaveLength(4);
  });

  const usage = { turns: 41, costUsd: 1.23, input: 812_345, output: 20_311, durationMs: 604_000 };
  const annotations = (r: Record<string, unknown>, id: number, body: unknown) => {
    r[`/repos/owner/acorn/check-runs/${id}/annotations`] = { status: 200, body };
  };

  it('reads a done agent run’s usage from its job’s agent-usage annotation once, and keeps it', async () => {
    const r = routes() as Record<string, unknown>;
    annotations(r, 10, [{ title: 'agent-usage', message: JSON.stringify(usage) }]);
    const { fetchFn, calls } = fakeGitHub(r as Parameters<typeof fakeGitHub>[0]);
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    expect((await src.read(now))[0].usage).toEqual(usage);
    // Fifteen minutes on, the client has swept its answers; the usage is still not read again.
    for (const m of [30_000, 15 * 60_000, 31 * 60_000]) expect((await src.read(new Date(now.getTime() + m)))[0].usage).toEqual(usage);
    expect(calls.filter((c) => c.url.includes('/annotations'))).toHaveLength(1);
    expect(calls.find((c) => c.url.includes('/annotations'))!.url).toBe('https://api.github.com/repos/owner/acorn/check-runs/10/annotations?per_page=100');
  });

  it('gives a job without an agent-usage annotation usage null, read once, and a working job no read at all', async () => {
    const r = routes() as Record<string, unknown>;
    annotations(r, 10, [{ title: 'Deprecation', message: 'Node 20 is deprecated' }]);
    r['/repos/owner/acorn/actions/runs'] = { status: 200, body: { workflow_runs: [
      { id: 1, name: 'Agent', display_title: 'Done one', status: 'completed', conclusion: 'success', created_at: '2026-03-05T09:00:00Z', html_url: 'u1' },
      { id: 5, name: 'Agent', display_title: 'Going', status: 'in_progress', conclusion: null, created_at: '2026-03-05T11:00:00Z', html_url: 'u5' },
    ] } };
    r['/repos/owner/acorn/actions/runs/5/jobs'] = { status: 200, body: { jobs: [
      { id: 50, name: 'implement', status: 'in_progress', conclusion: null, started_at: '2026-03-05T11:01:00Z', completed_at: null, html_url: 'j50', steps: [{ name: 'Run anthropics/claude-code-action@v1', status: 'in_progress' }] },
    ] } };
    const { fetchFn, calls } = fakeGitHub(r as Parameters<typeof fakeGitHub>[0]);
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    await src.read(now);
    const runs = await src.read(new Date(now.getTime() + 30_000));
    expect(runs.map((a) => [a.title, a.usage])).toEqual([['Done one', null], ['Going', null]]);
    expect(calls.filter((c) => c.url.includes('/annotations')).map((c) => new URL(c.url).pathname)).toEqual(['/repos/owner/acorn/check-runs/10/annotations']);
  });

  it('does not read the annotations of a done run that ended before the 24-hour window', async () => {
    const r = routes() as Record<string, unknown>;
    annotations(r, 10, [{ title: 'agent-usage', message: JSON.stringify(usage) }]);
    const { fetchFn, calls } = fakeGitHub(r as Parameters<typeof fakeGitHub>[0]);
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    expect(await src.read(new Date(now.getTime() + 25 * 3600_000))).toEqual([]);
    expect(calls.filter((c) => c.url.includes('/annotations'))).toHaveLength(0);
  });

  it('tries a failed annotations read again at the next read, keeping the run meanwhile', async () => {
    const r = routes() as Record<string, unknown>;
    let fail = true;
    r['/repos/owner/acorn/check-runs/10/annotations'] = () => (fail ? { status: 502 } : { status: 200, body: [{ title: 'agent-usage', message: JSON.stringify(usage) }] });
    const { fetchFn } = fakeGitHub(r as Parameters<typeof fakeGitHub>[0]);
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    // Not known yet, so not null: the history store saves it with no `usage` key, and a restart reads it again.
    const first = await src.read(now);
    expect(first.map((a) => a.usage)).toEqual([undefined]);
    const restarted = new GitHubSource(new GitHubClient(fetchFn, 't'));
    restarted.knowUsage(JSON.parse(JSON.stringify(first)));
    fail = false;
    expect((await restarted.read(now)).map((a) => a.usage)).toEqual([usage]);
    expect((await src.read(new Date(now.getTime() + 30_000))).map((a) => a.usage)).toEqual([usage]);
  });

  it('does not read the annotations of a run whose usage it was handed (the history store’s), even when that is null', async () => {
    const r = routes() as Record<string, unknown>;
    annotations(r, 10, [{ title: 'agent-usage', message: JSON.stringify(usage) }]);
    const { fetchFn, calls } = fakeGitHub(r as Parameters<typeof fakeGitHub>[0]);
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    const stored = { kind: 'run' as const, id: 'owner/acorn#job10', project: 'acorn', repo: 'owner/acorn', job: 'build', title: 'Done one', state: 'done' as const, conclusion: 'success', start: '2026-03-05T09:01:00Z', end: '2026-03-05T09:30:00Z', url: 'j10', pr: null, step: null, usage: null };
    src.knowUsage([stored]);
    expect((await src.read(now))[0].usage).toBeNull();
    await src.backfill(now);
    expect(calls.filter((c) => c.url.includes('/annotations'))).toHaveLength(0);
  });

  it('backfills the completed agent runs of the last 7 days, with their jobs', async () => {
    const r = routes() as Record<string, unknown>;
    r['/repos/owner/acorn/actions/runs'] = { status: 200, body: { workflow_runs: [
      { id: 1, name: 'Agent', display_title: 'Three days ago', status: 'completed', conclusion: 'success', created_at: '2026-03-02T09:00:00Z', html_url: 'u1' },
      { id: 4, name: 'Agent', display_title: 'Eight days ago', status: 'completed', conclusion: 'success', created_at: '2026-02-26T09:00:00Z', html_url: 'u4' },
      { id: 2, name: 'Agent', display_title: 'Skipped', status: 'completed', conclusion: 'skipped', created_at: '2026-03-02T09:00:00Z', html_url: 'u2' },
    ] } };
    r['/repos/owner/acorn/actions/runs/1/jobs'] = { status: 200, body: { jobs: [
      { id: 10, name: 'implement', status: 'completed', conclusion: 'failure', started_at: '2026-03-02T09:01:00Z', completed_at: '2026-03-02T09:30:00Z', html_url: 'j10', steps: [{ name: 'Run anthropics/claude-code-action@v1' }] },
    ] } };
    r['/repos/owner/acorn/actions/runs/4/jobs'] = { status: 200, body: { jobs: [
      { id: 40, name: 'implement', status: 'completed', conclusion: 'success', started_at: '2026-02-26T09:01:00Z', completed_at: '2026-02-26T09:30:00Z', html_url: 'j40', steps: [{ name: 'Run anthropics/claude-code-action@v1' }] },
    ] } };
    annotations(r, 10, [{ title: 'agent-usage', message: JSON.stringify(usage) }]);
    const { fetchFn, calls } = fakeGitHub(r as Parameters<typeof fakeGitHub>[0]);
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    const got = await src.backfill(now);
    expect(got.runs.map((a) => [a.id, a.title, a.conclusion, a.usage])).toEqual([['owner/acorn#job10', 'Three days ago', 'failure', usage]]);
    expect(got.jobs['owner/acorn#job10'].id).toBe(10);
    const list = calls.find((c) => c.url.includes('/actions/runs?'))!.url;
    expect(list).toContain('status=completed&created=%3E%3D2026-02-26&per_page=100&page=1');
    expect(calls.some((c) => c.url.includes('/runs/2/jobs'))).toBe(false);
  });

  it('keeps the other repositories when one fails in a backfill, and names the one that failed', async () => {
    const r = routes() as Record<string, unknown>;
    r['/user/repos'] = { status: 200, body: [
      { full_name: 'owner/acorn', archived: false, pushed_at: '2026-03-04T00:00:00Z' },
      { full_name: 'owner/birch', archived: false, pushed_at: '2026-03-04T00:00:00Z' },
    ] };
    r['/repos/owner/birch/contents/.github/workflows/agent.yml'] = { status: 200, body: {} };
    r['/repos/owner/birch/actions/runs'] = { status: 502 };
    const { fetchFn } = fakeGitHub(r as Parameters<typeof fakeGitHub>[0]);
    const got = await new GitHubSource(new GitHubClient(fetchFn, 't')).backfill(now);
    expect(got.runs.map((a) => a.id)).toEqual(['owner/acorn#job10']);
    expect(got.failed).toEqual(['owner/birch: GitHub 502 for /repos/owner/birch/actions/runs']);
  });

  it('reads up to 20 pages of runs per repository in a backfill', async () => {
    const r = routes() as Record<string, unknown>;
    const full = Array.from({ length: 100 }, (_, i) => ({ id: 1000 + i, name: 'CI', display_title: 'ci', status: 'completed', conclusion: 'success', created_at: '2026-03-02T09:00:00Z', html_url: '' }));
    r['/repos/owner/acorn/actions/runs'] = { status: 200, body: { workflow_runs: full } };
    const { fetchFn, calls } = fakeGitHub(r as Parameters<typeof fakeGitHub>[0]);
    await new GitHubSource(new GitHubClient(fetchFn, 't')).backfill(now);
    expect(calls.filter((c) => c.url.includes('/actions/runs?')).map((c) => new URL(c.url).searchParams.get('page'))).toEqual(Array.from({ length: 20 }, (_, i) => String(i + 1)));
  });
});

describe('GitHubSource pipeline', () => {
  const now = new Date('2026-03-05T12:00:00Z');
  const at = (minAgo: number) => new Date(now.getTime() - minAgo * 60_000).toISOString();
  const issue = (number: number, labels: string[], o: object = {}) => ({ number, title: `Issue ${number}`, body: '', state: 'open', labels: labels.map((name) => ({ name })), created_at: at(600), ...o });
  const pull = (number: number, body: string, o: object = {}) => ({ number, title: `PR ${number}`, body, state: 'open', draft: true, labels: [], created_at: at(120), updated_at: at(60), merged_at: null, auto_merge: null, head: { sha: `sha${number}` }, ...o });
  const routes = () => ({
    '/user/repos': { status: 200, body: [{ full_name: 'owner/acorn', archived: false, pushed_at: at(60) }] },
    '/repos/owner/acorn/contents/.github/workflows/agent.yml': { status: 200, body: {} },
    '/repos/owner/acorn/actions/runs': { status: 200, body: { workflow_runs: [
      { id: 5, name: 'Agent review', display_title: 'PR 52', status: 'in_progress', conclusion: null, created_at: at(3), html_url: 'u5', check_suite_id: 500, pull_requests: [{ number: 52 }] },
      { id: 6, name: 'Agent mention', display_title: 'PR 52', status: 'completed', conclusion: 'skipped', created_at: at(3), html_url: 'u6', check_suite_id: 600 },
    ] } },
    '/repos/owner/acorn/actions/runs/5/jobs': { status: 200, body: { jobs: [
      { id: 99, name: 'review', status: 'in_progress', conclusion: null, started_at: at(2), completed_at: null, html_url: 'j99', steps: [{ name: 'Run anthropics/claude-code-action@v1' }] },
    ] } },
    '/repos/owner/acorn/issues?state=open&labels=ready-for-agent&per_page=100': { status: 200, body: [
      issue(39, ['ready-for-agent', 'agent-working']),
      issue(40, ['ready-for-agent'], { body: 'Blocked by: #38, #37' }),
      issue(41, ['ready-for-agent'], { issue_dependencies_summary: { blocked_by: 2 } }),
      issue(52, ['ready-for-agent'], { pull_request: {} }),
    ] },
    '/repos/owner/acorn/issues?state=open&labels=agent-working&per_page=100': { status: 200, body: [issue(39, ['ready-for-agent', 'agent-working'])] },
    '/repos/owner/acorn/issues?state=open&labels=ready-for-human&per_page=100': { status: 200, body: [] },
    '/repos/owner/acorn/pulls?state=open&per_page=100': { status: 200, body: [pull(52, 'Work.\n\nCloses #39'), pull(53, 'No issue here')] },
    '/repos/owner/acorn/pulls?state=closed&sort=updated&direction=desc&per_page=50': { status: 200, body: [
      pull(50, 'fixes #36', { state: 'closed', merged_at: at(120) }),
      pull(49, 'Closes #35', { state: 'closed', merged_at: at(30 * 60) }),
      pull(48, 'Closes #34', { state: 'closed' }),
    ] },
    '/repos/owner/acorn/issues/36': { status: 200, body: issue(36, [], { state: 'closed' }) },
    '/repos/owner/acorn/issues/37': { status: 200, body: issue(37, [], { state: 'closed', state_reason: 'completed' }) },
    '/repos/owner/acorn/issues/38': { status: 200, body: issue(38, []) },
    '/repos/owner/acorn/issues/41/dependencies/blocked_by': { status: 200, body: [
      { number: 30, state: 'closed', state_reason: 'completed' },
      { number: 33, state: 'closed', state_reason: 'not_planned' },
    ] },
    ...Object.fromEntries([36, 40, 41, 50, 52].map((n) => [`/repos/owner/acorn/issues/${n}/events`, { status: 200, body: [] }])),
    '/repos/owner/acorn/issues/39/events': { status: 200, body: [{ event: 'labeled', created_at: at(50), label: { name: 'agent-working' } }] },
    '/repos/owner/acorn/commits/sha52/check-runs': { status: 200, body: { check_runs: [
      { id: 7, name: 'test', status: 'completed', conclusion: 'success', completed_at: at(20), check_suite: { id: 1 } },
      { id: 99, name: 'review', status: 'in_progress', conclusion: null, completed_at: null, check_suite: { id: 500 } },
      { id: 8, name: 'mention', status: 'completed', conclusion: 'cancelled', completed_at: at(1), check_suite: { id: 600 } },
    ] } },
  });

  it('reads each issue on its way, links its PR, rolls up the PR’s checks without the agent’s, and finds its blockers', async () => {
    const { fetchFn } = fakeGitHub(routes());
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    await src.read(now);
    const items = await src.readPipeline(now);
    expect(items.map((i) => [i.issue, i.stage, i.pr, i.checks, i.blockedBy])).toEqual([
      [36, 'merged', 50, null, []],
      [39, 'review', 52, 'green', []],
      [40, 'queued', null, null, [38]],
      [41, 'queued', null, null, [33]],
    ]);
    expect(items[1]).toMatchObject({ id: 'owner/acorn#39', project: 'acorn', repo: 'owner/acorn', title: 'Issue 39', since: at(2) });
    expect(items[1].events.map((e) => e.what)).toEqual(['opened pull request #52', 'labelled agent-working']);
  });

  it('links a Part of #n PR to its issue, beside the issue’s merged partial PRs, and does not count a partial merge as an issue closed', async () => {
    const r = routes() as Record<string, any>;
    r['/repos/owner/acorn/issues?state=open&labels=ready-for-agent&per_page=100'].body.push(issue(42, ['ready-for-agent']));
    r['/repos/owner/acorn/pulls?state=open&per_page=100'].body.push(pull(54, 'Second half.\n\nPart of #42', { draft: false }));
    r['/repos/owner/acorn/pulls?state=closed&sort=updated&direction=desc&per_page=50'].body.unshift(pull(51, 'part of #42', { state: 'closed', merged_at: at(180) }));
    for (const n of [42, 54]) r[`/repos/owner/acorn/issues/${n}/events`] = { status: 200, body: [] };
    r['/repos/owner/acorn/commits/sha54/check-runs'] = { status: 200, body: { check_runs: [] } };
    const { fetchFn } = fakeGitHub(r);
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    await src.read(now);
    const items = await src.readPipeline(now);
    expect(items.find((i) => i.issue === 42)).toMatchObject({ stage: 'ready', pr: 54, prs: [51, 54] });
    expect(items.find((i) => i.issue === 39)).toMatchObject({ pr: 52, prs: [52] });
    expect(src.mergedAt).toHaveLength(2);
  });

  it('keeps the PR’s own check runs (not the agent’s) for the issue’s drawer, and the agent run’s steps for its own', async () => {
    const r = routes() as Record<string, any>;
    r['/repos/owner/acorn/commits/sha52/check-runs'].body.check_runs[0].started_at = at(25);
    r['/repos/owner/acorn/actions/runs/5/jobs'].body.jobs[0].steps = [
      { name: 'Set up job', status: 'completed', conclusion: 'success', started_at: at(2), completed_at: at(1.5) },
      { name: 'Run anthropics/claude-code-action@v1', status: 'in_progress', conclusion: null, started_at: at(1.5), completed_at: null },
      { name: 'Post summary', status: 'queued', conclusion: null, started_at: null, completed_at: null },
    ];
    const { fetchFn } = fakeGitHub(r);
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    const runs = await src.read(now);
    await src.readPipeline(now);
    expect(src.checkRuns('owner/acorn#39', now)).toEqual([{ name: 'test', state: 'done', durationMs: 5 * 60_000 }]);
    expect(src.checkRuns('owner/acorn#40', now)).toEqual([]);
    expect(runs[0]).toMatchObject({ id: 'owner/acorn#job99', state: 'working', step: 'Run anthropics/claude-code-action@v1' });
    expect(src.steps('owner/acorn#job99', now)).toEqual([
      { name: 'Set up job', state: 'done', durationMs: 30_000 },
      { name: 'Run anthropics/claude-code-action@v1', state: 'working', durationMs: 90_000 },
      { name: 'Post summary', state: 'waiting', durationMs: null },
    ]);
    expect(src.steps('owner/acorn#job1', now)).toEqual([]);
  });

  it('counts merges that close an issue over 7 days, reading closed PRs a page further while the last page reaches back that far', async () => {
    const r = routes() as Record<string, unknown>;
    const page1 = Array.from({ length: 50 }, (_, i) => pull(200 - i, `Closes #${300 + i}`, { state: 'closed', merged_at: at(60 * 24 * 2), updated_at: at(60 * 24 * 2) }));
    page1[0] = pull(200, 'No issue', { state: 'closed', merged_at: at(60), updated_at: at(60) });
    r['/repos/owner/acorn/pulls?state=closed&sort=updated&direction=desc&per_page=50'] = { status: 200, body: page1 };
    r['/repos/owner/acorn/pulls?state=closed&sort=updated&direction=desc&per_page=50&page=2'] = { status: 200, body: [
      pull(140, 'Closes #36', { state: 'closed', merged_at: at(60 * 24 * 6.5), updated_at: at(60 * 24 * 6.5) }),
      pull(139, 'Closes #35', { state: 'closed', merged_at: at(60 * 24 * 8), updated_at: at(60 * 24 * 8) }),
    ] };
    const { fetchFn, calls } = fakeGitHub(r as Parameters<typeof fakeGitHub>[0]);
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    await src.read(now);
    await src.readPipeline(now);
    expect(calls.filter((c) => c.url.includes('state=closed')).map((c) => new URL(c.url).searchParams.get('page'))).toEqual([null, '2']);
    expect(src.mergedAt).toHaveLength(50);
    expect(src.mergedAt).toContain(at(60 * 24 * 6.5));
    expect(src.mergedAt).not.toContain(at(60));
  });

  it('reads one closed page when it does not reach back 7 days', async () => {
    const { fetchFn, calls } = fakeGitHub(routes());
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    await src.read(now);
    await src.readPipeline(now);
    expect(calls.filter((c) => c.url.includes('state=closed'))).toHaveLength(1);
    expect(src.mergedAt.sort()).toEqual([at(30 * 60), at(120)]);
  });

  it('counts a merge per issue closed: two for a PR closing two issues, one for an issue two PRs close', async () => {
    const r = routes() as Record<string, unknown>;
    r['/repos/owner/acorn/pulls?state=closed&sort=updated&direction=desc&per_page=50'] = { status: 200, body: [
      pull(90, 'Closes #70, closes #71', { state: 'closed', merged_at: at(60), updated_at: at(60) }),
      pull(89, 'Closes #72', { state: 'closed', merged_at: at(120), updated_at: at(120) }),
      pull(88, 'Closes #72', { state: 'closed', merged_at: at(60 * 30), updated_at: at(60 * 30) }),
    ] };
    const { fetchFn } = fakeGitHub(r as Parameters<typeof fakeGitHub>[0]);
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    await src.read(now);
    await src.readPipeline(now);
    expect(src.mergedAt.sort()).toEqual([at(120), at(60), at(60)]);
  });

  it('sends If-None-Match on every request after the first read, and reuses each 304', async () => {
    const { fetchFn, calls } = fakeGitHub(routes(), true);
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    await src.read(now);
    const first = await src.readPipeline(now);
    const before = calls.length;
    const later = new Date(now.getTime() + 60_000);
    await src.read(later);
    const second = await src.readPipeline(later);
    const again = calls.slice(before).filter((c) => !c.url.includes('/user/repos') && !c.url.includes('/contents/'));
    expect(again.length).toBeGreaterThan(10);
    expect(again.filter((c) => !c.headers['If-None-Match']).map((c) => c.url)).toEqual([]);
    expect(second.map((i) => [i.issue, i.stage])).toEqual(first.map((i) => [i.issue, i.stage]));
  });
});

describe('GitHubSource in parallel (#81)', () => {
  const now = new Date('2026-03-05T12:00:00Z');
  const at = (minAgo: number) => new Date(now.getTime() - minAgo * 60_000).toISOString();
  const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  const issue = (number: number) => ({ number, title: `Issue ${number}`, body: '', state: 'open', labels: [{ name: 'ready-for-agent' }], created_at: at(600) });
  /** Eight repositories with the runner, each with an agent run and eight queued issues. */
  const routes = () => {
    const r: Record<string, Reply> = {
      '/user/repos': { status: 200, body: names.map((n) => ({ full_name: `owner/${n}`, archived: false, pushed_at: at(60) })) },
    };
    for (const n of names) {
      r[`/repos/owner/${n}/contents/.github/workflows/agent.yml`] = { status: 200, body: {} };
      r[`/repos/owner/${n}/actions/runs`] = { status: 200, body: { workflow_runs: [{ id: 1, name: 'Agent', display_title: n, status: 'in_progress', conclusion: null, created_at: at(3), html_url: '' }] } };
      r[`/repos/owner/${n}/actions/runs/1/jobs`] = { status: 200, body: { jobs: [] } };
      r[`/repos/owner/${n}/issues?state=open&labels=ready-for-agent&per_page=100`] = { status: 200, body: Array.from({ length: 8 }, (_, i) => issue(i + 1)) };
      r[`/repos/owner/${n}/pulls?state=open&per_page=100`] = { status: 200, body: [] };
      r[`/repos/owner/${n}/pulls?state=closed&sort=updated&direction=desc&per_page=50`] = { status: 200, body: [] };
      for (let i = 1; i <= 8; i++) r[`/repos/owner/${n}/issues/${i}/events`] = { status: 200, body: [] };
    }
    return r;
  };
  /** A stub GitHub that counts the requests in flight. Each answer waits 1 to 5 turns of the event loop, so answers
   * come back out of the order they were asked in, and results kept in the order they arrive would fail the order checks. */
  const counting = (inner: Fetch) => {
    const seen = { now: 0, max: 0, repos: new Set<string>(), maxRepos: 0 };
    const inRepo = new Map<string, number>();
    let asked = 0;
    const fetchFn: Fetch = async (url, init) => {
      const turns = 5 - (asked++ % 5);
      const repo = /\/repos\/owner\/(\w+)\//.exec(url)?.[1];
      seen.now++;
      seen.max = Math.max(seen.max, seen.now);
      if (repo) {
        inRepo.set(repo, (inRepo.get(repo) ?? 0) + 1);
        seen.maxRepos = Math.max(seen.maxRepos, [...inRepo.values()].filter((v) => v > 0).length);
      }
      for (let t = 0; t < turns; t++) await new Promise((r) => setImmediate(r));
      if (repo) inRepo.set(repo, inRepo.get(repo)! - 1);
      seen.now--;
      return inner(url, init);
    };
    return { fetchFn, seen };
  };

  it('reads the repositories’ runs 4 at a time, never more, keeping their order', async () => {
    const { fetchFn: inner } = fakeGitHub(routes());
    const { fetchFn, seen } = counting(inner);
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    seen.max = 0;
    const runs = await src.read(now);
    expect(src.repoCount).toBe(8);
    expect(runs.map((r) => r.title)).toEqual(names);
    expect(seen.max).toBe(4);
    expect(seen.maxRepos).toBe(4);
  });

  it('reads the pipeline 4 repositories at a time, and 4 items at a time in each, keeping their order', async () => {
    const { fetchFn: inner } = fakeGitHub(routes());
    const { fetchFn, seen } = counting(inner);
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    await src.read(now);
    seen.max = 0;
    seen.maxRepos = 0;
    const items = await src.readPipeline(now);
    expect(items.map((i) => i.id)).toEqual(names.flatMap((n) => Array.from({ length: 8 }, (_, i) => `owner/${n}#${i + 1}`)));
    expect(seen.maxRepos).toBe(4);
    expect(seen.max).toBeGreaterThan(4);
    expect(seen.max).toBeLessThanOrEqual(16);
  });

  it('fails the read when one repository fails, as it did when they were read one at a time', async () => {
    const r = routes();
    r['/repos/owner/c/actions/runs'] = { status: 502 };
    const { fetchFn } = fakeGitHub(r);
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    await expect(src.read(now)).rejects.toThrow('GitHub 502 for /repos/owner/c/actions/runs');
  });
});

describe('mapLimit', () => {
  const turns = async (n: number) => {
    for (let t = 0; t < n; t++) await new Promise((r) => setImmediate(r));
  };

  it('keeps the results in the order of the inputs, whatever order they finish in', async () => {
    const xs = [5, 1, 4, 2, 3, 1, 5];
    expect(await mapLimit(xs, 3, async (x) => (await turns(x), x * 10))).toEqual(xs.map((x) => x * 10));
  });

  it('starts no call after one rejects, and rejects with that error once the started ones settle', async () => {
    const started: number[] = [];
    const settled: number[] = [];
    const run = mapLimit([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 2, async (x) => {
      started.push(x);
      await turns(x === 1 ? 1 : 3);
      settled.push(x);
      if (x === 1) throw new Error('boom 1');
      return x;
    });
    await expect(run).rejects.toThrow('boom 1');
    // 0 and 1 start; 1 fails first, so only 0, still in flight, finishes, and nothing else starts.
    expect(started).toEqual([0, 1]);
    expect(settled).toEqual([1, 0]);
  });
});

describe('GitHubSource pipeline with closed issues (#81)', () => {
  const now = new Date('2026-03-05T12:00:00Z');
  const at = (minAgo: number) => new Date(now.getTime() - minAgo * 60_000).toISOString();
  const closed = (number: number) => ({ number, title: `Issue ${number}`, body: '', state: 'closed', state_reason: 'completed', labels: [{ name: 'ready-for-agent' }], created_at: at(6000) });
  const merged = (number: number, body: string) => ({ number, title: `PR ${number}`, body, state: 'closed', draft: false, labels: [], created_at: at(300), updated_at: at(120), merged_at: at(120), auto_merge: null, head: { sha: `sha${number}` } });
  const routes = (): Record<string, Reply> => ({
    '/user/repos': { status: 200, body: [{ full_name: 'owner/acorn', archived: false, pushed_at: at(60) }] },
    '/repos/owner/acorn/contents/.github/workflows/agent.yml': { status: 200, body: {} },
    '/repos/owner/acorn/actions/runs': { status: 200, body: { workflow_runs: [] } },
    // GitHub can still list an issue under a label query while its close settles.
    '/repos/owner/acorn/issues?state=open&labels=ready-for-agent&per_page=100': { status: 200, body: [closed(39)] },
    '/repos/owner/acorn/pulls?state=open&per_page=100': { status: 200, body: [] },
    '/repos/owner/acorn/pulls?state=closed&sort=updated&direction=desc&per_page=50': { status: 200, body: [merged(60, 'Part of #29'), merged(61, 'Closes #30')] },
    '/repos/owner/acorn/issues/29': { status: 200, body: closed(29) },
    '/repos/owner/acorn/issues/30': { status: 200, body: closed(30) },
    ...Object.fromEntries([29, 30, 39, 60, 61].map((n) => [`/repos/owner/acorn/issues/${n}/events`, { status: 200, body: [{ event: 'unlabeled', created_at: at(3000), label: { name: 'agent-working' } }] }])),
  });

  it('keeps a closed issue only as merged by a PR that closes it; one with a Part of PR, or none, is dropped', async () => {
    const { fetchFn, calls } = fakeGitHub(routes());
    const src = new GitHubSource(new GitHubClient(fetchFn, 't'));
    await src.read(now);
    const items = await src.readPipeline(now);
    expect(items.map((i) => [i.issue, i.stage, i.stuck])).toEqual([[30, 'merged', null]]);
    // The dropped ones cost no more requests: no events, checks or blockers are asked for them.
    const asked = calls.map((c) => new URL(c.url).pathname);
    expect(asked).toContain('/repos/owner/acorn/issues/30/events');
    for (const n of [29, 39]) expect(asked).not.toContain(`/repos/owner/acorn/issues/${n}/events`);
  });
});
