# LearnHarness Personal Fork — Executable Implementation Plan

> **Goal:** Transform `learnharness-strip` into a fast, lean, single-user personal fork running on **Node 26 + Hono + built-in `node:sqlite` (WAL + FTS5) + Vite/React SPA (`wouter`)**, with zero Electron, zero Next.js, zero plugin runtime, and clean direct-in-code extension seams (including future Twig-style branching & side-thread replacements).

---

## Locked Architectural Decisions

| Area | Decision |
| :--- | :--- |
| **Core Loop & SDK** | Keep probe → plan → teach → practice loop, system prompts, and Pi SDK (`@earendil-works/pi-agent-core`, `@earendil-works/pi-ai`). |
| **Knowledge Graph** | **Keep full system** (automatic extraction, auditor/merger, coverage ledger, interactive D3 canvas, `d3-force`/`d3-selection`/`d3-zoom`). |
| **Workers** | Keep **PDF** (`pdfjs-dist` + `@napi-rs/canvas`), **Visual** (`@resvg/resvg-js` + `@silvia-odwyer/photon-node`), **Demo** (`puppeteer-core` → system `/usr/bin/chromium` / `CHROME_PATH`, no Electron helper), and **Research**. |
| **Dictation** | Keep **Deepgram** cloud STT only. Drop local Parakeet / `sherpa-onnx-node` / ONNX runtime. |
| **Model Runtimes & Auth** | Keep **BYOK API keys** (`auth.json`, mode `0600`, kept separate from SQLite), **Antigravity ACP** (retains `@modelcontextprotocol/sdk`), and **Custom OpenAI-compatible endpoint**. Drop Claude Code CLI, ChatGPT, and all OAuth/web subscriptions. |
| **Plugins** | **Inline 2 plugins** as plain TS/React modules: `coding-questions` (question/problem type + local test runner) and `session-notes` (right-panel Markdown notes backed by SQLite). **Delete** `drawing-pad`, `flashcards`, `rich-code-blocks`, `ui-showcase`, and the entire plugin host/catalog/authoring/scoped-storage runtime. |
| **Side Questions & Themes** | **Cut side questions** (leave clean schema/UI seams for a better future replacement). **Keep custom themes** (`ThemeStore`). |
| **File Attachments (No Electron)** | **Hybrid:** drag-and-drop & file picker upload to `<DATA_DIR>/attachments/<id>/<filename>` via `POST /api/attachments` (returning a real local path for `read`/`show_image`/`pdf`/`visual`), while pasting any local path into `PathInput` continues to work in-place. |
| **Server Runtime & DB** | **Node 26** + **Hono** (`@hono/node-server`) + built-in **`node:sqlite`** (`DatabaseSync`, WAL mode + FTS5). Provide standalone idempotent CLI `scripts/migrate-json-to-sqlite.ts` for any existing `data/` directory. |
| **Frontend & Routing** | **Vite + React 19 SPA** + **`wouter`** (~2 KB) for the 4 routes (`/`, `/chat/new`, `/chat/:id`, `/settings`). Vite dev proxy → Hono in dev; single Hono server serving `dist/client/` + `/api/*` in prod. |
| **UI Dependencies** | Drop 6 dead deps (`@rive-app/react-webgl2`, `@xyflow/react`, `media-chrome`, `embla-carousel-react`, `tokenlens`, `next-themes`), `jose`, `sherpa-onnx-node`, and replace `motion` (1 file: `shimmer.tsx`) with pure CSS `@keyframes`. Keep `shiki`, `pele`, `temml`, `dagre-d3-es`, `d3-*`. |
| **Future Extensibility** | (1) Branching-ready `messages` table (`parent_id`, `branch_id`) for Twig-style branching & future side-threads; (2) Unified SQLite FTS5 search across chats, messages, session notes, and graph nodes (replacing ephemeral child-process `session-query`); (3) Direct TS registries for tools, question renderers, and right-panel tabs. |
| **Execution Order** | **Phase 1:** Strip dead subsystems & Electron → **Phase 2:** Inline `coding-questions` & `session-notes` + delete plugin host → **Phase 3:** SQLite (WAL + FTS5) behind `ports.ts` → **Phase 4:** Vite + Hono migration & dependency cleanup. |

---

## Phase 1 — Strip Dead Subsystems, Electron, Claude Code, OAuth, Local STT & Side Questions

**Objective:** Shrink the surface area by ~20k+ LOC and remove all Electron, Claude Code, OAuth/subscription, local Parakeet STT, and side-question code while the app remains on Next.js + FS stores and stays 100% runnable.

### 1.1 Exact Deletions

| Subsystem | Paths to Delete |
| :--- | :--- |
| **Electron Shell & Packaging** | `electron/` (entire directory, 26 files), `electron-builder.yml`, `scripts/after-pack.cjs`, `scripts/build-server.mjs`, `scripts/smoke-server.mjs`, `components/update-banner.tsx`, `components/settings/update-settings.tsx`, `components/startup-message.tsx` |
| **Claude Code CLI Provider** | `src/agent/claude-code/`, `src/core/contracts/claude-code.ts`, `src/server/claude-code.ts`, `src/server/claude-code-config.ts`, `app/api/claude-code/`, `components/settings/claude-code-status.tsx`, `docs/claude-code.md`, `tests/claude-code-*.test.*`, `tests/fixtures/claude-code/` |
| **ChatGPT & OAuth/Web Subscriptions** | `src/server/web-subscriptions.ts`, `src/server/web-subscription-http.ts`, `app/api/subscriptions/`, `components/settings/chatgpt-connection.tsx`, `components/settings/subscription-client.ts`, `components/settings/subscription-connections.tsx`, `tests/chatgpt-*.test.*` |
| **Local Parakeet STT (`sherpa-onnx`)** | `src/server/local-stt/`, `app/api/stt/local/`, `docs/parakeet-model.md`, `DICTATION_MODELS_DIR` in `config.ts` |
| **Side Questions / Side Chat** | `src/agent/side-chat.ts`, `src/core/side-chat.ts`, `src/server/side-chat.ts`, `app/api/chats/[id]/side-chats/`, `components/native-floating-side-thread.ts`, `components/side-thread-float.ts`, `components/side-thread.tsx`, `components/use-side-thread.ts`, `"sideQuestion"` from `ModelRole` in `config.ts` |

