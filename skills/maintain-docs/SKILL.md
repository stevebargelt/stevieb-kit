---
name: maintain-docs
description: Walk a repository's doc map (docs/doc-map.md) and check each doc against its source of truth, fixing proven drift in one pull request. Use for the scheduled doc pass, after a merge that touched a mapped doc's watch paths, or when a doc looks stale; run /create-doc-map first if the repo has no map.
---

# Maintain docs

The upkeep loop for a doc map written by `create-doc-map`. The unit of rigor is the **claim**:
every claim the map lists for a doc is checked against its source, and a doc is only called
clean when each one was.

## Outcomes

Pick one, and say which:

- **clean**: every mapped doc's claims hold. No branch, no PR; the report is the record.
- **changed**: one PR fixes proven drift, each fix citing the source line that proves it.
- **blocked**: a claim could not be checked, or a fix could not ship safely. Say exactly what.

## Scope

Edit only the mapped docs and the map itself. Never edit product code: a doc that disagrees
with the code is either **doc drift** (fix the doc) or a **product gap**, where the doc states
what the code should do and the code is wrong. Report a product gap; never bend the doc to it.

## Pass

0. **Locate the map.** Read `docs/doc-map.md` (its format: [doc-map-format.md](../create-doc-map/doc-map-format.md)). No map: stop and point at `/create-doc-map`. A
   run started for a merge reviews only the entries whose **Watch** globs match the changed
   paths; any other run walks every entry.

1. **Run the enforcers.** For each entry, run its **Enforced by** command. A red enforcer is the
   first finding: fix the doc it names, or report the product gap. What it covers needs no
   second look by hand.

2. **Source wave.** One read-only subagent per entry, launched together. Each checks every
   listed claim of its doc against the source paths, and returns per claim: holds / drift (with
   the doc line, the source line, and what the doc should say) / cannot check (with why). Each
   also lists anything the source has that the doc should name and does not (a new timer, a new
   alert), with its path. Children never edit files.

3. **Reconcile.** Every entry has a returned result. Spot-check each cited drift against the
   source yourself; drop what does not reproduce. Don't re-prove claims reported as holding.

4. **Fix.** Edit the docs for each confirmed drift, in the doc's own style and conventions (a
   LikeC4 model keeps its honesty tags; a runbook keeps its step format). Re-run every
   enforcer: all green. Write each entry's **Last verified** line in the same change.

5. **Escalate the repeats.** When this pass fixes the same kind of drift that an earlier pass
   fixed (read the doc's git log), the doc needs a check, not another fix. Name the check (what
   it would compare, which command it joins) in the PR, and add it under the entry's
   **Enforced by** as `planned: <check>`.

6. **Ship or stop.** changed: one PR titled `docs: <what drifted>`, body listing each fix with
   its citation, the enforcer results, and any product gaps found. clean or blocked: no PR;
   report the outcome and what each entry covered.

**Done when** every entry was walked, the outcome is stated, and on **changed** every entry's
**Last verified** line names this run.
