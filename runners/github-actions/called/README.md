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
- **No logic of their own.** A step uses a pinned action (given no `script:` input) or runs one
  command whose first word is a path to a tested script in a checkout, never an absolute path or
  an interpreter, with no `shell:` but bash or sh on the step or in `defaults:`; a source is named
  `<name>.yml`. `bin/check-called` fails anything else, and any `uses:` not pinned to a tag or
  commit.
- **Rendered-text rules.** `bin/test-install-dry-run` reads them for a full model ID, narrowed
  setting sources, the Vercel token outside its jobs, every secret handed on and prod's
  environment outside the promote job.

A change to the publishing, to these checks, to `holds.py` (whose exception they share) or to
their fixtures is a change to the review's own rules (`holds.py`'s
`REVIEW_RULES`, #139's gate 3).