### 1.2 Exact Modifications & Additions

1. **Demo headless browser (`src/agent/subagents/headless.ts`)**
   - Delete `browserServiceBinary()`, `browserServiceSpawnEnv()`, `parseBrowserServiceLine()`, `connectBrowserService()`, `browserServiceProc`, and `helperPageChain`.
   - Simplify `withBrowserPage()` to launch `puppeteer-core` directly using `resolveChromeExecutablePath()` (checks `CHROME_PATH`, `/usr/bin/chromium`, `/usr/bin/google-chrome`, etc.) or `channel: "chrome"`.
   - Update `available()` and `unavailableReason()` to check `resolveChromeExecutablePath() !== null`.
2. **Browser-only `window.lh` cleanup**
   - Remove all `window.lh` references in `components/right-panel.tsx`, `components/saved-shortcuts.ts`, `components/settings/appearance.tsx`, `components/settings/settings-dialog.tsx`, `components/sidebar.tsx`, `components/top-bar.tsx`, `components/ui-preferences.ts`, and `app/layout.tsx` (remove `<UpdateBanner />`).
   - Route `components/ui-preferences.ts` directly to `localStorage` (already the browser fallback).
3. **Hybrid Local File Attachment (Replaces Electron `getPathForFile` / `chooseAttachmentFolder`)**
   - **Create `app/api/attachments/route.ts`** (later mounted on Hono in Phase 4):
     - `POST /api/attachments` accepts `multipart/form-data` (bounded by existing `lib/bounded-form-data.ts`, e.g., 50 MB max per file).
     - Writes each uploaded file to `path.join(PATHS.attachments, nanoid(10), sanitizedFilename)` (add `attachments: path.join(DATA_ROOT, "attachments")` to `config.ts`).
     - Ensures `<DATA_DIR>/attachments` is automatically permitted by `src/server/file-access.ts` (so `read`, `show_image`, `pdf`, and `visual` tools can always access uploaded files without extra allowlist friction).
     - Returns `{ paths: string[] }` containing the absolute local filesystem paths.
   - **Modify `components/file-path-drop-zone.tsx` & `components/attach-files-button.tsx`**:
     - Remove `BROWSER_NOTICE` and `window.lh?.getPathForFile` gating.
     - On drop or `<input type="file" multiple>` selection, `POST` the `FormData` to `/api/attachments` and dispatch `INSERT_FILE_PATHS_EVENT` with the returned local paths.
     - Pasting any local path directly into `PathInput` continues to chip in-place with zero changes.
4. **Provider & Model Catalog Cleanup**
   - Strip Claude Code, ChatGPT, and web subscription branches from `src/server/model-catalog.ts`, `src/server/chat-handler.ts`, `src/server/keys.ts`, `src/server/desktop-access.ts` (remove `LH_DESKTOP_SERVER` / `LH_DESKTOP_API_SECRET` check, keep `browserAPIRefusal` Host/Origin CSRF protection), `components/settings/keys-section.tsx`, `components/settings/agent-section.tsx`, `components/setup-dialog.tsx`, `components/setup-cta.tsx`, and `components/model-catalog.ts`.
5. **Side-chat seam removal**
   - Remove `updateSideChats`, `getSideAntigravityResume`, `saveSideAntigravityResume` from `src/core/ports.ts`, `src/store/chats.ts`, `src/core/contracts.ts`, and `components/chat.tsx`.
   - Remove `side-chats` SSE events from `src/server/events-stream.ts` and `components/server-events.tsx`.
6. **Deepgram-only STT**
   - Remove local engine branching in `app/api/stt/transcribe/[engine]/route.ts` and `components/dictation.tsx` / settings UI; keep `/api/stt/token` and `/api/stt/custom-key` for Deepgram.

### 1.3 Phase 1 Verification Gate
- `npm run typecheck` passes with 0 errors.
- `npm test` passes (with deleted-subsystem tests removed and remaining core/graph/worker/attachment tests green).
- `npm run dev` boots cleanly; verify:
  - Chat turn works via API key and Antigravity ACP.
  - Dropping an image or PDF into the composer uploads to `data/attachments/` and inserts a clickable chip; `show_image` and `pdf` worker read it.
  - `demo` worker launches `/usr/bin/chromium` via `puppeteer-core` and verifies a live demo.
  - `visual` worker renders SVG via `@resvg/resvg-js`.
  - Deepgram dictation token endpoint responds cleanly.

---

## Phase 2 — Inline `coding-questions` & `session-notes`, Delete Plugin Host

**Objective:** Eliminate ~45k LOC of plugin infrastructure, dynamic loading, catalog, authoring, and 4 unused plugins (`drawing-pad`, `flashcards`, `rich-code-blocks`, `ui-showcase`). Replace with two clean, first-class feature modules and simple TypeScript registries.

### 2.1 Exact Deletions

