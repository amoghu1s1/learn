# Phase 5 — Modular Vertical-Slice Architecture Plan (Revised)

> **Goal:** Make `learn` effortless to extend directly in code — adding a new full-stack feature means creating **one folder** under `src/features/<name>/` plus **1-line registrations**, with zero plugin runtime, zero streaming re-render traps, and strict client/server import guardrails.

---

## Architecture Overview

| Pillar | What Changes | Guardrail / Invariant |
| :--- | :--- | :--- |
| **1. Vertical-Slice Feature Folders** | Colocate `coding-questions` and `session-notes` completely under `src/features/<name>/` (`contract.ts`, `store.ts`, `routes.ts`, `tool.ts`, `index.ts`, `ui/`). | **Hard ESLint boundary:** `src/features/*/ui/**` is blocked via `no-restricted-imports` from importing `../store*`, `../routes*`, `../runner*`, `../tool*`, `../index*`, or `node:*`. |
| **2. Split Static Registries (Rule of 2)** | Separate `src/features/server-types.ts` + `server-registry.ts` from `src/features/client-types.ts` + `client-registry.ts`. | **Rule of 2:** Only add a hook to `ServerFeature` / `ClientFeature` when 2+ features use it (preventing a slow rebuild of `plugin-host.ts`). Built-in tools stay in a plain `tool-renderers.ts` map, not wrapped as features. |
| **3. Hono Sub-Apps Per Domain & Feature** | Replace the 43 flat route imports in [src/server/http/app.ts](file:///home/amogh/learnharness-strip/src/server/http/app.ts) with feature sub-apps (`app.route(...)`) + 7 domain routers (`chats`, `graph`, `settings`, `models`, `stt`, `themes`, `system`). | Shrinks `app.ts` from 344 lines to ~80 lines; adding a feature's API never touches the central router. |
| **4. `PRAGMA user_version` SQLite Migrations** | Upgrade [src/store/sqlite/schema.ts](file:///home/amogh/learnharness-strip/src/store/sqlite/schema.ts) to an ordered `MIGRATIONS` array keyed on `PRAGMA user_version`. | Check `sqlite_master` before querying `schema_migrations` on fresh DBs, and assert `Number.isInteger(m.version) && m.version > 0` before interpolating `PRAGMA user_version = ${m.version}`. |
| **5. Complete All 3 UI Registries** | Unify `right-panel-tabs.ts` (`plan` and `notes` share `{ id, label, shortcut?, Component }`), keep `question-renderers.ts`, and add `tool-renderers.ts` (`Record<string, ComponentType<ToolPartProps>>`) for built-in + feature inline tool cards. | Adding a transcript tool card, right-panel tab, or text-selection action never touches `chat.tsx`. |
| **6. Decompose `chat.tsx` with Split Contexts** | Split [components/chat.tsx](file:///home/amogh/learnharness-strip/components/chat.tsx) into `ChatActionsContext` (stable) + per-slice state hooks (`useChatMessages`, `useChatStatus`, `useChatJobs`, `useChatTree`, `useRightPanel`), plus `ChatTranscript`, `ChatComposer`, `DockOverlay`, and `RightPanelHost`. | **No streaming re-render trap:** Only `ChatTranscript` subscribes to `messages`. Typing in `SessionNotesPanel` or `ChatComposer` while tokens stream triggers **0** extra re-renders. No speculative `activeBranchId` prop (YAGNI). |
| **7. Client API Helper & Bundle Hygiene** | Add `client/api.ts` (`apiFetch<T>` + `useServerEvent`), eliminate the `node:crypto` Vite warning in `src/core/coverage.ts`, and add `docs/adding-a-feature.md`. | `npm run build` exits 0 with zero Node-externalization warnings. |

---

## Target Vertical-Slice Layout

```text
src/features/
  server-types.ts               # ServerFeature interface (Node-only: hono, pi-agent-core)
  client-types.ts               # ClientFeature interface (100% browser-safe React types)
  server-registry.ts            # SERVER_FEATURES = [codingQuestionsServer, sessionNotesServer]
  client-registry.ts            # CLIENT_FEATURES = [codingQuestionsClient, sessionNotesClient]

  coding-questions/
    contract.ts                 # browser-safe types & TypeBox schemas
    test-result.ts              # browser-safe result parser
    runner.ts                   # Node-only local test runner
    tool.ts                     # Pi AgentTool + prompt instructions
    routes.ts                   # Hono sub-app mounted at /api/coding-questions
    index.ts                    # exports codingQuestionsServer: ServerFeature
    ui/
      index.ts                  # exports codingQuestionsClient: ClientFeature
      CodingQuestionDock.tsx, CodingQuestionAnswered.tsx,
      CodingProblemDock.tsx, CodingProblemSubmitted.tsx,
      editor.ts, diagnostics.ts, disclosure.ts, question-view.ts,
      result-view.ts, solution-view.ts, coding-questions.css

  session-notes/
    contract.ts                 # browser-safe NoteSnapshot / SaveResult / SessionNotesStore types
    store.ts                    # SQLite queries (moved from src/store/sqlite/session-notes.ts)
    routes.ts                   # Hono sub-app mounted at /api/chats/:id/notes
    index.ts                    # exports sessionNotesServer: ServerFeature
    ui/
      index.ts                  # exports sessionNotesClient: ClientFeature
      SessionNotesPanel.tsx, documents.ts, editor.ts, highlighting.ts,
      markdown.ts, storage.ts, session-notes.css
```

### Split Chat Contexts (`components/chat/ChatSessionContext.tsx`)

To guarantee streaming tokens never stutter `SessionNotesPanel`, `PlanPanelTab`, `ChatComposer`, or `DockOverlay`:

```ts
// 1. Referentially stable actions + immutable identity (almost never re-renders)
export interface ChatActionsContextValue {
  readonly chatId: string;
  readonly kind: "teach" | "practice";
  sendMessage: (text: string) => Promise<void>;
  addToolOutput: (toolCallId: string, output: unknown) => Promise<void>;
  dismissQuestion: (toolCallId: string) => Promise<void>;
  steer: (text: string) => Promise<void>;
  openRightTab: (tab: RightPanelTabId, opts?: { focus?: boolean }) => void;
  closeRightPanel: () => void;
}

// 2. Per-slice external-store hooks (backed by useSyncExternalStore over a tiny ChatStoreRef)
export function useChatActions(): ChatActionsContextValue;
export function useChatMessages(): readonly UIMessage[];        // ONLY ChatTranscript subscribes
export function useChatStatus(): ChatTurnStatus;                // "idle" | "streaming" | "compacting" | "error"
export function useChatJobs(): readonly DispatchJobStatus[];
export function useChatTree(): PlanTree | null;                 // ONLY PlanPanelTab subscribes
export function useRightPanel(): { activeTab: RightPanelTabId | null; focusKey: number };
```

---

## Execution Plan (Strictly Disjoint Waves)

### Pre-Step (Direct, ~2 min) — Shared Contracts, Stubs & ESLint Guardrail
Before fanning out any parallel workers, land these 5 tiny files so all downstream workers compile independently:
1. `src/features/server-types.ts` — `ServerFeature` interface (minimal, Rule of 2).
2. `src/features/client-types.ts` — `ClientFeature` interface (minimal, browser-safe).
3. `src/features/server-registry.ts` — stub `export const SERVER_FEATURES: readonly ServerFeature[] = [];`.
4. `src/features/client-registry.ts` — stub `export const CLIENT_FEATURES: readonly ClientFeature[] = [];`.
5. `eslint.config.mjs` — add `no-restricted-imports` rule for `src/features/*/ui/**` blocking `../store*`, `../routes*`, `../runner*`, `../tool*`, `../index*`, and `node:*`.

---

### Wave 5A — Parallel Backend Modularization (2 Truly Disjoint Helium Workers)

#### Worker 5A-1 (`antigravity`, `thought_level: medium`): SQLite Migrations + Feature Server Slices
- **Files owned:** `src/store/sqlite/schema.ts`, `tests/sqlite-migrations.test.ts`, `src/features/coding-questions/{routes.ts,index.ts}`, `src/features/session-notes/{routes.ts,store.ts,index.ts}`, `src/features/server-registry.ts`, `src/agent/tools.ts`, `src/server/chat-deletion.ts`.
- **Work:**
  1. Implement `MIGRATIONS` array + `PRAGMA user_version` loop in `schema.ts`:
     - First check `SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'` before querying `schema_migrations` on `user_version === 0` (safe on both brand-new DBs and existing Phase 3 DBs).
     - Validate `if (!Number.isInteger(m.version) || m.version <= 0) throw new Error(...)` before executing `PRAGMA user_version = ${m.version}`.
  2. Write `tests/sqlite-migrations.test.ts` testing fresh DB boot, Phase 3 upgrade (`user_version = 0` + existing `schema_migrations`), and synthetic v2 migration preserving v1 rows.
  3. Create `routes.ts` Hono sub-apps for `coding-questions` and `session-notes`, export `codingQuestionsServer` / `sessionNotesServer`, populate `src/features/server-registry.ts`, and wire `SERVER_FEATURES` into `src/agent/tools.ts` and `src/server/chat-deletion.ts`.
- **Does NOT touch:** `src/server/http/*`, `src/server/routes/*`, `src/core/coverage.ts`.

#### Worker 5A-2 (`antigravity_antigravity_2`, `thought_level: medium`): Hono Domain Sub-Apps + Bundle Hygiene
- **Files owned:** `src/server/http/routes/{chats,graph,settings,models,stt,themes,system}.ts`, `src/server/http/app.ts`, `src/core/coverage.ts` (and any browser-safe hash helper).
- **Work:**
  1. Group the core API routes into 7 clean Hono sub-apps under `src/server/http/routes/`.
  2. Slim [src/server/http/app.ts](file:///home/amogh/learnharness-strip/src/server/http/app.ts) to ~80 lines: mount the 7 core domain sub-apps + `for (const feature of SERVER_FEATURES) feature.mountRoutes?.(app)` (compiles cleanly against Pre-Step's `server-registry.ts`!).
  3. Eliminate the `node:crypto` Vite browser warning in `src/core/coverage.ts` (move Node crypto hashing to server-only or pure portable helper) and verify `npx vite build` has **0** Node-externalization warnings.
- **Does NOT touch:** `src/features/*`, `src/store/sqlite/*`, or delete `src/server/routes/coding-questions/` / `notes/` yet (Wave 5C cleans those up after both land).

---

### Wave 5B — Sequential UI Colocation → `chat.tsx` Decomposition (No Race Conditions)

#### Worker 5B-1 (`antigravity`, `thought_level: medium`): Colocate Feature UIs + Complete All 3 UI Registries + `client/api.ts`
1. Move `components/coding-questions/*` → `src/features/coding-questions/ui/*` and `components/session-notes/*` → `src/features/session-notes/ui/*` (zero server imports; passes the new ESLint rule).
2. Populate `src/features/client-registry.ts` and unify:
   - `components/registries/right-panel-tabs.ts` — `plan` and `notes` share the exact `{ id, label, shortcut?, Component }` shape.
   - `components/registries/question-renderers.ts` — populated from `CLIENT_FEATURES`.
   - `components/registries/tool-renderers.ts` — plain `Record<string, ComponentType<ToolPartProps>>` map for built-in tools (`demo`, `visual`, `pdf`, `research`, `show_image`, `plan_init`, `read`/`ls`/`find`/`grep`) merged with any feature `toolRenderers`.
3. Add `client/api.ts` (`apiFetch<T>` + `useServerEvent`).
4. Run `npm run typecheck` and `npm run lint` to confirm 0 errors and ESLint boundary compliance before 5B-2 begins.

#### Worker 5B-2 (`antigravity_antigravity_2`, `thought_level: medium`): Decompose `components/chat.tsx` + Split Contexts
1. Create `components/chat/`:
   - `ChatSessionContext.tsx` — `ChatActionsContext` (stable) + `useSyncExternalStore` slice hooks (`useChatMessages`, `useChatStatus`, `useChatJobs`, `useChatTree`, `useRightPanel`).
   - `ChatTranscript.tsx` — only component subscribed to `useChatMessages()`; delegates to `tool-renderers.ts`, `question-renderers.ts`, and `ALL_SELECTION_ACTIONS`.
   - `ChatComposer.tsx` — consumes `useChatActions()` + `useChatStatus()` (never re-renders on streamed tokens).
   - `DockOverlay.tsx` — pending question / coding question / practice problem dock via `question-renderers.ts`.
   - `RightPanelHost.tsx` & `PlanPanelTab.tsx` — renders any tab from `right-panel-tabs.ts` uniformly (`PlanPanelTab` subscribes only to `useChatTree()`, `SessionNotesPanel` subscribes only to `useChatActions()`).
2. Slim `components/chat.tsx` to <300 lines (preserving `ChatFromSeed` and existing exports).

---

### Wave 5C — Final Cleanup, UI Verification Test & Recipe Doc (1 Helium Worker)
1. Remove now-redundant `src/server/routes/coding-questions/`, `src/server/routes/chats/[id]/notes/`, `components/coding-questions/`, `components/session-notes/` (updating any remaining test imports).
2. Add **`tests/chat-decomposition.test.tsx`** — real React component test covering:
   - Opening a chat and streaming/rendering a message in `ChatTranscript`
   - Asserting `SessionNotesPanel` / `RightPanelHost` render count does **not** increment when streamed message chunks arrive (verifying the split-context fix!)
   - Answering a question in `DockOverlay`
   - Switching between `Plan` and `Notes` tabs in `RightPanelHost`
   - Triggering `"Add to Notes"` from a text selection action
3. Create [docs/adding-a-feature.md](file:///home/amogh/learnharness-strip/docs/adding-a-feature.md) (1-page vertical-slice template).
4. **Final Verification Gate (ALL MUST PASS):**
   - `npm run typecheck` → exit `0`
   - `npm run lint` → exit `0` (verifying `src/features/*/ui/**` import boundary)
   - `LH_DATA_DIR=$(mktemp -d) npm test` → exit `0` (0 failures, including `tests/sqlite-migrations.test.ts`, `tests/hono-server.test.ts`, and `tests/chat-decomposition.test.tsx`)
   - `npm run build` → exit `0` with **0** Node-externalization warnings
   - Live prod smoke (`PORT=3099 npm run start`) → `/`, `/api/boot`, `/api/models`, `/api/coding-questions/run` (400 validation), `/api/fts-search?q=test`
   - Structural check: `components/chat.tsx` < 300 lines, `src/server/http/app.ts` < 120 lines.
