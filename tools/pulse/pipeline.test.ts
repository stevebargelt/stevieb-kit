import { describe, expect, it } from 'vitest';
import {
  mergedPerDay,
  blockedByLines,
  dur,
  labelSince,
  linkedIssues,
  partOfIssues,
  rollup,
  STUCK_AFTER_MS,
  toItem,
  type GhCheckRun,
  type GhEvent,
  type GhIssue,
  type GhPull,
  type ItemInput,
  type LiveAgentRun,
  type Rollup,
} from './pipeline.js';

const NOW = Date.parse('2026-01-02T12:00:00Z');
const now = new Date(NOW);
const MIN = 60_000;
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const labels = (...names: string[]) => names.map((name) => ({ name }));
const labelled = (name: string, ms: number): GhEvent => ({ event: 'labeled', created_at: ago(ms), label: { name } });

const issue = (o: Partial<GhIssue> = {}): GhIssue => ({
  number: 39, title: 'Retry webhook on 502', body: '', state: 'open', labels: labels('ready-for-agent'), created_at: ago(10 * 60 * MIN), ...o,
});
const pull = (o: Partial<GhPull> = {}): GhPull => ({
  number: 52, title: 'Retry webhook on 502', body: 'Closes #39', state: 'open', draft: true, labels: [],
  created_at: ago(3 * 60 * MIN), updated_at: ago(60 * MIN), merged_at: null, auto_merge: null, head: { sha: 'abc' }, ...o,
});
const green = (ms: number): Rollup => ({ checks: 'green', failing: [], at: ago(ms) });
const red = (ms: number): Rollup => ({ checks: 'red', failing: ['test (node 20)', 'lint'], at: ago(ms) });

/** One item; `pr` is shorthand for `pulls: [pr]`. */
function item(o: Partial<ItemInput> & { pr?: GhPull | null } = {}) {
  const { pr, ...rest } = o;
  return toItem({ repo: 'owner/acorn', issue: issue(), issueEvents: [], pulls: pr ? [pr] : [], prEvents: [], rollup: null, blockedBy: [], runs: [], ...rest }, now);
}

