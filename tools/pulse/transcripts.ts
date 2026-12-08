// Reading Claude Code and Codex transcripts incrementally: only what was appended since the last read.

import fs from 'node:fs';

/** The first read starts at most this far from the end: transcripts reach 50 MB and more. */
export const FIRST_READ_MAX = 16 * 1024 * 1024;

export interface TranscriptFacts {
  /** Every `"timestamp"` seen, as epoch ms (the caller drops those older than 24 h). */
  timestamps: number[];
  cwd: string | null;
  customTitle: string | null;
  aiTitle: string | null;
}

const TS = /"timestamp":"([^"]+)"/;
const CWD = /"cwd":"((?:[^"\\]|\\.)*)"/;
const CUSTOM = /"customTitle":"((?:[^"\\]|\\.)*)"/;
const AI = /"aiTitle":"((?:[^"\\]|\\.)*)"/;

function unescape(s: string): string {
  try {
    return JSON.parse(`"${s}"`) as string;
  } catch {
    return s;
  }
}

/** Folds lines into facts, by regex rather than a full parse: the first cwd, the latest titles. */
export function scanLines(lines: string[], facts: TranscriptFacts): void {
  for (const line of lines) {
    const ts = TS.exec(line);
    if (ts) {
      const t = Date.parse(ts[1]);
      if (!Number.isNaN(t)) facts.timestamps.push(t);
    }
    if (facts.cwd === null) {
      const c = CWD.exec(line);
      if (c) facts.cwd = unescape(c[1]);
    }
    const ct = CUSTOM.exec(line);
    if (ct) facts.customTitle = unescape(ct[1]);
    const at = AI.exec(line);
    if (at) facts.aiTitle = unescape(at[1]);
  }
}

/** One transcript file, read from where the last read stopped. A file that shrank is read again from the start. */
export class TranscriptTail {
  private offset = -1;
  /** The bytes after the last newline: a line still being written. Kept as bytes, so a character split
   * across two reads is decoded whole. */
  private rest: Buffer = Buffer.alloc(0);
  readonly facts: TranscriptFacts = { timestamps: [], cwd: null, customTitle: null, aiTitle: null };

  /** @param firstReadMax how far from the end a first read starts; FIRST_READ_MAX unless a test needs less. */
  constructor(
    readonly path: string,
    private readonly firstReadMax: number = FIRST_READ_MAX,
  ) {}

  /** Reads what was appended and returns the complete lines it held. */
  read(): string[] {
    const size = fs.statSync(this.path).size;
    let dropFirst = false;
    if (this.offset < 0 || size < this.offset) {
      if (this.offset >= 0) this.reset();
      this.offset = Math.max(0, size - this.firstReadMax);
      dropFirst = this.offset > 0;
    }
    if (size === this.offset) return [];
    const fd = fs.openSync(this.path, 'r');
    const buf = Buffer.alloc(size - this.offset);
    try {
      fs.readSync(fd, buf, 0, buf.length, this.offset);
    } finally {
      fs.closeSync(fd);
    }
    this.offset = size;
    const all = Buffer.concat([this.rest, buf]);
    const cut = all.lastIndexOf(0x0a) + 1;
    this.rest = all.subarray(cut);
    const parts = all.subarray(0, cut).toString('utf8').split('\n');
    if (dropFirst) parts.shift();
    const lines = parts.filter((l) => l.length > 0);
    scanLines(lines, this.facts);
    return lines;
  }

  private reset(): void {
    this.rest = Buffer.alloc(0);
    this.facts.timestamps = [];
    this.facts.cwd = null;
    this.facts.customTitle = null;
    this.facts.aiTitle = null;
  }
}
