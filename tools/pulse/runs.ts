// GitHub Actions runs and jobs → agent runs. Pure: the poller (github.ts) fetches, this decides.

/** The jobs in runners/github-actions/templates/agent-runner/ that hold the Claude step (runs.test.ts derives
 * this list from the templates, so it cannot drift). A queued job lists no steps yet; its name is all there is. A matrix job's
 * name carries its values after the key (`resolve (123)`). */
export const AGENT_JOB_NAMES = ['docs', 'doctor', 'fail', 'implement', 'prove', 'resolve', 'respond', 'review', 'upkeep'];

/** The step that marks a job as an agent run: `Run anthropics/claude-code-action@v1`. */
export const CLAUDE_STEP = 'claude-code-action';

const JOB_LABELS: Record<string, string> = {
  Agent: 'build',
  'Agent review': 'review',
  'Agent mention': '@claude reply',
  'Agent checks': 'dev checks',
  'Agent docs pass': 'docs pass',
  'Agent verify doctor': 'verify doctor',
  'Agent architecture review': 'architecture',
  'Agent update branch': 'branch update',
};

export interface GhRun {
  id: number;
  name: string | null;
  display_title: string;
  status: string | null;
  conclusion: string | null;
  created_at: string;
  html_url: string;
  /** The run's check suite: its jobs' check runs belong to it. */
  check_suite_id?: number;
  /** The pull requests a `pull_request` run is on. */
  pull_requests?: { number: number }[];
}

export interface GhJob {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  started_at: string | null;
  completed_at: string | null;
  html_url: string | null;
  steps?: GhStep[];
}

export interface GhStep {
  name: string;
  status?: string;
  conclusion?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
}

/** done ✓, failed ✕, working ●, waiting or skipped ○. */
export type StepState = 'done' | 'failed' | 'working' | 'waiting' | 'skipped';

/** A job's step or a pull request's check run, as the drawer lists it. */
export interface Step {
  name: string;
  state: StepState;
  /** Null until it has started. */
  durationMs: number | null;
}

const FAILED = new Set(['failure', 'timed_out', 'cancelled', 'startup_failure', 'action_required']);

/** A step or check run's state and duration, from GitHub's status, conclusion and times. */
export function toStep(s: { name: string; status?: string; conclusion?: string | null; started_at?: string | null; completed_at?: string | null }, nowMs: number): Step {
  const state: StepState =
    s.status === 'completed'
      ? s.conclusion && FAILED.has(s.conclusion)
        ? 'failed'
        : s.conclusion === 'skipped' || s.conclusion === 'neutral'
          ? 'skipped'
          : 'done'
      : s.status === 'in_progress'
        ? 'working'
        : 'waiting';
  const start = s.started_at ? Date.parse(s.started_at) : NaN;
  const end = s.completed_at ? Date.parse(s.completed_at) : state === 'working' ? nowMs : NaN;
  return { name: s.name, state, durationMs: Number.isNaN(start) || Number.isNaN(end) ? null : Math.max(0, end - start) };
}

export type RunState = 'working' | 'waiting' | 'done';

export interface AgentRun {
  kind: 'run';
  id: string;
  project: string;
  repo: string;
  job: string;
  title: string;
  state: RunState;
  /** The job's conclusion when done (`success`, `failure`, `cancelled`, ...), else null. */
  conclusion: string | null;
  /** ISO times. A waiting item starts when the run was created; a job when it started. */
  start: string;
  end: string | null;
  url: string;
  /** The pull request the run is on (the first of the workflow run's `pull_requests`), else null. */
  pr: number | null;
  /** The name of the step in progress while working, else null. */
  step: string | null;
  /** What a done run reported in its `agent-usage` annotation; null while it is not done, or when it reported
   * nothing (a run from before the runner reported usage, or one whose execution file had no result). Missing
   * while it is not known yet: its annotations read failed, or it was stored before pulse read usage. */
  usage?: Usage | null;
}

/** An agent run's usage, as the runner's "Report the usage" step writes it: turns, cost in US dollars, tokens
 * in (input plus cache reads and writes), tokens out and the run's duration. */
