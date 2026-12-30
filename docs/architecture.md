# Architecture

**Learn** is a single-user local web application built with a **Vite + React 19 SPA** (`wouter`) and a **Node 26 + Hono** (`@hono/node-server`) HTTP/SSE server backed by **persistent SQLite** (`node:sqlite`, WAL mode + FTS5). The server owns agent turns, conversation durability, background workers, and knowledge-graph extraction; the browser projects those records into a teaching/practice workspace and graph canvas.

See [Development](development.md) for commands, [Adding a feature](adding-a-feature.md) for the vertical-slice extension pattern, and [The theory of learning and teaching](teaching-methodology.md) for pedagogical background.

## Code boundaries

| Area | Responsibility / starting points |
| --- | --- |
| `client/` | Vite SPA entry (`main.tsx`, `App.tsx`, `globals.css`, `api.ts`) and 4 `wouter` routes (`/`, `/chat/new`, `/chat/:id`, `/settings`) |
| `components/` | Browser UI shell, `components/chat/` (split contexts + decomposed chat workspace), `components/registries/` (right-panel tabs, question renderers, tool renderers), `graph-view.tsx` |
| `src/features/` | Self-contained vertical-slice features (`coding-questions/`, `session-notes/`) + static `server-registry.ts` / `client-registry.ts` |
| `src/server/` | Hono HTTP/SSE server (`http/app.ts`, `http/entry.ts`, 7 domain sub-apps in `http/routes/`), turn liveness (`chat-handler.ts`), background jobs (`jobs.ts`), storage composition root (`stores.ts`) |
| `src/agent/` | Pi agent construction (`teacher-agent.ts`), provider dispatch (`models.ts`, `antigravity/`), tools (`tools.ts`), workers (`subagents/`) |
| `src/core/` | Pure domain contracts, storage ports (`ports.ts`), record/view projections (`native-messages.ts`, `view.ts`), graph & layout algorithms (`graph.ts`, `layout.ts`, `coverage.ts`) |
| `src/store/` | Persistent SQLite adapters (`sqlite/db.ts`, `sqlite/schema.ts`, `sqlite/*.ts`) implementing `src/core/ports.ts`, plus `auth.ts` (`auth.json`, mode `0600`) |

[`eslint.config.mjs`](../eslint.config.mjs) enforces strict one-way boundaries:
- `components/` and `client/` may import from `src/` only via `@/src/core` or browser-safe feature UI/contracts.
- `src/features/*/ui/**` is blocked from importing `../store*`, `../routes*`, `../runner*`, `../tool*`, `../index*`, or `node:*`.
- `src/core/` never imports `src/agent/`, `src/server/`, or `src/store/`.
- `src/agent/` never imports `src/server/` or `src/store/` (dependencies arrive via injected ports/closures).

## Conversations, turns, and split UI contexts

A **conversation** is a durable `ChatRecord` (`teach` or `practice`) stored in SQLite (`chats` + normalized `messages` with `parent_id`/`branch_id` columns ready for future branching).

```mermaid
flowchart LR
    INPUT[Browser input] --> POST[POST /api/chat]
    POST --> SAVE[Validate and save to SQLite]
    SAVE --> RUN[Server-owned Pi Agent run]
    DB[(learnharness.db)] --> RUN
    RUN --> ENGINE[Pi Engine / Antigravity ACP]
    RUN --> TOOLS[Tools and background workers]
    RUN --> SETTLE[Persist messages, plan, usage]
    SETTLE --> DB
    RUN --> STREAM[SSE replay and live stream]
    STREAM --> STORE[ChatSliceStore → UI]
```

