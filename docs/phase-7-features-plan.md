# Phase 7: Executable Feature & Deep-Integration Plan

> **Target repo:** `/home/amogh/learnharness-strip` (Learn — Vite + React 19 SPA, Node 26/Hono, SQLite WAL + FTS5, vertical-slice features, Twig WCAG AA design system)
> **Reference source:** `/home/amogh/Documents/twiglatest` (Twig `v0.10.1` — Practice v2, Readings, Mistakes prompts/tools, `plugins/learning-path/`, `command-palette.tsx`)
> **Execution agents:** Antigravity Helium (`antigravity` & `antigravity_antigravity_2`, `model: "gemini-helium"`, `thought_level: "medium"`) with strictly disjoint parallel waves.

---

## Locked Design Decisions

1. **In-scope pillars (in dependency order):**
   - **7A:** Practice v2 (core mode upgrade)
   - **7B:** Unified Mistakes (`src/features/mistakes/`)
   - **7C:** Readings + Passage Discuss (`src/features/readings/`)
   - **7D:** Learning Paths (`src/features/learning-path/`) + one-time CLI importer (`scripts/import-legacy-features.ts`)
   - **7E:** Unified `Cmd+K` Command Palette (cross-feature FTS5) + One-Click Study Sheet Export
   - *(Deferred: FSRS-6 Spaced Review)*
2. **Prompt strategy:**
   - Keep the newly imported Google Drive prompts in `src/agent/prompts/` intact; **surgically merge** Practice v2's 4-dial & multi-format mechanics into `src/agent/prompts/practice/{00-base,10-doctrine}.md` without overwriting the rewritten Drive prose.
   - For the new features (**Mistakes**, **Readings**, **Learning Paths**), port Twig's new-style prompts from `/home/amogh/Documents/twiglatest`.
3. **Mistakes Teach bar & legacy import:**
   - **Strict Teach bar:** `propose_mistake` is allowed only on post-teaching graded checks (`quiz`/`explain`), never on `probe` or untaught `predict` turns.
   - **One-time CLI importer:** Ship `scripts/import-legacy-features.ts` (idempotent, dry-run supported) to import existing Twig / Mistracker / Learning Path JSON files into SQLite without touching live runtime startup.
4. **Doctrine Fence (non-negotiable invariant):**
   - **Evidence** (updates mastery/rungs/retest queues/Knowledge Graph): Teach `quiz`/`explain` answers, Practice v2 `conclude` outcomes, learner-confirmed (`saved`) Mistakes.
   - **Non-Evidence** (never inflates mastery or writes to Knowledge Graph): Readings, Reading Discuss (soft signal only), Session Notes, unconfirmed `propose_mistake` drafts.
   - **Context discipline:** All cross-feature agent tools (`list_mistakes`, `get_node_brief`, `get_path_health`) are strictly bounded/two-stage (`summary` → `ids`).
5. **Architecture guardrails (enforced on every wave):**
   - Zero Next.js (`next/*`), zero Electron (`window.lh`, `.lh-drag`), zero `lucide-react` (use `@/components/icons`), zero plugin runtime (`plugin-host`, `pluginProblem`).
   - ESLint client/server boundary: `src/features/*/ui/**` never imports `../store*`, `../routes*`, `../tool*`, `../index*`, or `node:*`.
   - Streaming performance: `ChatActionsContext` remains referentially stable; right-panel tabs and toolbars never subscribe to `useChatMessages()`.

---

## Shared Foundation: SQLite Migrations & Registry Seams

### SQLite Migration Schedule (`src/store/sqlite/schema.ts`)
Currently `SCHEMA_VERSION = 1` (`chats.kind` has `CHECK (kind IN ('teach', 'practice'))`).