| Subsystem | Paths to Delete |
| :--- | :--- |
| **Plugin Directory & Config** | `plugins/` (all 6 subdirs, after extracting `coding-questions` and `session-notes`), `examples/plugins/`, `core-plugins.json` (if present), `public/plugin-loader.js`, `skills/learnharness-plugins/`, `docs/plugin-api/`, `docs/plugin-architecture.md`, `docs/plugin-authoring.md` |
| **Plugin Build Scripts** | `scripts/setup-plugins.mjs`, `scripts/build-core-plugins.mjs`, `scripts/build-plugin-authoring.mjs`, `scripts/build-plugin-api-reference*.mjs` |
| **Plugin Core Layer** | `src/core/plugins.ts`, `src/core/plugin-agents.ts`, `src/core/plugin-icon.ts`, `src/core/plugin-practice.ts`, `src/core/plugin-problems.ts`, `src/core/plugin-questions.ts`, `src/core/plugin-session-kinds.ts`, `src/core/plugin-shortcuts.ts`, `src/core/plugin-submissions.ts`, `src/core/plugin-tree.ts`, `src/core/plugin-ui.ts`, `src/core/plugin-update-settings.ts`, `src/core/plugin-validation.ts`, `src/core/plugin-view-context.ts`, `src/core/plugin-workers.ts`, `src/core/record-kinds.ts` (simplify directly to native graph coverage), `src/core/session-kinds.ts` (keep only `"teach" | "practice"`) |
| **Plugin Server Layer** | `src/server/plugin-host.ts`, `src/server/plugins.ts`, `src/server/plugin-background-tools.ts`, `src/server/plugin-documents.ts`, `src/server/plugin-inference.ts`, `src/server/plugin-learning.ts`, `src/server/plugin-problems.ts`, `src/server/plugin-questions.ts`, `src/server/plugin-transport.ts`, `src/server/plugin-worker-activity.ts`, `src/server/community-plugin-*.ts`, `src/server/community-readme-*.ts` |
| **Plugin Store Layer** | `src/store/plugin-agent-records.ts`, `src/store/plugin-data-paths.ts`, `src/store/plugin-jsonl.ts`, `src/store/plugin-record-coverage.ts`, `src/store/plugin-storage-paths.ts`, `src/store/plugin-storage.ts`, `src/store/plugin-task-records.ts` |
| **Plugin API & Pages** | `app/api/plugins/`, `app/api/plugin-catalog/`, `app/plugins/` |
| **Plugin UI Components** | `components/plugins.tsx`, `components/plugin-view.tsx`, `components/plugin-manager.ts`, `components/plugin-chrome.tsx`, `components/plugin-composer.tsx`, `components/plugin-renderers.tsx`, `components/plugin-surfaces.tsx`, `components/plugin-surface-shell.tsx`, `components/plugin-surface-targets.ts`, `components/plugin-ui-host.tsx`, `components/plugin-ui-controls.tsx`, `components/plugin-floating-window.tsx`, `components/plugin-question-*.{ts,tsx}`, `components/plugin-problem-*.tsx`, `components/plugin-practice-conclusion.tsx`, `components/plugin-submission-*.ts`, `components/plugin-worker-result.tsx`, `components/plugin-badge.ts`, `components/plugin-content-scope.ts`, `components/plugin-dictation.tsx`, `components/plugin-editor-tab.ts`, `components/plugin-editor-width.ts`, `components/plugin-icon.tsx`, `components/plugin-input-focus.ts`, `components/plugin-knowledge-picker.tsx`, `components/plugin-model-picker.tsx`, `components/plugin-settings-rows.tsx`, `components/plugin-shortcuts.tsx`, `components/plugin-tree.tsx`, `components/artifacts/plugin-worker-card.tsx`, `components/settings/plugins-section.tsx`, `components/settings/plugin-enable-controls.tsx`, `components/settings/plugin-settings-page.tsx`, `components/settings/community-plugin-browser.tsx`, `components/transcript-plugin-entry-actions.tsx` |
| **Plugin Tests** | `tests/plugin-*.test.{ts,tsx}`, `tests/helpers/plugin-chrome.tsx` |

### 2.2 First-Class Inlined Modules & Clean Direct-Extension Registries

1. **Inline `coding-questions` → `src/features/coding-questions/` & `components/coding-questions/`**
   - Port the 11 TS files from `plugins/coding-questions/src/`:
     - `src/features/coding-questions/contract.ts` — TypeBox schema & types for `coding_question` tool + practice coding problem.
     - `src/features/coding-questions/runner.ts` — Local test runner (`runCodingTests(input)`).
     - `src/features/coding-questions/tool.ts` — Direct Pi `AgentTool` (`coding_question`) registered in `src/agent/tools.ts` (for teacher & practice) via the new tool registry.
     - `app/api/coding-questions/run/route.ts` — `POST /api/coding-questions/run` executes local tests directly (replaces `/api/plugins/coding-questions/call`).
     - `components/coding-questions/` — React components (`CodingQuestionView.tsx`, `CodingEditor.tsx`, `CodingResultView.tsx`, `CodingSolutionView.tsx`, `coding-questions.css`) imported directly in the transcript/dock renderer.
2. **Inline `session-notes` → `src/features/session-notes/` & `components/session-notes/`**
   - Add `SessionNotesStore` port to `src/core/ports.ts`:
     ```ts
     export interface SessionNoteSnapshot {
       chatId: string;
       content: string;
       revision: number;
       updatedAt: string;
     }
     export type SessionNoteSaveResult =
       | { ok: true; snapshot: SessionNoteSnapshot }
       | { ok: false; conflict: true; snapshot: SessionNoteSnapshot };
     export interface SessionNotesStore {
       read(chatId: string): SessionNoteSnapshot;
       save(chatId: string, content: string, expectedRevision: number): SessionNoteSaveResult;
       deleteForChat(chatId: string): void;
     }
     ```
   - Implement temporary FS adapter `src/store/session-notes.ts` in Phase 2 (swapped to SQLite in Phase 3) and wire into `src/server/stores.ts`.
   - Create `app/api/chats/[id]/notes/route.ts` (`GET` reads snapshot, `PUT` saves with optimistic `revision` check).
   - Port `plugins/session-notes/src/{documents,editor,highlighting,markdown,styles.css}` → `components/session-notes/SessionNotesPanel.tsx` and wire directly into `components/right-panel.tsx`.
