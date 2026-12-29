# Adding a Feature

Features live as self-contained vertical slices under `src/features/<name>/`. Core shell files stay thin: you register a feature once on the server and once on the client, without editing `components/chat.tsx` or `src/server/http/app.ts`.

## Folder Layout

```text
src/features/<name>/
  contract.ts     # Pure TypeBox schemas, types, constants (browser-safe)
  store.ts        # SQLite/persistence adapter (Node-only)
  routes.ts       # Hono sub-app router (Node-only)
  tool.ts         # Optional Pi agent tool definition (Node-only)
  index.ts        # Server barrel exporting `ServerFeature` (Node-only)
  ui/
    index.ts      # Client barrel exporting `ClientFeature` (browser-safe)
    *.tsx         # Feature components (dock, tab, card, etc.)
```

Only create the files a feature actually needs. Use `src/features/coding-questions/` and `src/features/session-notes/` as live references.

## 1. Database Migration (if needed)

Append a new entry to `MIGRATIONS` in `src/store/sqlite/schema.ts` with the next integer `version`:

```ts
{
	version: 2,
	name: "my_feature_tables",
	sql: `
		CREATE TABLE IF NOT EXISTS my_feature_items (
			id TEXT PRIMARY KEY,
			chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
			payload_json TEXT NOT NULL
		);
	`,
}
```

Migrations run automatically on startup and are tracked with `PRAGMA user_version`. Never modify an existing migration after it has shipped.

## 2. Register on the Server

Export a `ServerFeature` from `src/features/<name>/index.ts` and add 1 import + 1 entry to `SERVER_FEATURES` in `src/features/server-registry.ts`:

```ts
import type { ServerFeature } from "../server-types.ts";
import { myFeatureRoutes } from "./routes.ts";

export const myFeatureServer: ServerFeature = {
	id: "my-feature",
	mountRoutes: (app) => {
		app.route("/api/my-feature", myFeatureRoutes);
	},
	// Optional hooks (only add what you use):
	// teacherTools: (ctx) => ({ my_tool: createMyTool(ctx) }),
	// practiceTools: () => ({ ... }),
	// prompts: { teacher: "...", practice: "..." },
	// onDeleteChat: (chatId) => ...,
};
```

`createHonoApp()` mounts every entry in `SERVER_FEATURES` automatically.

## 3. Register on the Client

Export a `ClientFeature` from `src/features/<name>/ui/index.ts` and add 1 import + 1 entry to `CLIENT_FEATURES` in `src/features/client-registry.ts`:

```ts
import type { ClientFeature } from "../../client-types.ts";
import { MyFeatureTab } from "./MyFeatureTab.tsx";

export const myFeatureClient: ClientFeature = {
	id: "my-feature",
	rightPanelTabs: [
		{ id: "my-feature", label: "My Feature", Component: MyFeatureTab },
	],
	// Optional: questionRenderers, toolRenderers, selectionActions, shortcuts
};
```

## 4. Import Boundaries & Rule of 2

- **Rule of 2:** Only add a new hook to `ServerFeature` or `ClientFeature` when 2+ features genuinely need it. Keep feature internals local until then.
- **ESLint client/server boundary:** `eslint.config.mjs` enforces that `components/**` and `client/**` only import `@/src/core`, `src/features/client-registry.ts`, `src/features/client-types.ts`, `src/features/*/contract.ts`, `src/features/*/test-result.ts`, and `src/features/*/ui/**`. Modules under `src/features/*/ui/**` must never import `../store`, `../routes`, `../runner`, `../tool`, `../index`, or `node:*`.

## 5. Chat Context Hygiene

Inside feature UI components, consume `useChatActions()` / `useOptionalChatActions()` or the narrow slice hook you need (`useChatStatus()`, `useChatJobs()`, `useChatTree()`, `useRightPanel()`). **Do not call `useChatMessages()`** outside `ChatTranscript` — streaming tokens only notify `messages` subscribers, keeping right-panel tabs and docks at 0 re-renders during streaming.
