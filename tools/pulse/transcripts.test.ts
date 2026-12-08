import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { emptyFacts, entriesOf, FIRST_READ_MAX, formatTool, latestActivity, scanLines, TranscriptTail, type TranscriptFacts } from './transcripts.js';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-tx-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const line = (o: object) => JSON.stringify(o) + '\n';

describe('TranscriptTail', () => {
  it('reads only what was appended, holding a line back until it is complete', () => {
    const f = path.join(dir, 's.jsonl');
    fs.writeFileSync(f, line({ timestamp: '2026-01-01T10:00:00Z', cwd: '/a' }));
    const t = new TranscriptTail(f);
    expect(t.read()).toHaveLength(1);
    expect(t.read()).toEqual([]);
    fs.appendFileSync(f, '{"timestamp":"2026-01-01T10:05:00Z","aiTi');
    expect(t.read()).toEqual([]);
    fs.appendFileSync(f, 'tle":"Fix the build"}\n');
    expect(t.read()).toEqual(['{"timestamp":"2026-01-01T10:05:00Z","aiTitle":"Fix the build"}']);
    expect(t.facts.timestamps).toEqual([Date.parse('2026-01-01T10:00:00Z'), Date.parse('2026-01-01T10:05:00Z')]);
    expect(t.facts.aiTitle).toBe('Fix the build');
  });

  it('starts again from the beginning when the file was truncated', () => {
    const f = path.join(dir, 's.jsonl');
    fs.writeFileSync(f, line({ timestamp: '2026-01-01T10:00:00Z', cwd: '/old' }) + line({ timestamp: '2026-01-01T10:01:00Z' }));
    const t = new TranscriptTail(f);
    t.read();
    fs.writeFileSync(f, line({ timestamp: '2026-01-02T09:00:00Z', cwd: '/new' }));
    expect(t.read()).toHaveLength(1);
    expect(t.facts.cwd).toBe('/new');
    expect(t.facts.timestamps).toEqual([Date.parse('2026-01-02T09:00:00Z')]);
  });

  it('a first read of a big file starts near the end and drops the partial first line', () => {
    const f = path.join(dir, 's.jsonl');
    const early = line({ timestamp: '2026-01-01T08:00:00Z', cwd: '/early', pad: 'x'.repeat(200) });
    const late = line({ timestamp: '2026-01-01T10:00:00Z', cwd: '/late' });
    fs.writeFileSync(f, early + late);
    const t = new TranscriptTail(f, late.length + 20);
    expect(t.read()).toEqual([late.trim()]);
    expect(t.facts.cwd).toBe('/late');
  });

  it('starts at most 16 MB from the end by default', () => {
    const f = path.join(dir, 's.jsonl');
    const early = line({ timestamp: '2026-01-01T08:00:00Z', cwd: '/early' });
    const pad = line({ pad: 'x'.repeat(FIRST_READ_MAX) });
    const late = line({ timestamp: '2026-01-01T10:00:00Z', cwd: '/late' });
    fs.writeFileSync(f, early + pad + late);
    const t = new TranscriptTail(f);
    expect(t.read()).toEqual([late.trim()]);
    expect(t.facts.cwd).toBe('/late');
  });

  it('decodes a character split across two reads whole', () => {
    const f = path.join(dir, 's.jsonl');
    const bytes = Buffer.from(line({ aiTitle: 'Café ☕' }));
    const split = bytes.indexOf(Buffer.from('☕')) + 1;
    fs.writeFileSync(f, bytes.subarray(0, split));
    const t = new TranscriptTail(f);
    expect(t.read()).toEqual([]);
    fs.appendFileSync(f, bytes.subarray(split));
    t.read();
    expect(t.facts.aiTitle).toBe('Café ☕');
  });
});

describe('scanLines', () => {
  const fresh = (): TranscriptFacts => emptyFacts();

  it('keeps the first cwd and the latest titles, unescaping JSON strings', () => {
    const f = fresh();
    scanLines(
      [
        line({ cwd: '/home/o/code/acorn', aiTitle: 'First' }),
        line({ cwd: '/elsewhere', aiTitle: 'Say "hi"', customTitle: 'Mine' }),
        line({ customTitle: 'Mine, renamed' }),
      ],
      f,
    );
    expect(f).toMatchObject({ cwd: '/home/o/code/acorn', aiTitle: 'Say "hi"', customTitle: 'Mine, renamed' });
  });

  it('ignores a timestamp that does not parse', () => {
    const f = fresh();
    scanLines(['{"timestamp":"soon"}'], f);
    expect(f.timestamps).toEqual([]);
  });
});

// A Claude assistant message as Claude Code writes it: one line per content block, each with the same id and usage.
const claude = (id: string, blocks: object[], usage = { input_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 100, output_tokens: 50 }) =>
  blocks.map((b) => line({ type: 'assistant', timestamp: '2026-01-01T10:00:00Z', message: { id, model: 'claude-x', role: 'assistant', content: [b], usage } })).join('');

