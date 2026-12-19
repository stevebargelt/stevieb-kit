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
var import_node_path3 = __toESM(require("node:path"), 1);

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
var SPARK_DAYS = 7;
var SPARK_DAY_MS = 24 * 60 * MIN;
function mergedPerDay(mergedAt, now2) {
  const out = new Array(SPARK_DAYS).fill(0);
  for (const at of mergedAt) {
    const ago = Math.floor((now2.getTime() - Date.parse(at)) / SPARK_DAY_MS);
    if (ago >= 0 && ago < SPARK_DAYS) out[SPARK_DAYS - 1 - ago]++;
  }
  return out;
}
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
function partOfIssues(body) {
  const out = [];
  for (const m of (body ?? "").matchAll(/\bpart\s+of\s+#(\d+)\b/gi)) {
    const n = Number(m[1]);
    if (!out.includes(n)) out.push(n);
  }
  return out;
}
function pickPulls(issue, pulls, now2) {
  const newest = (ps, at) => ps.reduce((a, p) => !a || at(p) > at(a) ? p : a, null);
  const open = newest(pulls.filter((p) => p.state === "open"), (p) => p.number);
  const merged = pulls.filter((p) => p.merged_at);
  const mergedAt = (p) => Date.parse(p.merged_at);
  const closing = newest(merged.filter((p) => linkedIssues(p.body).includes(issue) && now2.getTime() - mergedAt(p) <= MERGED_WITHIN_MS), mergedAt);
  return { open, closing, pr: open ?? closing ?? newest(merged, mergedAt) };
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
function unlabelSince(events, label) {
  let at = null;
  for (const e of events) if (e.event === "unlabeled" && e.label?.name === label && (!at || e.created_at > at)) at = e.created_at;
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
  // `gh pr merge --auto --squash` writes auto_squash_enabled; the drawer's Auto-merge step takes its time from it.
  auto_merge_enabled: () => "auto-merge enabled",
  auto_squash_enabled: () => "auto-merge enabled",
  auto_rebase_enabled: () => "auto-merge enabled",
  merged: () => "merged",
  closed: () => "closed",
  reopened: () => "reopened"
};
function toItem(input, now2) {
  const { repo, issue, pulls, rollup: roll } = input;
  const { open, closing: merged, pr: thePr } = pickPulls(issue.number, pulls, now2);
  if (issue.state === "closed" && !merged) return null;
  const reviewRun = open ? input.runs.find((r) => r.workflow === "Agent review" && (r.prs.includes(open.number) || r.title === open.title)) : void 0;
  const issueSince = (label) => labelSince(input.issueEvents, label) ?? issue.created_at;
  const prSince = (label) => labelSince(input.prEvents, label) ?? open.created_at;
  let stage;
  let since;
  if (merged) [stage, since] = ["merged", merged.merged_at];
  else if (open && has(open.labels, "needs-owner")) [stage, since] = ["owner", prSince("needs-owner")];
  else if (open && has(open.labels, "needs-session")) [stage, since] = ["session", prSince("needs-session")];
  else if (has(issue.labels, "ready-for-human")) [stage, since] = ["parked", issueSince("ready-for-human")];
  else if (open && open.auto_merge) [stage, since] = ["merging", open.updated_at];
  else if (open && has(open.labels, "agent-review")) [stage, since] = ["review", prSince("agent-review")];
  else if (open && reviewRun) [stage, since] = ["review", reviewRun.start];
  else if (open && !open.draft) [stage, since] = ["ready", lastEvent(input.prEvents, "ready_for_review") ?? open.created_at];
  else if (open) [stage, since] = ["checks", roll && (roll.checks === "green" || roll.checks === "red") && roll.at ? roll.at : open.created_at];
  else if (has(issue.labels, "agent-working")) [stage, since] = ["building", issueSince("agent-working")];
  else if (has(issue.labels, "ready-for-agent")) {
    const built = unlabelSince(input.issueEvents, "agent-working");
    const labelled = issueSince("ready-for-agent");
    [stage, since] = ["queued", built && built > labelled ? built : labelled];
  } else return null;
  const checks = open ? roll?.checks ?? "none" : null;
  const failing = open && roll ? roll.failing : [];
  const events = [
    ...input.issueEvents.filter((e) => TRAIL[e.event]).map((e) => ({ at: e.created_at, what: TRAIL[e.event](e) })),
    ...pulls.map((p) => ({ at: p.created_at, what: `opened pull request #${p.number}` })),
    // The merges of the pull requests other than the one shown; its own merge is in its events.
    ...pulls.filter((p) => p.merged_at && p !== thePr).map((p) => ({ at: p.merged_at, what: `#${p.number}: merged` })),
    ...input.prEvents.filter((e) => TRAIL[e.event] && e.event !== "closed").map((e) => ({ at: e.created_at, what: `#${thePr?.number}: ${TRAIL[e.event](e)}` }))
  ].sort((a, b) => a.at.localeCompare(b.at));
  const item = {
    id: `${repo}#${issue.number}`,
    project: repo.split("/").pop() ?? repo,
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
    stuck: null
  };
  const back = !input.issueEvents.some((e) => e.event === "unlabeled" && e.label?.name === "agent-working") ? null : pulls.some((p) => p.merged_at && !linkedIssues(p.body).includes(issue.number)) ? "partial" : "run";
  item.stuck = stuckOf(item, { rollupAt: roll?.at ?? null, prBody: open?.body ?? null, runs: input.runs, back, frozen: has(issue.labels, "promotion-frozen") }, now2);
  return item;
}
var SESSION_HELD = "Held for a session agent";
var SESSION_REASON = "its owner steps are .claude/ edits, for a session agent to apply";
function stuckOf(item, ctx, now2) {
  const nowMs = now2.getTime();
  const age = nowMs - Date.parse(item.since);
  const { repo, pr, issue } = item;
  if (ctx.frozen && item.stage !== "merged") {
    return { sev: "med", why: "Promotion frozen: a dev proof failed, so prod stays on its last promoted commit", fix: `gh issue view ${issue} --repo ${repo} --web` };
  }
  const onIt = (r) => r.workflow.startsWith("Agent") && (r.title === item.title || r.prs.some((n) => item.prs.includes(n)));
  if (item.stage === "queued" && item.blockedBy.length === 0 && age > STUCK_AFTER_MS.queued && !ctx.runs.some(onIt)) {
    const why = ctx.back ? `Back in the queue for ${dur(age)} after ${ctx.back === "partial" ? "a partial PR" : "an agent run"}` : `Queued ${dur(age)}; no runner has picked it up`;
    return { sev: "high", why, fix: `gh run list --repo ${repo} --workflow agent.yml --status queued` };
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
    const held = /Held for (the owner|a person, or a session agent with the owner's say-so): (.+?)\.(?: Read it|\s*$)/m.exec(ctx.prBody ?? "");
    return { sev: "med", why: held ? `Held for ${held[1]}: ${held[2]}` : "Held for a person, or a session agent with the owner's say-so", fix: `gh pr view ${pr} --repo ${repo} --web` };
  }
  if (item.stage === "session") {
    const held = /Held for a session agent: (.+?)\.(?: A session agent|\s*$)/m.exec(ctx.prBody ?? "");
    return { sev: "med", why: `${SESSION_HELD}: ${held ? held[1] : SESSION_REASON}`, fix: `gh pr view ${pr} --repo ${repo} --web` };
  }
  if (item.stage === "parked") {
    return { sev: "med", why: "Agent parked it: ready-for-human", fix: `gh issue view ${issue} --repo ${repo} --web` };
  }
  return null;
}

// history.ts
var import_node_fs = __toESM(require("node:fs"), 1);
var import_node_path = __toESM(require("node:path"), 1);

// runs.ts
var AGENT_JOB_NAMES = ["docs", "doctor", "fix", "implement", "resolve", "respond", "review", "upkeep"];
var CLAUDE_STEP = "claude-code-action";
var JOB_LABELS = {
  Agent: "build",
  "Agent review": "review",
  "Agent mention": "@claude reply",
  "Agent fix": "CI fix",
  "Agent docs pass": "docs pass",
  "Agent verify doctor": "verify doctor",
  "Agent architecture review": "architecture",
  "Agent update branch": "branch update"
};
var FAILED = /* @__PURE__ */ new Set(["failure", "timed_out", "cancelled", "startup_failure", "action_required"]);
function toStep(s, nowMs) {
  const state = s.status === "completed" ? s.conclusion && FAILED.has(s.conclusion) ? "failed" : s.conclusion === "skipped" || s.conclusion === "neutral" ? "skipped" : "done" : s.status === "in_progress" ? "working" : "waiting";
  const start = s.started_at ? Date.parse(s.started_at) : NaN;
  const end = s.completed_at ? Date.parse(s.completed_at) : state === "working" ? nowMs : NaN;
  return { name: s.name, state, durationMs: Number.isNaN(start) || Number.isNaN(end) ? null : Math.max(0, end - start) };
}
var USAGE_TITLE = "agent-usage";
function parseUsage(annotations) {
  const note = annotations.find((a) => a.title === USAGE_TITLE);
  if (!note?.message) return null;
  try {
    return toUsage(JSON.parse(note.message));
  } catch {
    return null;
  }
}
function toUsage(v) {
  if (!v || typeof v !== "object") return null;
  const u = v;
  const keys = ["turns", "costUsd", "input", "output", "durationMs"];
  if (!keys.every((k) => typeof u[k] === "number" && Number.isFinite(u[k]))) return null;
  return { turns: u.turns, costUsd: u.costUsd, input: u.input, output: u.output, durationMs: u.durationMs };
}
function isAgentWorkflowRun(run) {
  return (run.name ?? "").startsWith("Agent") && run.conclusion !== "skipped";
}
function jobLabel(workflowName) {
  return JOB_LABELS[workflowName] ?? (workflowName.replace(/^Agent\s*/, "").toLowerCase() || "agent");
}
function calledJobName(name) {
  return name.replace(/^[^/]* \/ /, "").replace(/ \(.*\)$/, "");
}
function isAgentJob(job) {
  if (job.conclusion === "skipped") return false;
  const steps = job.steps ?? [];
  if (steps.some((s) => s.name.includes(CLAUDE_STEP))) return true;
  return job.status !== "in_progress" && job.status !== "completed" && steps.length === 0 && AGENT_JOB_NAMES.includes(calledJobName(job.name));
}
function toAgentRuns(repo, run, jobs) {
  const project = repo.split("/").pop() ?? repo;
  const job = jobLabel(run.name ?? "");
  const base = { kind: "run", project, repo, job, title: run.display_title, pr: run.pull_requests?.[0]?.number ?? null };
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
      url: j.html_url ?? run.html_url,
      step: state === "working" ? (j.steps ?? []).find((st) => st.status === "in_progress")?.name ?? null : null,
      usage: null
    });
  }
  const anyStarted = jobs.some((j) => j.status === "in_progress" || j.status === "completed");
  if (out.length === 0 && run.status !== "completed" && !anyStarted) {
    out.push({ ...base, id: `${repo}#run${run.id}`, state: "waiting", conclusion: null, start: run.created_at, end: null, url: run.html_url, step: null, usage: null });
  }
  return out;
}

