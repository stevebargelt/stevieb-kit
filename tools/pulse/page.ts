// The page. renderBody is self-contained (no imports, no outside names) because the page ships its source
// to the browser, which re-renders from /api/state every 10 s: one renderer, server and browser alike.

import type { ItemDetail } from './detail.js';
import type { PulseState } from './state.js';

/** The timeline's zoom and filters, as the page keeps them in localStorage under `pulse.timeline`. */
export interface TimelineView {
  zoom: '1h' | '6h' | '24h' | '7d';
  /** Kinds turned off: `run`, `claude`, `codex`. */
  kindsOff: string[];
  /** Projects turned off. A new project shows until it is turned off. */
  projectsOff: string[];
}

/** The HTML inside <main> for a reading. Must not reference anything outside its own body. */
export function renderBody(state: PulseState, nowMs: number, view?: TimelineView | null): string {
  const C = { run: '#338ced', claude: '#e76624', codex: '#00a888', critical: '#dc3c3d', ink: '#efefef', ink2: '#9c9c9c', surface: '#191919' };
  const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const dur = (ms: number) => {
    const m = Math.max(0, Math.round(ms / 60000));
    return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
  };
  const hhmm = (iso: string | number) => new Date(iso).toTimeString().slice(0, 5);
  const ago = (iso: string) => nowMs - Date.parse(iso);
  const commits = (n: number) => (n === 1 ? 'commit' : 'commits');
  const sample = state.sample ? ' <span class="sample">SAMPLE DATA</span>' : '';
  const header =
    `<header><h1>pulse${sample}</h1><span>${esc(state.repoCount)} repos</span>` +
    `<span>updated ${esc(hhmm(state.updatedAt))}</span>` +
    `<span>GitHub API calls left: ${state.rateRemaining === null ? '–' : esc(state.rateRemaining)}</span></header>` +
    (state.errors.length ? `<p class="errors">${esc(state.errors.join(' · '))}</p>` : '');
  if (!state.ready) return `${header}<p class="loading">Reading GitHub and this machine's sessions…</p>`;

  const runsWorking = state.runs.filter((r) => r.state === 'working');
  const runsWaiting = state.runs.filter((r) => r.state === 'waiting');
  const sessWorking = state.sessions.filter((s) => s.state === 'working');
  const sessIdle = state.sessions.filter((s) => s.state === 'idle');
  const subs = state.sessions.reduce((n, s) => n + s.subagents, 0);
  const items = state.items;
  // Waits on a session agent, not the owner: a `session` item stuck only for that hold (a frozen promotion or red
  // checks come first in stuckOf, and those are the owner's). renderDrawer has the same test.
  const waitsOnSession = (i: (typeof items)[number]) => i.stage === 'session' && !!i.stuck?.why.startsWith('Held for a session agent');
  const from = nowMs - 24 * 3600_000;
  // state.runs reaches back 7 days for the timeline; the hero counts the last 24 hours.
  const ended = state.runs.filter((r) => r.state === 'done' && r.end !== null && Date.parse(r.end) >= from);
  const finished = ended.length;
  // Agent spend: what the agent runs that ended in the last 24 hours reported; a run that reported nothing is counted apart.
  const spend = ended.reduce((n, r) => n + (r.usage ? r.usage.costUsd : 0), 0);
  const unreported = ended.filter((r) => !r.usage).length;
  // The item an agent run is on: one of the pull requests it runs on, else (a run on no PR) the issue whose title it carries.
  const itemOf = (r: PulseState['runs'][number]) => items.find((i) => i.repo === r.repo && (r.pr !== null ? i.prs.includes(r.pr) : i.title === r.title));

  // Hero: the verdict, then four numbers. An item that waits on a session agent, not the owner, is not stuck here.
  const stuck = items
    .filter((i) => i.stuck && !waitsOnSession(i))
    .sort((a, b) => (a.stuck!.sev === b.stuck!.sev ? Date.parse(a.since) - Date.parse(b.since) : a.stuck!.sev === 'high' ? -1 : 1));
  const high = stuck.filter((i) => i.stuck!.sev === 'high').length;
  const inFlight = items.filter((i) => i.stage !== 'merged');
  const mergedNow = items.filter((i) => i.stage === 'merged').length;
  const runnerMs = state.runs
    .filter((r) => r.state !== 'waiting')
    .reduce((n, r) => n + Math.max(0, (r.end ? Date.parse(r.end) : nowMs) - Math.max(Date.parse(r.start), from)), 0);
  const days = state.merged7d.length ? state.merged7d : [0];
  const top = Math.max(1, ...days);
  const spark =
    `<svg class="spark" width="${days.length * 17}" height="22" role="img" aria-label="Merged per day over the last ${days.length} days: ${esc(days.join(', '))}">` +
    days
      .map((v, i) => {
        const h = Math.max(1, Math.round((v / top) * 22));
        return `<rect x="${i * 17}" y="${22 - h}" width="12" height="${h}" rx="1" fill="${i === days.length - 1 ? C.ink : '#444'}"/>`;
      })
      .join('') +
    `</svg>`;
  const hero =
    `<section id="hero">` +
    // Before the first pipeline read no verdict: an empty pipeline is not "All moving".
    (!state.pipelineReady
      ? `<div class="verdict"><b>–</b><span>Reading the pipeline…</span></div>`
      : stuck.length
      ? `<div class="verdict bad"><b>${stuck.length} stuck</b><span>${high} blocked on nothing but a nudge · ${stuck.length - high} need your decision</span></div>`
      : `<div class="verdict good"><b>All moving</b><span>Nothing waiting on you</span></div>`) +
    `<div class="stat"><b>${runsWorking.length + sessWorking.length}</b><span>working now</span>` +
    `<small>${runsWorking.length} agent runs · ${sessWorking.length} sessions (+${subs} subagents)</small></div>` +
    `<div class="stat"><b>${inFlight.length}</b><span>issues in flight</span>` +
    `<small>${items.filter((i) => i.stage === 'queued').length} queued · ${inFlight.filter((i) => i.pr !== null).length} in PR</small></div>` +
    `<div class="stat"><b>${mergedNow}</b><span>merged in 24 h</span>${spark}</div>` +
    `<div class="stat"><b>${(runnerMs / 3600_000).toFixed(1)}h</b><span>runner time in 24 h</span>` +
    `<small>${finished} agent runs finished · ${runsWaiting.length} waiting</small>` +
    `<small class="spend">$${esc(spend.toFixed(2))} agent spend${unreported ? ` (${unreported} ${unreported === 1 ? 'run' : 'runs'} not reported)` : ''}</small></div></section>`;

  // Needs you: every stuck item (but those waiting on a session agent), high first, then the longest stuck.
  const reading = '<p class="quiet">Reading the pipeline…</p>';
  const needs = !state.pipelineReady
    ? `<section id="needs"><h2>Needs you</h2>${reading}</section>`
    : `<section id="needs"><h2>Needs you <span class="count">${stuck.length}</span></h2>` +
    (stuck.length
      ? stuck
          .map(
            (i) =>
              `<div class="row" data-open="${esc(i.id)}"><i class="sev ${esc(i.stuck!.sev)}"></i>` +
              `<div><div class="proj">${esc(i.project)}</div><div class="what">#${esc(i.issue)}${i.pr === null ? '' : ` · PR #${esc(i.pr)}`}</div></div>` +
              `<div><div class="why">${esc(i.stuck!.why)}</div><div class="what">${esc(i.title)}</div></div>` +
              `<div class="cmd"><code>${esc(i.stuck!.fix)}</code><button type="button" data-copy="${esc(i.stuck!.fix)}">Copy</button></div></div>`,
          )
          .join('')
      : '<p class="allclear">Nothing is stuck.</p>') +
    `</section>`;

  // Pipeline: a row per project with items, a column per stage group.
  const COLS: [string, string, string[]][] = [
    ['queued', 'Queued', ['queued']],
    ['building', 'Building', ['building']],
    ['checks', 'PR checks', ['checks']],
    ['review', 'Review', ['review', 'ready']],
    ['you', 'Needs you', ['owner', 'parked']],
    ['session', 'Session agent', ['session']],
    ['merging', 'Merging', ['merging']],
    ['merged', 'Merged 24h', ['merged']],
  ];
  const working = runsWorking.map(itemOf);
  const chip = (i: (typeof items)[number]) => {
    const cls = [
      i.stuck && !waitsOnSession(i) ? (i.stuck.sev === 'high' ? 'stuck' : 'warn') : '',
      i.stage === 'merged' ? 'done' : '',
      i.blockedBy.length ? 'blocked' : '',
      working.includes(i) ? 'live' : '',
    ].filter(Boolean);
    const age = dur(nowMs - Date.parse(i.since));
    const tip =
      `#${i.issue} ${i.title}` +
      (i.pr === null ? '' : `\nPR #${i.pr}`) +
      (i.blockedBy.length ? `\nblocked by ${i.blockedBy.map((n) => `#${n}`).join(', ')}` : '') +
      (i.stage === 'merged' ? `\nmerged ${age} ago` : `\nin stage ${age}`) +
      (i.stuck ? `\n${waitsOnSession(i) ? '' : '⚠ '}${i.stuck.why}` : '');
    return `<span class="chip${cls.map((c) => ` ${c}`).join('')}" data-open="${esc(i.id)}" data-tip="${esc(tip)}"><b>#${esc(i.issue)}</b><span>${esc(age)}</span></span>`;
  };
  const projects = [...new Set(items.map((i) => i.project))].sort();
  let cells =
    `<div class="colh"></div>` +
    COLS.map(([k, label, stages]) => `<div class="colh${k === 'you' ? ' you' : ''}"><span>${label}</span><b>${items.filter((i) => stages.includes(i.stage)).length}</b></div>`).join('');
  for (const p of projects) {
    cells += `<div class="rowh">${esc(p)}</div>`;
    for (const [, , stages] of COLS) {
      const here = items.filter((i) => i.project === p && stages.includes(i.stage)).sort((a, b) => Date.parse(a.since) - Date.parse(b.since));
      cells += `<div class="cell">${here.map(chip).join('')}</div>`;
    }
  }
  const pipeline =
    `<section id="pipeline"><h2>Pipeline <small>ready-for-agent → run → draft PR → agent-review → merge</small></h2>` +
    (!state.pipelineReady ? reading : items.length ? `<div class="grid">${cells}</div>` : '<p class="quiet">Nothing in the pipeline.</p>') +
    `</section>`;

  const order: Record<string, number> = { working: 0, waiting: 1, idle: 2 };
  const cards = [
    ...state.runs
      .filter((r) => r.state !== 'done')
      .map((r) => {
        const it = itemOf(r);
        const pr = r.pr ?? it?.pr ?? null;
        const job = r.job + (it ? ` · #${it.issue}` : '') + (pr === null ? '' : ` · PR #${pr}`);
        const line = r.state === 'waiting' ? 'Queued: no runner has picked it up' : (r.step ?? '');
        return { id: r.id, kind: 'run', state: r.state, start: r.start, project: r.project, job, title: r.title, line };
      }),
    ...state.sessions
      .filter((s) => s.state !== 'ended')
      .map((s) => ({
        id: s.id,
        kind: s.kind,
        state: s.state,
        start: s.state === 'idle' ? s.lastWrite : (s.segments[s.segments.length - 1]?.start ?? s.lastWrite),
        project: s.project,
        job: (s.kind === 'codex' ? 'Codex session' : 'Claude session') + (s.subagents ? ` · ${s.subagents} subagent${s.subagents === 1 ? '' : 's'}` : ''),
        // A Codex session has no title of its own: show its folder, and say "Codex session" only on the job line.
        title: s.kind === 'codex' && s.title === 'Codex session' ? ((s.cwd ?? '').split('/').filter(Boolean).pop() ?? s.project) : s.title,
        line: s.state === 'working' ? (s.lastTool ?? '') : s.lastText ? `Waiting on you: ${s.lastText.slice(0, 80)}` : '',
      })),
  ].sort((a, b) => order[a.state] - order[b.state] || Date.parse(a.start) - Date.parse(b.start));
  const card = (c: (typeof cards)[number]) => {
    const late = c.state === 'waiting' && ago(c.start) > 30 * 60_000;
    return (
      `<div class="card ${esc(c.state)}" style="border-left-color:${(C as Record<string, string>)[c.kind]}" data-open="${esc(c.id)}">` +
      `<span class="project">${esc(c.project)}</span><span class="job">${esc(c.job)}</span>` +
      `<span class="state${late ? ' late' : ''}">${esc(c.state)} ${esc(dur(ago(c.start)))}</span><span class="title">${esc(c.title)}</span>` +
      (c.line ? `<span class="rightnow">${esc(c.line)}</span>` : '') +
      `</div>`
    );
  };
  const now =
    `<section id="now"><h2>Now <small>${runsWaiting.length} agent runs waiting · ${sessIdle.length} sessions idle (waiting on you)</small></h2>` +
    (cards.length ? `<div class="cards">${cards.map(card).join('')}</div>` : '<p class="quiet">Nothing working or waiting.</p>') +
    `</section>`;

  // Timeline: zoom, kinds and projects come from the view the page keeps in localStorage. Bars are packed
  // into rows here, within the visible window, so a lane is as tall as what it shows.
  const ZOOMS: Record<string, number> = { '1h': 3600_000, '6h': 6 * 3600_000, '24h': 24 * 3600_000, '7d': 7 * 24 * 3600_000 };
  const zoom = view && ZOOMS[view.zoom] ? view.zoom : '24h';
  const KINDS: [string, string][] = [['run', 'Agent runs'], ['claude', 'Claude'], ['codex', 'Codex']];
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
  const x = (t: number) => LABEL + ((Math.min(Math.max(t, tFrom), nowMs) - tFrom) / (nowMs - tFrom)) * (W - LABEL);
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const at = (t: number) => (zoom === '7d' ? `${DAYS[new Date(t).getDay()]} ${new Date(t).getDate()} ${hhmm(t)}` : hhmm(t));
  const lanes = state.lanes
    .filter((l) => shownProjects.includes(l.project))
    .map((l) => {
      const inView = l.bars
        .filter((b) => shownKinds.includes(b.kind) && (b.end ? Date.parse(b.end) : nowMs) > tFrom && Date.parse(b.start) < nowMs)
        .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
      const rowEnds: number[] = [];
      const bars = inView.map((b) => {
        const s = Math.max(Date.parse(b.start), tFrom);
        const e = b.end ? Date.parse(b.end) : nowMs;
        let row = rowEnds.findIndex((end) => end <= s);
        if (row < 0) row = rowEnds.push(e) - 1;
        else rowEnds[row] = e;
        return { ...b, row };
      });
      const worked = inView.filter((b) => b.state !== 'waiting').reduce((n, b) => n + Math.max(0, Math.min(b.end ? Date.parse(b.end) : nowMs, nowMs) - Math.max(Date.parse(b.start), tFrom)), 0);
      const runs = new Set(inView.filter((b) => b.kind === 'run').map((b) => b.id)).size;
      const sessions = new Set(inView.filter((b) => b.kind !== 'run').map((b) => b.id)).size;
      return { project: l.project, rows: Math.max(1, rowEnds.length), bars, worked, runs, sessions };
    })
    .filter((l) => l.bars.length)
    .sort((a, b) => b.worked - a.worked || a.project.localeCompare(b.project));

  // Ticks: 1h every 10 min, 6h hourly, 24h on the clock's 3-hour marks, 7d at midnights. Local time, so they stay put between refreshes.
  const ticks: { t: number; label: string }[] = [];
  const tk = new Date(tFrom);
  tk.setSeconds(0, 0);
  if (zoom === '7d') tk.setHours(0, 0, 0, 0);
  else if (zoom === '1h') tk.setMinutes(Math.floor(tk.getMinutes() / 10) * 10);
  else tk.setMinutes(0);
  const step = () => (zoom === '7d' ? tk.setDate(tk.getDate() + 1) : zoom === '1h' ? tk.setMinutes(tk.getMinutes() + 10) : tk.setHours(tk.getHours() + (zoom === '24h' ? 3 : 1)));
  if (zoom === '24h') while (tk.getHours() % 3) tk.setHours(tk.getHours() + 1);
  for (; tk.getTime() < nowMs; step()) {
    const t = tk.getTime();
    if (t < tFrom) continue;
    ticks.push({ t, label: zoom === '7d' ? `${DAYS[tk.getDay()]} ${tk.getDate()}` : hhmm(t) });
  }
  const TOP = 22;
  let y = TOP;
  let svg = '';
  for (const [i, lane] of lanes.entries()) {
    const height = lane.rows * ROW;
    // The band covers the whole lane: its rows, or its name and count when they are taller.
    if (i % 2) svg += `<rect class="band" x="0" y="${y - 3}" width="${W}" height="${Math.max(height, 30) + 6}" fill="#ffffff" opacity="0.03"/>`;
    svg +=
      `<text class="lane-label" data-solo="${esc(lane.project)}" x="0" y="${y + 12}" fill="${C.ink}" font-size="12" font-weight="600">${esc(lane.project)}</text>` +
      `<text class="lane-count" x="0" y="${y + 26}" fill="${C.ink2}" font-size="10">${lane.runs} runs · ${lane.sessions} sessions</text>`;
    for (const b of lane.bars) {
      const s = Date.parse(b.start);
      const e = b.end ? Date.parse(b.end) : nowMs;
      const x1 = x(s);
      const w = Math.max(2, x(e) - x1);
      const tip =
        `${lane.project} · ${b.label}\n${b.title}\n${at(s)}–${b.end ? at(e) : 'now'}\n${dur(e - s)}\n${b.state}` + (b.failed ? '\n✕ failed' : '') + '\nclick for details';
      const fill = (C as Record<string, string>)[b.kind];
      const look = b.failed
        ? ` stroke="${C.critical}" stroke-width="2"`
        : b.state === 'waiting'
          ? ` fill-opacity="0.3" stroke="${fill}" stroke-dasharray="3 2"`
          : b.state === 'working'
            ? ` stroke="${C.ink}" stroke-width="1"`
            : '';
      const by = y + b.row * ROW + 2;
      svg += `<rect class="bar ${esc(b.kind)}${b.failed ? ' failed' : ''}" data-open="${esc(b.id)}" data-tip="${esc(tip)}" x="${x1.toFixed(1)}" y="${by}" width="${w.toFixed(1)}" height="${BAR}" rx="2" fill="${fill}"${look}/>`;
      if (b.failed && w >= 10) svg += `<text class="x" x="${(x1 + w / 2).toFixed(1)}" y="${by + 11}" text-anchor="middle" fill="${C.ink}" font-size="10" pointer-events="none">✕</text>`;
    }
    y += Math.max(height, 30) + 6;
  }
  let grid = '';
  for (const { t, label } of ticks) {
    grid += `<line x1="${x(t).toFixed(1)}" x2="${x(t).toFixed(1)}" y1="14" y2="${y}" stroke="#2a2a2a"/>`;
    // The now label is right-aligned at the now line: a tick label within 46 units of it would overlap it.
    if (W - x(t) >= 46) grid += `<text class="tick" x="${(x(t) + 2).toFixed(1)}" y="10" fill="${C.ink2}" font-size="10">${esc(label)}</text>`;
  }
  svg = grid + svg + `<line x1="${W}" x2="${W}" y1="14" y2="${y}" stroke="${C.ink}" stroke-dasharray="4 3"/><text class="now" x="${W}" y="10" text-anchor="end" fill="${C.ink}" font-size="10">now</text>`;
  const on = (b: boolean) => (b ? ' on' : '');
  const controls =
    `<div class="controls"><span class="seg">` +
    Object.keys(ZOOMS).map((z) => `<button type="button" class="btn${on(z === zoom)}" data-zoom="${z}">${z}</button>`).join('') +
    `</span><span class="chips">` +
    KINDS.map(([k, name]) => `<button type="button" class="btn fchip${on(shownKinds.includes(k))}" data-kind="${k}"><i style="background:${(C as Record<string, string>)[k]}"></i>${name}</button>`).join('') +
    `</span><span class="chips">` +
    allProjects.map((p) => `<button type="button" class="btn fchip${on(shownProjects.includes(p))}" data-proj="${esc(p)}">${esc(p)}</button>`).join('') +
    `</span><ul class="legend"><li><i class="sw working"></i>working</li><li><i class="sw waiting"></i>waiting</li><li><i class="sw failed"></i>failed</li></ul></div>`;
  const span = zoom === '7d' ? '7 days' : zoom === '1h' ? 'hour' : zoom.replace('h', ' hours');
  const chart =
    `<section id="day"><h2>Timeline</h2>${controls}` +
    (lanes.length
      ? `<svg viewBox="0 0 ${W + 2} ${y}" width="100%" role="img" aria-label="Activity by project over the last ${span}">${svg}</svg>`
      : `<p class="quiet">No activity in the last ${span}.</p>`) +
    `</section>`;
  // Each repository and the rule that decides its auto-merge (agent-review's automerge-rule.sh).
  const repos = state.repos;
  const repoRows = repos.length
    ? `<section id="repos"><h2>Repositories <small>what lets agent-review turn on auto-merge</small></h2><ul>` +
      repos.map((r) => `<li data-rule="${esc(r.rule)}"><b>${esc(r.repo)}</b> ` +
        (r.rule === 'verification' ? 'follows Verification setup (its verify skill’s Doctor)' : 'old rule (AGENT_AUTOMERGE)') +
        // What prod runs, for a repository with promotion (agent-promote.yml): its last promoted commit.
        (!r.prod ? '' : ` · <span class="prod">` + (r.prod.sha === null
          ? `prod runs none of the newest ${esc(r.prod.behind)} ${commits(r.prod.behind)}`
          : `prod runs <code>${esc(r.prod.sha.slice(0, 7))}</code>, promoted ${esc(dur(ago(r.prod.at!)))} ago, ${esc(r.prod.behind)} ${commits(r.prod.behind)} behind`) + `</span>`) +
        // The holds line (#182): the share of its pull requests a hold stopped; the reasons in its tooltip.
        (!r.holds ? '' : ` · <span class="holds" data-tip="${esc(
          r.holds.reasons.length
            ? r.holds.reasons.map((h) => `${h.reason}: ${h.held} held, ` + (h.medianWaitHours === null ? 'none merged yet' : `median ${dur(h.medianWaitHours * 3600_000)} to merge (${h.merged} merged)`)).join('\n')
            : 'nothing held')}">` +
          (r.holds.opened
            ? `held ${esc(r.holds.held)} of ${esc(r.holds.opened)} pull ${r.holds.opened === 1 ? 'request' : 'requests'} in ${esc(r.holds.days)} days (${esc(Math.round((100 * r.holds.held) / r.holds.opened))}%)`
            : `no pull requests in ${esc(r.holds.days)} days`) + `</span>`) +
        // Its pull requests labelled owner-check, open or merged, newest first: a check only the owner can do.
        (!r.ownerChecks?.length ? '' : ` · <span class="owner-checks">owner checks: ` +
          r.ownerChecks.map((c) => `<a target="_blank" rel="noopener" href="${esc(c.url)}" data-tip="${esc(c.title)}">#${esc(c.number)}</a> ${c.merged ? 'merged' : 'open'}`).join(', ') + `</span>`) +
        `</li>`).join('') +
      `</ul></section>`
    : '';
  return header + hero + needs + pipeline + now + chart + repoRows;
}

/** The page's interactions, on one listener each for the whole document, so they survive every re-render:
 * a `data-copy` button copies its command and says "Copied" for a second; anything with `data-tip` shows its
 * tooltip in the one shared `#tip` element. Self-contained, like renderBody: the page ships its source. */
export function wire(win: Window): void {
  const doc = win.document;
  doc.addEventListener('click', (e) => {
    const b = (e.target as Element | null)?.closest?.('[data-copy]') as HTMLElement | null;
    if (!b) return;
    e.stopPropagation();
    win.navigator.clipboard.writeText(b.dataset.copy ?? '').then(() => {
      b.textContent = 'Copied';
      win.setTimeout(() => (b.textContent = 'Copy'), 1000);
    });
  });
  doc.addEventListener('mousemove', (e) => {
    const tip = doc.getElementById('tip');
    if (!tip) return;
    const el = (e.target as Element | null)?.closest?.('[data-tip]') as HTMLElement | null;
    if (!el) {
      tip.hidden = true;
      return;
    }
    tip.textContent = el.dataset.tip ?? '';
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    tip.style.left = `${Math.min(e.clientX + 14, win.innerWidth - r.width - 8)}px`;
    tip.style.top = `${Math.min(e.clientY + 14, win.innerHeight - r.height - 8)}px`;
  });
}

/** The timeline view after a click on a control: `zoom` picks the zoom; `kind` and `proj` toggle a kind or a
 * project, but never the last one on; `solo` (a lane label) shows that project alone, or all again when it
 * already is alone. `projects` is every project the timeline has. Self-contained: the page ships its source. */
export function nextView(view: TimelineView | null, control: { zoom?: string; kind?: string; proj?: string; solo?: string }, projects: string[]): TimelineView {
  const v: TimelineView = { zoom: view?.zoom ?? '24h', kindsOff: [...(view?.kindsOff ?? [])], projectsOff: [...(view?.projectsOff ?? [])] };
  const toggle = (off: string[], all: string[], k: string) => {
    if (off.includes(k)) return off.filter((o) => o !== k);
    return all.filter((a) => a !== k && !off.includes(a)).length ? [...off, k] : off;
  };
  if (control.zoom && ['1h', '6h', '24h', '7d'].includes(control.zoom)) v.zoom = control.zoom as TimelineView['zoom'];
  if (control.kind) v.kindsOff = toggle(v.kindsOff, ['run', 'claude', 'codex'], control.kind);
  if (control.proj) v.projectsOff = toggle(v.projectsOff, projects, control.proj);
  if (control.solo) {
    const alone = projects.filter((p) => !v.projectsOff.includes(p));
    v.projectsOff = alone.length === 1 && alone[0] === control.solo ? [] : projects.filter((p) => p !== control.solo);
  }
  return v;
}

/** The timeline's controls: a click on a zoom button, a kind or project chip, or a lane label updates the
 * view in localStorage (`pulse.timeline`) and repaints, so the choice survives the 10 s refresh and a reload.
 * Self-contained: the page ships its source, and `next` is nextView. */
export function wireTimeline(win: Window, next: typeof nextView, projects: () => string[], repaint: () => void): () => TimelineView | null {
  const KEY = 'pulse.timeline';
  const read = (): TimelineView | null => {
    // Anything but a view (bad JSON, or JSON of another shape) is none: renderBody and next read its lists.
    try {
      const v = JSON.parse(win.localStorage.getItem(KEY) ?? 'null');
      const strings = (a: unknown) => Array.isArray(a) && a.every((s) => typeof s === 'string');
      return v && typeof v === 'object' && typeof v.zoom === 'string' && strings(v.kindsOff) && strings(v.projectsOff) ? v : null;
    } catch {
      return null;
    }
  };
  win.document.addEventListener('click', (e) => {
    const t = e.target as Element | null;
    const el = t?.closest?.('[data-zoom],[data-kind],[data-proj],[data-solo]') as HTMLElement | null;
    if (!el) return;
    try {
      win.localStorage.setItem(KEY, JSON.stringify(next(read(), { ...el.dataset }, projects())));
    } catch {
      // storage is off: the view lasts until the next refresh
    }
    repaint();
  });
  return read;
}

/** The drawer's HTML for an id: its detail, or "Not in the current reading" when the server has none (null).
 * Self-contained, like renderBody: the page ships its source and the browser renders the drawer. */
export function renderDrawer(id: string, d: ItemDetail | null, nowMs: number): string {
  const C = { run: '#338ced', claude: '#e76624', codex: '#00a888' };
  const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const dur = (ms: number) => {
    const m = Math.max(0, Math.round(ms / 60000));
    return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
  };
  const secs = (ms: number | null) => (ms === null ? '' : ms < 60000 ? `${Math.round(ms / 1000)}s` : dur(ms));
  const hhmm = (iso: string | number) => new Date(iso).toTimeString().slice(0, 5);
  const k = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
  const gh = (repo: string, path: string) => `https://github.com/${repo}/${path}`;
  const ext = (href: string, label: string) => `<a class="btn" target="_blank" rel="noopener" href="${esc(href)}">${esc(label)} ↗</a>`;
  const close = `<button type="button" class="btn close" data-close>Esc ✕</button>`;
  const head = (kind: string, color: string, title: string) => `${close}<div class="kind"><i style="background:${color}"></i>${esc(kind)}</div><h3>${esc(title)}</h3>`;
  const ICON: Record<string, string> = { done: '✓', failed: '✕', working: '●', waiting: '○', skipped: '○' };
  const steps = (list: { name: string; state: string; durationMs: number | null }[]) =>
    `<ul class="steps">${list
      .map((s) => `<li class="${esc(s.state)}"><span class="icon" data-tip="${esc(s.state)}">${ICON[s.state] ?? '○'}</span><span class="name">${esc(s.name)}</span><span class="dim">${esc(secs(s.durationMs))}</span></li>`)
      .join('')}</ul>`;
  if (!d) return `${close}<h3>Not in the current reading</h3><p class="dim">${esc(id)} is not in what pulse read last: it may have finished or left the window.</p>`;

  type Item = Extract<ItemDetail, { kind: 'issue' }>['item'];
  // As in renderBody: a `session` item stuck only for its hold waits on a session agent, not the owner.
  const waitsOnSession = (i: Item) => i.stage === 'session' && !!i.stuck?.why.startsWith('Held for a session agent');
  const trail = (it: Item) => {
    const held = it.stuck && it.stage === 'owner' ? it.stuck.why.replace(/^Held for (the owner|a person, or a session agent with the owner's say-so):?\s*/, '') : '';
    const labels = [
      'Labelled <code>ready-for-agent</code>',
      'Agent run builds it',
      it.pr === null ? 'Draft PR · checks' : `Draft PR #${esc(it.pr)} · checks ${esc(it.checks ?? 'done')}`,
      '<code>agent-review</code> reviews',
      it.stage === 'owner'
        ? `Held for you${held ? `: ${esc(held)}` : ''}`
        : it.stage === 'session'
          ? esc(waitsOnSession(it) ? it.stuck!.why : 'Held for a session agent')
          : it.stage === 'parked' ? 'Parked: <code>ready-for-human</code>' : 'Auto-merge',
      'Merged',
    ];
    const AT: Record<string, number> = { queued: 0, building: 1, checks: 2, ready: 3, review: 3, merging: 4, owner: 4, session: 4, parked: it.pr === null ? 1 : 4, merged: 5 };
    const at = AT[it.stage] ?? 0;
    // Each step's time is the latest event that marks it.
    const MARK = ['labelled ready-for-agent', 'labelled agent-working', 'opened pull request', 'labelled agent-review', 'auto-merge', 'merged'];
    const when = (i: number) => [...it.events].reverse().find((e) => e.what.includes(MARK[i]))?.at;
    const nowCls = it.stage === 'merged' ? 'done' : it.stuck && !waitsOnSession(it) ? (it.stuck.sev === 'high' ? 'bad' : 'warn') : 'now';
    return `<ol class="trail">${labels
      .map((l, i) => {
        const t = i < at ? when(i) : undefined;
        const cls = i < at ? 'done' : i === at ? nowCls : 'todo';
        const time = i < at ? (t ? hhmm(t) : '') : i === at ? (it.stage === 'merged' ? hhmm(it.since) : `for ${dur(nowMs - Date.parse(it.since))}`) : '';
        return `<li class="${cls}">${l}${time ? `<span class="t">${esc(time)}</span>` : ''}</li>`;
      })
      .join('')}</ol>`;
  };
  const runState = (r: { state: string; conclusion: string | null }) =>
    r.state === 'done' ? (r.conclusion === 'failure' || r.conclusion === 'timed_out' ? 'failed' : 'done') : r.state;

  if (d.kind === 'issue') {
    const it = d.item;
    const alert = it.stuck
      ? `<div class="alert ${esc(it.stuck.sev)}"><b>${waitsOnSession(it) ? 'Waits on a session agent' : it.stuck.sev === 'high' ? 'Stuck' : 'Needs you'}</b> · ${esc(it.stuck.why)}` +
        `<div class="cmd"><code>${esc(it.stuck.fix)}</code><button type="button" data-copy="${esc(it.stuck.fix)}">Copy</button></div></div>`
      : '';
    const checks =
      it.pr === null
        ? ''
        : `<h4>Checks on PR #${esc(it.pr)}</h4>` + (d.checkRuns.length ? steps(d.checkRuns) : '<p class="dim">No checks read.</p>');
    const runs = d.runs.length
      ? `<ul class="steps">${d.runs
          .map((r) => `<li class="clickable" data-open="${esc(r.id)}"><span style="color:${C.run}">■</span><span>${esc(r.job)} · ${esc(runState(r))}</span><span class="dim">${esc(hhmm(r.start))} · ${esc(dur((r.end ? Date.parse(r.end) : nowMs) - Date.parse(r.start)))}</span></li>`)
          .join('')}</ul>`
      : '<p class="dim">None in the last 24 hours.</p>';
    return (
      head(`Issue · ${it.project}`, C.run, `#${it.issue} ${it.title}`) +
      `<div class="links">${ext(gh(it.repo, `issues/${it.issue}`), `Issue #${it.issue}`)}${it.pr === null ? '' : ext(gh(it.repo, `pull/${it.pr}`), `PR #${it.pr}`)}</div>` +
      alert +
      `<h4>Path to merge</h4>${trail(it)}${checks}<h4>Agent runs for #${esc(it.issue)}</h4>${runs}`
    );
  }
  if (d.kind === 'run') {
    const r = d.run;
    const st = runState(r);
    const word = st === 'done' ? '✓ done' : st === 'failed' ? '✕ failed' : st;
    const end = r.end ? Date.parse(r.end) : nowMs;
    const pr = r.pr ?? d.item?.pr ?? null;
    // A plain hash link: the browser sets location.hash, which opens the issue's drawer, and the keyboard reaches it.
    const issue = d.item ? `<a class="btn" href="#${esc(encodeURIComponent(d.item.id))}">Issue #${esc(d.item.issue)}</a>` : '';
    const u = r.usage;
    const usage =
      `<h4>Usage</h4>` +
      (u
        ? `<div class="meter"><div><b>${esc(u.turns)}</b><span>turns</span></div><div><b>${esc(k(u.input))}</b><span>tokens in</span></div>` +
          `<div><b>${esc(k(u.output))}</b><span>tokens out</span></div><div><b>$${esc(u.costUsd.toFixed(2))}</b><span>cost</span></div></div>`
        : `<p class="dim">${r.state === 'done' ? 'not reported' : 'not reported until the run ends'}</p>`);
    return (
      head(`Agent run · ${r.job} · ${r.project}`, C.run, r.title) +
      `<div class="dim">${esc(word)} · ${esc(hhmm(r.start))}–${r.end ? esc(hhmm(r.end)) : 'now'} (${esc(dur(end - Date.parse(r.start)))})</div>` +
      `<div class="links">${ext(r.url, 'Job log')}${issue}${pr === null ? '' : ext(gh(r.repo, `pull/${pr}`), `PR #${pr}`)}</div>` +
      (r.state === 'working' && r.step ? `<h4>Right now</h4><div class="act">${esc(r.step)}</div>` : '') +
      usage +
      `<h4>Steps</h4>${d.steps.length ? steps(d.steps) : '<p class="dim">No steps yet.</p>'}` +
      (d.item ? `<h4>Issue #${esc(d.item.issue)}: path to merge</h4>${trail(d.item)}` : '')
    );
  }
  const s = d.session;
  const label = s.kind === 'codex' ? 'Codex session' : 'Claude session';
  const started = s.segments[s.segments.length - 1]?.start ?? s.lastWrite;
  const u = d.detail?.usage ?? null;
  const usage = u
    ? `<h4>Usage</h4><div class="meter"><div><b>${esc(u.turns)}</b><span>turns</span></div><div><b>${esc(k(u.tokensIn))}</b><span>tokens in</span></div>` +
      `<div><b>${esc(k(u.tokensOut))}</b><span>tokens out</span></div><div><b>${esc(k(u.context))}</b><span>context now</span></div>` +
      (u.model ? `<div><b>${esc(u.model)}</b><span>model</span></div>` : '') +
      `</div>`
    : '';
  const activity = d.detail?.activity ?? [];
  return (
    head(`${label} · ${s.project}`, (C as Record<string, string>)[s.kind], s.title) +
    `<div class="dim">${esc(s.state)} · started ${esc(hhmm(started))} · ${s.state === 'working' ? `running ${esc(dur(nowMs - Date.parse(started)))}` : `last write ${esc(dur(nowMs - Date.parse(s.lastWrite)))} ago`}</div>` +
    `<h4>Session</h4><dl class="kv"><dt>Folder</dt><dd class="mono">${esc(s.cwd ?? '–')}</dd><dt>Subagents</dt><dd>${esc(s.subagents)} working</dd>` +
    `<dt>Transcript</dt><dd class="mono dim">${esc(d.detail?.transcript ?? '–')}</dd></dl>` +
    usage +
    `<h4>Latest activity</h4>` +
    (activity.length ? `<div class="tx">${activity.map((e) => `<div class="m ${esc(e.who)}"><div class="who">${esc(e.who)}</div>${esc(e.text)}</div>`).join('')}</div>` : '<p class="dim">Nothing read yet.</p>')
  );
}

/** The drawer's routing, on the document's listeners: `location.hash = <id>` opens it (so a reload or a shared
 * link reopens it); Back, Esc, the close button or a click on the dim background closes it. Anything with
 * `data-open` opens its id. Returns the refresh the page calls every 10 s: it fetches the open item again and
 * keeps the drawer's scroll. Self-contained: the page ships its source. */
export function wireDrawer(win: Window, render: typeof renderDrawer, nowMs: () => number): () => Promise<void> {
  const doc = win.document;
  const dr = doc.getElementById('drawer') as HTMLElement;
  const scrim = doc.getElementById('scrim') as HTMLElement;
  const current = () => {
    try {
      return decodeURIComponent(win.location.hash.slice(1));
    } catch {
      return '';
    }
  };
  let seq = 0;
  const show = async (keepScroll: boolean) => {
    const id = current();
    const mine = ++seq;
    if (!id) {
      dr.classList.remove('open');
      scrim.classList.remove('open');
      dr.innerHTML = '';
      return;
    }
    let detail = null;
    try {
      const res = await win.fetch(`/api/item/${encodeURIComponent(id)}`);
      detail = res.ok ? await res.json() : null;
    } catch {
      // pulse is not answering: keep what the drawer shows on a refresh, and say so on an open
      if (keepScroll || mine !== seq) return;
      dr.innerHTML = `<button type="button" class="btn close" data-close>Esc ✕</button><h3>pulse is not answering</h3><p class="dim">Is it still running? The drawer opens again on the next refresh.</p>`;
      dr.classList.add('open');
      scrim.classList.add('open');
      return;
    }
    if (mine !== seq) return;
    const top = dr.scrollTop;
    dr.innerHTML = render(id, detail, nowMs());
    dr.classList.add('open');
    scrim.classList.add('open');
    dr.scrollTop = keepScroll ? top : 0;
  };
  const close = () => {
    // Replace, not push: Back after a close must not reopen the drawer it closed.
    win.history.replaceState(null, '', win.location.pathname + win.location.search);
    void show(false);
  };
  doc.addEventListener('click', (e) => {
    const t = e.target as Element | null;
    if (!t?.closest) return;
    if (t.closest('[data-copy]') || t.closest('a[href]')) return;
    if (t.closest('[data-close]') || t === scrim) return close();
    const o = t.closest('[data-open]') as HTMLElement | null;
    if (o?.dataset.open) win.location.hash = o.dataset.open;
  });
  doc.addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Escape' && current()) close();
  });
  win.addEventListener('hashchange', () => void show(false));
  void show(false);
  return () => (current() ? show(true) : Promise.resolve());
}

const CSS = `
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

/** The whole page: the first reading rendered in place, then the browser re-renders every 10 s. */
export function renderPage(state: PulseState, nowMs: number): string {
  const json = JSON.stringify(state).replace(/</g, '\\u003c');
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