3. **Clean Direct-Extension Registry Pattern**
   - **`src/agent/tools.ts`**: Plain typed tool registry builders (`createProberTools`, `createTeacherTools`, `createPracticeTools`, `createFreeTools`) — adding a new tool is 1 import + 1 entry.
   - **`components/registries/question-renderers.ts`**: Static map `{ quiz, probe, explain, recall, ask_user_question, coding_question } → Component` — adding a new interactive question type is 1 import + 1 map entry.
   - **`components/registries/right-panel-tabs.ts`**: Static array `[{ id: "plan", ... }, { id: "notes", ... }]` — adding a new right-panel tool (or future Twig branch tree / side-thread drawer) is 1 import + 1 array entry.
4. **Clean `src/core/ports.ts` & `app/layout.tsx`**
   - Remove `PluginAgentRecordStore`, `PluginTaskRecordStore`, `PluginJobMetadata`, `PluginSessionKindId`, `ChatSessionKindBinding` from `src/core/ports.ts`.
   - Remove `<PluginsProvider>` from `app/layout.tsx`.
   - Simplify `package.json` `dev` and `build` scripts (remove `plugins:build-core` and `plugins:build-authoring`).

### 2.3 Phase 2 Verification Gate
- `npm run typecheck` passes with 0 errors.
- `npm test` passes (add focused unit tests for `coding-questions` runner + `session-notes` optimistic revision concurrency).
- `npm run dev` boots cleanly (noticeably faster without plugin build steps); verify:
  - Teacher/practice can pose a `coding_question`, learner edits code, runs local tests via `POST /api/coding-questions/run`, and submits.
  - Right-panel Session Notes opens, edits, persists across reload, and handles concurrent revision checks.
  - Zero references to `plugins/` or `plugin-host` remain in `src/`, `app/`, or `components/`.

---

## Phase 3 — Persistent SQLite (`node:sqlite`, WAL + FTS5) Behind `src/core/ports.ts`

**Objective:** Replace all synchronous JSON/JSONL file adapters in `src/store/` (except `auth.json`) AND the ephemeral child-process SQLite in `src/server/session-query/` with a single persistent SQLite database (`<DATA_DIR>/learnharness.db`) using Node 26's built-in `node:sqlite` (`DatabaseSync`), with WAL mode, foreign keys, branching-ready message storage, and unified FTS5 search.

### 3.1 Database Connection & Pragmas (`src/store/sqlite/db.ts`)

Single lazy singleton opened at `path.join(PATHS.data, "learnharness.db")` (or `:memory:` in unit tests via `openDatabase(dbPath)`):

```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA temp_store = MEMORY;
```

Schema migrations tracked in a `schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)` table inside `src/store/sqlite/schema.ts`.

### 3.2 Exact SQLite Schema (`src/store/sqlite/schema.ts`)

