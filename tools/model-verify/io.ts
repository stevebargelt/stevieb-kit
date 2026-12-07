// What a command needs from the process. main.ts is the one place that reads process.argv, process.env,
// the home folder, the console and the clock; every command takes them from here, so tests pass their own.

export interface Io {
  /** Arguments after the command name. */
  args: string[];
  env: Record<string, string | undefined>;
  homeDir: string;
  out(line: string): void;
  err(line: string): void;
  now(): Date;
}

/** The value after `--<name>`, or undefined when the flag is absent. */
export function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}
