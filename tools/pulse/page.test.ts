import { describe, expect, it } from 'vitest';
import { renderBody, renderPage, wire } from './page.js';
import { sampleState } from './sample.js';
import { makeState } from './state.js';

const now = new Date('2026-01-02T12:00:00Z');

describe('the page with pulse --sample', () => {
  const state = sampleState(now);
  const html = renderBody(state, now.getTime());

  it('is the same on every run (seeded)', () => {
    expect(renderBody(sampleState(now), now.getTime())).toBe(html);
  });

  it('renders header, hero, Needs you, Pipeline, Now and the timeline, in that order, marked SAMPLE DATA', () => {
    expect(html).toContain('<header><h1>pulse <span class="sample">SAMPLE DATA</span></h1>');
    expect(html).toContain('repos</span>');
    expect(html).toContain('GitHub API calls left: 4987');
    const at = ['<header>', '<section id="hero">', '<section id="needs">', '<section id="pipeline">', '<section id="now">', '<section id="day">'].map((s) => html.indexOf(s));
    expect(at.every((n) => n >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(html).toContain('<section id="day"><h2>Last 24 hours, by project</h2><svg');
  });

  it('opens the hero with the verdict, then working now, issues in flight, merged in 24 h and runner time', () => {
    const hero = html.slice(html.indexOf('<section id="hero">'), html.indexOf('<section id="needs">'));
    const stuck = state.items.filter((i) => i.stuck);
    const high = stuck.filter((i) => i.stuck!.sev === 'high').length;
    expect(hero).toContain(`<div class="verdict bad"><b>${stuck.length} stuck</b><span>${high} blocked on nothing but a nudge · ${stuck.length - high} need your decision</span></div>`);
    expect(hero).toMatch(/<b>4<\/b><span>working now<\/span><small>2 agent runs · 2 sessions \(\+2 subagents\)<\/small>/);
    const inFlight = state.items.filter((i) => i.stage !== 'merged');
    expect(hero).toContain(`<b>${inFlight.length}</b><span>issues in flight</span><small>2 queued · ${inFlight.filter((i) => i.pr !== null).length} in PR</small>`);
    expect(hero).toContain(`<b>6</b><span>merged in 24 h</span><svg class="spark"`);
    expect([...hero.matchAll(/<rect [^>]*fill="([^"]+)"/g)].map((m) => m[1])).toEqual([...Array(6).fill('#444'), '#efefef']);
    expect(hero).toMatch(/<b>\d+\.\dh<\/b><span>runner time in 24 h<\/span><small>26 agent runs finished · 1 waiting<\/small>/);
    expect(hero).not.toContain('legend');
    expect(html).toMatch(/<section id="day">.*<ul class="legend">/s);
  });

  it('lists every stuck item in Needs you, high first then oldest, with its fix and a Copy button', () => {
    const needs = html.slice(html.indexOf('<section id="needs">'), html.indexOf('<section id="pipeline">'));
    const rows = [...needs.matchAll(/<div class="row" data-open="([^"]+)"><i class="sev (high|med)">/g)].map((m) => [m[1], m[2]]);
    expect(rows.length).toBeGreaterThanOrEqual(5);
    expect(needs).toContain(`<h2>Needs you <span class="count">${rows.length}</span></h2>`);
    const sevs = rows.map((r) => r[1]);
    expect(sevs).toEqual([...sevs].sort());
    const since = (id: string) => Date.parse(state.items.find((i) => i.id === id)!.since);
    const highs = rows.filter((r) => r[1] === 'high').map((r) => since(r[0]));
    expect(highs).toEqual([...highs].sort((a, b) => a - b));
    const meds = rows.filter((r) => r[1] === 'med').map((r) => since(r[0]));
    expect(meds.length).toBeGreaterThan(1);
    expect(meds).toEqual([...meds].sort((a, b) => a - b));
    expect(needs).toContain('<div class="proj">acorn</div><div class="what">#39 · PR #52</div>');
    expect(needs).toContain('<code>gh pr edit 52 --repo example/acorn --add-label agent-review</code><button type="button" data-copy="gh pr edit 52 --repo example/acorn --add-label agent-review">Copy</button>');
  });

  it('draws the Pipeline grid with a column per stage group, a row per project, and every chip style', () => {
    const pipe = html.slice(html.indexOf('<section id="pipeline">'), html.indexOf('<section id="now">'));
    expect(pipe).toContain('<h2>Pipeline <small>ready-for-agent → run → draft PR → agent-review → merge</small></h2>');
    const heads = [...pipe.matchAll(/<div class="colh( you)?"><span>([^<]+)<\/span><b>(\d+)<\/b>/g)].map((m) => `${m[2]}${m[1] ? '!' : ''} ${m[3]}`);
    expect(heads).toEqual(['Queued 2', 'Building 2', 'PR checks 2', 'Review 3', 'Needs you! 2', 'Merging 1', 'Merged 24h 6']);
    expect([...pipe.matchAll(/<div class="rowh">([^<]+)</g)].map((m) => m[1])).toEqual(['acorn', 'birch-app', 'cedar-api', 'driftwood']);
    const chips = new Map([...pipe.matchAll(/<span class="chip([^"]*)" data-open="([^"]+)" data-tip="([^"]*)"><b>#(\d+)<\/b><span>([^<]+)<\/span>/g)].map((m) => [m[2], { cls: m[1].trim(), tip: m[3], age: m[5] }]));
    expect(chips.size).toBe(state.items.length);
    expect(chips.get('example/acorn#39')).toMatchObject({ cls: 'stuck', age: '2h 10m' });
    expect(chips.get('example/birch-app#15')?.cls).toBe('warn');
    expect(chips.get('example/acorn#44')?.cls).toBe('live');
    expect(chips.get('example/birch-app#21')?.cls).toBe('blocked');
    expect(chips.get('example/acorn#36')?.cls).toBe('done');
    expect(chips.get('example/acorn#39')?.tip).toBe('#39 Retry webhook on 502&#10;PR #52&#10;in stage 2h 10m&#10;⚠ Green for 2h 10m; waiting on nothing but the agent-review label'.replace(/&#10;/g, '\n'));
    expect(chips.get('example/birch-app#21')?.tip).toContain('blocked by #18');
    expect(chips.get('example/acorn#36')?.tip).toContain('merged 3h 0m ago');
    // Oldest first in each cell: acorn's two building items.
    expect(pipe.indexOf('data-open="example/acorn#42"')).toBeLessThan(pipe.indexOf('data-open="example/acorn#44"'));
    expect(pipe).not.toContain('<title>');
  });

  it('orders the Now cards working, waiting, idle, oldest first, with elapsed time', () => {
    const states = [...html.matchAll(/class="card (\w+)"[^>]*>.*?<span class="state[^"]*">([^<]+)<\/span>/g)].map((m) => m[2]);
    expect(states).toEqual(['working 1h 30m', 'working 25m', 'working 11m', 'working 3m', 'waiting 4h 52m', 'idle 7m']);
    expect(html).toContain('<span class="job">Claude session · 2 subagents</span>');
    expect(html).toContain('<h2>Now <small>1 agent runs waiting · 1 sessions idle (waiting on you)</small></h2>');
    expect(html).toContain('href="https://github.com/example/acorn/actions"');
  });

  it('draws a lane per project and marks failed runs in words, not only colour', () => {
    expect([...html.matchAll(/class="lane-label"[^>]*>([^<]+)</g)].map((m) => m[1]).sort()).toEqual(['acorn', 'birch-app', 'cedar-api', 'driftwood']);
    const failed = [...html.matchAll(/<rect class="bar run failed"[^>]*stroke="#dc3c3d"[^>]*><title>([^<]*)<\/title>/g)];
    expect(failed.length).toBeGreaterThan(0);
    for (const f of failed) expect(f[1]).toContain('✕ failed');
    expect(html).toMatch(/<rect class="bar run"[^>]*opacity="0.35"/);
    expect(html).toContain('stroke-dasharray="4 3"');
  });

  it('labels the gridlines on the clock’s 3-hour marks', () => {
    const labels = [...html.matchAll(/<text x="[\d.]+" y="10" fill="#9c9c9c" font-size="10">(\d\d):(\d\d)<\/text>/g)];
    expect(labels.length).toBeGreaterThanOrEqual(7);
    for (const [, h, m] of labels) expect([Number(h) % 3, m]).toEqual([0, '00']);
  });
});

describe('the Now cards', () => {
  const state = sampleState(now);
  const html = renderBody(state, now.getTime());

  it('turns the state red for an agent run waiting over 30 minutes, not under', () => {
    expect(html).toContain('<span class="state late">waiting 4h 52m</span>');
    const s = sampleState(now);
    const q = s.runs.find((r) => r.state === 'waiting')!;
    q.start = new Date(now.getTime() - 20 * 60_000).toISOString();
    expect(renderBody(s, now.getTime())).toContain('<span class="state">waiting 20m</span>');
  });

  it('adds the issue and the pull request to an agent run’s job line', () => {
    expect(html).toContain('<span class="job">build · #44</span>');
    expect(html).toContain('<span class="job">review · #27 · PR #61</span>');
  });

  it('shows a Codex session with no title as its folder, saying "Codex session" once', () => {
    const codex = html.match(/<div class="card working" style="border-left-color:#00a888">.*?<\/div>/)![0];
    expect(codex.match(/Codex session/g)).toHaveLength(1);
    expect(codex).toContain('<span class="title">cedar-api</span>');
  });

  it('shows a Codex session with no title and no folder as its project', () => {
    const s = sampleState(now);
    const c = s.sessions.find((x) => x.kind === 'codex')!;
    c.cwd = null;
    c.project = 'elm';
    const codex = renderBody(s, now.getTime()).match(/<div class="card working" style="border-left-color:#00a888">.*?<\/div>/)![0];
    expect(codex).toContain('<span class="title">elm</span>');
  });

  it('matches a run on a pull request by that pull request only, not by a title another issue shares', () => {
    const s = sampleState(now);
    const w = s.runs.find((r) => r.id === 'sample#w1')!;
    w.pr = 999;
    const out = renderBody(s, now.getTime());
    expect(out).toContain('<span class="job">build · PR #999</span>');
    expect(out).not.toContain('<span class="job">build · #44');
    expect(out).toContain('<span class="chip" data-open="example/acorn#44"');
  });
});

describe('renderBody', () => {
  it('sums agent-run time inside the 24-hour window, leaving out waiting runs', () => {
    const s = sampleState(now);
    const t = (minAgo: number) => new Date(now.getTime() - minAgo * 60_000).toISOString();
    const base = { kind: 'run' as const, project: 'acorn', repo: 'example/acorn', job: 'build', title: 'x', url: '', pr: null };
    s.runs = [
      { ...base, id: 'a', state: 'done', conclusion: 'success', start: t(26 * 60), end: t(23 * 60) }, // 1 h inside
      { ...base, id: 'b', state: 'working', conclusion: null, start: t(30), end: null }, // 0.5 h
      { ...base, id: 'c', state: 'waiting', conclusion: null, start: t(120), end: null }, // not counted
    ];
    expect(renderBody(s, now.getTime())).toContain('<b>1.5h</b><span>runner time in 24 h</span><small>1 agent runs finished · 1 waiting</small>');
  });

  it('keeps a stuck chip’s red edge when an agent run is also on it', () => {
    const s = sampleState(now);
    const it44 = s.items.find((i) => i.id === 'example/acorn#44')!;
    it44.stuck = { sev: 'high', why: 'w', fix: 'f' };
    const out = renderPage(s, now.getTime());
    expect(out).toContain('<span class="chip stuck live" data-open="example/acorn#44"');
    expect(out).toContain('.chip.stuck.live{box-shadow:inset 3px 0 0 #dc3c3d,inset 6px 0 0 #338ced}');
  });

  it('with no items, says Nothing is stuck and Nothing in the pipeline, and the verdict is All moving', () => {
    const s = sampleState(now);
    s.items = [];
    const html = renderBody(s, now.getTime());
    expect(html).toContain('<div class="verdict good"><b>All moving</b><span>Nothing waiting on you</span></div>');
    expect(html).toContain('<h2>Needs you <span class="count">0</span></h2><p class="allclear">Nothing is stuck.</p>');
    expect(html).toContain('<p class="quiet">Nothing in the pipeline.</p>');
  });

  it('shows a reading message, not zeros, before the first reading', () => {
    const html = renderBody(makeState({ sample: false, ready: false, repoCount: 0, rateRemaining: null, errors: [], runs: [], sessions: [], items: [], merged7d: [] }, now), now.getTime());
    expect(html).toContain("Reading GitHub and this machine's sessions…");
    expect(html).not.toContain('working now');
  });

  it('shows source errors in one line without hiding the rest, and escapes what it shows', () => {
    const state = sampleState(now);
    state.errors = ['github: GitHub 502 for /user/repos'];
    state.runs[0].title = '<img src=x onerror=alert(1)>';
    const html = renderBody(state, now.getTime());
    expect(html).toContain('<p class="errors">github: GitHub 502 for /user/repos</p>');
    expect(html).toContain('working now');
    expect(html).not.toContain('<img');
  });

  it('is self-contained, so the source the page ships to the browser renders the same', () => {
    const shipped = new Function(`return ${renderBody.toString()}`)() as typeof renderBody;
    const state = sampleState(now);
    expect(shipped(state, now.getTime())).toBe(renderBody(state, now.getTime()));
  });
});

describe('wire', () => {
  // A fake window: just enough DOM for the two document listeners.
  const fake = () => {
    const listeners: Record<string, (e: unknown) => void> = {};
    const timers: (() => void)[] = [];
    const copied: string[] = [];
    const tip = { hidden: true, textContent: '', style: {} as Record<string, string>, getBoundingClientRect: () => ({ width: 100, height: 40 }) };
    const win = {
      innerWidth: 800,
      innerHeight: 600,
      setTimeout: (f: () => void) => timers.push(f),
      navigator: { clipboard: { writeText: async (t: string) => void copied.push(t) } },
      document: { addEventListener: (k: string, f: (e: unknown) => void) => (listeners[k] = f), getElementById: (id: string) => (id === 'tip' ? tip : null) },
    };
    wire(win as unknown as Window);
    return { listeners, timers, copied, tip };
  };
  const target = (attrs: Record<string, string>) => {
    const el = { dataset: attrs, textContent: 'Copy', closest: (sel: string) => (sel === '[data-copy]' ? ('copy' in attrs ? el : null) : 'tip' in attrs ? el : null) };
    return el;
  };

  it('copies the command, says Copied, and says Copy again a second later', async () => {
    const f = fake();
    const button = target({ copy: 'gh pr edit 52 --repo o/acorn --add-label agent-review' });
    let stopped = false;
    f.listeners.click({ target: button, stopPropagation: () => (stopped = true) });
    await Promise.resolve();
    await Promise.resolve();
    expect(f.copied).toEqual(['gh pr edit 52 --repo o/acorn --add-label agent-review']);
    expect(stopped).toBe(true);
    expect(button.textContent).toBe('Copied');
    f.timers.forEach((t) => t());
    expect(button.textContent).toBe('Copy');
  });

  it('shows a data-tip in the one shared #tip element, kept on screen, and hides it elsewhere', () => {
    const f = fake();
    f.listeners.mousemove({ target: target({ tip: '#39 Retry\nPR #52' }), clientX: 750, clientY: 100 });
    expect(f.tip).toMatchObject({ hidden: false, textContent: '#39 Retry\nPR #52', style: { left: '692px', top: '114px' } });
    f.listeners.mousemove({ target: target({}), clientX: 10, clientY: 10 });
    expect(f.tip.hidden).toBe(true);
  });
});

describe('renderPage', () => {
  it('ships wire and the shared tooltip element', () => {
    const page = renderPage(sampleState(now), now.getTime());
    expect(page).toContain('<div id="tip" hidden></div>');
    expect(page).toContain(`(${wire.toString()})(window);`);
  });

  it('embeds the reading safely and refreshes from /api/state every 10 s', () => {
    const state = sampleState(now);
    state.runs[0].title = '</script><script>alert(1)</script>';
    const page = renderPage(state, now.getTime());
    expect(page.match(/<\/script>/g)).toHaveLength(1);
    expect(page).toContain("fetch('/api/state')");
    expect(page).toContain('}, 10000);');
  });
});
