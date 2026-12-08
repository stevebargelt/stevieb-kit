// The HTTP server: the page at /, the reading at /api/state. Bound to 127.0.0.1 only. Read-only.

import http from 'node:http';
import { renderPage } from './page.js';
import type { PulseState } from './state.js';

export const HOST = '127.0.0.1';

export function createServer(getState: () => PulseState, nowMs: () => number): http.Server {
  return http.createServer((req, res) => {
    const url = (req.url ?? '/').split('?')[0];
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET' }).end();
    } else if (url === '/api/state') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(getState()));
    } else if (url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(renderPage(getState(), nowMs()));
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found');
    }
  });
}

/** Starts the server on 127.0.0.1:<port> and resolves once it is listening. */
export function listen(getState: () => PulseState, nowMs: () => number, port: number): Promise<http.Server> {
  const server = createServer(getState, nowMs);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, HOST, () => resolve(server));
  });
}
