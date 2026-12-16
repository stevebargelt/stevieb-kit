// Reading GitHub: the owner's agent-runner repositories and their agent runs over the last 24 hours, and each one's holds line over 14 days.
// Every request sends If-None-Match; a 304 costs no rate limit, and the cached body is reused.

import {
  blockedByLines,
  linkedIssues,
  partOfIssues,
  pickPulls,
  MERGED_WITHIN_MS,
  SPARK_DAY_MS,
  SPARK_DAYS,
  rollup,
  toItem,
  type GhCheckRun,
  type GhEvent,
  type GhIssue,
  type GhPull,
  type LiveAgentRun,
  type PipelineItem,
} from './pipeline.js';
import { KEEP_MS } from './history.js';
import type { Holds, OwnerCheck, Prod, RepoRule } from './state.js';
import { holdsOf, HOLDS_DAYS, type HoldComment, type HoldPull } from './holds.js';
import type { GhInteractionLimit, RepoLimit } from './lockdown.js';
import { isAgentWorkflowRun, parseUsage, toAgentRuns, toStep, type AgentRun, type GhAnnotation, type GhJob, type GhRun, type Step, type Usage } from './runs.js';

/** The issue lists the pipeline starts from. `agent-working` too: an issue the runner is building keeps its
 * place even when it has lost `ready-for-agent`. */
export const PIPELINE_LABELS = ['ready-for-agent', 'agent-working', 'ready-for-human'];

/** What a repository's agent runs tell the pipeline: their check suites and job ids (left out of a pull
 * request's checks), and the ones not completed. */
interface AgentChecks {
  suites: Set<number>;
  jobs: Set<number>;
  live: LiveAgentRun[];
}

const API = 'https://api.github.com';
const DAY = 24 * 3600_000;
const REPO_RECHECK_MS = 15 * 60_000;
const ACTIVE_DAYS = 60;
const MAX_RUN_PAGES = 5;
/** The backfill reads the runs of the last `BACKFILL_DAYS`, up to this many pages of 100 per repository. */
export const MAX_BACKFILL_PAGES = 20;
export const BACKFILL_DAYS = 7;
/** Closed pull requests are read 50 a page, newest updated first, until a page reaches back `SPARK_DAYS`. */
const CLOSED_PER_PAGE = 50;
const MAX_CLOSED_PAGES = 4;
/** At most this many repositories are read at a time, and within each, at most this many pipeline items. */
export const PARALLEL = 4;
/** The default branch's newest commits read for the last promoted one: as many as agent-promote.yml's promote.py reads. */
export const PROD_DEPTH = 50;
/** Each repository's holds line is read at most this often: it is never part of the 30-second and 60-second reads. */
export const HOLDS_EVERY_MS = 3600_000;
/** The holds line reads pull requests and comments 100 a page, at most this many pages of each per repository. */
export const MAX_HOLD_PAGES = 10;

/** `fn` over `xs`, at most `limit` at a time, its results in the order of `xs`. The first rejection rejects the
 * whole: no call starts after it, and it rejects once the calls already started have settled. */
export async function mapLimit<T, R>(xs: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(xs.length);
  let next = 0;
  let failed: { reason: unknown } | null = null;
  const worker = async () => {
    while (!failed && next < xs.length) {
      const i = next++;
      try {
        out[i] = await fn(xs[i]);
      } catch (e) {
        failed ??= { reason: e };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, xs.length) }, worker));
  if (failed) throw (failed as { reason: unknown }).reason;
  return out;
}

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
  default_branch?: string;
  private: boolean;
  pushed_at: string | null;
}

/** An issue or pull request from the issues list: a pull request has `pull_request`. */
interface GhLabelled {
  number: number;
  title: string;
  html_url: string;
  state: string;
  created_at: string;
  pull_request?: { merged_at: string | null };
}

/** The floor for `created=>=`: the UTC date of now−24h, so the URL (and its ETag) is stable within a day. */
export function createdFloor(now: Date): string {
  return new Date(now.getTime() - DAY).toISOString().slice(0, 10);
}

