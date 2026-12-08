import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { sampleState } from './sample.js';
import { listen } from './server.js';
import type http from 'node:http';

const now = new Date('2026-01-02T12:00:00Z');
let server: http.Server | undefined;
afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

describe('the server', () => {
  it('listens on 127.0.0.1 only and serves the page and /api/state', async () => {
    server = await listen(() => sampleState(now), () => now.getTime(), 0);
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
});
