import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { sampleDetail, sampleState } from './sample.js';
import { listen } from './server.js';
import http from 'node:http';

const now = new Date('2026-01-02T12:00:00Z');
const served = { state: () => sampleState(now), nowMs: () => now.getTime(), item: (id: string) => sampleDetail(now, id) };
let server: http.Server | undefined;
afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

describe('the server', () => {
  it('listens on 127.0.0.1 only and serves the page and /api/state', async () => {
    server = await listen(served, 0);
    const addr = server.address() as AddressInfo;
    expect(addr.address).toBe('127.0.0.1');
    const base = `http://127.0.0.1:${addr.port}`;
    const state = await (await fetch(`${base}/api/state`)).json();
    expect(state).toMatchObject({ sample: true, ready: true });
    const page = await fetch(`${base}/`);
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(await page.text()).toContain('SAMPLE DATA');
    expect((await fetch(`${base}/nope`)).status).toBe(404);
    expect((await fetch(`${base}/api/state`, { method: 'POST' })).status).toBe(405);
  });

  it('refuses a request addressed to another host name (DNS rebinding)', async () => {
    server = await listen(served, 0);
    const { port } = server.address() as AddressInfo;
    const status = (host: string) =>
      new Promise<number>((resolve, reject) =>
        http.get({ host: '127.0.0.1', port, path: '/api/state', headers: { host } }, (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        }).on('error', reject),
      );
    expect(await status('evil.example:' + port)).toBe(403);
    expect(await status('localhost:' + port)).toBe(200);
    const item = (host: string) =>
      new Promise<number>((resolve, reject) =>
        http.get({ host: '127.0.0.1', port, path: `/api/item/${encodeURIComponent('example/acorn#39')}`, headers: { host } }, (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        }).on('error', reject),
      );
    expect(await item('evil.example:' + port)).toBe(403);
    expect(await item('127.0.0.1:' + port)).toBe(200);
  });

  it('serves /api/item/<url-encoded id> for an issue, an agent run and a session, and 404 for an id not in the reading', async () => {
    server = await listen(served, 0);
    const { port } = server.address() as AddressInfo;
    const get = async (id: string) => {
      const res = await fetch(`http://127.0.0.1:${port}/api/item/${encodeURIComponent(id)}`);
      return { status: res.status, type: res.headers.get('content-type'), body: await res.json() };
    };
    const issue = await get('example/acorn#39');
    expect(issue).toMatchObject({ status: 200, type: 'application/json', body: { kind: 'issue', item: { id: 'example/acorn#39', pr: 52 } } });
    expect(issue.body.checkRuns.map((c: { name: string }) => c.name)).toContain('test (node 20)');
    expect(await get('sample#w1')).toMatchObject({ status: 200, body: { kind: 'run', run: { id: 'sample#w1' }, item: { id: 'example/acorn#44' } } });
    expect(await get('s1')).toMatchObject({ status: 200, body: { kind: 'session', session: { id: 's1' }, detail: { transcript: 's1.jsonl', usage: { context: 142_000 } } } });
    expect(await get('example/acorn#999')).toEqual({ status: 404, type: 'application/json', body: { error: 'Not in the current reading' } });
    expect((await fetch(`http://127.0.0.1:${port}/api/item/%E0%A4%A`)).status).toBe(404);
  });
});
