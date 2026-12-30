# Twig vs Learn — Deep Visual & UI Parity Audit (`gemini-decision-2`)

- **Generated:** 2026-12-30 (`deep-audit.json` @ `2026-12-30T08:19:12.466Z`)
- **Evaluator:** `gemini-decision-2` (`https://generativelanguage.googleapis.com/v1beta/decisions`) — 14 structured questions per surface (12 `noul` binary parity checks + `primary_gap_category` choice + 1–5 `overall_parity_score`)
- **Targets compared (1440×900, identical `cherry` dark theme + `Atkinson Hyperlegible Next` 19px / 72ch / 1.9 leading / 0.05em / 0.16em):**
  - **Learn (live):** `http://127.0.0.1:3042` (`learnharness-strip` @ `d67af763`)
  - **Twig (read-only reference):** `/home/amogh/Documents/twiglatest` (ephemeral server on `:3055`, terminated after capture; real Twig data untouched)
- **Surfaces audited:** 15 / 16 (zero runtime console/page errors on either Learn or Twig across all 15 surfaces; total cost `51,640` input tokens / `~$0.00516`).
- **Artifacts on disk:**
  - Raw JSON: `/tmp/learn-deep-audit/deep-audit.json`
  - Learn screenshots: `/tmp/learn-deep-audit/learn/<surface-id>.png`
  - Twig screenshots: `/tmp/learn-deep-audit/twig/<surface-id>.png`
  - Audit harness: `/home/amogh/.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/1a6bec49-6bd5-424c-92ab-cd1c3079b3bd/scratch/deep-audit-decision2.mjs`

> [!NOTE]
> **Intentional Learn cuts (do NOT re-add during execution waves):**
> - **Review** sidebar item / spaced-repetition route (intentionally omitted in Learn)
> - **Plugins** / plugin-host chrome (intentionally omitted in Learn)
> - **TTS / Read-aloud** buttons in Sentence Reader (intentionally removed in Learn)
> - **Electron window-chrome / drag gutters** (Learn runs as a fast browser/PWA + systemd service)
>
> Some `sidebar_nav_grid_matches` and `missing_feature_chrome` penalties reflect these intentional cuts; fix waves below filter them out and target only genuine visual/UX parity gaps.

---

## 1. Executive Scorecard (Sorted Worst → Best)

Average parity score across all 15 surfaces: **2.05 / 5.00** (range **1.13 → 3.66**). Zero JS/console errors on all 15 surfaces.

