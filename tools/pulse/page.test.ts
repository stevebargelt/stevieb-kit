import { describe, expect, it } from 'vitest';
import { nextView, renderBody, renderDrawer, renderPage, wire, wireDrawer, wireTimeline, type TimelineView } from './page.js';
import { sampleDetail, sampleState } from './sample.js';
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
    expect(html).toContain('<section id="day"><h2>Timeline</h2><div class="controls">');
    expect(html).toContain('<svg viewBox="0 0 1402 ');
  });

  it('opens the hero with the verdict, then working now, issues in flight, merged in 24 h and runner time', () => {
    const hero = html.slice(html.indexOf('<section id="hero">'), html.indexOf('<section id="needs">'));
    const stuck = state.items.filter((i) => i.stuck && i.stage !== 'session');
    const high = stuck.filter((i) => i.stuck!.sev === 'high').length;
    expect(hero).toContain(`<div class="verdict bad"><b>${stuck.length} stuck</b><span>${high} blocked on nothing but a nudge · ${stuck.length - high} need your decision</span></div>`);
    expect(hero).toMatch(/<b>4<\/b><span>working now<\/span><small>2 agent runs · 2 sessions \(\+2 subagents\)<\/small>/);
    const inFlight = state.items.filter((i) => i.stage !== 'merged');
    expect(hero).toContain(`<b>${inFlight.length}</b><span>issues in flight</span><small>4 queued · ${inFlight.filter((i) => i.pr !== null).length} in PR</small>`);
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
    // A needs-session pull request waits on a session agent, not the owner (#206).
    expect(state.items.find((i) => i.id === 'example/cedar-api#26')?.stage).toBe('session');
    expect(needs).not.toContain('example/cedar-api#26');
    expect(needs).not.toContain('Held for a session agent');
    expect(needs).toContain('<code>gh pr edit 52 --repo example/acorn --add-label agent-review</code><button type="button" data-copy="gh pr edit 52 --repo example/acorn --add-label agent-review">Copy</button>');
  });

  it('draws the Pipeline grid with a column per stage group, a row per project, and every chip style', () => {
    const pipe = html.slice(html.indexOf('<section id="pipeline">'), html.indexOf('<section id="now">'));
    expect(pipe).toContain('<h2>Pipeline <small>ready-for-agent → run → draft PR → agent-review → merge</small></h2>');
    const heads = [...pipe.matchAll(/<div class="colh( you)?"><span>([^<]+)<\/span><b>(\d+)<\/b>/g)].map((m) => `${m[2]}${m[1] ? '!' : ''} ${m[3]}`);
    expect(heads).toEqual(['Queued 4', 'Building 2', 'PR checks 2', 'Review 4', 'Needs you! 2', 'Session agent 1', 'Merging 1', 'Merged 24h 6']);
    expect([...pipe.matchAll(/<div class="rowh">([^<]+)</g)].map((m) => m[1])).toEqual(['acorn', 'birch-app', 'cedar-api', 'driftwood']);
    const chips = new Map([...pipe.matchAll(/<span class="chip([^"]*)" data-open="([^"]+)" data-tip="([^"]*)"><b>#(\d+)<\/b><span>([^<]+)<\/span>/g)].map((m) => [m[2], { cls: m[1].trim(), tip: m[3], age: m[5] }]));
    expect(chips.size).toBe(state.items.length);
    expect(chips.get('example/acorn#39')).toMatchObject({ cls: 'stuck', age: '2h 10m' });
    expect(chips.get('example/birch-app#15')?.cls).toBe('warn');
    // In its own column, not amber: it waits on a session agent, and says why (#206).
    expect(chips.get('example/cedar-api#26')?.cls).toBe('');
    expect(chips.get('example/cedar-api#26')?.tip).toBe('#26 Format on save hook\nPR #60\nin stage 50m\nHeld for a session agent: its owner steps are .claude/ edits, for a session agent to apply');
    const cedar = pipe.slice(pipe.indexOf('<div class="rowh">cedar-api</div>'), pipe.indexOf('<div class="rowh">driftwood</div>'));
    expect([...cedar.matchAll(/<div class="cell">(.*?)<\/div>/gs)][5][1]).toContain('data-open="example/cedar-api#26"');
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
    // A card opens its drawer, where the job log is linked.
    expect(html).toContain('<div class="card working" style="border-left-color:#338ced" data-open="sample#w1">');
  });

  it('draws a lane per project and marks failed runs in words, not only colour', () => {
    expect([...html.matchAll(/class="lane-label"[^>]*>([^<]+)</g)].map((m) => m[1]).sort()).toEqual(['acorn', 'birch-app', 'cedar-api', 'driftwood']);
    const failed = [...html.matchAll(/<rect class="bar run failed" data-open="[^"]+" data-tip="([^"]*)"[^>]*width="([\d.]+)"[^>]*stroke="#dc3c3d"[^>]*\/>(<text class="x")?/g)];
    expect(failed.length).toBeGreaterThan(0);
    for (const f of failed) {
      expect(f[1]).toContain('✕ failed');
      // The ✕ inside the bar when it is at least 10 units wide.
      expect(Boolean(f[3])).toBe(Number(f[2]) >= 10);
    }
    expect(html).toMatch(/<rect class="bar run" [^>]*fill-opacity="0.3" stroke="#338ced" stroke-dasharray="3 2"/);
    expect(html).toContain('stroke-dasharray="4 3"');
  });

  it('labels the gridlines on the clock’s 3-hour marks', () => {
    const labels = [...html.matchAll(/<text class="tick" x="[\d.]+" y="10" fill="#9c9c9c" font-size="10">(\d\d):(\d\d)<\/text>/g)];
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
    const codex = html.match(/<div class="card working" style="border-left-color:#00a888" data-open="s3">.*?<\/div>/)![0];
    expect(codex.match(/Codex session/g)).toHaveLength(1);
    expect(codex).toContain('<span class="title">cedar-api</span>');
  });

  it('shows a Codex session with no title and no folder as its project', () => {
    const s = sampleState(now);
    const c = s.sessions.find((x) => x.kind === 'codex')!;
    c.cwd = null;
    c.project = 'elm';
    const codex = renderBody(s, now.getTime()).match(/<div class="card working" style="border-left-color:#00a888" data-open="s3">.*?<\/div>/)![0];
    expect(codex).toContain('<span class="title">elm</span>');
  });

  it('adds a "right now" line: the step in progress, queued, the latest tool call, or waiting on you', () => {
    const line = (id: string) => new RegExp(`data-open="${id}">.*?(?:<span class="rightnow">([^<]*)</span>)?</div>`).exec(html)?.[1];
    expect(line('sample#w1')).toBe('Run anthropics/claude-code-action@v1');
    expect(line('sample#q1')).toBe('Queued: no runner has picked it up');
    expect(line('s3')).toBe('shell · npm test -- audit');
    expect(line('s2')).toBe('Waiting on you: Which side wins a conflict on `notes`: the server or the device?');
    const s = sampleState(now);
    const idle = s.sessions.find((x) => x.id === 's2')!;
    idle.lastText = 'x'.repeat(200);
    expect(renderBody(s, now.getTime())).toContain(`<span class="rightnow">Waiting on you: ${'x'.repeat(80)}</span>`);
    // Nothing known yet: no line, not an empty one.
    s.runs.find((r) => r.id === 'sample#w1')!.step = null;
    expect(renderBody(s, now.getTime())).toMatch(/data-open="sample#w1"><span class="project">acorn<\/span>.*?<span class="title">Add CSV export to reports<\/span><\/div>/);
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

  it('matches a run on an issue’s earlier partial pull request to that issue', () => {
    const s = sampleState(now);
    const w = s.runs.find((r) => r.id === 'sample#w1')!;
    // acorn #33's open PR is #46; #43 is its merged partial one.
    w.pr = 43;
    expect(renderBody(s, now.getTime())).toContain('<span class="job">build · #33 · PR #43</span>');
  });
});

describe('renderBody', () => {
  it('sums agent-run time inside the 24-hour window, leaving out waiting runs', () => {
    const s = sampleState(now);
    const t = (minAgo: number) => new Date(now.getTime() - minAgo * 60_000).toISOString();
    const base = { kind: 'run' as const, project: 'acorn', repo: 'example/acorn', job: 'build', title: 'x', url: '', pr: null, step: null, usage: null };
    s.runs = [
      { ...base, id: 'a', state: 'done', conclusion: 'success', start: t(26 * 60), end: t(23 * 60) }, // 1 h inside
      { ...base, id: 'b', state: 'working', conclusion: null, start: t(30), end: null }, // 0.5 h
      { ...base, id: 'c', state: 'waiting', conclusion: null, start: t(120), end: null }, // not counted
      { ...base, id: 'd', state: 'done', conclusion: 'success', start: t(3 * 24 * 60), end: t(3 * 24 * 60 - 30) }, // 3 days ago: the timeline's, not the hero's
    ];
    expect(renderBody(s, now.getTime())).toContain('<b>1.5h</b><span>runner time in 24 h</span><small>1 agent runs finished · 1 waiting</small>');
  });

  it('sums agent spend over the runs that ended in the last 24 hours, and counts those that reported nothing', () => {
    const s = sampleState(now);
    const t = (minAgo: number) => new Date(now.getTime() - minAgo * 60_000).toISOString();
    const base = { kind: 'run' as const, project: 'acorn', repo: 'example/acorn', job: 'build', title: 'x', url: '', pr: null, step: null };
    const usage = (costUsd: number) => ({ turns: 10, costUsd, input: 1000, output: 100, durationMs: 60_000 });
    const done = (id: string, endAgo: number, u: ReturnType<typeof usage> | null) => ({ ...base, id, state: 'done' as const, conclusion: 'success', start: t(endAgo + 30), end: t(endAgo), usage: u });
    s.runs = [
      done('a', 60, usage(1.23)),
      done('b', 23 * 60, usage(4.5)),
      done('c', 120, null),
      done('d', 25 * 60, usage(100)), // ended before the window
      { ...base, id: 'e', state: 'working', conclusion: null, start: t(5), end: null, usage: null }, // not ended: neither spend nor unreported
    ];
    expect(renderBody(s, now.getTime())).toContain('<small>3 agent runs finished · 0 waiting</small><small class="spend">$5.73 agent spend (1 run not reported)</small>');
    s.runs = [...s.runs, done('c2', 130, null)];
    expect(renderBody(s, now.getTime())).toContain('$5.73 agent spend (2 runs not reported)</small>');
    s.runs = s.runs.filter((r) => r.id !== 'c2');
    s.runs = s.runs.filter((r) => r.id !== 'c');
    expect(renderBody(s, now.getTime())).toContain('<small class="spend">$5.73 agent spend</small>');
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

  it('shows each repository row with the rule that decides its auto-merge (#107)', () => {
    const s = makeState({ sample: false, ready: true, pipelineReady: true, repoCount: 2, rateRemaining: null, errors: [], runs: [], sessions: [], items: [], merged7d: [],
      repos: [{ repo: 'owner/acorn', rule: 'old' }, { repo: 'owner/birch', rule: 'verification' }] }, now);
    const html = renderBody(s, now.getTime());
    expect(html).toContain('<section id="repos"><h2>Repositories');
    expect(html).toContain('<li data-rule="old"><b>owner/acorn</b> old rule (AGENT_AUTOMERGE)</li>');
    expect(html).toContain('<li data-rule="verification"><b>owner/birch</b> follows Verification setup');
    const none = renderBody(makeState({ sample: false, ready: true, pipelineReady: true, repoCount: 0, repos: [], rateRemaining: null, errors: [], runs: [], sessions: [], items: [], merged7d: [] }, now), now.getTime());
    expect(none).not.toContain('id="repos"');
  });

  it('shows each repository’s holds line, the share held, with the reasons and their median waits in its tooltip (#182)', () => {
    const s = makeState({ sample: false, ready: true, pipelineReady: true, repoCount: 3, rateRemaining: null, errors: [], runs: [], sessions: [], items: [], merged7d: [],
      repos: [
        { repo: 'owner/acorn', rule: 'old', holds: { days: 14, opened: 83, held: 48, reasons: [
          { kind: 'staged-workflow', reason: 'a staged workflow to read', held: 23, merged: 20, medianWaitHours: 40 },
          { kind: 'other', reason: 'iOS change not verified on a simulator', held: 2, merged: 0, medianWaitHours: null },
        ] } },
        { repo: 'owner/birch', rule: 'old', holds: { days: 14, opened: 1, held: 0, reasons: [] } },
        { repo: 'owner/cedar', rule: 'old', holds: { days: 14, opened: 0, held: 0, reasons: [] } },
      ] }, now);
    const html = renderBody(s, now.getTime());
    expect(html).toContain('<b>owner/acorn</b> old rule (AGENT_AUTOMERGE) · <span class="holds" data-tip="a staged workflow to read: 23 held, median 40h 0m to merge (20 merged)\niOS change not verified on a simulator: 2 held, none merged yet">held 48 of 83 pull requests in 14 days (58%)</span></li>');
    expect(html).toContain('<span class="holds" data-tip="nothing held">held 0 of 1 pull request in 14 days (0%)</span>');
    expect(html).toContain('<span class="holds" data-tip="nothing held">no pull requests in 14 days</span>');
  });

  it('lists each repository’s pull requests labelled owner-check, open or merged, newest first, each linked with its title in a tooltip (#253)', () => {
    const s = makeState({ sample: false, ready: true, pipelineReady: true, repoCount: 2, rateRemaining: null, errors: [], runs: [], sessions: [], items: [], merged7d: [],
      repos: [
        { repo: 'owner/acorn', rule: 'old', ownerChecks: [
          { number: 41, title: 'Pair the <thermometer>', url: 'https://github.com/owner/acorn/pull/41', merged: false, created: '2026-03-05T09:00:00Z' },
          { number: 37, title: 'Sign in', url: 'https://github.com/owner/acorn/pull/37', merged: true, created: '2026-03-04T09:00:00Z' },
        ] },
        { repo: 'owner/birch', rule: 'old', ownerChecks: [] },
      ] }, now);
    const html = renderBody(s, now.getTime());
    expect(html).toContain('<b>owner/acorn</b> old rule (AGENT_AUTOMERGE) · <span class="owner-checks">owner checks: ' +
      '<a target="_blank" rel="noopener" href="https://github.com/owner/acorn/pull/41" data-tip="Pair the &#60;thermometer&#62;">#41</a> open, ' +
      '<a target="_blank" rel="noopener" href="https://github.com/owner/acorn/pull/37" data-tip="Sign in">#37</a> merged</span></li>');
    expect(html).toContain('<b>owner/birch</b> old rule (AGENT_AUTOMERGE)</li>');
  });

  it('shows what prod runs on the row of a repository with promotion, and a frozen promotion in Needs you (#109)', () => {
    const frozen = {
      id: 'owner/acorn#120', project: 'acorn', repo: 'owner/acorn', issue: 120, title: 'Promotion frozen: dev proof failed after #118', pr: null, prs: [],
      stage: 'queued' as const, since: '2026-01-02T11:58:00Z', blockedBy: [], checks: null, failing: [], events: [],
      stuck: { sev: 'med' as const, why: 'Promotion frozen: a dev proof failed, so prod stays on its last promoted commit', fix: 'gh issue view 120 --repo owner/acorn --web' },
    };
    const s = makeState({ sample: false, ready: true, pipelineReady: true, repoCount: 3, rateRemaining: null, errors: [], runs: [], sessions: [], items: [frozen], merged7d: [],
      repos: [
        { repo: 'owner/acorn', rule: 'old', prod: { sha: '0123456789abcdef', at: '2026-01-02T09:30:00Z', behind: 3 } },
        { repo: 'owner/birch', rule: 'old', prod: { sha: null, at: null, behind: 50 } },
        { repo: 'owner/cedar', rule: 'old', prod: { sha: 'fedcba9876543210', at: '2026-01-02T11:00:00Z', behind: 1 } },
        { repo: 'owner/dogwood', rule: 'old', prod: { sha: null, at: null, behind: 1 } },
      ] }, now);
    const html = renderBody(s, now.getTime());
    expect(html).toContain('<li data-rule="old"><b>owner/acorn</b> old rule (AGENT_AUTOMERGE) · <span class="prod">prod runs <code>0123456</code>, promoted 2h 30m ago, 3 commits behind</span></li>');
    expect(html).toContain('<b>owner/birch</b> old rule (AGENT_AUTOMERGE) · <span class="prod">prod runs none of the newest 50 commits</span></li>');
    expect(html).toContain('<span class="prod">prod runs <code>fedcba9</code>, promoted 1h 0m ago, 1 commit behind</span>');
    // A branch with a single commit, none of it promoted.
    expect(html).toContain('<b>owner/dogwood</b> old rule (AGENT_AUTOMERGE) · <span class="prod">prod runs none of the newest 1 commit</span></li>');
    const needs = html.slice(html.indexOf('<section id="needs">'), html.indexOf('<section id="pipeline">'));
    expect(needs).toContain('<h2>Needs you <span class="count">1</span></h2>');
    expect(needs).toContain('<div class="why">Promotion frozen: a dev proof failed, so prod stays on its last promoted commit</div>');
    expect(needs).toContain('<code>gh issue view 120 --repo owner/acorn --web</code>');
  });

  it('shows a reading message, not zeros, before the first reading', () => {
    const html = renderBody(makeState({ sample: false, ready: false, pipelineReady: false, repoCount: 0, repos: [], rateRemaining: null, errors: [], runs: [], sessions: [], items: [], merged7d: [] }, now), now.getTime());
    expect(html).toContain("Reading GitHub and this machine's sessions…");
    expect(html).not.toContain('working now');
  });

  it('shows the runs and sessions while the pipeline is still being read, with "–" and never "All moving" (#81)', () => {
    const s = sampleState(now);
    s.pipelineReady = false;
    s.items = [];
    const html = renderBody(s, now.getTime());
    expect(html).toContain('working now');
    expect(html).toContain('<section id="now">');
    expect(html).toContain('<div class="verdict"><b>–</b><span>Reading the pipeline…</span></div>');
    expect(html).not.toContain('All moving');
    expect(html).toContain('<section id="needs"><h2>Needs you</h2><p class="quiet">Reading the pipeline…</p></section>');
    expect(html).toContain('<section id="pipeline"><h2>Pipeline <small>ready-for-agent → run → draft PR → agent-review → merge</small></h2><p class="quiet">Reading the pipeline…</p></section>');
    expect(html).not.toContain('Nothing is stuck.');
    expect(html).not.toContain('Nothing in the pipeline.');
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
  it('sizes the Pipeline grid for its eight stage columns', () => {
    expect(renderPage(sampleState(now), now.getTime())).toContain('#pipeline .grid{display:grid;grid-template-columns:130px repeat(8,1fr)');
  });

  it('ships wire and the shared tooltip element', () => {
    const page = renderPage(sampleState(now), now.getTime());
    expect(page).toContain('<div id="tip" hidden></div>');
    expect(page).toContain(`(${wire.toString()})(window);`);
  });

  it('ships the drawer, its routing and renderer, and refreshes the open drawer with the page', () => {
    const page = renderPage(sampleState(now), now.getTime());
    expect(page).toContain('<div id="scrim"></div><aside id="drawer" aria-label="Details"></aside>');
    expect(page).toContain(`const refreshDrawer = (${wireDrawer.toString()})(window, ${renderDrawer.toString()}, () => Date.now());`);
    expect(page).toContain('paint(); await refreshDrawer(); }, 10000);');
    expect(page).toContain('#drawer{position:fixed;top:0;right:0;bottom:0;width:min(560px,100vw)');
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

describe('renderDrawer with pulse --sample', () => {
  const nowMs = now.getTime();
  const draw = (id: string) => renderDrawer(id, sampleDetail(now, id), nowMs);
  const trail = (html: string) => [...html.matchAll(/<li class="(\w+)">(.*?)(?:<span class="t">([^<]*)<\/span>)?<\/li>/g)].map((m) => [m[1], m[2], m[3] ?? '']);

  it('shows an issue: header, links, the stuck alert with Copy, the path to merge, its checks and its agent runs', () => {
    const html = draw('example/acorn#39');
    expect(html).toContain('<div class="kind"><i style="background:#338ced"></i>Issue · acorn</div><h3>#39 Retry webhook on 502</h3>');
    expect(html).toContain('<a class="btn" target="_blank" rel="noopener" href="https://github.com/example/acorn/issues/39">Issue #39 ↗</a>');
    expect(html).toContain('href="https://github.com/example/acorn/pull/52">PR #52 ↗</a>');
    expect(html).toContain('<div class="alert high"><b>Stuck</b> · Green for 2h 10m; waiting on nothing but the agent-review label');
    expect(html).toContain('<button type="button" data-copy="gh pr edit 52 --repo example/acorn --add-label agent-review">Copy</button>');
    const steps = trail(html.slice(html.indexOf('<ol class="trail">'), html.indexOf('</ol>')));
    expect(steps.map((s) => s[0])).toEqual(['done', 'done', 'bad', 'todo', 'todo', 'todo']);
    expect(steps[0][2]).toMatch(/^\d\d:\d\d$/);
    expect(steps[2]).toEqual(['bad', 'Draft PR #52 · checks green', 'for 2h 10m']);
    expect(steps[5]).toEqual(['todo', 'Merged', '']);
    expect(html).toContain('<h4>Checks on PR #52</h4><ul class="steps"><li class="done"><span class="icon" data-tip="done">✓</span><span class="name">lint</span><span class="dim">1m</span></li>');
    expect(html).toContain('<h4>Agent runs for #39</h4>');
  });

  it('colours the current step amber for a decision, green when merged, and says what holds it', () => {
    const held = trail(draw('example/birch-app#15'));
    expect(held.find((s) => s[0] === 'warn')).toEqual(['warn', 'Held for you: changes .github/workflows/ci.yml and eas.json', 'for 1h 35m']);
    expect(draw('example/birch-app#15')).toContain('<div class="alert med"><b>Needs you</b>');
    const merged = trail(draw('example/acorn#36'));
    expect(merged.map((s) => s[0])).toEqual(['done', 'done', 'done', 'done', 'done', 'done']);
    expect(merged[5][2]).toBe(new Date(now.getTime() - 3 * 3600_000).toTimeString().slice(0, 5));
    expect(trail(draw('example/driftwood#9')).find((s) => s[0] === 'warn')?.[1]).toBe('Agent run builds it');
    expect(draw('example/cedar-api#25')).toContain('<li class="failed"><span class="icon" data-tip="failed">✕</span><span class="name">test (node 20)</span>');
  });

  it('keeps a needs-session item in Needs you, amber, when a frozen promotion is why it is stuck (#206)', () => {
    const frozen = {
      id: 'owner/acorn#121', project: 'acorn', repo: 'owner/acorn', issue: 121, title: 'Format on save hook', pr: 60, prs: [60],
      stage: 'session' as const, since: '2026-01-02T11:58:00Z', blockedBy: [], checks: 'green' as const, failing: [], events: [],
      stuck: { sev: 'med' as const, why: 'Promotion frozen: a dev proof failed, so prod stays on its last promoted commit', fix: 'gh issue view 121 --repo owner/acorn --web' },
    };
    const s = makeState({ sample: false, ready: true, pipelineReady: true, repoCount: 1, repos: [], rateRemaining: null, errors: [], runs: [], sessions: [], items: [frozen], merged7d: [] }, now);
    const html = renderBody(s, now.getTime());
    const needs = html.slice(html.indexOf('<section id="needs">'), html.indexOf('<section id="pipeline">'));
    expect(needs).toContain('<h2>Needs you <span class="count">1</span></h2>');
    expect(html).toContain('<span class="chip warn" data-open="owner/acorn#121"');
    const drawer = renderDrawer(frozen.id, { kind: 'issue', item: frozen, checkRuns: [], runs: [] }, now.getTime());
    expect(drawer).toContain('<div class="alert med"><b>Needs you</b> · Promotion frozen');
  });

  it('shows a needs-session item as waiting on a session agent, with the reason, not as needing the owner (#206)', () => {
    const html = draw('example/cedar-api#26');
    expect(html).toContain('<div class="alert med"><b>Waits on a session agent</b> · Held for a session agent: its owner steps are .claude/ edits, for a session agent to apply');
    expect(html).not.toContain('<b>Needs you</b>');
    const steps = trail(html.slice(html.indexOf('<ol class="trail">'), html.indexOf('</ol>')));
    expect(steps[4]).toEqual(['now', 'Held for a session agent: its owner steps are .claude/ edits, for a session agent to apply', 'for 50m']);
  });

  it('lists an issue’s agent runs, each opening its own drawer', () => {
    const html = draw('example/acorn#44');
    expect(html).toContain('<li class="clickable" data-open="sample#w1"><span style="color:#338ced">■</span><span>build · working</span><span class="dim">11:49 · 11m</span></li>'.replace('11:49', new Date(now.getTime() - 11 * 60_000).toTimeString().slice(0, 5)));
    expect(html).not.toContain('<h4>Checks on PR');
  });

  it('shows an agent run: header, state and times, links, right now, steps and its issue’s path to merge', () => {
    const html = draw('sample#w1');
    const t = (m: number) => new Date(now.getTime() - m * 60_000).toTimeString().slice(0, 5);
    expect(html).toContain('<div class="kind"><i style="background:#338ced"></i>Agent run · build · acorn</div><h3>Add CSV export to reports</h3>');
    expect(html).toContain(`<div class="dim">working · ${t(11)}–now (11m)</div>`);
    expect(html).toContain('href="https://github.com/example/acorn/actions">Job log ↗</a><a class="btn" href="#example%2Facorn%2344">Issue #44</a>');
    expect(html).toContain('<h4>Right now</h4><div class="act">Run anthropics/claude-code-action@v1</div>');
    expect(html).toContain('<li class="working"><span class="icon" data-tip="working">●</span><span class="name">Run anthropics/claude-code-action@v1</span>');
    expect(html).toContain('<h4>Issue #44: path to merge</h4><ol class="trail">');
    expect(html).not.toMatch(/turns|cost/);
    expect(html).toContain('<h4>Usage</h4><p class="dim">not reported until the run ends</p><h4>Steps</h4>');
    const done = sampleState(now).runs.find((r) => r.state === 'done' && r.conclusion === 'failure')!;
    const failed = draw(done.id);
    expect(failed).toContain(`<div class="dim">✕ failed · ${new Date(done.start).toTimeString().slice(0, 5)}–${new Date(done.end!).toTimeString().slice(0, 5)}`);
    expect(failed).not.toContain('Right now');
    expect(draw('sample#w2')).toContain('href="https://github.com/example/cedar-api/pull/61">PR #61 ↗</a>');
    // A done run's usage, from its agent-usage annotation (sample#0: 12 turns, 168,000 in, 5,040 out, $0.25),
    // and "not reported" for one that reported nothing (sample#3).
    expect(draw('sample#0')).toContain(
      '<h4>Usage</h4><div class="meter"><div><b>12</b><span>turns</span></div><div><b>168k</b><span>tokens in</span></div>' +
        '<div><b>5k</b><span>tokens out</span></div><div><b>$0.25</b><span>cost</span></div></div><h4>Steps</h4>',
    );
    expect(draw('sample#3')).toContain('<h4>Usage</h4><p class="dim">not reported</p>');
  });

  it('shows a session: header, state, folder, subagents, transcript, usage with context now, and the latest activity', () => {
    const html = draw('s1');
    expect(html).toContain('<div class="kind"><i style="background:#e76624"></i>Claude session · acorn</div><h3>Plan the reports export</h3>');
    expect(html).toMatch(/<div class="dim">working · started \d\d:\d\d · running 1h 30m<\/div>/);
    expect(html).toContain('<dt>Folder</dt><dd class="mono">/home/owner/code/acorn</dd><dt>Subagents</dt><dd>2 working</dd><dt>Transcript</dt><dd class="mono dim">s1.jsonl</dd>');
    expect(html).toContain('<div><b>84</b><span>turns</span></div><div><b>6.4M</b><span>tokens in</span></div><div><b>61k</b><span>tokens out</span></div><div><b>142k</b><span>context now</span></div><div><b>opus</b><span>model</span></div>');
    expect(html).toContain('<div class="m tool"><div class="who">tool</div>Agent · Explore: find every export path</div>');
    expect(draw('s2')).toContain('<div class="dim">idle · started');
    expect(draw('s2')).toContain('last write 7m ago</div>');
    expect(draw('s3')).toContain('Codex session · cedar-api');
    expect(draw('s4')).not.toContain('<h4>Usage</h4>');
  });

  it('says "Not in the current reading" with a close button for an id the server does not have', () => {
    const html = renderDrawer('example/acorn#999', null, nowMs);
    expect(html).toContain('<button type="button" class="btn close" data-close>Esc ✕</button><h3>Not in the current reading</h3>');
  });

  it('escapes what it shows', () => {
    const d = sampleDetail(now, 's1')!;
    if (d.kind === 'session') d.detail!.activity = [{ who: 'user', text: '<img src=x onerror=alert(1)>' }];
    expect(renderDrawer('s1', d, nowMs)).not.toContain('<img');
  });

  it('is self-contained, so the source the page ships to the browser renders the same', () => {
    const shipped = new Function(`return ${renderDrawer.toString()}`)() as typeof renderDrawer;
    for (const id of ['example/acorn#39', 'sample#w1', 's1']) expect(shipped(id, sampleDetail(now, id), nowMs)).toBe(draw(id));
  });
});

describe('wireDrawer', () => {
  // A fake window with hash routing: just enough for the drawer's listeners and fetch.
  const fake = (hash = '', answer: (id: string) => object | null = (id) => sampleDetail(now, id)) => {
    const doc: Record<string, (e: unknown) => void> = {};
    const win: Record<string, (e: unknown) => void> = {};
    const el = () => {
      const classes = new Set<string>();
      return { innerHTML: '', scrollTop: 0, classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c) }, classes };
    };
    const drawer = el();
    const scrim = { ...el(), closest: () => null };
    const fetched: string[] = [];
    const location = {
      pathname: '/',
      search: '',
      get hash() {
        return hash;
      },
      // The browser's normalisation: WHATWG URL, which leaves a `#` inside the fragment as it is.
      set hash(v: string) {
        const u = new URL('http://127.0.0.1/');
        u.hash = v;
        hash = u.hash;
        win.hashchange?.({});
      },
    };
    const w = {
      location,
      history: { replaceState: (_s: unknown, _t: string, url: string) => (hash = url.includes('#') ? url.slice(url.indexOf('#')) : '') },
      addEventListener: (k: string, f: (e: unknown) => void) => (win[k] = f),
      fetch: async (url: string) => {
        fetched.push(url);
        const d = answer(decodeURIComponent(url.slice('/api/item/'.length)));
        return { ok: !!d, json: async () => d };
      },
      document: {
        addEventListener: (k: string, f: (e: unknown) => void) => (doc[k] = f),
        getElementById: (id: string) => (id === 'drawer' ? drawer : id === 'scrim' ? scrim : null),
      },
    };
    const refresh = wireDrawer(w as unknown as Window, renderDrawer, () => now.getTime());
    const settle = () => new Promise((r) => setImmediate(r));
    const click = (attrs: Record<string, string>) =>
      doc.click({ target: { closest: (sel: string) => (sel === '[data-open]' && attrs.open ? { dataset: attrs } : sel === '[data-close]' && 'close' in attrs ? {} : null) } });
    return { doc, win, drawer, scrim, fetched, refresh, settle, click, back: (to: string) => ((hash = to), win.hashchange({})), hash: () => hash };
  };

  it('opens the drawer for a data-open click through location.hash, fetching /api/item/<id>', async () => {
    const f = fake();
    await f.settle();
    expect(f.drawer.classes.has('open')).toBe(false);
    f.click({ open: 'example/acorn#39' });
    await f.settle();
    expect(f.hash()).toBe('#example/acorn#39');
    expect(f.fetched).toEqual(['/api/item/example%2Facorn%2339']);
    expect(f.drawer.classes.has('open')).toBe(true);
    expect(f.scrim.classes.has('open')).toBe(true);
    expect(f.drawer.innerHTML).toContain('<h3>#39 Retry webhook on 502</h3>');
  });

  it('reopens the drawer named by the hash on a reload', async () => {
    const f = fake('#s1');
    await f.settle();
    expect(f.drawer.classes.has('open')).toBe(true);
    expect(f.drawer.innerHTML).toContain('<h3>Plan the reports export</h3>');
  });

  it('closes on Esc, on the close button, on the dim background and on Back', async () => {
    for (const close of [
      (f: ReturnType<typeof fake>) => f.doc.keydown({ key: 'Escape' }),
      (f: ReturnType<typeof fake>) => f.click({ close: '' }),
      (f: ReturnType<typeof fake>) => f.doc.click({ target: f.scrim }),
      (f: ReturnType<typeof fake>) => f.back(''),
    ]) {
      const f = fake('#s1');
      await f.settle();
      close(f);
      await f.settle();
      expect(f.hash()).toBe('');
      expect(f.drawer.classes.has('open')).toBe(false);
      expect(f.scrim.classes.has('open')).toBe(false);
    }
  });

  it('re-renders the open drawer in place on refresh, keeping its scroll; a new item opens at the top', async () => {
    const f = fake('#s1');
    await f.settle();
    f.drawer.scrollTop = 240;
    await f.refresh();
    expect(f.fetched).toEqual(['/api/item/s1', '/api/item/s1']);
    expect(f.drawer.scrollTop).toBe(240);
    f.click({ open: 'sample#w1' });
    await f.settle();
    expect(f.drawer.scrollTop).toBe(0);
  });

  it('does nothing on refresh with no drawer open', async () => {
    const f = fake();
    await f.settle();
    await f.refresh();
    expect(f.fetched).toEqual([]);
  });

  it('says "Not in the current reading" for an id the server answers 404', async () => {
    const f = fake('#gone', () => null);
    await f.settle();
    expect(f.drawer.classes.has('open')).toBe(true);
    expect(f.drawer.innerHTML).toContain('Not in the current reading');
  });

  it('says pulse is not answering when the open fails on the network, and keeps the drawer when a refresh does', async () => {
    let down = true;
    const f = fake('#s1', (id) => {
      if (down) throw new TypeError('fetch failed');
      return sampleDetail(now, id);
    });
    await f.settle();
    expect(f.drawer.classes.has('open')).toBe(true);
    expect(f.drawer.innerHTML).toContain('pulse is not answering');
    expect(f.drawer.innerHTML).not.toContain('Not in the current reading');
    down = false;
    await f.refresh();
    expect(f.drawer.innerHTML).toContain('<h3>Plan the reports export</h3>');
    down = true;
    await f.refresh();
    expect(f.drawer.innerHTML).toContain('<h3>Plan the reports export</h3>');
  });

  it('leaves a Copy button and a link to their own work, inside a data-open row', async () => {
    const f = fake();
    await f.settle();
    f.doc.click({ target: { closest: (sel: string) => (sel === '[data-copy]' ? {} : sel === '[data-open]' ? { dataset: { open: 'x' } } : null) } });
    f.doc.click({ target: { closest: (sel: string) => (sel === 'a[href]' ? {} : sel === '[data-open]' ? { dataset: { open: 'x' } } : null) } });
    expect(f.hash()).toBe('');
  });
});

describe('the timeline', () => {
  const W = 1400;
  const state = sampleState(now);
  const labels = (html: string) => [...html.matchAll(/<text class="tick" x="([\d.]+)"[^>]*>([^<]+)<\/text>/g)].map((m) => ({ x: Number(m[1]) - 2, label: m[2] }));
  const at = (h: number, m = 0) => new Date(2026, 0, 2, h, m).getTime();
  const lane = (project: string, bars: { id: string; kind?: 'run' | 'claude' | 'codex'; start: number; end: number | null; state?: string; failed?: boolean }[]) => ({
    project,
    rows: bars.length,
    bars: bars.map((b, row) => ({ id: b.id, kind: b.kind ?? 'run', label: 'build', title: `t ${b.id}`, state: b.state ?? 'done', failed: b.failed ?? false, start: new Date(b.start).toISOString(), end: b.end === null ? null : new Date(b.end).toISOString(), row })),
  });
  const view = (v: Partial<TimelineView>): TimelineView => ({ zoom: '24h', kindsOff: [], projectsOff: [], ...v });

  it('ticks every 10 minutes at 1h, hourly at 6h, on 3-hour marks at 24h, and at midnights labelled like "Mon 8" at 7d', () => {
    const nowMs = at(12, 5);
    const one = labels(renderBody(state, nowMs, view({ zoom: '1h' }))).map((l) => l.label);
    expect(one).toEqual(['11:10', '11:20', '11:30', '11:40', '11:50', '12:00']);
    const six = labels(renderBody(state, nowMs, view({ zoom: '6h' }))).map((l) => l.label);
    expect(six).toEqual(['07:00', '08:00', '09:00', '10:00', '11:00']);
    const day = labels(renderBody(state, nowMs, view({ zoom: '24h' }))).map((l) => l.label);
    expect(day).toEqual(['15:00', '18:00', '21:00', '00:00', '03:00', '06:00', '09:00']);
    const week = labels(renderBody(state, nowMs, view({ zoom: '7d' }))).map((l) => l.label);
    expect(week).toEqual(['Sat 27', 'Sun 28', 'Mon 29', 'Tue 30', 'Wed 31', 'Thu 1', 'Fri 2']);
  });

  it('right-aligns "now" at the now line and drops a tick label within 46 units of it, keeping its gridline', () => {
    const html = renderBody(state, at(6, 20), view({ zoom: '24h' }));
    expect(html).toContain(`<text class="now" x="${W}" y="10" text-anchor="end"`);
    expect(labels(html).map((l) => l.label)).not.toContain('06:00');
    const six = W - (20 / 1440) * (W - 170);
    expect(html).toContain(`<line x1="${six.toFixed(1)}" x2="${six.toFixed(1)}"`);
    expect(labels(renderBody(state, at(7, 0), view({ zoom: '24h' }))).map((l) => l.label)).toContain('06:00');
  });

  it('draws no tick labels that overlap each other or "now" at any zoom with pulse --sample', () => {
    for (const zoom of ['1h', '6h', '24h', '7d'] as const) {
      for (const nowMs of [now.getTime(), at(6, 20), at(0, 2), at(23, 59)]) {
        const xs = labels(renderBody(sampleState(new Date(nowMs)), nowMs, view({ zoom }))).map((l) => l.x);
        expect(xs.length, zoom).toBeGreaterThan(3);
        for (const [i, x1] of xs.entries()) if (i) expect(x1 - xs[i - 1], zoom).toBeGreaterThanOrEqual(46);
        expect(W - xs[xs.length - 1], zoom).toBeGreaterThanOrEqual(46);
      }
    }
  });

  it('packs rows within the visible window, and leaves out bars and lanes outside it', () => {
    const nowMs = at(12);
    const s = {
      ...state,
      lanes: [
        lane('acorn', [
          { id: 'old', start: at(9), end: at(10, 30) },
          { id: 'a', start: at(10), end: at(11, 30) },
          { id: 'b', start: at(11, 40), end: at(11, 50) },
          { id: 'c', start: at(10, 30), end: at(11, 45) },
        ]),
        lane('birch', [{ id: 'gone', start: at(2), end: at(3) }]),
      ],
    };
    const html = renderBody(s, nowMs, view({ zoom: '1h' }));
    const ys = Object.fromEntries([...html.matchAll(/data-open="(\w+)"[^>]* y="(\d+)"/g)].map((m) => [m[1], Number(m[2])]));
    expect(Object.keys(ys).sort()).toEqual(['a', 'b', 'c']);
    expect(ys.b).toBe(ys.a);
    expect(ys.c).toBe(ys.a + 18);
    expect(html).not.toContain('data-solo="birch"');
    // Clamped to the window: a starts at the left edge.
    expect(html).toMatch(/data-open="a"[^>]* x="170.0"/);
  });

  it('orders lanes by time worked in the window, banding every other one, and counts runs and sessions there', () => {
    const nowMs = at(12);
    const s = {
      ...state,
      lanes: [
        lane('busy-yesterday', [{ id: 'y', start: at(0), end: at(10) }, { id: 'y2', start: at(11, 50), end: at(11, 55) }]),
        lane('busy-now', [
          { id: 'n1', start: at(11), end: at(12) },
          { id: 's1', kind: 'claude', start: at(11, 10), end: at(11, 20) },
          { id: 's1', kind: 'claude', start: at(11, 40), end: null, state: 'working' },
          { id: 'q', start: at(9), end: null, state: 'waiting' },
        ]),
      ],
    };
    const html = renderBody(s, nowMs, view({ zoom: '1h' }));
    expect([...html.matchAll(/data-solo="([^"]+)"/g)].map((m) => m[1])).toEqual(['busy-now', 'busy-yesterday']);
    expect(html).toContain('>2 runs · 1 sessions</text>');
    expect(html).toContain('>1 runs · 0 sessions</text>');
    expect(html.match(/<rect class="band"/g)).toHaveLength(1);
  });

  it('shows the tooltip with project, job, title, times (dated at 7d), duration, state and "click for details", and opens the drawer', () => {
    const s = { ...state, lanes: [lane('acorn', [{ id: 'x/acorn#job1', start: at(10), end: at(11, 30), failed: true }])] };
    const day = renderBody(s, at(12), view({ zoom: '24h' }));
    expect(day).toContain('data-open="x/acorn#job1" data-tip="acorn · build\nt x/acorn#job1\n10:00–11:30\n1h 30m\ndone\n✕ failed\nclick for details"');
    const week = renderBody(s, at(12), view({ zoom: '7d' }));
    expect(week).toContain('\nFri 2 10:00–Fri 2 11:30\n');
  });

  it('draws the controls: zoom, kind chips with their swatch, project chips and the legend, marking what is on', () => {
    const html = renderBody(state, now.getTime(), view({ zoom: '6h', kindsOff: ['codex'], projectsOff: ['acorn'] }));
    expect(html).toContain('<button type="button" class="btn on" data-zoom="6h">6h</button>');
    expect(html).toContain('<button type="button" class="btn" data-zoom="24h">24h</button>');
    expect(html).toContain('<button type="button" class="btn fchip on" data-kind="run"><i style="background:#338ced"></i>Agent runs</button>');
    expect(html).toContain('<button type="button" class="btn fchip" data-kind="codex"><i style="background:#00a888"></i>Codex</button>');
    expect(html).toContain('<button type="button" class="btn fchip" data-proj="acorn">acorn</button>');
    expect(html).toContain('<button type="button" class="btn fchip on" data-proj="cedar-api">cedar-api</button>');
    expect(html).toContain('<li><i class="sw working"></i>working</li><li><i class="sw waiting"></i>waiting</li><li><i class="sw failed"></i>failed</li>');
    expect(html).not.toContain('class="bar codex"');
    expect(html).not.toContain('data-solo="acorn"');
    expect(html).toContain('aria-label="Activity by project over the last 6 hours"');
  });

  it('defaults to 24h with everything on, and ignores a view that would hide every kind or project', () => {
    const plain = renderBody(state, now.getTime());
    expect(renderBody(state, now.getTime(), view({ zoom: 'bogus' as TimelineView['zoom'], kindsOff: ['run', 'claude', 'codex'], projectsOff: ['acorn', 'birch-app', 'cedar-api', 'driftwood'] }))).toBe(plain);
  });
});

describe('nextView', () => {
  const projects = ['acorn', 'birch'];
  it('sets the zoom, ignoring one it does not know', () => {
    expect(nextView(null, { zoom: '7d' }, projects)).toEqual({ zoom: '7d', kindsOff: [], projectsOff: [] });
    expect(nextView({ zoom: '1h', kindsOff: [], projectsOff: [] }, { zoom: '2y' }, projects).zoom).toBe('1h');
  });

  it('toggles a kind, but the last one on cannot be turned off', () => {
    let v = nextView(null, { kind: 'run' }, projects);
    expect(v.kindsOff).toEqual(['run']);
    v = nextView(v, { kind: 'claude' }, projects);
    expect(nextView(v, { kind: 'codex' }, projects).kindsOff).toEqual(['run', 'claude']);
    expect(nextView(v, { kind: 'run' }, projects).kindsOff).toEqual(['claude']);
  });

  it('toggles a project, but the last one on cannot be turned off', () => {
    const v = nextView(null, { proj: 'acorn' }, projects);
    expect(v.projectsOff).toEqual(['acorn']);
    expect(nextView(v, { proj: 'birch' }, projects).projectsOff).toEqual(['acorn']);
    expect(nextView(v, { proj: 'acorn' }, projects).projectsOff).toEqual([]);
  });

  it('shows a project alone from its lane label, and all again on a second click', () => {
    const alone = nextView(null, { solo: 'birch' }, [...projects, 'cedar']);
    expect(alone.projectsOff).toEqual(['acorn', 'cedar']);
    expect(nextView(alone, { solo: 'birch' }, [...projects, 'cedar']).projectsOff).toEqual([]);
    expect(nextView(alone, { solo: 'acorn' }, [...projects, 'cedar']).projectsOff).toEqual(['birch', 'cedar']);
  });

  it('is self-contained, so the source the page ships to the browser works the same', () => {
    const shipped = new Function(`return (${nextView.toString()})`)() as typeof nextView;
    expect(shipped(null, { solo: 'acorn' }, projects)).toEqual(nextView(null, { solo: 'acorn' }, projects));
  });
});

describe('wireTimeline', () => {
  const fake = (stored: string | null) => {
    let onClick: (e: unknown) => void = () => {};
    const store = new Map<string, string>(stored === null ? [] : [['pulse.timeline', stored]]);
    let painted = 0;
    const win = {
      document: { addEventListener: (k: string, f: (e: unknown) => void) => k === 'click' && (onClick = f) },
      localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
    };
    const read = wireTimeline(win as unknown as Window, nextView, () => ['acorn', 'birch'], () => void painted++);
    const click = (dataset: Record<string, string>) => {
      const el = { dataset };
      onClick({ target: { closest: (sel: string) => (Object.keys(dataset).some((k) => sel.includes(`data-${k}`)) ? el : null) } });
    };
    return { read, click, store, painted: () => painted };
  };

  it('keeps a click on a control in localStorage and repaints, so it survives the refresh and a reload', () => {
    const f = fake(null);
    expect(f.read()).toBeNull();
    f.click({ zoom: '7d' });
    f.click({ solo: 'birch' });
    expect(JSON.parse(f.store.get('pulse.timeline')!)).toEqual({ zoom: '7d', kindsOff: [], projectsOff: ['acorn'] });
    expect(f.read()).toEqual({ zoom: '7d', kindsOff: [], projectsOff: ['acorn'] });
    expect(f.painted()).toBe(2);
  });

  it('ignores other clicks, and reads a corrupt stored view as none', () => {
    const f = fake('{not json');
    expect(f.read()).toBeNull();
    f.click({ open: 'x' });
    expect(f.painted()).toBe(0);
    // JSON of another shape is none too: renderBody would otherwise call a list method on it and paint nothing.
    for (const text of ['"7d"', '[1]', '{"zoom":"7d","kindsOff":"run","projectsOff":[]}', '{"zoom":"7d","kindsOff":[],"projectsOff":[5]}']) {
      expect(fake(text).read()).toBeNull();
    }
    expect(fake('{"zoom":"7d","kindsOff":["codex"],"projectsOff":[]}').read()).toEqual({ zoom: '7d', kindsOff: ['codex'], projectsOff: [] });
  });

  it('ships with the page, which paints with the stored view', () => {
    const page = renderPage(sampleState(now), now.getTime());
    expect(page).toContain(`const view = (${wireTimeline.toString()})(window, ${nextView.toString()}, () => [...new Set(state.lanes.map((l) => l.project))], paint);`);
    expect(page).toContain("renderBody(state, Date.now(), view())");
  });
});
