// Reading GitHub: the owner's agent-runner repositories and their agent runs over the last 24 hours.
// Every request sends If-None-Match; a 304 costs no rate limit, and the cached body is reused.

import { isAgentWorkflowRun, toAgentRuns, type AgentRun, type GhJob, type GhRun } from './runs.js';

const API = 'https://api.github.com';
const DAY = 24 * 3600_000;
const REPO_RECHECK_MS = 15 * 60_000;
const ACTIVE_DAYS = 60;
const MAX_RUN_PAGES = 5;

export type Fetch = (url: string, init: { headers: Record<string, string> }) => Promise<Response>;

export interface GhResponse<T> {
  status: number;
  body: T | null;
}

/** A GET client that remembers each URL's ETag and body. The token never leaves the Authorization header. */
export class GitHubClient {
  private cache = new Map<string, { etag: string; body: unknown }>();
  /** URLs asked for since the last sweep. */
  private used = new Set<string>();
  /** `x-ratelimit-remaining` from the latest response, or null before the first. */
  rateRemaining: number | null = null;

  constructor(
    private readonly fetchFn: Fetch,
    private readonly token: string,
  ) {}

  async get<T>(path: string): Promise<GhResponse<T>> {
    const url = path.startsWith('http') ? path : API + path;
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${this.token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'pulse',
    };
    this.used.add(url);
    const hit = this.cache.get(url);
    if (hit) headers['If-None-Match'] = hit.etag;
    const res = await this.fetchFn(url, { headers });
    const left = res.headers.get('x-ratelimit-remaining');
    if (left !== null) this.rateRemaining = Number(left);
    if (res.status === 304 && hit) return { status: 200, body: hit.body as T };
    if (res.status === 404) return { status: 404, body: null };
    if (!res.ok) throw new Error(`GitHub ${res.status} for ${path.replace(/\?.*/, '')}`);
    const body = (await res.json()) as T;
    const etag = res.headers.get('etag');
    if (etag) this.cache.set(url, { etag, body });
    return { status: res.status, body };
  }

  /** Forgets every URL not asked for since the last sweep (yesterday's run lists, runs that left the window),
   * so a pulse that runs for weeks does not keep every answer it ever had. */
  sweep(): void {
    for (const url of this.cache.keys()) if (!this.used.has(url)) this.cache.delete(url);
    this.used.clear();
  }
}

interface GhRepo {
  full_name: string;
  archived: boolean;
  pushed_at: string | null;
}

/** The floor for `created=>=`: the UTC date of now−24h, so the URL (and its ETag) is stable within a day. */
export function createdFloor(now: Date): string {
  return new Date(now.getTime() - DAY).toISOString().slice(0, 10);
}

/** Polls GitHub. Call `read(now)` every 30 s; it rechecks the repository list every 15 minutes. */
export class GitHubSource {
  private repos: string[] = [];
  private reposCheckedAt = -Infinity;
  private doneJobs = new Map<number, GhJob[]>();

  constructor(private readonly gh: GitHubClient) {}

  get repoCount(): number {
    return this.repos.length;
  }

  async listRepos(now: Date): Promise<string[]> {
    if (now.getTime() - this.reposCheckedAt < REPO_RECHECK_MS) return this.repos;
    const res = await this.gh.get<GhRepo[]>('/user/repos?affiliation=owner&sort=pushed&per_page=100');
    const since = now.getTime() - ACTIVE_DAYS * DAY;
    const active = (res.body ?? []).filter((r) => !r.archived && r.pushed_at && Date.parse(r.pushed_at) >= since);
    const found: string[] = [];
    for (const r of active) {
      const wf = await this.gh.get(`/repos/${r.full_name}/contents/.github/workflows/agent.yml`);
      if (wf.status !== 404) found.push(r.full_name);
    }
    this.repos = found;
    this.reposCheckedAt = now.getTime();
    return found;
  }

  private async readRepo(repo: string, now: Date, seen: Set<number>): Promise<AgentRun[]> {
    const floor = createdFloor(now);
    const runs: GhRun[] = [];
    for (let page = 1; page <= MAX_RUN_PAGES; page++) {
      const res = await this.gh.get<{ workflow_runs: GhRun[] }>(
        `/repos/${repo}/actions/runs?created=%3E%3D${floor}&per_page=100&page=${page}`,
      );
      const got = res.body?.workflow_runs ?? [];
      runs.push(...got);
      if (got.length < 100) break;
    }
    const since = now.getTime() - DAY;
    const out: AgentRun[] = [];
    for (const run of runs.filter(isAgentWorkflowRun)) {
      seen.add(run.id);
      let jobs = this.doneJobs.get(run.id);
      if (!jobs) {
        const res = await this.gh.get<{ jobs: GhJob[] }>(`/repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`);
        jobs = res.body?.jobs ?? [];
        if (run.status === 'completed') this.doneJobs.set(run.id, jobs);
      }
      for (const a of toAgentRuns(repo, run, jobs)) {
        if (a.end === null || Date.parse(a.end) >= since) out.push(a);
      }
    }
    return out;
  }

  async read(now: Date): Promise<AgentRun[]> {
    const rechecked = now.getTime() - this.reposCheckedAt >= REPO_RECHECK_MS;
    const repos = await this.listRepos(now);
    const all: AgentRun[] = [];
    const seen = new Set<number>();
    for (const repo of repos) all.push(...(await this.readRepo(repo, now, seen)));
    // A run that left the 24-hour window is never asked for again: forget its jobs.
    for (const id of this.doneJobs.keys()) if (!seen.has(id)) this.doneJobs.delete(id);
    // Sweep with the repository recheck, so every URL a 15-minute cycle asks for keeps its ETag.
    if (rechecked) this.gh.sweep();
    return all;
  }
}
