# The Kit

Terms the Kit's skills and runners use. A home repo's own glossary may add to them.

## Language

**Kit**:
What every home repo installs and none owns: the skills, the agent runners, their installers and the baseline coding standards. One repository, one plugin. Nothing flows back into it from a home.
_Avoid_: system, framework, toolkit, harness

**Home repo**:
The repository where sessions that span an owner's apps start, one per context (personal, work). It points at each app and holds no app code.
_Avoid_: monorepo, workspace, instance

**Reference repo**:
A repository the owner reads to understand (its code, architecture and recent changes) and never contributes to. Unlike an app, it is never changed: no commit, branch or pull request, and none of the Kit's files are added to it (`setup-kit` is not run on one). A home lists its reference repos, keeps their read-only clones in one folder, and records what it learns from each on a page of its own.
_Avoid_: upstream, dependency, mirror

**Session**:
The owner working with a coding agent, watching: grilling, specs, tickets, and implementing a ticket with the owner reading the review and merging. Work done in a session is never an agent runner's, even when the same skills run.
_Avoid_: run, job

**Agent runner**:
A tool that takes a unit of work that is ready for an agent and drives a coding agent, with no one watching, until the work is a pull request.
_Avoid_: orchestrator, agent company, harness

**Agent run**:
One time an agent runner drives a coding agent, on one issue or one pull request, for one job (build, review, a reply to `@claude`, a docs pass), from start to finish. On the GitHub Actions runner, one job that runs the Claude step.
_Avoid_: session, workflow run

**Called workflow**:
One of the agent runner's workflows, kept in the Kit and run in an app's repository by that app's caller. An app holds no copy of it.
_Avoid_: template, reusable workflow, shared workflow

**Caller**:
The small workflow file in an app's repository that runs one called workflow. It is the same file in every app, until the runner needs a new permission, secret or trigger.
_Avoid_: stub, wrapper, shim

**Pipeline item**:
One issue on its way from `ready-for-agent` to a merged pull request, together with that pull request. pulse gives each one a stage (queued, building, checks, ready, review, merging, owner, parked, merged) and how long it has been there.
_Avoid_: card, ticket, job

**App facts**:
Everything an app differs by on the GitHub Actions runner, as data, worked out from the app's checkout and its repository's variables: the toolchain to set up, the runner and the paths that pick macOS, the verify skills, the Terraform roots, the web app on Vercel, the dev deploy and whether promotion applies, the opt-ins, and the rules an agent run is told about its app. What it cannot work out is reported as unknown, with the reason. `runners/github-actions/templates/agent-runner/app-facts.py` prints them.
_Avoid_: config, placeholders, app settings

**Stuck**:
A pipeline item that will not move without the owner: either a nudge would move it (a label, a runner) or it needs the owner's decision (held for a person, or a session agent with the owner's say-so; parked).
_Avoid_: blocked (an issue waiting on another issue), stalled

**Proof**:
A machine-run demonstration that one behaviour works, on one commit: a test, a journey driven with the app's verify skill, or an agent's check of a deployed environment. A proof names the commit it ran on.
_Avoid_: test (only one kind of proof), check by hand, QA

**Verified**:
A pull request where every behaviour it adds or fixes that a User or the owner would notice has a passing proof on the commit being merged.
_Avoid_: tested, green (green means the required checks passed, which is less)

**Verification setup**:
What lets an app's agents prove its changes without the owner: a verify skill that runs in the agent runner and passes its own Doctor there, plus a login of its own when the app needs one. An app without it does not merge without the owner.
_Avoid_: test harness, test infra

**Promotion**:
Moving a commit into prod after every one of its proofs has passed on dev. Prod receives nothing else: it never deploys straight from `main`.
_Avoid_: release, deploy to prod, ship

**Hold**:
A rule that stops a pull request merging until a person, or a session agent with the owner's say-so, reads it. A hold stays only where no machine can stand in for the owner: their real accounts or hardware, a one-way door, judgement of taste, or a change to what checks the pull request (a runner's workflows, a loosened check). Anything a machine can prove is a proof the pull request needs, not a hold. An agent asks for one with the `needs-owner` or `one-way-door` label, never in the pull request's body.
_Avoid_: block, gate, approval

**Owner check**:
A check after a merge that only the owner can do: real hardware, their accounts, taste. The pull request carries the `owner-check` label, with a one-line comment naming the check. It gates nothing; anything a machine can drive is a **proof** instead.
_Avoid_: check by hand, owner step, checks after merge

**Finding**:
Something the review reports against a pull request: a defect, a rule broken, a claim the code does not bear out.
_Avoid_: comment, nit, issue (an issue is a ticket)

**Escape**:
A bug found after its pull request merged: by verification upkeep, a frozen **promotion**, an owner check that failed, or a bug filed against merged work. Neither the checks nor the review caught it.
_Avoid_: regression (only one kind), production bug

**Kit check**:
A deterministic check the Kit runs on every app's pull requests. It reaches every app from one merge to the Kit.
_Avoid_: lint (only one kind), gate, shared check

**Doc map**:
The maintained list of a repository's docs that describe the running system, each paired with the source it must agree with and how to check it.
_Avoid_: doc index, doc registry

**Staged skill**:
A whole skill folder an agent run writes at `.github/staged-skills/<name>/` because it may not write under `.claude/`. Merging the pull request installs it in place of `.claude/skills/<name>/`, unless that skill changed on `main` after the copy was written (then it is stale, and never installed). It is never held for the owner, where a staged workflow is held when it fails the staged-workflow policy: the run proved each change by driving the app.
_Avoid_: skill patch, skill draft
