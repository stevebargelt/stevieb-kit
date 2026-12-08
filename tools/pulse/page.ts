// The page. renderBody is self-contained (no imports, no outside names) because the page ships its source
// to the browser, which re-renders from /api/state every 10 s: one renderer, server and browser alike.

import type { PulseState } from './state.js';

/** The HTML inside <main> for a reading. Must not reference anything outside its own body. */
export function renderBody(state: PulseState, nowMs: number): string {
  const C = { run: '#338ced', claude: '#e76624', codex: '#00a888', critical: '#dc3c3d', ink: '#efefef', ink2: '#9c9c9c', surface: '#191919' };
  const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const dur = (ms: number) => {
    const m = Math.max(0, Math.round(ms / 60000));
    return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
  };
  const hhmm = (iso: string | number) => new Date(iso).toTimeString().slice(0, 5);
  const ago = (iso: string) => nowMs - Date.parse(iso);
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
  const finished = state.runs.filter((r) => r.state === 'done').length;
  const items = state.items;
  const from = nowMs - 24 * 3600_000;
  // The item an agent run is on: the pull request it runs on, else (a run on no PR) the issue whose title it carries.
  const itemOf = (r: PulseState['runs'][number]) => items.find((i) => i.repo === r.repo && (r.pr !== null ? i.pr === r.pr : i.title === r.title));

  // Hero: the verdict, then four numbers.
  const stuck = items
    .filter((i) => i.stuck)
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
    (stuck.length
      ? `<div class="verdict bad"><b>${stuck.length} stuck</b><span>${high} blocked on nothing but a nudge · ${stuck.length - high} need your decision</span></div>`
      : `<div class="verdict good"><b>All moving</b><span>Nothing waiting on you</span></div>`) +
    `<div class="stat"><b>${runsWorking.length + sessWorking.length}</b><span>working now</span>` +
    `<small>${runsWorking.length} agent runs · ${sessWorking.length} sessions (+${subs} subagents)</small></div>` +
    `<div class="stat"><b>${inFlight.length}</b><span>issues in flight</span>` +
    `<small>${items.filter((i) => i.stage === 'queued').length} queued · ${inFlight.filter((i) => i.pr !== null).length} in PR</small></div>` +
    `<div class="stat"><b>${mergedNow}</b><span>merged in 24 h</span>${spark}</div>` +
    `<div class="stat"><b>${(runnerMs / 3600_000).toFixed(1)}h</b><span>runner time in 24 h</span>` +
    `<small>${finished} agent runs finished · ${runsWaiting.length} waiting</small></div></section>`;

  // Needs you: every stuck item, high first, then the longest stuck.
  const needs =
    `<section id="needs"><h2>Needs you <span class="count">${stuck.length}</span></h2>` +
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
    ['merging', 'Merging', ['merging']],
    ['merged', 'Merged 24h', ['merged']],
  ];
  const working = runsWorking.map(itemOf);
  const chip = (i: (typeof items)[number]) => {
    const cls = [
      i.stuck ? (i.stuck.sev === 'high' ? 'stuck' : 'warn') : '',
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
      (i.stuck ? `\n⚠ ${i.stuck.why}` : '');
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
    (items.length ? `<div class="grid">${cells}</div>` : '<p class="quiet">Nothing in the pipeline.</p>') +
    `</section>`;

  const order: Record<string, number> = { working: 0, waiting: 1, idle: 2 };
  const cards = [
    ...state.runs
      .filter((r) => r.state !== 'done')
      .map((r) => {
        const it = itemOf(r);
        const pr = r.pr ?? it?.pr ?? null;
        const job = r.job + (it ? ` · #${it.issue}` : '') + (pr === null ? '' : ` · PR #${pr}`);
        return { kind: 'run', state: r.state, start: r.start, project: r.project, job, title: r.title, url: r.url };
      }),
    ...state.sessions
      .filter((s) => s.state !== 'ended')
      .map((s) => ({
        kind: s.kind,
        state: s.state,
        start: s.state === 'idle' ? s.lastWrite : (s.segments[s.segments.length - 1]?.start ?? s.lastWrite),
        project: s.project,
        job: (s.kind === 'codex' ? 'Codex session' : 'Claude session') + (s.subagents ? ` · ${s.subagents} subagent${s.subagents === 1 ? '' : 's'}` : ''),
        // A Codex session has no title of its own: show its folder, and say "Codex session" only on the job line.
        title: s.kind === 'codex' && s.title === 'Codex session' ? ((s.cwd ?? '').split('/').filter(Boolean).pop() ?? s.project) : s.title,
        url: '',
      })),
  ].sort((a, b) => order[a.state] - order[b.state] || Date.parse(a.start) - Date.parse(b.start));
  const card = (c: (typeof cards)[number]) => {
    const late = c.state === 'waiting' && ago(c.start) > 30 * 60_000;
    const inner =
      `<span class="project">${esc(c.project)}</span><span class="job">${esc(c.job)}</span>` +
      `<span class="state${late ? ' late' : ''}">${esc(c.state)} ${esc(dur(ago(c.start)))}</span><span class="title">${esc(c.title)}</span>`;
    const attrs = `class="card ${esc(c.state)}" style="border-left-color:${(C as Record<string, string>)[c.kind]}"`;
    return c.url ? `<a ${attrs} href="${esc(c.url)}">${inner}</a>` : `<div ${attrs}>${inner}</div>`;
  };
  const now =
    `<section id="now"><h2>Now <small>${runsWaiting.length} agent runs waiting · ${sessIdle.length} sessions idle (waiting on you)</small></h2>` +
    (cards.length ? `<div class="cards">${cards.map(card).join('')}</div>` : '<p class="quiet">Nothing working or waiting.</p>') +
    `</section>`;

  const W = 1000;
  const LABEL = 140;
  const ROW = 14;
  const GAP = 10;
  const x = (t: number) => LABEL + ((Math.max(t, from) - from) / (nowMs - from)) * (W - LABEL);
  let y = 22;
  let svg = '';
  // Gridlines on the clock's 3-hour marks (00:00, 03:00, …, local time), so their labels stay put between refreshes.
  const grid = new Date(from);
  grid.setMinutes(0, 0, 0);
  while (grid.getTime() < from || grid.getHours() % 3) grid.setHours(grid.getHours() + 1);
  for (; grid.getTime() < nowMs; grid.setHours(grid.getHours() + 3)) {
    const t = grid.getTime();
    svg += `<line x1="${x(t)}" x2="${x(t)}" y1="14" y2="100%" stroke="#2a2a2a"/>`;
    if (nowMs - t > 1800_000) svg += `<text x="${x(t) + 2}" y="10" fill="${C.ink2}" font-size="10">${esc(hhmm(t))}</text>`;
  }
  for (const lane of state.lanes) {
    const height = Math.max(1, lane.rows) * ROW;
    svg += `<text class="lane-label" x="0" y="${y + 11}" fill="${C.ink}" font-size="12">${esc(lane.project)}</text>`;
    for (const b of lane.bars) {
      const s = Date.parse(b.start);
      const e = b.end ? Date.parse(b.end) : nowMs;
      const x1 = x(s);
      const w = Math.max(2, x(e) - x1);
      const tip =
        `${lane.project} · ${b.label}\n${b.title}\n${hhmm(s)}–${b.end ? hhmm(e) : 'now'} (${dur(e - s)})\n${b.state}` +
        (b.failed ? '\n✕ failed' : '');
      const stroke = b.failed ? ` stroke="${C.critical}" stroke-width="2"` : b.state === 'working' ? ` stroke="${C.ink}" stroke-width="1"` : '';
      const op = b.state === 'waiting' ? ' opacity="0.35"' : '';
      svg += `<rect class="bar ${esc(b.kind)}${b.failed ? ' failed' : ''}" x="${x1.toFixed(1)}" y="${y + b.row * ROW + 1}" width="${w.toFixed(1)}" height="${ROW - 3}" rx="2" fill="${(C as Record<string, string>)[b.kind]}"${op}${stroke}><title>${esc(tip)}</title></rect>`;
    }
    y += height + GAP;
  }
  svg += `<line x1="${W}" x2="${W}" y1="14" y2="${y}" stroke="${C.ink}" stroke-dasharray="4 3"/><text x="${W - 24}" y="10" fill="${C.ink}" font-size="10">now</text>`;
  const chart =
    `<section id="day"><h2>Last 24 hours, by project</h2>` +
    (state.lanes.length ? `<svg viewBox="0 0 ${W + 2} ${y}" width="100%" role="img" aria-label="Activity by project over the last 24 hours">${svg}</svg>` : '<p class="quiet">No activity in the last 24 hours.</p>') +
    `<ul class="legend"><li><i style="background:${C.run}"></i>Agent run</li><li><i style="background:${C.claude}"></i>Claude session</li>` +
    `<li><i style="background:${C.codex}"></i>Codex session</li></ul></section>`;
  return header + hero + needs + pipeline + now + chart;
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
#pipeline .grid{display:grid;grid-template-columns:130px repeat(7,1fr);gap:1px;background:#2c2c2c;border:1px solid #2c2c2c;border-radius:8px;overflow:hidden}
#pipeline .grid>div{background:#191919;padding:8px;min-height:40px}
#pipeline .colh{font-size:12px;color:#9c9c9c;display:flex;justify-content:space-between;align-items:baseline;background:#131313!important}
#pipeline .colh b{color:#efefef}#pipeline .colh.you b,#pipeline .colh.you span{color:#e0a526}
#pipeline .rowh{font-weight:600}#pipeline .cell{display:flex;flex-wrap:wrap;gap:4px;align-content:flex-start}
.chip{display:inline-flex;gap:6px;align-items:baseline;background:#222;border:1px solid #333;border-radius:5px;padding:2px 7px;font-size:12px}
.chip span{color:#9c9c9c}.chip.stuck{border-color:#dc3c3d;box-shadow:inset 3px 0 0 #dc3c3d}.chip.warn{border-color:#e0a526}
.chip.live{box-shadow:inset 3px 0 0 #338ced}.chip.stuck.live{box-shadow:inset 3px 0 0 #dc3c3d,inset 6px 0 0 #338ced}.chip.blocked{border-style:dashed}.chip.done{opacity:.55}
#tip{position:fixed;z-index:9;pointer-events:none;white-space:pre-line;background:#000;border:1px solid #3a3a3a;border-radius:6px;padding:6px 8px;font-size:12px;max-width:320px}
.legend{list-style:none;display:flex;gap:12px;margin:8px 0 0;padding:0;color:#9c9c9c}.legend i{display:inline-block;width:10px;height:10px;margin-right:5px;border-radius:2px}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px}
.card{display:flex;flex-direction:column;background:#222;border:1px solid #333;border-left:4px solid;border-radius:6px;padding:8px;color:#efefef;text-decoration:none}
.card.waiting{border-style:dashed}.card.idle{opacity:.6}.card .job,.card .state{color:#9c9c9c}.card .state.late{color:#dc3c3d}.card .project{font-weight:600}
.quiet,.loading{color:#9c9c9c}`;

/** The whole page: the first reading rendered in place, then the browser re-renders every 10 s. */
export function renderPage(state: PulseState, nowMs: number): string {
  const json = JSON.stringify(state).replace(/</g, '\\u003c');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>pulse</title><style>${CSS}</style></head><body><main id="root">${renderBody(state, nowMs)}</main><div id="tip" hidden></div>
<script>
const renderBody = ${renderBody.toString()};
(${wire.toString()})(window);
let state = ${json};
const paint = () => { document.getElementById('root').innerHTML = renderBody(state, Date.now()); };
setInterval(async () => { try { state = await (await fetch('/api/state')).json(); } catch {} paint(); }, 10000);
</script></body></html>`;
}