```sql
-- 1. Chats (maps to ChatStore)
CREATE TABLE IF NOT EXISTS chats (
  id                  TEXT PRIMARY KEY,
  title               TEXT NOT NULL,
  kind                TEXT NOT NULL DEFAULT 'teach' CHECK (kind IN ('teach', 'practice')),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  tree_json           TEXT,             -- PlanTree JSON (nullable)
  settings_json       TEXT,             -- ChatSettings JSON (nullable)
  antigravity_resume  TEXT,             -- AntigravityResumeReference JSON (nullable, internal)
  active_branch_id    TEXT,             -- Future Twig-style active branch head (nullable = linear)
  version             INTEGER NOT NULL DEFAULT 2
);
CREATE INDEX IF NOT EXISTS idx_chats_updated_at ON chats(updated_at DESC);

-- 2. Messages (normalized, branching-ready for future Twig/side-threads + FTS5 indexed)
CREATE TABLE IF NOT EXISTS messages (
  id                  TEXT PRIMARY KEY,
  chat_id             TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  seq                 INTEGER NOT NULL, -- 0-based order within branch
  parent_id           TEXT REFERENCES messages(id) ON DELETE SET NULL, -- nullable: Twig tree parent
  branch_id           TEXT NOT NULL DEFAULT 'main',                    -- 'main' or future branch/side id
  role                TEXT NOT NULL,    -- 'user' | 'assistant' | 'toolResult' | etc.
  text_content        TEXT NOT NULL DEFAULT '', -- extracted plain text for FTS5 search
  payload_json        TEXT NOT NULL,    -- exact LhMessage JSON (lossless round-trip)
  created_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_chat_branch_seq ON messages(chat_id, branch_id, seq);
CREATE INDEX IF NOT EXISTS idx_messages_parent ON messages(parent_id);

-- 3. Chat Image Snapshots (maps to ChatStore.saveImageSnapshot)
CREATE TABLE IF NOT EXISTS chat_image_snapshots (
  chat_id             TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  snapshot_id         TEXT NOT NULL,
  payload_json        TEXT NOT NULL,    -- ImageSnapshot JSON
  created_at          TEXT NOT NULL,
  PRIMARY KEY (chat_id, snapshot_id)
);

-- 4. Chat Usage Logs (maps to ChatStore.appendTurnUsage & appendExtractionUsage)
CREATE TABLE IF NOT EXISTS chat_turn_usage (
  chat_id             TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  turn_id             TEXT NOT NULL,    -- idempotent key per TurnUsage
  payload_json        TEXT NOT NULL,
  created_at          TEXT NOT NULL,
  PRIMARY KEY (chat_id, turn_id)
);

CREATE TABLE IF NOT EXISTS chat_extraction_usage (
  chat_id             TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  started_at          TEXT NOT NULL,    -- idempotent key per ExtractionRunUsage
  payload_json        TEXT NOT NULL,
  PRIMARY KEY (chat_id, started_at)
);

-- 5. Session Notes (maps to SessionNotesStore, inlined from session-notes)
CREATE TABLE IF NOT EXISTS session_notes (
  chat_id             TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
  content             TEXT NOT NULL DEFAULT '',
  revision            INTEGER NOT NULL DEFAULT 0,
  updated_at          TEXT NOT NULL
);

-- 6. Background Jobs (maps to JobStore)
CREATE TABLE IF NOT EXISTS jobs (
  id                  TEXT PRIMARY KEY,
  chat_id             TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  tool_call_id        TEXT NOT NULL,
  kind                TEXT NOT NULL,    -- 'research' | 'demo' | 'visual' | 'pdf'
  status              TEXT NOT NULL,    -- 'running' | 'done' | 'error' | 'aborted'
  activity            TEXT NOT NULL,
  input_json          TEXT,
  result_json         TEXT,
  error_text          TEXT,
  payload_json        TEXT NOT NULL,    -- full JobRecord JSON for exact parity
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  UNIQUE (chat_id, tool_call_id)
);
CREATE INDEX IF NOT EXISTS idx_jobs_chat_updated ON jobs(chat_id, updated_at DESC);

-- 7. Knowledge Graph Ledgers (maps to GraphStore & CoverageLedger & SourceOrganizationStore)
CREATE TABLE IF NOT EXISTS graph_nodes (
  rowid_seq           INTEGER PRIMARY KEY AUTOINCREMENT, -- preserves exact append order
  id                  TEXT NOT NULL UNIQUE,
  label               TEXT NOT NULL DEFAULT '',          -- indexed by FTS5
  summary             TEXT NOT NULL DEFAULT '',          -- indexed by FTS5
  payload_json        TEXT NOT NULL                      -- full GraphNode JSON
);

CREATE TABLE IF NOT EXISTS graph_chains (
  rowid_seq           INTEGER PRIMARY KEY AUTOINCREMENT, -- append-only assertions
  payload_json        TEXT NOT NULL                      -- full GraphChain JSON
);

CREATE TABLE IF NOT EXISTS graph_checkpoints (
  rowid_seq           INTEGER PRIMARY KEY AUTOINCREMENT,
  payload_json        TEXT NOT NULL                      -- full SessionCheckpoint JSON
);

CREATE TABLE IF NOT EXISTS graph_coverage (
  rowid_seq           INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id             TEXT,
  message_id          TEXT,
  payload_json        TEXT NOT NULL                      -- full CoverageEntry JSON
);
CREATE INDEX IF NOT EXISTS idx_graph_coverage_chat ON graph_coverage(chat_id);

CREATE TABLE IF NOT EXISTS notes_sources (
  id                  TEXT PRIMARY KEY,
  payload_json        TEXT NOT NULL                      -- full NotesSource JSON (incl. usage log)
);

CREATE TABLE IF NOT EXISTS graph_positions (
  node_id             TEXT PRIMARY KEY,
  x                   REAL NOT NULL,
  y                   REAL NOT NULL,
  updated_at          TEXT NOT NULL
);

-- 8. Settings, Render Settings, Source Organization, Themes, Prompt Overrides
CREATE TABLE IF NOT EXISTS kv_documents (
  key                 TEXT PRIMARY KEY, -- 'user_settings' | 'graph_render_settings' | 'source_organization'
  payload_json        TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS themes (
  id                  TEXT PRIMARY KEY,
  payload_json        TEXT NOT NULL,    -- ThemeFile JSON
  updated_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS prompt_overrides (
  segment_path        TEXT PRIMARY KEY, -- POSIX-relative, e.g. 'teacher/20-teaching.md'
  content             TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);

-- 9. Unified FTS5 Full-Text Search (Chats, Messages, Session Notes, Graph Nodes)
CREATE VIRTUAL TABLE IF NOT EXISTS fts_chats USING fts5(
  chat_id UNINDEXED,
  title,
  tokenize = 'porter unicode61'
);

CREATE VIRTUAL TABLE IF NOT EXISTS fts_messages USING fts5(
  message_id UNINDEXED,
  chat_id UNINDEXED,
  role UNINDEXED,
  text_content,
  tokenize = 'porter unicode61'
);

CREATE VIRTUAL TABLE IF NOT EXISTS fts_session_notes USING fts5(
  chat_id UNINDEXED,
  content,
  tokenize = 'porter unicode61'
);

CREATE VIRTUAL TABLE IF NOT EXISTS fts_graph_nodes USING fts5(
  node_id UNINDEXED,
  label,
  summary,
  tokenize = 'porter unicode61'
);
```

**FTS5 Synchronization Triggers:** Keep `fts_chats`, `fts_messages`, `fts_session_notes`, and `fts_graph_nodes` automatically synchronized on `AFTER INSERT`, `AFTER UPDATE`, and `AFTER DELETE` triggers on `chats`, `messages`, `session_notes`, and `graph_nodes` (using explicit `DELETE FROM fts_* WHERE ...` + `INSERT INTO fts_* ...` inside triggers so external-content rowid drift is impossible).

### 3.3 1-to-1 Mapping to `src/core/ports.ts`

