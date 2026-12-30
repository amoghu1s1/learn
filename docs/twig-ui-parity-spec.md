# Learn → Twig UI Parity Implementation Spec

> **Purpose:** Self-contained, execution-ready UI parity specification for bringing Learn (`/home/amogh/learnharness-strip`) into visual parity with Twig (`/home/amogh/Documents/twiglatest`), grounded in the 15-surface `gemini-decision-2` audit ([twig-vs-learn-deep-audit.md](/home/amogh/learnharness-strip/docs/twig-vs-learn-deep-audit.md)).
>
> **Scope rule:** Pure UI/layout/visual parity only. Do **not** alter SQLite schemas, Hono API contracts, agent prompts, or Learn's intentional architecture cuts.

---

## 0. Non-Goals & Intentional Learn Differences (DO NOT CHANGE)

Every worker executing this spec **must preserve** these intentional Learn differences:

1. **No Review tab / spaced-repetition route** — do not add a `Review` item to the sidebar or Command Palette.
2. **No Plugin system / plugin-host chrome** — omit `PluginSessionTopBarActions`, `pluginKind`, and plugin settings/views.
3. **No TTS / Read-aloud** — keep Sentence Reader 100% free of audio/speech/voice controls.
4. **No Electron window-chrome / drag gutters** — Learn runs as a browser app / systemd service (`127.0.0.1:3042`); ignore `.lh-drag`, `lh-native-window-clearance`, and `window.lh`.
5. **Preserve Learn's superior features & data models:**
   - Learning Paths **file linking & WorkspacePane / ArchitectPane** (keep intact while fixing typography/chrome).
   - Unified **Mistakes** backend (7 causes, subjects, soft-delete/restore, `LogMistakeDialog`, `Drill these mistakes`, deep-dive reading handoff).
   - Unified **5-table SQLite FTS5** search in `CommandPalette` (keep Learn's FTS5 query engine; only match Twig's visual surface/row chrome).
   - **Twig is 100% read-only** — never edit anything in `/home/amogh/Documents/twiglatest` or `/home/amogh/.config/Twig`.

---

## 1. Global Visual & Token Invariants

Every edit across all waves must obey:
- **Zero `lucide-react` imports** — use `@/components/icons` exclusively.
- **Zero `ui-check` violations** — `node scripts/ui-check.mjs --strict` must exit `0` (no arbitrary `text-[Npx]`, no arbitrary `rounded-[Npx]`, no `shadow-md/lg/xl/2xl`, no `dark:` overrides, no sub-AA `text-muted-foreground/50..80` on non-disabled text).
- **TopBar Law (from Twig):** Serif `font-title text-3xl` is reserved for **session titles** and **Learning Path editorial headings**; library/utility TopBars (`Mistakes`, `Readings`) use a compact `font-ui text-sm font-medium` icon + label with **no action buttons crammed into the TopBar**.
- **Runtime tokens only:** Use Learn's semantic CSS variables (`--lh-border-subtle`, `--lh-ink-code`, `--lh-accent`, `bg-card`, `bg-accent`, `text-muted-foreground`, etc.).

---

## 2. Execution Waves (Disjoint File Scopes)

Each wave touches a **disjoint** set of files and can be executed sequentially or in parallel by separate workers.

---

### Wave 1 — Home Chrome & Command Palette (`01-home`, `16-command-palette`)

**Baseline:** `01-home` `2.68/5` (`glassCount: 6 vs 4`), `16-command-palette` `2.08/5`.

**Exact UI diffs to fix:**
1. **Remove 2 extra `.lh-glass` classes on Home (`6 → 4`):**
   - File: [components/home.tsx](/home/amogh/learnharness-strip/components/home.tsx) (compare with `/home/amogh/Documents/twiglatest/components/home.tsx`).
   - Remove `lh-glass` from `[data-attachment-composer]` (line ~370) and `[data-testid="home-mode-switch"]` (line ~397); match Twig's `bg-card` / `lh-surface-pop` composer & mode switch styling so only the 4 graph-canvas floating clusters carry `.lh-glass`.
