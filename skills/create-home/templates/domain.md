# Domain docs

Single-context: one `GLOSSARY.md` and one `docs/adr/` at the repo root.

- Before naming something in a spec, a ticket or code, read `GLOSSARY.md` and use its terms. A term
  listed under `_Avoid_` is not used.
- Before proposing a change that touches a past decision, read the ADRs in `docs/adr/`. Contradicting
  one means writing a new ADR that supersedes it, not ignoring it.
- The Kit's terms come first in the glossary. Change them in the Kit; add this home's own after them.