| Port (`src/core/ports.ts`) | SQLite Adapter File | Key Invariants Preserved |
| :--- | :--- | :--- |
| `ChatStore` | `src/store/sqlite/chats.ts` | Preserves **Silence Law** (`emit("chats-changed", {})` ONLY on `createChat`, `renameChat`, `deleteChat`). Preserves `observeChatWrites()` hook (used by `src/server/record-extraction.ts` so live graph extraction still fires after `saveMessages`). `saveMessages` runs inside a single `BEGIN IMMEDIATE ... COMMIT` transaction, diffing/replacing `messages` rows for `branch_id = 'main'` while populating `text_content` for FTS5. `deleteChat` relies on `ON DELETE CASCADE` for messages, snapshots, usage, notes, and jobs. |
| `SessionNotesStore` | `src/store/sqlite/session-notes.ts` | Atomic optimistic concurrency: `UPDATE session_notes SET content = ?, revision = revision + 1, updated_at = ? WHERE chat_id = ? AND revision = ?`. |
| `GraphStore` | `src/store/sqlite/graph.ts` | `readNodes`/`readChains`/`readCheckpoints` order by `rowid_seq ASC`. `rewriteLedgers()` runs in one transaction (`DELETE` + bulk `INSERT` for each provided ledger) — crash-safe atomic replacement without temp files. `writePositions()` replaces `graph_positions` in one transaction. |
| `CoverageLedger` | `src/store/sqlite/coverage.ts` | `read()` orders by `rowid_seq ASC`; `append()` inserts; `rewrite()` replaces inside one transaction. |
| `SourceOrganizationStore` | `src/store/sqlite/kv.ts` | Backed by `kv_documents` (`key = 'source_organization'`). |
| `JobStore` | `src/store/sqlite/jobs.ts` | Preserves `emit("jobs-changed", { chatId })` on `createJob` and `updateJob`. `findJobByToolCallId` uses `UNIQUE (chat_id, tool_call_id)` index (O(1) instead of `readdirSync`). |
| `SettingsStore` | `src/store/sqlite/kv.ts` | Backed by `kv_documents` (`key = 'user_settings'`), preserving lazy schema migration on read. |
| `ThemeStore` | `src/store/sqlite/themes.ts` | Backed by `themes` table, sorted by `id ASC`. |
| `PromptOverrideStore` | `src/store/sqlite/prompt-overrides.ts` | Backed by `prompt_overrides` table, sorted by `segment_path ASC`. |
| `AuthStore` | `src/store/auth.ts` (**UNCHANGED**) | Stays on `auth.json` (mode `0600`, human-editable, separate from SQLite). |
| `RenderSettings` | `src/store/sqlite/kv.ts` | Backed by `kv_documents` (`key = 'graph_render_settings'`), replacing `src/store/render-settings.ts`. |

### 3.4 Replacing Ephemeral `src/server/session-query/` & Upgrading Search
- **Delete:** `src/server/session-query/` (`evidence.ts`, `grep.cjs`, `runtime.ts`, `sqlite.cjs`, `worker.cjs`) — no more spawning a child Node process to build an in-memory SQLite DB per search!
- **Modify `src/server/search.ts` & `app/api/search/route.ts`:** Query `fts_chats`, `fts_messages`, `fts_session_notes`, and `fts_graph_nodes` directly with `bm25()` ranking and `snippet()` highlights in <5ms.
- **Delete old FS adapters** (after migration script & tests pass): `src/store/atomic-write.ts` (keep only if `auth.ts` uses it!), `src/store/chats.ts`, `src/store/graph.ts`, `src/store/coverage.ts`, `src/store/jobs.ts`, `src/store/jsonl.ts`, `src/store/graph-format.ts`, `src/store/settings.ts`, `src/store/themes.ts`, `src/store/prompt-overrides.ts`, `src/store/render-settings.ts`, `src/store/source-organization.ts`, `src/store/session-notes.ts`.
- **Update `src/server/stores.ts`**: Wire the new `src/store/sqlite/*` adapters as the single composition root.

### 3.5 Idempotent One-Time Migration CLI (`scripts/migrate-json-to-sqlite.ts`)
- Usage: `node scripts/migrate-json-to-sqlite.ts [--data-dir /path/to/data] [--dry-run]`
- Reads existing `chats/*.json`, `jobs/*.json`, `graph/{nodes,chains,sessions,coverage}.jsonl`, `graph/{sources,source-organization,positions,render-settings}.json`, `settings.json`, `themes/*.json`, and `prompts/**/*` (ignoring `auth.json`).
- Runs inside a single SQLite transaction with `INSERT OR IGNORE` / `INSERT OR REPLACE` so re-running is 100% idempotent.
- Prints a summary table (counts migrated per entity) and leaves original JSON files untouched as a backup until the user chooses to archive/delete them.

### 3.6 Phase 3 Verification Gate
- `npm run typecheck` passes.
- `npm test` passes — including a dedicated `tests/sqlite-stores.test.ts` suite testing:
  - Every `ports.ts` contract against `:memory:` and temp-file WAL DBs.
  - `observeChatWrites` firing for graph extraction.
  - `ON DELETE CASCADE` cleaning up messages, notes, snapshots, usage, and jobs on `deleteChat`.
  - FTS5 search matching across chat titles, messages, session notes, and graph nodes (and disappearing after delete).
  - `scripts/migrate-json-to-sqlite.ts` idempotency on a fixture `data/` directory.
- Live smoke test: create chat, teach turn, graph extraction auto-runs and populates `graph_nodes`/`graph_chains`/`graph_coverage`, edit session notes, search via `GET /api/search?q=...`, restart server, verify full persistence.

---

## Phase 4 — Vite + React SPA (`wouter`) + Node 26/Hono Server & Final Cleanup

**Objective:** Remove Next.js 16 completely, serve all API + SSE routes from a lightweight Node 26 + Hono server (`src/server/app.ts`), serve the 4-route React 19 SPA from Vite (`client/`), replace `motion` with CSS, and prune `package.json`.

### 4.1 Exact Hono Server Architecture (`src/server/http/`)

Create `src/server/http/app.ts` and `src/server/http/entry.ts` (using `hono` + `@hono/node-server`):

1. **Security Middleware (replaces `proxy.ts`):**
   ```ts
   app.use("/api/*", async (c, next) => {
     const refusal = apiRequestRefusal(c.req.raw);
     if (refusal) {
       return c.json({ error: refusal }, 403, { "Cache-Control": "no-store" });
     }
     await next();
   });
   ```