2. **Match Twig's `rounded-xl` graph chrome pills:**
   - Files: [components/graph-view.tsx](/home/amogh/learnharness-strip/components/graph-view.tsx) (lines ~455, 823, 850) and [components/notes-import.tsx](/home/amogh/learnharness-strip/components/notes-import.tsx) (line ~109).
   - Reference: `/home/amogh/Documents/twiglatest/components/graph-view.tsx` (lines ~380, 789, 816) and `/home/amogh/Documents/twiglatest/components/notes-import.tsx` (line ~109).
   - Change the top-right floating graph controls (`Search nodes…`, `Chains`, `Extract files…`, settings/filter icon buttons) from `rounded-full` to `rounded-xl` to match Twig's geometry and eliminate overlap/clipping (`no_clipping_or_overlap` `0.33 → >0.85`).
3. **Align Command Palette modal chrome & row density:**
   - File: [components/command-palette.tsx](/home/amogh/learnharness-strip/components/command-palette.tsx).
   - Reference: `/home/amogh/Documents/twiglatest/components/command-palette.tsx`.
   - Match Twig's dialog width, `lh-surface-dialog` elevation, search input bar height/padding, section header typography, item row height/padding, and shortcut badge styling while keeping Learn's 5-table FTS5 categories (`action`, `chat`, `mistake`, `reading`, `note`, `path_node`, `graph_node`, `theme`).

**Done criteria:** `glassCount === 4` on `/`; `01-home ≥ 4.0/5`, `16-command-palette ≥ 4.0/5`.

---

### Wave 2 — Chat TopBar, Transcript Clipping, Side Chat & Notes Panel (`03`, `04`, `05`, `07`)

**Baseline:** `03-chat-teach` `1.81/5` (`topbar` 0.03, `no_clipping` 0.14), `04-chat-sidechat` `2.15/5`, `05-chat-notes` `1.65/5`, `07-chat-practice` `1.86/5`.

