/**
 * model-verify's one entry point. It reads process.argv, process.env, the home folder, the console and the
 * clock and hands them to the commands (cli.ts, sync.ts) as an Io; the verify, discovery and store modules
 * still stamp their own records with the real time. The pin-bedrock-models skill runs the bundled build of this file
 * (skills/pin-bedrock-models/scripts/model-verify.cjs, built by build-bundle) with plain `node`.
 *
 *   model-verify plan | run | show [--mask] ...    verify Bedrock routes (cli.ts)
 *   model-verify check | sync [--write] ...        guard and pin Claude Code's aliases (sync.ts)
 *
 * The bundle refuses a Node older than its minimum before any of this runs (see build-bundle).
 */
import os from 'node:os';
import { runCli } from './cli.js';
import { runCheck, runSync } from './sync.js';
import type { Io } from './io.js';

const [command = 'show', ...args] = process.argv.slice(2);
const io: Io = {
  args,
  env: process.env,
  homeDir: os.homedir(),
  out: (line) => console.log(line),
  err: (line) => console.error(line),
  now: () => new Date(),
};

async function main(): Promise<number> {
  if (command === 'check') return runCheck(io);
  if (command === 'sync') return runSync(io);
  return runCli(command, io);
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
