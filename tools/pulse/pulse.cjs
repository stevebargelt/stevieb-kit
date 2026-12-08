// Built by tools/pulse/build-bundle from tools/pulse/. Do not edit; rebuild.
"use strict";if (+process.versions.node.split('.')[0] < 20) { console.error('pulse needs Node 20 or newer; this is Node ' + process.versions.node + '.'); process.exit(1); }
"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// main.ts
var import_node_child_process = require("node:child_process");
var import_node_os = __toESM(require("node:os"), 1);
var import_node_path2 = __toESM(require("node:path"), 1);

// pipeline.ts
var MIN = 6e4;
var STUCK_AFTER_MS = {
  queued: 30 * MIN,
  checksGreen: 15 * MIN,
  checksRed: 30 * MIN,
  ready: 15 * MIN,
  building: 90 * MIN
};
var MERGED_WITHIN_MS = 24 * 60 * MIN;
var BAD = /* @__PURE__ */ new Set(["failure", "timed_out", "cancelled"]);
function rollup(runs, isAgent) {
  const counted = runs.filter((r) => !isAgent(r));
  if (counted.length === 0) return { checks: "none", failing: [], at: null };
  const failing = counted.filter((r) => r.conclusion !== null && BAD.has(r.conclusion)).map((r) => r.name);
  const pending = counted.some((r) => r.status !== "completed");
  const at = counted.reduce((a, r) => r.completed_at && (!a || r.completed_at > a) ? r.completed_at : a, null);
  if (failing.length) return { checks: "red", failing, at };
  if (pending) return { checks: "pending", failing: [], at: null };
  return { checks: "green", failing: [], at };
}
function linkedIssues(body) {
  const out = [];
  for (const m of (body ?? "").matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)\b/gi)) {
    const n = Number(m[1]);
    if (!out.includes(n)) out.push(n);
  }
  return out;
}
function blockedByLines(body) {
  const out = [];
  for (const line of (body ?? "").split("\n")) {
    const m = /^\W*blocked by\W*:(.*)$/i.exec(line);
    if (!m) continue;
    for (const n of m[1].matchAll(/#(\d+)/g)) if (!out.includes(Number(n[1]))) out.push(Number(n[1]));
  }
  return out;
}
function labelSince(events, label) {
  let at = null;
  for (const e of events) if (e.event === "labeled" && e.label?.name === label && (!at || e.created_at > at)) at = e.created_at;
  return at;
}
function lastEvent(events, name) {
  let at = null;
  for (const e of events) if (e.event === name && (!at || e.created_at > at)) at = e.created_at;
  return at;
}
function dur(ms) {
  const x = Math.max(0, Math.round(ms / MIN));
  if (x < 60) return `${x}m`;
  if (x < 1440) return x % 60 ? `${Math.floor(x / 60)}h ${x % 60}m` : `${x / 60}h`;
  const h = Math.floor(x % 1440 / 60);
  return h ? `${Math.floor(x / 1440)}d ${h}h` : `${x / 1440}d`;
}
var has = (labels, name) => labels.some((l) => l.name === name);
var TRAIL = {
  labeled: (e) => `labelled ${e.label?.name}`,
  unlabeled: (e) => `unlabelled ${e.label?.name}`,
  ready_for_review: () => "ready for review",
  convert_to_draft: () => "converted to draft",
  merged: () => "merged",
  closed: () => "closed",
  reopened: () => "reopened"
};
function toItem(input, now2) {
  const { repo, issue, pr, rollup: roll } = input;
  const nowMs = now2.getTime();
  const merged = pr?.merged_at && nowMs - Date.parse(pr.merged_at) <= MERGED_WITHIN_MS ? pr : null;
  const open = pr && pr.state === "open" ? pr : null;
  const reviewRun = open ? input.runs.find((r) => r.workflow === "Agent review" && (r.prs.includes(open.number) || r.title === open.title)) : void 0;
  const issueSince = (label) => labelSince(input.issueEvents, label) ?? issue.created_at;
  const prSince = (label) => labelSince(input.prEvents, label) ?? open.created_at;
  let stage;
  let since;
  if (merged) [stage, since] = ["merged", merged.merged_at];
  else if (open && has(open.labels, "needs-owner")) [stage, since] = ["owner", prSince("needs-owner")];
  else if (has(issue.labels, "ready-for-human")) [stage, since] = ["parked", issueSince("ready-for-human")];
  else if (open && open.auto_merge) [stage, since] = ["merging", open.updated_at];
  else if (open && has(open.labels, "agent-review")) [stage, since] = ["review", prSince("agent-review")];
  else if (open && reviewRun) [stage, since] = ["review", reviewRun.start];
  else if (open && !open.draft) [stage, since] = ["ready", lastEvent(input.prEvents, "ready_for_review") ?? open.created_at];
  else if (open) [stage, since] = ["checks", roll && (roll.checks === "green" || roll.checks === "red") && roll.at ? roll.at : open.created_at];
  else if (has(issue.labels, "agent-working")) [stage, since] = ["building", issueSince("agent-working")];
  else if (has(issue.labels, "ready-for-agent")) [stage, since] = ["queued", issueSince("ready-for-agent")];
  else return null;
  const thePr = open ?? merged;
  const checks = open ? roll?.checks ?? "none" : null;
  const failing = open && roll ? roll.failing : [];
  const events = [
    ...input.issueEvents.filter((e) => TRAIL[e.event]).map((e) => ({ at: e.created_at, what: TRAIL[e.event](e) })),
    ...thePr ? [{ at: thePr.created_at, what: `opened pull request #${thePr.number}` }] : [],
    ...input.prEvents.filter((e) => TRAIL[e.event] && e.event !== "closed").map((e) => ({ at: e.created_at, what: `#${thePr?.number}: ${TRAIL[e.event](e)}` }))
  ].sort((a, b) => a.at.localeCompare(b.at));
  const item = {
    id: `${repo}#${issue.number}`,
    project: repo.split("/").pop() ?? repo,
    repo,
    issue: issue.number,
    title: issue.title,
    pr: thePr?.number ?? null,
    stage,
    since,
    blockedBy: input.blockedBy,
    checks,
    failing,
    events,
    stuck: null
  };
  item.stuck = stuckOf(item, { rollupAt: roll?.at ?? null, prBody: open?.body ?? null, runs: input.runs }, now2);
  return item;
}
function stuckOf(item, ctx, now2) {
  const nowMs = now2.getTime();
  const age = nowMs - Date.parse(item.since);
  const { repo, pr, issue } = item;
  if (item.stage === "queued" && item.blockedBy.length === 0 && age > STUCK_AFTER_MS.queued) {
    return { sev: "high", why: `Queued ${dur(age)}; no runner has picked it up`, fix: `gh run list --repo ${repo} --workflow agent.yml --status queued` };
  }
  if (item.stage === "checks" && item.checks === "green" && age > STUCK_AFTER_MS.checksGreen) {
    return { sev: "high", why: `Green for ${dur(age)}; waiting on nothing but the agent-review label`, fix: `gh pr edit ${pr} --repo ${repo} --add-label agent-review` };
  }
  if (item.checks === "red" && ctx.rollupAt && nowMs - Date.parse(ctx.rollupAt) > STUCK_AFTER_MS.checksRed) {
    return { sev: "high", why: `Checks red for ${dur(nowMs - Date.parse(ctx.rollupAt))}: ${item.failing.join(", ")}`, fix: `gh pr checks ${pr} --repo ${repo}` };
  }
  if (item.stage === "ready" && age > STUCK_AFTER_MS.ready) {
    return { sev: "high", why: `Ready for ${dur(age)}; not reviewed and not merging`, fix: `gh pr edit ${pr} --repo ${repo} --add-label agent-review` };
  }
  const building = (r) => r.workflow === "Agent" && r.state === "working" && (r.title === item.title || r.title === r.workflow);
  if (item.stage === "building" && age > STUCK_AFTER_MS.building && !ctx.runs.some(building)) {
    return { sev: "high", why: `Labelled agent-working for ${dur(age)}, but no agent run is working on it`, fix: `gh issue view ${issue} --repo ${repo} --web` };
  }
  if (item.stage === "owner") {
    const held = /Held for the owner: (.+?)\.(?: Read it|\s*$)/m.exec(ctx.prBody ?? "");
    return { sev: "med", why: held ? `Held for the owner: ${held[1]}` : "Held for the owner", fix: `gh pr view ${pr} --repo ${repo} --web` };
  }
  if (item.stage === "parked") {
    return { sev: "med", why: "Agent parked it: ready-for-human", fix: `gh issue view ${issue} --repo ${repo} --web` };
  }
  return null;
}

// runs.ts
var AGENT_JOB_NAMES = ["docs", "fail", "implement", "prove", "resolve", "respond", "review"];
var CLAUDE_STEP = "claude-code-action";
var JOB_LABELS = {
  Agent: "build",
  "Agent review": "review",
  "Agent mention": "@claude reply",
  "Agent checks": "dev checks",
  "Agent docs pass": "docs pass",
  "Agent architecture review": "architecture",
  "Agent update branch": "branch update"
};
function isAgentWorkflowRun(run) {
  return (run.name ?? "").startsWith("Agent") && run.conclusion !== "skipped";
}
function jobLabel(workflowName) {
  return JOB_LABELS[workflowName] ?? (workflowName.replace(/^Agent\s*/, "").toLowerCase() || "agent");
}
function isAgentJob(job) {
  if (job.conclusion === "skipped") return false;
  const steps = job.steps ?? [];
  if (steps.some((s) => s.name.includes(CLAUDE_STEP))) return true;
  return job.status !== "in_progress" && job.status !== "completed" && steps.length === 0 && AGENT_JOB_NAMES.includes(job.name.replace(/ \(.*\)$/, ""));
}
function toAgentRuns(repo, run, jobs) {
  const project = repo.split("/").pop() ?? repo;
  const job = jobLabel(run.name ?? "");
  const base = { kind: "run", project, repo, job, title: run.display_title };
  const out = [];
  for (const j of jobs) {
    if (!isAgentJob(j)) continue;
    const state = j.status === "in_progress" ? "working" : j.status === "completed" ? "done" : "waiting";
    out.push({
      ...base,
      id: `${repo}#job${j.id}`,
      state,
      conclusion: state === "done" ? j.conclusion : null,
      start: (state === "waiting" ? null : j.started_at) ?? run.created_at,
      end: state === "done" ? j.completed_at ?? j.started_at ?? run.created_at : null,
      url: j.html_url ?? run.html_url
    });
  }
  const anyStarted = jobs.some((j) => j.status === "in_progress" || j.status === "completed");
  if (out.length === 0 && run.status !== "completed" && !anyStarted) {
    out.push({ ...base, id: `${repo}#run${run.id}`, state: "waiting", conclusion: null, start: run.created_at, end: null, url: run.html_url });
  }
  return out;
}

// github.ts
var PIPELINE_LABELS = ["ready-for-agent", "agent-working", "ready-for-human"];
var API = "https://api.github.com";
var DAY = 24 * 36e5;
var REPO_RECHECK_MS = 15 * 6e4;
var ACTIVE_DAYS = 60;
var MAX_RUN_PAGES = 5;
var GitHubClient = class {
  constructor(fetchFn, token) {
    this.fetchFn = fetchFn;
    this.token = token;
  }
  fetchFn;
  token;
  cache = /* @__PURE__ */ new Map();
  /** URLs asked for since the last sweep. */
  used = /* @__PURE__ */ new Set();
  /** `x-ratelimit-remaining` from the latest response, or null before the first. */
  rateRemaining = null;
  async get(path3) {
    const url = path3.startsWith("http") ? path3 : API + path3;
    const headers = {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${this.token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "pulse"
    };
    this.used.add(url);
    const hit = this.cache.get(url);
    if (hit) headers["If-None-Match"] = hit.etag;
    const res = await this.fetchFn(url, { headers });
    const left = res.headers.get("x-ratelimit-remaining");
    if (left !== null) this.rateRemaining = Number(left);
    if (res.status === 304 && hit) return { status: 200, body: hit.body };
    if (res.status === 404) return { status: 404, body: null };
    if (!res.ok) throw new Error(`GitHub ${res.status} for ${path3.replace(/\?.*/, "")}`);
    const body = await res.json();
    const etag = res.headers.get("etag");
    if (etag) this.cache.set(url, { etag, body });
    return { status: res.status, body };
  }
  /** Forgets every URL not asked for since the last sweep (yesterday's run lists, runs that left the window),
   * so a pulse that runs for weeks does not keep every answer it ever had. */
  sweep() {
    for (const url of this.cache.keys()) if (!this.used.has(url)) this.cache.delete(url);
    this.used.clear();
  }
};
function createdFloor(now2) {
  return new Date(now2.getTime() - DAY).toISOString().slice(0, 10);
}
var GitHubSource = class {
  constructor(gh) {
    this.gh = gh;
  }
  gh;
  repos = [];
  reposCheckedAt = -Infinity;
  doneJobs = /* @__PURE__ */ new Map();
  agentChecks = /* @__PURE__ */ new Map();
  get repoCount() {
    return this.repos.length;
  }
  async listRepos(now2) {
    if (now2.getTime() - this.reposCheckedAt < REPO_RECHECK_MS) return this.repos;
    const res = await this.gh.get("/user/repos?affiliation=owner&sort=pushed&per_page=100");
    const since = now2.getTime() - ACTIVE_DAYS * DAY;
    const active = (res.body ?? []).filter((r) => !r.archived && r.pushed_at && Date.parse(r.pushed_at) >= since);
    const found = [];
    for (const r of active) {
      const wf = await this.gh.get(`/repos/${r.full_name}/contents/.github/workflows/agent.yml`);
      if (wf.status !== 404) found.push(r.full_name);
    }
    this.repos = found;
    this.reposCheckedAt = now2.getTime();
    return found;
  }
  async readRepo(repo, now2, seen) {
    const floor = createdFloor(now2);
    const runs = [];
    for (let page = 1; page <= MAX_RUN_PAGES; page++) {
      const res = await this.gh.get(
        `/repos/${repo}/actions/runs?created=%3E%3D${floor}&per_page=100&page=${page}`
      );
      const got = res.body?.workflow_runs ?? [];
      runs.push(...got);
      if (got.length < 100) break;
    }
    const since = now2.getTime() - DAY;
    const out = [];
    const agent = { suites: /* @__PURE__ */ new Set(), jobs: /* @__PURE__ */ new Set(), live: [] };
    for (const run of runs) if ((run.name ?? "").startsWith("Agent") && run.check_suite_id) agent.suites.add(run.check_suite_id);
    for (const run of runs.filter(isAgentWorkflowRun)) {
      seen.add(run.id);
      let jobs = this.doneJobs.get(run.id);
      if (!jobs) {
        const res = await this.gh.get(`/repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`);
        jobs = res.body?.jobs ?? [];
        if (run.status === "completed") this.doneJobs.set(run.id, jobs);
      }
      for (const j of jobs) agent.jobs.add(j.id);
      for (const a of toAgentRuns(repo, run, jobs)) {
        if (a.end === null || Date.parse(a.end) >= since) out.push(a);
        if (a.state !== "done") {
          agent.live.push({ workflow: run.name ?? "", title: run.display_title, prs: (run.pull_requests ?? []).map((p) => p.number), state: a.state, start: a.start });
        }
      }
    }
    this.agentChecks.set(repo, agent);
    return out;
  }
  /** The pipeline of every repository read: call after `read(now)`, which finds the repositories and the
   * agent runs that the pipeline leaves out of a pull request's checks. */
  async readPipeline(now2) {
    const out = [];
    for (const repo of this.repos) out.push(...await this.readRepoPipeline(repo, now2));
    return out;
  }
  async issue(repo, n) {
    const res = await this.gh.get(`/repos/${repo}/issues/${n}`);
    return res.body;
  }
  /** Open blockers: GitHub's blocked-by links and `Blocked by: #n` lines, kept unless closed as completed
   * (the runner's gate in agent.yml uses the same two rules). */
  async blockers(repo, issue) {
    const named = [];
    if ((issue.issue_dependencies_summary?.blocked_by ?? 0) > 0) {
      const res = await this.gh.get(
        `/repos/${repo}/issues/${issue.number}/dependencies/blocked_by?per_page=100`
      );
      named.push(...res.body ?? []);
    }
    for (const n of blockedByLines(issue.body)) if (n !== issue.number && !named.some((b) => b.number === n)) named.push({ number: n });
    const open = [];
    for (const b of named) {
      const it = b.state ? b : await this.issue(repo, b.number);
      if (it && !(it.state === "closed" && it.state_reason === "completed")) open.push(b.number);
    }
    return open.sort((a, b) => a - b);
  }
  async readRepoPipeline(repo, now2) {
    const issues = /* @__PURE__ */ new Map();
    for (const label of PIPELINE_LABELS) {
      const res = await this.gh.get(`/repos/${repo}/issues?state=open&labels=${label}&per_page=100`);
      for (const i of res.body ?? []) if (!i.pull_request) issues.set(i.number, i);
    }
    const open = (await this.gh.get(`/repos/${repo}/pulls?state=open&per_page=100`)).body ?? [];
    const closed = (await this.gh.get(`/repos/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=50`)).body ?? [];
    const merged = closed.filter((p) => p.merged_at && now2.getTime() - Date.parse(p.merged_at) <= MERGED_WITHIN_MS);
    const prOf = /* @__PURE__ */ new Map();
    const byNumber = (a, b) => a.number - b.number;
    for (const p of [...merged.sort(byNumber), ...[...open].sort(byNumber)]) for (const n of linkedIssues(p.body)) prOf.set(n, p);
    for (const n of prOf.keys()) {
      if (issues.has(n)) continue;
      const i = await this.issue(repo, n);
      if (i && !i.pull_request) issues.set(n, i);
    }
    const agent = this.agentChecks.get(repo) ?? { suites: /* @__PURE__ */ new Set(), jobs: /* @__PURE__ */ new Set(), live: [] };
    const isAgent = (r) => agent.jobs.has(r.id) || (r.check_suite ? agent.suites.has(r.check_suite.id) : false);
    const out = [];
    for (const issue of [...issues.values()].sort((a, b) => a.number - b.number)) {
      const pr = prOf.get(issue.number) ?? null;
      const issueEvents = (await this.gh.get(`/repos/${repo}/issues/${issue.number}/events?per_page=100`)).body ?? [];
      const prEvents = pr ? (await this.gh.get(`/repos/${repo}/issues/${pr.number}/events?per_page=100`)).body ?? [] : [];
      let roll = null;
      if (pr && pr.state === "open") {
        const res = await this.gh.get(`/repos/${repo}/commits/${pr.head.sha}/check-runs?per_page=100`);
        roll = rollup(res.body?.check_runs ?? [], isAgent);
      }
      const blockedBy = await this.blockers(repo, issue);
      const item = toItem({ repo, issue, issueEvents, pr, prEvents, rollup: roll, blockedBy, runs: agent.live }, now2);
      if (item) out.push(item);
    }
    return out;
  }
  async read(now2) {
    const rechecked = now2.getTime() - this.reposCheckedAt >= REPO_RECHECK_MS;
    const repos = await this.listRepos(now2);
    const all = [];
    const seen = /* @__PURE__ */ new Set();
    for (const repo of repos) all.push(...await this.readRepo(repo, now2, seen));
    for (const id of this.doneJobs.keys()) if (!seen.has(id)) this.doneJobs.delete(id);
    if (rechecked) this.gh.sweep();
    return all;
  }
};

// state.ts
function packRows(bars, nowMs) {
  const sorted = [...bars].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const rowEnds = [];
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
function buildLanes(runs, sessions, now2) {
  const nowMs = now2.getTime();
  const byProject = /* @__PURE__ */ new Map();
  const add = (p, b) => byProject.set(p, [...byProject.get(p) ?? [], b]);
  for (const r of runs) {
    add(r.project, { kind: "run", label: r.job, title: r.title, state: r.state, failed: r.conclusion === "failure" || r.conclusion === "timed_out", start: r.start, end: r.end });
  }
  for (const s of sessions) {
    for (const [i, seg] of s.segments.entries()) {
      const last = i === s.segments.length - 1;
      add(s.project, {
        kind: s.kind,
        label: s.kind === "codex" ? "Codex session" : "Claude session",
        title: s.title,
        state: last ? s.state : "ended",
        failed: false,
        start: seg.start,
        end: last && s.state === "working" ? null : seg.end
      });
    }
  }
  const lanes = [...byProject.entries()].map(([project, bars]) => {
    const total = bars.filter((b) => b.state !== "waiting").reduce((n, b) => n + ((b.end ? Date.parse(b.end) : nowMs) - Date.parse(b.start)), 0);
    return { project, total, ...packRows(bars, nowMs) };
  });
  lanes.sort((a, b) => b.total - a.total || a.project.localeCompare(b.project));
  return lanes.map(({ project, rows, bars }) => ({ project, rows, bars }));
}
function makeState(parts, now2) {
  return { updatedAt: now2.toISOString(), ...parts, lanes: buildLanes(parts.runs, parts.sessions, now2) };
}

// pulse.ts
var GITHUB_EVERY_MS = 3e4;
var SESSIONS_EVERY_MS = 1e4;
var PIPELINE_EVERY_MS = 6e4;
var Pulse = class {
  constructor(sources2) {
    this.sources = sources2;
    if (sources2.githubError) this.errors.set("github", sources2.githubError);
  }
  sources;
  runs = [];
  sessions = [];
  items = [];
  lastPipeline = -Infinity;
  errors = /* @__PURE__ */ new Map();
  githubRead = false;
  sessionsRead = false;
  lastGithub = -Infinity;
  githubBusy = false;
  /** Reads what is due at `now`. The sessions are read on every tick, even while a slow GitHub read is still
   * going: that read is not started again until it finishes. */
  async tick(now2) {
    try {
      this.sessions = this.sources.sessions.read(now2);
      this.errors.delete("sessions");
    } catch (e) {
      this.errors.set("sessions", e instanceof Error ? e.message : String(e));
    }
    this.sessionsRead = true;
    const gh = this.sources.github;
    if (!gh) {
      this.githubRead = true;
      return;
    }
    if (this.githubBusy || now2.getTime() - this.lastGithub < GITHUB_EVERY_MS) return;
    this.lastGithub = now2.getTime();
    this.githubBusy = true;
    try {
      this.runs = await gh.source.read(now2);
      this.errors.delete("github");
      if (now2.getTime() - this.lastPipeline >= PIPELINE_EVERY_MS) {
        this.lastPipeline = now2.getTime();
        try {
          this.items = await gh.source.readPipeline(now2);
          this.errors.delete("pipeline");
        } catch (e) {
          this.errors.set("pipeline", e instanceof Error ? e.message : String(e));
        }
      }
    } catch (e) {
      this.errors.set("github", e instanceof Error ? e.message : String(e));
    } finally {
      this.githubBusy = false;
    }
    this.githubRead = true;
  }
  state(now2) {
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
        items: this.items
      },
      now2
    );
  }
};

// sessions.ts
var import_node_fs2 = __toESM(require("node:fs"), 1);
var import_node_path = __toESM(require("node:path"), 1);

// transcripts.ts
var import_node_fs = __toESM(require("node:fs"), 1);
var FIRST_READ_MAX = 16 * 1024 * 1024;
var TS = /"timestamp":"([^"]+)"/;
var CWD = /"cwd":"((?:[^"\\]|\\.)*)"/;
var CUSTOM = /"customTitle":"((?:[^"\\]|\\.)*)"/;
var AI = /"aiTitle":"((?:[^"\\]|\\.)*)"/;
function unescape(s) {
  try {
    return JSON.parse(`"${s}"`);
  } catch {
    return s;
  }
}
function scanLines(lines, facts) {
  for (const line of lines) {
    const ts = TS.exec(line);
    if (ts) {
      const t = Date.parse(ts[1]);
      if (!Number.isNaN(t)) facts.timestamps.push(t);
    }
    if (facts.cwd === null) {
      const c = CWD.exec(line);
      if (c) facts.cwd = unescape(c[1]);
    }
    const ct = CUSTOM.exec(line);
    if (ct) facts.customTitle = unescape(ct[1]);
    const at = AI.exec(line);
    if (at) facts.aiTitle = unescape(at[1]);
  }
}
var TranscriptTail = class {
  /** @param firstReadMax how far from the end a first read starts; FIRST_READ_MAX unless a test needs less. */
  constructor(path3, firstReadMax = FIRST_READ_MAX) {
    this.path = path3;
    this.firstReadMax = firstReadMax;
  }
  path;
  firstReadMax;
  offset = -1;
  /** The bytes after the last newline: a line still being written. Kept as bytes, so a character split
   * across two reads is decoded whole. */
  rest = Buffer.alloc(0);
  facts = { timestamps: [], cwd: null, customTitle: null, aiTitle: null };
  /** Reads what was appended and returns the complete lines it held. */
  read() {
    const size = import_node_fs.default.statSync(this.path).size;
    let dropFirst = false;
    if (this.offset < 0 || size < this.offset) {
      if (this.offset >= 0) this.reset();
      this.offset = Math.max(0, size - this.firstReadMax);
      dropFirst = this.offset > 0;
    }
    if (size === this.offset) return [];
    const fd = import_node_fs.default.openSync(this.path, "r");
    const buf = Buffer.alloc(size - this.offset);
    try {
      import_node_fs.default.readSync(fd, buf, 0, buf.length, this.offset);
    } finally {
      import_node_fs.default.closeSync(fd);
    }
    this.offset = size;
    const all = Buffer.concat([this.rest, buf]);
    const cut = all.lastIndexOf(10) + 1;
    this.rest = all.subarray(cut);
    const parts = all.subarray(0, cut).toString("utf8").split("\n");
    if (dropFirst) parts.shift();
    const lines = parts.filter((l) => l.length > 0);
    scanLines(lines, this.facts);
    return lines;
  }
  reset() {
    this.rest = Buffer.alloc(0);
    this.facts.timestamps = [];
    this.facts.cwd = null;
    this.facts.customTitle = null;
    this.facts.aiTitle = null;
  }
};

