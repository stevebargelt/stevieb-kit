// Reading Claude Code and Codex transcripts incrementally: only what was appended since the last read.

import fs from 'node:fs';

/** The first read starts at most this far from the end: transcripts reach 50 MB and more. */
export const FIRST_READ_MAX = 16 * 1024 * 1024;

export interface Usage {
  /** Assistant messages (Claude), or `token_count` events (Codex). */
  turns: number;
  /** Claude: input + cache read + cache creation tokens, summed. Codex: total input tokens. */
  tokensIn: number;
  tokensOut: number;
  /** The latest message's tokens in: how full the context is now. */
  context: number;
  /** The latest model named, as written. */
  model: string | null;
}

export interface TranscriptFacts {
  /** Every `"timestamp"` seen, as epoch ms (the caller drops those older than 7 days). */
  timestamps: number[];
  cwd: string | null;
  customTitle: string | null;
  aiTitle: string | null;
  /** Null until a Claude assistant message or a Codex `token_count` event is read. */
  usage: Usage | null;
  /** The latest tool call, formatted as `formatTool` does. */
  lastTool: string | null;
  /** The latest assistant text, first `TEXT_MAX` chars. */
  lastText: string | null;
  /** The latest model named, kept apart from `usage`: a Codex `turn_context` names one before any `token_count`. */
  model: string | null;
  /** The Claude message last counted: one message is written as several lines, each with the same id and usage. */
  counted: { id: string; tokensIn: number; tokensOut: number } | null;
}

/** One line of a transcript as the drawer shows it. */
export interface Entry {
  who: 'user' | 'assistant' | 'tool';
  text: string;
}

export const TOOL_ARG_MAX = 120;
export const TEXT_MAX = 300;
/** How much of a transcript's end the drawer's Latest activity reads, and how many entries it keeps. */
export const ACTIVITY_BYTES = 256 * 1024;
export const ACTIVITY_ENTRIES = 12;

/** `<tool> · <file_path, command or description, first 120 chars>`, or the tool's name alone. */
export function formatTool(name: string, input: unknown): string {
  let o = input;
  if (typeof o === 'string') {
    try {
      o = JSON.parse(o);
    } catch {
      o = { command: o };
    }
  }
  const r = (o ?? {}) as Record<string, unknown>;
  const raw = r.file_path ?? r.command ?? r.cmd ?? r.description;
  const arg = Array.isArray(raw) ? raw.join(' ') : typeof raw === 'string' ? raw : '';
  return arg ? `${name} · ${arg.slice(0, TOOL_ARG_MAX)}` : name;
}

type Json = Record<string, any>;

function parse(line: string): Json | null {
  try {
    const o = JSON.parse(line);
    return o && typeof o === 'object' ? o : null;
  } catch {
    return null;
  }
}

const textOf = (c: unknown): string => (typeof c === 'string' ? c : '');

/** The entries one transcript line holds, Claude's or Codex's: user and assistant text and tool calls. Tool
 * results, images, thinking and system lines hold none. */
