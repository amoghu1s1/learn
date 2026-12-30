# Phase 6: Twig UI & Design System Import Plan

> **Source repo:** `/home/amogh/Documents/twiglatest` (Twig `v0.10.1`)
> **Target repo:** `/home/amogh/learnharness-strip` (Learn — Vite + React 19 SPA + Node 26/Hono + SQLite + vertical-slice features)
> **Execution constraint:** Antigravity Helium (`gemini-helium`, `thought_level: medium`) agents only; quota-rationed with strictly disjoint parallel waves.

---

## Architecture & Vite Adaptation Rules

Every ported file from `/home/amogh/Documents/twiglatest` must follow these rules:
1. **No Next.js:** Replace `next/link` and `next/navigation` with `@/components/navigation`; replace `next/dynamic` with `React.lazy` or direct static imports.
2. **No Electron:** Strip `window.lhDesktop`, `window.lh`, `.lh-drag`, macOS traffic-light gutters, `x-twig-desktop` headers, and Electron auto-updater UI.
3. **No cut features:** Omit Claude Code (`claude-code-status.tsx`), plugin system (`plugins-section.tsx`, `plugin-settings-page.tsx`, `PluginCodeBlock`, `plugin-worker-card.tsx`), ChatGPT subscriptions (`chatgpt-connection.tsx`, `subscription-connections.tsx`), and local Parakeet STT.
4. **Preserve Learn's Phase 4/5 invariants:**
   - Keep `client/globals.css` importing `../src/features/coding-questions/ui/coding-questions.css`, `../src/features/session-notes/ui/session-notes.css`, `--font-jetbrains`, `--font-sans3`, and `@keyframes lh-shimmer`.
   - Keep `components/chat/ChatSessionContext.tsx` split (`ChatActionsContext` + `useSyncExternalStore` slices) so streaming tokens never re-render `RightPanelHost` / `ChatComposer` / `DockOverlay`.
   - Keep ESLint client/server boundary (`src/features/*/ui/**` never imports server modules).

---

## Execution Waves

### Wave UI-1 — Token Foundation, WCAG AA Themes & Mechanical Guardrail
**Owner:** Antigravity (`antigravity`, `gemini-helium`, `medium`)
- Copy `docs/design-system.md` from Twig, updating scan roots to `client/`, `components/`, and `src/features/`.
- Replace `client/globals.css` with Twig's 770-line CSS-first Tailwind v4 design system (`@theme inline` ladder, non-inline `@theme` runtime fonts, `.lh-surface-sunken`/`.lh-surface-pop`/`.lh-surface-dialog`/`.lh-glass`, `.lh-enter-pop`/`.lh-enter-rise`, `*:focus-visible` in `@layer base`), preserving Learn's feature CSS imports, `--font-jetbrains`/`--font-sans3`, and `@keyframes lh-shimmer`.
- Port Twig's `src/core/themes.ts` (11 WCAG AA presets + `themeVars()`). Sync any new `AppearanceSettings` fields in `src/core/settings.ts` if needed (backward-compatible).
- Add a tiny synchronous zero-FOUC `<script>` in `index.html` reading cached theme vars from `localStorage["lh:theme-cache"]` (falling back to `window.__LH_BOOT__` in prod) and update `components/settings/appearance.tsx` to persist `lh:theme-cache` on theme apply.
- Port `scripts/ui-check.mjs` (pointing `ROOTS` at `["client", "components", "src/features"]`) and `tests/theme-contrast.test.ts`; update `tests/themes.test.ts` and `tests/appearance-palette.test.ts` to read `client/globals.css`.
- **Gate:** `npx tsx --test tests/theme-contrast.test.ts tests/themes.test.ts tests/appearance-palette.test.ts` + `npm run typecheck`.

