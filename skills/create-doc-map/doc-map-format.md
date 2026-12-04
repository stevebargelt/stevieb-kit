# Doc map format

`docs/doc-map.md`. One H2 per doc, in the order a pass should walk them. Each entry has exactly
these fields, so `maintain-docs` and a workflow can read it without guessing.

```markdown
# Doc map

The docs that describe the running system, each with the source it must agree with.
`/maintain-docs` walks this map; `/create-doc-map` writes it.

## Architecture model

- **Doc:** `docs/architecture/likec4/*.c4`
- **Source:** `apps/api/src/main.ts`, `libs/api-specs/spec/openapi.yaml`, `apps/infrastructure/**/*.tf`
- **Claims:**
  - every part the API runs, and what each reads, writes and pushes;
  - every Azure resource drawn exists in Terraform, with the name it has there;
  - tags: `#live` only for what is on main and deployed.
- **Watch:** `apps/api/src/**`, `apps/web/src/**`, `apps/ios/**`, `apps/infrastructure/**`, `libs/api-specs/spec/**`
- **Enforced by:** `npm --prefix docs/architecture/likec4 run check` (validity, honesty,
  completeness of API triggers and SignalR messages). Check by hand only what it does not.
- **Last verified:** 2026-12-04, clean

## Not yet mapped

- `docs/infrastructure/terraform-setup.md`: setup steps; source `apps/infrastructure/`.
```

Field rules:

- **Doc** and **Source** are paths or globs. Never a description.
- **Claims** are kinds of statement, each one a thing a reader could check true or false.
- **Watch** is what a merge-triggered run filters on: a change under it queues this entry.
- **Enforced by** names a command. "Review" is not an enforcer.
- **Last verified** is written by `maintain-docs`: the date and the outcome (`clean`,
  `changed in <PR>`, `blocked: <why>`).
