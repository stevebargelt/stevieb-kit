import { describe, expect, it } from 'vitest';
import { classifyHold, holdsOf, HOLD_HEADING, type HoldComment, type HoldPull } from './holds.js';

const now = new Date('2026-12-14T12:00:00Z');
const H = 3600_000;
const at = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * H).toISOString();
/** A hold comment as agent-review's Enforce the holds step writes it. */
const hold = (number: number, hoursAgo: number, why: string | null, steps = '') => ({
  number,
  created_at: at(hoursAgo),
  body: [HOLD_HEADING, '', ...(why === null ? [] : [`Why: ${why}`]), ...(steps ? ['', steps] : [])].join('\n'),
});

describe('classifyHold', () => {
  // Each reason agent-review's hold.sh and holds.py write, recorded from the Kit's own pull requests.
  it.each([
    ['the pull request has steps for the owner.', '1. Read the staged workflow in the diff, then merge.', 'staged-workflow', 'a staged workflow to read'],
    ['it references a new secret (ci.yml: FOO).', '', 'staged-workflow', 'a staged workflow to read'],
    ['it changes an agent workflow (agent.yml), which runs the agents and their review.', '', 'staged-workflow', 'a staged workflow to read'],
    ['it changes runners/github-actions/bin/install-agent-action, runners/github-actions/docs/agent-runner-setup.md.', '', 'held-path', 'a held path'],
    ['the pull request has steps for the owner.', '1. Set the secret FOO.', 'owner-steps', 'other owner steps'],
    // Since #139 the staged workflow's own step alone holds nothing, so a hold listing it with another step is for that step.
    ['the pull request has steps for the owner.', '1. Set the secret FOO.\n2. Read the staged workflow in the diff, then merge.', 'owner-steps', 'other owner steps'],
    // A held path whose file names hold a loosened check's or a staged workflow's words is still a held path.
    ['it changes migrations/test file threshold.sql.', '', 'held-path', 'a held path'],
    ['it changes .github/staged-workflows/ci.yml.', '', 'staged-workflow', 'a staged workflow to read'],
    ['its Terraform plan destroys azurerm_postgresql_flexible_server.db.', '', 'one-way', 'a one-way door'],
    ['its Merge Danger says one-way door.', '', 'one-way', 'a one-way door'],
    ['it carries one-way-door.', '', 'one-way', 'a one-way door'],
    ['it carries needs-owner. (Auto-merge turned back off.)', '', 'owner-steps', 'other owner steps'],
    ['it rewrites a migration already on main (db/1.sql).', '', 'one-way', 'a one-way door'],
    ['it lowers a threshold (vitest.config.ts: 80 -> 60).', '', 'loosened', 'a loosened check'],
    ['it skips a test (a.test.ts: it.skip(...)).', '', 'loosened', 'a loosened check'],
    ["it changes the review's own rules (.github/agent-runner/holds.py).", '', 'loosened', 'a loosened check'],
    ["the review's own fixes changed 82 lines of code (over 40), and nothing reviewed them. (Auto-merge turned back off.)", '', 'review', 'a review that did not finish or whose fixes were too large'],
    ["the second review of the review's own fixes did not finish (failure).", '', 'review', 'a review that did not finish or whose fixes were too large'],
    ['the review skipped the code-review skill (no Standards/Spec sections); it changes a.yml.', '', 'review', 'a review that did not finish or whose fixes were too large'],
    ['this repository has not opted in to auto-merge.', '', 'other', 'this repository has not opted in to auto-merge'],
  ])('%s → %s', (why, steps, kind, reason) => {
    expect(classifyHold(hold(1, 1, why, steps).body)).toEqual({ kind, reason });
  });

  it('a comment with no Why: line is other, shown as such', () => {
    expect(classifyHold(hold(1, 1, null).body)).toEqual({ kind: 'other', reason: 'no Why: line' });
  });
});