describe('usage', () => {
  it('sums a Claude transcript per assistant message, not per line, and keeps the latest model and context', () => {
    const f = emptyFacts();
    const lines = (
      line({ type: 'user', message: { role: 'user', content: 'Go' } }) +
      claude('m1', [{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: 'Reading it.' }, { type: 'tool_use', name: 'Read', input: { file_path: '/a/b.ts' } }]) +
      claude('m2', [{ type: 'text', text: 'Done.' }], { input_tokens: 5, cache_read_input_tokens: 142_000, cache_creation_input_tokens: 0, output_tokens: 7 })
    ).trim().split('\n');
    scanLines(lines, f);
    expect(f.usage).toEqual({ turns: 2, tokensIn: 1110 + 142_005, tokensOut: 57, context: 142_005, model: 'claude-x' });
    expect(f.lastTool).toBe('Read · /a/b.ts');
    expect(f.lastText).toBe('Done.');
  });

  it('counts a message whose usage grows on its later lines once, at its final usage', () => {
    const f = emptyFacts();
    const a = claude('m1', [{ type: 'text', text: 'a' }], { input_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 2 });
    const b = claude('m1', [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }], { input_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 9 });
    scanLines((a + b).trim().split('\n'), f);
    expect(f.usage).toMatchObject({ turns: 1, tokensIn: 1, tokensOut: 9 });
  });

  it('reads a Codex transcript’s token_count events and model, and has no usage without them', () => {
    const none = emptyFacts();
    scanLines([JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Hi' }] } })], none);
    expect(none.usage).toBeNull();
    expect(none.lastText).toBe('Hi');
    // Codex writes a turn_context (naming the model) every turn: on its own it is no usage.
    const modelOnly = emptyFacts();
    scanLines([JSON.stringify({ type: 'turn_context', payload: { model: 'gpt-5-codex' } })], modelOnly);
    expect(modelOnly.usage).toBeNull();
    const f = emptyFacts();
    const tc = (input: number, output: number, last: number) =>
      JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: input, output_tokens: output }, last_token_usage: { input_tokens: last } } } });
    scanLines([JSON.stringify({ type: 'turn_context', payload: { model: 'gpt-5-codex' } }), tc(100, 10, 100), tc(300, 25, 200), JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: null } })], f);
    expect(f.usage).toEqual({ turns: 2, tokensIn: 300, tokensOut: 25, context: 200, model: 'gpt-5-codex' });
  });
});

describe('formatTool', () => {
  it('shows the file path, else the command, else the description, cut at 120 chars', () => {
    expect(formatTool('Read', { file_path: '/x/y.ts', description: 'no' })).toBe('Read · /x/y.ts');
    expect(formatTool('Bash', { command: 'npm test', description: 'no' })).toBe('Bash · npm test');
    expect(formatTool('Agent', { description: 'Explore: find exports', prompt: 'long' })).toBe('Agent · Explore: find exports');
    expect(formatTool('shell', '{"command":["bash","-lc","ls -la"]}')).toBe('shell · bash -lc ls -la');
    expect(formatTool('Bash', { command: 'x'.repeat(200) })).toBe(`Bash · ${'x'.repeat(120)}`);
    expect(formatTool('TodoWrite', { todos: [] })).toBe('TodoWrite');
  });
});

describe('entriesOf', () => {
  it('keeps user and assistant text and tool calls, cut at 300 chars, and leaves out tool results, images, thinking and system lines', () => {
    expect(entriesOf(JSON.stringify({ type: 'user', message: { content: 'y'.repeat(400) } }))).toEqual([{ who: 'user', text: 'y'.repeat(300) }]);
    expect(entriesOf(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'out' }, { type: 'image', source: {} }] } }))).toEqual([]);
    expect(entriesOf(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'secret' }] } }))).toEqual([]);
    expect(entriesOf(JSON.stringify({ type: 'system', content: 'compacted' }))).toEqual([]);
    expect(entriesOf(JSON.stringify({ type: 'user', isMeta: true, message: { content: 'caveat' } }))).toEqual([]);
    expect(entriesOf('not json')).toEqual([]);
    expect(entriesOf(JSON.stringify({ type: 'response_item', payload: { type: 'function_call', name: 'shell', arguments: '{"command":["npm","test"]}' } }))).toEqual([{ who: 'tool', text: 'shell · npm test' }]);
    expect(entriesOf(JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>…' }, { type: 'input_text', text: 'Fix it' }] } }))).toEqual([{ who: 'user', text: 'Fix it' }]);
    expect(entriesOf(JSON.stringify({ type: 'response_item', payload: { type: 'function_call_output', output: 'x' } }))).toEqual([]);
  });
});

describe('latestActivity', () => {
  it('reads the last entries from the end of the file, dropping a line the read cut', () => {
    const f = path.join(dir, 's.jsonl');
    let body = line({ type: 'user', message: { content: 'first, cut by the read' } });
    for (let i = 0; i < 20; i++) body += line({ type: 'assistant', message: { id: `m${i}`, content: [{ type: 'text', text: `step ${i}` }] } });
    fs.writeFileSync(f, body);
    const all = latestActivity(f, 1e6, 100);
    expect(all[0]).toEqual({ who: 'user', text: 'first, cut by the read' });
    expect(latestActivity(f).map((e) => e.text)).toEqual(Array.from({ length: 12 }, (_, i) => `step ${i + 8}`));
    // Start the read mid-way through the first line: it is dropped, not parsed as a fragment.
    const cut = latestActivity(f, body.length - 5, 100);
    expect(cut[0]).toEqual({ who: 'assistant', text: 'step 0' });
    expect(cut).toHaveLength(20);
    // A read that starts exactly on a line keeps that line whole.
    const first = line({ type: 'user', message: { content: 'first, cut by the read' } });
    const onLine = latestActivity(f, Buffer.byteLength(body) - Buffer.byteLength(first), 100);
    expect(onLine[0]).toEqual({ who: 'assistant', text: 'step 0' });
    expect(onLine).toHaveLength(20);
    const keepsFirst = latestActivity(f, Buffer.byteLength(body), 100);
    expect(keepsFirst[0]).toEqual({ who: 'user', text: 'first, cut by the read' });
  });
});