export function entriesOf(line: string): Entry[] {
  const o = parse(line);
  if (!o) return [];
  const out: Entry[] = [];
  const say = (who: 'user' | 'assistant', text: string) => {
    const t = text.trim();
    if (t) out.push({ who, text: t.slice(0, TEXT_MAX) });
  };
  if ((o.type === 'user' || o.type === 'assistant') && o.message && !o.isMeta) {
    const c = o.message.content;
    if (typeof c === 'string') say(o.type, c);
    else if (Array.isArray(c)) {
      for (const b of c) {
        if (b?.type === 'text') say(o.type, textOf(b.text));
        else if (b?.type === 'tool_use') out.push({ who: 'tool', text: formatTool(String(b.name), b.input) });
      }
    }
  } else if (o.type === 'response_item' && o.payload) {
    const p = o.payload;
    if (p.type === 'message' && (p.role === 'user' || p.role === 'assistant') && Array.isArray(p.content)) {
      for (const b of p.content) {
        const t = textOf(b?.text);
        // Codex writes its own instructions and environment as user messages wrapped in tags.
        if ((b?.type === 'input_text' || b?.type === 'output_text') && !t.trimStart().startsWith('<')) say(p.role, t);
      }
    } else if (p.type === 'function_call' || p.type === 'custom_tool_call' || p.type === 'local_shell_call') {
      out.push({ who: 'tool', text: formatTool(String(p.name ?? 'shell'), p.arguments ?? p.action ?? p.input) });
    }
  }
  return out;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Folds one line into the usage and the latest tool call and assistant text. */
function scanUsage(line: string, facts: TranscriptFacts): void {
  // Only these lines carry usage, a tool call or assistant text; a parse of every line would cost too much.
  if (!/"type":"(?:assistant|response_item|event_msg|turn_context)"/.test(line)) return;
  const o = parse(line);
  if (!o) return;
  const usage = () => (facts.usage ??= { turns: 0, tokensIn: 0, tokensOut: 0, context: 0, model: facts.model });
  const model = (name: string) => {
    facts.model = name;
    if (facts.usage) facts.usage.model = name;
  };
  if (o.type === 'assistant' && o.message) {
    const m = o.message;
    if (typeof m.model === 'string' && !m.model.startsWith('<')) {
      usage();
      model(m.model);
    }
    if (m.usage) {
      const u = usage();
      const tin = num(m.usage.input_tokens) + num(m.usage.cache_read_input_tokens) + num(m.usage.cache_creation_input_tokens);
      const tout = num(m.usage.output_tokens);
      const id = typeof m.id === 'string' ? m.id : '';
      const prev = facts.counted;
      if (id && prev && prev.id === id) {
        u.tokensIn += tin - prev.tokensIn;
        u.tokensOut += tout - prev.tokensOut;
      } else {
        u.turns++;
        u.tokensIn += tin;
        u.tokensOut += tout;
      }
      u.context = tin;
      facts.counted = { id, tokensIn: tin, tokensOut: tout };
    }
  } else if (o.type === 'event_msg' && o.payload?.type === 'token_count' && o.payload.info) {
    const total = o.payload.info.total_token_usage ?? {};
    const last = o.payload.info.last_token_usage ?? {};
    const u = usage();
    u.turns++;
    u.tokensIn = num(total.input_tokens);
    u.tokensOut = num(total.output_tokens);
    u.context = num(last.input_tokens);
  } else if (o.type === 'turn_context' && typeof o.payload?.model === 'string') {
    // Not usage on its own: a Codex transcript without `token_count` events leaves the drawer's Usage out.
    model(o.payload.model);
  }
  for (const e of entriesOf(line)) {
    if (e.who === 'tool') facts.lastTool = e.text;
    else if (e.who === 'assistant') facts.lastText = e.text;
  }
}

/** The last `ACTIVITY_ENTRIES` entries in a transcript's last `ACTIVITY_BYTES`, oldest first. A line cut by
 * the start of the read is dropped. Read on demand, for the drawer. */
export function latestActivity(file: string, maxBytes = ACTIVITY_BYTES, count = ACTIVITY_ENTRIES): Entry[] {
  const size = fs.statSync(file).size;
  // One byte more than maxBytes: when the cut lands on a line start, the dropped first "line" is only its newline.
  const from = Math.max(0, size - maxBytes - 1);
  const buf = Buffer.alloc(size - from);
  const fd = fs.openSync(file, 'r');
  try {
    fs.readSync(fd, buf, 0, buf.length, from);
  } finally {
    fs.closeSync(fd);
  }
  const lines = buf.toString('utf8').split('\n');
  if (from > 0) lines.shift();
  return lines.flatMap(entriesOf).slice(-count);
}

export function emptyFacts(): TranscriptFacts {
  return { timestamps: [], cwd: null, customTitle: null, aiTitle: null, usage: null, lastTool: null, lastText: null, model: null, counted: null };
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
    scanUsage(line, facts);
  }
}

/** One transcript file, read from where the last read stopped. A file that shrank is read again from the start. */
export class TranscriptTail {
  private offset = -1;
  /** The bytes after the last newline: a line still being written. Kept as bytes, so a character split
   * across two reads is decoded whole. */
  private rest: Buffer = Buffer.alloc(0);
  readonly facts: TranscriptFacts = emptyFacts();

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
    Object.assign(this.facts, emptyFacts());
  }
}