describe('stage', () => {
  it('is queued, since the ready-for-agent label, for an issue with nothing else', () => {
    expect(item({ issueEvents: [labelled('ready-for-agent', 5 * MIN)] })).toMatchObject({ stage: 'queued', since: ago(5 * MIN), pr: null, checks: null });
  });

  it('is building once labelled agent-working, timed from that label (the latest one)', () => {
    const it = item({ issue: issue({ labels: labels('ready-for-agent', 'agent-working') }), issueEvents: [labelled('agent-working', 50 * MIN), labelled('agent-working', 20 * MIN), labelled('ready-for-agent', 60 * MIN)] });
    expect(it).toMatchObject({ stage: 'building', since: ago(20 * MIN) });
  });

  it('falls back to the issue’s creation when the label event is missing', () => {
    expect(item()).toMatchObject({ stage: 'queued', since: ago(10 * 60 * MIN) });
  });

  it('is checks for a draft PR: since the rollup when green or red, else the PR’s creation', () => {
    const working = labels('agent-working');
    expect(item({ issue: issue({ labels: working }), pr: pull(), rollup: green(7 * MIN) })).toMatchObject({ stage: 'checks', since: ago(7 * MIN), checks: 'green', pr: 52 });
    expect(item({ pr: pull(), rollup: { checks: 'pending', failing: [], at: null } })).toMatchObject({ stage: 'checks', since: ago(3 * 60 * MIN), checks: 'pending' });
    expect(item({ pr: pull(), rollup: null })).toMatchObject({ checks: 'none' });
  });

  it('keeps auto-merge (as GitHub writes it for --auto --squash) in the events, for the drawer\'s Auto-merge step', () => {
    const it = item({ pr: pull({ draft: false }), prEvents: [{ event: 'auto_squash_enabled', created_at: ago(5 * MIN) }] });
    expect(it!.events).toContainEqual({ at: ago(5 * MIN), what: '#52: auto-merge enabled' });
  });

  it('is ready for a PR out of draft, since its ready_for_review event', () => {
    const it = item({ pr: pull({ draft: false }), prEvents: [{ event: 'ready_for_review', created_at: ago(9 * MIN) }] });
    expect(it).toMatchObject({ stage: 'ready', since: ago(9 * MIN) });
  });

  it('is review when the PR is labelled agent-review, or an Agent review run is on it', () => {
    expect(item({ pr: pull({ draft: false, labels: labels('agent-review') }), prEvents: [labelled('agent-review', 4 * MIN)] })).toMatchObject({ stage: 'review', since: ago(4 * MIN) });
    const run: LiveAgentRun = { workflow: 'Agent review', title: 'whatever', prs: [52], state: 'waiting', start: ago(2 * MIN) };
    expect(item({ pr: pull(), runs: [run] })).toMatchObject({ stage: 'review', since: ago(2 * MIN) });
    expect(item({ pr: pull(), runs: [{ ...run, workflow: 'Agent', prs: [] }] })).toMatchObject({ stage: 'checks' });
  });

  it('is merging when auto-merge is set, since the PR’s update', () => {
    expect(item({ pr: pull({ auto_merge: { merge_method: 'squash' }, labels: labels('agent-review') }) })).toMatchObject({ stage: 'merging', since: ago(60 * MIN) });
  });

  it('is parked for ready-for-human, ahead of an open PR’s merging', () => {
    const it = item({ issue: issue({ labels: labels('ready-for-human') }), issueEvents: [labelled('ready-for-human', 40 * MIN)], pr: pull({ auto_merge: {} }) });
    expect(it).toMatchObject({ stage: 'parked', since: ago(40 * MIN) });
  });

  it('is owner for needs-owner, ahead of parked', () => {
    const it = item({ issue: issue({ labels: labels('ready-for-human') }), pr: pull({ labels: labels('needs-owner', 'agent-review') }), prEvents: [labelled('needs-owner', 30 * MIN)] });
    expect(it).toMatchObject({ stage: 'owner', since: ago(30 * MIN) });
  });

  it('is session for needs-session (#206), since that label, ahead of parked but behind needs-owner', () => {
    const it = item({ issue: issue({ labels: labels('ready-for-human') }), pr: pull({ draft: false, labels: labels('needs-session') }), prEvents: [labelled('needs-session', 25 * MIN)] });
    expect(it).toMatchObject({ stage: 'session', since: ago(25 * MIN) });
    expect(item({ pr: pull({ labels: labels('needs-session', 'needs-owner') }) })).toMatchObject({ stage: 'owner' });
  });

  it('is merged when its PR merged in the last 24 hours, ahead of everything; older is out of the pipeline', () => {
    const merged = pull({ state: 'closed', merged_at: ago(3 * 60 * MIN), labels: labels('needs-owner') });
    expect(item({ issue: issue({ state: 'closed', labels: labels('ready-for-human') }), pr: merged })).toMatchObject({ stage: 'merged', since: ago(3 * 60 * MIN), pr: 52, checks: null });
    expect(item({ issue: issue({ state: 'closed', labels: [] }), pr: pull({ state: 'closed', merged_at: ago(25 * 60 * MIN) }) })).toBeNull();
  });
});

describe('a closed issue (#81)', () => {
  // The runner leaves ready-for-agent on an issue when it closes.
  const closed = issue({ state: 'closed', state_reason: 'completed', labels: labels('ready-for-agent') });
  const back = [labelled('ready-for-agent', 3 * 24 * 60 * MIN), { event: 'unlabeled', created_at: ago(2 * 24 * 60 * MIN), label: { name: 'agent-working' } }];

  it('with ready-for-agent and a merged Part of PR is not in the pipeline (not queued, not stuck)', () => {
    const partial = pull({ body: 'Part of #39', state: 'closed', merged_at: ago(2 * 60 * MIN) });
    expect(item({ issue: closed, issueEvents: back, pr: partial })).toBeNull();
  });

  it('with a PR merged 2 hours ago that says Closes it is merged', () => {
    const closing = pull({ body: 'Closes #39', state: 'closed', merged_at: ago(2 * 60 * MIN) });
    expect(item({ issue: closed, issueEvents: back, pr: closing })).toMatchObject({ stage: 'merged', since: ago(2 * 60 * MIN), stuck: null });
  });

  it('with no PR is not in the pipeline, whatever its labels', () => {
    expect(item({ issue: closed, issueEvents: back })).toBeNull();
    expect(item({ issue: { ...closed, labels: labels('agent-working') } })).toBeNull();
    expect(item({ issue: { ...closed, labels: labels('ready-for-human') } })).toBeNull();
  });

  it('with only an open PR is not in the pipeline', () => {
    expect(item({ issue: closed, pr: pull() })).toBeNull();
  });

  it('keeps the label and PR events, oldest first, for the trail', () => {
    const it = item({ issueEvents: [labelled('agent-working', 20 * MIN), labelled('ready-for-agent', 60 * MIN), { event: 'commented', created_at: ago(30 * MIN) }], pr: pull({ created_at: ago(10 * MIN) }), prEvents: [labelled('agent-review', 5 * MIN)] });
    expect(it!.events.map((e) => e.what)).toEqual(['labelled ready-for-agent', 'labelled agent-working', 'opened pull request #52', '#52: labelled agent-review']);
  });
});

