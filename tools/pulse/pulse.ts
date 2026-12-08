// One home's reading: GitHub runs every 30 s, the pipeline every 60 s, this machine's sessions every 10 s. Each source fails on its own:
// its error is shown in one line and the other source still shows.

import { itemDetail, type ItemDetail } from './detail.js';
import type { GitHubClient, GitHubSource } from './github.js';
import { mergedPerDay, type PipelineItem } from './pipeline.js';
import type { AgentRun } from './runs.js';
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
}

export class Pulse {
  private runs: AgentRun[] = [];
  private sessions: Session[] = [];
  private items: PipelineItem[] = [];
  private lastPipeline = -Infinity;
  private errors = new Map<string, string>();
  private githubRead = false;
  private sessionsRead = false;
  private lastGithub = -Infinity;
  private githubBusy = false;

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
    const gh = this.sources.github;
    if (!gh) {
      this.githubRead = true;
      return;
    }
    if (this.githubBusy || now.getTime() - this.lastGithub < GITHUB_EVERY_MS) return;
    this.lastGithub = now.getTime();
    this.githubBusy = true;
    try {
      this.runs = await gh.source.read(now);
      this.errors.delete('github');
      // The pipeline every 60 s, after the runs it reads the agent's checks from. It fails on its own line.
      if (now.getTime() - this.lastPipeline >= PIPELINE_EVERY_MS) {
        this.lastPipeline = now.getTime();
        try {
          this.items = await gh.source.readPipeline(now);
          this.errors.delete('pipeline');
        } catch (e) {
          this.errors.set('pipeline', e instanceof Error ? e.message : String(e));
        }
      }
    } catch (e) {
      this.errors.set('github', e instanceof Error ? e.message : String(e));
    } finally {
      this.githubBusy = false;
    }
    this.githubRead = true;
  }

  /** The drawer's detail for an id in the current reading, or null when it is not in it. */
  detail(id: string, now: Date): ItemDetail | null {
    const gh = this.sources.github?.source;
    return itemDetail(this.state(now), id, {
      checkRuns: (itemId) => gh?.checkRuns(itemId, now) ?? [],
      steps: (runId) => gh?.steps(runId, now) ?? [],
      session: (sid) => this.sources.sessions.detail(sid),
    });
  }

  state(now: Date): PulseState {
    const gh = this.sources.github;
    return makeState(
      {
        sample: false,
        ready: this.githubRead && this.sessionsRead,
        repoCount: gh?.source.repoCount ?? 0,
        rateRemaining: gh?.client.rateRemaining ?? null,
        errors: [...this.errors.entries()].map(([k, v]) => `${k}: ${v}`),
        runs: this.runs,
        sessions: this.sessions,
        items: this.items,
        merged7d: mergedPerDay(gh?.source.mergedAt ?? [], now),
      },
      now,
    );
  }
}