// sessions.ts
var DAY2 = 24 * 36e5;
var WORKING_MS = 9e4;
var IDLE_MS = 30 * 6e4;
var GAP_MS = 10 * 6e4;
var MIN_BAR_MS = 6e4;
function sessionState(lastWriteMs, nowMs) {
  const age = nowMs - lastWriteMs;
  if (age <= WORKING_MS) return "working";
  if (age <= IDLE_MS) return "idle";
  return "ended";
}
function splitSegments(timestamps) {
  const ts = [...timestamps].sort((a, b) => a - b);
  const out = [];
  let start = NaN;
  let last = NaN;
  const close = () => out.push({ start: new Date(start).toISOString(), end: new Date(Math.max(last, start + MIN_BAR_MS)).toISOString() });
  for (const t of ts) {
    if (Number.isNaN(start)) start = last = t;
    else if (t - last > GAP_MS) {
      close();
      start = last = t;
    } else last = t;
  }
  if (!Number.isNaN(start)) close();
  return out;
}
function projectFromCwd(cwd, codeRoot) {
  if (!cwd) return "unknown";
  const root = codeRoot.replace(/\/+$/, "");
  const rel = cwd.startsWith(root + "/") ? cwd.slice(root.length + 1).split("/") : null;
  if (rel) {
    if (rel[0] === "worktrees" && rel[1]) return rel[1];
    if (rel[0]) return rel[0];
  }
  return import_node_path.default.basename(cwd) || cwd;
}
function mtime(p) {
  try {
    return import_node_fs2.default.statSync(p).mtimeMs;
  } catch {
    return -Infinity;
  }
}
function list(dir) {
  try {
    return import_node_fs2.default.readdirSync(dir).map((f) => import_node_path.default.join(dir, f));
  } catch {
    return [];
  }
}
function ymd(d) {
  return [String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")];
}
var SessionSource = class {
  constructor(paths) {
    this.paths = paths;
  }
  paths;
  tails = /* @__PURE__ */ new Map();
  files(nowMs) {
    const since = nowMs - DAY2;
    const out = [];
    for (const proj of list(import_node_path.default.join(this.paths.claudeDir, "projects"))) {
      for (const f of list(proj)) if (f.endsWith(".jsonl") && mtime(f) >= since) out.push({ file: f, kind: "claude" });
    }
    for (let back = 0; back <= 2; back++) {
      const day = import_node_path.default.join(this.paths.codexDir, "sessions", ...ymd(new Date(nowMs - back * DAY2)));
      for (const f of list(day)) if (f.endsWith(".jsonl") && mtime(f) >= since) out.push({ file: f, kind: "codex" });
    }
    return out;
  }
  read(now2) {
    const nowMs = now2.getTime();
    const since = nowMs - DAY2;
    const seen = /* @__PURE__ */ new Set();
    const out = [];
    for (const { file, kind } of this.files(nowMs)) {
      seen.add(file);
      let tail = this.tails.get(file);
      if (!tail) this.tails.set(file, tail = new TranscriptTail(file));
      tail.read();
      const f = tail.facts;
      f.timestamps = f.timestamps.filter((t) => t >= since);
      const last = mtime(file);
      const id = import_node_path.default.basename(file, ".jsonl");
      const subDir = import_node_path.default.join(import_node_path.default.dirname(file), id, "subagents");
      const subagents = kind === "claude" ? list(subDir).filter((s) => s.endsWith(".jsonl") && nowMs - mtime(s) <= WORKING_MS).length : 0;
      out.push({
        kind,
        id,
        project: projectFromCwd(f.cwd, this.paths.codeRoot),
        cwd: f.cwd,
        title: kind === "codex" ? "Codex session" : f.customTitle ?? f.aiTitle ?? "Claude session",
        state: sessionState(last, nowMs),
        lastWrite: new Date(last).toISOString(),
        subagents,
        segments: splitSegments(f.timestamps)
      });
    }
    for (const k of this.tails.keys()) if (!seen.has(k)) this.tails.delete(k);
    return out;
  }
};

// sample.ts
var PROJECTS = ["acorn", "birch-app", "cedar-api", "driftwood"];
var JOBS = ["build", "review", "@claude reply", "dev checks", "docs pass"];
var TITLES = ["Add CSV export to reports", "Retry failed webhook deliveries", "Dark mode for settings", "Speed up the search index", "Fix timezone on the weekly digest", "Paginate the audit log"];
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = a + 1831565813 >>> 0;
    let t = a;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function sampleState(now2, seed = 4313) {
  const r = rng(seed);
  const pick = (xs) => xs[Math.floor(r() * xs.length)];
  const nowMs = now2.getTime();
  const iso = (ms) => new Date(ms).toISOString();
  const min = 6e4;
  const runs = [];
  for (let i = 0; i < 26; i++) {
    const project = pick(PROJECTS);
    const start = nowMs - Math.floor(r() * 23 * 60 + 40) * min;
    const end = start + Math.floor(4 + r() * 40) * min;
    runs.push({
      kind: "run",
      id: `sample#${i}`,
      project,
      repo: `example/${project}`,
      job: pick(JOBS),
      title: pick(TITLES),
      state: "done",
      conclusion: r() < 0.15 ? "failure" : "success",
      start: iso(start),
      end: iso(end),
      url: `https://github.com/example/${project}/actions`
    });
  }
  runs.push(
    { kind: "run", id: "sample#w1", project: "acorn", repo: "example/acorn", job: "build", title: "Add CSV export to reports", state: "working", conclusion: null, start: iso(nowMs - 11 * min), end: null, url: "https://github.com/example/acorn/actions" },
    { kind: "run", id: "sample#w2", project: "cedar-api", job: "review", repo: "example/cedar-api", title: "Paginate the audit log", state: "working", conclusion: null, start: iso(nowMs - 3 * min), end: null, url: "https://github.com/example/cedar-api/actions" },
    { kind: "run", id: "sample#q1", project: "birch-app", repo: "example/birch-app", job: "build", title: "Dark mode for settings", state: "waiting", conclusion: null, start: iso(nowMs - 292 * min), end: null, url: "https://github.com/example/birch-app/actions" }
  );
  const session = (kind, id, project, title, lastAgo, subagents, spans) => {
    const ts = [];
    for (const [a, b] of spans) for (let t = a; t >= b; t -= 2) ts.push(nowMs - t * min);
    const state = lastAgo * min <= 9e4 ? "working" : lastAgo <= 30 ? "idle" : "ended";
    return { kind, id, project, cwd: `/home/owner/code/${project}`, title, state, lastWrite: iso(nowMs - lastAgo * min), subagents, segments: splitSegments(ts) };
  };
  const sessions = [
    session("claude", "s1", "acorn", "Plan the reports export", 1, 2, [[600, 540], [90, 1]]),
    session("claude", "s2", "driftwood", "Grill the sync design", 7, 0, [[180, 120], [40, 7]]),
    session("codex", "s3", "cedar-api", "Codex session", 0, 0, [[25, 0]]),
    session("claude", "s4", "birch-app", "Triage the backlog", 400, 0, [[700, 400]])
  ];
  return makeState({ sample: true, ready: true, repoCount: PROJECTS.length, rateRemaining: 4987, errors: [], runs, sessions, items: sampleItems(now2, runs) }, now2);
}
function sampleItems(now2, runs) {
  const nowMs = now2.getTime();
  const min = 6e4;
  const hr = 60 * min;
  const iso = (ms) => new Date(ms).toISOString();
  const live = runs.filter((r) => r.state !== "done").map((r) => ({ workflow: r.job === "build" ? "Agent" : "Agent review", title: r.title, prs: [], state: r.state, start: r.start }));
  const ENTERED = {
    queued: "labelled ready-for-agent",
    building: "labelled agent-working",
    checks: "opened pull request",
    ready: "ready for review",
    review: "labelled agent-review",
    merging: "auto-merge enabled",
    owner: "labelled needs-owner",
    parked: "labelled ready-for-human",
    merged: "merged"
  };
  const I = (project, issue, title, stage, ago, o = {}) => {
    const repo = `example/${project}`;
    const since = iso(nowMs - ago);
    const checks = o.pr && stage !== "merged" ? o.checks ?? "pending" : null;
    const events = [{ at: iso(nowMs - ago - 40 * min), what: "labelled ready-for-agent" }];
    if (stage !== "queued") events.push({ at: since, what: ENTERED[stage] });
    const item = {
      id: `${repo}#${issue}`,
      project,
      repo,
      issue,
      title,
      pr: o.pr ?? null,
      stage,
      since,
      blockedBy: o.blockedBy ?? [],
      checks,
      failing: o.failing ?? [],
      events,
      stuck: null
    };
    const prBody = o.held ? `Held for the owner: ${o.held}. Read it, then merge it yourself.` : null;
    item.stuck = stuckOf(item, { rollupAt: checks === "red" || checks === "green" ? since : null, prBody, runs: live }, now2);
    return item;
  };
  return [
    I("acorn", 44, "Add CSV export to reports", "building", 11 * min),
    I("acorn", 42, "Speed up the search index", "building", 2 * hr),
    I("acorn", 39, "Retry webhook on 502", "checks", 2 * hr + 10 * min, { pr: 52, checks: "green" }),
    I("acorn", 37, "Paginate the reports list", "review", 9 * min, { pr: 50, checks: "green" }),
    I("acorn", 36, "Fix timezone in charts", "merged", 3 * hr, { pr: 49 }),
    I("acorn", 35, "Cache the dashboard query", "merged", 9 * hr, { pr: 47 }),
    I("birch-app", 18, "Dark mode for settings", "queued", 4 * hr + 52 * min),
    I("birch-app", 21, "Offline cache for feed", "queued", 6 * min, { blockedBy: [18] }),
    I("birch-app", 15, "Upgrade Expo SDK", "owner", hr + 35 * min, { pr: 30, checks: "green", held: "changes .github/workflows/ci.yml and eas.json" }),
    I("birch-app", 14, "Haptics on pull-to-refresh", "merged", 14 * hr, { pr: 28 }),
    I("cedar-api", 27, "Paginate the audit log", "review", 3 * min, { pr: 61, checks: "green" }),
    I("cedar-api", 25, "Rate-limit the export endpoint", "checks", hr + 20 * min, { pr: 58, checks: "red", failing: ["test (node 20)"] }),
    I("cedar-api", 24, "Structured logs for jobs", "merging", 5 * min, { pr: 57, checks: "pending" }),
    I("cedar-api", 22, "Drop the legacy v1 routes", "merged", hr, { pr: 55 }),
    I("cedar-api", 21, "Fix CORS on preview deploys", "merged", 6 * hr, { pr: 54 }),
    I("driftwood", 11, "Fix flaky sync test", "ready", 40 * min, { pr: 14, checks: "green" }),
    I("driftwood", 9, "Sync conflict resolution", "parked", 40 * min),
    I("driftwood", 8, "Import from CSV", "merged", 20 * hr, { pr: 12 })
  ];
}

// server.ts
var import_node_http = __toESM(require("node:http"), 1);

// page.ts
function renderBody(state, nowMs) {
  const C = { run: "#338ced", claude: "#e76624", codex: "#00a888", critical: "#dc3c3d", ink: "#efefef", ink2: "#9c9c9c", surface: "#191919" };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const dur2 = (ms) => {
    const m = Math.max(0, Math.round(ms / 6e4));
    return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
  };
  const hhmm = (iso) => new Date(iso).toTimeString().slice(0, 5);
  const ago = (iso) => nowMs - Date.parse(iso);
  const sample = state.sample ? ' <span class="sample">SAMPLE DATA</span>' : "";
  const header = `<header><h1>pulse${sample}</h1><span>${esc(state.repoCount)} repos</span><span>updated ${esc(hhmm(state.updatedAt))}</span><span>GitHub API calls left: ${state.rateRemaining === null ? "\u2013" : esc(state.rateRemaining)}</span></header>` + (state.errors.length ? `<p class="errors">${esc(state.errors.join(" \xB7 "))}</p>` : "");
  if (!state.ready) return `${header}<p class="loading">Reading GitHub and this machine's sessions\u2026</p>`;
  const runsWorking = state.runs.filter((r) => r.state === "working");
  const runsWaiting = state.runs.filter((r) => r.state === "waiting");
  const sessWorking = state.sessions.filter((s) => s.state === "working");
  const sessIdle = state.sessions.filter((s) => s.state === "idle");
  const subs = state.sessions.reduce((n, s) => n + s.subagents, 0);
  const finished = state.runs.filter((r) => r.state === "done").length;
  const hero = `<section id="hero"><div class="big"><b>${runsWorking.length + sessWorking.length}</b><span>agents working now</span><small>${runsWorking.length} agent runs \xB7 ${sessWorking.length} sessions (+${subs} subagents)</small></div><div><b>${runsWaiting.length}</b><span>agent runs waiting</span></div><div><b>${sessIdle.length}</b><span>sessions idle (waiting on you)</span></div><div><b>${finished}</b><span>agent runs finished in 24 h</span></div><ul class="legend"><li><i style="background:${C.run}"></i>Agent run</li><li><i style="background:${C.claude}"></i>Claude session</li><li><i style="background:${C.codex}"></i>Codex session</li></ul></section>`;
  const order = { working: 0, waiting: 1, idle: 2 };
  const cards = [
    ...state.runs.filter((r) => r.state !== "done").map((r) => ({ kind: "run", state: r.state, start: r.start, project: r.project, job: r.job, title: r.title, url: r.url })),
    ...state.sessions.filter((s) => s.state !== "ended").map((s) => ({
      kind: s.kind,
      state: s.state,
      start: s.state === "idle" ? s.lastWrite : s.segments[s.segments.length - 1]?.start ?? s.lastWrite,
      project: s.project,
      job: (s.kind === "codex" ? "Codex session" : "Claude session") + (s.subagents ? ` \xB7 ${s.subagents} subagent${s.subagents === 1 ? "" : "s"}` : ""),
      title: s.title,
      url: ""
    }))
  ].sort((a, b) => order[a.state] - order[b.state] || Date.parse(a.start) - Date.parse(b.start));
  const card = (c) => {
    const inner = `<span class="project">${esc(c.project)}</span><span class="job">${esc(c.job)}</span><span class="state">${esc(c.state)} ${esc(dur2(ago(c.start)))}</span><span class="title">${esc(c.title)}</span>`;
    const attrs = `class="card ${esc(c.state)}" style="border-left-color:${C[c.kind]}"`;
    return c.url ? `<a ${attrs} href="${esc(c.url)}">${inner}</a>` : `<div ${attrs}>${inner}</div>`;
  };
  const now2 = `<section id="now"><h2>Now</h2>${cards.length ? `<div class="cards">${cards.map(card).join("")}</div>` : '<p class="quiet">Nothing working or waiting.</p>'}</section>`;
  const W = 1e3;
  const LABEL = 140;
  const ROW = 14;
  const GAP = 10;
  const from = nowMs - 24 * 36e5;
  const x = (t) => LABEL + (Math.max(t, from) - from) / (nowMs - from) * (W - LABEL);
  let y = 22;
  let svg = "";
  const grid = new Date(from);
  grid.setMinutes(0, 0, 0);
  while (grid.getTime() < from || grid.getHours() % 3) grid.setHours(grid.getHours() + 1);
  for (; grid.getTime() < nowMs; grid.setHours(grid.getHours() + 3)) {
    const t = grid.getTime();
    svg += `<line x1="${x(t)}" x2="${x(t)}" y1="14" y2="100%" stroke="#2a2a2a"/>`;
    if (nowMs - t > 18e5) svg += `<text x="${x(t) + 2}" y="10" fill="${C.ink2}" font-size="10">${esc(hhmm(t))}</text>`;
  }
  for (const lane of state.lanes) {
    const height = Math.max(1, lane.rows) * ROW;
    svg += `<text class="lane-label" x="0" y="${y + 11}" fill="${C.ink}" font-size="12">${esc(lane.project)}</text>`;
    for (const b of lane.bars) {
      const s = Date.parse(b.start);
      const e = b.end ? Date.parse(b.end) : nowMs;
      const x1 = x(s);
      const w = Math.max(2, x(e) - x1);
      const tip = `${lane.project} \xB7 ${b.label}
${b.title}
${hhmm(s)}\u2013${b.end ? hhmm(e) : "now"} (${dur2(e - s)})
${b.state}` + (b.failed ? "\n\u2715 failed" : "");
      const stroke = b.failed ? ` stroke="${C.critical}" stroke-width="2"` : b.state === "working" ? ` stroke="${C.ink}" stroke-width="1"` : "";
      const op = b.state === "waiting" ? ' opacity="0.35"' : "";
      svg += `<rect class="bar ${esc(b.kind)}${b.failed ? " failed" : ""}" x="${x1.toFixed(1)}" y="${y + b.row * ROW + 1}" width="${w.toFixed(1)}" height="${ROW - 3}" rx="2" fill="${C[b.kind]}"${op}${stroke}><title>${esc(tip)}</title></rect>`;
    }
    y += height + GAP;
  }
  svg += `<line x1="${W}" x2="${W}" y1="14" y2="${y}" stroke="${C.ink}" stroke-dasharray="4 3"/><text x="${W - 24}" y="10" fill="${C.ink}" font-size="10">now</text>`;
  const chart = `<section id="day"><h2>Last 24 hours, by project</h2>` + (state.lanes.length ? `<svg viewBox="0 0 ${W + 2} ${y}" width="100%" role="img" aria-label="Activity by project over the last 24 hours">${svg}</svg>` : '<p class="quiet">No activity in the last 24 hours.</p>') + `</section>`;
  return header + hero + now2 + chart;
}
var CSS = `
body{margin:0;background:#0b0b0b;color:#efefef;font:14px/1.4 -apple-system,system-ui,sans-serif}
main{max-width:1100px;margin:0 auto;padding:16px}
header{display:flex;gap:18px;align-items:baseline;color:#9c9c9c}header h1{color:#efefef;font-size:20px;margin:0}
.sample{font-size:12px;border:1px solid #efefef;padding:1px 6px;margin-left:8px}
.errors{color:#efefef;border-left:3px solid #dc3c3d;padding-left:8px}
section{background:#191919;border-radius:8px;padding:14px;margin:12px 0}h2{font-size:14px;margin:0 0 10px;color:#9c9c9c}
#hero{display:flex;gap:28px;flex-wrap:wrap;align-items:flex-end}#hero div{display:flex;flex-direction:column}
#hero b{font-size:28px}#hero .big b{font-size:56px;line-height:1}#hero span,#hero small{color:#9c9c9c}
.legend{list-style:none;display:flex;gap:12px;margin:0 0 0 auto;padding:0;color:#9c9c9c}.legend i{display:inline-block;width:10px;height:10px;margin-right:5px;border-radius:2px}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px}
.card{display:flex;flex-direction:column;background:#222;border:1px solid #333;border-left:4px solid;border-radius:6px;padding:8px;color:#efefef;text-decoration:none}
.card.waiting{border-style:dashed}.card.idle{opacity:.6}.card .job,.card .state{color:#9c9c9c}.card .project{font-weight:600}
.quiet,.loading{color:#9c9c9c}`;
function renderPage(state, nowMs) {
  const json = JSON.stringify(state).replace(/</g, "\\u003c");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>pulse</title><style>${CSS}</style></head><body><main id="root">${renderBody(state, nowMs)}</main>
<script>
const renderBody = ${renderBody.toString()};
let state = ${json};
const paint = () => { document.getElementById('root').innerHTML = renderBody(state, Date.now()); };
setInterval(async () => { try { state = await (await fetch('/api/state')).json(); } catch {} paint(); }, 10000);
</script></body></html>`;
}

// server.ts
var HOST = "127.0.0.1";
var LOCAL_NAMES = /* @__PURE__ */ new Set(["127.0.0.1", "localhost"]);
function createServer(getState, nowMs) {
  return import_node_http.default.createServer((req, res) => {
    const url = (req.url ?? "/").split("?")[0];
    const host = (req.headers.host ?? "").replace(/:\d+$/, "");
    if (!LOCAL_NAMES.has(host)) {
      res.writeHead(403, { "Content-Type": "text/plain" }).end("pulse answers only http://127.0.0.1 or http://localhost");
    } else if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET" }).end();
    } else if (url === "/api/state") {
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(getState()));
    } else if (url === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(renderPage(getState(), nowMs()));
    } else {
      res.writeHead(404, { "Content-Type": "text/plain" }).end("not found");
    }
  });
}
function listen(getState, nowMs, port) {
  const server = createServer(getState, nowMs);
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, HOST, () => resolve(server));
  });
}

// main.ts
var args = process.argv.slice(2);
var env = process.env;
var home = import_node_os.default.homedir();
var now = () => /* @__PURE__ */ new Date();
function sources() {
  const sessions = new SessionSource({
    claudeDir: env.CLAUDE_CONFIG_DIR || import_node_path2.default.join(home, ".claude"),
    codexDir: import_node_path2.default.join(home, ".codex"),
    codeRoot: env.PULSE_CODE_ROOT || import_node_path2.default.join(home, "code")
  });
  let token = "";
  try {
    token = (0, import_node_child_process.execFileSync)("gh", ["auth", "token"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
  }
  if (!token) return { github: null, githubError: "no GitHub token: run `gh auth login`", sessions };
  const client = new GitHubClient((url, init) => fetch(url, init), token);
  return { github: { client, source: new GitHubSource(client) }, githubError: null, sessions };
}
async function main() {
  const sample = args.includes("--sample");
  if (args.includes("--json")) {
    if (sample) {
      console.log(JSON.stringify(sampleState(now()), null, 2));
      return;
    }
    const pulse = new Pulse(sources());
    await pulse.tick(now());
    console.log(JSON.stringify(pulse.state(now()), null, 2));
    return;
  }
  const port = Number(env.PULSE_PORT || 4313);
  if (sample) {
    await listen(() => sampleState(now()), () => Date.now(), port);
  } else {
    const pulse = new Pulse(sources());
    const tick = () => pulse.tick(now());
    void tick();
    setInterval(() => void tick(), SESSIONS_EVERY_MS);
    await listen(() => pulse.state(now()), () => Date.now(), port);
  }
  console.log(`pulse${sample ? " (sample data)" : ""} on http://127.0.0.1:${port}`);
}
main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