export interface Usage {
  turns: number;
  costUsd: number;
  input: number;
  output: number;
  durationMs: number;
}

/** The title of the annotation the runner's "Report the usage" step writes. */
export const USAGE_TITLE = 'agent-usage';

/** A check run annotation, as `GET /repos/{repo}/check-runs/{id}/annotations` lists it. */
export interface GhAnnotation {
  title?: string | null;
  message?: string | null;
}

/** A job's annotations → its usage: the first annotation titled `agent-usage` whose message is a usage, else null. */
export function parseUsage(annotations: GhAnnotation[]): Usage | null {
  const note = annotations.find((a) => a.title === USAGE_TITLE);
  if (!note?.message) return null;
  try {
    return toUsage(JSON.parse(note.message));
  } catch {
    return null;
  }
}

/** A value → a usage, when it has every field as a finite number, else null. */
export function toUsage(v: unknown): Usage | null {
  if (!v || typeof v !== 'object') return null;
  const u = v as Record<string, unknown>;
  const keys = ['turns', 'costUsd', 'input', 'output', 'durationMs'] as const;
  if (!keys.every((k) => typeof u[k] === 'number' && Number.isFinite(u[k]))) return null;
  return { turns: u.turns as number, costUsd: u.costUsd as number, input: u.input as number, output: u.output as number, durationMs: u.durationMs as number };
}

/** Runs worth fetching jobs for: an Agent workflow that was not skipped. Most runs are skipped by design. */
export function isAgentWorkflowRun(run: GhRun): boolean {
  return (run.name ?? '').startsWith('Agent') && run.conclusion !== 'skipped';
}

export function jobLabel(workflowName: string): string {
  return JOB_LABELS[workflowName] ?? (workflowName.replace(/^Agent\s*/, '').toLowerCase() || 'agent');
}

function calledJobName(name: string): string {
  return name.replace(/^[^/]* \/ /, '').replace(/ \(.*\)$/, '');
}

function isAgentJob(job: GhJob): boolean {
  if (job.conclusion === 'skipped') return false;
  const steps = job.steps ?? [];
  if (steps.some((s) => s.name.includes(CLAUDE_STEP))) return true;
  return job.status !== 'in_progress' && job.status !== 'completed' && steps.length === 0 && AGENT_JOB_NAMES.includes(calledJobName(job.name));
}

/** One run and its jobs → its agent runs. A run that is not completed and has no job started or completed
 * is one waiting item (held by a concurrency group, or never picked up), timed from the run's creation. */
export function toAgentRuns(repo: string, run: GhRun, jobs: GhJob[]): AgentRun[] {
  const project = repo.split('/').pop() ?? repo;
  const job = jobLabel(run.name ?? '');
  const base = { kind: 'run' as const, project, repo, job, title: run.display_title, pr: run.pull_requests?.[0]?.number ?? null };
  const out: AgentRun[] = [];
  for (const j of jobs) {
    if (!isAgentJob(j)) continue;
    const state: RunState = j.status === 'in_progress' ? 'working' : j.status === 'completed' ? 'done' : 'waiting';
    out.push({
      ...base,
      id: `${repo}#job${j.id}`,
      state,
      conclusion: state === 'done' ? j.conclusion : null,
      start: (state === 'waiting' ? null : j.started_at) ?? run.created_at,
      end: state === 'done' ? (j.completed_at ?? j.started_at ?? run.created_at) : null,
      url: j.html_url ?? run.html_url,
      step: state === 'working' ? ((j.steps ?? []).find((st) => st.status === 'in_progress')?.name ?? null) : null,
      usage: null,
    });
  }
  const anyStarted = jobs.some((j) => j.status === 'in_progress' || j.status === 'completed');
  if (out.length === 0 && run.status !== 'completed' && !anyStarted) {
    out.push({ ...base, id: `${repo}#run${run.id}`, state: 'waiting', conclusion: null, start: run.created_at, end: null, url: run.html_url, step: null, usage: null });
  }
  return out;
}
