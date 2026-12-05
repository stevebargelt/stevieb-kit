# The {{CONTEXT}} home

The home repo for the {{CONTEXT}} context: sessions that span its apps start here. It points at each
app and holds no app code. Terms: [GLOSSARY.md](GLOSSARY.md). Decisions: [docs/adr/](docs/adr/).
Notes: [wiki/](wiki/README.md).

## Apps

| App | Where |
|---|---|
{{APPS}}

{{KIT}}

## Agent skills

### Issue tracker

Each app tracks its own work. Work that spans apps, or belongs to no app yet, is local markdown in
this home's `.scratch/`. See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
