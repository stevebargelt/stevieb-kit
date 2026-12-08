import { describe, expect, it } from 'vitest';
import { GitHubClient, GitHubSource } from './github.js';
import { Pulse } from './pulse.js';
import type { SessionSource } from './sessions.js';

const now = new Date('2026-01-02T12:00:00Z');
const sessions = { read: () => [] } as unknown as SessionSource;

describe('Pulse', () => {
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

  it('without a gh token says so and reads only the sessions', async () => {
    const p = new Pulse({ github: null, githubError: 'no GitHub token: run `gh auth login`', sessions });
    await p.tick(now);
    expect(p.state(now)).toMatchObject({ ready: true, repoCount: 0, rateRemaining: null, errors: ['github: no GitHub token: run `gh auth login`'] });
  });
});
