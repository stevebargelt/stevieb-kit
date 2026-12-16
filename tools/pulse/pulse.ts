// One home's reading: GitHub runs every 30 s, the pipeline every 60 s, this machine's sessions every 10 s. Each source fails on its own:
// its error is shown in one line and the other source still shows. The page is ready once the sessions and the agent runs are
// read; the pipeline, the slowest read, fills in after.

import { itemDetail, type ItemDetail } from './detail.js';
import type { GitHubClient, GitHubSource } from './github.js';
import { mergedPerDay, type PipelineItem } from './pipeline.js';
import { emptyHistory, mergeHistory, type History } from './history.js';
import { lockdownWarnings } from './lockdown.js';
import { toStep, type AgentRun, type GhJob } from './runs.js';
import type { Session, SessionSource } from './sessions.js';
import { makeState, type PulseState } from './state.js';

export const GITHUB_EVERY_MS = 30_000;
export const SESSIONS_EVERY_MS = 10_000;
export const PIPELINE_EVERY_MS = 60_000;

export interface Sources {
  /** Null when GitHub cannot be read at all (no `gh` token); `githubError` says why. */
  github: { source: GitHubSource; client: GitHubClient } | null;
  githubError: string | null;
  sessions: SessionSource;
  /** The history store on disk, or null to keep none (tests, `--json`). */
  history?: { load(): History; save(h: History): void } | null;
}

/** The timeline shows this far back. */
export const HISTORY_DAYS = 7;

export class Pulse {
  private runs: AgentRun[] = [];
  private sessions: Session[] = [];
  private items: PipelineItem[] = [];
  private lastPipeline = -Infinity;
  private errors = new Map<string, string>();
  private githubRead = false;
  private pipelineRead = false;
  private sessionsRead = false;
  private firstPipeline!: () => void;
  /** Settles once, when the first pipeline read has finished (or failed): `main.ts` logs how long the first reading took.
   * The pipeline is not read while the agent runs cannot be, so while GitHub fails from the start this stays pending,
   * and the page shows the `github:` error with "Reading the pipeline…", never "All moving". */
  readonly firstRead = new Promise<void>((resolve) => (this.firstPipeline = resolve));
  private lastGithub = -Infinity;
  private githubBusy = false;
  private history: History | null = null;
  private backfilled = false;

  constructor(private readonly sources: Sources) {
    if (sources.githubError) this.errors.set('github', sources.githubError);
  }

  /** Reads what is due at `now`. The sessions are read on every tick, even while a slow GitHub read is still
   * going: that read is not started again until it finishes. */
  async tick(now: Date): Promise<void> {
    try {
      this.sessions = this.sources.sessions.read(now);
      this.errors.delete('sessions');
    } catch (e) {
      this.errors.set('sessions', e instanceof Error ? e.message : String(e));
    }
    this.sessionsRead = true;
    // The store is read before anything is fetched, so a restart shows its 7 days at once.
    if (!this.history) {
      try {
        this.history = this.sources.history?.load() ?? emptyHistory();
      } catch {
        this.history = emptyHistory();
      }
      // The stored runs' usage, so it is not read from GitHub again.
      this.sources.github?.source.knowUsage(this.history.runs);
    }
    const gh = this.sources.github;
    if (!gh) {
      this.githubRead = true;
      this.pipelineRead = true;
      this.firstPipeline();
      return;
    }
    if (this.githubBusy || now.getTime() - this.lastGithub < GITHUB_EVERY_MS) return;
    this.lastGithub = now.getTime();
    this.githubBusy = true;
    let runsRead = false;
    try {
      this.runs = await gh.source.read(now);
      this.errors.delete('github');
      runsRead = true;
      const jobs: Record<string, GhJob> = {};
      for (const r of this.runs) {
        const j = gh.source.job(r.id);
        if (j && r.state === 'done') jobs[r.id] = j;
      }
      this.remember(this.runs, jobs, now);
    } catch (e) {
      this.errors.set('github', e instanceof Error ? e.message : String(e));
    }
    // The interaction limit that keeps strangers out of each public repository: a line when it lapses within 30 days.
    if (runsRead) {
      try {
        const warnings = lockdownWarnings(await gh.source.readLimits(now), now);
        if (warnings.length) this.errors.set('lockdown', warnings.join(' · '));
        else this.errors.delete('lockdown');
      } catch (e) {
        this.errors.set('lockdown', e instanceof Error ? e.message : String(e));
      }
    }
    // The page shows from here; the pipeline fills in after.
    this.githubRead = true;
    // The pipeline every 60 s, after the runs it reads the agent's checks from. It fails on its own line.
    try {
      if (runsRead && now.getTime() - this.lastPipeline >= PIPELINE_EVERY_MS) {
        this.lastPipeline = now.getTime();
        try {
          this.items = await gh.source.readPipeline(now);
          this.errors.delete('pipeline');
        } catch (e) {
          this.errors.set('pipeline', e instanceof Error ? e.message : String(e));
        }
        this.pipelineRead = true;
        this.firstPipeline();
        // Each app's last promoted commit, on its Repositories row. It fails on its own line.
        try {
          await gh.source.readProd();
          this.errors.delete('promotion');
        } catch (e) {
          this.errors.set('promotion', e instanceof Error ? e.message : String(e));
        }
        // Each repository's holds line, at most once an hour per repository (README: "The holds line"): it reads
        // nothing until a repository's hour is up. It fails on its own line, and keeps the last line read.
        try {
          await gh.source.readHolds(now);
          this.errors.delete('holds');
        } catch (e) {
          this.errors.set('holds', e instanceof Error ? e.message : String(e));
        }
        // Each repository's pull requests labelled owner-check, on its Repositories row. It fails on its own line.
        try {
          await gh.source.readOwnerChecks();
          this.errors.delete('owner checks');
        } catch (e) {
          this.errors.set('owner checks', e instanceof Error ? e.message : String(e));
        }
      }
    } finally {
      this.githubBusy = false;
    }
    // Once per start, after the first read is on the page: the completed runs of the last 7 days. It can take
    // hundreds of requests, so the page shows the store and the live read meanwhile. A repository it could not
    // read fails on its own line, the others are kept, and it is not retried.
    if (!this.backfilled && !this.errors.has('github')) {
      this.backfilled = true;
      this.githubBusy = true;
      try {
        const back = await gh.source.backfill(now);
        this.remember(back.runs, back.jobs, now);
        if (back.failed.length) this.errors.set('history', back.failed.join('; '));
        else this.errors.delete('history');
      } catch (e) {
        this.errors.set('history', e instanceof Error ? e.message : String(e));
      } finally {
        this.githubBusy = false;
      }
    }
  }

