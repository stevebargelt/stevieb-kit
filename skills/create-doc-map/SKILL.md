---
name: create-doc-map
description: Write a repository's doc map, docs/doc-map.md, which lists each doc that describes the running system, the source it must agree with, and how to check it. Use to set up doc verification in a repo, or when a new kind of doc appears; maintain-docs reads the map.
---

# Create a doc map

A **doc map** is the maintained list of the docs in a repo that describe what the code does,
each paired with its **source of truth** and the way to check one against the other. It is to
docs what a verification skill's feature map is to an app: `maintain-docs` reads it and walks
it, entry by entry. You write it for that agent, read cold, mid-run.

The format, with an example entry: [doc-map-format.md](doc-map-format.md).

## 1. Find the candidates

Read the repo, not the user. A doc belongs in the map when it states facts about the running
system that the code or config can contradict:

- architecture models and diagrams-as-code (LikeC4, Structurizr, Mermaid in docs);
- observability and alerting docs (what alerts exist, what dashboards show);
- runbooks (commands, resource names, steps that must work);
- agent instruction files (`AGENTS.md`, `CLAUDE.md`): commands, paths and checks they name;
- ADRs only for their current-state claims ("today X runs on Y"), never their decisions.

Leave out docs with no checkable claim: changelogs, decision rationale, how-to-think guides.

**Done when** every doc in the repo is either a candidate or knowingly left out.

## 2. Pair each with its source

For each candidate, name the source it must agree with by path (`apps/api/src/main.ts`,
`apps/infrastructure/modules/monitoring/*.tf`), the **claims** to check (the kinds of statement
the doc makes, such as "every timer", "every alert's threshold"), and its **watch paths**: the
globs whose change can make it stale. A source you cannot name by path is not a source; ask the
user before mapping the doc.

Record any automated check that already enforces part of it (a CI job, a lint) under
**Enforced by**, so the pass spends judgement only on what nothing checks.

**Done when** every entry names its source paths, claims, watch paths and existing checks.

## 3. Start small

Ask the user which docs to start with when the repo has more than a few; three is a good first
map. A short map that is walked every week beats a long one nobody finishes. List the rest
under `## Not yet mapped` with one line each, so they are visible.

## 4. Write it and prove one entry

Write `docs/doc-map.md` in the format. Then check ONE entry by hand the way maintain-docs will:
read the doc against its source, and confirm each claim kind can be checked from the paths
given. Fix the entry if it cannot. A map whose entries were never walked is a draft.

Point the user at `/maintain-docs` for the pass itself.