/** Polls GitHub. Call `read(now)` every 30 s; it rechecks the repository list every 15 minutes. */
export class GitHubSource {
  private repos: string[] = [];
  /** The ones of `repos` that are public: only those need an interaction limit. */
  private publicRepos: string[] = [];
  private reposCheckedAt = -Infinity;
  private rules = new Map<string, RepoRule['rule']>();
  /** The repositories with promotion (agent-promote.yml), each with its default branch. */
  private promoting = new Map<string, string>();
  private prod = new Map<string, Prod>();
  private holds = new Map<string, Holds>();
  private holdsReadAt = new Map<string, number>();
  private ownerChecks = new Map<string, OwnerCheck[]>();
  private limits: RepoLimit[] = [];
  private limitsReadAt = -Infinity;
  private doneJobs = new Map<number, GhJob[]>();
  private agentChecks = new Map<string, AgentChecks>();
  private merges = new Map<string, string[]>();
  /** Each agent run's job, by agent run id, from the latest read: its steps are the drawer's. */
  private jobOf = new Map<string, GhJob>();
  /** Each open pull request's check runs (the rollup's), by item id, from the latest pipeline read. */
  private checksOf = new Map<string, GhCheckRun[]>();
  /** Each done agent run's usage, by agent run id, read once from its job's annotations and kept (with when the
   * run ended) until it is older than the history store keeps. */
  private usageOf = new Map<string, { usage: Usage | null; endMs: number }>();

  constructor(private readonly gh: GitHubClient) {}

  get repoCount(): number {
    return this.repos.length;
  }

  /** Each repository's auto-merge rule, from the latest repository check, and for one with promotion what prod runs,
   * from the latest `readProd`. */
  get repoRules(): RepoRule[] {
    return this.repos.map((repo) => {
      const prod = this.promoting.has(repo) ? this.prod.get(repo) : undefined;
      const holds = this.holds.get(repo);
      const ownerChecks = this.ownerChecks.get(repo);
      return { repo, rule: this.rules.get(repo) ?? 'old', ...(prod ? { prod } : {}), ...(holds ? { holds } : {}), ...(ownerChecks ? { ownerChecks } : {}) };
    });
  }

  /** Takes the usage of done runs that already carry it (the history store's), so their annotations are not
   * read again. A run without a `usage` key (stored before pulse read usage) is read once more. */
  knowUsage(runs: AgentRun[]): void {
    for (const r of runs) {
      if (r.state !== 'done' || r.end === null || r.usage === undefined || this.usageOf.has(r.id)) continue;
      this.usageOf.set(r.id, { usage: r.usage, endMs: Date.parse(r.end) });
    }
  }

  /** A done agent run's usage: its job's first `agent-usage` annotation, read once and kept, or null when it has
   * none. A failed read gives undefined and is not kept, so the next read tries again, and the history store saves
   * the run without a `usage` key, so a restart reads it again too; meanwhile the run shows as not reported. */
  private async usage(repo: string, run: AgentRun, jobId: number): Promise<Usage | null | undefined> {
    const hit = this.usageOf.get(run.id);
    if (hit) return hit.usage;
    try {
      const res = await this.gh.get<GhAnnotation[]>(`/repos/${repo}/check-runs/${jobId}/annotations?per_page=100`);
      const usage = parseUsage(res.body ?? []);
      this.usageOf.set(run.id, { usage, endMs: Date.parse(run.end ?? run.start) });
      return usage;
    } catch {
      return undefined;
    }
  }