| Priority | Surface ID | Surface | Score (/5) | Primary Gap Category | Worst Failing `noul` Checks (`< 0.50`) | Key DOM/CSS Metric Diff |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| **P0** | `08-mistakes` | Mistakes Library | **1.13** | `controls_or_toolbar` | `layout` (0.03), `controls` (0.05), `topbar` (0.06), `density` (0.15), `typography` (0.15), `cards` (0.21) | `headingSize: 12.5px` vs `null` |
| **P0** | `15-settings-agent` | Settings — Agent | **1.32** | `missing_feature_chrome` | `cards` (0.02), `controls` (0.05), `density` (0.05), `layout` (0.08) | `glassCount: 6` vs `4` |
| **P0** | `09-readings` | Readings Library | **1.39** | `controls_or_toolbar` | `topbar` (0.02), `controls` (0.04), `cards` (0.07), `density` (0.14), `layout` (0.23), `colors` (0.37) | `headingSize: 12.5px` vs `null` |
| **P1** | `05-chat-notes` | Chat Right Panel (Notes) | **1.65** | `missing_feature_chrome` | `topbar` (0.03), `controls` (0.17), `cards` (0.20), `density` (0.24), `sidebar_nav` (0.29), `colors` (0.36), `layout` (0.42) | — |
| **P1** | `06-sentence-reader` | Sentence Reader Overlay | **1.72** | `controls_or_toolbar` | `topbar` (0.03), `controls` (0.06), `density` (0.15), `typography` (0.17), `layout` (0.18), `cards` (0.30) | — |
| **P1** | `03-chat-teach` | Teach Chat Transcript | **1.81** | `missing_feature_chrome` | `topbar` (0.03), `no_clipping` (0.14), `density` (0.15), `cards` (0.16), `typography` (0.17), `controls` (0.17), `layout` (0.18) | — |
| **P1** | `12-path-studio` | Learning Path Studio | **1.85** | `missing_feature_chrome` | `topbar` (0.03), `density` (0.13), `layout` (0.19), `cards` (0.24), `controls` (0.27), `typography` (0.33), `colors` (0.46) | `headingSize: 16px` vs `32px` |
| **P1** | `07-chat-practice` | Practice v2 Active Session | **1.86** | `missing_feature_chrome` | `topbar` (0.02), `layout` (0.05), `controls` (0.16), `density` (0.16), `typography` (0.22), `cards` (0.24) | — |
| **P2** | `16-command-palette` | Command Palette (`Ctrl+K`) | **2.08** | `glass_or_surfaces` | `layout` (0.33), `controls` (0.35), `glass` (0.42), `topbar` (0.46) | `glassCount: 6` vs `4` |
| **P2** | `04-chat-sidechat` | Inline Side Chat (Open) | **2.15** | `missing_feature_chrome` | `topbar` (0.04), `cards` (0.20), `no_clipping` (0.20), `typography` (0.21), `controls` (0.23), `layout` (0.30), `density` (0.32) | — |
| **P2** | `02-practice-new` | New Practice + Draft Dials | **2.19** | `typography_or_fonts` | `typography` (0.04), `controls` (0.11), `cards` (0.19), `density` (0.19), `topbar` (0.47), `layout` (0.48) | — |
| **P2** | `11-paths-library` | Learning Paths Library | **2.50** | `missing_feature_chrome` | `colors` (0.02), `topbar` (0.04), `controls` (0.29), `cards` (0.38) | `headingSize: 25px` vs `32px` |
| **P3** | `01-home` | Home & Knowledge Graph | **2.68** | `missing_feature_chrome` | `topbar` (0.08), `controls` (0.18), `density` (0.25), `no_clipping` (0.33), `sidebar_nav` (0.35), `cards` (0.36), `layout` (0.42) | `glassCount: 6` vs `4` |
| **P3** | `13-settings-providers` | Settings — Providers | **2.96** | `missing_feature_chrome` | `layout` (0.33), `controls` (0.39), `density` (0.47) | `glassCount: 6` vs `4` |
| **P3** | `14-settings-appearance` | Settings — Appearance | **3.66** | `missing_feature_chrome` | *(all 12 checks `>= 0.53`; lowest: `sidebar_nav` 0.54, `controls` 0.55)* | `glassCount: 6` vs `4` |

**Note on missing `10-reading-detail`:** The audit script skipped `10-reading-detail` because `discoverIds()` looked for `json.readings` from `GET /api/readings`, whereas Learn's route returns `{ items }` (or a different top-level key). Fix `discoverIds()` in the re-score harness before running the post-wave verification pass so `/readings/:id` is also scored.

---

## 2. Systemic Cross-Cutting Patterns

Five root causes account for ~80% of all failing checks across the 15 surfaces:

1. **TopBar & Page Header Anatomy (`topbar_and_header_match` = `0.02–0.08` on 10 of 15 surfaces):**
   - **Library pages (`08-mistakes`, `09-readings`, `11-paths-library`, `12-path-studio`):** Learn renders a small `12.5px` / `16px` / `25px` `h1` inside a bordered `TopBar` strip, whereas Twig either uses an editorial `32px` serif title inside the page canvas (`11-paths-library`, `12-path-studio`) or omits a redundant `TopBar` `h1` in favor of Twig's compact top chrome + editorial header (`08-mistakes`, `09-readings`).
   - **Chat surfaces (`03-chat-teach`, `04-chat-sidechat`, `05-chat-notes`, `07-chat-practice`):** `ChatHeaderBar.tsx` diverges sharply from Twig's `components/chat/chat-top-bar.tsx` (button layout, pills, session title weight/size, right-panel toggles, and height/border rhythm).
2. **Filter Toolbars, Dials & Controls (`composer_or_controls_match` = `0.04–0.39` on 14 of 15 surfaces):**
   - Mistakes (`0.05`), Readings (`0.04`), Sentence Reader (`0.06`), Practice New (`0.11`), Settings Agent (`0.05`), and Home (`0.18`) all show mismatched control bars, button sizes, segmented controls, or missing/extra pill chrome compared to Twig.
