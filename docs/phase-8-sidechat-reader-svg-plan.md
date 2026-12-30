# Phase 8: Inline SVGs, Side Chats & Universal Sentence Reader Plan

> **Target repo:** `/home/amogh/learnharness-strip` (Learn — Vite + React 19 SPA, Node 26/Hono, SQLite WAL + FTS5 v5 → v6, vertical-slice features)
> **Reference source:** `/home/amogh/Documents/twiglatest` (`inline-svg-repair.ts`, `svg-sanitize.ts`, `side-chat.ts`, `sentence-reader.ts`, `sentence-reader.tsx`)
> **Execution agents:** Antigravity Helium (`antigravity` & `antigravity_antigravity_2`, `model: "gemini-helium"`, `thought_level: "medium"`) with strictly disjoint parallel waves.

---

## Locked Design Decisions

1. **In-scope modules (all 3):**
   - **8A:** Inline SVGs (deterministic repair/sanitizer, 3-tier anti-sabotage prompt contract, `Fix` → `visual` & `Make interactive` → `demo` escalation, and auto-collapse original SVG when upgraded)
   - **8B:** Side Chats (`src/features/side-chats/` — SQLite tables, quoted-document + Spoiler Rule, delivery watermarks, **Fast/Cheap model default + 1-click "Retry with Strong"**, single unified `RightPanelHost` panel + `"Ask in Side Chat"` + `"Log as Mistake"` / `"Clip to Notes"` promotion)
   - **8C:** Universal Sentence Reader (`src/features/sentence-reader/` — `Mod+R` across Chat, Readings, and Learning Path artifacts, `InlineSvgFigure`/math/code atomic units, `a`/`m`/`n`/`d` keyboard hooks, `reader_progress` resume, **read-aloud / TTS completely removed**)
2. **SQLite Migration v6 (single bump `SCHEMA_VERSION: 5 → 6`):**
   - Land `side_chats`, `side_chat_messages`, and `reader_progress` together in Migration v6 so Wave 8B-2 and Wave 8C can run in parallel with zero schema conflicts.
3. **Architecture & UI guardrails:**
   - Zero `next/*`, zero Electron (`window.lh`), zero `lucide-react` (use `@/components/icons`), zero plugin runtime, zero TTS/read-aloud code.
   - `node scripts/ui-check.mjs --strict` → **0 / 0 violations** on every wave.
   - ESLint client/server boundary (`src/features/*/ui/**` never imports server modules).
   - `ChatActionsContext` split preserved: Side Chat and Sentence Reader never subscribe to `useChatMessages()` during streaming.

---

## SQLite Migration v6 (`src/store/sqlite/schema.ts`)

```sql
-- 1. Side Chats (contention-free per-block threads + delivery watermark)
CREATE TABLE IF NOT EXISTS side_chats (
  id                  TEXT PRIMARY KEY,
  chat_id             TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  message_id          TEXT NOT NULL,
  part_id             TEXT NOT NULL DEFAULT '',
  block_index         INTEGER NOT NULL DEFAULT 0,
  block_text          TEXT NOT NULL DEFAULT '',
  delivered_msg_count INTEGER NOT NULL DEFAULT 0,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_side_chats_chat ON side_chats(chat_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS side_chat_messages (
  id                  TEXT PRIMARY KEY,
  thread_id           TEXT NOT NULL REFERENCES side_chats(id) ON DELETE CASCADE,
  role                TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content             TEXT NOT NULL,
  quotes_json         TEXT NOT NULL DEFAULT '[]',
  model_id            TEXT,
  tier                TEXT NOT NULL DEFAULT 'cheap' CHECK (tier IN ('cheap', 'strong')),
  created_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_side_chat_messages_thread ON side_chat_messages(thread_id, created_at ASC);

-- 2. Universal Sentence Reader Resume Position
CREATE TABLE IF NOT EXISTS reader_progress (
  source_kind         TEXT NOT NULL CHECK (source_kind IN ('chat', 'reading', 'path_artifact')),
  source_id           TEXT NOT NULL,
  last_unit_index     INTEGER NOT NULL DEFAULT 0,
  updated_at          TEXT NOT NULL,
  PRIMARY KEY (source_kind, source_id)
);
```

---

## Execution Waves

### Wave 8A — Inline SVGs: Sanitizer, Repair, 3-Tier Prompt Law & Escalation (`antigravity`)
- **Port deterministic hygiene from `/home/amogh/Documents/twiglatest`:**
  - `src/core/inline-svg-repair.ts` (exported from `src/core/index.ts`): deterministic `xmlns`, `&nbsp;`, `viewBox`, and dark-stroke contrast hygiene without mutating stored source.
  - `src/agent/subagents/svg-sanitize.ts`: strip `<script>`, `on*`, and external `href` across SVG outputs.
