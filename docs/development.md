# Development

For product setup, see [Getting started](getting-started.md). For runtime architecture, see [Architecture](architecture.md). For adding new features, see [Adding a feature](adding-a-feature.md).

## Setup

Requires **Node 26+** (uses built-in `node:sqlite`).

```sh
npm install
npm run dev        # Vite dev server (:3000) + Hono API (:3001)
```

Production build and single-process server:

```sh
npm run build      # Vite builds dist/client/
npm start          # Hono serves dist/client/ + /api/* on http://localhost:3000
```

No API key is required to open the UI. Configure providers and the Strong/Cheap/Vision slots in Settings before running turns.

### Other devices on your network

By default the server binds to `localhost` only. Learn is a single-user local app with **no login**. To expose it on a trusted LAN, set `HOST=0.0.0.0` (and list any non-IP hostname in `LH_ALLOWED_HOSTS`). Browser writes still enforce same-origin checks via `apiRequestRefusal`.

## Configuration

Non-secret settings, themes, and prompt overrides live in SQLite (`<data root>/learnharness.db`). API keys live separately in `auth.json` (mode `0600`).

| Variable | Purpose |
| --- | --- |
| `LH_DATA_DIR` | Directory for `learnharness.db`, `attachments/`, `coding-questions/`, and `debug/`; defaults to `./data`. |
| `LH_AUTH_FILE` | Path to `auth.json` (provider API keys); defaults to repo-root `./auth.json`. |
| `PORT` / `HOST` | Server port (default `3001` in dev, `3000` in prod) and bind host (default `localhost`). |
| `CHROME_PATH` | Explicit Chrome/Chromium path for headless demo verification (auto-detects `/usr/bin/chromium`, `/usr/bin/google-chrome`, etc.). |
| `LH_ALLOWED_HOSTS` | Extra comma-separated hostnames accepted by the API besides `localhost` and IP literals. |
| `TAVILY_API_KEY`, `BRAVE_API_KEY`, `EXA_API_KEY`, `FIRECRAWL_API_KEY`, `OLLAMA_API_KEY`, `DEEPSEEK_SEARCH_API_KEY` | Optional web-search engines for the `research` worker. |
| `DEEPGRAM_API_KEY` | Optional Deepgram dictation token minting. |

Real environment variables always take precedence over `auth.json`.

### Migrating legacy JSON/JSONL data

If you have an older file-based `data/` directory (`chats/*.json`, `graph/*.jsonl`, etc.), migrate it idempotently into SQLite:

```sh
npx tsx scripts/migrate-json-to-sqlite.ts --data-dir /path/to/data --dry-run
npx tsx scripts/migrate-json-to-sqlite.ts --data-dir /path/to/data
```

Original JSON files and `auth.json` are left untouched.

## Safe local work

Use an isolated scratch data directory and empty auth file:

```sh
LH_DATA_DIR=$(mktemp -d) \
LH_AUTH_FILE=$(mktemp) \
npm run dev
```

## Debugging

- `LH_PROVIDER_EVENTS=1` records raw provider stream events under `<data root>/debug/provider-events/`.
- `LH_BACKGROUND_CAPTURE=auditor` (or comma-separated worker roles, or `all`) captures background worker requests/results under `<data root>/debug/background-captures/`.

## Checks

```sh
npm run typecheck                  # tsc --noEmit (4 GB heap)
npm run lint                       # ESLint import-boundary rules
LH_DATA_DIR=$(mktemp -d) npm test  # node:test via tsx
npm run build                      # Vite production bundle
```

[`eslint.config.mjs`](../eslint.config.mjs) enforces the architecture's import laws, including preventing `src/features/*/ui/**` from importing server/Node modules.