| Version | Phase | Migration Summary |
| :---: | :---: | :--- |
| **v2** | 7A | Rebuild `chats` inside a transaction (`PRAGMA foreign_keys = OFF` → copy → swap → `PRAGMA foreign_keys = ON`) to add `practice_meta_json TEXT` **and** expand `kind CHECK (kind IN ('teach', 'practice', 'architect'))` once (avoids a second `chats` rebuild in 7D). |
| **v3** | 7B | Create `mistakes` (`chat_id REFERENCES chats(id) ON DELETE SET NULL`), `mistake_subjects`, `mistakes_fts` (FTS5) + insert/update/delete sync triggers + indexes on `(status, subject)`, `(path_node_id)`, `(chat_id)`. |
| **v4** | 7C | Create `readings` (`chat_id ON DELETE SET NULL`), `reading_discussions` (`reading_id ON DELETE CASCADE`), `readings_fts` (FTS5) + triggers + indexes on `(chat_id)`, `(path_node_id)`, `(kind)`. |
| **v5** | 7D | Create `learning_paths`, `learning_path_nodes` (`ON DELETE CASCADE`), `learning_path_chats` (`chat_id PK REFERENCES chats(id) ON DELETE CASCADE`), `learning_path_pivots`, `learning_path_artifacts`, `learning_path_nodes_fts` (FTS5) + triggers. |

### Rule-of-2 Registry Upgrades (Landed in Phase 7B Pre-Step)
Only 4 hooks added across `ServerFeature` and `ClientFeature`, each used by 3+ features:
- `src/features/server-types.ts`:
  - `chatTools?: (ctx: { chatId: string; kind: ChatKind; nodeExists: (id: string) => boolean; getMessages: () => readonly LhMessage[] }) => Record<string, AgentTool<any>>` *(used by Mistakes, Readings, Learning Paths)*
  - `chatPrompt?: (ctx: { chatId: string; kind: ChatKind }) => string | null` *(used by Learning Paths node briefs & Mistakes watchpoint hints)*
- `src/features/client-types.ts`:
  - `routes?: readonly { path: string; Component: ComponentType<any> }[]` *(used by `/mistakes`, `/readings`, `/readings/:id`, `/paths`, `/paths/:id`)*
  - `sidebarNavItems?: readonly { id: string; label: string; href: string; icon: SvgIcon; badgeCount?: () => number }[]` *(used by Mistakes, Readings, Learning Paths)*

---

## Phase 7A — Practice v2 (Core Mode Upgrade)

**Goal:** Upgrade Practice in-place with Twig's 4 dials (`coaching`, `depth`, `presentation`, `verifySolutions`), multi-format problem docks (`check`, `match`, free-form, coding), deterministic `foldPracticeLedger()` surviving compaction, and solution verifier subagent.

### Wave 7A-1 — Core Contracts, Ledger, Migration v2 & Server/Agent (`antigravity`)
- **Create / Update Core (`src/core/`):**
  - Port from `/home/amogh/Documents/twiglatest/src/core/`: `contracts/practice.ts`, `practice-formats.ts`, `practice-ledger.ts` (strip `pluginProblem` scan; keep deterministic `foldPracticeLedger(messages)` tracking `targets`, `topics`, `rungs R0–R5`, `retestQueue`, `missClass`, `voided`), `practice-problems.ts`, `practice-summary.ts`.
  - Export from `src/core/index.ts`.
- **SQLite Migration v2 (`src/store/sqlite/`):**
  - Add `MIGRATIONS` v2 in `src/store/sqlite/schema.ts`: add `practice_meta_json TEXT` to `chats` and widen `chats.kind` CHECK to `('teach', 'practice', 'architect')`.
  - Persist/read `practiceMeta` in `src/store/sqlite/chat-store.ts` (and `ChatRecord` in `src/core/types.ts`).
- **Agent & HTTP (`src/agent/`, `src/server/`):**
  - Port Twig's `src/agent/tools/practice.ts` and `src/agent/subagents/practice-verifier.ts` (wired to Learn's model resolver & SQLite store).
  - Add `PATCH /api/chats/:id/practice` in `src/server/http/routes/chats.ts` to update Practice v2 dials live.
  - **Prompts (surgical merge):** Merge Practice v2 dial + multi-format tool instructions into `src/agent/prompts/practice/00-base.md` and `10-doctrine.md` while preserving the newly imported Drive prose.
