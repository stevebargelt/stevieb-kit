import { describe, expect, it } from 'vitest';
import { createdFloor, GitHubClient, GitHubSource, type Fetch } from './github.js';

type Reply = { status: number; body?: unknown; etag?: string };

/** A fake GitHub: routes by path (without the query string), records each request's headers. */
function fakeGitHub(routes: Record<string, Reply | ((headers: Record<string, string>) => Reply)>) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetchFn: Fetch = async (url, init) => {
    calls.push({ url, headers: init.headers });
    const key = new URL(url).pathname;
    const route = routes[key];
    const r = typeof route === 'function' ? route(init.headers) : (route ?? { status: 404 });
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
});
