# Learn

Fast, lean, single-user personal learning OS forked from LearnHarness + Twig.

- **Stack:** Vite 8 + React 19 SPA (`wouter`), Node 26 + Hono HTTP/SSE server, persistent SQLite (WAL + 5 FTS5 indexes), Tailwind v4 CSS-first design system (11 WCAG AA themes, in-house SVG icon kit).
- **Features:** Probe → Plan → Teach, **Practice v2** (4 dials, multi-format docks, deterministic ledger), **Unified Mistakes** (`propose_mistake`, FTS5, drill handoff), **Readings + Passage Discuss**, **Learning Paths** (native `architect` chat, Topology/Lanes studio, file-linked source spine, Node Command Center), **Inline Side Chats** (Fast default + 1-click Strong retry), **Universal Sentence Reader** (`Mod+R`), **Inline SVGs** (3-tier anti-sabotage routing + `visual`/`demo` escalation), Knowledge Graph, and **`Cmd+K` Global Search**.
- **Architecture:** Zero Electron, zero Next.js, zero plugin runtime. Features live as self-contained vertical slices under `src/features/<name>/` (see [docs/adding-a-feature.md](docs/adding-a-feature.md)).

## Commands

```bash
npm run dev          # Vite (:3000) + Hono (:3001)
npm run build        # Build dist/client/ (~1.1s)
npm run start        # Single-process prod server
learn-rebuild        # Rebuild + restart systemd learn.service (:3042)
```

## Checks

```bash
npm run typecheck
npm run lint
node scripts/ui-check.mjs --strict
npm test
```

## Personal Install

- **Live service:** `systemctl --user status learn.service` (`http://127.0.0.1:3042`)
- **Data directory:** `~/.local/share/learn/learnharness.db`
- **Desktop launcher:** `~/.local/share/applications/learn.desktop`
