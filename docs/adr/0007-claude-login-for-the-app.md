# An app that opts in gets a Claude login for what the agent runs

An app's verification skill has to run the app end to end in the agent runner, including the parts that call Claude. The first case is an app whose features run through the Claude Agent SDK: its verify skill could launch it and walk its screens in the runner, but could not use a feature that calls Claude. The runner already holds a Claude token, the `CLAUDE_CODE_OAUTH_TOKEN` secret it passes to `claude-code-action`, but Claude Code keeps that variable out of its Bash tool's environment: in the agent's shell `claude auth status` says `"loggedIn": false` and the variable is unset. The owner ruled (2026-12-11) that the verification skill needs to be able to run the app (Kit #120).

Now an app opts in with the repository variable `AGENT_CLAUDE_LOGIN` set to `true`. The installer reads it, as it reads the Azure variables, and gives every job that runs Claude a step before Claude starts that writes the same secret to a mode-600 file under `$RUNNER_TEMP`, plus a wrapper, `with-claude-login <command>`, that puts it in the environment of the one command it runs. The step is gated on the variable at run time too, so the owner turns it off with one `gh variable set` and no reinstall. Off is the default, and an app that has not opted in gets no step at all.

## The trade-off

Anything the agent runs in an opted-in job can read the token: the app, a prototype's npm scripts, a dependency's install script, and the agent itself. We accept that for apps that opt in because:

- the job is thrown away when it ends, and the token is already on that runner, in the action's own process;
- the agent already runs arbitrary code there (every Bash command is allowed: docs/adr/0001), so a narrower grant would not stop a determined process, only make verification impossible;
- the token is the owner's long-lived token for every app, so the grant is per app and off by default, not a Kit-wide default.

## How the token is kept out of what leaves the runner

- **Not in the environment, `settings` or `claude_args`.** A file named by a wrapper, not a variable: `env` in the agent's shell does not print it, and it is not in the action's inputs.
- **Not in the run log.** The step reads it from `secrets.`, which GitHub masks in every log line, and never echoes it.
- **Not in the transcript.** The transcript (the action's `execution_file`) is read by the result check, which can quote the agent's last message on the issue, and is saved as an artifact encrypted to `AGENT_LOG_KEY`. Before either, a step replaces any copy of the token in it with `***`. A hit means something printed the token, so that step also raises an `::error` annotation; a clean run logs `Claude token: not in the transcript`, which is the per-run grep the issue asked for.
- **Told, too.** The agent's standing rules say to run commands through the wrapper and never to print the token, read its file, or copy it anywhere.

What this does not stop: an agent or a program that copies the token into a commit, a pull request body or a network request. That is the trade-off above.

## Considered

- **Write the token into `settings` (`env`).** The simplest, but it puts the token in every process's environment, where any `env` the agent runs copies it into the transcript, and in the settings file the action writes to disk.
- **`CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=0`.** The action's switch for its subprocess isolation, which only applies with `allowed_non_write_users`. It does not decide whether Claude Code passes its own token to the Bash tool, and it would widen every subprocess's environment.
- **A second token, only for the app.** It could be revoked on its own, but a `claude setup-token` token speaks for the whole account like the first, so it narrows nothing an opted-in job can do. Left for later if revoking one app's login alone is ever needed.