3. **Cards, Borders & Information Density (`cards_and_borders_match` & `information_density_matches` = `0.02–0.38`):**
   - Most severe on `15-settings-agent` (`0.02`), `09-readings` (`0.07`), `03-chat-teach` (`0.15`), `02-practice-new` (`0.19`), `05-chat-notes` (`0.20`), `08-mistakes` (`0.21`), and `12-path-studio` (`0.24`). Learn's cards have heavier borders, extra padding/wrappers, or different row grouping than Twig's clean hairline-bordered `SettingsCard` / editorial list rows.
4. **Chat Transcript Clipping / Overlap (`no_clipping_or_overlap` = `0.14` on `03-chat-teach`, `0.20` on `04-chat-sidechat`):**
   - Only `03-chat-teach`, `04-chat-sidechat`, and `01-home` (`0.33`) scored below `0.60` on clipping/overlap. Likely caused by floating bottom dock / prediction banner / side-ask gutter / right-panel toggle overlapping transcript content or home composer controls.
5. **Extra `.lh-glass` Surfaces on Home (`glassCount: 6` vs `4`):**
   - Visible on `01-home` and every overlay opened from Home (`13`, `14`, `15`, `16`). Two extra elements carry `.lh-glass` in Learn compared to Twig's 4 glass chrome clusters on the graph canvas.

---

## 3. Surface-by-Surface Breakdown

### P0 — Lowest Parity (`< 1.50 / 5`)