// history.ts
var KEEP_MS = 8 * 24 * 36e5;
function emptyHistory() {
  return { runs: [], jobs: {} };
}
function pruneHistory(h, now2) {
  const since = now2.getTime() - KEEP_MS;
  const runs = h.runs.filter((r) => r.end !== null && Date.parse(r.end) >= since);
  const jobs = {};
  for (const r of runs) if (h.jobs[r.id]) jobs[r.id] = h.jobs[r.id];
  return { runs, jobs };
}
function mergeHistory(h, runs, jobs, now2) {
  const byId = new Map(h.runs.map((r) => [r.id, r]));
  const merged = { ...h.jobs };
  for (const r of runs) {
    if (r.state !== "done" || r.end === null) continue;
    byId.set(r.id, r);
    if (jobs[r.id]) merged[r.id] = jobs[r.id];
  }
  const sorted = [...byId.values()].sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || a.id.localeCompare(b.id));
  return pruneHistory({ runs: sorted, jobs: merged }, now2);
}
function parseHistory(text) {
  try {
    const h = JSON.parse(text);
    if (!h || !Array.isArray(h.runs) || typeof h.jobs !== "object" || h.jobs === null || Array.isArray(h.jobs)) return emptyHistory();
    const runs = h.runs.filter(
      (r) => !!r && typeof r === "object" && r.kind === "run" && typeof r.id === "string" && typeof r.project === "string" && typeof r.start === "string" && typeof r.end === "string"
    ).map((r) => {
      if (r.usage === null || r.usage !== void 0 && toUsage(r.usage)) return r;
      const { usage: _drop, ...rest } = r;
      return rest;
    });
    const jobs = {};
    for (const [id, j] of Object.entries(h.jobs)) {
      const steps = j?.steps;
      if (j && typeof j === "object" && Array.isArray(steps) && steps.every((s) => !!s && typeof s === "object")) jobs[id] = j;
    }
    return { runs, jobs };
  } catch {
    return emptyHistory();
  }
}
function historyPath(platform, home2, env2) {
  if (platform === "darwin") return import_node_path.default.join(home2, "Library", "Caches", "pulse", "history.json");
  return import_node_path.default.join(env2.XDG_CACHE_HOME || import_node_path.default.join(home2, ".cache"), "pulse", "history.json");
}
var HistoryFile = class {
  constructor(file) {
    this.file = file;
  }
  file;
  load() {
    try {
      return parseHistory(import_node_fs.default.readFileSync(this.file, "utf8"));
    } catch {
      return emptyHistory();
    }
  }
  /** Writes a temporary file and renames it over the store, so a crash mid-write never leaves half a file. */
  save(h) {
    import_node_fs.default.mkdirSync(import_node_path.default.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    import_node_fs.default.writeFileSync(tmp, JSON.stringify(h));
    import_node_fs.default.renameSync(tmp, this.file);
  }
};

// holds.ts
var HOLDS_DAYS = 14;
var HOLD_HEADING_LINE = /^## 🙋 Needs (the owner|a person, or a session agent with the owner's say-so,) before merging\s*$/;
var isHoldComment = (body) => HOLD_HEADING_LINE.test(body.split("\n", 1)[0]);
var KIND_LABEL = {
  "staged-workflow": "a staged workflow to read",
  "held-path": "a held path",
  "owner-steps": "other owner steps",
  "one-way": "a one-way door",
  loosened: "a loosened check",
  review: "a review that did not finish or whose fixes were too large"
};
var NO_WHY = "no Why: line";
var STAGED_STEP = /^\s*([0-9]+[.)]|[-*])?\s*read the staged workflow in the diff, then merge\.?\s*$/i;
function classifyHold(body) {
  const lines = body.split("\n");
  const at = lines.findIndex((l) => /^Why:/.test(l));
  if (at < 0) return { kind: "other", reason: NO_WHY };
  const why = lines[at].replace(/^Why:\s*/, "").replace(/\s*\(Auto-merge turned back off\.\)\s*$/, "").replace(/\.\s*$/, "").trim();
  const kind = kindOf(why, lines.slice(at + 1).join("\n"));
  return { kind, reason: kind === "other" ? why || NO_WHY : KIND_LABEL[kind] };
}
function kindOf(why, steps) {
  if (/^the review skipped the code-review skill|^the review never started|Standards\/Spec sections|reviews could not be read|review's own fixes|own fixes changed .* lines/i.test(why)) return "review";
  if (/^it changes (?!the review's own rules|an agent workflow)/i.test(why)) return /staged-workflows\//.test(why) ? "staged-workflow" : "held-path";
  if (/staged workflow|staged-workflow|^it stages |an agent workflow|references a new secret|widens the workflow's permissions|permissions beyond the workflow's|adds a trigger that runs with secrets|uses an action not pinned/i.test(why)) return "staged-workflow";
  if (/^it carries needs-owner/i.test(why)) return "owner-steps";
  if (/^the pull request has steps for the owner/i.test(why)) {
    const other = steps.split("\n").filter((l) => /\w/.test(l) && !STAGED_STEP.test(l));
    return other.length ? "owner-steps" : "staged-workflow";
  }
  if (/one-way[- ]door|rewrites a migration|^its migration |^its Terraform plan (destroys|replaces) /i.test(why)) return "one-way";
  if (/threshold|test file|removes \d+ tests?\b|skips a test|assert less|the review's own rules/i.test(why)) return "loosened";
  if (/^it changes /i.test(why)) return "held-path";
  return "other";
}
var median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
function holdsOf(pulls, comments, now2) {
  const since = now2.getTime() - HOLDS_DAYS * 24 * 36e5;
  const opened = pulls.filter((p) => Date.parse(p.created_at) >= since);
  const firstHold = /* @__PURE__ */ new Map();
  for (const c of comments) {
    if (!isHoldComment(c.body)) continue;
    const had = firstHold.get(c.number);
    if (!had || Date.parse(c.created_at) < Date.parse(had.created_at)) firstHold.set(c.number, c);
  }
  const groups = /* @__PURE__ */ new Map();
  let held = 0;
  for (const p of opened) {
    const c = firstHold.get(p.number);
    if (!c) continue;
    held++;
    const { kind, reason } = classifyHold(c.body);
    const g = groups.get(reason) ?? { kind, reason, held: 0, waits: [] };
    g.held++;
    if (p.merged_at) g.waits.push((Date.parse(p.merged_at) - Date.parse(c.created_at)) / 36e5);
    groups.set(reason, g);
  }
  const reasons = [...groups.values()].map(({ kind, reason, held: held2, waits }) => {
    const m = median(waits);
    return { kind, reason, held: held2, merged: waits.length, medianWaitHours: m === null ? null : Math.round(m * 10) / 10 };
  }).sort((a, b) => b.held - a.held || a.reason.localeCompare(b.reason));
  return { days: HOLDS_DAYS, opened: opened.length, held, reasons };
}

// github.ts
var PIPELINE_LABELS = ["ready-for-agent", "agent-working", "ready-for-human"];
var API = "https://api.github.com";
var DAY = 24 * 36e5;
var REPO_RECHECK_MS = 15 * 6e4;
var ACTIVE_DAYS = 60;
var MAX_RUN_PAGES = 5;
var MAX_BACKFILL_PAGES = 20;
var BACKFILL_DAYS = 7;
var CLOSED_PER_PAGE = 50;
var MAX_CLOSED_PAGES = 4;
var PARALLEL = 4;
var PROD_DEPTH = 50;
var HOLDS_EVERY_MS = 36e5;
var MAX_HOLD_PAGES = 10;
async function mapLimit(xs, limit, fn) {
  const out = new Array(xs.length);
  let next = 0;
  let failed = null;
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
  if (failed) throw failed.reason;
  return out;
}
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
  async get(path4) {
    const url = path4.startsWith("http") ? path4 : API + path4;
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
    if (!res.ok) throw new Error(`GitHub ${res.status} for ${path4.replace(/\?.*/, "")}`);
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
  /** The ones of `repos` that are public: only those need an interaction limit. */
  publicRepos = [];
  reposCheckedAt = -Infinity;
  rules = /* @__PURE__ */ new Map();
  /** The repositories with promotion (agent-promote.yml), each with its default branch. */
  promoting = /* @__PURE__ */ new Map();
  prod = /* @__PURE__ */ new Map();
  holds = /* @__PURE__ */ new Map();
  holdsReadAt = /* @__PURE__ */ new Map();
  ownerChecks = /* @__PURE__ */ new Map();
  limits = [];
  limitsReadAt = -Infinity;
  doneJobs = /* @__PURE__ */ new Map();
  agentChecks = /* @__PURE__ */ new Map();
  merges = /* @__PURE__ */ new Map();
  /** Each agent run's job, by agent run id, from the latest read: its steps are the drawer's. */
  jobOf = /* @__PURE__ */ new Map();
  /** Each open pull request's check runs (the rollup's), by item id, from the latest pipeline read. */
  checksOf = /* @__PURE__ */ new Map();
  /** Each done agent run's usage, by agent run id, read once from its job's annotations and kept (with when the
   * run ended) until it is older than the history store keeps. */
  usageOf = /* @__PURE__ */ new Map();
  get repoCount() {
    return this.repos.length;
  }
  /** Each repository's auto-merge rule, from the latest repository check, and for one with promotion what prod runs,
   * from the latest `readProd`. */
  get repoRules() {
    return this.repos.map((repo) => {
      const prod = this.promoting.has(repo) ? this.prod.get(repo) : void 0;
      const holds = this.holds.get(repo);
      const ownerChecks = this.ownerChecks.get(repo);
      return { repo, rule: this.rules.get(repo) ?? "old", ...prod ? { prod } : {}, ...holds ? { holds } : {}, ...ownerChecks ? { ownerChecks } : {} };
    });
  }
  /** Takes the usage of done runs that already carry it (the history store's), so their annotations are not
   * read again. A run without a `usage` key (stored before pulse read usage) is read once more. */
  knowUsage(runs) {
    for (const r of runs) {
      if (r.state !== "done" || r.end === null || r.usage === void 0 || this.usageOf.has(r.id)) continue;
      this.usageOf.set(r.id, { usage: r.usage, endMs: Date.parse(r.end) });
    }
  }
  /** A done agent run's usage: its job's first `agent-usage` annotation, read once and kept, or null when it has
   * none. A failed read gives undefined and is not kept, so the next read tries again, and the history store saves
   * the run without a `usage` key, so a restart reads it again too; meanwhile the run shows as not reported. */
  async usage(repo, run, jobId) {
    const hit = this.usageOf.get(run.id);
    if (hit) return hit.usage;
    try {
      const res = await this.gh.get(`/repos/${repo}/check-runs/${jobId}/annotations?per_page=100`);
      const usage = parseUsage(res.body ?? []);
      this.usageOf.set(run.id, { usage, endMs: Date.parse(run.end ?? run.start) });
      return usage;
    } catch {
      return void 0;
    }
  }
  async listRepos(now2) {
    if (now2.getTime() - this.reposCheckedAt < REPO_RECHECK_MS) return this.repos;
    const res = await this.gh.get("/user/repos?affiliation=owner&sort=pushed&per_page=100");
    const since = now2.getTime() - ACTIVE_DAYS * DAY;
    const active = (res.body ?? []).filter((r) => !r.archived && r.pushed_at && Date.parse(r.pushed_at) >= since);
    const has2 = await mapLimit(active, PARALLEL, async (r) => (await this.gh.get(`/repos/${r.full_name}/contents/.github/workflows/agent.yml`)).status !== 404);
    const kept = active.filter((_, i) => has2[i]);
    const found = kept.map((r) => r.full_name);
    const passed = await mapLimit(kept, PARALLEL, async (r) => {
      const branch = encodeURIComponent(r.default_branch ?? "main");
      try {
        const res2 = await this.gh.get(`/repos/${r.full_name}/actions/workflows/agent-verify-doctor.yml/runs?branch=${branch}&status=success&event=workflow_dispatch&per_page=1`);
        return (res2.body?.total_count ?? 0) > 0;
      } catch {
        return void 0;
      }
    });
    const promotes = await mapLimit(kept, PARALLEL, async (r) => {
      try {
        return (await this.gh.get(`/repos/${r.full_name}/contents/.github/workflows/agent-promote.yml`)).status !== 404;
      } catch {
        return this.promoting.has(r.full_name);
      }
    });
    this.promoting = new Map(kept.filter((_, i) => promotes[i]).map((r) => [r.full_name, r.default_branch ?? "main"]));
    this.rules = new Map(found.map((repo, i) => [repo, passed[i] === void 0 ? this.rules.get(repo) ?? "old" : passed[i] ? "verification" : "old"]));
    this.repos = found;
    this.publicRepos = active.filter((r, i) => has2[i] && !r.private).map((r) => r.full_name);
    this.reposCheckedAt = now2.getTime();
    return found;
  }
  /** Each public agent-runner repository's interaction limit, read every 15 minutes (it changes in days). A
   * repository whose limit cannot be read (404: the account is not an admin of it) is left out. */
  async readLimits(now2) {
    await this.listRepos(now2);
    if (now2.getTime() - this.limitsReadAt < REPO_RECHECK_MS) return this.limits;
    const got = await mapLimit(this.publicRepos, PARALLEL, async (repo) => ({ repo, res: await this.gh.get(`/repos/${repo}/interaction-limits`) }));
    this.limits = got.filter((g) => g.res.status !== 404).map((g) => ({ repo: g.repo, limit: g.res.body ?? {} }));
    this.limitsReadAt = now2.getTime();
    return this.limits;
  }
  /** The last promoted commit of each repository with promotion: its default branch's commits, newest first, until
   * one whose newest `prod-promoted` status is success, at most `PROD_DEPTH`. Call after `listRepos`; a commit's
   * statuses rarely change, so most answers are 304s. A repository whose read fails keeps its last reading, the others
   * still update, and then it rejects with each failure's message (joined by `; `). */
  async readProd() {
    const repos = [...this.promoting];
    const got = await mapLimit(repos, PARALLEL, async ([repo, branch]) => {
      try {
        return await this.readProdOf(repo, branch);
      } catch (e) {
        return e instanceof Error ? e : new Error(String(e));
      }
    });
    const failed = got.filter((g) => g instanceof Error);
    this.prod = new Map(repos.flatMap(([repo], i) => {
      const g = got[i];
      if (!(g instanceof Error)) return [[repo, g]];
      const last = this.prod.get(repo);
      return last ? [[repo, last]] : [];
    }));
    if (failed.length) throw new Error(failed.map((e) => e.message).join("; "));
  }
  /** The holds line (holds.ts) of each repository not read in the last hour: its pull requests opened in the last 14
   * days and their comments since then. Call after `listRepos`; it only reads. A repository whose read fails keeps its
   * last line and is tried again an hour later, the others still update, and then it rejects with each failure's
   * message (joined by `; `). */
  async readHolds(now2) {
    const due = this.repos.filter((repo) => now2.getTime() - (this.holdsReadAt.get(repo) ?? -Infinity) >= HOLDS_EVERY_MS);
    for (const repo of due) this.holdsReadAt.set(repo, now2.getTime());
    const got = await mapLimit(due, PARALLEL, async (repo) => {
      try {
        return await this.readHoldsOf(repo, now2);
      } catch (e) {
        return e instanceof Error ? e : new Error(String(e));
      }
    });
    due.forEach((repo, i) => {
      const g = got[i];
      if (!(g instanceof Error)) this.holds.set(repo, g);
    });
    for (const repo of this.holds.keys()) if (!this.repos.includes(repo)) this.holds.delete(repo);
    const failed = got.filter((g) => g instanceof Error);
    if (failed.length) throw new Error(failed.map((e) => e.message).join("; "));
  }
  /** Each repository's pull requests labelled `owner-check`, open or merged, newest first: its newest 100 issues and
   * pull requests with the label. Call after `listRepos`; the answers rarely change, so most are 304s. A repository
   * whose read fails keeps its last list, the others still update, and then it rejects with each failure's message
   * (joined by `; `). */
  async readOwnerChecks() {
    const repos = [...this.repos];
    const got = await mapLimit(repos, PARALLEL, async (repo) => {
      try {
        const body = (await this.gh.get(`/repos/${repo}/issues?labels=owner-check&state=all&sort=created&direction=desc&per_page=100`)).body ?? [];
        return body.filter((i) => i.pull_request && (i.state === "open" || i.pull_request.merged_at)).map((i) => ({ number: i.number, title: i.title, url: i.html_url, merged: Boolean(i.pull_request.merged_at), created: i.created_at }));
      } catch (e) {
        return e instanceof Error ? e : new Error(String(e));
      }
    });
    this.ownerChecks = new Map(repos.flatMap((repo, i) => {
      const g = got[i];
      if (!(g instanceof Error)) return [[repo, g]];
      const last = this.ownerChecks.get(repo);
      return last ? [[repo, last]] : [];
    }));
    const failed = got.filter((g) => g instanceof Error);
    if (failed.length) throw new Error(failed.map((e) => e.message).join("; "));
  }
  async readHoldsOf(repo, now2) {
    const since = new Date(now2.getTime() - HOLDS_DAYS * DAY);
    const pulls = [];
    for (let page = 1; page <= MAX_HOLD_PAGES; page++) {
      const body = (await this.gh.get(`/repos/${repo}/pulls?state=all&sort=created&direction=desc&per_page=100&page=${page}`)).body ?? [];
      pulls.push(...body.map(({ number, created_at, merged_at }) => ({ number, created_at, merged_at })));
      if (body.length < 100 || Date.parse(body[body.length - 1].created_at) < since.getTime()) break;
    }
    const comments = [];
    for (let page = 1; page <= MAX_HOLD_PAGES; page++) {
      const body = (await this.gh.get(`/repos/${repo}/issues/comments?since=${since.toISOString()}&per_page=100&page=${page}`)).body ?? [];
      comments.push(...body.map((c) => ({ number: Number(c.issue_url.split("/").pop()), created_at: c.created_at, body: c.body ?? "" })));
      if (body.length < 100) return holdsOf(pulls, comments, now2);
    }
    throw new Error(`${repo}: more than ${MAX_HOLD_PAGES * 100} comments in ${HOLDS_DAYS} days, so its holds line would undercount`);
  }
  async readProdOf(repo, branch) {
    const commits = (await this.gh.get(`/repos/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=${PROD_DEPTH}`)).body ?? [];
    for (const [behind, c] of commits.entries()) {
      const statuses = (await this.gh.get(`/repos/${repo}/commits/${c.sha}/statuses?per_page=100`)).body ?? [];
      const newest = statuses.find((s) => s.context === "prod-promoted");
      if (newest?.state === "success") return { sha: c.sha, at: newest.updated_at, behind };
    }
    return { sha: null, at: null, behind: commits.length };
  }
  async readRepo(repo, now2, seen, jobOf) {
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
        const job = jobs.find((j) => a.id === `${repo}#job${j.id}`);
        if (job) jobOf.set(a.id, job);
        if (a.end !== null && Date.parse(a.end) < since) continue;
        if (job && a.state === "done") a.usage = await this.usage(repo, a, job.id);
        out.push(a);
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
    const checksOf = /* @__PURE__ */ new Map();
    for (const items of await mapLimit(this.repos, PARALLEL, (repo) => this.readRepoPipeline(repo, now2, checksOf))) out.push(...items);
    this.checksOf = checksOf;
    for (const repo of this.merges.keys()) if (!this.repos.includes(repo)) this.merges.delete(repo);
    return out;
  }
  /** When each issue a merged pull request closes was merged (its newest merge), over the last `SPARK_DAYS`, in every repository read
   * by `readPipeline`. */
  get mergedAt() {
    return [...this.merges.values()].flat();
  }
  /** The completed agent runs of the last 7 days in every repository, and their jobs: what the history store
   * is filled from when pulse starts. Reads up to `MAX_BACKFILL_PAGES` pages of runs per repository, and the
   * jobs of each completed Agent run. The client forgets these answers at its next sweep. A repository whose
   * reading fails adds nothing and is named in `failed`, with its error; the others are kept. */
  async backfill(now2) {
    const floor = new Date(now2.getTime() - BACKFILL_DAYS * DAY).toISOString().slice(0, 10);
    const since = now2.getTime() - BACKFILL_DAYS * DAY;
    const out = [];
    const jobsOf = {};
    const failed = [];
    for (const repo of await this.listRepos(now2)) {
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
  async backfillRepo(repo, floor, since) {
    const out = [];
    const jobsOf = {};
    const runs = [];
    for (let page = 1; page <= MAX_BACKFILL_PAGES; page++) {
      const res = await this.gh.get(
        `/repos/${repo}/actions/runs?status=completed&created=%3E%3D${floor}&per_page=100&page=${page}`
      );
      const got = res.body?.workflow_runs ?? [];
      runs.push(...got);
      if (got.length < 100) break;
    }
    for (const run of runs.filter((r) => r.status === "completed" && isAgentWorkflowRun(r))) {
      const jobs = this.doneJobs.get(run.id) ?? (await this.gh.get(`/repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`)).body?.jobs ?? [];
      for (const a of toAgentRuns(repo, run, jobs)) {
        if (a.state !== "done" || a.end === null || Date.parse(a.end) < since) continue;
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
  job(runId) {
    return this.jobOf.get(runId);
  }
  /** An agent run's job steps, as the last read found them. */
  steps(runId, now2) {
    return (this.jobOf.get(runId)?.steps ?? []).map((s) => toStep(s, now2.getTime()));
  }
  /** The check runs on an item's open pull request, as the last pipeline read found them. */
  checkRuns(itemId, now2) {
    return (this.checksOf.get(itemId) ?? []).map((r) => toStep(r, now2.getTime()));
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
  async readRepoPipeline(repo, now2, checksOf) {
    const issues = /* @__PURE__ */ new Map();
    for (const label of PIPELINE_LABELS) {
      const res = await this.gh.get(`/repos/${repo}/issues?state=open&labels=${label}&per_page=100`);
      for (const i of res.body ?? []) if (!i.pull_request) issues.set(i.number, i);
    }
    const open = (await this.gh.get(`/repos/${repo}/pulls?state=open&per_page=100`)).body ?? [];
    const closed = [];
    const reach = now2.getTime() - SPARK_DAYS * SPARK_DAY_MS;
    for (let page = 1; page <= MAX_CLOSED_PAGES; page++) {
      const more = page === 1 ? "" : `&page=${page}`;
      const got = (await this.gh.get(`/repos/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=${CLOSED_PER_PAGE}${more}`)).body ?? [];
      closed.push(...got);
      const oldest = got[got.length - 1];
      if (got.length < CLOSED_PER_PAGE || Date.parse(oldest.updated_at) < reach) break;
    }
    const mergeOf = /* @__PURE__ */ new Map();
    for (const p of closed) {
      if (!p.merged_at || Date.parse(p.merged_at) < reach) continue;
      for (const n of linkedIssues(p.body)) {
        const had = mergeOf.get(n);
        if (!had || Date.parse(had) < Date.parse(p.merged_at)) mergeOf.set(n, p.merged_at);
      }
    }
    this.merges.set(repo, [...mergeOf.values()]);
    const merged = closed.filter((p) => p.merged_at && now2.getTime() - Date.parse(p.merged_at) <= MERGED_WITHIN_MS);
    const pullsOf = /* @__PURE__ */ new Map();
    for (const p of [...merged, ...open]) {
      for (const n of /* @__PURE__ */ new Set([...linkedIssues(p.body), ...partOfIssues(p.body)])) pullsOf.set(n, [...pullsOf.get(n) ?? [], p]);
    }
    const missing = [...pullsOf.keys()].filter((n) => !issues.has(n));
    const found = await mapLimit(missing, PARALLEL, (n) => this.issue(repo, n));
    missing.forEach((n, k) => {
      const i = found[k];
      if (i && !i.pull_request) issues.set(n, i);
    });
    const agent = this.agentChecks.get(repo) ?? { suites: /* @__PURE__ */ new Set(), jobs: /* @__PURE__ */ new Set(), live: [] };
    const isAgent = (r) => agent.jobs.has(r.id) || (r.check_suite ? agent.suites.has(r.check_suite.id) : false);
    const sorted = [...issues.values()].filter((i) => i.state !== "closed" || pickPulls(i.number, pullsOf.get(i.number) ?? [], now2).closing).sort((a, b) => a.number - b.number);
    const items = await mapLimit(sorted, PARALLEL, async (issue) => {
      const pulls = pullsOf.get(issue.number) ?? [];
      const { pr } = pickPulls(issue.number, pulls, now2);
      const issueEvents = (await this.gh.get(`/repos/${repo}/issues/${issue.number}/events?per_page=100`)).body ?? [];
      const prEvents = pr ? (await this.gh.get(`/repos/${repo}/issues/${pr.number}/events?per_page=100`)).body ?? [] : [];
      let roll = null;
      if (pr && pr.state === "open") {
        const res = await this.gh.get(`/repos/${repo}/commits/${pr.head.sha}/check-runs?per_page=100`);
        roll = rollup(res.body?.check_runs ?? [], isAgent);
        checksOf.set(`${repo}#${issue.number}`, (res.body?.check_runs ?? []).filter((r) => !isAgent(r)));
      }
      const blockedBy = await this.blockers(repo, issue);
      return toItem({ repo, issue, issueEvents, pulls, prEvents, rollup: roll, blockedBy, runs: agent.live }, now2);
    });
    return items.filter((i) => i !== null);
  }
  async read(now2) {
    const rechecked = now2.getTime() - this.reposCheckedAt >= REPO_RECHECK_MS;
    const repos = await this.listRepos(now2);
    const all = [];
    const seen = /* @__PURE__ */ new Set();
    const jobOf = /* @__PURE__ */ new Map();
    for (const runs of await mapLimit(repos, PARALLEL, (repo) => this.readRepo(repo, now2, seen, jobOf))) all.push(...runs);
    this.jobOf = jobOf;
    for (const id of this.doneJobs.keys()) if (!seen.has(id)) this.doneJobs.delete(id);
    for (const [id, u] of this.usageOf) if (u.endMs < now2.getTime() - KEEP_MS) this.usageOf.delete(id);
    if (rechecked) this.gh.sweep();
    return all;
  }
};

// detail.ts
var ISSUE_RUNS = 5;
function itemOfRun(items, run) {
  return items.find((i) => i.repo === run.repo && (run.pr !== null ? i.prs.includes(run.pr) : i.title === run.title)) ?? null;
}
function itemDetail(state, id, src) {
  const item = state.items.find((i) => i.id === id);
  if (item) {
    const runs = state.runs.filter((r) => itemOfRun(state.items, r) === item).sort((a, b) => Date.parse(b.start) - Date.parse(a.start)).slice(0, ISSUE_RUNS);
    return { kind: "issue", item, checkRuns: item.pr === null ? [] : src.checkRuns(id), runs };
  }
  const run = state.runs.find((r) => r.id === id);
  if (run) return { kind: "run", run, steps: src.steps(id), item: itemOfRun(state.items, run) };
  const session = state.sessions.find((s) => s.id === id);
  if (session) return { kind: "session", session, detail: src.session(id) };
  return null;
}

// lockdown.ts
var WARN_DAYS = 30;
var DAY2 = 24 * 36e5;
var RENEW_USER = "gh api -X PUT user/interaction-limits -f limit=collaborators_only -f expiry=six_months";
var renewRepo = (repo) => `gh api -X PUT repos/${repo}/interaction-limits -f limit=collaborators_only -f expiry=six_months`;
var renewOrg = (repo) => `gh api -X PUT orgs/${repo.split("/")[0]}/interaction-limits -f limit=collaborators_only -f expiry=six_months`;
function lockdownWarnings(limits, now2) {
  const out = [];
  const account = /* @__PURE__ */ new Map();
  for (const { repo, limit } of limits) {
    if (!limit.limit || !limit.expires_at) {
      out.push(`${repo} has no interaction limit, so anyone can comment on its issues: ${renewRepo(repo)}`);
      continue;
    }
    const left = Date.parse(limit.expires_at) - now2.getTime();
    if (left >= WARN_DAYS * DAY2) continue;
    if (limit.origin === "user") {
      account.set(limit.expires_at, [...account.get(limit.expires_at) ?? [], repo]);
      continue;
    }
    if (limit.origin === "organization") {
      out.push(`${repo.split("/")[0]}'s organization-wide interaction limit (${repo}) ${lapses(limit.expires_at, left)}. Renew it: ${renewOrg(repo)}`);
      continue;
    }
    out.push(`${repo}'s interaction limit ${lapses(limit.expires_at, left)}. Renew it: ${renewRepo(repo)}`);
  }
  for (const [at, repos] of account) {
    out.push(`your account's interaction limit (${repos.join(", ")}) ${lapses(at, Date.parse(at) - now2.getTime())}. Renew it: ${RENEW_USER}`);
  }
  return out;
}
function lapses(at, leftMs) {
  const day = at.slice(0, 10);
  if (leftMs <= 0) return `lapsed on ${day}`;
  const days = Math.ceil(leftMs / DAY2);
  return `lapses in ${days} day${days === 1 ? "" : "s"}, on ${day}`;
}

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
    add(r.project, { id: r.id, kind: "run", label: r.job, title: r.title, state: r.state, failed: r.conclusion === "failure" || r.conclusion === "timed_out", start: r.start, end: r.end });
  }
  for (const s of sessions) {
    for (const [i, seg] of s.segments.entries()) {
      const last = i === s.segments.length - 1;
      add(s.project, {
        id: s.id,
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
var HISTORY_DAYS = 7;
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
  pipelineRead = false;
  sessionsRead = false;
  firstPipeline;
  /** Settles once, when the first pipeline read has finished (or failed): `main.ts` logs how long the first reading took.
   * The pipeline is not read while the agent runs cannot be, so while GitHub fails from the start this stays pending,
   * and the page shows the `github:` error with "Reading the pipeline…", never "All moving". */
  firstRead = new Promise((resolve) => this.firstPipeline = resolve);
  lastGithub = -Infinity;
  githubBusy = false;
  history = null;
  backfilled = false;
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
    if (!this.history) {
      try {
        this.history = this.sources.history?.load() ?? emptyHistory();
      } catch {
        this.history = emptyHistory();
      }
      this.sources.github?.source.knowUsage(this.history.runs);
    }
    const gh = this.sources.github;
    if (!gh) {
      this.githubRead = true;
      this.pipelineRead = true;
      this.firstPipeline();
      return;
    }
    if (this.githubBusy || now2.getTime() - this.lastGithub < GITHUB_EVERY_MS) return;
    this.lastGithub = now2.getTime();
    this.githubBusy = true;
    let runsRead = false;
    try {
      this.runs = await gh.source.read(now2);
      this.errors.delete("github");
      runsRead = true;
      const jobs = {};
      for (const r of this.runs) {
        const j = gh.source.job(r.id);
        if (j && r.state === "done") jobs[r.id] = j;
      }
      this.remember(this.runs, jobs, now2);
    } catch (e) {
      this.errors.set("github", e instanceof Error ? e.message : String(e));
    }
    if (runsRead) {
      try {
        const warnings = lockdownWarnings(await gh.source.readLimits(now2), now2);
        if (warnings.length) this.errors.set("lockdown", warnings.join(" \xB7 "));
        else this.errors.delete("lockdown");
      } catch (e) {
        this.errors.set("lockdown", e instanceof Error ? e.message : String(e));
      }
    }
    this.githubRead = true;
    try {
      if (runsRead && now2.getTime() - this.lastPipeline >= PIPELINE_EVERY_MS) {
        this.lastPipeline = now2.getTime();
        try {
          this.items = await gh.source.readPipeline(now2);
          this.errors.delete("pipeline");
        } catch (e) {
          this.errors.set("pipeline", e instanceof Error ? e.message : String(e));
        }
        this.pipelineRead = true;
        this.firstPipeline();
        try {
          await gh.source.readProd();
          this.errors.delete("promotion");
        } catch (e) {
          this.errors.set("promotion", e instanceof Error ? e.message : String(e));
        }
        try {
          await gh.source.readHolds(now2);
          this.errors.delete("holds");
        } catch (e) {
          this.errors.set("holds", e instanceof Error ? e.message : String(e));
        }
        try {
          await gh.source.readOwnerChecks();
          this.errors.delete("owner checks");
        } catch (e) {
          this.errors.set("owner checks", e instanceof Error ? e.message : String(e));
        }
      }
    } finally {
      this.githubBusy = false;
    }
    if (!this.backfilled && !this.errors.has("github")) {
      this.backfilled = true;
      this.githubBusy = true;
      try {
        const back = await gh.source.backfill(now2);
        this.remember(back.runs, back.jobs, now2);
        if (back.failed.length) this.errors.set("history", back.failed.join("; "));
        else this.errors.delete("history");
      } catch (e) {
        this.errors.set("history", e instanceof Error ? e.message : String(e));
      } finally {
        this.githubBusy = false;
      }
    }
  }
  /** Merges completed runs into the history store and writes it when it gained or lost a run. */
  remember(runs, jobs, now2) {
    const before = this.history ?? emptyHistory();
    const after = mergeHistory(before, runs, jobs, now2);
    this.history = after;
    const changed = after.runs.length !== before.runs.length || after.runs.some((r, i) => r.id !== before.runs[i].id || r.end !== before.runs[i].end || JSON.stringify(r.usage) !== JSON.stringify(before.runs[i].usage));
    if (!changed || !this.sources.history) return;
    try {
      this.sources.history.save(after);
      this.errors.delete("history store");
    } catch (e) {
      this.errors.set("history store", e instanceof Error ? e.message : String(e));
    }
  }
  /** The live runs, and the stored runs of the last 7 days the live read no longer has. */
  allRuns(now2) {
    const since = now2.getTime() - HISTORY_DAYS * 24 * 36e5;
    const live = new Set(this.runs.map((r) => r.id));
    const old = (this.history?.runs ?? []).filter((r) => !live.has(r.id) && r.end !== null && Date.parse(r.end) >= since);
    return [...old, ...this.runs].map((r) => r.usage === void 0 ? { ...r, usage: null } : r);
  }
  /** The drawer's detail for an id in the current reading, or null when it is not in it. */
  detail(id, now2) {
    const gh = this.sources.github?.source;
    return itemDetail(this.state(now2), id, {
      checkRuns: (itemId) => gh?.checkRuns(itemId, now2) ?? [],
      steps: (runId) => {
        const job = gh?.job(runId) ?? this.history?.jobs[runId];
        return (job?.steps ?? []).map((s) => toStep(s, now2.getTime()));
      },
      session: (sid) => this.sources.sessions.detail(sid)
    });
  }
  state(now2) {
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
        runs: this.allRuns(now2),
        sessions: this.sessions,
        items: this.items,
        merged7d: mergedPerDay(gh?.source.mergedAt ?? [], now2)
      },
      now2
    );
  }
};

// sessions.ts
var import_node_fs3 = __toESM(require("node:fs"), 1);
var import_node_path2 = __toESM(require("node:path"), 1);

// transcripts.ts
var import_node_fs2 = __toESM(require("node:fs"), 1);
var FIRST_READ_MAX = 16 * 1024 * 1024;
var TOOL_ARG_MAX = 120;
var TEXT_MAX = 300;
var ACTIVITY_BYTES = 256 * 1024;
var ACTIVITY_ENTRIES = 12;
function formatTool(name, input) {
  let o = input;
  if (typeof o === "string") {
    try {
      o = JSON.parse(o);
    } catch {
      o = { command: o };
    }
  }
  const r = o ?? {};
  const raw = r.file_path ?? r.command ?? r.cmd ?? r.description;
  const arg = Array.isArray(raw) ? raw.join(" ") : typeof raw === "string" ? raw : "";
  return arg ? `${name} \xB7 ${arg.slice(0, TOOL_ARG_MAX)}` : name;
}
function parse(line) {
  try {
    const o = JSON.parse(line);
    return o && typeof o === "object" ? o : null;
  } catch {
    return null;
  }
}
var textOf = (c) => typeof c === "string" ? c : "";
function entriesOf(line) {
  const o = parse(line);
  if (!o) return [];
  const out = [];
  const say2 = (who, text) => {
    const t = text.trim();
    if (t) out.push({ who, text: t.slice(0, TEXT_MAX) });
  };
  if ((o.type === "user" || o.type === "assistant") && o.message && !o.isMeta) {
    const c = o.message.content;
    if (typeof c === "string") say2(o.type, c);
    else if (Array.isArray(c)) {
      for (const b of c) {
        if (b?.type === "text") say2(o.type, textOf(b.text));
        else if (b?.type === "tool_use") out.push({ who: "tool", text: formatTool(String(b.name), b.input) });
      }
    }
  } else if (o.type === "response_item" && o.payload) {
    const p = o.payload;
    if (p.type === "message" && (p.role === "user" || p.role === "assistant") && Array.isArray(p.content)) {
      for (const b of p.content) {
        const t = textOf(b?.text);
        if ((b?.type === "input_text" || b?.type === "output_text") && !t.trimStart().startsWith("<")) say2(p.role, t);
      }
    } else if (p.type === "function_call" || p.type === "custom_tool_call" || p.type === "local_shell_call") {
      out.push({ who: "tool", text: formatTool(String(p.name ?? "shell"), p.arguments ?? p.action ?? p.input) });
    }
  }
  return out;
}
var num = (v) => typeof v === "number" && Number.isFinite(v) ? v : 0;
function scanUsage(line, facts) {
  if (!/"type":"(?:assistant|response_item|event_msg|turn_context)"/.test(line)) return;
  const o = parse(line);
  if (!o) return;
  const usage = () => facts.usage ??= { turns: 0, tokensIn: 0, tokensOut: 0, context: 0, model: facts.model };
  const model = (name) => {
    facts.model = name;
    if (facts.usage) facts.usage.model = name;
  };
  if (o.type === "assistant" && o.message) {
    const m = o.message;
    if (typeof m.model === "string" && !m.model.startsWith("<")) {
      usage();
      model(m.model);
    }
    if (m.usage) {
      const u = usage();
      const tin = num(m.usage.input_tokens) + num(m.usage.cache_read_input_tokens) + num(m.usage.cache_creation_input_tokens);
      const tout = num(m.usage.output_tokens);
      const id = typeof m.id === "string" ? m.id : "";
      const prev = facts.counted;
      if (id && prev && prev.id === id) {
        u.tokensIn += tin - prev.tokensIn;
        u.tokensOut += tout - prev.tokensOut;
      } else {
        u.turns++;
        u.tokensIn += tin;
        u.tokensOut += tout;
      }
      u.context = tin;
      facts.counted = { id, tokensIn: tin, tokensOut: tout };
    }
  } else if (o.type === "event_msg" && o.payload?.type === "token_count" && o.payload.info) {
    const total = o.payload.info.total_token_usage ?? {};
    const last = o.payload.info.last_token_usage ?? {};
    const u = usage();
    u.turns++;
    u.tokensIn = num(total.input_tokens);
    u.tokensOut = num(total.output_tokens);
    u.context = num(last.input_tokens);
  } else if (o.type === "turn_context" && typeof o.payload?.model === "string") {
    model(o.payload.model);
  }
  for (const e of entriesOf(line)) {
    if (e.who === "tool") facts.lastTool = e.text;
    else if (e.who === "assistant") facts.lastText = e.text;
  }
}
function latestActivity(file, maxBytes = ACTIVITY_BYTES, count = ACTIVITY_ENTRIES) {
  const size = import_node_fs2.default.statSync(file).size;
  const from = Math.max(0, size - maxBytes - 1);
  const buf = Buffer.alloc(size - from);
  const fd = import_node_fs2.default.openSync(file, "r");
  try {
    import_node_fs2.default.readSync(fd, buf, 0, buf.length, from);
  } finally {
    import_node_fs2.default.closeSync(fd);
  }
  const lines = buf.toString("utf8").split("\n");
  if (from > 0) lines.shift();
  return lines.flatMap(entriesOf).slice(-count);
}
function emptyFacts() {
  return { timestamps: [], cwd: null, customTitle: null, aiTitle: null, usage: null, lastTool: null, lastText: null, model: null, counted: null };
}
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
    scanUsage(line, facts);
  }
}
var TranscriptTail = class {
  /** @param firstReadMax how far from the end a first read starts; FIRST_READ_MAX unless a test needs less. */
  constructor(path4, firstReadMax = FIRST_READ_MAX) {
    this.path = path4;
    this.firstReadMax = firstReadMax;
  }
  path;
  firstReadMax;
  offset = -1;
  /** The bytes after the last newline: a line still being written. Kept as bytes, so a character split
   * across two reads is decoded whole. */
  rest = Buffer.alloc(0);
  facts = emptyFacts();
  /** Reads what was appended and returns the complete lines it held. */
  read() {
    const size = import_node_fs2.default.statSync(this.path).size;
    let dropFirst = false;
    if (this.offset < 0 || size < this.offset) {
      if (this.offset >= 0) this.reset();
      this.offset = Math.max(0, size - this.firstReadMax);
      dropFirst = this.offset > 0;
    }
    if (size === this.offset) return [];
    const fd = import_node_fs2.default.openSync(this.path, "r");
    const buf = Buffer.alloc(size - this.offset);
    try {
      import_node_fs2.default.readSync(fd, buf, 0, buf.length, this.offset);
    } finally {
      import_node_fs2.default.closeSync(fd);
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
    Object.assign(this.facts, emptyFacts());
  }
};

// sessions.ts
var DAY3 = 24 * 36e5;
var WORKING_MS = 9e4;
var IDLE_MS = 30 * 6e4;
var GAP_MS = 10 * 6e4;
var MIN_BAR_MS = 6e4;
var SESSION_DAYS = 7;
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
  return import_node_path2.default.basename(cwd) || cwd;
}
function mtime(p) {
  try {
    return import_node_fs3.default.statSync(p).mtimeMs;
  } catch {
    return -Infinity;
  }
}
function list(dir) {
  try {
    return import_node_fs3.default.readdirSync(dir).map((f) => import_node_path2.default.join(dir, f));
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
    const since = nowMs - SESSION_DAYS * DAY3;
    const out = [];
    for (const proj of list(import_node_path2.default.join(this.paths.claudeDir, "projects"))) {
      for (const f of list(proj)) if (f.endsWith(".jsonl") && mtime(f) >= since) out.push({ file: f, kind: "claude" });
    }
    for (let back = 0; back <= SESSION_DAYS; back++) {
      const day = import_node_path2.default.join(this.paths.codexDir, "sessions", ...ymd(new Date(nowMs - back * DAY3)));
      for (const f of list(day)) if (f.endsWith(".jsonl") && mtime(f) >= since) out.push({ file: f, kind: "codex" });
    }
    return out;
  }
  read(now2) {
    const nowMs = now2.getTime();
    const since = nowMs - SESSION_DAYS * DAY3;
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
      const id = import_node_path2.default.basename(file, ".jsonl");
      const subDir = import_node_path2.default.join(import_node_path2.default.dirname(file), id, "subagents");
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
        segments: splitSegments(f.timestamps),
        lastTool: f.lastTool,
        lastText: f.lastText
      });
    }
    for (const k of this.tails.keys()) if (!seen.has(k)) this.tails.delete(k);
    return out;
  }
  /** The usage summed while reading and the transcript's latest activity, for a session the last `read` found. */
  detail(id) {
    for (const [file, tail] of this.tails) {
      if (import_node_path2.default.basename(file, ".jsonl") !== id) continue;
      let activity = [];
      try {
        activity = latestActivity(file);
      } catch {
      }
      return { transcript: import_node_path2.default.basename(file), usage: tail.facts.usage, activity };
    }
    return null;
  }
};

// sample.ts
var PROJECTS = ["acorn", "birch-app", "cedar-api", "driftwood"];
var JOBS = ["build", "review", "@claude reply", "verify doctor", "docs pass"];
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
function sampleUsage(i, start, end) {
  if (i % 7 === 3) return null;
  const durationMs = end - start;
  const turns = 12 + i * 17 % 48;
  return { turns, costUsd: Math.round(turns * (2.1 + i % 5 * 0.6)) / 100, input: turns * (14e3 + i % 3 * 5e3), output: turns * (420 + i % 4 * 90), durationMs };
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
      url: `https://github.com/example/${project}/actions`,
      pr: null,
      step: null,
      usage: sampleUsage(i, start, end)
    });
  }
  runs.push(
    { kind: "run", id: "sample#w1", project: "acorn", repo: "example/acorn", job: "build", title: "Add CSV export to reports", state: "working", conclusion: null, start: iso(nowMs - 11 * min), end: null, url: "https://github.com/example/acorn/actions", pr: null, step: "Run anthropics/claude-code-action@v1", usage: null },
    { kind: "run", id: "sample#w2", project: "cedar-api", job: "review", repo: "example/cedar-api", title: "Paginate the audit log", state: "working", conclusion: null, start: iso(nowMs - 3 * min), end: null, url: "https://github.com/example/cedar-api/actions", pr: 61, step: "Gate: pull request ready for review", usage: null },
    { kind: "run", id: "sample#q1", project: "birch-app", repo: "example/birch-app", job: "build", title: "Dark mode for settings", state: "waiting", conclusion: null, start: iso(nowMs - 292 * min), end: null, url: "https://github.com/example/birch-app/actions", pr: null, step: null, usage: null }
  );
  const rh = rng(seed + 1);
  const older = [];
  for (let i = 0; i < 90; i++) {
    const project = PROJECTS[Math.floor(rh() * PROJECTS.length)];
    const start = nowMs - Math.floor(24 * 60 + 60 + rh() * 6 * 24 * 60) * min;
    const end = start + Math.floor(4 + rh() * 40) * min;
    older.push({
      kind: "run",
      id: `sample#h${i}`,
      project,
      repo: `example/${project}`,
      job: JOBS[Math.floor(rh() * JOBS.length)],
      title: TITLES[Math.floor(rh() * TITLES.length)],
      state: "done",
      conclusion: rh() < 0.12 ? "failure" : "success",
      start: iso(start),
      end: iso(end),
      url: `https://github.com/example/${project}/actions`,
      pr: null,
      step: null,
      usage: sampleUsage(i, start, end)
    });
  }
  const session = (kind, id, project, title, lastAgo, subagents, spans, tx) => {
    const ts = [];
    for (const [a, b] of spans) for (let t = a; t >= b; t -= 2) ts.push(nowMs - t * min);
    const state = lastAgo * min <= 9e4 ? "working" : lastAgo <= 30 ? "idle" : "ended";
    const lastTool = [...tx].reverse().find((e) => e.who === "tool")?.text ?? null;
    const lastText = [...tx].reverse().find((e) => e.who === "assistant")?.text ?? null;
    return { kind, id, project, cwd: `/home/owner/code/${project}`, title, state, lastWrite: iso(nowMs - lastAgo * min), subagents, segments: splitSegments(ts), lastTool, lastText };
  };
  const sessions = [
    session("claude", "s1", "acorn", "Plan the reports export", 1, 2, [[600, 540], [90, 1]], TX.s1),
    session("claude", "s2", "driftwood", "Grill the sync design", 7, 0, [[180, 120], [40, 7]], TX.s2),
    session("codex", "s3", "cedar-api", "Codex session", 0, 0, [[25, 0]], TX.s3),
    session("claude", "s4", "birch-app", "Triage the backlog", 400, 0, [[700, 400]], TX.s4),
    session("claude", "s5", "driftwood", "Refactor the sync queue", 3 * 1440, 0, [[4 * 1440 + 200, 4 * 1440], [3 * 1440 + 90, 3 * 1440]], []),
    session("codex", "s6", "acorn", "Codex session", 5 * 1440, 0, [[5 * 1440 + 120, 5 * 1440]], [])
  ];
  const items = sampleItems(now2, runs);
  const merged7d = [3, 5, 2, 6, 4, 7, items.filter((i) => i.stage === "merged").length];
  const prods = [{ sha: "3f9c2e1a7b", at: new Date(now2.getTime() - 95 * 6e4).toISOString(), behind: 2 }, { sha: null, at: null, behind: 50 }];
  const holds = [
    { days: 14, opened: 20, held: 9, reasons: [
      { kind: "staged-workflow", reason: "a staged workflow to read", held: 4, merged: 4, medianWaitHours: 26.5 },
      { kind: "held-path", reason: "a held path", held: 3, merged: 2, medianWaitHours: 3.2 },
      { kind: "review", reason: "a review that did not finish or whose fixes were too large", held: 1, merged: 1, medianWaitHours: 0.8 },
      { kind: "other", reason: "iOS change not verified on a simulator", held: 1, merged: 0, medianWaitHours: null }
    ] },
    { days: 14, opened: 6, held: 0, reasons: [] },
    { days: 14, opened: 3, held: 1, reasons: [{ kind: "owner-steps", reason: "other owner steps", held: 1, merged: 0, medianWaitHours: null }] },
    { days: 14, opened: 0, held: 0, reasons: [] }
  ];
  const hoursAgo = (h) => new Date(now2.getTime() - h * 36e5).toISOString();
  const ownerChecks = [
    [
      { number: 41, title: "Pair the thermometer over Bluetooth", url: "https://github.com/owner/acorn/pull/41", merged: false, created: hoursAgo(3) },
      { number: 37, title: "Sign in with the new Apple ID flow", url: "https://github.com/owner/acorn/pull/37", merged: true, created: hoursAgo(30) }
    ],
    [],
    [{ number: 12, title: "Tune the dashboard colours", url: "https://github.com/owner/cedar-api/pull/12", merged: true, created: hoursAgo(50) }],
    []
  ];
  const repos = PROJECTS.map((p, i) => ({ repo: `owner/${p}`, rule: i % 2 ? "old" : "verification", ...prods[i] ? { prod: prods[i] } : {}, holds: holds[i], ownerChecks: ownerChecks[i] }));
  return makeState({ sample: true, ready: true, pipelineReady: true, repoCount: PROJECTS.length, repos, rateRemaining: 4987, errors: [], runs: [...older, ...runs], sessions, items, merged7d }, now2);
}
function sampleBeforePipeline(now2, seed = 4313) {
  return { ...sampleState(now2, seed), pipelineReady: false, items: [] };
}
var say = (who, text) => ({ who, text });
var TX = {
  s1: [
    say("user", "Plan the reports export: CSV first, PDF later."),
    say("assistant", "Two subagents: one maps every export path, one reads the report query layer."),
    say("tool", "Agent \xB7 Explore: find every export path"),
    say("tool", "Agent \xB7 Explore: read src/reports/query.ts"),
    say("tool", "Read \xB7 /home/owner/code/acorn/src/reports/index.ts"),
    say("assistant", "Export lives in three places today. Proposing one `exportReport(format)` seam.")
  ],
  s2: [
    say("user", "Grill me on the sync design."),
    say("assistant", "First: when the same record changes offline on two devices, which side wins?"),
    say("user", "Last write wins, mostly."),
    say("tool", "Read \xB7 /home/owner/code/driftwood/docs/sync.md"),
    say("assistant", "Which side wins a conflict on `notes`: the server or the device?")
  ],
  s3: [
    say("user", "Tighten the audit log index; queries over 30 days are slow."),
    say("assistant", "Checking the query plan for the audit list endpoint."),
    say("tool", 'shell \xB7 psql -c "EXPLAIN ANALYZE SELECT * FROM audit_events WHERE org_id = 1"'),
    say("assistant", "Seq scan on audit_events. Adding a composite index on (org_id, created_at)."),
    say("tool", "shell \xB7 npm test -- audit")
  ],
  s4: [say("user", "Triage the backlog."), say("assistant", "Labelled 6 issues ready-for-agent and 2 ready-for-human.")]
};
var SESSION_USAGE = {
  s1: { turns: 84, tokensIn: 642e4, tokensOut: 61e3, context: 142e3, model: "opus" },
  s2: { turns: 37, tokensIn: 191e4, tokensOut: 22400, context: 88e3, model: "sonnet" },
  s3: { turns: 12, tokensIn: 31e4, tokensOut: 9800, context: 41e3, model: "gpt-5-codex" },
  s4: null
};
var RUN_STEPS = ["Set up job", "Checkout", "Gate: issue ready, nothing blocking", "Mint App token", "Run anthropics/claude-code-action@v1", "Open draft PR", "Post summary", "Complete job"];
function sampleSteps(run, nowMs) {
  if (run.state === "waiting") return [];
  const span = (run.end ? Date.parse(run.end) : nowMs) - Date.parse(run.start);
  const at = 4;
  const failed = run.conclusion === "failure";
  return RUN_STEPS.map((name, i) => {
    const state = i < at ? "done" : i === at ? run.state === "working" ? "working" : failed ? "failed" : "done" : run.state === "working" ? "waiting" : failed ? "skipped" : "done";
    return { name, state, durationMs: state === "waiting" || state === "skipped" ? null : Math.round((i === at ? 0.75 : 0.035) * span) };
  });
}
function sampleChecks(item) {
  const names = ["lint", "typecheck", "test (node 20)", "test (node 22)", "e2e"];
  return names.map((name, i) => {
    const state = item.failing.includes(name) ? "failed" : item.checks === "pending" && i >= 3 ? "working" : "done";
    return { name, state, durationMs: (1 + i) * 6e4 };
  });
}
function sampleDetail(now2, id, seed = 4313) {
  const state = sampleState(now2, seed);
  return itemDetail(state, id, {
    checkRuns: (itemId) => {
      const item = state.items.find((i) => i.id === itemId);
      return item && item.checks !== null ? sampleChecks(item) : [];
    },
    steps: (runId) => {
      const run = state.runs.find((r) => r.id === runId);
      return run ? sampleSteps(run, now2.getTime()) : [];
    },
    session: (sid) => sid in TX ? { transcript: `${sid}.jsonl`, usage: SESSION_USAGE[sid], activity: TX[sid] } : null
  });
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
    session: "labelled needs-session",
    parked: "labelled ready-for-human",
    merged: "merged"
  };
  const I = (project, issue, title, stage, ago, o = {}) => {
    const repo = `example/${project}`;
    const since = iso(nowMs - ago);
    const partOf = o.partOf ?? [];
    const pr = o.pr ?? partOf[partOf.length - 1] ?? null;
    const open = o.pr !== void 0 && stage !== "merged";
    const checks = open ? o.checks ?? "pending" : null;
    const events = [{ at: iso(nowMs - ago - 40 * min - partOf.length * 2 * hr), what: "labelled ready-for-agent" }];
    partOf.forEach((n, i) => {
      const at = nowMs - ago - (partOf.length - i) * 2 * hr;
      events.push({ at: iso(at), what: `opened pull request #${n}` }, { at: iso(at + hr), what: `#${n}: merged` });
    });
    if (partOf.length && stage === "queued") events.push({ at: since, what: "unlabelled agent-working" });
    if (stage !== "queued") events.push({ at: since, what: ENTERED[stage] });
    const item = {
      id: `${repo}#${issue}`,
      project,
      repo,
      issue,
      title,
      pr,
      prs: [...partOf, ...o.pr === void 0 ? [] : [o.pr]],
      stage,
      since,
      blockedBy: o.blockedBy ?? [],
      checks,
      failing: o.failing ?? [],
      events,
      stuck: null
    };
    const prBody = !o.held ? null : stage === "session" ? `Held for a session agent: ${o.held}. A session agent applies the .claude/ steps, then merges it.` : `Held for a person, or a session agent with the owner's say-so: ${o.held}. Read it, then merge it.`;
    const back = stage === "queued" && partOf.length ? "partial" : null;
    item.stuck = stuckOf(item, { rollupAt: checks === "red" || checks === "green" ? since : null, prBody, runs: live, back, frozen: false }, now2);
    return item;
  };
  return [
    I("acorn", 44, "Add CSV export to reports", "building", 11 * min),
    I("acorn", 42, "Speed up the search index", "building", 2 * hr),
    I("acorn", 39, "Retry webhook on 502", "checks", 2 * hr + 10 * min, { pr: 52, checks: "green" }),
    I("acorn", 37, "Paginate the reports list", "review", 9 * min, { pr: 50, checks: "green" }),
    I("acorn", 33, "Bulk invite users", "review", 25 * min, { pr: 46, partOf: [43], checks: "green" }),
    I("acorn", 31, "Audit trail for exports", "queued", 55 * min, { partOf: [45] }),
    I("acorn", 36, "Fix timezone in charts", "merged", 3 * hr, { pr: 49 }),
    I("acorn", 35, "Cache the dashboard query", "merged", 9 * hr, { pr: 47 }),
    I("birch-app", 18, "Dark mode for settings", "queued", 4 * hr + 52 * min),
    I("birch-app", 21, "Offline cache for feed", "queued", 6 * min, { blockedBy: [18] }),
    I("birch-app", 15, "Upgrade Expo SDK", "owner", hr + 35 * min, { pr: 30, checks: "green", held: "changes .github/workflows/ci.yml and eas.json" }),
    I("birch-app", 14, "Haptics on pull-to-refresh", "merged", 14 * hr, { pr: 28 }),
    I("cedar-api", 27, "Paginate the audit log", "review", 3 * min, { pr: 61, checks: "green" }),
    I("cedar-api", 26, "Format on save hook", "session", 50 * min, { pr: 60, checks: "green", held: "its owner steps are .claude/ edits, for a session agent to apply" }),
    I("cedar-api", 25, "Rate-limit the export endpoint", "checks", hr + 20 * min, { pr: 58, checks: "red", failing: ["test (node 20)"] }),
    I("cedar-api", 24, "Structured logs for jobs", "merging", 5 * min, { pr: 57, checks: "pending" }),
    I("cedar-api", 22, "Drop the legacy v1 routes", "merged", hr, { pr: 55 }),
    I("cedar-api", 21, "Fix CORS on preview deploys", "merged", 6 * hr, { pr: 54 }),
    I("driftwood", 11, "Fix flaky sync test", "ready", 40 * min, { pr: 14, checks: "green" }),
    I("driftwood", 12, "Export notes as Markdown", "queued", 50 * min),
    I("driftwood", 9, "Sync conflict resolution", "parked", 40 * min),
    I("driftwood", 8, "Import from CSV", "merged", 20 * hr, { pr: 12 })
  ];
}

