// The holds line (#182): of the pull requests opened in the last 14 days, how many a hold stopped, why, and how long each
// reason's holds waited from the hold to the merge. A hold is agent-review's "Needs … before merging" comment (its
// Enforce the holds step), read whether or not the pull request still has `needs-owner` or `needs-session`: a second
// review takes the label off. Pure: github.ts reads the pull requests and comments, this counts them.

import type { HoldKind, HoldReason, Holds } from './state.js';

/** The holds line looks back this far. */
export const HOLDS_DAYS = 14;

/** The first line of agent-review's hold comment. */
export const HOLD_HEADING = "## 🙋 Needs a person or session agent with the owner's say-so before merging";

/** Every wording of that first line: "the owner" before the Kit's issue #139, then who the hold waits for. */
const HOLD_HEADING_LINE = /^## 🙋 Needs (the owner|a person or session agent with the owner's say-so|a session agent) before merging\s*$/;

/** Whether a comment is agent-review's hold comment, in any of its wordings. */
export const isHoldComment = (body: string): boolean => HOLD_HEADING_LINE.test(body.split('\n', 1)[0]);

export interface HoldPull {
  number: number;
  created_at: string;
  merged_at: string | null;
}

export interface HoldComment {
  /** The pull request's (issue's) number. */
  number: number;
  created_at: string;
  body: string;
}

/** What each kind is called on the page. `other` is shown as the reason itself. */
export const KIND_LABEL: Record<Exclude<HoldKind, 'other'>, string> = {
  'staged-workflow': 'a staged workflow to read',
  'held-path': 'a held path',
  'owner-steps': 'other owner steps',
  'one-way': 'a one-way door',
  loosened: 'a loosened check',
  review: 'a review that did not finish or whose fixes were too large',
};

/** The reason of a comment without a `Why:` line. */
export const NO_WHY = 'no Why: line';

/** A step line that is a staged workflow's own step alone (agent-review's hold.sh drops the same lines since #139). */
const STAGED_STEP = /^\s*([0-9]+[.)]|[-*])?\s*read the staged workflow in the diff, then merge\.?\s*$/i;

/** A hold comment's kind and its reason as shown: the `Why:` line, without "Why:", the auto-merge note and the full stop.
 * The kinds follow agent-review's hold.sh and holds.py; a reason none of them knows is `other`, shown as itself. */
export function classifyHold(body: string): { kind: HoldKind; reason: string } {
  const lines = body.split('\n');
  const at = lines.findIndex((l) => /^Why:/.test(l));
  if (at < 0) return { kind: 'other', reason: NO_WHY };
  const why = lines[at].replace(/^Why:\s*/, '').replace(/\s*\(Auto-merge turned back off\.\)\s*$/, '').replace(/\.\s*$/, '').trim();
  const kind = kindOf(why, lines.slice(at + 1).join('\n'));
  return { kind, reason: kind === 'other' ? why || NO_WHY : KIND_LABEL[kind] };
}

function kindOf(why: string, steps: string): HoldKind {
  // A review that skipped the code-review skill comes first in its Why, before any other hold.
  if (/^the review skipped the code-review skill|^the review never started|Standards\/Spec sections|reviews could not be read|review's own fixes|own fixes changed .* lines/i.test(why)) return 'review';
  // Since #139 the staged-workflow policy reads a staged workflow and names what it found; before it, the staged
  // workflow's own step ("Read the staged workflow in the diff, then merge.") was an owner step.
  // A held path names its files, which can hold any word below ("it changes src/threshold.ts").
  if (/^it changes (?!the review's own rules|an agent workflow)/i.test(why)) return /staged-workflows\//.test(why) ? 'staged-workflow' : 'held-path';
  if (/staged workflow|staged-workflow|^it stages |an agent workflow|references a new secret|widens the workflow's permissions|permissions beyond the workflow's|adds a trigger that runs with secrets|uses an action not pinned/i.test(why)) return 'staged-workflow';
  // Since #139 hold.sh holds for owner steps only when a step other than the staged workflow's own is left, but the
  // comment lists every step: any other step makes it other owner steps.
  if (/^the pull request has steps for the owner/i.test(why)) {
    const other = steps.split('\n').filter((l) => /\w/.test(l) && !STAGED_STEP.test(l));
    return other.length ? 'owner-steps' : 'staged-workflow';
  }
  if (/one-way door|rewrites a migration|^its migration |^its Terraform plan (destroys|replaces) /i.test(why)) return 'one-way';
  if (/threshold|test file|removes \d+ tests?\b|skips a test|assert less|the review's own rules/i.test(why)) return 'loosened';
  if (/^it changes /i.test(why)) return 'held-path';
  return 'other';
}

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** The holds line from the pull requests and the issue comments read: the pull requests opened since `now` − 14 days,
 * those with a hold comment, grouped by the first hold's reason, the most held first. A pull request held more than once
 * counts once, by its first hold; its wait runs from that hold to its merge, and one not merged has none. */
export function holdsOf(pulls: HoldPull[], comments: HoldComment[], now: Date): Holds {
  const since = now.getTime() - HOLDS_DAYS * 24 * 3600_000;
  const opened = pulls.filter((p) => Date.parse(p.created_at) >= since);
  const firstHold = new Map<number, HoldComment>();
  for (const c of comments) {
    if (!isHoldComment(c.body)) continue;
    const had = firstHold.get(c.number);
    if (!had || Date.parse(c.created_at) < Date.parse(had.created_at)) firstHold.set(c.number, c);
  }
  const groups = new Map<string, { kind: HoldKind; reason: string; held: number; waits: number[] }>();
  let held = 0;
  for (const p of opened) {
    const c = firstHold.get(p.number);
    if (!c) continue;
    held++;
    const { kind, reason } = classifyHold(c.body);
    const g = groups.get(reason) ?? { kind, reason, held: 0, waits: [] };
    g.held++;
    if (p.merged_at) g.waits.push((Date.parse(p.merged_at) - Date.parse(c.created_at)) / 3600_000);
    groups.set(reason, g);
  }
  const reasons: HoldReason[] = [...groups.values()]
    .map(({ kind, reason, held, waits }) => {
      const m = median(waits);
      return { kind, reason, held, merged: waits.length, medianWaitHours: m === null ? null : Math.round(m * 10) / 10 };
    })
    .sort((a, b) => b.held - a.held || a.reason.localeCompare(b.reason));
  return { days: HOLDS_DAYS, opened: opened.length, held, reasons };
}