describe('holdsOf', () => {
  it('counts the pull requests opened in 14 days, those held, and each reason’s median wait from the hold to the merge', () => {
    const pulls: HoldPull[] = [
      // Held for a staged workflow, merged 40 h after the hold. Its label was taken off: the
      // comment still counts.
      { number: 1, created_at: at(100), merged_at: at(50) },
      // Held for a staged workflow, merged 20 h after.
      { number: 2, created_at: at(80), merged_at: at(40) },
      // Held for a staged workflow, still open: no wait.
      { number: 3, created_at: at(30), merged_at: null },
      // Held first for a path, then again for owner steps: its first hold counts, and its wait runs from it.
      { number: 4, created_at: at(70), merged_at: at(10) },
      // A comment with no Why: line.
      { number: 5, created_at: at(60), merged_at: at(55) },
      // Not held.
      { number: 6, created_at: at(20), merged_at: at(19) },
      // Opened before the 14 days: not counted, nor its hold.
      { number: 7, created_at: at(15 * 24), merged_at: at(13 * 24) },
    ];
    const comments: HoldComment[] = [
      hold(1, 90, 'the pull request has steps for the owner.', '1. Read the staged workflow in the diff, then merge.'),
      hold(2, 60, 'the pull request has steps for the owner.', '1. Read the staged workflow in the diff, then merge.'),
      hold(3, 25, 'the pull request has steps for the owner.', '1. Read the staged workflow in the diff, then merge.'),
      hold(4, 50, 'the pull request has steps for the owner.', '1. Set FOO.'),
      hold(4, 65, 'it changes runners/github-actions/bin/install-agent-action.'),
      hold(5, 58, null),
      { number: 6, created_at: at(19.5), body: 'Looks good.' },
      hold(7, 14 * 24, 'it changes a.yml.'),
    ];
    expect(holdsOf(pulls, comments, now)).toEqual({
      days: 14,
      opened: 6,
      held: 5,
      reasons: [
        { kind: 'staged-workflow', reason: 'a staged workflow to read', held: 3, merged: 2, medianWaitHours: 30 },
        { kind: 'held-path', reason: 'a held path', held: 1, merged: 1, medianWaitHours: 55 },
        { kind: 'other', reason: 'no Why: line', held: 1, merged: 1, medianWaitHours: 3 },
      ],
    });
  });

  it('groups one held pull request of each kind under its kind', () => {
    const whys: [string, string][] = [
      ['the pull request has steps for the owner.', '1. Read the staged workflow in the diff, then merge.'],
      ['it changes runners/github-actions/bin/install-agent-action.', ''],
      ['the pull request has steps for the owner.', '1. Set the secret FOO.'],
      ['its Merge Danger says one-way door.', ''],
      ['it lowers a threshold (vitest.config.ts: 80 -> 60).', ''],
      ["the review's own fixes changed 82 lines of code (over 40), and nothing reviewed them. (Auto-merge turned back off.)", ''],
      ['iOS change not verified on a simulator.', ''],
    ];
    const pulls = whys.map((_, i) => ({ number: i + 1, created_at: at(48), merged_at: at(48 - 2 * (i + 1)) }));
    const comments = whys.map(([why, steps], i) => hold(i + 1, 48, why, steps));
    const line = holdsOf(pulls, comments, now);
    expect(line).toMatchObject({ opened: 7, held: 7 });
    // One each, so in the order of their reasons.
    expect(line.reasons.map((r) => [r.kind, r.reason, r.held, r.medianWaitHours])).toEqual([
      ['held-path', 'a held path', 1, 4],
      ['loosened', 'a loosened check', 1, 10],
      ['one-way', 'a one-way door', 1, 8],
      ['review', 'a review that did not finish or whose fixes were too large', 1, 12],
      ['staged-workflow', 'a staged workflow to read', 1, 2],
      ['other', 'iOS change not verified on a simulator', 1, 14],
      ['owner-steps', 'other owner steps', 1, 6],
    ]);
  });

  it("counts every wording of the hold comment's heading: the owner's at first, and the one since", () => {
    const pulls = [1, 2, 3].map((number) => ({ number, created_at: at(48), merged_at: null }));
    const headed = (number: number, heading: string) => ({ number, created_at: at(24), body: `${heading}\n\nWhy: its Merge Danger says one-way door.` });
    const comments = [
      headed(1, '## 🙋 Needs the owner before merging'),
      headed(2, "## 🙋 Needs a person, or a session agent with the owner's say-so, before merging"),
      headed(3, 'Needs the owner before merging, quoted in another comment'),
    ];
    expect(holdsOf(pulls, comments, now)).toMatchObject({ opened: 3, held: 2 });
  });

  it('is zero of zero with no pull requests', () => {
    expect(holdsOf([], [], now)).toEqual({ days: 14, opened: 0, held: 0, reasons: [] });
  });
});