#### `08-mistakes` — Mistakes Library (`1.13 / 5`, `controls_or_toolbar`)
- **Failing checks:** `layout_structure_matches` (0.03), `composer_or_controls_match` (0.05), `topbar_and_header_match` (0.06), `information_density_matches` (0.15), `typography_scale_and_fonts_match` (0.15), `cards_and_borders_match` (0.21).
- **Metric diffs:** `headingSize: 12.5px` (Learn) vs `null` (Twig); `headingFont: Source Sans 3` vs `null`.
- **Screenshots:** `/tmp/learn-deep-audit/learn/08-mistakes.png` vs `/tmp/learn-deep-audit/twig/08-mistakes.png`
- **Files to compare:**
  - Learn: [MistakesPage.tsx](file:///home/amogh/learnharness-strip/src/features/mistakes/ui/MistakesPage.tsx), [LogMistakeDialog.tsx](file:///home/amogh/learnharness-strip/src/features/mistakes/ui/LogMistakeDialog.tsx), [mistake-events.ts](file:///home/amogh/learnharness-strip/src/features/mistakes/ui/mistake-events.ts)
  - Twig: [mistakes-page.tsx](file:///home/amogh/Documents/twiglatest/components/mistakes-page.tsx), [app/mistakes/page.tsx](file:///home/amogh/Documents/twiglatest/app/mistakes/page.tsx)

#### `15-settings-agent` — Settings Studio — Agent (`1.32 / 5`, `missing_feature_chrome`)
- **Failing checks:** `cards_and_borders_match` (0.02), `composer_or_controls_match` (0.05), `information_density_matches` (0.05), `layout_structure_matches` (0.08).
- **Metric diffs:** `glassCount: 6` vs `4` (backdrop Home).
- **Screenshots:** `/tmp/learn-deep-audit/learn/15-settings-agent.png` vs `/tmp/learn-deep-audit/twig/15-settings-agent.png`
- **Files to compare:**
  - Learn: [agent-section.tsx](file:///home/amogh/learnharness-strip/components/settings/agent-section.tsx), [practice-rows.tsx](file:///home/amogh/learnharness-strip/components/settings/practice-rows.tsx)
  - Twig: [agent-section.tsx](file:///home/amogh/Documents/twiglatest/components/settings/agent-section.tsx), [practice-rows.tsx](file:///home/amogh/Documents/twiglatest/components/settings/practice-rows.tsx)

#### `09-readings` — Readings Library (`1.39 / 5`, `controls_or_toolbar`)
- **Failing checks:** `topbar_and_header_match` (0.02), `composer_or_controls_match` (0.04), `cards_and_borders_match` (0.07), `information_density_matches` (0.14), `layout_structure_matches` (0.23), `theme_colors_and_contrast_match` (0.37).
- **Metric diffs:** `headingSize: 12.5px` (Learn) vs `null` (Twig).
- **Screenshots:** `/tmp/learn-deep-audit/learn/09-readings.png` vs `/tmp/learn-deep-audit/twig/09-readings.png`
- **Files to compare:**
  - Learn: [ReadingsLibraryPage.tsx](file:///home/amogh/learnharness-strip/src/features/readings/ui/ReadingsLibraryPage.tsx), [ReadingDetailView.tsx](file:///home/amogh/learnharness-strip/src/features/readings/ui/ReadingDetailView.tsx), [ReadingRoutePage.tsx](file:///home/amogh/learnharness-strip/src/features/readings/ui/ReadingRoutePage.tsx)
  - Twig: [app/readings/page.tsx](file:///home/amogh/Documents/twiglatest/app/readings/page.tsx), [app/readings/[id]/page.tsx](file:///home/amogh/Documents/twiglatest/app/readings/[id]/page.tsx), [reading-view.tsx](file:///home/amogh/Documents/twiglatest/components/readings/reading-view.tsx), [readings-tray.tsx](file:///home/amogh/Documents/twiglatest/components/readings/readings-tray.tsx)

---

### P1 — Core Learning & Chat Surfaces (`1.50 – 1.99 / 5`)

#### `05-chat-notes` — Chat Right Panel (Notes) (`1.65 / 5`, `missing_feature_chrome`)
- **Failing checks:** `topbar_and_header_match` (0.03), `composer_or_controls_match` (0.17), `cards_and_borders_match` (0.20), `information_density_matches` (0.24), `sidebar_nav_grid_matches` (0.29), `theme_colors_and_contrast_match` (0.36), `layout_structure_matches` (0.42).
- **Screenshots:** `/tmp/learn-deep-audit/learn/05-chat-notes.png` vs `/tmp/learn-deep-audit/twig/05-chat-notes.png`
- **Files to compare:**
  - Learn: [ChatHeaderBar.tsx](file:///home/amogh/learnharness-strip/components/chat/ChatHeaderBar.tsx), [session-notes.css](file:///home/amogh/learnharness-strip/src/features/session-notes/ui/session-notes.css), `src/features/session-notes/ui/*`
  - Twig: [chat-top-bar.tsx](file:///home/amogh/Documents/twiglatest/components/chat/chat-top-bar.tsx), [notes-panel.tsx](file:///home/amogh/Documents/twiglatest/components/notes-panel.tsx), [notes-editor.tsx](file:///home/amogh/Documents/twiglatest/components/notes-editor.tsx)

#### `06-sentence-reader` — Sentence Reader Overlay (`1.72 / 5`, `controls_or_toolbar`)
- **Failing checks:** `topbar_and_header_match` (0.03), `composer_or_controls_match` (0.06), `information_density_matches` (0.15), `typography_scale_and_fonts_match` (0.17), `layout_structure_matches` (0.18), `cards_and_borders_match` (0.30). *(Zero TTS is intentional; focus on top bar, bottom navigation/spotlight/typography controls, and centered sentence stage geometry.)*
- **Screenshots:** `/tmp/learn-deep-audit/learn/06-sentence-reader.png` vs `/tmp/learn-deep-audit/twig/06-sentence-reader.png`
- **Files to compare:**
  - Learn: [SentenceReaderOverlay.tsx](file:///home/amogh/learnharness-strip/src/features/sentence-reader/ui/SentenceReaderOverlay.tsx)
  - Twig: [sentence-reader.tsx](file:///home/amogh/Documents/twiglatest/components/sentence-reader.tsx)

#### `03-chat-teach` — Teach Chat Transcript (`1.81 / 5`, `missing_feature_chrome`)
- **Failing checks:** `topbar_and_header_match` (0.03), `no_clipping_or_overlap` (0.14), `information_density_matches` (0.15), `cards_and_borders_match` (0.16), `sidebar_nav_grid_matches` (0.16), `typography_scale_and_fonts_match` (0.17), `composer_or_controls_match` (0.17), `layout_structure_matches` (0.18).
- **Screenshots:** `/tmp/learn-deep-audit/learn/03-chat-teach.png` vs `/tmp/learn-deep-audit/twig/03-chat-teach.png`
- **Files to compare:**
  - Learn: [ChatHeaderBar.tsx](file:///home/amogh/learnharness-strip/components/chat/ChatHeaderBar.tsx), [ChatTranscript.tsx](file:///home/amogh/learnharness-strip/components/chat/ChatTranscript.tsx), [chat-helpers.ts](file:///home/amogh/learnharness-strip/components/chat/chat-helpers.ts), [message.tsx](file:///home/amogh/learnharness-strip/components/ai-elements/message.tsx)
  - Twig: [chat-top-bar.tsx](file:///home/amogh/Documents/twiglatest/components/chat/chat-top-bar.tsx), [app/chat/[id]/page.tsx](file:///home/amogh/Documents/twiglatest/app/chat/[id]/page.tsx)

#### `12-path-studio` — Learning Path Studio (`1.85 / 5`, `missing_feature_chrome`)
- **Failing checks:** `topbar_and_header_match` (0.03), `information_density_matches` (0.13), `layout_structure_matches` (0.19), `cards_and_borders_match` (0.24), `composer_or_controls_match` (0.27), `sidebar_nav_grid_matches` (0.32), `typography_scale_and_fonts_match` (0.33), `theme_colors_and_contrast_match` (0.46).
- **Metric diffs:** `headingSize: 16px` (Learn) vs `32px` (Twig).
- **Screenshots:** `/tmp/learn-deep-audit/learn/12-path-studio.png` vs `/tmp/learn-deep-audit/twig/12-path-studio.png`
- **Files to compare:**
  - Learn: [PathStudioPage.tsx](file:///home/amogh/learnharness-strip/src/features/learning-path/ui/PathStudioPage.tsx), [TopologyMap.tsx](file:///home/amogh/learnharness-strip/src/features/learning-path/ui/TopologyMap.tsx), [NodeCommandCenter.tsx](file:///home/amogh/learnharness-strip/src/features/learning-path/ui/NodeCommandCenter.tsx), [learning-path.css](file:///home/amogh/learnharness-strip/src/features/learning-path/ui/learning-path.css)
  - Twig: `/home/amogh/Documents/twiglatest/plugins/learning-path/` (`path-studio.ts`, `topology-map.ts`, `node-inspector.ts`, `styles.css`)

#### `07-chat-practice` — Practice v2 Active Session (`1.86 / 5`, `missing_feature_chrome`)
- **Failing checks:** `topbar_and_header_match` (0.02), `layout_structure_matches` (0.05), `composer_or_controls_match` (0.16), `information_density_matches` (0.16), `typography_scale_and_fonts_match` (0.22), `cards_and_borders_match` (0.24), `sidebar_nav_grid_matches` (0.48).
- **Screenshots:** `/tmp/learn-deep-audit/learn/07-chat-practice.png` vs `/tmp/learn-deep-audit/twig/07-chat-practice.png`
- **Files to compare:**
  - Learn: [ChatHeaderBar.tsx](file:///home/amogh/learnharness-strip/components/chat/ChatHeaderBar.tsx), [practice-toolbar.tsx](file:///home/amogh/learnharness-strip/components/practice-toolbar.tsx), [practice-dock.tsx](file:///home/amogh/learnharness-strip/components/practice-dock.tsx), [practice-cards.tsx](file:///home/amogh/learnharness-strip/components/practice-cards.tsx)
  - Twig: [chat-top-bar.tsx](file:///home/amogh/Documents/twiglatest/components/chat/chat-top-bar.tsx), [practice-toolbar.tsx](file:///home/amogh/Documents/twiglatest/components/practice-toolbar.tsx), [practice-dock.tsx](file:///home/amogh/Documents/twiglatest/components/practice-dock.tsx), [practice-cards.tsx](file:///home/amogh/Documents/twiglatest/components/practice-cards.tsx)

---

### P2 — Medium Parity (`2.00 – 2.50 / 5`)

#### `16-command-palette` — Command Palette (`2.08 / 5`, `glass_or_surfaces`)
- **Failing checks:** `layout_structure_matches` (0.33), `composer_or_controls_match` (0.35), `glass_and_elevation_match` (0.42), `topbar_and_header_match` (0.46).
- **Metric diffs:** `glassCount: 6` vs `4`.
- **Screenshots:** `/tmp/learn-deep-audit/learn/16-command-palette.png` vs `/tmp/learn-deep-audit/twig/16-command-palette.png`
- **Files to compare:**
  - Learn: [command-palette.tsx](file:///home/amogh/learnharness-strip/components/command-palette.tsx)
  - Twig: [command-palette.tsx](file:///home/amogh/Documents/twiglatest/components/command-palette.tsx)

#### `04-chat-sidechat` — Inline Per-Element Side Chat (`2.15 / 5`, `missing_feature_chrome`)
- **Failing checks:** `topbar_and_header_match` (0.04), `cards_and_borders_match` (0.20), `no_clipping_or_overlap` (0.20), `typography_scale_and_fonts_match` (0.21), `composer_or_controls_match` (0.23), `layout_structure_matches` (0.30), `information_density_matches` (0.32), `sidebar_nav_grid_matches` (0.35). *(Inherits `03-chat-teach` header/transcript issues plus inline card styling.)*
- **Screenshots:** `/tmp/learn-deep-audit/learn/04-chat-sidechat.png` vs `/tmp/learn-deep-audit/twig/04-chat-sidechat.png`
- **Files to compare:**
  - Learn: [InlineSideChat.tsx](file:///home/amogh/learnharness-strip/src/features/side-chats/ui/InlineSideChat.tsx)
  - Twig: [side-chat.tsx](file:///home/amogh/Documents/twiglatest/components/side-chat.tsx)

#### `02-practice-new` — New Practice Session + Draft Dials (`2.19 / 5`, `typography_or_fonts`)
- **Failing checks:** `typography_scale_and_fonts_match` (0.04), `composer_or_controls_match` (0.11), `cards_and_borders_match` (0.19), `information_density_matches` (0.19), `topbar_and_header_match` (0.47), `layout_structure_matches` (0.48).
- **Screenshots:** `/tmp/learn-deep-audit/learn/02-practice-new.png` vs `/tmp/learn-deep-audit/twig/02-practice-new.png`
- **Files to compare:**
  - Learn: [new-session.tsx](file:///home/amogh/learnharness-strip/components/new-session.tsx), [practice-toolbar.tsx](file:///home/amogh/learnharness-strip/components/practice-toolbar.tsx)
  - Twig: [new-session.tsx](file:///home/amogh/Documents/twiglatest/components/new-session.tsx), [practice-toolbar.tsx](file:///home/amogh/Documents/twiglatest/components/practice-toolbar.tsx)

#### `11-paths-library` — Learning Paths Library (`2.50 / 5`, `missing_feature_chrome`)
- **Failing checks:** `theme_colors_and_contrast_match` (0.02), `topbar_and_header_match` (0.04), `composer_or_controls_match` (0.29), `cards_and_borders_match` (0.38).
- **Metric diffs:** `headingSize: 25px` (Learn) vs `32px` (Twig).
- **Screenshots:** `/tmp/learn-deep-audit/learn/11-paths-library.png` vs `/tmp/learn-deep-audit/twig/11-paths-library.png`
- **Files to compare:**
  - Learn: [PathsLibraryPage.tsx](file:///home/amogh/learnharness-strip/src/features/learning-path/ui/PathsLibraryPage.tsx), [learning-path.css](file:///home/amogh/learnharness-strip/src/features/learning-path/ui/learning-path.css)
  - Twig: `/home/amogh/Documents/twiglatest/plugins/learning-path/library-view.ts` & `styles.css`

---

### P3 — Closest to Parity (`>= 2.65 / 5`)

#### `01-home` — Home & Knowledge Graph (`2.68 / 5`, `missing_feature_chrome`)
- **Failing checks:** `topbar_and_header_match` (0.08), `composer_or_controls_match` (0.18), `information_density_matches` (0.25), `no_clipping_or_overlap` (0.33), `sidebar_nav_grid_matches` (0.35), `cards_and_borders_match` (0.36), `layout_structure_matches` (0.42).
- **Metric diffs:** `glassCount: 6` (Learn) vs `4` (Twig).
- **Screenshots:** `/tmp/learn-deep-audit/learn/01-home.png` vs `/tmp/learn-deep-audit/twig/01-home.png`
- **Files to compare:**
  - Learn: [HomePage.tsx](file:///home/amogh/learnharness-strip/client/pages/HomePage.tsx) / `components/knowledge-graph*`, [composer-shell.tsx](file:///home/amogh/learnharness-strip/components/composer-shell.tsx)
  - Twig: [app/page.tsx](file:///home/amogh/Documents/twiglatest/app/page.tsx), [composer-shell.tsx](file:///home/amogh/Documents/twiglatest/components/composer-shell.tsx)

#### `13-settings-providers` — Settings Studio — Providers (`2.96 / 5`, `missing_feature_chrome`)
- **Failing checks:** `layout_structure_matches` (0.33), `composer_or_controls_match` (0.39), `information_density_matches` (0.47).
- **Screenshots:** `/tmp/learn-deep-audit/learn/13-settings-providers.png` vs `/tmp/learn-deep-audit/twig/13-settings-providers.png`
- **Files to compare:**
  - Learn: [keys-section.tsx](file:///home/amogh/learnharness-strip/components/settings/keys-section.tsx)
  - Twig: [keys-section.tsx](file:///home/amogh/Documents/twiglatest/components/settings/keys-section.tsx)

#### `14-settings-appearance` — Settings Studio — Appearance (`3.66 / 5`, `missing_feature_chrome`)
- **Failing checks:** None below `0.50`! (Lowest: `sidebar_nav_grid_matches` 0.54, `composer_or_controls_match` 0.55 — mostly background Home sidebar missing Review).
- **Screenshots:** `/tmp/learn-deep-audit/learn/14-settings-appearance.png` vs `/tmp/learn-deep-audit/twig/14-settings-appearance.png`

---

## 4. Execution Plan (Ready for Future Waves)

Execute in **5 disjoint, parallelizable waves** (each wave touches non-overlapping files, runs `npm run typecheck && node scripts/ui-check.mjs --strict`, rebuilds via `learn-rebuild`, and re-runs `deep-audit-decision2.mjs` targeting **`>= 4.0 / 5`** on every touched surface):

### Wave A — Chat Shell, Transcript, Side Chat & Notes (`03`, `04`, `05`, `07`)
- **Goal:** Match Twig's `components/chat/chat-top-bar.tsx` in `components/chat/ChatHeaderBar.tsx`, resolve transcript clipping/overlap (`no_clipping_or_overlap` `0.14 → >0.85`), align `ChatTranscript.tsx` + `InlineSideChat.tsx` card borders/spacing, align `practice-toolbar.tsx` / `practice-dock.tsx` in active practice sessions, and match Twig's `notes-panel.tsx` header & toolbar in `src/features/session-notes/ui/`.
- **Target uplift:** `03-chat-teach` (1.81 → ≥4.0), `04-chat-sidechat` (2.15 → ≥4.0), `05-chat-notes` (1.65 → ≥4.0), `07-chat-practice` (1.86 → ≥4.0).

### Wave B — Mistakes & Readings Libraries (`08`, `09`, `10`)
- **Goal:** Replace the `12.5px` TopBar `h1` and heavy card chrome on `MistakesPage.tsx` and `ReadingsLibraryPage.tsx` with Twig's exact `mistakes-page.tsx` and `app/readings/page.tsx` layout, filter toolbars, subject sidebar, and card density. Also fix `discoverIds()` in the audit harness to capture `10-reading-detail`.
- **Target uplift:** `08-mistakes` (1.13 → ≥4.0), `09-readings` (1.39 → ≥4.0), `10-reading-detail` (new → ≥4.0).

### Wave C — Learning Paths Library & Studio (`11`, `12`)
- **Goal:** Align `PathsLibraryPage.tsx` (`headingSize: 25px → 32px`, card contrast/theme tokens, filter bar) and `PathStudioPage.tsx` (`headingSize: 16px → 32px`, TopBar chrome, inspector density & node card borders) with Twig's `plugins/learning-path/` UI while preserving Learn's file-linking & workspace pane.
- **Target uplift:** `11-paths-library` (2.50 → ≥4.0), `12-path-studio` (1.85 → ≥4.0).

### Wave D — Sentence Reader & New Practice Draft (`06`, `02`)
- **Goal:** Align `SentenceReaderOverlay.tsx` top bar, bottom navigation/spotlight/typography toolbar, and stage typography with Twig's `components/sentence-reader.tsx` (keeping zero TTS). Align `new-session.tsx` Practice mode heading typography (`0.04` fail) and `PracticeDraftDials` spacing/borders with Twig's `components/new-session.tsx`.
- **Target uplift:** `06-sentence-reader` (1.72 → ≥4.0), `02-practice-new` (2.19 → ≥4.0).

### Wave E — Settings Agent/Providers, Home Glass & Command Palette (`15`, `13`, `01`, `16`)
- **Goal:** Align `components/settings/agent-section.tsx` (`cards` 0.02, `controls` 0.05) and `keys-section.tsx` with Twig's `components/settings/` row/card grouping; reduce Home `.lh-glass` count from `6 → 4` and align Home topbar/composer chrome (`01-home`); align `command-palette.tsx` modal surface/glass & row layout (`16-command-palette`).
- **Target uplift:** `15-settings-agent` (1.32 → ≥4.0), `13-settings-providers` (2.96 → ≥4.0), `01-home` (2.68 → ≥4.0), `16-command-palette` (2.08 → ≥4.0).