  async listRepos(now: Date): Promise<string[]> {
    if (now.getTime() - this.reposCheckedAt < REPO_RECHECK_MS) return this.repos;
    const res = await this.gh.get<GhRepo[]>('/user/repos?affiliation=owner&sort=pushed&per_page=100');
    const since = now.getTime() - ACTIVE_DAYS * DAY;
    const active = (res.body ?? []).filter((r) => !r.archived && r.pushed_at && Date.parse(r.pushed_at) >= since);
    const has = await mapLimit(active, PARALLEL, async (r) => (await this.gh.get(`/repos/${r.full_name}/contents/.github/workflows/agent.yml`)).status !== 404);
    const kept = active.filter((_, i) => has[i]);
    const found = kept.map((r) => r.full_name);
    // The auto-merge rule follows the Verification setup once its Doctor has passed on the default branch.
    const passed = await mapLimit(kept, PARALLEL, async (r) => {
      const branch = encodeURIComponent(r.default_branch ?? 'main');
      try {
        const res = await this.gh.get<{ total_count?: number }>(`/repos/${r.full_name}/actions/workflows/agent-verify-doctor.yml/runs?branch=${branch}&status=success&event=workflow_dispatch&per_page=1`);
        return (res.body?.total_count ?? 0) > 0;
      } catch {
        return undefined; // a failed read keeps the rule last read
      }
    });
    // Promotion (agent-promote.yml): a failed read keeps what the last check found.
    const promotes = await mapLimit(kept, PARALLEL, async (r) => {
      try {
        return (await this.gh.get(`/repos/${r.full_name}/contents/.github/workflows/agent-promote.yml`)).status !== 404;
      } catch {
        return this.promoting.has(r.full_name);
      }
    });
    this.promoting = new Map(kept.filter((_, i) => promotes[i]).map((r) => [r.full_name, r.default_branch ?? 'main']));
    this.rules = new Map(found.map((repo, i): [string, RepoRule['rule']] => [repo, passed[i] === undefined ? (this.rules.get(repo) ?? 'old') : passed[i] ? 'verification' : 'old']));
    this.repos = found;
    this.publicRepos = active.filter((r, i) => has[i] && !r.private).map((r) => r.full_name);
    this.reposCheckedAt = now.getTime();
    return found;
  }

  /** Each public agent-runner repository's interaction limit, read every 15 minutes (it changes in days). A
   * repository whose limit cannot be read (404: the account is not an admin of it) is left out. */
  async readLimits(now: Date): Promise<RepoLimit[]> {
    await this.listRepos(now);
    if (now.getTime() - this.limitsReadAt < REPO_RECHECK_MS) return this.limits;
    const got = await mapLimit(this.publicRepos, PARALLEL, async (repo) => ({ repo, res: await this.gh.get<GhInteractionLimit>(`/repos/${repo}/interaction-limits`) }));
    this.limits = got.filter((g) => g.res.status !== 404).map((g) => ({ repo: g.repo, limit: g.res.body ?? {} }));
    this.limitsReadAt = now.getTime();
    return this.limits;
  }

  /** The last promoted commit of each repository with promotion: its default branch's commits, newest first, until
   * one whose newest `prod-promoted` status is success, at most `PROD_DEPTH`. Call after `listRepos`; a commit's
   * statuses rarely change, so most answers are 304s. A repository whose read fails keeps its last reading, the others
   * still update, and then it rejects with each failure's message (joined by `; `). */
  async readProd(): Promise<void> {
    const repos = [...this.promoting];
    const got = await mapLimit(repos, PARALLEL, async ([repo, branch]): Promise<Prod | Error> => {
      try {
        return await this.readProdOf(repo, branch);
      } catch (e) {
        return e instanceof Error ? e : new Error(String(e));
      }
    });
    const failed = got.filter((g): g is Error => g instanceof Error);
    this.prod = new Map(repos.flatMap(([repo], i): [string, Prod][] => {
      const g = got[i];
      if (!(g instanceof Error)) return [[repo, g]];
      const last = this.prod.get(repo);
      return last ? [[repo, last]] : [];
    }));
    if (failed.length) throw new Error(failed.map((e) => e.message).join('; '));
  }

  /** The holds line (holds.ts) of each repository not read in the last hour: its pull requests opened in the last 14
   * days and their comments since then. Call after `listRepos`; it only reads. A repository whose read fails keeps its
   * last line and is tried again an hour later, the others still update, and then it rejects with each failure's
   * message (joined by `; `). */
  async readHolds(now: Date): Promise<void> {
    const due = this.repos.filter((repo) => now.getTime() - (this.holdsReadAt.get(repo) ?? -Infinity) >= HOLDS_EVERY_MS);
    for (const repo of due) this.holdsReadAt.set(repo, now.getTime());
    const got = await mapLimit(due, PARALLEL, async (repo): Promise<Holds | Error> => {
      try {
        return await this.readHoldsOf(repo, now);
      } catch (e) {
        return e instanceof Error ? e : new Error(String(e));
      }
    });
    due.forEach((repo, i) => {
      const g = got[i];
      if (!(g instanceof Error)) this.holds.set(repo, g);
    });
    for (const repo of this.holds.keys()) if (!this.repos.includes(repo)) this.holds.delete(repo);
    const failed = got.filter((g): g is Error => g instanceof Error);
    if (failed.length) throw new Error(failed.map((e) => e.message).join('; '));
  }

