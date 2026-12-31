import { readFileSync } from "node:fs";
import type { ServerFeature } from "../server-types.ts";
import { getDb } from "../../store/sqlite/index.ts";
import { createSqliteMistakesStore, type MistakesStore } from "./store.ts";
import { createMistakeTools, getPathNodeIdFromDb } from "./tool.ts";
import { mistakesRoutes } from "./routes.ts";

export * from "./contract.ts";
export {
	createSqliteMistakesStore,
	MistakeNotFoundError,
	MistakeRestoreExpiredError,
	type MistakesStore,
} from "./store.ts";
export {
	createMistakeTools,
	evaluateStrictTeachBar,
	extractPracticeEnrichment,
	LIST_MISTAKES_TOOL,
	PROPOSE_MISTAKE_TOOL,
} from "./tool.ts";

const MISTAKES_PROMPT = readFileSync(new URL("./prompt.md", import.meta.url), "utf8").trim();

let cachedStore: { db: unknown; store: MistakesStore } | undefined;

function getStore(): MistakesStore {
	const db = getDb();
	if (!cachedStore || cachedStore.db !== db) {
		cachedStore = { db, store: createSqliteMistakesStore(db) };
	}
	return cachedStore.store;
}

export const mistakesServer: ServerFeature = {
	id: "mistakes",
	mountRoutes: (app) => {
		app.route("/api/mistakes", mistakesRoutes);
	},
	chatTools: ({ chatId, kind, getMessages }) => {
		if (kind !== "practice" && kind !== "teach") return {};
		return createMistakeTools({
			store: getStore(),
			chatId,
			kind,
			getMessages,
			// LP-C / P0 #8: resolve the Learning Path node for this chat so
			// Practice (and Teach) mistakes carry `pathNodeId`.
			getPathNodeId: () => getPathNodeIdFromDb(getDb(), chatId),
		});
	},
	chatPrompt: ({ kind }) => {
		if (kind !== "practice" && kind !== "teach") return null;
		return MISTAKES_PROMPT;
	},
};
