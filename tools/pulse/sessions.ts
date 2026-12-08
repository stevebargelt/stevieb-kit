// Sessions on this machine, from transcripts rather than processes: the daemon, IDE extension and desktop
// app make process lists unreliable.

import fs from 'node:fs';
import path from 'node:path';
import { latestActivity, TranscriptTail, type Entry, type Usage } from './transcripts.js';

const DAY = 24 * 3600_000;
export const WORKING_MS = 90_000;
export const IDLE_MS = 30 * 60_000;
export const GAP_MS = 10 * 60_000;
export const MIN_BAR_MS = 60_000;
/** Sessions are read back this far: the timeline's 7 days. */
export const SESSION_DAYS = 7;

export type SessionState = 'working' | 'idle' | 'ended';

export interface Segment {
  start: string;
  end: string;
}

export interface Session {
  kind: 'claude' | 'codex';
  id: string;
  project: string;
  cwd: string | null;
  title: string;
  state: SessionState;
  /** When the transcript was last written. */
  lastWrite: string;
  /** Claude subagents whose transcripts were written in the last 90 s. */
  subagents: number;
  segments: Segment[];
  /** The latest tool call (`Read · src/a.ts`), or null. */
  lastTool: string | null;
  /** The latest assistant text, first 300 chars, or null. */
  lastText: string | null;
}

/** What the drawer shows of a session beyond its reading: read on demand. */
export interface SessionDetail {
  /** The transcript's file name. */
  transcript: string;
  /** Null for a Codex transcript with no `token_count` events. */
  usage: Usage | null;
  /** The transcript's last entries, oldest first. */
  activity: Entry[];
}

/** working = written in the last 90 s; idle (waiting on the owner) = in the last 30 min; else ended. */
export function sessionState(lastWriteMs: number, nowMs: number): SessionState {
  const age = nowMs - lastWriteMs;
  if (age <= WORKING_MS) return 'working';
  if (age <= IDLE_MS) return 'idle';
  return 'ended';
}

/** Activity bars: timestamps split at gaps over 10 minutes, each bar at least 1 minute long. */
export function splitSegments(timestamps: number[]): Segment[] {
  const ts = [...timestamps].sort((a, b) => a - b);
  const out: Segment[] = [];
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

/** `<root>/worktrees/<app>/…` → app; `<root>/<app>/…` → app; else the folder name. */
export function projectFromCwd(cwd: string | null, codeRoot: string): string {
  if (!cwd) return 'unknown';
  const root = codeRoot.replace(/\/+$/, '');
  const rel = cwd.startsWith(root + '/') ? cwd.slice(root.length + 1).split('/') : null;
  if (rel) {
    if (rel[0] === 'worktrees' && rel[1]) return rel[1];
    if (rel[0]) return rel[0];
  }
  return path.basename(cwd) || cwd;
}

export interface SessionPaths {
  /** `$CLAUDE_CONFIG_DIR`, else `~/.claude`. */
  claudeDir: string;
  /** `~/.codex`. */
  codexDir: string;
  /** Where the owner's code lives, `~/code` by default. */
  codeRoot: string;
}

function mtime(p: string): number {
  try {
    return fs.statSync(p).mtimeMs;
  } catch {
    return -Infinity;
  }
}

function list(dir: string): string[] {
  try {
    return fs.readdirSync(dir).map((f) => path.join(dir, f));
  } catch {
    return [];
  }
}

function ymd(d: Date): string[] {
  return [String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')];
}

/** Keeps a TranscriptTail per file between reads, so each read only parses what was appended. */
export class SessionSource {
  private tails = new Map<string, TranscriptTail>();

  constructor(private readonly paths: SessionPaths) {}

  private files(nowMs: number): { file: string; kind: 'claude' | 'codex' }[] {
    const since = nowMs - SESSION_DAYS * DAY;
    const out: { file: string; kind: 'claude' | 'codex' }[] = [];
    for (const proj of list(path.join(this.paths.claudeDir, 'projects'))) {
      for (const f of list(proj)) if (f.endsWith('.jsonl') && mtime(f) >= since) out.push({ file: f, kind: 'claude' });
    }
    // Codex files a transcript under the day it started: today and the 7 days before.
    for (let back = 0; back <= SESSION_DAYS; back++) {
      const day = path.join(this.paths.codexDir, 'sessions', ...ymd(new Date(nowMs - back * DAY)));
      for (const f of list(day)) if (f.endsWith('.jsonl') && mtime(f) >= since) out.push({ file: f, kind: 'codex' });
    }
    return out;
  }

  read(now: Date): Session[] {
    const nowMs = now.getTime();
    const since = nowMs - SESSION_DAYS * DAY;
    const seen = new Set<string>();
    const out: Session[] = [];
    for (const { file, kind } of this.files(nowMs)) {
      seen.add(file);
      let tail = this.tails.get(file);
      if (!tail) this.tails.set(file, (tail = new TranscriptTail(file)));
      tail.read();
      const f = tail.facts;
      f.timestamps = f.timestamps.filter((t) => t >= since);
      const last = mtime(file);
      const id = path.basename(file, '.jsonl');
      const subDir = path.join(path.dirname(file), id, 'subagents');
      const subagents = kind === 'claude' ? list(subDir).filter((s) => s.endsWith('.jsonl') && nowMs - mtime(s) <= WORKING_MS).length : 0;
      out.push({
        kind,
        id,
        project: projectFromCwd(f.cwd, this.paths.codeRoot),
        cwd: f.cwd,
        title: kind === 'codex' ? 'Codex session' : (f.customTitle ?? f.aiTitle ?? 'Claude session'),
        state: sessionState(last, nowMs),
        lastWrite: new Date(last).toISOString(),
        subagents,
        segments: splitSegments(f.timestamps),
        lastTool: f.lastTool,
        lastText: f.lastText,
      });
    }
    for (const k of this.tails.keys()) if (!seen.has(k)) this.tails.delete(k);
    return out;
  }

  /** The usage summed while reading and the transcript's latest activity, for a session the last `read` found. */
  detail(id: string): SessionDetail | null {
    for (const [file, tail] of this.tails) {
      if (path.basename(file, '.jsonl') !== id) continue;
      let activity: Entry[] = [];
      try {
        activity = latestActivity(file);
      } catch {
        // the file went away between reads: show what was summed
      }
      return { transcript: path.basename(file), usage: tail.facts.usage, activity };
    }
    return null;
  }
}
