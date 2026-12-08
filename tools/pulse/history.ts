// The history store: completed agent runs and their jobs, kept on disk so the timeline shows 7 days after a
// restart without reading them from GitHub again. It is a cache: a missing or corrupt file is rebuilt.

import fs from 'node:fs';
import path from 'node:path';
import { toUsage, type AgentRun, type GhJob } from './runs.js';

/** Entries that ended longer ago than this are dropped: a day more than the timeline's 7. */
export const KEEP_MS = 8 * 24 * 3600_000;

export interface History {
  /** Completed agent runs, by id. */
  runs: AgentRun[];
  /** Each run's job, by agent run id: its steps are the drawer's. */
  jobs: Record<string, GhJob>;
}

export function emptyHistory(): History {
  return { runs: [], jobs: {} };
}

/** Drops the runs that ended more than 8 days before `now`, and the jobs of runs no longer kept. */
export function pruneHistory(h: History, now: Date): History {
  const since = now.getTime() - KEEP_MS;
  const runs = h.runs.filter((r) => r.end !== null && Date.parse(r.end) >= since);
  const jobs: Record<string, GhJob> = {};
  for (const r of runs) if (h.jobs[r.id]) jobs[r.id] = h.jobs[r.id];
  return { runs, jobs };
}

/** Adds the completed runs among `runs` (a newer reading of an id replaces the older) and their jobs, then prunes. */
export function mergeHistory(h: History, runs: AgentRun[], jobs: Record<string, GhJob>, now: Date): History {
  const byId = new Map(h.runs.map((r) => [r.id, r]));
  const merged = { ...h.jobs };
  for (const r of runs) {
    if (r.state !== 'done' || r.end === null) continue;
    byId.set(r.id, r);
    if (jobs[r.id]) merged[r.id] = jobs[r.id];
  }
  const sorted = [...byId.values()].sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || a.id.localeCompare(b.id));
  return pruneHistory({ runs: sorted, jobs: merged }, now);
}

/** The store's text → a history, or an empty one when it is not a history (corrupt, truncated, another shape). */
export function parseHistory(text: string): History {
  try {
    const h = JSON.parse(text) as Partial<History> | null;
    if (!h || !Array.isArray(h.runs) || typeof h.jobs !== 'object' || h.jobs === null || Array.isArray(h.jobs)) return emptyHistory();
    const runs = h.runs
      .filter(
        (r): r is AgentRun => !!r && typeof r === 'object' && r.kind === 'run' && typeof r.id === 'string' && typeof r.project === 'string' && typeof r.start === 'string' && typeof r.end === 'string',
      )
      .map((r) => {
        // A run stored before pulse read usage has no `usage`: it is left without one, so its annotations are
        // read once more. A `usage` that is not one (null means "reported nothing") is dropped the same way.
        if (r.usage === null || (r.usage !== undefined && toUsage(r.usage))) return r;
        const { usage: _drop, ...rest } = r;
        return rest as AgentRun;
      });
    // A job is kept only when its steps are a list of objects: the drawer maps over them.
    const jobs: Record<string, GhJob> = {};
    for (const [id, j] of Object.entries(h.jobs as Record<string, unknown>)) {
      const steps = (j as Partial<GhJob> | null)?.steps;
      if (j && typeof j === 'object' && Array.isArray(steps) && steps.every((s) => !!s && typeof s === 'object')) jobs[id] = j as GhJob;
    }
    return { runs, jobs };
  } catch {
    return emptyHistory();
  }
}

/** Where the store lives: `~/Library/Caches/pulse/history.json` on macOS, `$XDG_CACHE_HOME/pulse/history.json`
 * (else `~/.cache/pulse/history.json`) elsewhere. */
export function historyPath(platform: string, home: string, env: Record<string, string | undefined>): string {
  if (platform === 'darwin') return path.join(home, 'Library', 'Caches', 'pulse', 'history.json');
  return path.join(env.XDG_CACHE_HOME || path.join(home, '.cache'), 'pulse', 'history.json');
}

/** The store on disk. `load` never throws: an unreadable file is an empty history, rewritten at the next `save`. */
export class HistoryFile {
  constructor(readonly file: string) {}

  load(): History {
    try {
      return parseHistory(fs.readFileSync(this.file, 'utf8'));
    } catch {
      return emptyHistory();
    }
  }

  /** Writes a temporary file and renames it over the store, so a crash mid-write never leaves half a file. */
  save(h: History): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(h));
    fs.renameSync(tmp, this.file);
  }
}