- **Tests:** Port Twig's practice ledger/contract tests + SQLite v2 migration test.

### Wave 7A-2 — Practice v2 Modular UI & Settings (`antigravity_antigravity_2`, after 7A-1)
- **Port UI (`components/`):**
  - Port from `/home/amogh/Documents/twiglatest/components/`: `practice-toolbar.tsx`, `practice-progress-strip.tsx`, `practice-dock.tsx`, `practice-dock-actions.tsx`, `practice-check-dock.tsx`, `practice-match-dock.tsx`, `practice-cards.tsx`, `practice-summary-card.tsx`, and `settings/practice-rows.tsx`.
  - Wire into `components/chat/DockOverlay.tsx`, `components/chat/ChatTranscript.tsx`, `components/chat/ChatHeaderBar.tsx`, and `components/settings/agent-section.tsx` (respecting `ChatActionsContext` split — zero extra streaming re-renders).
- **Verification Gate 7A:**
  - `node scripts/ui-check.mjs --strict` → 0 violations
  - `npm run typecheck && npm run lint && npm run build` → 0 errors
  - `LH_DATA_DIR=$(mktemp -d) npm test` → all passing

---

## Phase 7B — Unified Mistakes (`src/features/mistakes/`)

**Goal:** In-loop `propose_mistake` cards across Practice v2 and Teach (strict check-only bar), 7 repair-oriented causes (`Misconception`, `Mix-up`, `Never learned`, `Forgot`, `Didn't apply`, `Wrong steps`, `Better method`), first-person margin notes, two-stage `list_mistakes`, manual `"Log Mistake"` selection action, and `/mistakes` library with one-click `"Drill these mistakes"`.

### Pre-Step (Coordinator, ~5 min)
- Add `chatTools` / `chatPrompt` to `src/features/server-types.ts` and `routes` / `sidebarNavItems` to `src/features/client-types.ts`, wiring them into `src/server/chat-handler.ts`, `client/App.tsx`, and `components/sidebar.tsx`.

### Wave 7B-1 — SQLite Migration v3, Store, Tools, Routes & Prompts (`antigravity`)
- **Migration v3 (`src/store/sqlite/schema.ts`):**
  - `mistakes`: `id`, `status CHECK (status IN ('pending','saved','dismissed','deleted'))`, `source_kind CHECK (source_kind IN ('practice','teach','manual'))`, `chat_id REFERENCES chats(id) ON DELETE SET NULL`, `origin_tool_call_id`, `path_node_id`, `subject`, `concept`, `cause`, `why_happened`, `how_to_avoid`, `problem_statement`, `node_ids_json`, `topic`, `miss_class`, `rung`, `created_at`, `updated_at`.
  - `mistake_subjects`: `name TEXT PRIMARY KEY`, `icon TEXT`, `color TEXT`.
  - `mistakes_fts`: FTS5 virtual table indexing `subject, concept, cause, why_happened, how_to_avoid, problem_statement, topic` + triggers.
- **Feature server slice (`src/features/mistakes/`):**
  - `contract.ts`: TypeBox schemas & TS types (7 causes, statuses, filters, drill params).
  - `store.ts`: CRUD, subject rename/merge in one SQL transaction, 7-day undo (`status = 'deleted'` soft-delete purge), FTS5 search, two-stage query (`summary` vs `ids`).
  - `tool.ts`:
    - `propose_mistake`: auto-enriches from `foldPracticeLedger(getMessages())` in Practice; in Teach, enforces **strict bar** (rejects/no-ops if last graded turn was `probe` or `predict`; attaches active Plan `nodeId` on `quiz`/`explain` checks).
    - `list_mistakes`: two-stage bounded tool (`detail: "summary"` → `ids: [...]`).
  - `prompt.md`: Ported/adapted from Twig's new-style mistakes prompt (`twiglatest/src/agent/tools/mistakes.ts` & prompts).
  - `routes.ts`: Hono sub-app mounted at `/api/mistakes` (`GET /`, `POST /`, `PATCH /:id`, `DELETE /:id`, `POST /:id/restore`, `GET /subjects`, `PATCH /subjects/:name`).
  - `index.ts`: Register in `src/features/server-registry.ts`.