// server.ts
var import_node_http = __toESM(require("node:http"), 1);

// page.ts
function renderBody(state, nowMs, view) {
  const C = { run: "#338ced", claude: "#e76624", codex: "#00a888", critical: "#dc3c3d", ink: "#efefef", ink2: "#9c9c9c", surface: "#191919" };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const dur2 = (ms) => {
    const m = Math.max(0, Math.round(ms / 6e4));
    return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
  };
  const hhmm = (iso) => new Date(iso).toTimeString().slice(0, 5);
  const ago = (iso) => nowMs - Date.parse(iso);
  const commits = (n) => n === 1 ? "commit" : "commits";
  const sample = state.sample ? ' <span class="sample">SAMPLE DATA</span>' : "";
  const header = `<header><h1>pulse${sample}</h1><span>${esc(state.repoCount)} repos</span><span>updated ${esc(hhmm(state.updatedAt))}</span><span>GitHub API calls left: ${state.rateRemaining === null ? "\u2013" : esc(state.rateRemaining)}</span></header>` + (state.errors.length ? `<p class="errors">${esc(state.errors.join(" \xB7 "))}</p>` : "");
  if (!state.ready) return `${header}<p class="loading">Reading GitHub and this machine's sessions\u2026</p>`;
  const runsWorking = state.runs.filter((r) => r.state === "working");
  const runsWaiting = state.runs.filter((r) => r.state === "waiting");
  const sessWorking = state.sessions.filter((s) => s.state === "working");
  const sessIdle = state.sessions.filter((s) => s.state === "idle");
  const subs = state.sessions.reduce((n, s) => n + s.subagents, 0);
  const items = state.items;
  const waitsOnSession = (i) => i.stage === "session" && !!i.stuck?.why.startsWith("Held for a session agent");
  const from = nowMs - 24 * 36e5;
  const ended = state.runs.filter((r) => r.state === "done" && r.end !== null && Date.parse(r.end) >= from);
  const finished = ended.length;
  const spend = ended.reduce((n, r) => n + (r.usage ? r.usage.costUsd : 0), 0);
  const unreported = ended.filter((r) => !r.usage).length;
  const itemOf = (r) => items.find((i) => i.repo === r.repo && (r.pr !== null ? i.prs.includes(r.pr) : i.title === r.title));
  const stuck = items.filter((i) => i.stuck && !waitsOnSession(i)).sort((a, b) => a.stuck.sev === b.stuck.sev ? Date.parse(a.since) - Date.parse(b.since) : a.stuck.sev === "high" ? -1 : 1);
  const high = stuck.filter((i) => i.stuck.sev === "high").length;
  const inFlight = items.filter((i) => i.stage !== "merged");
  const mergedNow = items.filter((i) => i.stage === "merged").length;
  const runnerMs = state.runs.filter((r) => r.state !== "waiting").reduce((n, r) => n + Math.max(0, (r.end ? Date.parse(r.end) : nowMs) - Math.max(Date.parse(r.start), from)), 0);
  const days = state.merged7d.length ? state.merged7d : [0];
  const top = Math.max(1, ...days);
  const spark = `<svg class="spark" width="${days.length * 17}" height="22" role="img" aria-label="Merged per day over the last ${days.length} days: ${esc(days.join(", "))}">` + days.map((v, i) => {
    const h = Math.max(1, Math.round(v / top * 22));
    return `<rect x="${i * 17}" y="${22 - h}" width="12" height="${h}" rx="1" fill="${i === days.length - 1 ? C.ink : "#444"}"/>`;
  }).join("") + `</svg>`;
  const hero = `<section id="hero">` + // Before the first pipeline read no verdict: an empty pipeline is not "All moving".
  (!state.pipelineReady ? `<div class="verdict"><b>\u2013</b><span>Reading the pipeline\u2026</span></div>` : stuck.length ? `<div class="verdict bad"><b>${stuck.length} stuck</b><span>${high} blocked on nothing but a nudge \xB7 ${stuck.length - high} need your decision</span></div>` : `<div class="verdict good"><b>All moving</b><span>Nothing waiting on you</span></div>`) + `<div class="stat"><b>${runsWorking.length + sessWorking.length}</b><span>working now</span><small>${runsWorking.length} agent runs \xB7 ${sessWorking.length} sessions (+${subs} subagents)</small></div><div class="stat"><b>${inFlight.length}</b><span>issues in flight</span><small>${items.filter((i) => i.stage === "queued").length} queued \xB7 ${inFlight.filter((i) => i.pr !== null).length} in PR</small></div><div class="stat"><b>${mergedNow}</b><span>merged in 24 h</span>${spark}</div><div class="stat"><b>${(runnerMs / 36e5).toFixed(1)}h</b><span>runner time in 24 h</span><small>${finished} agent runs finished \xB7 ${runsWaiting.length} waiting</small><small class="spend">$${esc(spend.toFixed(2))} agent spend${unreported ? ` (${unreported} ${unreported === 1 ? "run" : "runs"} not reported)` : ""}</small></div></section>`;
  const reading = '<p class="quiet">Reading the pipeline\u2026</p>';
  const needs = !state.pipelineReady ? `<section id="needs"><h2>Needs you</h2>${reading}</section>` : `<section id="needs"><h2>Needs you <span class="count">${stuck.length}</span></h2>` + (stuck.length ? stuck.map(
    (i) => `<div class="row" data-open="${esc(i.id)}"><i class="sev ${esc(i.stuck.sev)}"></i><div><div class="proj">${esc(i.project)}</div><div class="what">#${esc(i.issue)}${i.pr === null ? "" : ` \xB7 PR #${esc(i.pr)}`}</div></div><div><div class="why">${esc(i.stuck.why)}</div><div class="what">${esc(i.title)}</div></div><div class="cmd"><code>${esc(i.stuck.fix)}</code><button type="button" data-copy="${esc(i.stuck.fix)}">Copy</button></div></div>`
  ).join("") : '<p class="allclear">Nothing is stuck.</p>') + `</section>`;
  const COLS = [
    ["queued", "Queued", ["queued"]],
    ["building", "Building", ["building"]],
    ["checks", "PR checks", ["checks"]],
    ["review", "Review", ["review", "ready"]],
    ["you", "Needs you", ["owner", "parked"]],
    ["session", "Session agent", ["session"]],
    ["merging", "Merging", ["merging"]],
    ["merged", "Merged 24h", ["merged"]]
  ];
  const working = runsWorking.map(itemOf);
  const chip = (i) => {
    const cls = [
      i.stuck && !waitsOnSession(i) ? i.stuck.sev === "high" ? "stuck" : "warn" : "",
      i.stage === "merged" ? "done" : "",
      i.blockedBy.length ? "blocked" : "",
      working.includes(i) ? "live" : ""
    ].filter(Boolean);
    const age = dur2(nowMs - Date.parse(i.since));
    const tip = `#${i.issue} ${i.title}` + (i.pr === null ? "" : `
PR #${i.pr}`) + (i.blockedBy.length ? `
blocked by ${i.blockedBy.map((n) => `#${n}`).join(", ")}` : "") + (i.stage === "merged" ? `
merged ${age} ago` : `
in stage ${age}`) + (i.stuck ? `
${waitsOnSession(i) ? "" : "\u26A0 "}${i.stuck.why}` : "");
    return `<span class="chip${cls.map((c) => ` ${c}`).join("")}" data-open="${esc(i.id)}" data-tip="${esc(tip)}"><b>#${esc(i.issue)}</b><span>${esc(age)}</span></span>`;
  };
  const projects = [...new Set(items.map((i) => i.project))].sort();
  let cells = `<div class="colh"></div>` + COLS.map(([k, label, stages]) => `<div class="colh${k === "you" ? " you" : ""}"><span>${label}</span><b>${items.filter((i) => stages.includes(i.stage)).length}</b></div>`).join("");
  for (const p of projects) {
    cells += `<div class="rowh">${esc(p)}</div>`;
    for (const [, , stages] of COLS) {
      const here = items.filter((i) => i.project === p && stages.includes(i.stage)).sort((a, b) => Date.parse(a.since) - Date.parse(b.since));
      cells += `<div class="cell">${here.map(chip).join("")}</div>`;
    }
  }
  const pipeline = `<section id="pipeline"><h2>Pipeline <small>ready-for-agent \u2192 run \u2192 draft PR \u2192 agent-review \u2192 merge</small></h2>` + (!state.pipelineReady ? reading : items.length ? `<div class="grid">${cells}</div>` : '<p class="quiet">Nothing in the pipeline.</p>') + `</section>`;
  const order = { working: 0, waiting: 1, idle: 2 };
  const cards = [
    ...state.runs.filter((r) => r.state !== "done").map((r) => {
      const it = itemOf(r);
      const pr = r.pr ?? it?.pr ?? null;
      const job = r.job + (it ? ` \xB7 #${it.issue}` : "") + (pr === null ? "" : ` \xB7 PR #${pr}`);
      const line = r.state === "waiting" ? "Queued: no runner has picked it up" : r.step ?? "";
      return { id: r.id, kind: "run", state: r.state, start: r.start, project: r.project, job, title: r.title, line };
    }),
    ...state.sessions.filter((s) => s.state !== "ended").map((s) => ({
      id: s.id,
      kind: s.kind,
      state: s.state,
      start: s.state === "idle" ? s.lastWrite : s.segments[s.segments.length - 1]?.start ?? s.lastWrite,
      project: s.project,
      job: (s.kind === "codex" ? "Codex session" : "Claude session") + (s.subagents ? ` \xB7 ${s.subagents} subagent${s.subagents === 1 ? "" : "s"}` : ""),
      // A Codex session has no title of its own: show its folder, and say "Codex session" only on the job line.
      title: s.kind === "codex" && s.title === "Codex session" ? (s.cwd ?? "").split("/").filter(Boolean).pop() ?? s.project : s.title,
      line: s.state === "working" ? s.lastTool ?? "" : s.lastText ? `Waiting on you: ${s.lastText.slice(0, 80)}` : ""
    }))
  ].sort((a, b) => order[a.state] - order[b.state] || Date.parse(a.start) - Date.parse(b.start));
  const card = (c) => {
    const late = c.state === "waiting" && ago(c.start) > 30 * 6e4;
    return `<div class="card ${esc(c.state)}" style="border-left-color:${C[c.kind]}" data-open="${esc(c.id)}"><span class="project">${esc(c.project)}</span><span class="job">${esc(c.job)}</span><span class="state${late ? " late" : ""}">${esc(c.state)} ${esc(dur2(ago(c.start)))}</span><span class="title">${esc(c.title)}</span>` + (c.line ? `<span class="rightnow">${esc(c.line)}</span>` : "") + `</div>`;
  };
  const now2 = `<section id="now"><h2>Now <small>${runsWaiting.length} agent runs waiting \xB7 ${sessIdle.length} sessions idle (waiting on you)</small></h2>` + (cards.length ? `<div class="cards">${cards.map(card).join("")}</div>` : '<p class="quiet">Nothing working or waiting.</p>') + `</section>`;
  const ZOOMS = { "1h": 36e5, "6h": 6 * 36e5, "24h": 24 * 36e5, "7d": 7 * 24 * 36e5 };
  const zoom = view && ZOOMS[view.zoom] ? view.zoom : "24h";
  const KINDS = [["run", "Agent runs"], ["claude", "Claude"], ["codex", "Codex"]];
  const kindsOff = (view?.kindsOff ?? []).filter((k) => KINDS.some(([kk]) => kk === k));
  const kindsOn = KINDS.filter(([k]) => !kindsOff.includes(k)).map(([k]) => k);
  const shownKinds = kindsOn.length ? kindsOn : KINDS.map(([k]) => k);
  const allProjects = [...new Set(state.lanes.map((l) => l.project))].sort();
  const projOn = allProjects.filter((p) => !(view?.projectsOff ?? []).includes(p));
  const shownProjects = projOn.length ? projOn : allProjects;
  const tFrom = nowMs - ZOOMS[zoom];
  const W = 1400;
  const LABEL = 170;
  const ROW = 18;
  const BAR = 14;
  const x = (t) => LABEL + (Math.min(Math.max(t, tFrom), nowMs) - tFrom) / (nowMs - tFrom) * (W - LABEL);
  const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const at = (t) => zoom === "7d" ? `${DAYS[new Date(t).getDay()]} ${new Date(t).getDate()} ${hhmm(t)}` : hhmm(t);
  const lanes = state.lanes.filter((l) => shownProjects.includes(l.project)).map((l) => {
    const inView = l.bars.filter((b) => shownKinds.includes(b.kind) && (b.end ? Date.parse(b.end) : nowMs) > tFrom && Date.parse(b.start) < nowMs).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    const rowEnds = [];
    const bars = inView.map((b) => {
      const s = Math.max(Date.parse(b.start), tFrom);
      const e = b.end ? Date.parse(b.end) : nowMs;
      let row = rowEnds.findIndex((end) => end <= s);
      if (row < 0) row = rowEnds.push(e) - 1;
      else rowEnds[row] = e;
      return { ...b, row };
    });
    const worked = inView.filter((b) => b.state !== "waiting").reduce((n, b) => n + Math.max(0, Math.min(b.end ? Date.parse(b.end) : nowMs, nowMs) - Math.max(Date.parse(b.start), tFrom)), 0);
    const runs = new Set(inView.filter((b) => b.kind === "run").map((b) => b.id)).size;
    const sessions = new Set(inView.filter((b) => b.kind !== "run").map((b) => b.id)).size;
    return { project: l.project, rows: Math.max(1, rowEnds.length), bars, worked, runs, sessions };
  }).filter((l) => l.bars.length).sort((a, b) => b.worked - a.worked || a.project.localeCompare(b.project));
  const ticks = [];
  const tk = new Date(tFrom);
  tk.setSeconds(0, 0);
  if (zoom === "7d") tk.setHours(0, 0, 0, 0);
  else if (zoom === "1h") tk.setMinutes(Math.floor(tk.getMinutes() / 10) * 10);
  else tk.setMinutes(0);
  const step = () => zoom === "7d" ? tk.setDate(tk.getDate() + 1) : zoom === "1h" ? tk.setMinutes(tk.getMinutes() + 10) : tk.setHours(tk.getHours() + (zoom === "24h" ? 3 : 1));
  if (zoom === "24h") while (tk.getHours() % 3) tk.setHours(tk.getHours() + 1);
  for (; tk.getTime() < nowMs; step()) {
    const t = tk.getTime();
    if (t < tFrom) continue;
    ticks.push({ t, label: zoom === "7d" ? `${DAYS[tk.getDay()]} ${tk.getDate()}` : hhmm(t) });
  }
  const TOP = 22;
  let y = TOP;
  let svg = "";
  for (const [i, lane] of lanes.entries()) {
    const height = lane.rows * ROW;
    if (i % 2) svg += `<rect class="band" x="0" y="${y - 3}" width="${W}" height="${Math.max(height, 30) + 6}" fill="#ffffff" opacity="0.03"/>`;
    svg += `<text class="lane-label" data-solo="${esc(lane.project)}" x="0" y="${y + 12}" fill="${C.ink}" font-size="12" font-weight="600">${esc(lane.project)}</text><text class="lane-count" x="0" y="${y + 26}" fill="${C.ink2}" font-size="10">${lane.runs} runs \xB7 ${lane.sessions} sessions</text>`;
    for (const b of lane.bars) {
      const s = Date.parse(b.start);
      const e = b.end ? Date.parse(b.end) : nowMs;
      const x1 = x(s);
      const w = Math.max(2, x(e) - x1);
      const tip = `${lane.project} \xB7 ${b.label}
${b.title}
${at(s)}\u2013${b.end ? at(e) : "now"}
${dur2(e - s)}
${b.state}` + (b.failed ? "\n\u2715 failed" : "") + "\nclick for details";
      const fill = C[b.kind];
      const look = b.failed ? ` stroke="${C.critical}" stroke-width="2"` : b.state === "waiting" ? ` fill-opacity="0.3" stroke="${fill}" stroke-dasharray="3 2"` : b.state === "working" ? ` stroke="${C.ink}" stroke-width="1"` : "";
      const by = y + b.row * ROW + 2;
      svg += `<rect class="bar ${esc(b.kind)}${b.failed ? " failed" : ""}" data-open="${esc(b.id)}" data-tip="${esc(tip)}" x="${x1.toFixed(1)}" y="${by}" width="${w.toFixed(1)}" height="${BAR}" rx="2" fill="${fill}"${look}/>`;
      if (b.failed && w >= 10) svg += `<text class="x" x="${(x1 + w / 2).toFixed(1)}" y="${by + 11}" text-anchor="middle" fill="${C.ink}" font-size="10" pointer-events="none">\u2715</text>`;
    }
    y += Math.max(height, 30) + 6;
  }
  let grid = "";
  for (const { t, label } of ticks) {
    grid += `<line x1="${x(t).toFixed(1)}" x2="${x(t).toFixed(1)}" y1="14" y2="${y}" stroke="#2a2a2a"/>`;
    if (W - x(t) >= 46) grid += `<text class="tick" x="${(x(t) + 2).toFixed(1)}" y="10" fill="${C.ink2}" font-size="10">${esc(label)}</text>`;
  }
  svg = grid + svg + `<line x1="${W}" x2="${W}" y1="14" y2="${y}" stroke="${C.ink}" stroke-dasharray="4 3"/><text class="now" x="${W}" y="10" text-anchor="end" fill="${C.ink}" font-size="10">now</text>`;
  const on = (b) => b ? " on" : "";
  const controls = `<div class="controls"><span class="seg">` + Object.keys(ZOOMS).map((z) => `<button type="button" class="btn${on(z === zoom)}" data-zoom="${z}">${z}</button>`).join("") + `</span><span class="chips">` + KINDS.map(([k, name]) => `<button type="button" class="btn fchip${on(shownKinds.includes(k))}" data-kind="${k}"><i style="background:${C[k]}"></i>${name}</button>`).join("") + `</span><span class="chips">` + allProjects.map((p) => `<button type="button" class="btn fchip${on(shownProjects.includes(p))}" data-proj="${esc(p)}">${esc(p)}</button>`).join("") + `</span><ul class="legend"><li><i class="sw working"></i>working</li><li><i class="sw waiting"></i>waiting</li><li><i class="sw failed"></i>failed</li></ul></div>`;
  const span = zoom === "7d" ? "7 days" : zoom === "1h" ? "hour" : zoom.replace("h", " hours");
  const chart = `<section id="day"><h2>Timeline</h2>${controls}` + (lanes.length ? `<svg viewBox="0 0 ${W + 2} ${y}" width="100%" role="img" aria-label="Activity by project over the last ${span}">${svg}</svg>` : `<p class="quiet">No activity in the last ${span}.</p>`) + `</section>`;
  const repos = state.repos;
  const repoRows = repos.length ? `<section id="repos"><h2>Repositories <small>what lets agent-review turn on auto-merge</small></h2><ul>` + repos.map((r) => `<li data-rule="${esc(r.rule)}"><b>${esc(r.repo)}</b> ` + (r.rule === "verification" ? "follows Verification setup (its verify skill\u2019s Doctor)" : "old rule (AGENT_AUTOMERGE)") + // What prod runs, for a repository with promotion (agent-promote.yml): its last promoted commit.
  (!r.prod ? "" : ` \xB7 <span class="prod">` + (r.prod.sha === null ? `prod runs none of the newest ${esc(r.prod.behind)} ${commits(r.prod.behind)}` : `prod runs <code>${esc(r.prod.sha.slice(0, 7))}</code>, promoted ${esc(dur2(ago(r.prod.at)))} ago, ${esc(r.prod.behind)} ${commits(r.prod.behind)} behind`) + `</span>`) + // The holds line (#182): the share of its pull requests a hold stopped; the reasons in its tooltip.
  (!r.holds ? "" : ` \xB7 <span class="holds" data-tip="${esc(
    r.holds.reasons.length ? r.holds.reasons.map((h) => `${h.reason}: ${h.held} held, ` + (h.medianWaitHours === null ? "none merged yet" : `median ${dur2(h.medianWaitHours * 36e5)} to merge (${h.merged} merged)`)).join("\n") : "nothing held"
  )}">` + (r.holds.opened ? `held ${esc(r.holds.held)} of ${esc(r.holds.opened)} pull ${r.holds.opened === 1 ? "request" : "requests"} in ${esc(r.holds.days)} days (${esc(Math.round(100 * r.holds.held / r.holds.opened))}%)` : `no pull requests in ${esc(r.holds.days)} days`) + `</span>`) + // Its pull requests labelled owner-check, open or merged, newest first: a check only the owner can do.
  (!r.ownerChecks?.length ? "" : ` \xB7 <span class="owner-checks">owner checks: ` + r.ownerChecks.map((c) => `<a target="_blank" rel="noopener" href="${esc(c.url)}" data-tip="${esc(c.title)}">#${esc(c.number)}</a> ${c.merged ? "merged" : "open"}`).join(", ") + `</span>`) + `</li>`).join("") + `</ul></section>` : "";
  return header + hero + needs + pipeline + now2 + chart + repoRows;
}
function wire(win) {
  const doc = win.document;
  doc.addEventListener("click", (e) => {
    const b = e.target?.closest?.("[data-copy]");
    if (!b) return;
    e.stopPropagation();
    win.navigator.clipboard.writeText(b.dataset.copy ?? "").then(() => {
      b.textContent = "Copied";
      win.setTimeout(() => b.textContent = "Copy", 1e3);
    });
  });
  doc.addEventListener("mousemove", (e) => {
    const tip = doc.getElementById("tip");
    if (!tip) return;
    const el = e.target?.closest?.("[data-tip]");
    if (!el) {
      tip.hidden = true;
      return;
    }
    tip.textContent = el.dataset.tip ?? "";
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    tip.style.left = `${Math.min(e.clientX + 14, win.innerWidth - r.width - 8)}px`;
    tip.style.top = `${Math.min(e.clientY + 14, win.innerHeight - r.height - 8)}px`;
  });
}
function nextView(view, control, projects) {
  const v = { zoom: view?.zoom ?? "24h", kindsOff: [...view?.kindsOff ?? []], projectsOff: [...view?.projectsOff ?? []] };
  const toggle = (off, all, k) => {
    if (off.includes(k)) return off.filter((o) => o !== k);
    return all.filter((a) => a !== k && !off.includes(a)).length ? [...off, k] : off;
  };
  if (control.zoom && ["1h", "6h", "24h", "7d"].includes(control.zoom)) v.zoom = control.zoom;
  if (control.kind) v.kindsOff = toggle(v.kindsOff, ["run", "claude", "codex"], control.kind);
  if (control.proj) v.projectsOff = toggle(v.projectsOff, projects, control.proj);
  if (control.solo) {
    const alone = projects.filter((p) => !v.projectsOff.includes(p));
    v.projectsOff = alone.length === 1 && alone[0] === control.solo ? [] : projects.filter((p) => p !== control.solo);
  }
  return v;
}
function wireTimeline(win, next, projects, repaint) {
  const KEY = "pulse.timeline";
  const read = () => {
    try {
      const v = JSON.parse(win.localStorage.getItem(KEY) ?? "null");
      const strings = (a) => Array.isArray(a) && a.every((s) => typeof s === "string");
      return v && typeof v === "object" && typeof v.zoom === "string" && strings(v.kindsOff) && strings(v.projectsOff) ? v : null;
    } catch {
      return null;
    }
  };
  win.document.addEventListener("click", (e) => {
    const t = e.target;
    const el = t?.closest?.("[data-zoom],[data-kind],[data-proj],[data-solo]");
    if (!el) return;
    try {
      win.localStorage.setItem(KEY, JSON.stringify(next(read(), { ...el.dataset }, projects())));
    } catch {
    }
    repaint();
  });
  return read;
}
function renderDrawer(id, d, nowMs) {
  const C = { run: "#338ced", claude: "#e76624", codex: "#00a888" };
  const esc = (s2) => String(s2).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const dur2 = (ms) => {
    const m = Math.max(0, Math.round(ms / 6e4));
    return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
  };
  const secs = (ms) => ms === null ? "" : ms < 6e4 ? `${Math.round(ms / 1e3)}s` : dur2(ms);
  const hhmm = (iso) => new Date(iso).toTimeString().slice(0, 5);
  const k = (n) => n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n);
  const gh = (repo, path4) => `https://github.com/${repo}/${path4}`;
  const ext = (href, label2) => `<a class="btn" target="_blank" rel="noopener" href="${esc(href)}">${esc(label2)} \u2197</a>`;
  const close = `<button type="button" class="btn close" data-close>Esc \u2715</button>`;
  const head = (kind, color, title) => `${close}<div class="kind"><i style="background:${color}"></i>${esc(kind)}</div><h3>${esc(title)}</h3>`;
  const ICON = { done: "\u2713", failed: "\u2715", working: "\u25CF", waiting: "\u25CB", skipped: "\u25CB" };
  const steps = (list2) => `<ul class="steps">${list2.map((s2) => `<li class="${esc(s2.state)}"><span class="icon" data-tip="${esc(s2.state)}">${ICON[s2.state] ?? "\u25CB"}</span><span class="name">${esc(s2.name)}</span><span class="dim">${esc(secs(s2.durationMs))}</span></li>`).join("")}</ul>`;
  if (!d) return `${close}<h3>Not in the current reading</h3><p class="dim">${esc(id)} is not in what pulse read last: it may have finished or left the window.</p>`;
  const waitsOnSession = (i) => i.stage === "session" && !!i.stuck?.why.startsWith("Held for a session agent");
  const trail = (it) => {
    const held = it.stuck && it.stage === "owner" ? it.stuck.why.replace(/^Held for (the owner|a person, or a session agent with the owner's say-so):?\s*/, "") : "";
    const labels = [
      "Labelled <code>ready-for-agent</code>",
      "Agent run builds it",
      it.pr === null ? "Draft PR \xB7 checks" : `Draft PR #${esc(it.pr)} \xB7 checks ${esc(it.checks ?? "done")}`,
      "<code>agent-review</code> reviews",
      it.stage === "owner" ? `Held for you${held ? `: ${esc(held)}` : ""}` : it.stage === "session" ? esc(waitsOnSession(it) ? it.stuck.why : "Held for a session agent") : it.stage === "parked" ? "Parked: <code>ready-for-human</code>" : "Auto-merge",
      "Merged"
    ];
    const AT = { queued: 0, building: 1, checks: 2, ready: 3, review: 3, merging: 4, owner: 4, session: 4, parked: it.pr === null ? 1 : 4, merged: 5 };
    const at = AT[it.stage] ?? 0;
    const MARK = ["labelled ready-for-agent", "labelled agent-working", "opened pull request", "labelled agent-review", "auto-merge", "merged"];
    const when = (i) => [...it.events].reverse().find((e) => e.what.includes(MARK[i]))?.at;
    const nowCls = it.stage === "merged" ? "done" : it.stuck && !waitsOnSession(it) ? it.stuck.sev === "high" ? "bad" : "warn" : "now";
    return `<ol class="trail">${labels.map((l, i) => {
      const t = i < at ? when(i) : void 0;
      const cls = i < at ? "done" : i === at ? nowCls : "todo";
      const time = i < at ? t ? hhmm(t) : "" : i === at ? it.stage === "merged" ? hhmm(it.since) : `for ${dur2(nowMs - Date.parse(it.since))}` : "";
      return `<li class="${cls}">${l}${time ? `<span class="t">${esc(time)}</span>` : ""}</li>`;
    }).join("")}</ol>`;
  };
  const runState = (r) => r.state === "done" ? r.conclusion === "failure" || r.conclusion === "timed_out" ? "failed" : "done" : r.state;
  if (d.kind === "issue") {
    const it = d.item;
    const alert = it.stuck ? `<div class="alert ${esc(it.stuck.sev)}"><b>${waitsOnSession(it) ? "Waits on a session agent" : it.stuck.sev === "high" ? "Stuck" : "Needs you"}</b> \xB7 ${esc(it.stuck.why)}<div class="cmd"><code>${esc(it.stuck.fix)}</code><button type="button" data-copy="${esc(it.stuck.fix)}">Copy</button></div></div>` : "";
    const checks = it.pr === null ? "" : `<h4>Checks on PR #${esc(it.pr)}</h4>` + (d.checkRuns.length ? steps(d.checkRuns) : '<p class="dim">No checks read.</p>');
    const runs = d.runs.length ? `<ul class="steps">${d.runs.map((r) => `<li class="clickable" data-open="${esc(r.id)}"><span style="color:${C.run}">\u25A0</span><span>${esc(r.job)} \xB7 ${esc(runState(r))}</span><span class="dim">${esc(hhmm(r.start))} \xB7 ${esc(dur2((r.end ? Date.parse(r.end) : nowMs) - Date.parse(r.start)))}</span></li>`).join("")}</ul>` : '<p class="dim">None in the last 24 hours.</p>';
    return head(`Issue \xB7 ${it.project}`, C.run, `#${it.issue} ${it.title}`) + `<div class="links">${ext(gh(it.repo, `issues/${it.issue}`), `Issue #${it.issue}`)}${it.pr === null ? "" : ext(gh(it.repo, `pull/${it.pr}`), `PR #${it.pr}`)}</div>` + alert + `<h4>Path to merge</h4>${trail(it)}${checks}<h4>Agent runs for #${esc(it.issue)}</h4>${runs}`;
  }
  if (d.kind === "run") {
    const r = d.run;
    const st = runState(r);
    const word = st === "done" ? "\u2713 done" : st === "failed" ? "\u2715 failed" : st;
    const end = r.end ? Date.parse(r.end) : nowMs;
    const pr = r.pr ?? d.item?.pr ?? null;
    const issue = d.item ? `<a class="btn" href="#${esc(encodeURIComponent(d.item.id))}">Issue #${esc(d.item.issue)}</a>` : "";
    const u2 = r.usage;
    const usage2 = `<h4>Usage</h4>` + (u2 ? `<div class="meter"><div><b>${esc(u2.turns)}</b><span>turns</span></div><div><b>${esc(k(u2.input))}</b><span>tokens in</span></div><div><b>${esc(k(u2.output))}</b><span>tokens out</span></div><div><b>$${esc(u2.costUsd.toFixed(2))}</b><span>cost</span></div></div>` : `<p class="dim">${r.state === "done" ? "not reported" : "not reported until the run ends"}</p>`);
    return head(`Agent run \xB7 ${r.job} \xB7 ${r.project}`, C.run, r.title) + `<div class="dim">${esc(word)} \xB7 ${esc(hhmm(r.start))}\u2013${r.end ? esc(hhmm(r.end)) : "now"} (${esc(dur2(end - Date.parse(r.start)))})</div><div class="links">${ext(r.url, "Job log")}${issue}${pr === null ? "" : ext(gh(r.repo, `pull/${pr}`), `PR #${pr}`)}</div>` + (r.state === "working" && r.step ? `<h4>Right now</h4><div class="act">${esc(r.step)}</div>` : "") + usage2 + `<h4>Steps</h4>${d.steps.length ? steps(d.steps) : '<p class="dim">No steps yet.</p>'}` + (d.item ? `<h4>Issue #${esc(d.item.issue)}: path to merge</h4>${trail(d.item)}` : "");
  }
  const s = d.session;
  const label = s.kind === "codex" ? "Codex session" : "Claude session";
  const started = s.segments[s.segments.length - 1]?.start ?? s.lastWrite;
  const u = d.detail?.usage ?? null;
  const usage = u ? `<h4>Usage</h4><div class="meter"><div><b>${esc(u.turns)}</b><span>turns</span></div><div><b>${esc(k(u.tokensIn))}</b><span>tokens in</span></div><div><b>${esc(k(u.tokensOut))}</b><span>tokens out</span></div><div><b>${esc(k(u.context))}</b><span>context now</span></div>` + (u.model ? `<div><b>${esc(u.model)}</b><span>model</span></div>` : "") + `</div>` : "";
  const activity = d.detail?.activity ?? [];
  return head(`${label} \xB7 ${s.project}`, C[s.kind], s.title) + `<div class="dim">${esc(s.state)} \xB7 started ${esc(hhmm(started))} \xB7 ${s.state === "working" ? `running ${esc(dur2(nowMs - Date.parse(started)))}` : `last write ${esc(dur2(nowMs - Date.parse(s.lastWrite)))} ago`}</div><h4>Session</h4><dl class="kv"><dt>Folder</dt><dd class="mono">${esc(s.cwd ?? "\u2013")}</dd><dt>Subagents</dt><dd>${esc(s.subagents)} working</dd><dt>Transcript</dt><dd class="mono dim">${esc(d.detail?.transcript ?? "\u2013")}</dd></dl>` + usage + `<h4>Latest activity</h4>` + (activity.length ? `<div class="tx">${activity.map((e) => `<div class="m ${esc(e.who)}"><div class="who">${esc(e.who)}</div>${esc(e.text)}</div>`).join("")}</div>` : '<p class="dim">Nothing read yet.</p>');
}
function wireDrawer(win, render, nowMs) {
  const doc = win.document;
  const dr = doc.getElementById("drawer");
  const scrim = doc.getElementById("scrim");
  const current = () => {
    try {
      return decodeURIComponent(win.location.hash.slice(1));
    } catch {
      return "";
    }
  };
  let seq = 0;
  const show = async (keepScroll) => {
    const id = current();
    const mine = ++seq;
    if (!id) {
      dr.classList.remove("open");
      scrim.classList.remove("open");
      dr.innerHTML = "";
      return;
    }
    let detail = null;
    try {
      const res = await win.fetch(`/api/item/${encodeURIComponent(id)}`);
      detail = res.ok ? await res.json() : null;
    } catch {
      if (keepScroll || mine !== seq) return;
      dr.innerHTML = `<button type="button" class="btn close" data-close>Esc \u2715</button><h3>pulse is not answering</h3><p class="dim">Is it still running? The drawer opens again on the next refresh.</p>`;
      dr.classList.add("open");
      scrim.classList.add("open");
      return;
    }
    if (mine !== seq) return;
    const top = dr.scrollTop;
    dr.innerHTML = render(id, detail, nowMs());
    dr.classList.add("open");
    scrim.classList.add("open");
    dr.scrollTop = keepScroll ? top : 0;
  };
  const close = () => {
    win.history.replaceState(null, "", win.location.pathname + win.location.search);
    void show(false);
  };
  doc.addEventListener("click", (e) => {
    const t = e.target;
    if (!t?.closest) return;
    if (t.closest("[data-copy]") || t.closest("a[href]")) return;
    if (t.closest("[data-close]") || t === scrim) return close();
    const o = t.closest("[data-open]");
    if (o?.dataset.open) win.location.hash = o.dataset.open;
  });
  doc.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && current()) close();
  });
  win.addEventListener("hashchange", () => void show(false));
  void show(false);
  return () => current() ? show(true) : Promise.resolve();
}
var CSS = `
body{margin:0;background:#0b0b0b;color:#efefef;font:14px/1.4 -apple-system,system-ui,sans-serif}
main{max-width:1440px;margin:0 auto;padding:16px}
header{display:flex;gap:18px;align-items:baseline;color:#9c9c9c}header h1{color:#efefef;font-size:20px;margin:0}
.sample{font-size:12px;border:1px solid #efefef;padding:1px 6px;margin-left:8px}
.errors{color:#efefef;border-left:3px solid #dc3c3d;padding-left:8px}
section{background:#191919;border-radius:8px;padding:14px;margin:12px 0}
h2{font-size:14px;margin:0 0 10px;color:#9c9c9c;display:flex;gap:10px;align-items:baseline}h2 small{font-weight:400;color:#6b6b6b}
h2 .count{background:#2a2a2a;color:#efefef;border-radius:10px;padding:0 8px;font-size:12px}
#hero{display:grid;grid-template-columns:minmax(260px,1.3fr) repeat(4,1fr);padding:0;overflow:hidden}
#hero>div{display:flex;flex-direction:column;justify-content:center;padding:16px 18px;border-right:1px solid #2c2c2c}#hero>div:last-child{border-right:0}
#hero .verdict b{font-size:30px;line-height:1.1}#hero .verdict.bad b{color:#dc3c3d}#hero .verdict.good b{color:#3fb950}
#hero .stat b{font-size:34px;line-height:1.1}#hero span{color:#9c9c9c}#hero small{color:#6b6b6b;font-size:12px}
.spark{display:block;margin-top:6px}
#needs .row{display:grid;grid-template-columns:8px 150px 1fr auto;gap:14px;align-items:center;padding:8px 12px;border-radius:8px;background:#222;margin-bottom:6px}
#needs .sev{align-self:stretch;min-height:34px;border-radius:4px}#needs .sev.high{background:#dc3c3d}#needs .sev.med{background:#e0a526}
#needs .proj{font-weight:600}#needs .what{color:#9c9c9c;font-size:12px}
.cmd{display:flex;align-items:center;gap:6px;background:#111;border:1px solid #2c2c2c;border-radius:6px;padding:4px 4px 4px 8px;max-width:440px}
.cmd code{font:12px ui-monospace,SFMono-Regular,Menlo,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#cfcfcf}
.cmd button{background:#2a2a2a;color:#efefef;border:1px solid #3a3a3a;border-radius:5px;font-size:12px;padding:3px 8px;cursor:pointer}
.allclear{color:#3fb950;margin:0}
#pipeline .grid{display:grid;grid-template-columns:130px repeat(8,1fr);gap:1px;background:#2c2c2c;border:1px solid #2c2c2c;border-radius:8px;overflow:hidden}
#pipeline .grid>div{background:#191919;padding:8px;min-height:40px}
#pipeline .colh{font-size:12px;color:#9c9c9c;display:flex;justify-content:space-between;align-items:baseline;background:#131313!important}
#pipeline .colh b{color:#efefef}#pipeline .colh.you b,#pipeline .colh.you span{color:#e0a526}
#pipeline .rowh{font-weight:600}#pipeline .cell{display:flex;flex-wrap:wrap;gap:4px;align-content:flex-start}
.chip{display:inline-flex;gap:6px;align-items:baseline;background:#222;border:1px solid #333;border-radius:5px;padding:2px 7px;font-size:12px}
.chip span{color:#9c9c9c}.chip.stuck{border-color:#dc3c3d;box-shadow:inset 3px 0 0 #dc3c3d}.chip.warn{border-color:#e0a526}
.chip.live{box-shadow:inset 3px 0 0 #338ced}.chip.stuck.live{box-shadow:inset 3px 0 0 #dc3c3d,inset 6px 0 0 #338ced}.chip.blocked{border-style:dashed}.chip.done{opacity:.55}
#tip{position:fixed;z-index:9;pointer-events:none;white-space:pre-line;background:#000;border:1px solid #3a3a3a;border-radius:6px;padding:6px 8px;font-size:12px;max-width:320px}
.controls{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:8px}.controls .seg,.controls .chips{display:flex;gap:4px;flex-wrap:wrap}
.controls .btn{color:#6b6b6b}.controls .btn.on{color:#efefef;border-color:#6b6b6b}.fchip i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:5px}.fchip:not(.on) i{opacity:.3}
.legend{list-style:none;display:flex;gap:12px;margin:0 0 0 auto;padding:0;color:#9c9c9c;font-size:12px}.legend i{display:inline-block;width:12px;height:9px;margin-right:5px;border-radius:2px}
.sw.working{border:1px solid #efefef;background:#555}.sw.waiting{border:1px dashed #9c9c9c;background:#5554}.sw.failed{border:2px solid #dc3c3d;background:#555}
.lane-label{cursor:pointer}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px}
.card{display:flex;flex-direction:column;background:#222;border:1px solid #333;border-left:4px solid;border-radius:6px;padding:8px;color:#efefef;text-decoration:none}
.card.waiting{border-style:dashed}.card.idle{opacity:.6}.card .job,.card .state{color:#9c9c9c}.card .state.late{color:#dc3c3d}.card .project{font-weight:600}
.card .rightnow{font:12px ui-monospace,SFMono-Regular,Menlo,monospace;color:#cfcfcf;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
[data-open]{cursor:pointer}
.quiet,.loading{color:#9c9c9c}
#scrim{position:fixed;inset:0;background:#0007;opacity:0;pointer-events:none;transition:opacity .15s;z-index:9}#scrim.open{opacity:1;pointer-events:auto}
#drawer{position:fixed;top:0;right:0;bottom:0;width:min(560px,100vw);box-sizing:border-box;background:#121212;border-left:1px solid #2c2c2c;transform:translateX(100%);transition:transform .18s ease;z-index:10;overflow-y:auto;padding:20px 22px 40px}
#drawer.open{transform:none}#drawer .close{position:absolute;top:14px;right:16px}
#drawer h3{margin:4px 0 2px;font-size:18px;padding-right:60px}#drawer .kind{font-size:12px;color:#9c9c9c;display:flex;align-items:center;gap:6px}
#drawer .kind i{width:10px;height:10px;border-radius:2px;display:inline-block}
#drawer h4{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:#9c9c9c;margin:22px 0 8px}
#drawer .dim{color:#9c9c9c}#drawer code,#drawer .mono,#drawer .act{font:12px ui-monospace,SFMono-Regular,Menlo,monospace}
#drawer .act{background:#1a1a1a;padding:8px;border-radius:6px}
.btn{background:#2a2a2a;color:#efefef;border:1px solid #3a3a3a;border-radius:5px;font-size:12px;padding:3px 8px;cursor:pointer;text-decoration:none}
#drawer .links{display:flex;gap:6px;margin:12px 0 4px;flex-wrap:wrap}
.kv{display:grid;grid-template-columns:110px 1fr;gap:4px 12px;font-size:13px;margin:0}.kv dt{color:#9c9c9c}.kv dd{margin:0;overflow-wrap:anywhere}
.steps{list-style:none;margin:0;padding:0}.steps li{display:grid;grid-template-columns:18px 1fr auto;gap:8px;padding:5px 0;border-bottom:1px solid #1e1e1e;font-size:13px}
.steps li.done .icon{color:#3fb950}.steps li.failed .icon,.steps li.failed .name{color:#dc3c3d}.steps li.failed .name{font-weight:600}.steps li.working .icon{color:#338ced}.steps li.waiting .icon,.steps li.skipped{color:#6b6b6b}
.trail{list-style:none;margin:0;padding:0 0 0 14px;border-left:2px solid #2c2c2c}
.trail li{position:relative;padding:0 0 12px 14px;font-size:13px}
.trail li::before{content:'';position:absolute;left:-21px;top:5px;width:10px;height:10px;border-radius:50%;background:#2c2c2c;border:2px solid #121212}
.trail li.done::before{background:#3fb950}.trail li.now::before{background:#338ced}.trail li.warn::before{background:#e0a526}.trail li.bad::before{background:#dc3c3d}
.trail li.warn{color:#e0a526}.trail li.bad{color:#dc3c3d}.trail li.todo{color:#6b6b6b}.trail .t{color:#9c9c9c;font-size:12px;margin-left:6px}
.alert{border:1px solid #dc3c3d;background:#2a1213;border-radius:8px;padding:10px 12px;margin-top:14px}.alert.med{border-color:#e0a526;background:#2a2312}
.alert .cmd{margin-top:8px;max-width:none}
.meter{display:flex;gap:18px;flex-wrap:wrap}.meter b{display:block;font-size:20px}.meter span{font-size:12px;color:#9c9c9c}
.tx{display:flex;flex-direction:column;gap:6px}.tx .m{background:#1a1a1a;border-radius:6px;padding:6px 9px;font-size:13px;border-left:3px solid #333;overflow-wrap:anywhere}
.tx .m.user{border-left-color:#9c9c9c}.tx .m.assistant{border-left-color:#e76624}.tx .m.tool{font:12px ui-monospace,SFMono-Regular,Menlo,monospace;color:#c8c8c8}
.tx .who{font-size:11px;color:#6b6b6b;text-transform:uppercase;letter-spacing:.05em}`;
function renderPage(state, nowMs) {
  const json = JSON.stringify(state).replace(/</g, "\\u003c");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>pulse</title><style>${CSS}</style></head><body><main id="root">${renderBody(state, nowMs)}</main><div id="tip" hidden></div>
<div id="scrim"></div><aside id="drawer" aria-label="Details"></aside>
<script>
const renderBody = ${renderBody.toString()};
(${wire.toString()})(window);
const refreshDrawer = (${wireDrawer.toString()})(window, ${renderDrawer.toString()}, () => Date.now());
let state = ${json};
const paint = () => { document.getElementById('root').innerHTML = renderBody(state, Date.now(), view()); };
const view = (${wireTimeline.toString()})(window, ${nextView.toString()}, () => [...new Set(state.lanes.map((l) => l.project))], paint);
paint();
setInterval(async () => { try { state = await (await fetch('/api/state')).json(); } catch {} paint(); await refreshDrawer(); }, 10000);
</script></body></html>`;
}

// server.ts
var HOST = "127.0.0.1";
var LOCAL_NAMES = /* @__PURE__ */ new Set(["127.0.0.1", "localhost"]);
var ITEM = "/api/item/";
function createServer({ state: getState, nowMs, item }) {
  return import_node_http.default.createServer((req, res) => {
    const url = (req.url ?? "/").split("?")[0];
    const host = (req.headers.host ?? "").replace(/:\d+$/, "");
    if (!LOCAL_NAMES.has(host)) {
      res.writeHead(403, { "Content-Type": "text/plain" }).end("pulse answers only http://127.0.0.1 or http://localhost");
    } else if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET" }).end();
    } else if (url === "/api/state") {
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(getState()));
    } else if (url.startsWith(ITEM)) {
      let id = "";
      try {
        id = decodeURIComponent(url.slice(ITEM.length));
      } catch {
      }
      const detail = id ? item(id) : null;
      res.writeHead(detail ? 200 : 404, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(detail ?? { error: "Not in the current reading" }));
    } else if (url === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(renderPage(getState(), nowMs()));
    } else {
      res.writeHead(404, { "Content-Type": "text/plain" }).end("not found");
    }
  });
}
function listen(served, port) {
  const server = createServer(served);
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
function sources(withHistory = false) {
  const sessions = new SessionSource({
    claudeDir: env.CLAUDE_CONFIG_DIR || import_node_path3.default.join(home, ".claude"),
    codexDir: import_node_path3.default.join(home, ".codex"),
    codeRoot: env.PULSE_CODE_ROOT || import_node_path3.default.join(home, "code")
  });
  let token = "";
  try {
    token = (0, import_node_child_process.execFileSync)("gh", ["auth", "token"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
  }
  const history = withHistory ? new HistoryFile(historyPath(process.platform, home, env)) : null;
  if (!token) return { github: null, githubError: "no GitHub token: run `gh auth login`", sessions, history };
  const client = new GitHubClient((url, init) => fetch(url, init), token);
  return { github: { client, source: new GitHubSource(client) }, githubError: null, sessions, history };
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
    const pipelineAt = Date.now() + (Number(env.PULSE_SAMPLE_PIPELINE_DELAY_MS) || 0);
    const state = () => Date.now() < pipelineAt ? sampleBeforePipeline(now()) : sampleState(now());
    await listen({ state, nowMs: () => Date.now(), item: (id) => sampleDetail(now(), id) }, port);
  } else {
    const pulse = new Pulse(sources(true));
    const started = Date.now();
    void pulse.firstRead.then(() => console.log(`pulse: first reading (sessions, agent runs and pipeline) in ${((Date.now() - started) / 1e3).toFixed(1)} s`));
    const tick = () => pulse.tick(now());
    void tick();
    setInterval(() => void tick(), SESSIONS_EVERY_MS);
    await listen({ state: () => pulse.state(now()), nowMs: () => Date.now(), item: (id) => pulse.detail(id, now()) }, port);
  }
  console.log(`pulse${sample ? " (sample data)" : ""} on http://127.0.0.1:${port}`);
}
main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
