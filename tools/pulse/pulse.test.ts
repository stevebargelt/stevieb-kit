import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GitHubClient, GitHubSource } from './github.js';
import { Pulse } from './pulse.js';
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
      return new Response(null, { status: 502 });
    }, 't');
    const p = new Pulse({ github: { client, source: new GitHubSource(client) }, githubError: null, sessions });
    await p.tick(now);
    expect(p.state(now)).toMatchObject({ ready: true, items: [], errors: ['pipeline: GitHub 502 for /repos/o/acorn/issues'] });
    expect(p.state(now).runs).toHaveLength(1);
    const pipelineReads = () => urls.filter((u) => u.includes('/issues?')).length;
    await p.tick(new Date(now.getTime() + 30_000));
    expect(pipelineReads()).toBe(1);
    await p.tick(new Date(now.getTime() + 60_000));
    expect(pipelineReads()).toBe(2);
  });

  it('without a gh token says so and reads only the sessions', async () => {
    const p = new Pulse({ github: null, githubError: 'no GitHub token: run `gh auth login`', sessions });
    await p.tick(now);
    expect(p.state(now)).toMatchObject({ ready: true, repoCount: 0, rateRemaining: null, errors: ['github: no GitHub token: run `gh auth login`'] });
  });
});