describe('stuck', () => {
  const just = (ms: number) => [ms - MIN, ms + MIN];

  it('queued and not blocked, over 30 minutes', () => {
    const [under, over] = just(STUCK_AFTER_MS.queued);
    expect(item({ issueEvents: [labelled('ready-for-agent', under)] })!.stuck).toBeNull();
    expect(item({ issueEvents: [labelled('ready-for-agent', over)] })!.stuck).toEqual({
      sev: 'high', why: 'Queued 31m; no runner has picked it up', fix: 'gh run list --repo owner/acorn --workflow agent.yml --status queued',
    });
    expect(item({ issueEvents: [labelled('ready-for-agent', over)], blockedBy: [12] })!.stuck).toBeNull();
  });

  it('checks green, over 15 minutes', () => {
    const [under, over] = just(STUCK_AFTER_MS.checksGreen);
    expect(item({ pr: pull(), rollup: green(under) })!.stuck).toBeNull();
    expect(item({ pr: pull(), rollup: green(over) })!.stuck).toEqual({
      sev: 'high', why: 'Green for 16m; waiting on nothing but the agent-review label', fix: 'gh pr edit 52 --repo owner/acorn --add-label agent-review',
    });
  });

  it('checks red over 30 minutes, in any stage, naming the failing checks', () => {
    const [under, over] = just(STUCK_AFTER_MS.checksRed);
    expect(item({ pr: pull(), rollup: red(under) })!.stuck).toBeNull();
    const review = item({ pr: pull({ draft: false, labels: labels('agent-review') }), prEvents: [labelled('agent-review', 2 * MIN)], rollup: red(over) })!;
    expect(review.stage).toBe('review');
    expect(review.stuck).toEqual({ sev: 'high', why: 'Checks red for 31m: test (node 20), lint', fix: 'gh pr checks 52 --repo owner/acorn' });
    expect(review.failing).toEqual(['test (node 20)', 'lint']);
  });

  it('ready, over 15 minutes', () => {
    const [under, over] = just(STUCK_AFTER_MS.ready);
    const at = (ms: number) => item({ pr: pull({ draft: false }), prEvents: [{ event: 'ready_for_review', created_at: ago(ms) }] })!.stuck;
    expect(at(under)).toBeNull();
    expect(at(over)).toEqual({ sev: 'high', why: 'Ready for 16m; not reviewed and not merging', fix: 'gh pr edit 52 --repo owner/acorn --add-label agent-review' });
  });

  it('building over 90 minutes with no working agent run for it', () => {
    const [under, over] = just(STUCK_AFTER_MS.building);
    const building = (ms: number, runs: LiveAgentRun[] = []) =>
      item({ issue: issue({ labels: labels('agent-working') }), issueEvents: [labelled('agent-working', ms)], runs })!.stuck;
    expect(building(under)).toBeNull();
    expect(building(over)).toEqual({ sev: 'high', why: 'Labelled agent-working for 1h 31m, but no agent run is working on it', fix: 'gh issue view 39 --repo owner/acorn --web' });
    expect(building(over, [{ workflow: 'Agent', title: 'Retry webhook on 502', prs: [], state: 'working', start: ago(over) }])).toBeNull();
    // A dispatched run is titled with the workflow's name: its issue is unknown, so it is not a stuck build.
    expect(building(over, [{ workflow: 'Agent', title: 'Agent', prs: [], state: 'working', start: ago(over) }])).toBeNull();
    // Another issue's run, or one still waiting for a runner, does not count.
    expect(building(over, [{ workflow: 'Agent', title: 'Another issue', prs: [], state: 'working', start: ago(over) }])).not.toBeNull();
    expect(building(over, [{ workflow: 'Agent', title: 'Retry webhook on 502', prs: [], state: 'waiting', start: ago(over) }])).not.toBeNull();
  });

  it('owner, with the reason agent-review.yml wrote, else a plain hold', () => {
    const body = 'Closes #39\n\n## 🙋 Owner: do this before merging\nHeld for the owner: changes .github/workflows/ci.yml. Read it, then merge it yourself.\n';
    const held = (b: string) => item({ pr: pull({ body: b, labels: labels('needs-owner') }) })!.stuck;
    expect(held(body)).toEqual({ sev: 'med', why: 'Held for the owner: changes .github/workflows/ci.yml', fix: 'gh pr view 52 --repo owner/acorn --web' });
    expect(held('Closes #39')).toMatchObject({ sev: 'med', why: 'Held for the owner' });
  });

  it("owner, with the reason in agent-review.yml's wording since the Kit's issue #139", () => {
    const held = (b: string) => item({ pr: pull({ body: b, labels: labels('needs-owner') }) })!.stuck;
    expect(held("Closes #39\n\n## 🙋 Owner: do this before merging\nHeld for a person or session agent with the owner's say-so: it changes .github/workflows/ci.yml. Read it, then merge it.\n"))
      .toMatchObject({ why: "Held for a person or session agent with the owner's say-so: it changes .github/workflows/ci.yml" });
    expect(held('Closes #39\n\n## 🙋 Owner: do this before merging\nHeld for a session agent: its owner steps are .claude/ edits, for a session agent to apply. A session agent applies the .claude/ steps, then merges it.\n'))
      .toMatchObject({ why: 'Held for a session agent: its owner steps are .claude/ edits, for a session agent to apply' });
  });

  it('session, with the reason agent-review.yml wrote, else what the label means (#206)', () => {
    const body = 'Closes #39\n\n## 🙋 Owner: do this before merging\nHeld for a session agent: it needs a hook. A session agent applies the .claude/ steps, then merges it.\n';
    const held = (b: string) => item({ pr: pull({ body: b, labels: labels('needs-session') }) })!.stuck;
    expect(held(body)).toEqual({ sev: 'med', why: 'Held for a session agent: it needs a hook', fix: 'gh pr view 52 --repo owner/acorn --web' });
    // agent-review leaves a body whose Owner section lists the .claude/ steps as it was: the label says why.
    const steps = 'Closes #39\n\n## 🙋 Owner: do this before merging\n1. Apply this diff to `.claude/settings.json`:\n';
    expect(held(steps)).toMatchObject({ sev: 'med', why: 'Held for a session agent: its owner steps are .claude/ edits, for a session agent to apply' });
  });

  it('session, but a frozen promotion comes first: that is the owner’s (#206)', () => {
    const frozen = item({ issue: issue({ labels: labels('promotion-frozen') }), pr: pull({ labels: labels('needs-session') }) })!;
    expect(frozen).toMatchObject({ stage: 'session', stuck: { why: expect.stringMatching(/^Promotion frozen/) } });
  });

  it('parked', () => {
    expect(item({ issue: issue({ labels: labels('ready-for-human') }) })!.stuck).toEqual({ sev: 'med', why: 'Agent parked it: ready-for-human', fix: 'gh issue view 39 --repo owner/acorn --web' });
  });

  it('a frozen promotion (promotion-frozen), at once and in any stage before merged: prod is held (#109)', () => {
    const frozen = { sev: 'med', why: 'Promotion frozen: a dev proof failed, so prod stays on its last promoted commit', fix: 'gh issue view 39 --repo owner/acorn --web' };
    expect(item({ issue: issue({ labels: labels('promotion-frozen', 'ready-for-agent') }), issueEvents: [labelled('ready-for-agent', 1 * MIN)] })!.stuck).toEqual(frozen);
    expect(item({ issue: issue({ labels: labels('promotion-frozen', 'agent-working') }), issueEvents: [labelled('agent-working', 1 * MIN)] })!.stuck).toEqual(frozen);
    // Its fix merged: dev is proving it again, and the issue is no longer the owner's.
    expect(item({ issue: issue({ state: 'closed', labels: labels('promotion-frozen') }), pr: pull({ state: 'closed', merged_at: ago(MIN) }) })!.stuck).toBeNull();
  });
});

