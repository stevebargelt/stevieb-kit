// File-based store for model verification. One JSON file holds everything:
//   { version: 1, config?: BedrockModelsConfig, runState?: RunState, facts: { "<account>:<role|(none)>:<region>": StoredRegionFacts } }
// Raw facts only; statuses are derived at read time by classify.ts. Results from a failed, throttled or aborted
// run go in only through mergeProbe, so they never erase an earlier definitive result.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mergeProbe } from './classify.js';
import { sanitiseMessage } from './sanitise.js';
import { DEFAULT_PROVIDERS, resolveDefaultRegion } from './discovery.js';
import type {
  BedrockModelsConfig,
  CallerIdentity,
  ModelFact,
  ModelLifecycle,
  ProbeRecord,
  RouteKind,
  RunLevelState,
  RunState,
  StoredRegionFacts,
} from './types.js';

export const DEFAULT_RESULTS_PATH = path.join(os.homedir(), '.config', 'model-verify', 'results.json');
const NO_ROLE = '(none)';

/** One real test call result plus the route metadata needed to key it. */
export interface RouteProbe {
  modelId: string;
  modelName: string;
  provider: string;
  lifecycle: ModelLifecycle;
  kind: RouteKind;
  routeId: string;
  probe: ProbeRecord;
}

export interface RunOutcome {
  state: RunLevelState;
  notChecked?: number;
  detail?: string;
}

export interface ResultsFile {
  version: 1;
  config?: BedrockModelsConfig;
  runState?: RunState;
  facts: Record<string, StoredRegionFacts>;
}

export interface Store {
  readonly path: string;
  getConfig(): BedrockModelsConfig;
  setConfig(config: BedrockModelsConfig): void;
  recordProbeResults(identity: CallerIdentity, region: string, probes: RouteProbe[]): StoredRegionFacts;
  recordRunOutcome(outcome: RunOutcome): RunState;
  /** The whole file, for reading results. */
  load(): ResultsFile;
}

export function factsKey(identity: CallerIdentity, region: string): string {
  return `${identity.accountId}:${identity.roleName ?? NO_ROLE}:${region}`;
}

export function defaultConfig(): BedrockModelsConfig {
  return { regions: [resolveDefaultRegion()], providers: [...DEFAULT_PROVIDERS] };
}

const EMPTY = (): ResultsFile => ({ version: 1, facts: {} });

export interface StoreOptions {
  /** The clock that stamps `updatedAt` and `lastRunAt`. Tests pass a fixed one; the default is the real clock. */
  now?: () => Date;
}

export function createFileStore(
  filePath: string = process.env.MODEL_VERIFY_FILE ?? DEFAULT_RESULTS_PATH,
  options: StoreOptions = {},
): Store {
  const now = options.now ?? (() => new Date());
  function read(): ResultsFile {
    let text: string;
    try {
      text = fs.readFileSync(filePath, 'utf-8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return EMPTY();
      throw err;
    }
    try {
      const parsed = JSON.parse(text) as ResultsFile;
      if (!parsed || typeof parsed !== 'object' || typeof parsed.facts !== 'object' || parsed.facts === null) {
        throw new Error('missing "facts"');
      }
      return { ...parsed, version: 1 };
    } catch (err) {
      // Never overwrite a file we cannot read: it may hold the only good results.
      throw new Error(`${filePath} is not a valid results file (${(err as Error).message}). Fix or move it; it was not changed.`);
    }
  }

  function write(data: ResultsFile): void {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
    fs.renameSync(tmp, filePath);
  }

  function findOrAddModel(models: ModelFact[], region: string, src: { modelId: string; modelName: string; provider: string; lifecycle: ModelLifecycle }): ModelFact {
    let model = models.find((m) => m.modelId === src.modelId);
    if (!model) {
      model = { modelId: src.modelId, modelName: src.modelName, provider: src.provider, lifecycle: src.lifecycle, region, routes: [] };
      models.push(model);
    } else {
      model.modelName = src.modelName;
      model.provider = src.provider;
      model.lifecycle = src.lifecycle;
    }
    return model;
  }

  return {
    path: filePath,
    load: read,

    getConfig() {
      return read().config ?? defaultConfig();
    },

    setConfig(config) {
      const data = read();
      data.config = config;
      write(data);
    },

    recordProbeResults(identity, region, probes) {
      const data = read();
      const key = factsKey(identity, region);
      const facts: StoredRegionFacts = data.facts[key] ?? {
        identity: { accountId: identity.accountId, roleName: identity.roleName ?? null },
        region,
        models: [],
        updatedAt: '',
      };
      for (const raw of probes) {
        const p = raw.probe.message === undefined ? raw : { ...raw, probe: { ...raw.probe, message: sanitiseMessage(raw.probe.message) } };
        const model = findOrAddModel(facts.models, region, p);
        let route = model.routes.find((r) => r.routeId === p.routeId);
        if (!route) {
          route = { modelId: p.modelId, modelName: p.modelName, provider: p.provider, lifecycle: p.lifecycle, kind: p.kind, routeId: p.routeId, region, listed: true };
          model.routes.push(route);
        }
        route.modelName = p.modelName;
        route.provider = p.provider;
        route.lifecycle = p.lifecycle;
        route.kind = p.kind;
        const merged = mergeProbe(route, p.probe);
        delete route.lastDefinitive;
        delete route.latestAttempt;
        delete route.lastVerifiedAt;
        Object.assign(route, merged);
      }
      facts.updatedAt = now().toISOString();
      data.facts[key] = facts;
      write(data);
      return facts;
    },

    recordRunOutcome(outcome) {
      const data = read();
      const at = now().toISOString();
      const prev = data.runState;
      const next: RunState = { state: outcome.state, lastRunAt: at };
      if (outcome.state === 'credentials-expired') next.credentialsExpiredAt = at;
      else if (prev?.credentialsExpiredAt) next.credentialsExpiredAt = prev.credentialsExpiredAt;
      if (outcome.notChecked !== undefined) next.notChecked = outcome.notChecked;
      if (outcome.detail) next.detail = sanitiseMessage(outcome.detail, 200);
      data.runState = next;
      write(data);
      return next;
    },
  };
}

/** The most recently written identity's facts (all its regions), or null when nothing is stored. */
export function latestFacts(data: ResultsFile): StoredRegionFacts[] | null {
  const all = Object.values(data.facts);
  if (all.length === 0) return null;
  const newest = [...all].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  return all.filter((f) => f.identity.accountId === newest.identity.accountId && f.identity.roleName === newest.identity.roleName);
}