### Wave UI-2A — In-House SVG Icon Kit & Shared Primitives (Parallel with UI-1)
**Owner:** Antigravity 2 (`antigravity_antigravity_2`, `gemini-helium`, `medium`)
- Port `components/icons.tsx` from Twig (`SvgIcon` type).
- Port all 12 primitives in `components/ui/`: `button.tsx`, `button-group.tsx`, `chip-button.tsx`, `collapsible.tsx`, `glyph-mark.tsx`, `hint.tsx`, `input.tsx`, `segmented-control.tsx`, `separator.tsx`, `status-badge.tsx`, `textarea.tsx`, `tooltip.tsx`.
- Port `components/composer-shell.tsx`, `components/top-bar.tsx` (stripped of Electron `.lh-drag` / traffic-light padding), and `components/settings/controls.tsx` (`Toggle`, `SettingsCard`, `SettingsRow`).
- **Gate:** `npm run typecheck` (new primitives compile cleanly).

### Wave UI-2B — Full `lucide-react` Removal
**Owner:** Antigravity (`antigravity`, `gemini-helium`, `medium`)
- Migrate all remaining `lucide-react` imports across `components/`, `client/`, and `src/features/*/ui/` to `@/components/icons` (`SvgIcon`).
- Remove `lucide-react` from `package.json` and update `package-lock.json`.
- **Gate:** `npm run typecheck`, `npm run build`, and `grep` confirming `0` `lucide-react` / `LucideIcon` references.

### Wave UI-3 — Settings Studio & Live Appearance Studio
**Owner:** Antigravity 2 (`antigravity_antigravity_2`, `gemini-helium`, `medium`)
- Port Twig's searchable Settings Studio (`components/settings/settings-dialog.tsx`, replacing `next/dynamic` with static/`React.lazy` imports) and Live Appearance Studio (`appearance-section.tsx`, `appearance.tsx`, `theme-cards.tsx`, `mode-cards.tsx`).
- Port Twig's visual upgrades for surviving settings sections (`keys-section.tsx`, `antigravity-status.tsx`, `agent-section.tsx`, `keyboard-section.tsx`, `model-menu.tsx`, `cache-retention-menu.tsx`, `connection-controls.tsx`, `search-menu-list.tsx`), omitting all cut features (Claude Code, plugins, Electron updater, ChatGPT subscriptions).
- **Gate:** `npm run typecheck`, `npm run lint`, settings UI tests passing, `npm run build`.

### Wave UI-4 — `InlineSvgFigure`, Graph Atmosphere, Chat/UI Polish & Strict Gate
**Owner:** Antigravity (`antigravity`, `gemini-helium`, `medium`)
- Port `components/artifacts/inline-svg-figure.tsx`, `use-artifact-invert.ts`, and `download-menu.tsx` (unifying inline SVG rendering, light-theme invert matte, and PNG export across Markdown/Teach/Practice).
- Port Twig's `components/graph-canvas.ts` Wave 3 atmosphere (dot grid, neighborhood focus dimming, selection ring, node halos).
- Apply Twig's Wave 3/4 polish onto `components/chat/`, `components/`, `client/`, and `src/features/*/ui/`, eliminating all `ui-check.mjs --strict` violations (`arbitraryTextPx`, `arbitraryRounded`, `competingShadows`, `darkOverrides`, `lucideIconAlias`, `rawTailwindPalette`, `subAaMutedText`).
- **Final Gate:**
  - `node scripts/ui-check.mjs --strict` → **0 violations**
  - `npm run typecheck` → **0 errors**
  - `npm run lint` → **0 errors**
  - `LH_DATA_DIR=$(mktemp -d) npm test` → **all passing**
  - `npm run build` → **0 errors, 0 Node-externalization warnings**

---

## Optional Follow-Up: Wave UI-5 (Confirm Before Running)

After Wave UI-4 lands green, confirm which optional standalone Twig surfaces to add as vertical slices:
1. **Command Palette (`Cmd+K`)** — `components/command-palette.tsx` wired to Learn's unified SQLite FTS5 `/api/fts-search` + quick actions.
2. **Read by Sentence** — `components/sentence-reader.tsx` + `src/core/sentence-reader.ts`.
3. **Scratchpad & Calculator** — `components/scratchpad/` + `components/calculator/` registered via `CLIENT_FEATURES` into `RightPanelHost`.