describe('a partial pull request (Part of #n)', () => {
  const unlabelled = (name: string, ms: number): GhEvent => ({ event: 'unlabeled', created_at: ago(ms), label: { name } });
  const partial = (o: Partial<GhPull> = {}) => pull({ body: 'Did the first half.\n\nPart of #39', ...o });
  const mergedPartial = (o: Partial<GhPull> = {}) => partial({ number: 48, state: 'closed', draft: false, created_at: ago(5 * 60 * MIN), merged_at: ago(2 * 60 * MIN), ...o });

  it('in review → the item is in review, with its PR, and not stuck in the queue', () => {
    const run: LiveAgentRun = { workflow: 'Agent review', title: 'Retry webhook on 502', prs: [52], state: 'working', start: ago(20 * MIN) };
    const it = item({ issueEvents: [labelled('ready-for-agent', 115 * MIN)], pr: partial({ draft: false }), runs: [run] });
    expect(it).toMatchObject({ stage: 'review', since: ago(20 * MIN), pr: 52, prs: [52], stuck: null });
  });

  it('merged, with the issue labelled ready-for-agent again → queued, since the later of the label and the end of the last build', () => {
    const issueEvents = [labelled('ready-for-agent', 6 * 60 * MIN), labelled('agent-working', 5.5 * 60 * MIN), unlabelled('agent-working', 5 * 60 * MIN)];
    const it = item({ issueEvents, pulls: [mergedPartial({ merged_at: ago(40 * MIN) })] });
    expect(it).toMatchObject({ stage: 'queued', since: ago(5 * 60 * MIN), pr: 48, prs: [48], checks: null });
    expect(it!.stuck).toEqual({ sev: 'high', why: 'Back in the queue for 5h after a partial PR', fix: 'gh run list --repo owner/acorn --workflow agent.yml --status queued' });
    // Labelled again after the build ended: since that label.
    expect(item({ issueEvents: [...issueEvents, labelled('ready-for-agent', 10 * MIN)], pulls: [mergedPartial()] })).toMatchObject({ stage: 'queued', since: ago(10 * MIN), stuck: null });
  });

  it('a build that ended without a PR: back in the queue after an agent run', () => {
    const it = item({ issueEvents: [labelled('ready-for-agent', 3 * 60 * MIN), labelled('agent-working', 2 * 60 * MIN), unlabelled('agent-working', 100 * MIN)] });
    expect(it).toMatchObject({ stage: 'queued', since: ago(100 * MIN) });
    expect(it!.stuck!.why).toBe('Back in the queue for 1h 40m after an agent run');
  });

  it('the queued rule stays silent while any agent run on the issue or one of its PRs is working or waiting', () => {
    const queued = (runs: LiveAgentRun[]) => item({ issueEvents: [labelled('ready-for-agent', 115 * MIN)], pulls: [mergedPartial()], runs })!.stuck;
    const run = (o: Partial<LiveAgentRun>): LiveAgentRun => ({ workflow: 'Agent review', title: 'Other', prs: [], state: 'working', start: ago(5 * MIN), ...o });
    expect(queued([run({ prs: [48] })])).toBeNull();
    expect(queued([run({ workflow: 'Agent', title: 'Retry webhook on 502', state: 'waiting' })])).toBeNull();
    expect(queued([run({ workflow: 'Agent mention', prs: [48], state: 'waiting' })])).toBeNull();
    // Another issue's run, or a workflow that is not an agent's, does not count.
    expect(queued([run({ prs: [77] })])!.why).toBe('Queued 1h 55m; no runner has picked it up');
    expect(queued([run({ workflow: 'CI', prs: [48] })])).not.toBeNull();
  });

  it('one merged partial PR and one open one: the stage and pr come from the open one, prs lists both', () => {
    const it = item({ pulls: [partial({ number: 55, created_at: ago(60 * MIN) }), mergedPartial()], rollup: { checks: 'green', failing: [], at: ago(5 * MIN) } });
    expect(it).toMatchObject({ stage: 'checks', pr: 55, prs: [48, 55], checks: 'green' });
    expect(it!.events.map((e) => e.what)).toEqual(['opened pull request #48', '#48: merged', 'opened pull request #55']);
  });

  it('a merged partial PR is not merged: the issue is still open; a PR that closes it is', () => {
    expect(item({ issue: issue({ labels: [] }), pulls: [mergedPartial()] })).toBeNull();
    const closing = pull({ number: 60, body: 'Closes #39', state: 'closed', merged_at: ago(30 * MIN) });
    expect(item({ issue: issue({ state: 'closed', labels: [] }), pulls: [mergedPartial(), closing] })).toMatchObject({ stage: 'merged', pr: 60, prs: [48, 60] });
  });
});

