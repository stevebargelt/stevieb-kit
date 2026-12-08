// What the drawer shows for one item, served at /api/item/<id>: a pipeline item, an agent run or a session,
// with the detail /api/state leaves out to stay lean. Pure: the sources hand over what they hold.

import type { PipelineItem } from './pipeline.js';
import type { AgentRun, Step } from './runs.js';
import type { Session, SessionDetail } from './sessions.js';
import type { PulseState } from './state.js';

/** How many agent runs an issue's drawer lists, newest first. */
export const ISSUE_RUNS = 5;

export type ItemDetail =
  | { kind: 'issue'; item: PipelineItem; checkRuns: Step[]; runs: AgentRun[] }
  | { kind: 'run'; run: AgentRun; steps: Step[]; item: PipelineItem | null }
  | { kind: 'session'; session: Session; detail: SessionDetail | null };

/** The detail each source holds beyond the reading. */
export interface DetailSource {
  /** An open pull request's check runs, by item id (agent runs' own jobs left out, as in the rollup). */
  checkRuns(itemId: string): Step[];
  /** An agent run's job steps, by agent run id. */
  steps(runId: string): Step[];
  /** A session's usage and latest activity, by session id. */
  session(id: string): SessionDetail | null;
}

/** The item an agent run is on: one of the pull requests it runs on, else (a run on no PR) the issue whose title
 * it carries. The page's `itemOf` makes the same match: renderBody cannot import. */
export function itemOfRun(items: PipelineItem[], run: AgentRun): PipelineItem | null {
  return items.find((i) => i.repo === run.repo && (run.pr !== null ? i.prs.includes(run.pr) : i.title === run.title)) ?? null;
}

/** The drawer's detail for an id in the reading (an item, an agent run or a session), or null when it is not in it. */
export function itemDetail(state: PulseState, id: string, src: DetailSource): ItemDetail | null {
  const item = state.items.find((i) => i.id === id);
  if (item) {
    const runs = state.runs
      .filter((r) => itemOfRun(state.items, r) === item)
      .sort((a, b) => Date.parse(b.start) - Date.parse(a.start))
      .slice(0, ISSUE_RUNS);
    return { kind: 'issue', item, checkRuns: item.pr === null ? [] : src.checkRuns(id), runs };
  }
  const run = state.runs.find((r) => r.id === id);
  if (run) return { kind: 'run', run, steps: src.steps(id), item: itemOfRun(state.items, run) };
  const session = state.sessions.find((s) => s.id === id);
  if (session) return { kind: 'session', session, detail: src.session(id) };
  return null;
}