- [`chat-handler.ts`](../src/server/chat-handler.ts) enforces per-chat liveness (competing turns receive `409`), writes learner input ahead of inference, and streams events over `GET /api/chats/:id/stream`.
- [`toLlmMessages`](../src/core/native-messages.ts) prepares model-facing history (respecting compaction cuts); [`projectView`](../src/core/view.ts) derives UI messages, question docks, and tool cards.
- **Split UI contexts (`components/chat/ChatSessionContext.tsx`):** `ChatActionsContext` holds referentially stable callbacks (`sendMessage`, `addToolOutput`, `openRightTab`, etc.), while per-slice `useSyncExternalStore` hooks (`useChatMessages`, `useChatStatus`, `useChatJobs`, `useChatTree`, `useRightPanel`) isolate high-frequency streaming updates to `ChatTranscript` so `RightPanelHost` (`SessionNotesTab`, `PlanPanelTab`), `ChatComposer`, and `DockOverlay` do not re-render on streamed tokens.

## Teaching, practice, and vertical-slice features

[`teacher-agent.ts`](../src/agent/teacher-agent.ts) and [`tools.ts`](../src/agent/tools.ts) compose three agent roles:

| Agent | Interaction tools | Supporting tools |
| --- | --- | --- |
| Prober | `probe` or `recall`, `ask_user_question`, `probe_done` | Read-only file tools (`read`, `ls`, `find`, `grep`), `research`, `pdf`, gated graph & session-memory readers |
| Teacher | `quiz` or `explain`, `ask_user_question`, `coding_question`, `plan_init` | Read-only file tools, `show_image`, `research`, `pdf`, `demo`, `visual`, session-memory readers |
| Practitioner | `problem`, `conclude`, `coding_question` | Read-only file tools, `show_image`, `research`, `pdf`, gated graph & session-memory readers |

Feature-specific routes, tools, prompts, delete hooks, right-panel tabs, question renderers, selection actions, and shortcuts are registered statically in [`src/features/server-registry.ts`](../src/features/server-registry.ts) and [`src/features/client-registry.ts`](../src/features/client-registry.ts). See [Adding a feature](adding-a-feature.md).

## Background workers

`research`, `pdf`, `demo`, and `visual` dispatch asynchronous jobs persisted in SQLite (`jobs` table, deduped by `(chat_id, tool_call_id)`) and executed by [`subagents/runner.ts`](../src/agent/subagents/runner.ts):

- **PDF (`pdf`):** native `pdfjs-dist` + `@napi-rs/canvas` (no browser needed).
- **Visual (`visual`):** SVG rasterized natively via `@resvg/resvg-js` + `@silvia-odwyer/photon-node`; supports annotating local images and cropped PDF figures, stored as session-owned snapshots (`chat_image_snapshots`).
- **Demo (`demo`):** interactive single-file HTML demos verified headlessly via `puppeteer-core` against system Chrome/Chromium (`CHROME_PATH` or auto-detected `/usr/bin/chromium`).
- **Research (`research`):** keyless `web_fetch` plus optional configured search engine (Tavily, Brave, Exa, Firecrawl, hosted Ollama, DeepSeek Search).

All background model requests share a process-global FIFO admission gate (`agent.workerRequestConcurrency`, default 8).

## Storage, FTS5 search, and knowledge graph

- **SQLite (`data/learnharness.db`):** Opened in WAL mode with `PRAGMA foreign_keys = ON` and ordered `PRAGMA user_version` migrations in [`src/store/sqlite/schema.ts`](../src/store/sqlite/schema.ts).
- **Unified FTS5 search:** Triggers keep `fts_chats`, `fts_messages`, `fts_session_notes`, and `fts_graph_nodes` synchronized automatically; queried via `GET /api/fts-search`.
- **Knowledge graph:** Post-hoc extraction (`extractor` → `auditor` → deterministic merge) writes propositions (`graph_nodes`), reasoning chains (`graph_chains`), checkpoints (`graph_checkpoints`), coverage (`graph_coverage`), and settled layout coordinates (`graph_positions`).
- **Credentials (`auth.json`):** Stored separately from SQLite at mode `0600` via [`src/store/auth.ts`](../src/store/auth.ts).
- **HTTP security:** All `/api/*` routes pass through `apiRequestRefusal` middleware in [`src/server/http/app.ts`](../src/server/http/app.ts) (Host allowlist against DNS rebinding + same-origin write checks).