  /** Each repository's pull requests labelled `owner-check`, open or merged, newest first: its newest 100 issues and
   * pull requests with the label. Call after `listRepos`; the answers rarely change, so most are 304s. A repository
   * whose read fails keeps its last list, the others still update, and then it rejects with each failure's message
   * (joined by `; `). */
  async readOwnerChecks(): Promise<void> {
    const repos = [...this.repos];
    const got = await mapLimit(repos, PARALLEL, async (repo): Promise<OwnerCheck[] | Error> => {
      try {
        const body = (await this.gh.get<GhLabelled[]>(`/repos/${repo}/issues?labels=owner-check&state=all&sort=created&direction=desc&per_page=100`)).body ?? [];
        return body
          .filter((i) => i.pull_request && (i.state === 'open' || i.pull_request.merged_at))
          .map((i) => ({ number: i.number, title: i.title, url: i.html_url, merged: Boolean(i.pull_request!.merged_at), created: i.created_at }));
      } catch (e) {
        return e instanceof Error ? e : new Error(String(e));
      }
    });
    this.ownerChecks = new Map(repos.flatMap((repo, i): [string, OwnerCheck[]][] => {
      const g = got[i];
      if (!(g instanceof Error)) return [[repo, g]];
      const last = this.ownerChecks.get(repo);
      return last ? [[repo, last]] : [];
    }));
    const failed = got.filter((g): g is Error => g instanceof Error);
    if (failed.length) throw new Error(failed.map((e) => e.message).join('; '));
  }

  private async readHoldsOf(repo: string, now: Date): Promise<Holds> {
    const since = new Date(now.getTime() - HOLDS_DAYS * DAY);
    // Newest created first, until a page reaches back past the 14 days.
    const pulls: HoldPull[] = [];
    for (let page = 1; page <= MAX_HOLD_PAGES; page++) {
      const body = (await this.gh.get<HoldPull[]>(`/repos/${repo}/pulls?state=all&sort=created&direction=desc&per_page=100&page=${page}`)).body ?? [];
      pulls.push(...body.map(({ number, created_at, merged_at }) => ({ number, created_at, merged_at })));
      if (body.length < 100 || Date.parse(body[body.length - 1].created_at) < since.getTime()) break;
    }
    // Every comment updated since then: a hold on a pull request opened since then was written after it.
    const comments: HoldComment[] = [];
    for (let page = 1; page <= MAX_HOLD_PAGES; page++) {
      const body = (await this.gh.get<{ issue_url: string; created_at: string; body: string | null }[]>(`/repos/${repo}/issues/comments?since=${since.toISOString()}&per_page=100&page=${page}`)).body ?? [];
      comments.push(...body.map((c) => ({ number: Number(c.issue_url.split('/').pop()), created_at: c.created_at, body: c.body ?? '' })));
      if (body.length < 100) return holdsOf(pulls, comments, now);
    }
    // The comments come oldest first, so the newest holds are past the last page: a line from them would undercount.
    throw new Error(`${repo}: more than ${MAX_HOLD_PAGES * 100} comments in ${HOLDS_DAYS} days, so its holds line would undercount`);
  }

  private async readProdOf(repo: string, branch: string): Promise<Prod> {
    const commits = (await this.gh.get<{ sha: string }[]>(`/repos/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=${PROD_DEPTH}`)).body ?? [];
    for (const [behind, c] of commits.entries()) {
      // GitHub lists a commit's statuses newest first, so the first of a context is its newest.
      const statuses = (await this.gh.get<{ context: string; state: string; updated_at: string }[]>(`/repos/${repo}/commits/${c.sha}/statuses?per_page=100`)).body ?? [];
      const newest = statuses.find((s) => s.context === 'prod-promoted');
      if (newest?.state === 'success') return { sha: c.sha, at: newest.updated_at, behind };
    }
    return { sha: null, at: null, behind: commits.length };
  }