  /** Merges completed runs into the history store and writes it when it gained or lost a run. */
  private remember(runs: AgentRun[], jobs: Record<string, GhJob>, now: Date): void {
    const before = this.history ?? emptyHistory();
    const after = mergeHistory(before, runs, jobs, now);
    this.history = after;
    const changed =
      after.runs.length !== before.runs.length ||
      after.runs.some((r, i) => r.id !== before.runs[i].id || r.end !== before.runs[i].end || JSON.stringify(r.usage) !== JSON.stringify(before.runs[i].usage));
    if (!changed || !this.sources.history) return;
    try {
      this.sources.history.save(after);
      this.errors.delete('history store');
    } catch (e) {
      this.errors.set('history store', e instanceof Error ? e.message : String(e));
    }
  }

  /** The live runs, and the stored runs of the last 7 days the live read no longer has. */
  private allRuns(now: Date): AgentRun[] {
    const since = now.getTime() - HISTORY_DAYS * 24 * 3600_000;
    const live = new Set(this.runs.map((r) => r.id));
    const old = (this.history?.runs ?? []).filter((r) => !live.has(r.id) && r.end !== null && Date.parse(r.end) >= since);
    // A stored run from before pulse read usage has none until the backfill reads it: it shows as not reported.
    return [...old, ...this.runs].map((r) => (r.usage === undefined ? { ...r, usage: null } : r));
  }

  /** The drawer's detail for an id in the current reading, or null when it is not in it. */
  detail(id: string, now: Date): ItemDetail | null {
    const gh = this.sources.github?.source;
    return itemDetail(this.state(now), id, {
      checkRuns: (itemId) => gh?.checkRuns(itemId, now) ?? [],
      steps: (runId) => {
        const job = gh?.job(runId) ?? this.history?.jobs[runId];
        return (job?.steps ?? []).map((s) => toStep(s, now.getTime()));
      },
      session: (sid) => this.sources.sessions.detail(sid),
    });
  }

  state(now: Date): PulseState {
    const gh = this.sources.github;
    return makeState(
      {
        sample: false,
        ready: this.githubRead && this.sessionsRead,
        pipelineReady: this.pipelineRead,
        repoCount: gh?.source.repoCount ?? 0,
        repos: gh?.source.repoRules ?? [],
        rateRemaining: gh?.client.rateRemaining ?? null,
        errors: [...this.errors.entries()].map(([k, v]) => `${k}: ${v}`),
        runs: this.allRuns(now),
        sessions: this.sessions,
        items: this.items,
        merged7d: mergedPerDay(gh?.source.mergedAt ?? [], now),
      },
      now,
    );
  }
}
