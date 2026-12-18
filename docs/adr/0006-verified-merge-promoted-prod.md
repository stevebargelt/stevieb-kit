# Agents merge to main when Verified; prod receives only promoted commits

An app's agents merge their own pull requests to `main` whenever the pull request is **Verified**, and the app has a working **Verification setup**. Prod is kept safe at **Promotion**, not at merge: `main` deploys to dev, and prod receives only a commit whose proofs all passed on dev, as the same build dev ran. Dev may break now and then. Prod never sees it. Until now the safety line sat at merge. A hand-set `AGENT_AUTOMERGE`, plus holds such as "reviewer fixes over 40 lines" and every Terraform or migration change, made the owner the gate for work a machine could prove. And on meatgeek, prod web deployed straight from `main`. Terms: [GLOSSARY.md](../../GLOSSARY.md) (Proof, Verified, Verification setup, Promotion, Hold).

The flow this decision sets. It is not built yet: until it is, the runners work as before.

```mermaid
flowchart LR
  subgraph Issue
    A[Issue created] -->|triaged| B[ready-for-agent]
  end
  subgraph Runner["Agent runner · pull request"]
    C[Agent builds<br/>draft PR] --> D{Verified?<br/>proofs @ head}
    D -->|yes| E{agent-review<br/>rules from main}
  end
  subgraph DEV["main → DEV"]
    F[Auto-merge<br/>main deploys to DEV] --> G{DEV proofs<br/>suite + deployed-only}
  end
  subgraph PROD
    H[Promote<br/>same proven build]
  end
  B -->|runner picks up| C
  E -->|no hold| F
  G -->|all pass| H
  D -->|missing / red| X[Agent fixes]
  E -->|hold| Y[Owner<br/>no machine can]
  G -->|red| Z[Freeze promotion<br/>fix · revert at 4h]
```

## The rules

1. **Verified before merge.** Every behaviour a pull request adds or fixes that a User or the owner would notice has a passing proof on the head commit. That covers every proof the runner can run before merge: tests, journeys driven with the app's verify skill, web changes on a Vercel preview, and changed services run in the runner. A workflow job deploys the preview and passes the agent only its URL: a Vercel token is account-wide.
2. **Auto-merge follows Verification setup.** An app auto-merges only while its verify skill passes its Doctor in the runner. `AGENT_AUTOMERGE` stops being a switch set by hand. The installer sets each app's settings, and a weekly runner job re-checks them; drift files a `ready-for-human` issue.
3. **Holds stay only where no machine can stand in for the owner.** These remain:
   - a change to a runner's workflows
   - a one-way door: a Terraform plan that destroys or replaces a stateful resource (read from the plan, not from the agent), or a destructive migration
   - an Owner step the reviewer could not automate, which carries the reason no machine can do it
   - a change that loosens its own checks

   The reviewer reads its rules from `main`, so a pull request cannot rewrite the rules that review it. Reviewer fixes over 40 lines get a second review instead of a hold. Other Terraform and migration changes go up the ladder like code.
4. **Proven on dev, then promoted.** `main` deploys to dev automatically. A commit is promotable when its dev deploy passed, with the app's e2e jobs (acceptance, e2e, smoke, verify, test) run in that deploy workflow after the deploy. An app with no such job is proven by the deploy alone: having e2e is the app's choice. Promotion is automatic and reuses the proven build (`vercel promote` for web). It waits for the owner only for a one-way door.
5. **When a dev proof fails,** promotion freezes and an agent files a `ready-for-agent` fix. Prod stays where it is until a newer commit is proven on dev; nothing is reverted on a clock. Promotion moves on events only: a dev deploy finishing and the owner's `approve`.
6. **Apps with no deployed environment** (a desktop or local app) need only the first step: Verified before merge.

## Considered Options

- **Keep the owner as the merge gate**: what the Kit did. The owner became the bottleneck for changes a machine had already proven, and idle runners waste the subscription.
- **Ephemeral environments per pull request**: proves everything before merge, but costs a full stack per pull request. Vercel previews give most of it for web at almost no cost. Deployed-only behaviour is proven on dev instead.
- **Prod deploys from `main` after merge-time proofs**: simpler, but then every merge is a prod change, and a proof that only a deployed environment can run would reach users before it ran.

## Consequences

- Dev can be red for a while. Prod keeps serving the last promoted build, and a red dev blocks promotion, not merging.
- An app without a Verification setup stops auto-merging. While that's built, each app keeps today's auto-merge until its setup passes in the runner, and pulse shows which apps are still on the old rule.
- Prod infrastructure an owner applies by hand today becomes a promotion step.
- Private repositories on a free plan, which cannot have branch protection, are not covered yet.