  private async readRepo(repo: string, now: Date, seen: Set<number>, jobOf: Map<string, GhJob>): Promise<AgentRun[]> {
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
    const agent: AgentChecks = { suites: new Set(), jobs: new Set(), live: [] };
    // Every Agent… run's check suite, skipped ones too: their check runs are not a pull request's checks.
    for (const run of runs) if ((run.name ?? '').startsWith('Agent') && run.check_suite_id) agent.suites.add(run.check_suite_id);
    for (const run of runs.filter(isAgentWorkflowRun)) {
      seen.add(run.id);
      let jobs = this.doneJobs.get(run.id);
      if (!jobs) {
        const res = await this.gh.get<{ jobs: GhJob[] }>(`/repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`);
        jobs = res.body?.jobs ?? [];
        if (run.status === 'completed') this.doneJobs.set(run.id, jobs);
      }
      for (const j of jobs) agent.jobs.add(j.id);
      for (const a of toAgentRuns(repo, run, jobs)) {
        const job = jobs.find((j) => a.id === `${repo}#job${j.id}`);
        if (job) jobOf.set(a.id, job);
        if (a.end !== null && Date.parse(a.end) < since) continue;
        if (job && a.state === 'done') a.usage = await this.usage(repo, a, job.id);
        out.push(a);
        if (a.state !== 'done') {
          agent.live.push({ workflow: run.name ?? '', title: run.display_title, prs: (run.pull_requests ?? []).map((p) => p.number), state: a.state, start: a.start });
        }
      }
    }
    this.agentChecks.set(repo, agent);
    return out;
  }

  /** The pipeline of every repository read: call after `read(now)`, which finds the repositories and the
   * agent runs that the pipeline leaves out of a pull request's checks. */
  async readPipeline(now: Date): Promise<PipelineItem[]> {
    const out: PipelineItem[] = [];
    const checksOf = new Map<string, GhCheckRun[]>();
    for (const items of await mapLimit(this.repos, PARALLEL, (repo) => this.readRepoPipeline(repo, now, checksOf))) out.push(...items);
    this.checksOf = checksOf;
    for (const repo of this.merges.keys()) if (!this.repos.includes(repo)) this.merges.delete(repo);
    return out;
  }

  /** When each issue a merged pull request closes was merged (its newest merge), over the last `SPARK_DAYS`, in every repository read
   * by `readPipeline`. */
  get mergedAt(): string[] {
    return [...this.merges.values()].flat();
  }