describe('rollup', () => {
  const cr = (o: Partial<GhCheckRun>): GhCheckRun => ({ id: 1, name: 'test', status: 'completed', conclusion: 'success', completed_at: ago(10 * MIN), ...o });
  const none = () => false;

  it('is none with no check runs, green when all completed well, timed by the latest completion', () => {
    expect(rollup([], none)).toEqual({ checks: 'none', failing: [], at: null });
    expect(rollup([cr({}), cr({ id: 2, completed_at: ago(3 * MIN), conclusion: 'skipped' })], none)).toEqual({ checks: 'green', failing: [], at: ago(3 * MIN) });
  });

  it('is pending while any run is not completed, and red on failure, timed_out or cancelled (red wins)', () => {
    expect(rollup([cr({}), cr({ id: 2, status: 'in_progress', conclusion: null, completed_at: null })], none).checks).toBe('pending');
    for (const c of ['failure', 'timed_out', 'cancelled']) {
      expect(rollup([cr({ name: 'lint', conclusion: c }), cr({ id: 2, status: 'queued', conclusion: null, completed_at: null })], none)).toMatchObject({ checks: 'red', failing: ['lint'] });
    }
  });

  it('leaves out an Agent… job, so the agent’s own review is not a check', () => {
    const runs = [cr({ id: 7 }), cr({ id: 99, name: 'review', status: 'in_progress', conclusion: null, completed_at: null })];
    expect(rollup(runs, (r) => r.id === 99).checks).toBe('green');
    expect(rollup([runs[1]], (r) => r.id === 99).checks).toBe('none');
  });
});

