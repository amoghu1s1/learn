import { readFileSync } from "node:fs";
import type { ServerFeature } from "../server-types.ts";
import { getDb } from "../../store/sqlite/index.ts";
import { buildChildBriefPrompt } from "./framework.ts";
import { createLearningPathRoutes, learningPathRoutes } from "./routes.ts";
import { createSqliteLearningPathStore, type LearningPathStore } from "./store.ts";
import { createLearningPathTools } from "./tool.ts";

export * from "./contract.ts";
export * from "./framework.ts";
export { createSqliteLearningPathStore, type LearningPathStore, type NodeSearchResult } from "./store.ts";
export {
	CREATE_LEARNING_PATH_TOOL,
	createLearningPathTools,
	GET_NODE_BRIEF_TOOL,
	GET_PATH_HEALTH_TOOL,
	PROPOSE_PIVOT_TOOL,
	SAVE_PATH_ARTIFACT_TOOL,
	SET_NODE_STATUS_TOOL,
	UPDATE_LEARNING_PATH_TOOL,
	type LearningPathToolContext,
} from "./tool.ts";
export { createLearningPathRoutes, learningPathRoutes, type CreateLearningPathRoutesOptions } from "./routes.ts";

const ARCHITECT_PROMPT = readFileSync(new URL("./prompt.md", import.meta.url), "utf8").trim();

let cachedStore: { db: unknown; store: LearningPathStore } | undefined;

function getStore(): LearningPathStore {
	const db = getDb();
	if (!cachedStore || cachedStore.db !== db) {
		cachedStore = { db, store: createSqliteLearningPathStore(db) };
	}
	return cachedStore.store;
}

export const learningPathServer: ServerFeature = {
	id: "learning-path",
	mountRoutes: (app) => {
		app.route("/api/learning-paths", learningPathRoutes);
	},
	chatTools: ({ chatId, kind }) => {
		return createLearningPathTools({ store: getStore(), chatId, kind });
	},
	chatPrompt: ({ chatId, kind }) => {
		const store = getStore();
		if (kind === "architect") {
			const existing = store.getPathByArchitectChat(chatId);
			if (!existing) return ARCHITECT_PROMPT;
			return [
				ARCHITECT_PROMPT,
				`## Linked Learning Path\nRefining "${existing.title}" (id: ${existing.id}), ${existing.nodes.length} node(s). Call \`get_path_health\` before proposing pivots.`,
			].join("\n\n");
		}
		if (kind === "teach" || kind === "practice") {
			const link = store.getChatLink(chatId);
			if (!link) return null;
			const cc = store.getNodeCommandCenter(link.node.id);
			const interleavedTitles = link.node.interleaveIds
				.map((id) => store.getNode(id)?.title)
				.filter((t): t is string => Boolean(t));
			return buildChildBriefPrompt({
				path: link.path,
				node: link.node,
				interleavedTitles,
				watchpoints: cc?.unresolvedMistakes ?? [],
			});
		}
		return null;
	},
};
