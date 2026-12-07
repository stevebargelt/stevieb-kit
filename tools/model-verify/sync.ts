/**
 * Sets Claude Code's model aliases (opus / fable / sonnet / haiku) in its settings file's `env` from the
 * Bedrock routes that the last `run` proved usable. No AWS calls: it only reads the results file.
 *
 *   model-verify check                 is Claude Code on Bedrock here? (exit 0 when it is)
 *   model-verify sync                  show what would change (writes nothing)
 *   model-verify sync --write          apply it (backs up settings.json first)
 *   model-verify sync --prefix global. use global. routes instead of us.
 *   model-verify sync --file <path>    read another results file
 *
 * The settings file is settings.json in $CLAUDE_CONFIG_DIR, else ~/.claude. Only ANTHROPIC_DEFAULT_*_MODEL*
 * keys in `env` are touched. Nothing is written unless Claude Code is on Bedrock (CLAUDE_CODE_USE_BEDROCK on,
 * in the settings file's `env`, which Claude Code applies over this shell's, else in this shell): on the Anthropic API a Bedrock route id breaks every alias.
 * After a write that changed something, Claude Code's remembered refusals (cache/model-access.json) are
 * deleted, so a new session does not stay on the old model.
 *
 * It never prints the AWS account id or role name.
 */
import fs from 'node:fs';
import path from 'node:path';
import { deriveRouteView } from './classify.js';
import { createFileStore, latestFacts } from './store.js';
import { applyPicks, pickAliases } from './aliases.js';
import { flag, type Io } from './io.js';

/** Claude Code's config folder: $CLAUDE_CONFIG_DIR when set, else ~/.claude. */
export function claudeConfigDir(io: Pick<Io, 'env' | 'homeDir'>): string {
  return io.env.CLAUDE_CONFIG_DIR || path.join(io.homeDir, '.claude');
}

/** True for the values Claude Code reads as on: 1, true, yes, on (any case). */
export function isOn(value: unknown): boolean {
  return typeof value === 'string' && ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}

export type GuardResult =
  | { ok: true; settingsPath: string; settings: Record<string, unknown> }
  | { ok: false; message: string };

/**
 * Reads the settings file and says whether Claude Code is on Bedrock. Every refusal is one plain sentence;
 * nothing is written either way.
 */
export function bedrockGuard(io: Pick<Io, 'env' | 'homeDir'>): GuardResult {
  const settingsPath = path.join(claudeConfigDir(io), 'settings.json');
  let text: string;
  try {
    text = fs.readFileSync(settingsPath, 'utf-8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { ok: false, message: `No Claude Code settings file at ${settingsPath}, so there is nothing to pin the aliases in; nothing was written.` };
    }
    return { ok: false, message: `Cannot read ${settingsPath} (${(err as Error).message}); nothing was written.` };
  }
  let settings: unknown;
  try {
    settings = JSON.parse(text);
  } catch {
    settings = null;
  }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    return { ok: false, message: `${settingsPath} is not a JSON object; fix it first, nothing was written.` };
  }
  const env = (settings as { env?: unknown }).env;
  // Claude Code applies the settings file's `env` over the shell's, so when the file sets the key, it decides.
  const settingsEnv = env && typeof env === 'object' ? (env as Record<string, unknown>) : {};
  const useBedrock = 'CLAUDE_CODE_USE_BEDROCK' in settingsEnv ? settingsEnv.CLAUDE_CODE_USE_BEDROCK : io.env.CLAUDE_CODE_USE_BEDROCK;
  if (!isOn(useBedrock)) {
    return {
      ok: false,
      message: `Claude Code is not on Bedrock here (CLAUDE_CODE_USE_BEDROCK is not on in ${settingsPath}'s env, or in this shell when that file does not set it), so Bedrock route ids would break its aliases; nothing was written.`,
    };
  }
  return { ok: true, settingsPath, settings: settings as Record<string, unknown> };
}

/** `check`: exit 0 when Claude Code is on Bedrock, else 1 with the reason. No AWS calls, no writes. */
export function runCheck(io: Io): number {
  const guard = bedrockGuard(io);
  if (!guard.ok) {
    io.err(guard.message);
    return 1;
  }
  io.out(`Claude Code is on Bedrock (settings: ${guard.settingsPath}).`);
  return 0;
}

/** `sync`: prints the alias changes; with --write applies them. */
export function runSync(io: Io): number {
  const { args } = io;
  const write = args.includes('--write');
  const prefix = args.includes('--prefix') ? flag(args, 'prefix') : 'us.';
  if (!prefix) {
    io.err('--prefix needs a value, e.g. --prefix global.');
    return 1;
  }

  // First, before reading anything else: never write on a machine that is not on Bedrock.
  const guard = bedrockGuard(io);
  if (!guard.ok) {
    io.err(guard.message);
    return 1;
  }
  const { settingsPath, settings } = guard;

  const store = createFileStore(flag(args, 'file') ?? io.env.MODEL_VERIFY_FILE ?? defaultResultsPath(io), { now: io.now });
  // One identity only: the most recently written, so another role's results are never mixed in.
  const mine = latestFacts(store.load());
  if (!mine) {
    io.err(`No verification results in ${store.path}. Run the \`run\` command first.`);
    return 1;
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
    io.err(`No verified-usable routes starting with "${prefix}". Nothing to write.`);
    return 1;
  }

  const { settings: next, changes } = applyPicks(settings, picks);

  io.out(`Results from ${newest.updatedAt} (${usable.size} usable ${prefix} routes)`);
  for (const p of picks) {
    io.out(`  ${p.alias.padEnd(6)} -> ${p.routeId}${p.fallback ? `   (${p.family} stands in; ${p.alias} not usable)` : ''}`);
  }
  if (changes.length === 0) {
    io.out(`\n${settingsPath} already matches. Nothing to change.`);
    return 0;
  }
  io.out(`\nChanges to ${settingsPath} env:`);
  for (const c of changes) io.out(`  ${c.key}: ${c.from ?? '(unset)'} -> ${c.to ?? '(removed)'}`);

  if (!write) {
    io.out('\nDry run. Re-run with --write to apply.');
    return 0;
  }

  const backup = `${settingsPath}.bak-${io.now().toISOString().replace(/[:.]/g, '-')}`;
  fs.copyFileSync(settingsPath, backup);
  const tmp = `${settingsPath}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: fs.statSync(settingsPath).mode });
  fs.renameSync(tmp, settingsPath);
  io.out(`\nWritten. Backup: ${backup}`);

  // Claude Code remembers a refused model for up to a day; a stale memory keeps a session on the old model.
  // The file name comes from observation, not documentation, so its absence is never an error.
  const refusals = path.join(claudeConfigDir(io), 'cache', 'model-access.json');
  if (fs.existsSync(refusals)) {
    fs.rmSync(refusals, { force: true });
    io.out(`Deleted ${refusals} (Claude Code's remembered model refusals), so a new session tries the new models.`);
  }
  return 0;
}

export function defaultResultsPath(io: Pick<Io, 'homeDir'>): string {
  return path.join(io.homeDir, '.config', 'model-verify', 'results.json');
}
