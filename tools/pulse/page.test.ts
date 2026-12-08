import { describe, expect, it } from 'vitest';
import { renderBody, renderPage } from './page.js';
import { sampleState } from './sample.js';
import { makeState } from './state.js';

const now = new Date('2026-01-02T12:00:00Z');

describe('the page with pulse --sample', () => {
  const state = sampleState(now);
  const html = renderBody(state, now.getTime());

  it('is the same on every run (seeded)', () => {
    expect(renderBody(sampleState(now), now.getTime())).toBe(html);
  });

  it('renders all four sections, marked SAMPLE DATA', () => {
    expect(html).toContain('<header><h1>pulse <span class="sample">SAMPLE DATA</span></h1>');
    expect(html).toContain('repos</span>');
    expect(html).toContain('GitHub API calls left: 4987');
    expect(html).toContain('<section id="hero">');
    expect(html).toMatch(/<b>4<\/b><span>agents working now<\/span><small>2 agent runs · 2 sessions \(\+2 subagents\)<\/small>/);
    expect(html).toContain('<b>1</b><span>agent runs waiting</span>');
    expect(html).toContain('<b>1</b><span>sessions idle (waiting on you)</span>');
    expect(html).toContain('<b>26</b><span>agent runs finished in 24 h</span>');
    expect(html).toContain('<section id="now">');
    expect(html).toContain('<section id="day"><h2>Last 24 hours, by project</h2><svg');
  });

  it('orders the Now cards working, waiting, idle, oldest first, with elapsed time', () => {
    const states = [...html.matchAll(/class="card (\w+)"[^>]*>.*?<span class="state">([^<]+)<\/span>/g)].map((m) => m[2]);
    expect(states).toEqual(['working 1h 30m', 'working 25m', 'working 11m', 'working 3m', 'waiting 4h 52m', 'idle 7m']);
    expect(html).toContain('<span class="job">Claude session · 2 subagents</span>');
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

describe('renderBody', () => {
  it('shows a reading message, not zeros, before the first reading', () => {
    const html = renderBody(makeState({ sample: false, ready: false, repoCount: 0, rateRemaining: null, errors: [], runs: [], sessions: [], items: [] }, now), now.getTime());
    expect(html).toContain("Reading GitHub and this machine's sessions…");
    expect(html).not.toContain('agents working now');
  });

  it('shows source errors in one line without hiding the rest, and escapes what it shows', () => {
    const state = sampleState(now);
    state.errors = ['github: GitHub 502 for /user/repos'];
    state.runs[0].title = '<img src=x onerror=alert(1)>';
    const html = renderBody(state, now.getTime());
    expect(html).toContain('<p class="errors">github: GitHub 502 for /user/repos</p>');
    expect(html).toContain('agents working now');
    expect(html).not.toContain('<img');
  });

  it('is self-contained, so the source the page ships to the browser renders the same', () => {
    const shipped = new Function(`return ${renderBody.toString()}`)() as typeof renderBody;
    const state = sampleState(now);
    expect(shipped(state, now.getTime())).toBe(renderBody(state, now.getTime()));
  });
});

describe('renderPage', () => {
  it('embeds the reading safely and refreshes from /api/state every 10 s', () => {
    const state = sampleState(now);
    state.runs[0].title = '</script><script>alert(1)</script>';
    const page = renderPage(state, now.getTime());
    expect(page.match(/<\/script>/g)).toHaveLength(1);
    expect(page).toContain("fetch('/api/state')");
    expect(page).toContain('}, 10000);');
  });
});
