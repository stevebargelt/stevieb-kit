// The pipeline: each issue between `ready-for-agent` and merged, its stage, how long it has been there, and
// whether it is stuck. Pure: the poller (github.ts) fetches, this decides.

const MIN = 60_000;

/** Every stuck threshold, in one place for the tests and later tuning. */
export const STUCK_AFTER_MS = {
  queued: 30 * MIN,
  checksGreen: 15 * MIN,
  checksRed: 30 * MIN,
  ready: 15 * MIN,
  building: 90 * MIN,
} as const;

/** How long a merged pull request stays in the pipeline (`merged`). */
export const MERGED_WITHIN_MS = 24 * 60 * MIN;

/** How far back the hero's merged-per-day sparkline reaches, in days of `SPARK_DAY_MS`. */
export const SPARK_DAYS = 7;
export const SPARK_DAY_MS = 24 * 60 * MIN;

/** Merges (one per issue closed) per 24 hours over the last `SPARK_DAYS`, oldest first: the last count is the 24 h up to now. */
export function mergedPerDay(mergedAt: string[], now: Date): number[] {
  const out = new Array<number>(SPARK_DAYS).fill(0);
  for (const at of mergedAt) {
    const ago = Math.floor((now.getTime() - Date.parse(at)) / SPARK_DAY_MS);
    if (ago >= 0 && ago < SPARK_DAYS) out[SPARK_DAYS - 1 - ago]++;
  }
  return out;
}

export type Stage = 'queued' | 'building' | 'checks' | 'ready' | 'review' | 'merging' | 'owner' | 'session' | 'parked' | 'merged';
export type Checks = 'none' | 'pending' | 'green' | 'red';

export interface GhLabel {
  name: string;
}

export interface GhIssue {
  number: number;
  title: string;
  body: string | null;
  state: string;
  state_reason?: string | null;
  labels: GhLabel[];
  created_at: string;
  pull_request?: unknown;
  issue_dependencies_summary?: { blocked_by: number };
}

export interface GhPull {
  number: number;
  title: string;
  body: string | null;
  state: string;
  draft: boolean;
  labels: GhLabel[];
  created_at: string;
  updated_at: string;
  merged_at: string | null;
  auto_merge: unknown;
  head: { sha: string };
}

export interface GhCheckRun {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  started_at?: string | null;
  completed_at: string | null;
  check_suite?: { id: number } | null;
}

export interface GhEvent {
  event: string;
  created_at: string;
  label?: { name: string } | null;
}

/** An agent workflow run that is not completed, as the pipeline needs it. */
export interface LiveAgentRun {
  workflow: string;
  title: string;
  /** Pull request numbers the run is on (`pull_requests` of the workflow run). */
  prs: number[];
  state: 'working' | 'waiting';
  start: string;
}

export interface Rollup {
  checks: Checks;
  failing: string[];
  /** When it turned green or red (the latest `completed_at`), else null. */
  at: string | null;
}

export interface Stuck {
  sev: 'high' | 'med';
  why: string;
  fix: string;
}

export interface PipelineItem {
  id: string;
  project: string;
  repo: string;
  issue: number;
  title: string;
  /** The open pull request, else the latest merged one, else null. */
  pr: number | null;
  /** The issue's pull requests (Closes or Part of), oldest first: the open ones and those merged in the last 24 hours
   * (older ones are not read). */
  prs: number[];
  stage: Stage;
  since: string;
  blockedBy: number[];
  checks: Checks | null;
  failing: string[];
  events: { at: string; what: string }[];
  stuck: Stuck | null;
}

const BAD = new Set(['failure', 'timed_out', 'cancelled']);

/** The checks on a pull request's head, leaving out the ones `isAgent` says are an agent run's own jobs. */
export function rollup(runs: GhCheckRun[], isAgent: (r: GhCheckRun) => boolean): Rollup {
  const counted = runs.filter((r) => !isAgent(r));
  if (counted.length === 0) return { checks: 'none', failing: [], at: null };
  const failing = counted.filter((r) => r.conclusion !== null && BAD.has(r.conclusion)).map((r) => r.name);
  const pending = counted.some((r) => r.status !== 'completed');
  const at = counted.reduce<string | null>((a, r) => (r.completed_at && (!a || r.completed_at > a) ? r.completed_at : a), null);
  if (failing.length) return { checks: 'red', failing, at };
  if (pending) return { checks: 'pending', failing: [], at: null };
  return { checks: 'green', failing: [], at };
}

/** The issues a pull request closes: `Closes #n`, `Fixes #n` or `Resolves #n`, any case. */
export function linkedIssues(body: string | null): number[] {
  const out: number[] = [];
  for (const m of (body ?? '').matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)\b/gi)) {
    const n = Number(m[1]);
    if (!out.includes(n)) out.push(n);
  }
  return out;
}

