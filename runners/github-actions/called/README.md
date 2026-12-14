# Called workflows

The source of the Kit's called workflows (ADR 0008): what each app's caller runs at the Kit's
`main`. An agent changes them here, in an ordinary pull request.

- **Published on merge.** On each push to `main`, `.github/workflows/kit-publish-called.yml` runs
  `bin/publish-called`, which copies each `<name>.yml` here byte for byte to
  `.github/workflows/called-<name>.yml` with the owner's `WORKFLOW_INSTALL_TOKEN`, removes a
  `called-*.yml` whose source is gone, and pushes one commit, or nothing when every copy already
  matches. The copy is named `called-<name>.yml` because the Kit is its own first app: its caller
  is `.github/workflows/<name>.yml`. Nothing else writes `called-*.yml`; the staged-workflow
  policy refuses one.
- **No logic of their own, and nothing a staged workflow could not do.** `on:` is
  `workflow_call` alone. A step uses an action pinned to a full commit SHA (never a tag, `./`
  or `docker://`, and given no `script:` input), or runs one command whose first word is a path
  to a tested script in a checkout: relative, or under the Kit's checkout `$RUNNER_TEMP/kit/`,
  with no `..`, no other variable, no absolute path and no interpreter; no `${{ }}` inside
  `run:` (pass it through `env:`); no `shell:` but bash or sh on the step or in `defaults:`; no
  job `container:` or `services:`. A source is a file named `<name>.yml`, not a symlink.
  `bin/check-called` fails anything else, and the publish job runs it (`--called-only`) before
  it publishes, so a commit that fails it publishes nothing.
- **Judged like a staged workflow.** The review (`holds.py check`) reads each changed source
  against its published copy with the staged-workflow policy: a new secret, wider permissions,
  any new trigger or an unpinned action holds the pull request, naming the rule, and so does a
  new source with no published copy yet.
- **Rendered-text rules.** `bin/test-install-dry-run` reads them for a full model ID, narrowed
  setting sources, the Vercel token outside its jobs, every secret handed on and prod's
  environment outside the promote job.

A change to the publishing, to these checks, to `holds.py` (whose exception they share), to
their fixtures, to `bin/test-install-dry-run` (which runs `test-check-called`) or to anything in
`called/` or `callers/` is a change to the review's own rules (`holds.py`'s
`REVIEW_RULES`, #139's gate 3).
