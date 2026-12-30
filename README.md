# Learn

**A fast, lean, single-user agent harness for learning.**

Learn uses AI agents to probe your starting understanding, plan a lesson dependency map, teach one reasoning step at a time, and run adaptive practice—backed by a persistent knowledge graph and local SQLite storage.

![Learn teaching session](docs/assets/teaching-session.png)

## How it works

1. **Measure.** Before teaching, the prober finds where your understanding ends on each prerequisite. Your answers, confidence, and thinking show it where to start.
2. **Plan.** The teacher builds a dependency DAG from that starting point to your goal, adapting as your understanding changes.
3. **Teach.** Each step builds on what you already understand through predictions, explanations, multiple-choice quizzes, free-recall explanations, and interactive coding exercises.
4. **Practice.** Separate practice sessions pose varied problems where the right knowledge must come to mind without being named first.

**Think out loud.** Thinking fields let you explain your reasoning, uncertainties, and reactions in your own words (typed or dictated).

**Bring your files.** Drag and drop files into the composer, use the paperclip picker (uploads locally to `data/attachments/`), or paste any local file path directly. The agent can read files, inspect PDFs, display and annotate your images or cropped PDF figures, research questions in the background, and build headlessly verified interactive HTML demos.

## Knowledge that carries forward

What you learn accumulates as objective propositions and reasoning chains in a persistent knowledge graph, with links back to source sessions and imported notes.

![Learn knowledge graph](docs/assets/knowledge-graph.png)

## Stack

- **Frontend:** Vite + React 19 SPA (`wouter` router, Tailwind CSS v4, CodeMirror 6, KaTeX, Shiki, Mermaid via `pele` + `temml`, D3 graph canvas)
- **Backend:** Node 26 + Hono (`@hono/node-server`) HTTP/SSE server
- **Storage:** Persistent SQLite via built-in `node:sqlite` (WAL mode + FTS5 full-text search across chats, messages, session notes, and graph nodes, with `PRAGMA user_version` migrations) + separate `auth.json` (`0600`) for API keys
- **Agent SDK:** Pi (`@earendil-works/pi-agent-core`, `@earendil-works/pi-ai`) supporting BYOK API keys, [Antigravity ACP](docs/antigravity-acp.md), and [Custom OpenAI-compatible endpoints](docs/custom-providers.md)
- **Vertical-slice features:** `src/features/coding-questions/` (inline coding exercises + local test runner) and `src/features/session-notes/` (side-by-side Markdown notes per session)

## Quick start

Requires **Node 26+** (and system Chromium/Chrome for headless demo verification).

```bash
npm install
npm run dev        # Vite (:3000) + Hono API (:3001)
```

For production (single-process Hono server serving `dist/client/` + `/api/*` on `http://localhost:3000`):

```bash
npm run build
npm start
```

Open **Settings → Providers** to configure your API keys, Antigravity ACP, or a custom OpenAI-compatible endpoint, then assign your **Strong**, **Cheap**, and **Vision** model slots.

## Verification

```bash
npm run typecheck  # tsc --noEmit
npm run lint       # ESLint import boundaries
npm test           # node:test suite via tsx
npm run build      # Vite production bundle
```

## Documentation

- [Documentation index](docs/README.md)
- [Getting started](docs/getting-started.md)
- [Development](docs/development.md)
- [Architecture](docs/architecture.md)
- [Adding a feature](docs/adding-a-feature.md)
- [Keyboard shortcuts](docs/keyboard.md)
- [Themes](docs/themes.md)

## License

[AGPL-3.0](LICENSE) — personal fork of [LearnHarness](https://github.com/amosblomqvist/learnharness).
