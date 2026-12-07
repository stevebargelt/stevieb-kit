#!/usr/bin/env npx tsx
/**
 * Sets Claude Code's model aliases (opus / fable / sonnet / haiku) in ~/.claude/settings.json `env`
 * from the Bedrock routes that the last Settings > Models verification proved usable.
 *
 *   npx tsx scripts/sync-model-aliases.ts            # show what would change (writes nothing)
 *   npx tsx scripts/sync-model-aliases.ts --write    # apply it (backs up settings.json first)
 *   npx tsx scripts/sync-model-aliases.ts --prefix global.   # use global. routes instead of us.
 *
 * It only reads the results file written by tools/model-verify (no AWS calls). Run
 * `npx tsx tools/model-verify/cli.ts run` first. `--file <path>` overrides the results file.
 * Only ANTHROPIC_DEFAULT_*_MODEL* keys in `env` are touched.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deriveRouteView } from './classify.js';
import { createFileStore, latestFacts } from './store.js';
import { applyPicks, pickAliases } from './aliases.js';

const args = process.argv.slice(2);
const write = args.includes('--write');
const prefixIdx = args.indexOf('--prefix');
const prefix = prefixIdx >= 0 ? args[prefixIdx + 1] : 'us.';
if (!prefix) {
  console.error('--prefix needs a value, e.g. --prefix global.');
  process.exit(1);
}

const fileIdx = args.indexOf('--file');
const store = createFileStore(fileIdx >= 0 ? args[fileIdx + 1] : undefined);
const settingsPath = path.join(os.homedir(), '.claude', 'settings.json');

// One identity only: the most recently written, so another role's results are never mixed in.
const mine = latestFacts(store.load());
if (!mine) {
  console.error(`No verification results in ${store.path}. Run: npx tsx tools/model-verify/cli.ts run`);
  process.exit(1);
}
const newest = mine[0];

const usable = new Set<string>();
for (const region of mine) {
  for (const model of region.models) {
    for (const route of model.routes) {
      if (deriveRouteView(route).status === 'verified usable' && route.routeId.startsWith(prefix)) usable.add(route.routeId);
    }
  }
}

const picks = pickAliases([...usable]);
if (picks.length === 0) {
  console.error(`No verified-usable routes starting with "${prefix}". Nothing to write.`);
  process.exit(1);
}

const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf-8')) as Record<string, unknown>;
const { settings: next, changes } = applyPicks(settings, picks);

console.log(`Results from ${newest.updatedAt} (${usable.size} usable ${prefix} routes)`);
for (const p of picks) {
  console.log(`  ${p.alias.padEnd(6)} -> ${p.routeId}${p.fallback ? `   (${p.family} stands in; ${p.alias} not usable)` : ''}`);
}
if (changes.length === 0) {
  console.log('\nsettings.json already matches. Nothing to change.');
  process.exit(0);
}
console.log('\nChanges to ~/.claude/settings.json env:');
for (const c of changes) console.log(`  ${c.key}: ${c.from ?? '(unset)'} -> ${c.to ?? '(removed)'}`);

if (!write) {
  console.log('\nDry run. Re-run with --write to apply.');
  process.exit(0);
}

const backup = `${settingsPath}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
fs.copyFileSync(settingsPath, backup);
const tmp = `${settingsPath}.tmp-${process.pid}`;
fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: fs.statSync(settingsPath).mode });
fs.renameSync(tmp, settingsPath);
console.log(`\nWritten. Backup: ${backup}`);