/** The issues a pull request does part of: `Part of #n`, any case. The runner writes it, never `Closes`, on a
 * pull request that finishes only part of an issue, and starts the issue again when it merges (agent.yml). */
export function partOfIssues(body: string | null): number[] {
  const out: number[] = [];
  for (const m of (body ?? '').matchAll(/\bpart\s+of\s+#(\d+)\b/gi)) {
    const n = Number(m[1]);
    if (!out.includes(n)) out.push(n);
  }
  return out;
}

/** An issue's pull requests, from `pulls` (any order): the open one (the newest), the newest merged in the last
 * 24 hours that closes it, and `pr`, the one the item shows: the open one, else the latest merged one. */
export function pickPulls(issue: number, pulls: GhPull[], now: Date): { open: GhPull | null; closing: GhPull | null; pr: GhPull | null } {
  const newest = (ps: GhPull[], at: (p: GhPull) => number) => ps.reduce<GhPull | null>((a, p) => (!a || at(p) > at(a) ? p : a), null);
  const open = newest(pulls.filter((p) => p.state === 'open'), (p) => p.number);
  const merged = pulls.filter((p) => p.merged_at);
  const mergedAt = (p: GhPull) => Date.parse(p.merged_at!);
  const closing = newest(merged.filter((p) => linkedIssues(p.body).includes(issue) && now.getTime() - mergedAt(p) <= MERGED_WITHIN_MS), mergedAt);
  return { open, closing, pr: open ?? closing ?? newest(merged, mergedAt) };
}

/** The issue numbers named by `Blocked by: #n` lines in a body, matched as the runner's gate in agent.yml
 * matches them (`^\W*blocked by\W*:`, any case). */
export function blockedByLines(body: string | null): number[] {
  const out: number[] = [];
  for (const line of (body ?? '').split('\n')) {
    const m = /^\W*blocked by\W*:(.*)$/i.exec(line);
    if (!m) continue;
    for (const n of m[1].matchAll(/#(\d+)/g)) if (!out.includes(Number(n[1]))) out.push(Number(n[1]));
  }
  return out;
}

/** When `label` was last added, from an issue's or pull request's events, or null. */
export function labelSince(events: GhEvent[], label: string): string | null {
  let at: string | null = null;
  for (const e of events) if (e.event === 'labeled' && e.label?.name === label && (!at || e.created_at > at)) at = e.created_at;
  return at;
}

/** When `label` was last removed, or null. */
function unlabelSince(events: GhEvent[], label: string): string | null {
  let at: string | null = null;
  for (const e of events) if (e.event === 'unlabeled' && e.label?.name === label && (!at || e.created_at > at)) at = e.created_at;
  return at;
}

function lastEvent(events: GhEvent[], name: string): string | null {
  let at: string | null = null;
  for (const e of events) if (e.event === name && (!at || e.created_at > at)) at = e.created_at;
  return at;
}

/** `2h 10m`, `40m`, `2h`, `1d 3h`. */
export function dur(ms: number): string {
  const x = Math.max(0, Math.round(ms / MIN));
  if (x < 60) return `${x}m`;
  if (x < 1440) return x % 60 ? `${Math.floor(x / 60)}h ${x % 60}m` : `${x / 60}h`;
  const h = Math.floor((x % 1440) / 60);
  return h ? `${Math.floor(x / 1440)}d ${h}h` : `${x / 1440}d`;
}

const has = (labels: GhLabel[], name: string) => labels.some((l) => l.name === name);

const TRAIL: Record<string, (e: GhEvent) => string> = {
  labeled: (e) => `labelled ${e.label?.name}`,
  unlabeled: (e) => `unlabelled ${e.label?.name}`,
  ready_for_review: () => 'ready for review',
  convert_to_draft: () => 'converted to draft',
  // `gh pr merge --auto --squash` writes auto_squash_enabled; the drawer's Auto-merge step takes its time from it.
  auto_merge_enabled: () => 'auto-merge enabled',
  auto_squash_enabled: () => 'auto-merge enabled',
  auto_rebase_enabled: () => 'auto-merge enabled',
  merged: () => 'merged',
  closed: () => 'closed',
  reopened: () => 'reopened',
};

export interface ItemInput {
  repo: string;
  issue: GhIssue;
  issueEvents: GhEvent[];
  /** The issue's pull requests (Closes or Part of #n): open ones, and ones merged in the last 24 hours. */
  pulls: GhPull[];
  /** The events of the pull request `pickPulls` shows, else none. */
  prEvents: GhEvent[];
  /** The rollup of an open pull request's checks; null without one. */
  rollup: Rollup | null;
  /** Open issues it is blocked by. */
  blockedBy: number[];
  /** Agent workflow runs not completed in this repository. */
  runs: LiveAgentRun[];
}

/** One issue and its pull request → its pipeline item, or null when it is not in the pipeline. */
export function toItem(input: ItemInput, now: Date): PipelineItem | null {
  const { repo, issue, pulls, rollup: roll } = input;
  // A merged `Part of` pull request does not make the item merged: the issue is still open, and the runner starts it again.
  const { open, closing: merged, pr: thePr } = pickPulls(issue.number, pulls, now);
  // A closed issue is merged when a pull request merged in the last 24 hours closes it, and otherwise not in the pipeline:
  // the runner leaves `ready-for-agent` on an issue that closes, and it must not show as queued or stuck.
  if (issue.state === 'closed' && !merged) return null;
  const reviewRun = open
    ? input.runs.find((r) => r.workflow === 'Agent review' && (r.prs.includes(open.number) || r.title === open.title))
    : undefined;
  const issueSince = (label: string) => labelSince(input.issueEvents, label) ?? issue.created_at;
  const prSince = (label: string) => labelSince(input.prEvents, label) ?? open!.created_at;

  let stage: Stage;
  let since: string;
  if (merged) [stage, since] = ['merged', merged.merged_at!];
  else if (open && has(open.labels, 'needs-owner')) [stage, since] = ['owner', prSince('needs-owner')];
  // agent-review's hold when the only owner steps are .claude/ edits: a session agent applies them and merges.
  else if (open && has(open.labels, 'needs-session')) [stage, since] = ['session', prSince('needs-session')];
  else if (has(issue.labels, 'ready-for-human')) [stage, since] = ['parked', issueSince('ready-for-human')];
  else if (open && open.auto_merge) [stage, since] = ['merging', open.updated_at];
  else if (open && has(open.labels, 'agent-review')) [stage, since] = ['review', prSince('agent-review')];
  else if (open && reviewRun) [stage, since] = ['review', reviewRun.start];
  else if (open && !open.draft) [stage, since] = ['ready', lastEvent(input.prEvents, 'ready_for_review') ?? open.created_at];
  else if (open) [stage, since] = ['checks', roll && (roll.checks === 'green' || roll.checks === 'red') && roll.at ? roll.at : open.created_at];
  else if (has(issue.labels, 'agent-working')) [stage, since] = ['building', issueSince('agent-working')];
  else if (has(issue.labels, 'ready-for-agent')) {
    // Back in the queue after a build: from when that build's agent-working label came off, when that is later.
    const built = unlabelSince(input.issueEvents, 'agent-working');
    const labelled = issueSince('ready-for-agent');
    [stage, since] = ['queued', built && built > labelled ? built : labelled];
  } else return null;

  const checks = open ? (roll?.checks ?? 'none') : null;
  const failing = open && roll ? roll.failing : [];
  const events = [
    ...input.issueEvents.filter((e) => TRAIL[e.event]).map((e) => ({ at: e.created_at, what: TRAIL[e.event](e) })),
    ...pulls.map((p) => ({ at: p.created_at, what: `opened pull request #${p.number}` })),
    // The merges of the pull requests other than the one shown; its own merge is in its events.
    ...pulls.filter((p) => p.merged_at && p !== thePr).map((p) => ({ at: p.merged_at!, what: `#${p.number}: merged` })),
    ...input.prEvents.filter((e) => TRAIL[e.event] && e.event !== 'closed').map((e) => ({ at: e.created_at, what: `#${thePr?.number}: ${TRAIL[e.event](e)}` })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  const item: PipelineItem = {
    id: `${repo}#${issue.number}`,
    project: repo.split('/').pop() ?? repo,
    repo,
    issue: issue.number,
    title: issue.title,
    pr: thePr?.number ?? null,
    prs: pulls.map((p) => p.number).sort((a, b) => a - b),
    stage,
    since,
    blockedBy: input.blockedBy,
    checks,
    failing,
    events,
    stuck: null,
  };
  const back = !input.issueEvents.some((e) => e.event === 'unlabeled' && e.label?.name === 'agent-working')
    ? null
    : pulls.some((p) => p.merged_at && !linkedIssues(p.body).includes(issue.number)) ? 'partial' : 'run';
  item.stuck = stuckOf(item, { rollupAt: roll?.at ?? null, prBody: open?.body ?? null, runs: input.runs, back, frozen: has(issue.labels, 'promotion-frozen') }, now);
  return item;
}

export interface StuckContext {
  rollupAt: string | null;
  prBody: string | null;
  runs: LiveAgentRun[];
  /** Why a queued item is back in the queue: a partial pull request merged, or an agent run ended; null when
   * it was never built. */
  back: 'partial' | 'run' | null;
  /** The issue is a frozen promotion (`promotion-frozen`, filed by agent-promote.yml's promote.py): a dev proof
   * failed, so prod stays on its last promoted commit until dev is green again. */
  frozen: boolean;
}

/** How a `session` item's stuck line starts (page.ts tells the session agent's hold from the owner's by it), and its
 * reason when the pull request's body gives none: what the `needs-session` label means (agent-review's hold when its
 * only owner steps are `.claude/` edits). */
const SESSION_HELD = 'Held for a session agent';
const SESSION_REASON = 'its owner steps are .claude/ edits, for a session agent to apply';

/** Whether an item will not move without the owner (or, in `session`, a session agent), why, and the command that
 * unsticks it. First rule wins. */
export function stuckOf(item: PipelineItem, ctx: StuckContext, now: Date): Stuck | null {
  const nowMs = now.getTime();
  const age = nowMs - Date.parse(item.since);
  const { repo, pr, issue } = item;
  // A frozen promotion holds prod, so the owner hears of it at once, whoever is working on the fix.
  if (ctx.frozen && item.stage !== 'merged') {
    return { sev: 'med', why: 'Promotion frozen: a dev proof failed, so prod stays on its last promoted commit', fix: `gh issue view ${issue} --repo ${repo} --web` };
  }
  // Any agent run (`Agent…` workflow), working or waiting, on the issue (by its title) or one of its pull requests.
  const onIt = (r: LiveAgentRun) => r.workflow.startsWith('Agent') && (r.title === item.title || r.prs.some((n) => item.prs.includes(n)));
  if (item.stage === 'queued' && item.blockedBy.length === 0 && age > STUCK_AFTER_MS.queued && !ctx.runs.some(onIt)) {
    const why = ctx.back ? `Back in the queue for ${dur(age)} after ${ctx.back === 'partial' ? 'a partial PR' : 'an agent run'}` : `Queued ${dur(age)}; no runner has picked it up`;
    return { sev: 'high', why, fix: `gh run list --repo ${repo} --workflow agent.yml --status queued` };
  }
  if (item.stage === 'checks' && item.checks === 'green' && age > STUCK_AFTER_MS.checksGreen) {
    return { sev: 'high', why: `Green for ${dur(age)}; waiting on nothing but the agent-review label`, fix: `gh pr edit ${pr} --repo ${repo} --add-label agent-review` };
  }
  if (item.checks === 'red' && ctx.rollupAt && nowMs - Date.parse(ctx.rollupAt) > STUCK_AFTER_MS.checksRed) {
    return { sev: 'high', why: `Checks red for ${dur(nowMs - Date.parse(ctx.rollupAt))}: ${item.failing.join(', ')}`, fix: `gh pr checks ${pr} --repo ${repo}` };
  }
  if (item.stage === 'ready' && age > STUCK_AFTER_MS.ready) {
    return { sev: 'high', why: `Ready for ${dur(age)}; not reviewed and not merging`, fix: `gh pr edit ${pr} --repo ${repo} --add-label agent-review` };
  }
  // A run is on this item when its title is the issue's. A dispatched run (`gh workflow run agent.yml -f issue=N`)
  // is titled with the workflow's name, so its issue is unknown: it counts, rather than flag a working build.
  const building = (r: LiveAgentRun) => r.workflow === 'Agent' && r.state === 'working' && (r.title === item.title || r.title === r.workflow);
  if (item.stage === 'building' && age > STUCK_AFTER_MS.building && !ctx.runs.some(building)) {
    return { sev: 'high', why: `Labelled agent-working for ${dur(age)}, but no agent run is working on it`, fix: `gh issue view ${issue} --repo ${repo} --web` };
  }
  if (item.stage === 'owner') {
    // agent-review.yml's wording: "Held for the owner" before the Kit's issue #139, then who the hold asks for.
    const held = /Held for (the owner|a person or session agent with the owner's say-so|a session agent): (.+?)\.(?: Read it| A session agent applies|\s*$)/m.exec(ctx.prBody ?? '');
    return { sev: 'med', why: held ? `Held for ${held[1]}: ${held[2]}` : 'Held for the owner', fix: `gh pr view ${pr} --repo ${repo} --web` };
  }
  // Not the owner's: a session agent takes it. The page keeps it out of Needs you and shows it in its own column.
  // agent-review rewrites the body's line only when the Owner section said "Nothing, merges itself when green", and a
  // needs-session hold always has .claude/ steps there, so the reason is usually the label's own meaning.
  if (item.stage === 'session') {
    const held = /Held for a session agent: (.+?)\.(?: A session agent|\s*$)/m.exec(ctx.prBody ?? '');
    return { sev: 'med', why: `${SESSION_HELD}: ${held ? held[1] : SESSION_REASON}`, fix: `gh pr view ${pr} --repo ${repo} --web` };
  }
  if (item.stage === 'parked') {
    return { sev: 'med', why: 'Agent parked it: ready-for-human', fix: `gh issue view ${issue} --repo ${repo} --web` };
  }
  return null;
}
