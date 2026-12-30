# Documentation

## User guides

- [Getting started](getting-started.md) — providers, models, sessions, dictation, files, and notes imports.
- [Keyboard shortcuts](keyboard.md) — defaults, rebinding, and navigation.
- [Antigravity ACP](antigravity-acp.md) — use Antigravity ACP as a model runtime.
- [Custom and local models](custom-providers.md) — configure an OpenAI-compatible endpoint.
- [Context, caching, and costs](compaction-accounting.md) — understand session meters and cache preferences.
- [Themes](themes.md) — custom theme JSON format.

## Development and architecture

- [Development](development.md) — setup, configuration, safe local work, debugging, and checks.
- [Architecture](architecture.md) — Vite + Hono runtime, SQLite WAL/FTS5 storage, vertical-slice features, and import boundaries.
- [Adding a feature](adding-a-feature.md) — 1-page vertical-slice recipe (migrations, Hono sub-apps, registries, and split chat contexts).
- [Prompt composition](../src/agent/prompts/README.md) — source fragments and user overrides.
- [Tool-content recovery](tool-content-recovery.md) — display-only recovery of model-authored escaping defects.
- [Dialog overlay contract](dialog-overlay-contract.md) — interaction layer and focus rules.

## Teaching method

[The theory of learning and teaching](teaching-methodology.md) describes the pedagogy underlying the teaching loop.

## History

[Archived design documents](archive/README.md) preserve earlier upstream plans and decisions. They are historical references, not current specifications.