### Wave 7B-2 — Mistakes UI, Inline Cards & Selection Action (`antigravity_antigravity_2`, parallel with 7B-1 once `contract.ts` lands, or sequential)
- **Feature client slice (`src/features/mistakes/ui/`):**
  - `ProposeMistakeCard.tsx`: Inline transcript tool card (`toolRenderers["propose_mistake"]`) with in-place Markdown/LaTeX editing (`whyHappened` / `howToAvoid`), cause badge, **Save / Dismiss / Undo**.
  - `MistakesPage.tsx`: `/mistakes` library with subject sidebar, cause/status filters, FTS5 search, inline edit, subject rename/merge, and **"Drill these mistakes"** button → `/chat/new?kind=practice&mistakeIds=...` (pre-seeds Practice v2 session with selected mistakes).
  - `LogMistakeDialog.tsx`: Triggered by `"Log Mistake"` in `ALL_SELECTION_ACTIONS`.
  - `client.ts`: Export `ClientFeature` (`routes`, `sidebarNavItems`, `toolRenderers`, `selectionActions`) and register in `src/features/client-registry.ts`.
- **Verification Gate 7B:**
  - Unit tests: `tests/mistakes-store.test.ts` (v3 migration, `ON DELETE SET NULL` chat-delete survival, FTS5 search, strict Teach bar blocking `predict`/`probe`, `foldPracticeLedger` auto-enrichment).
  - `node scripts/ui-check.mjs --strict`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm test`.

---

## Phase 7C — Readings + Passage Discuss (`src/features/readings/`)

**Goal:** Port Twig's 5 reading kinds (`primer`, `overview`, `deep-dive`, `recap`, `node`), frozen `ReadingSnapshot`, consent-gated `suggest_reading` offer card, inline Passage Discuss, side-by-side `RightPanelHost` reader tab, `"Generate Deep Dive"` selection action, and `"Deep dive on this mistake"` bridge.

### Wave 7C-1 — SQLite Migration v4, Store, Subagents & Routes (`antigravity`)
- **Migration v4 (`src/store/sqlite/schema.ts`):**
  - `readings`: `id`, `kind CHECK (kind IN ('primer','overview','deep-dive','recap','node'))`, `title`, `status`, `chat_id REFERENCES chats(id) ON DELETE SET NULL`, `path_node_id`, `mistake_id`, `snapshot_json`, `content_md`, `error_text`, `created_at`, `updated_at`.
  - `reading_discussions`: `id`, `reading_id REFERENCES readings(id) ON DELETE CASCADE`, `passage_quote`, `messages_json`, `created_at`, `updated_at`.
  - `readings_fts`: FTS5 virtual table indexing `title, content_md` + triggers.
- **Feature server slice (`src/features/readings/`):**
  - `contract.ts`: Port from `twiglatest/src/core/contracts/{readings,reading-discussions}.ts` + `readings.ts` / `reading-discussions.ts`.
  - `store.ts`: SQLite persistence + FTS5 search.
  - `subagent.ts`: Port `twiglatest/src/agent/subagents/{readings,reading-discussions}.ts` (Doctrine fence: strictly read-only on Knowledge Graph & mastery).
  - `tool.ts`: Consent-gated `suggest_reading` (never generates until user clicks).
  - `prompt.md`: Port `twiglatest/src/agent/prompts/teacher/45-readings.md`.
  - `routes.ts`: Hono sub-app at `/api/readings` (CRUD, generate/stream, passage discussions, generate from mistakeId or pathNodeId).
  - `index.ts`: Register in `src/features/server-registry.ts`.

### Wave 7C-2 — Readings UI, Right-Panel Tab & Selection Actions (`antigravity_antigravity_2`, after 7C-1)
- **Feature client slice (`src/features/readings/ui/`):**
  - Port & adapt `twiglatest/components/readings/*` (`library.tsx`, `reading-view.tsx`, `offer-card.tsx`, `discussion.tsx`, `discussed-line.tsx`, `passage-action.tsx`, `readings-tray.tsx`, `node-readings.tsx`) into `src/features/readings/ui/` using Learn's `client/api.ts`, `@/components/navigation`, and `@/components/icons`.
  - `ReadingsPanelTab.tsx`: Right-panel tab (`RightPanelHost`) for side-by-side reading beside live Teach/Practice chats.
  - Wire `"Generate Deep Dive"` into `selectionActions` and add `"Deep dive"` action button onto saved Mistake cards in `src/features/mistakes/ui/`.
  - `client.ts`: Register in `src/features/client-registry.ts`.
- **Verification Gate 7C:**
  - Unit tests: `tests/readings.test.ts` (v4 migration, frozen snapshot, consent-gated offer, FTS5 search, doctrine fence asserting zero graph/mastery writes).
  - `node scripts/ui-check.mjs --strict`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm test`.

---

## Phase 7D — Learning Paths (`src/features/learning-path/`) + Legacy Importer

**Goal:** Native Learning Paths (~2.5k–3.5k lines) replacing the 16k-line plugin: Path Architect as native `kind: "architect"` chat, canonical source spine, 6-type node taxonomy, brief-first child chats via `chatTools`/`chatPrompt`, live Node Command Center joining Practice v2 + Mistakes + Readings + Graph, evidence-grounded advisory pivots (`get_path_health`), native Coding Questions / Session Notes artifact handoff, and one-time CLI importer.

### Wave 7D-1 — SQLite Migration v5, Store, Architect Chat, Tools & Legacy Importer (`antigravity`)
- **Migration v5 (`src/store/sqlite/schema.ts`):**
  - `learning_paths`, `learning_path_nodes` (`ON DELETE CASCADE`), `learning_path_chats` (`chat_id PK REFERENCES chats(id) ON DELETE CASCADE`), `learning_path_pivots`, `learning_path_artifacts`, `learning_path_nodes_fts` (FTS5) + triggers.
- **Native Architect chat (`src/core/types.ts`, `src/server/chat-handler.ts`):**
  - Support `kind: "architect"` (~20 lines) reusing native SSE, compaction, and model picker.
- **Feature server slice (`src/features/learning-path/`):**
  - `contract.ts` + `framework.ts`: Port 7 principles & 6-type node taxonomy (`holistic`, `concept`, `contrast`, `skill`, `checkpoint`, `bridge`) from `twiglatest/plugins/learning-path/src/core/{schema,framework,artifact-definitions}.ts`.
  - `store.ts`: Path/node/pivot/artifact CRUD + single-query `getNodeCommandCenter(nodeId)` joining `learning_path_chats`, Practice v2 `foldPracticeLedger()` summary, unresolved `mistakes` for `path_node_id`, attached `readings`, and Graph propositions.
  - `tool.ts`:
    - Architect tools: `create_learning_path`, `update_learning_path`, `propose_pivot`, `get_path_health(pathId)` (bounded SQL summary of Practice v2 rungs + Mistakes by cause).
    - Child-chat tools (injected **only** when `learning_path_chats` has `chatId`): `get_node_brief`, `set_node_status`, `propose_pivot`, `save_path_artifact`.
  - `prompt.md`: Port Twig's `plugins/learning-path` architect & child-brief prompts.
  - `routes.ts`: Hono sub-app at `/api/learning-paths` (paths, nodes, node command center, start linked Teach/Practice/Primer, accept/dismiss pivots, artifacts).
  - `index.ts`: Register in `src/features/server-registry.ts`.
- **One-time CLI importer (`scripts/import-legacy-features.ts`):**
  - Idempotent script (`--dry-run`, `--source <dir>`) importing legacy Mistracker JSON (`mistakes`, `subjects`) and Learning Path JSON/YAML (`paths`, `nodes`, `pivots`, `artifacts`) into SQLite (`learnharness.db`).

### Wave 7D-2 — Path Studio, Topology/Lanes UI & Node Command Center (`antigravity_antigravity_2`, after 7D-1)
- **Feature client slice (`src/features/learning-path/ui/`):**
  - `PathsLibraryPage.tsx` (`/paths`): Path catalog, create-with-Architect launcher, progress overview (ungated `unstarted → in_progress → consolidated`, zero streaks/dates).
  - `PathStudioPage.tsx` (`/paths/:id`): Clean React Topology/Lanes view + embedded Architect chat pane (`ChatTranscript` + `ChatComposer`) + `NodeCommandCenter` drawer showing live Practice v2 rungs, Mistakes watchpoints, Reading primers/recaps, advisory pivot cards (Accept/Dismiss), and artifact launchers (`micro-program` → `src/features/coding-questions/`, written artifacts → `src/features/session-notes/` editor).
  - `NodeContextBanner.tsx`: Subtle header chip in linked Teach/Practice chats linking back to the parent Learning Path node.
  - `client.ts`: Register in `src/features/client-registry.ts`.
- **Verification Gate 7D:**
  - Unit tests: `tests/learning-path.test.ts` (v5 migration, `kind: "architect"`, `chatTools` scoping to linked chats only, `get_path_health` pivot evidence, `getNodeCommandCenter` join, `import-legacy-features.ts` dry-run & idempotency).
  - `node scripts/ui-check.mjs --strict`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm test`.

---

## Phase 7E — Unified `Cmd+K` Command Palette & Study Sheet Export

**Goal:** One `<5ms` search & action launcher across the entire personal learning OS, plus clean Markdown Study Sheet export.

### Wave 7E-1 — Unified FTS5 Search API, `Cmd+K` Palette & Study Sheet Export (`antigravity`)
- **Unified `/api/fts-search` (`src/server/http/routes/system.ts` + `src/store/sqlite/fts-search.ts`):**
  - Query all 5 FTS5 indexes (`messages_fts`, `mistakes_fts`, `readings_fts`, `session_notes`, `learning_path_nodes_fts`) with BM25 ranking, type filter, and `<5ms` latency.
- **Study Sheet Export (`src/server/http/routes/system.ts` or feature routes):**
  - `GET /api/learning-paths/:id/export?module=<idx>` & `GET /api/mistakes/export?subject=<name>`: clean single-file Markdown combining node anchors, saved recaps, and first-person mistake cues.
- **Command Palette (`components/command-palette.tsx`):**
  - Port `twiglatest/components/command-palette.tsx` (stripped of Electron/Next/plugins), wired to unified `/api/fts-search` + quick actions (switch theme, toggle right panel, start Teach/Practice/Learning Path, open Settings).
  - Mount globally in `client/App.tsx` (`Cmd+K` / `Ctrl+K`).
- **Final Verification Gate 7E:**
  - `tests/fts-unified-search.test.ts` (cross-table BM25 ranking across chats, mistakes, readings, notes, and path nodes).
  - `node scripts/ui-check.mjs --strict` → 0 violations
  - `npm run typecheck && npm run lint && npm run build` → 0 errors, 0 Node-externalization warnings
  - `LH_DATA_DIR=$(mktemp -d) npm test` → all passing
  - Live prod smoke (`PORT=3099 npm run start`) verifying `/`, `/mistakes`, `/readings`, `/paths`, `/api/fts-search`, `/api/mistakes`, `/api/readings`, `/api/learning-paths`.
