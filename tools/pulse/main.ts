/**
 * pulse's one entry point, and the one module that reads process.argv, process.env, the home folder, `gh`,
 * fetch, the clock and timers; everything else is handed what it needs. The committed bundle
 * (tools/pulse/pulse.cjs, built by build-bundle) runs this with plain `node`.
 *
 *   pulse              serve the dashboard on http://127.0.0.1:4313 ($PULSE_PORT overrides)
 *   pulse --json       print one reading as JSON, then exit
 *   pulse --sample     a made-up busy day: reads no credentials or files (with --json, prints it);
 *                      $PULSE_SAMPLE_PIPELINE_DELAY_MS holds back its pipeline that long, as a slow first read would
 */
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { GitHubClient, GitHubSource } from './github.js';
import { HistoryFile, historyPath } from './history.js';
import { Pulse, SESSIONS_EVERY_MS, type Sources } from './pulse.js';
import { sampleBeforePipeline, sampleDetail, sampleState } from './sample.js';
import { listen } from './server.js';
import { SessionSource } from './sessions.js';

const args = process.argv.slice(2);
const env = process.env;
const home = os.homedir();
const now = () => new Date();

/** The history store (README: "The history store"), kept by the dashboard only: `--json` has the agent runs of the last 24 hours only
 * (and the sessions of the last 7 days, read from the transcripts). */
function sources(withHistory = false): Sources {
  const sessions = new SessionSource({
    claudeDir: env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'),
    codexDir: path.join(home, '.codex'),
    codeRoot: env.PULSE_CODE_ROOT || path.join(home, 'code'),
  });
  let token = '';
  try {
    token = execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    // reported below, without the token or gh's output
  }
  const history = withHistory ? new HistoryFile(historyPath(process.platform, home, env)) : null;
  if (!token) return { github: null, githubError: 'no GitHub token: run `gh auth login`', sessions, history };
  const client = new GitHubClient((url, init) => fetch(url, init), token);
  return { github: { client, source: new GitHubSource(client) }, githubError: null, sessions, history };
}

async function main(): Promise<void> {
  const sample = args.includes('--sample');
  if (args.includes('--json')) {
    if (sample) {
      console.log(JSON.stringify(sampleState(now()), null, 2));
      return;
    }
    const pulse = new Pulse(sources());
    await pulse.tick(now());
    console.log(JSON.stringify(pulse.state(now()), null, 2));
    return;
  }
  const port = Number(env.PULSE_PORT || 4313);
  if (sample) {
    // $PULSE_SAMPLE_PIPELINE_DELAY_MS: the sample's pipeline read is "in" that long after the start, so the page
    // before it (the live proof's 81.1) can be seen. Unset or not a number: in at once.
    const pipelineAt = Date.now() + (Number(env.PULSE_SAMPLE_PIPELINE_DELAY_MS) || 0);
    const state = () => (Date.now() < pipelineAt ? sampleBeforePipeline(now()) : sampleState(now()));
    await listen({ state, nowMs: () => Date.now(), item: (id) => sampleDetail(now(), id) }, port);
  } else {
    const pulse = new Pulse(sources(true));
    // Once per start, into ~/Library/Logs/pulse/pulse.log under the login agent: how long the page took to fill.
    const started = Date.now();
    void pulse.firstRead.then(() => console.log(`pulse: first reading (sessions, agent runs and pipeline) in ${((Date.now() - started) / 1000).toFixed(1)} s`));
    const tick = () => pulse.tick(now());
    void tick();
    setInterval(() => void tick(), SESSIONS_EVERY_MS);
    await listen({ state: () => pulse.state(now()), nowMs: () => Date.now(), item: (id) => pulse.detail(id, now()) }, port);
  }
  console.log(`pulse${sample ? ' (sample data)' : ''} on http://127.0.0.1:${port}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
