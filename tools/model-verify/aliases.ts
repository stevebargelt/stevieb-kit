// Picks the Claude Code model aliases (opus / fable / sonnet / haiku) from Bedrock routes that a
// verification run proved usable, and merges them into settings.json `env` as ANTHROPIC_DEFAULT_*_MODEL.
// Pure: no AWS, no database, no file access. The CLI (scripts/sync-model-aliases.ts) does the I/O.

export const ALIASES = ['opus', 'fable', 'sonnet', 'haiku'] as const;
export type Alias = (typeof ALIASES)[number];

/** Which model families may stand in for an alias, best first, when its own family is not usable. */
const FALLBACK: Record<Alias, Alias[]> = {
  fable: ['fable', 'opus', 'sonnet'],
  opus: ['opus', 'sonnet'],
  sonnet: ['sonnet'],
  haiku: ['haiku'],
};

export interface ParsedRoute {
  routeId: string;
  family: Alias;
  /** Numeric version parts, e.g. [5, 5] for "5-5", [4, 5] for "4-5-20250929-v1:0". */
  version: number[];
}

export interface AliasPick {
  alias: Alias;
  routeId: string;
  family: Alias;
  version: number[];
  /** True when the alias's own family had no usable route and another family stands in. */
  fallback: boolean;
}

const ROUTE_RE = /^(?:(us|eu|apac|global)\.)?anthropic\.claude-(opus|fable|sonnet|haiku)-(.+)$/;

/** Returns null for anything that is not a Claude route in a known family. */
export function parseRoute(routeId: string): ParsedRoute | null {
  const m = ROUTE_RE.exec(routeId);
  if (!m) return null;
  const version: number[] = [];
  for (const part of m[3].split(/[-:]/)) {
    // Stop at the first non-numeric part, and ignore 8-digit date stamps like 20250929.
    if (!/^\d+$/.test(part)) break;
    if (part.length >= 8) break;
    version.push(Number(part));
  }
  if (version.length === 0) return null;
  return { routeId, family: m[2] as Alias, version };
}

export function compareVersions(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export function versionLabel(version: number[]): string {
  return version.slice(0, 2).join('.');
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function displayName(family: Alias, version: number[]): string {
  return `${capitalise(family)} ${versionLabel(version)}`;
}

/**
 * For each alias, the highest-version usable route of its own family, else of the first fallback family
 * that has one. An alias with nothing usable is omitted. `usableRouteIds` must already be verified-usable
 * and in the one prefix you want (the caller filters).
 */
export function pickAliases(usableRouteIds: string[]): AliasPick[] {
  const routes = usableRouteIds.map(parseRoute).filter((r): r is ParsedRoute => r !== null);
  const picks: AliasPick[] = [];
  for (const alias of ALIASES) {
    for (const family of FALLBACK[alias]) {
      const best = routes
        .filter((r) => r.family === family)
        .sort((a, b) => compareVersions(b.version, a.version) || a.routeId.localeCompare(b.routeId))[0];
      if (best) {
        picks.push({ alias, routeId: best.routeId, family, version: best.version, fallback: family !== alias });
        break;
      }
    }
  }
  return picks;
}

const envKey = (alias: Alias, suffix: '' | '_NAME' | '_DESCRIPTION') =>
  `ANTHROPIC_DEFAULT_${alias.toUpperCase()}_MODEL${suffix}`;

/** The env entries one pick writes. A description is only written for a fallback. */
export function envFor(pick: AliasPick): Record<string, string> {
  const out: Record<string, string> = {
    [envKey(pick.alias, '')]: pick.routeId,
    [envKey(pick.alias, '_NAME')]: displayName(pick.family, pick.version),
  };
  if (pick.fallback) {
    out[envKey(pick.alias, '_DESCRIPTION')] =
      `${capitalise(pick.alias)} unavailable — using ${displayName(pick.family, pick.version)}`;
  }
  return out;
}

export interface EnvChange {
  key: string;
  from: string | undefined;
  to: string | undefined;
}

/**
 * Returns settings with the alias entries merged into `env`, plus what changed. Every other key in
 * settings (and in env) is left exactly as it was. A stale _DESCRIPTION is removed when its alias is no
 * longer a fallback. Aliases with no pick are left alone.
 */
export function applyPicks(
  settings: Record<string, unknown>,
  picks: AliasPick[],
): { settings: Record<string, unknown>; changes: EnvChange[] } {
  const env: Record<string, unknown> = { ...((settings.env as Record<string, unknown> | undefined) ?? {}) };
  const changes: EnvChange[] = [];
  const set = (key: string, to: string | undefined) => {
    const from = typeof env[key] === 'string' ? (env[key] as string) : undefined;
    if (from === to) return;
    changes.push({ key, from, to });
    if (to === undefined) delete env[key];
    else env[key] = to;
  };
  for (const pick of picks) {
    const wanted = envFor(pick);
    for (const [k, v] of Object.entries(wanted)) set(k, v);
    if (!pick.fallback) set(envKey(pick.alias, '_DESCRIPTION'), undefined);
  }
  return { settings: { ...settings, env }, changes };
}