  /** The completed agent runs of the last 7 days in every repository, and their jobs: what the history store
   * is filled from when pulse starts. Reads up to `MAX_BACKFILL_PAGES` pages of runs per repository, and the
   * jobs of each completed Agent run. The client forgets these answers at its next sweep. A repository whose
   * reading fails adds nothing and is named in `failed`, with its error; the others are kept. */
  async backfill(now: Date): Promise<{ runs: AgentRun[]; jobs: Record<string, GhJob>; failed: string[] }> {
    const floor = new Date(now.getTime() - BACKFILL_DAYS * DAY).toISOString().slice(0, 10);
    const since = now.getTime() - BACKFILL_DAYS * DAY;
    const out: AgentRun[] = [];
    const jobsOf: Record<string, GhJob> = {};
    const failed: string[] = [];
    for (const repo of await this.listRepos(now)) {
      try {
        const got = await this.backfillRepo(repo, floor, since);
        out.push(...got.runs);
        Object.assign(jobsOf, got.jobs);
      } catch (e) {
        failed.push(`${repo}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return { runs: out, jobs: jobsOf, failed };
  }

  /** One repository's part of the backfill: all of it, or a throw. */
  private async backfillRepo(repo: string, floor: string, since: number): Promise<{ runs: AgentRun[]; jobs: Record<string, GhJob> }> {
    const out: AgentRun[] = [];
    const jobsOf: Record<string, GhJob> = {};
    const runs: GhRun[] = [];
    for (let page = 1; page <= MAX_BACKFILL_PAGES; page++) {
      const res = await this.gh.get<{ workflow_runs: GhRun[] }>(
        `/repos/${repo}/actions/runs?status=completed&created=%3E%3D${floor}&per_page=100&page=${page}`,
      );
      const got = res.body?.workflow_runs ?? [];
      runs.push(...got);
      if (got.length < 100) break;
    }
    for (const run of runs.filter((r) => r.status === 'completed' && isAgentWorkflowRun(r))) {
      const jobs = this.doneJobs.get(run.id) ?? (await this.gh.get<{ jobs: GhJob[] }>(`/repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`)).body?.jobs ?? [];
      for (const a of toAgentRuns(repo, run, jobs)) {
        if (a.state !== 'done' || a.end === null || Date.parse(a.end) < since) continue;
        out.push(a);
        const job = jobs.find((j) => a.id === `${repo}#job${j.id}`);
        if (job) {
          jobsOf[a.id] = job;
          a.usage = await this.usage(repo, a, job.id);
        }
      }
    }
    return { runs: out, jobs: jobsOf };
  }

  /** An agent run's job, as the last read found it, or undefined. */
  job(runId: string): GhJob | undefined {
    return this.jobOf.get(runId);
  }

  /** An agent run's job steps, as the last read found them. */
  steps(runId: string, now: Date): Step[] {
    return (this.jobOf.get(runId)?.steps ?? []).map((s) => toStep(s, now.getTime()));
  }

  /** The check runs on an item's open pull request, as the last pipeline read found them. */
  checkRuns(itemId: string, now: Date): Step[] {
    return (this.checksOf.get(itemId) ?? []).map((r) => toStep(r, now.getTime()));
  }

  private async issue(repo: string, n: number): Promise<GhIssue | null> {
    const res = await this.gh.get<GhIssue>(`/repos/${repo}/issues/${n}`);
    return res.body;
  }

  /** Open blockers: GitHub's blocked-by links and `Blocked by: #n` lines, kept unless closed as completed
   * (the runner's gate in agent.yml uses the same two rules). */
  private async blockers(repo: string, issue: GhIssue): Promise<number[]> {
    const named: { number: number; state?: string; state_reason?: string | null }[] = [];
    if ((issue.issue_dependencies_summary?.blocked_by ?? 0) > 0) {
      const res = await this.gh.get<{ number: number; state: string; state_reason: string | null }[]>(
        `/repos/${repo}/issues/${issue.number}/dependencies/blocked_by?per_page=100`,
      );
      named.push(...(res.body ?? []));
    }
    for (const n of blockedByLines(issue.body)) if (n !== issue.number && !named.some((b) => b.number === n)) named.push({ number: n });
    const open: number[] = [];
    for (const b of named) {
      const it = b.state ? b : await this.issue(repo, b.number);
      if (it && !(it.state === 'closed' && it.state_reason === 'completed')) open.push(b.number);
    }
    return open.sort((a, b) => a - b);
  }

  private async readRepoPipeline(repo: string, now: Date, checksOf: Map<string, GhCheckRun[]>): Promise<PipelineItem[]> {
    const issues = new Map<number, GhIssue>();
    for (const label of PIPELINE_LABELS) {
      const res = await this.gh.get<GhIssue[]>(`/repos/${repo}/issues?state=open&labels=${label}&per_page=100`);
      for (const i of res.body ?? []) if (!i.pull_request) issues.set(i.number, i);
    }
    const open = (await this.gh.get<GhPull[]>(`/repos/${repo}/pulls?state=open&per_page=100`)).body ?? [];
    const closed: GhPull[] = [];
    const reach = now.getTime() - SPARK_DAYS * SPARK_DAY_MS;
    for (let page = 1; page <= MAX_CLOSED_PAGES; page++) {
      const more = page === 1 ? '' : `&page=${page}`;
      const got = (await this.gh.get<GhPull[]>(`/repos/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=${CLOSED_PER_PAGE}${more}`)).body ?? [];
      closed.push(...got);
      const oldest = got[got.length - 1];
      if (got.length < CLOSED_PER_PAGE || Date.parse(oldest.updated_at) < reach) break;
    }
    // One merge per issue closed, at its newest merge: the same count the `merged` stage makes of items.
    const mergeOf = new Map<number, string>();
    for (const p of closed) {
      if (!p.merged_at || Date.parse(p.merged_at) < reach) continue;
      for (const n of linkedIssues(p.body)) {
        const had = mergeOf.get(n);
        if (!had || Date.parse(had) < Date.parse(p.merged_at)) mergeOf.set(n, p.merged_at);
      }
    }
    this.merges.set(repo, [...mergeOf.values()]);
    const merged = closed.filter((p) => p.merged_at && now.getTime() - Date.parse(p.merged_at) <= MERGED_WITHIN_MS);
    // An issue's pull requests: open ones and ones merged in the last 24 hours that close it or do part of it.
    const pullsOf = new Map<number, GhPull[]>();
    for (const p of [...merged, ...open]) {
      for (const n of new Set([...linkedIssues(p.body), ...partOfIssues(p.body)])) pullsOf.set(n, [...(pullsOf.get(n) ?? []), p]);
    }
    const missing = [...pullsOf.keys()].filter((n) => !issues.has(n));
    const found = await mapLimit(missing, PARALLEL, (n) => this.issue(repo, n));
    missing.forEach((n, k) => {
      const i = found[k];
      if (i && !i.pull_request) issues.set(n, i);
    });
    const agent = this.agentChecks.get(repo) ?? { suites: new Set<number>(), jobs: new Set<number>(), live: [] };
    const isAgent = (r: GhCheckRun) => agent.jobs.has(r.id) || (r.check_suite ? agent.suites.has(r.check_suite.id) : false);
    // A closed issue is only ever `merged` (see `toItem`): one that no pull request merged in the last 24 hours closes
    // is left out before its events, checks and blockers are asked for.
    const sorted = [...issues.values()]
      .filter((i) => i.state !== 'closed' || pickPulls(i.number, pullsOf.get(i.number) ?? [], now).closing)
      .sort((a, b) => a.number - b.number);
    const items = await mapLimit(sorted, PARALLEL, async (issue) => {
      const pulls = pullsOf.get(issue.number) ?? [];
      const { pr } = pickPulls(issue.number, pulls, now);
      const issueEvents = (await this.gh.get<GhEvent[]>(`/repos/${repo}/issues/${issue.number}/events?per_page=100`)).body ?? [];
      const prEvents = pr ? ((await this.gh.get<GhEvent[]>(`/repos/${repo}/issues/${pr.number}/events?per_page=100`)).body ?? []) : [];
      let roll = null;
      if (pr && pr.state === 'open') {
        const res = await this.gh.get<{ check_runs: GhCheckRun[] }>(`/repos/${repo}/commits/${pr.head.sha}/check-runs?per_page=100`);
        roll = rollup(res.body?.check_runs ?? [], isAgent);
        checksOf.set(`${repo}#${issue.number}`, (res.body?.check_runs ?? []).filter((r) => !isAgent(r)));
      }
      const blockedBy = await this.blockers(repo, issue);
      return toItem({ repo, issue, issueEvents, pulls, prEvents, rollup: roll, blockedBy, runs: agent.live }, now);
    });
    return items.filter((i): i is PipelineItem => i !== null);
  }

  async read(now: Date): Promise<AgentRun[]> {
    const rechecked = now.getTime() - this.reposCheckedAt >= REPO_RECHECK_MS;
    const repos = await this.listRepos(now);
    const all: AgentRun[] = [];
    const seen = new Set<number>();
    const jobOf = new Map<string, GhJob>();
    for (const runs of await mapLimit(repos, PARALLEL, (repo) => this.readRepo(repo, now, seen, jobOf))) all.push(...runs);
    this.jobOf = jobOf;
    // A run that left the 24-hour window is never asked for again: forget its jobs.
    for (const id of this.doneJobs.keys()) if (!seen.has(id)) this.doneJobs.delete(id);
    // Usage is kept as long as the history store keeps its run: the backfill and a restart need it.
    for (const [id, u] of this.usageOf) if (u.endMs < now.getTime() - KEEP_MS) this.usageOf.delete(id);
    // Sweep with the repository recheck, so every URL a 15-minute cycle asks for keeps its ETag.
    if (rechecked) this.gh.sweep();
    return all;
  }
}