2. **Complete Surviving API Route Map** (reusing existing Web `Request` → `Response` handlers directly; only removing `next/server` imports if any):

   | Hono Route | Methods | Source Handler | Notes |
   | :--- | :--- | :--- | :--- |
   | `/api/chat` | `POST` | `chat/route.ts` | Streams Pi SSE response (`Response` with `ReadableStream` + `Content-Type: text/event-stream`, `Cache-Control: no-cache`, `X-Accel-Buffering: no`) |
   | `/api/chats` | `GET`, `POST` | `chats/route.ts` | List/create sessions |
   | `/api/chats/:id` | `GET`, `PATCH`, `DELETE` | `chats/[id]/route.ts` | Read/rename/delete session |
   | `/api/chats/:id/stream` | `GET` | `chats/[id]/stream/route.ts` | Reattach live turn SSE stream |
   | `/api/chats/:id/steer` | `POST` | `chats/[id]/steer/route.ts` | Steer active turn |
   | `/api/chats/:id/dismiss` | `POST` | `chats/[id]/dismiss/route.ts` | Dismiss pending question |
   | `/api/chats/:id/settings` | `PUT` | `chats/[id]/settings/route.ts` | Per-chat model/thinking settings |
   | `/api/chats/:id/markdown` | `GET` | `chats/[id]/markdown/route.ts` | Export transcript Markdown |
   | `/api/chats/:id/artifact-ui` | `POST` | `chats/[id]/artifact-ui/route.ts` | Artifact UI state |
   | `/api/chats/:id/images/:snapshotId` | `GET` | `chats/[id]/images/[snapshotId]/route.ts` | Serve image snapshot |
   | `/api/chats/:id/notes` | `GET`, `PUT` | `chats/[id]/notes/route.ts` | Inlined Session Notes (Phase 2) |
   | `/api/coding-questions/run` | `POST` | `coding-questions/run/route.ts` | Inlined Coding Questions runner (Phase 2) |
   | `/api/attachments` | `POST` | `attachments/route.ts` | Hybrid local file upload (Phase 1) |
   | `/api/events` | `GET` | `events/route.ts` | Global SSE event bus (`chats-changed`, `jobs-changed`, `graph-changed`, etc.) |
   | `/api/activity` | `GET` | `activity/route.ts` | Active turns/jobs |
   | `/api/activity/abort` | `POST` | `activity/abort/route.ts` | Abort active turn/job |
   | `/api/jobs` | `GET` | `jobs/route.ts` | List jobs for chat |
   | `/api/search` | `GET` | `search/route.ts` | Unified SQLite FTS5 search |
   | `/api/graph` | `GET` | `graph/route.ts` | Full graph snapshot |
   | `/api/graph/status` | `GET`, `POST` | `graph/status/route.ts` | Extraction status & manual trigger |
   | `/api/graph/costs` | `GET` | `graph/costs/route.ts` | Extraction spend |
   | `/api/graph/import` | `POST` | `graph/import/route.ts` | Import notes into graph |
   | `/api/graph/nodes/:id` | `GET`, `PATCH`, `DELETE` | `graph/nodes/[id]/route.ts` | Node CRUD |
   | `/api/graph/positions` | `PUT` | `graph/positions/route.ts` | Persist settled positions |
   | `/api/graph/render-settings` | `GET`, `PUT` | `graph/render-settings/route.ts` | Graph display settings |
   | `/api/graph/sources` | `GET`, `DELETE` | `graph/sources/route.ts` | Imported sources |
   | `/api/graph/sources/folders/:id` | `PATCH`, `DELETE` | `graph/sources/folders/[id]/route.ts` | Source folders |
   | `/api/models` | `GET` | `models/route.ts` | Available model catalog |
   | `/api/keys` | `GET` | `keys/route.ts` | Configured provider key status |
   | `/api/keys/:id` | `PUT`, `DELETE` | `keys/[id]/route.ts` | Set/delete key in `auth.json` |
   | `/api/antigravity` | `GET`, `POST` | `antigravity/route.ts` | Antigravity ACP status/config |
   | `/api/custom-provider` | `GET`, `POST`, `DELETE` | `custom-provider/route.ts` | Custom OpenAI-compatible provider |
   | `/api/stt/token` | `POST` | `stt/token/route.ts` | Deepgram temporary token |
   | `/api/stt/custom-key` | `GET`, `PUT`, `DELETE` | `stt/custom-key/route.ts` | Deepgram custom key |
   | `/api/stt/transcribe/:engine` | `POST` | `stt/transcribe/[engine]/route.ts` | Deepgram batch transcription |
   | `/api/settings` | `GET`, `PUT` | `settings/route.ts` | Read/write UserSettings |
   | `/api/settings/:section` | `PUT` | `settings/[section]/route.ts` | Per-section settings update |
   | `/api/settings/prompts` | `GET` | `settings/prompts/route.ts` | List prompt segments & overrides |
   | `/api/settings/prompts/*` | `GET`, `PUT`, `DELETE` | `settings/prompts/[...segment]/route.ts` | Read/write/delete prompt override |
   | `/api/themes` | `GET`, `POST` | `themes/route.ts` | List/import custom themes |
   | `/api/themes/boot` | `GET` | *(new)* | Returns `readThemeBoot()` JSON for client boot |
   | `/api/themes/:id` | `GET`, `DELETE` | `themes/[id]/route.ts` | Read/delete custom theme |

3. **Zero-FOUC Theme Boot & Production Static Serving:**
   - In production (`npm run start`), Hono serves `dist/client/assets/*` via `@hono/node-server/serve-static`, and for all non-`/api/*` SPA routes (`*`), injects `readThemeBoot()` (`class="${theme.mode}"`, inline CSS vars, and `window.__LH_THEME_BOOT__`) into `dist/client/index.html` before sending.
   - In dev (`npm run dev`), Vite's `transformIndexHtml` plugin (or `/api/themes/boot`) applies the theme immediately.
4. **SSE Streaming Integrity:**
   - `@hono/node-server` streams native Web `ReadableStream` `Response` objects with zero buffering; set `Cache-Control: no-cache, no-transform` and `Connection: keep-alive` on `/api/chat`, `/api/chats/:id/stream`, and `/api/events`. Ensure `c.req.raw.signal` propagates client disconnects into Pi/SSE abort controllers.

### 4.2 Exact Vite + React SPA Architecture (`index.html`, `client/`, `vite.config.ts`)

1. **Fonts (replaces `next/font/google` in `app/layout.tsx`):**
   - Load `JetBrains Mono` and `Source Sans 3` via self-hosted `@fontsource-variable/jetbrains-mono` + `@fontsource-variable/source-sans-3` (or local `public/fonts/` WOFF2 files matching existing CMU Serif `lh-cmu`), defining `--font-jetbrains` and `--font-sans3` in `client/globals.css`.