- **Strict 3-Tier Visual Routing Law (anti-sabotage prompt contract):**
  - Surgically add the 3-tier routing table (Napkin Sketch `<=12` primitives inline ```` ```svg ```` vs Drafting Table `visual` vs Lab Bench `demo`, explicitly forbidding inline SVG substitutes or "placeholder" SVGs before a `demo`/`visual`) into `src/agent/prompts/shared/40-formatting.md` and `src/agent/prompts/teacher/50-demos.md`, preserving existing Drive prose.
- **Escalation & Auto-Collapse:**
  - In `components/md-blocks.tsx` and `components/artifacts/inline-svg-figure.tsx`: enable `allowEscalation` in Teach/Practice transcripts (`Fix` → steer requesting `visual` with `figureHint`; `Make interactive` → steer requesting `demo` with `figureHint` + structural intent; **zero automatic background LLM repair spend**).
  - Track settled escalation upgrades in `ChatTranscript.tsx` / `InlineSvgFigure`: when a `demo` or `visual` job spawned from an escalation settles (`state === "output-available"`), auto-collapse the original inline SVG behind a quiet *"Replaced by interactive demo"* / *"Replaced by visual"* disclosure toggle.
- **Tests:** `tests/inline-svg.test.ts` (sanitizer stripping `<script>`/`on*`/`href`, deterministic repair, 3-tier prompt assertions, escalation hint extraction).
- **Gate:** `node scripts/ui-check.mjs --strict`, `npm run typecheck`, `npm run lint`, `npx tsx --test tests/inline-svg.test.ts tests/svg-image.test.tsx`.

### Wave 8B-1 — SQLite Migration v6 & Side Chats Server Vertical Slice (`antigravity_antigravity_2`, parallel with 8A!)
- **Disjointness:** Touches ONLY `src/store/sqlite/schema.ts`, `src/features/side-chats/*` (NO `ui/`), `src/features/server-registry.ts`, `src/server/chat-handler.ts` (watermark delivery injection into main turns), `tests/sqlite-migrations.test.ts`, `tests/side-chats.test.ts`.
- **SQLite Migration v6:** Bump `SCHEMA_VERSION` to `6`, adding `side_chats`, `side_chat_messages`, and `reader_progress`.
- **Side Chats Server Slice (`src/features/side-chats/`):**
  - `contract.ts`: Port Twig's `src/core/side-chat.ts` invariants — `SideChatThread`, `SideChatMessage`, `SideChatAnchor`, **quoted-document framing** (visible lesson handed as a quoted document in first user turn), and **strict Spoiler Rule** (strips answer keys, explanations, committed answers, and model solutions from open quiz checks or active Practice v2 problems).
  - `store.ts`: SQLite CRUD for `side_chats` + `side_chat_messages`, `readUndeliveredSideExchanges(chatId)`, and `markSideExchangesDelivered(chatId, counts)`.
  - `service.ts`: Non-blocking, tool-less streaming runner using Learn's `resolveRoleSpec` — defaults to **`cheap` (Fast)** model slot, with `tier: "strong"` parameter for **1-click "Retry with Strong"**.
  - `routes.ts`: Hono sub-app at `/api/chats/:chatId/side-chats` (`GET /`, `POST /` create thread, `POST /:threadId/messages` streaming SSE reply with `{ content, quotes?, tier?: "cheap" | "strong" }`, `POST /:threadId/messages/:msgId/retry-strong` streaming SSE retry with Strong model, `DELETE /:threadId`).
  - `prompt.md` + `index.ts`: Export `sideChatsServer: ServerFeature` (`mountRoutes`, `chatPrompt` surfacing undelivered side exchanges as attributed reference context on the next main turn and advancing watermarks) and register in `src/features/server-registry.ts`.
- **Tests:** `tests/side-chats.test.ts` (v6 schema, `ON DELETE CASCADE`, Spoiler Rule stripping open quiz & Practice v2 answers, quoted-document framing, watermark delivery without re-delivering old exchanges, Fast vs Strong tier selection) + `tests/sqlite-migrations.test.ts`.

### Wave 8B-2 — Side Chats Unified UI (`antigravity`, after 8A & 8B-1)
- **Feature client slice (`src/features/side-chats/ui/`):**
  - `SideChatPanel.tsx`: Single unified Side Chat UI docked in `RightPanelHost` (`rightPanelTabs: [{ id: "side-chat", label: "Side Chat", Component: SideChatPanel }]`), with thread list + anchored passage quote, streaming replies, **1-click "Retry with Strong"** button on every assistant reply, **"Log as Mistake"** button (fires `requestOpenLogMistake`), and **"Clip to Notes"** button (appends to `session-notes`). Zero subscription to `useChatMessages()`.
  - `side-chat-events.ts`: Custom browser events (`OPEN_SIDE_CHAT_EVENT`) so `"Ask in Side Chat"` selection action and Sentence Reader's `a` shortcut open/anchor a side chat immediately.
  - `client.ts`: Export `sideChatsClient: ClientFeature` (`rightPanelTabs`, `selectionActions: [{ id: "ask-side-chat", label: "Ask in Side Chat", ... }]`, `shortcuts: [{ id: "side-chat", label: "Side Chat", binding: "mod+shift+s", ... }]`) and register in `src/features/client-registry.ts`.

### Wave 8C — Universal Sentence Reader — Zero TTS (`antigravity_antigravity_2`, parallel with 8B-2!)
- **Disjointness:** Touches ONLY `src/features/sentence-reader/**`, `src/features/server-registry.ts`, `src/features/readings/ui/ReadingDetailView.tsx` (adding `"Read by sentence"` button), `src/features/learning-path/ui/NodeCommandCenter.tsx` (adding `"Read"` on artifacts), `components/chat/ChatTranscript.tsx` (adding `"Read by sentence"` trigger on assistant messages + `Mod+R`), and `tests/sentence-reader.test.ts`.
- **Server & Core (`src/features/sentence-reader/`):**
  - `parser.ts`: Port `/home/amogh/Documents/twiglatest/src/core/sentence-reader.ts` (pure zero-DOM Markdown/LaTeX/abbreviation sentence & atomic-block splitter, **stripping all TTS/speech-text helpers**). Emit atomic units for ```` ```svg ```` blocks, `$$...$$` display math, and fenced code blocks.
  - `store.ts` + `routes.ts` + `index.ts`: Hono sub-app at `/api/reader/progress` (`GET /:sourceKind/:sourceId`, `PUT /:sourceKind/:sourceId`) backed by `reader_progress` table; register `sentenceReaderServer` in `src/features/server-registry.ts`.
- **Universal UI (`src/features/sentence-reader/ui/`):**
  - `SentenceReaderOverlay.tsx`: Port & streamline `/home/amogh/Documents/twiglatest/components/sentence-reader.tsx` (**zero TTS/read-aloud/ElevenLabs/speechSynthesis**):
    - Full-screen distraction-free overlay (`Mod+R`), `j`/`k`/`Space`/arrows stepping, `gg`/`G` jump, `s` cycling `blur` / `dim` / `hide` / `off` spotlight, adjustable font/size/line-height/tracking/width (persisted in `localStorage`), `InlineSvgFigure` rendering for SVG units, KaTeX math rendering.
    - Persists & resumes `last_unit_index` via `/api/reader/progress/:sourceKind/:sourceId`.
    - **Keyboard-first cross-feature hooks on focused unit:**
      - `a` → open **Side Chat** anchored to the focused sentence (`requestOpenSideChat`)
      - `m` → **Log as Mistake** pre-filled with the focused sentence (`requestOpenLogMistake`)
      - `n` → **Clip to Session Notes**
      - `d` → **Generate Deep Dive** Reading on the focused passage
  - `reader-events.ts` + `client.ts`: Export `sentenceReaderClient` + universal `requestOpenSentenceReader({ sourceKind, sourceId, title, markdown, chatId? })` mounted globally so Chat messages, Readings, and Learning Path artifacts all open in the exact same reader.
- **Tests:** `tests/sentence-reader.test.ts` (Markdown/LaTeX/abbreviation splitting, atomic SVG/math/code units, `reader_progress` SQLite persistence, zero TTS imports).

---

## Final Verification Gate (Phase 8)
- `node scripts/ui-check.mjs --strict` → **0 / 0 violations**
- `npm run typecheck` → **0 errors**
- `npm run lint` → **0 errors**
- `npm run build` → **0 errors, 0 Node-externalization warnings**
- `LH_DATA_DIR=$(mktemp -d) npx tsx --test tests/inline-svg.test.ts tests/side-chats.test.ts tests/sentence-reader.test.ts tests/sqlite-migrations.test.ts tests/chat-decomposition.test.tsx` → **all passing**
- Live prod smoke check confirming `/api/chats/:id/side-chats` and `/api/reader/progress` respond cleanly.
