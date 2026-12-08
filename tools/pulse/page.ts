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
  const hero =
    `<section id="hero"><div class="big"><b>${runsWorking.length + sessWorking.length}</b><span>agents working now</span>` +
    `<small>${runsWorking.length} agent runs · ${sessWorking.length} sessions (+${subs} subagents)</small></div>` +
    `<div><b>${runsWaiting.length}</b><span>agent runs waiting</span></div>` +
    `<div><b>${sessIdle.length}</b><span>sessions idle (waiting on you)</span></div>` +
    `<div><b>${finished}</b><span>agent runs finished in 24 h</span></div>` +
    `<ul class="legend"><li><i style="background:${C.run}"></i>Agent run</li><li><i style="background:${C.claude}"></i>Claude session</li>` +
    `<li><i style="background:${C.codex}"></i>Codex session</li></ul></section>`;

  const order: Record<string, number> = { working: 0, waiting: 1, idle: 2 };
  const cards = [
    ...state.runs.filter((r) => r.state !== 'done').map((r) => ({ kind: 'run', state: r.state, start: r.start, project: r.project, job: r.job, title: r.title, url: r.url })),
    ...state.sessions
      .filter((s) => s.state !== 'ended')
      .map((s) => ({
        kind: s.kind,
        state: s.state,
        start: s.state === 'idle' ? s.lastWrite : (s.segments[s.segments.length - 1]?.start ?? s.lastWrite),
        project: s.project,
        job: (s.kind === 'codex' ? 'Codex session' : 'Claude session') + (s.subagents ? ` · ${s.subagents} subagent${s.subagents === 1 ? '' : 's'}` : ''),
        title: s.title,
        url: '',
      })),
  ].sort((a, b) => order[a.state] - order[b.state] || Date.parse(a.start) - Date.parse(b.start));
  const card = (c: (typeof cards)[number]) => {
    const inner =
      `<span class="project">${esc(c.project)}</span><span class="job">${esc(c.job)}</span>` +
      `<span class="state">${esc(c.state)} ${esc(dur(ago(c.start)))}</span><span class="title">${esc(c.title)}</span>`;
    const attrs = `class="card ${esc(c.state)}" style="border-left-color:${(C as Record<string, string>)[c.kind]}"`;
    return c.url ? `<a ${attrs} href="${esc(c.url)}">${inner}</a>` : `<div ${attrs}>${inner}</div>`;
  };
  const now = `<section id="now"><h2>Now</h2>${cards.length ? `<div class="cards">${cards.map(card).join('')}</div>` : '<p class="quiet">Nothing working or waiting.</p>'}</section>`;

  const W = 1000;
  const LABEL = 140;
  const ROW = 14;
  const GAP = 10;
  const from = nowMs - 24 * 3600_000;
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
    `</section>`;
  return header + hero + now + chart;
}

const CSS = `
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

/** The whole page: the first reading rendered in place, then the browser re-renders every 10 s. */
export function renderPage(state: PulseState, nowMs: number): string {
  const json = JSON.stringify(state).replace(/</g, '\\u003c');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>pulse</title><style>${CSS}</style></head><body><main id="root">${renderBody(state, nowMs)}</main>
<script>
const renderBody = ${renderBody.toString()};
let state = ${json};
const paint = () => { document.getElementById('root').innerHTML = renderBody(state, Date.now()); };
setInterval(async () => { try { state = await (await fetch('/api/state')).json(); } catch {} paint(); }, 10000);
</script></body></html>`;
}
