import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FIRST_READ_MAX, scanLines, TranscriptTail, type TranscriptFacts } from './transcripts.js';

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
  const fresh = (): TranscriptFacts => ({ timestamps: [], cwd: null, customTitle: null, aiTitle: null });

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