**Exact UI diffs to fix:**
1. **Rebuild `ChatHeaderBar.tsx` to match Twig's `chat-top-bar.tsx`:**
   - File: [components/chat/ChatHeaderBar.tsx](/home/amogh/learnharness-strip/components/chat/ChatHeaderBar.tsx).
   - Reference: `/home/amogh/Documents/twiglatest/components/chat/chat-top-bar.tsx` (lines 140–264).
   - Replace the uppercase `rounded-full border px-2 py-0.5 text-xs uppercase` pills (`PLAN`, `STRUCTURE`, `NOTES`) with Twig's `<ChipButton variant="quiet" size="sm">` chips in exact order:
     - **Readings** chip (`BookOpenIcon` + `Readings` + tabular count if `> 0`, opens Readings right-panel tab)
     - **Plan** chip (`WaypointsIcon` + `Plan`, when `hasPlan`)
     - **Outline / Structure** chip (match Twig's `SessionOutlineChip` trigger styling)
     - **Notes** chip (match Twig's `NotesChip` styling)
   - Add Twig's hairline divider `<span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-(--lh-border-subtle)" />` before `CoverageRing` and the muted phase/kind indicator (`DumbbellIcon` + `Practice` for practice chats, `PhaseChip` for teach chats).
   - Add bottom focus underline on the renaming title input (`border-0 border-b border-border focus-visible:border-ring`).
   - Keep `NodeContextBanner` compact and inline without overflowing the bar; drop redundant right-panel toggle chrome when Notes/Readings chips already control the panel.
2. **Fix transcript clipping/overlap (`no_clipping_or_overlap` `0.14 → >0.85`):**
   - Files: [components/chat/ChatTranscript.tsx](/home/amogh/learnharness-strip/components/chat/ChatTranscript.tsx), [components/chat/chat-helpers.ts](/home/amogh/learnharness-strip/components/chat/chat-helpers.ts).
   - Reference: `/home/amogh/Documents/twiglatest/app/chat/[id]/page.tsx`.
   - Ensure sufficient bottom scroll padding above the floating bottom dock / prediction banner so the last message and interactive cards never clip behind the dock, and ensure the left/right gutter controls (`side-ask`, copy/cite) never collide with transcript text.
3. **Align Practice v2 active session chrome (`07-chat-practice`):**
   - Files: [components/practice-toolbar.tsx](/home/amogh/learnharness-strip/components/practice-toolbar.tsx), [components/practice-dock.tsx](/home/amogh/learnharness-strip/components/practice-dock.tsx), [components/practice-cards.tsx](/home/amogh/learnharness-strip/components/practice-cards.tsx).
   - Reference: `/home/amogh/Documents/twiglatest/components/practice-toolbar.tsx`, `practice-dock.tsx`, `practice-cards.tsx`.
   - Mount `PracticeToolbar` + `PracticeProgressStrip` directly beneath `TopBar` (as in Twig's `chat-top-bar.tsx` lines 250–261) and match card border weight, padding, and control sizing.
4. **Align Inline Side Chat card & Notes right-panel chrome (`04`, `05`):**
   - Files: [src/features/side-chats/ui/InlineSideChat.tsx](/home/amogh/learnharness-strip/src/features/side-chats/ui/InlineSideChat.tsx), [src/features/session-notes/ui/session-notes.css](/home/amogh/learnharness-strip/src/features/session-notes/ui/session-notes.css) and `src/features/session-notes/ui/*`.
   - Reference: `/home/amogh/Documents/twiglatest/components/side-chat.tsx`, `/home/amogh/Documents/twiglatest/components/notes-panel.tsx`.
   - Match Twig's inline side-chat card padding, border (`border-(--lh-border-subtle)`), collapsed bar height, and Notes right-panel header/toolbar density.

**Done criteria:** `03-chat-teach`, `04-chat-sidechat`, `05-chat-notes`, `07-chat-practice` all `≥ 4.0/5` and `no_clipping_or_overlap ≥ 0.85`.

---

### Wave 3 — Mistakes & Readings Libraries (`08-mistakes`, `09-readings`, `10-reading-detail`)

**Baseline:** `08-mistakes` `1.13/5` (worst surface), `09-readings` `1.39/5`.

**Exact UI diffs to fix:**
1. **Rebuild `MistakesPage.tsx` layout to match Twig's `mistakes-page.tsx`:**
   - File: [src/features/mistakes/ui/MistakesPage.tsx](/home/amogh/learnharness-strip/src/features/mistakes/ui/MistakesPage.tsx).
   - Reference: `/home/amogh/Documents/twiglatest/components/mistakes-page.tsx`.
   - **TopBar:** Strip action buttons out of `TopBar`; render only `<CircleXIcon className="size-4 text-primary" /> Mistakes` in `font-ui text-sm font-medium` (matching Twig's TopBar law).
   - **Remove permanent `w-56` left subject sidebar:** Switch to Twig's centered `mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-6 sm:px-6` container. Move Subject filtering (plus inline rename) into the filter bar as a clean subject dropdown/chip row alongside Cause & Status filters so zero functionality is lost.
   - **Header row + 4-tile summary strip:** Add Twig's subtitle (`text-xs text-muted-foreground`) + right-aligned action buttons (`Log Mistake` outline button + `Drill selected (N)` primary button) followed by a 4-column `StatTile` summary grid (`Total`, `Saved`, `Pending`, `Deleted` or cause/status breakdown) matching Twig's `grid-cols-2 sm:grid-cols-4 gap-2` stat tiles.
   - **Compact expandable cards:** Replace heavy `SettingsCard` wrappers with Twig's compact hairline-bordered expandable rows (`rounded-xl border border-(--lh-border-subtle) bg-card/60`), showing concept + cause/subject badges + checkbox + chevron when collapsed, and `whyHappened` / `howToAvoid` + edit/deep-dive/delete actions when expanded.
2. **Rebuild `ReadingsLibraryPage.tsx` layout to match Twig's `components/readings/library.tsx`:**
   - File: [src/features/readings/ui/ReadingsLibraryPage.tsx](/home/amogh/learnharness-strip/src/features/readings/ui/ReadingsLibraryPage.tsx).
   - Reference: `/home/amogh/Documents/twiglatest/components/readings/library.tsx` and `/home/amogh/Documents/twiglatest/components/readings/readings-tray.tsx` (`ReadingRow`).
   - **TopBar:** Icon + `Readings` label only (`font-ui text-sm font-medium`); remove the TopBar button.
   - **Centered `max-w-3xl` container (`px-4 py-6 gap-6`):**
     - Top inline **"On a topic"** quick-generate box (`rounded-xl border border-border/70 bg-card/40 p-3`): single-line topic input + **Write primer** / **Write overview** buttons (calling Learn's `POST /api/readings?async=true`), plus a subtle trigger for the full custom modal if needed.
     - Single-line filter bar: left `role="tablist"` (`All | Recaps | Primers | Overviews | Deep dives`, `rounded-md px-3 py-1 text-xs`, active `bg-accent text-foreground`) + right-aligned `h-7 w-52` search input with leading `SearchIcon`.
     - Compact flat list (`flex flex-col gap-0.5`): replace heavy `SettingsCard` tiles with Twig's flat `ReadingRow` hover rows (`rounded-lg px-3 py-2 hover:bg-accent/60`, kind icon/badge, title, relative time, subtle hover delete button, and muted session subtitle).
3. **Check `ReadingDetailView.tsx` (`10-reading-detail`):**
   - File: [src/features/readings/ui/ReadingDetailView.tsx](/home/amogh/learnharness-strip/src/features/readings/ui/ReadingDetailView.tsx).
   - Reference: `/home/amogh/Documents/twiglatest/components/readings/reading-view.tsx`.
   - Ensure the detail view header, centered prose column, and Passage Discuss trigger match Twig's `reading-view.tsx`.

**Done criteria:** `08-mistakes`, `09-readings`, `10-reading-detail` all `≥ 4.0/5`.

---

### Wave 4 — Learning Paths Library & Studio (`11-paths-library`, `12-path-studio`)

**Baseline:** `11-paths-library` `2.50/5` (`headingSize: 25px vs 32px`, `colors` 0.02), `12-path-studio` `1.85/5` (`headingSize: 16px vs 32px`, `topbar` 0.03, `density` 0.13).

**Exact UI diffs to fix:**
1. **Heading scale (`32px` serif) & TopBar parity:**
   - [src/features/learning-path/ui/PathsLibraryPage.tsx](/home/amogh/learnharness-strip/src/features/learning-path/ui/PathsLibraryPage.tsx) (line ~311): bump `h1` from `text-2xl` (`25px`) to `text-3xl` (`32px`), and match Twig's muted/ink color tokens on cards and source pills (fixing `theme_colors_and_contrast_match` `0.02`).
   - [src/features/learning-path/ui/PathStudioPage.tsx](/home/amogh/learnharness-strip/src/features/learning-path/ui/PathStudioPage.tsx) (line ~170): match Twig's `path-studio.ts` header hierarchy (compact breadcrumb/back control in TopBar + `text-3xl` (`32px`) serif path title in the studio header band, not a `16px` `h1` squeezed into TopBar).
2. **Studio density, topology cards & inspector chrome:**
   - Files: [PathStudioPage.tsx](/home/amogh/learnharness-strip/src/features/learning-path/ui/PathStudioPage.tsx), [TopologyMap.tsx](/home/amogh/learnharness-strip/src/features/learning-path/ui/TopologyMap.tsx), [NodeCommandCenter.tsx](/home/amogh/learnharness-strip/src/features/learning-path/ui/NodeCommandCenter.tsx), [learning-path.css](/home/amogh/learnharness-strip/src/features/learning-path/ui/learning-path.css).
   - Reference: `/home/amogh/Documents/twiglatest/plugins/learning-path/` (`library-view.ts`, `path-studio.ts`, `topology-map.ts`, `node-inspector.ts`, `styles.css`).
   - Keep Learn's `WorkspacePane.tsx` (file linking) and `ArchitectPane.tsx` completely functional; align tab bar styling, module column header rhythm, node card border/padding density, and inspector drawer spacing with Twig's `styles.css`.

**Done criteria:** `headingSize === "32px"` on both `/paths` and `/paths/:id`; `11-paths-library ≥ 4.0/5`, `12-path-studio ≥ 4.0/5`.

---

### Wave 5 — Sentence Reader, New Practice Draft & Settings Agent/Providers (`06`, `02`, `15`, `13`)

**Baseline:** `06-sentence-reader` `1.72/5`, `02-practice-new` `2.19/5`, `15-settings-agent` `1.32/5`, `13-settings-providers` `2.96/5`.

**Exact UI diffs to fix:**
1. **Sentence Reader overlay (`06-sentence-reader`, zero TTS):**
   - File: [src/features/sentence-reader/ui/SentenceReaderOverlay.tsx](/home/amogh/learnharness-strip/src/features/sentence-reader/ui/SentenceReaderOverlay.tsx).
   - Reference: `/home/amogh/Documents/twiglatest/components/sentence-reader.tsx` (render JSX, lines ~600–1029).
   - Match Twig's minimal floating top bar (progress counter, `Type` popover button, spotlight mode button, close `X`), centered reading stage max-width & vertical rhythm, and bottom prev/next + keyboard-hint bar. **Do not add any TTS/audio/speed controls.**
2. **New Practice Draft (`02-practice-new`):**
   - File: [components/new-session.tsx](/home/amogh/learnharness-strip/components/new-session.tsx).
   - Reference: `/home/amogh/Documents/twiglatest/components/new-session.tsx`.
   - Fix the `ConversationEmptyState` title/description typography scale (`typography_scale_and_fonts_match` `0.04` fail) and match `PracticeDraftDials` + `ComposerActions` spacing, border radius, and muted label hierarchy above the composer.
3. **Settings — Agent & Providers (`15-settings-agent`, `13-settings-providers`):**
   - Files: [components/settings/agent-section.tsx](/home/amogh/learnharness-strip/components/settings/agent-section.tsx), [components/settings/keys-section.tsx](/home/amogh/learnharness-strip/components/settings/keys-section.tsx).
   - Reference: `/home/amogh/Documents/twiglatest/components/settings/agent-section.tsx`, `keys-section.tsx`.
   - Add Twig's top `AgentTab` filter bar (`All | Models | Tools | Context | Prompts`) to `agent-section.tsx`.
   - Use Twig's `TOOL_META` descriptive labels & hints (`Web research`, `Interactive demos`, `Visual diagrams`, `PDF reading`) and align `SettingsGroup` / `SettingsRow` card borders & spacing (fixing `cards` `0.02`, `controls` `0.05`, `density` `0.05`).
   - Align `keys-section.tsx` card grouping & spacing with Twig (omit Twig's `ChatGPTBackgroundAccess` / `NativeSubscriptionBackgroundAccess` if not applicable to Learn).

**Done criteria:** `06-sentence-reader`, `02-practice-new`, `15-settings-agent`, `13-settings-providers` all `≥ 4.0/5`.

---

## 3. Verification & Re-Scoring Protocol

After each wave (or after all 5 waves):

```bash
# 1. Static gates (must all pass with 0 errors / 0 violations)
npm run typecheck
node scripts/ui-check.mjs --strict
npm run build

# 2. Rebuild & restart live Learn install (http://127.0.0.1:3042)
/home/amogh/.local/bin/learn-rebuild

# 3. Re-run gemini-decision-2 visual parity audit
#    (First fix discoverIds() in deep-audit-decision2.mjs to read `json.items ?? json.readings`
#     so `10-reading-detail` is included alongside the other 15 surfaces.)
node /home/amogh/.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/1a6bec49-6bd5-424c-92ab-cd1c3079b3bd/scratch/deep-audit-decision2.mjs
```

### Acceptance Bar
- **Zero console/page errors** across all 16 surfaces.
- **`ui-check --strict`:** `0` violations.
- **Target `gemini-decision-2` scores:** `≥ 4.0 / 5.0` on every surface (accounting for the small residual penalty on sidebar/reader where Review/TTS are intentionally omitted), with `topbar_and_header_match`, `composer_or_controls_match`, `cards_and_borders_match`, and `no_clipping_or_overlap` all `≥ 0.80`.
