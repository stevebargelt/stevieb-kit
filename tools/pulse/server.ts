// The HTTP server: the page at /, the reading at /api/state, one item's detail at /api/item/<url-encoded id>.
// Bound to 127.0.0.1 only. Read-only.

import http from 'node:http';
import type { ItemDetail } from './detail.js';
import { renderPage } from './page.js';
import type { PulseState } from './state.js';

export const HOST = '127.0.0.1';
const LOCAL_NAMES = new Set(['127.0.0.1', 'localhost']);

/** What the server serves: the reading, the clock the page is rendered at, and an item's detail (null: not in the reading). */
export interface Served {
  state: () => PulseState;
  nowMs: () => number;
  item: (id: string) => ItemDetail | null;
}

const ITEM = '/api/item/';

export function createServer({ state: getState, nowMs, item }: Served): http.Server {
  return http.createServer((req, res) => {
    const url = (req.url ?? '/').split('?')[0];
    // A web page the owner visits can point its own host name at 127.0.0.1 (DNS rebinding) and read what it
    // serves; only a request addressed to this machine by name or address is answered.
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    if (!LOCAL_NAMES.has(host)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' }).end('pulse answers only http://127.0.0.1 or http://localhost');
    } else if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET' }).end();
    } else if (url === '/api/state') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(getState()));
    } else if (url.startsWith(ITEM)) {
      let id = '';
      try {
        id = decodeURIComponent(url.slice(ITEM.length));
      } catch {
        // a malformed escape names no item
      }
      const detail = id ? item(id) : null;
      res
        .writeHead(detail ? 200 : 404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        .end(JSON.stringify(detail ?? { error: 'Not in the current reading' }));
    } else if (url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(renderPage(getState(), nowMs()));
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found');
    }
  });
}

/** Starts the server on 127.0.0.1:<port> and resolves once it is listening. */
export function listen(served: Served, port: number): Promise<http.Server> {
  const server = createServer(served);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, HOST, () => resolve(server));
  });
}