2. **SPA Entry & Routing (`client/main.tsx`, `client/App.tsx`):**
   - Wrap `<AppShell>` in `ServerEventsProvider` → `AppearanceProvider` → `SidebarProvider` → `ActivityProvider`.
   - 4 `wouter` routes:
     - `/` → `Home` (`components/home.tsx`)
     - `/chat/new` → `NewSession` (`components/new-session.tsx`)
     - `/chat/:id` → `ChatPage` (fetches `/api/chats/:id`, renders `components/chat.tsx` or clean 404 state)
     - `/settings` → redirects to `/` with Settings dialog open (matching `app/settings/page.tsx`)
3. **Replace all 11 `next/*` component imports:**
   - `next/navigation` (`useRouter`, `usePathname`, `useSearchParams`, `notFound`, `redirect`) → `wouter` (`useLocation`, `useSearch`, `<Redirect />`) in:
     - `components/chat.tsx`, `components/graph-view.tsx`, `components/home.tsx`, `components/keyboard-shortcuts.tsx`, `components/new-session.tsx`, `components/sidebar.tsx`.
   - `next/link` → `Link` from `wouter`.
4. **Replace `motion` in `components/ai-elements/shimmer.tsx`:**
   - Replace `motion.span` animated background-position with a 10-line pure CSS `@keyframes lh-shimmer` class in `globals.css`.
5. **Delete Next.js files:**
   - `app/` (entire directory once API handlers move to `src/server/routes/` and `globals.css` moves to `client/globals.css`)
   - `proxy.ts`, `next.config.ts`, `next-env.d.ts`, `scripts/build-next.mjs`, `.next/`
6. **Dev & Prod Scripts (`package.json`):**
   - `"dev"`: runs Hono API server on `localhost:3001` (`node --watch src/server/http/entry.ts`) alongside Vite dev server on `localhost:3000` (with `server.proxy["/api"] = { target: "http://127.0.0.1:3001", ws: true }`) via a tiny 25-line `scripts/dev.mjs` child-process launcher (no `concurrently` dep needed!).
   - `"build"`: `vite build` (outputs `dist/client/`) + optional `tsc --noEmit` check (Node 26 runs `src/server/http/entry.ts` directly with native type stripping, or via `tsx`).
   - `"start"`: `NODE_ENV=production node src/server/http/entry.ts` (serves both `/api/*` and `dist/client/` on `http://localhost:3000`).
   - `"test"`: `NODE_ENV=test tsx --test tests/*.test.ts tests/*.test.tsx`
   - `"typecheck"`: `node --max-old-space-size=4096 node_modules/typescript/bin/tsc --noEmit`

### 4.3 Explicit `package.json` Dependency Diff

#### Removals
- **Dependencies removed (14):**
  - `next`
  - `next-themes`
  - `electron-updater`
  - `sherpa-onnx-node`
  - `jose`
  - `motion`
  - `@rive-app/react-webgl2`
  - `@xyflow/react`
  - `media-chrome`
  - `embla-carousel-react`
  - `tokenlens`
  - `undici` *(only if unused after removing Next/OAuth — verify via grep before dropping)*
- **DevDependencies removed (5):**
  - `electron`
  - `electron-builder`
  - `concurrently`
  - `@next/eslint-plugin-next`
  - `@tailwindcss/postcss` *(replaced by `@tailwindcss/vite`)*

#### Additions
- **Dependencies added (3):**
  - `hono`
  - `@hono/node-server`
  - `wouter`
- **DevDependencies added (3):**
  - `vite`
  - `@vitejs/plugin-react`
  - `@tailwindcss/vite`

*(Kept intentionally: `@earendil-works/pi-agent-core`, `@earendil-works/pi-ai`, `@modelcontextprotocol/sdk` [for Antigravity ACP], `@resvg/resvg-js`, `@silvia-odwyer/photon-node`, `pdfjs-dist` + `@napi-rs/canvas`, `puppeteer-core`, `shiki`, `pele`, `temml`, `katex`, `streamdown`, `@streamdown/*`, `dagre-d3-es`, `d3-force`, `d3-selection`, `d3-shape`, `d3-zoom`, `radix-ui`, `@radix-ui/*`, `lucide-react`, `cmdk`, `typebox`, `zod`, `nanoid`, `linkedom`, `@mozilla/readability`, `turndown`, `use-stick-to-bottom`.)*

### 4.4 Phase 4 Verification Gate (Final Sign-Off)
1. **Static checks:** `npm run typecheck`, `npm run lint`, `npm test` all pass with 0 errors.
2. **Build & single-process prod boot:** `npm run build && npm run start` boots in <1s on `http://localhost:3000` with zero FOUC on custom themes.
3. **End-to-end live smoke checklist:**
   - **Core loop:** New teach session → probe → `plan_init` → teach → `quiz` / `explain` → SSE streaming + abort + reload reattach.
   - **Providers:** API key turn + Antigravity ACP turn + Custom OpenAI-compatible endpoint.
   - **Inlined features:** `coding_question` local test execution + `session-notes` right-panel edit & reload persistence.
   - **Workers & hybrid attachments:** Drop a local PDF & image → uploads to `data/attachments/` → `show_image`, `pdf`, `visual` (SVG → PNG via `resvg`), and `demo` (HTML verified in `/usr/bin/chromium`) all complete and render.
   - **Knowledge Graph & FTS5:** Automatic extraction runs after a session turn, graph canvas renders & saves positions, `GET /api/search` returns ranked hits across chats, messages, session notes, and graph nodes.
   - **Dictation:** Deepgram token + live recording works.
   - **Zero leftovers:** `grep` confirms zero `next/`, `window.lh`, `electron`, `plugin-host`, `sherpa-onnx`, `claude-code`, or `side-chat` imports remain.
