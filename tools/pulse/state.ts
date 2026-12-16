// The one reading pulse serves at /api/state and prints for `pulse --json`. Its shape is documented in README.md.

import type { PipelineItem } from './pipeline.js';
import type { AgentRun } from './runs.js';
import type { Session } from './sessions.js';

export interface PulseState {
  /** ISO time of this reading. */
  updatedAt: string;
  /** True for `pulse --sample`: made-up data. */
  sample: boolean;
  /** False until the first reading of this machine's sessions and the agent runs is in. */
  ready: boolean;
  /** False until the first pipeline read is in (it comes after `ready`, and only once the agent runs were read without
   * an error): until then `items` is empty and the page says "Reading the pipeline…" instead of "All moving". */
  pipelineReady: boolean;
  /** Repositories with the agent runner that were read. */
  repoCount: number;
  /** Each repository with the agent runner and the rule that decides its auto-merge: `old` (the variable
   * AGENT_AUTOMERGE) until its Verification setup's Doctor (agent-verify-doctor.yml) has passed once on the
   * default branch, then `verification`. Empty until the repositories are read. */
  repos: RepoRule[];
  /** GitHub's `x-ratelimit-remaining`, or null when unknown. */
  rateRemaining: number | null;
  /** One line per failing source, e.g. "github: GitHub 502 for /user/repos". The rest still shows. */
  errors: string[];
  runs: AgentRun[];
  sessions: Session[];
  /** The pipeline: each issue between `ready-for-agent` and merged, its stage and whether it is stuck. */
  items: PipelineItem[];
  /** Issues closed by a merged pull request, per 24 hours over the last 7 days, oldest first: the last is
   * the 24 h up to now. */
  merged7d: number[];
  /** The lanes for the timeline's 7 days, one per project, sorted by total activity. */
  lanes: Lane[];
}

export interface RepoRule {
  repo: string;
  rule: 'old' | 'verification';
  /** What prod runs, for a repository with promotion (agent-promote.yml); absent without it, or before it is read. */
  prod?: Prod;
  /** How many of its pull requests a hold stopped over the last 14 days, and why (holds.ts); absent before it is read,
   * which is at most once an hour. */
  holds?: Holds;
  /** Its pull requests labelled `owner-check`, open or merged, newest first: after the merge, a check only the owner can
   * do remains. Absent before it is read. */
  ownerChecks?: OwnerCheck[];
}

/** A pull request labelled `owner-check`, its one-line comment naming the check. */
export interface OwnerCheck {
  number: number;
  title: string;
  url: string;
  merged: boolean;
  created: string;
}

/** What a hold's reason is grouped as: a staged workflow to read, a held path, other owner steps, a one-way door, a
 * loosened check, a review that did not finish or whose fixes were too large, or `other` (shown as the reason itself). */
export type HoldKind = 'staged-workflow' | 'held-path' | 'owner-steps' | 'one-way' | 'loosened' | 'review' | 'other';

/** A repository's holds line: the pull requests opened in the last `days`, how many of them agent-review's hold comment
 * stopped, and those holds by reason, the most held first. */
export interface Holds {
  days: number;
  opened: number;
  held: number;
  reasons: HoldReason[];
}

export interface HoldReason {
  kind: HoldKind;
  /** The kind's name, or for `other` the comment's `Why:` line itself. */
  reason: string;
  held: number;
  /** How many of them have merged. */
  merged: number;
  /** The median hours from the first hold comment to the merge, over those merged; null when none has. */
  medianWaitHours: number | null;
}

/** A repository's last promoted commit: the newest of its default branch's newest 50 commits whose `prod-promoted`
 * status is success (agent-promote.yml records it). */
export interface Prod {
  /** Null when none of those commits is promoted: prod is further back, or was never promoted. */
  sha: string | null;
  /** When it was promoted, or null. */
  at: string | null;
  /** The commits on the default branch newer than it (all those read, when `sha` is null). */
  behind: number;
}

export interface Bar {
  /** The agent run's or session's id: a click opens its drawer. */
  id: string;
  kind: 'run' | 'claude' | 'codex';
  label: string;
  title: string;
  state: string;
  failed: boolean;
  start: string;
  /** Null while it is still going (the chart draws it to now). */
  end: string | null;
  row: number;
}

export interface Lane {
  project: string;
  rows: number;
  bars: Bar[];
}

type Unpacked = Omit<Bar, 'row'>;

/** Packs bars into rows so bars that overlap in time never share a row: each goes in the first row free at its start. */
export function packRows<T extends { start: string; end: string | null }>(bars: T[], nowMs: number): { bars: (T & { row: number })[]; rows: number } {
  const sorted = [...bars].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const rowEnds: number[] = [];
  const out = sorted.map((b) => {
    const s = Date.parse(b.start);
    const e = b.end ? Date.parse(b.end) : nowMs;
    let row = rowEnds.findIndex((end) => end <= s);
    if (row < 0) row = rowEnds.push(e) - 1;
    else rowEnds[row] = e;
    return { ...b, row };
  });
  return { bars: out, rows: rowEnds.length };
}

/** Lanes from runs and sessions: one per project, the busiest first. */
export function buildLanes(runs: AgentRun[], sessions: Session[], now: Date): Lane[] {
  const nowMs = now.getTime();
  const byProject = new Map<string, Unpacked[]>();
  const add = (p: string, b: Unpacked) => byProject.set(p, [...(byProject.get(p) ?? []), b]);
  for (const r of runs) {
    add(r.project, { id: r.id, kind: 'run', label: r.job, title: r.title, state: r.state, failed: r.conclusion === 'failure' || r.conclusion === 'timed_out', start: r.start, end: r.end });
  }
  for (const s of sessions) {
    for (const [i, seg] of s.segments.entries()) {
      const last = i === s.segments.length - 1;
      add(s.project, {
        id: s.id,
        kind: s.kind,
        label: s.kind === 'codex' ? 'Codex session' : 'Claude session',
        title: s.title,
        state: last ? s.state : 'ended',
        failed: false,
        start: seg.start,
        end: last && s.state === 'working' ? null : seg.end,
      });
    }
  }
  const lanes = [...byProject.entries()].map(([project, bars]) => {
    // Activity is time worked: a run held in a queue for hours does not make its lane the busiest.
    const total = bars.filter((b) => b.state !== 'waiting').reduce((n, b) => n + ((b.end ? Date.parse(b.end) : nowMs) - Date.parse(b.start)), 0);
    return { project, total, ...packRows(bars, nowMs) };
  });
  lanes.sort((a, b) => b.total - a.total || a.project.localeCompare(b.project));
  return lanes.map(({ project, rows, bars }) => ({ project, rows, bars }));
}

export function makeState(parts: Omit<PulseState, 'lanes' | 'updatedAt'>, now: Date): PulseState {
  return { updatedAt: now.toISOString(), ...parts, lanes: buildLanes(parts.runs, parts.sessions, now) };
}