describe('linking and blocking', () => {
  it('links a PR to the issues it closes, fixes or resolves, in any case', () => {
    expect(linkedIssues('Closes #62\nfixes #7, RESOLVES #8\nPart of #61\nresolved #9')).toEqual([62, 7, 8, 9]);
    expect(linkedIssues(null)).toEqual([]);
    expect(linkedIssues('Closes #620x')).toEqual([]);
  });

  it('reads a PR that does part of an issue from its Part of #n line, in any case', () => {
    expect(partOfIssues('Did half.\n\nPart of #29\npart of #30, PART OF #29')).toEqual([29, 30]);
    expect(partOfIssues('Closes #29')).toEqual([]);
    expect(partOfIssues(null)).toEqual([]);
  });

  it('reads Blocked by: lines as the runner’s gate does', () => {
    expect(blockedByLines('Text\nBlocked by: #3, #4\n- **Blocked by:** #5\nnot blocked by: #6\nBLOCKED BY #7')).toEqual([3, 4, 5]);
  });

  it('times a stage from the latest labelled event of that label', () => {
    expect(labelSince([labelled('x', 30 * MIN), labelled('y', 5 * MIN), labelled('x', 10 * MIN), { event: 'unlabeled', created_at: ago(MIN), label: { name: 'x' } }], 'x')).toBe(ago(10 * MIN));
    expect(labelSince([], 'x')).toBeNull();
  });

  it('writes durations as the stuck reasons do', () => {
    expect([dur(40 * MIN), dur(120 * MIN), dur(130 * MIN), dur(26 * 60 * MIN)]).toEqual(['40m', '2h', '2h 10m', '1d 2h']);
  });
});

describe('mergedPerDay', () => {
  it('counts merges per 24 hours over 7 days, oldest first, the last being the 24 h up to now', () => {
    const now = new Date('2026-03-05T12:00:00Z');
    const h = (n: number) => new Date(now.getTime() - n * 3600_000).toISOString();
    expect(mergedPerDay([h(1), h(23), h(25), h(24 * 6 + 1), h(24 * 7 + 1), h(-1)], now)).toEqual([1, 0, 0, 0, 0, 1, 2]);
    expect(mergedPerDay([], now)).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });
});
