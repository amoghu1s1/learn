import { readFileSync } from "node:fs";
import type { ServerFeature } from "../server-types.ts";
import { createReadingTools } from "./tool.ts";
import { readingsRoutes } from "./routes.ts";

export * from "./contract.ts";
export {
	createSqliteReadingsStore,
	type CreateDiscussionRecordInput,
	type CreateReadingRecordInput,
	type ReadingsStore,
	type UpdateReadingRecordPatch,
} from "./store.ts";
export {
	composeDiscussionSystemPrompt,
	composeReadingSystemPrompt,
	discussionTaskText,
	readingTaskText,
	resolveReadingsEngine,
	runPassageDiscussionReply,
	runReadingGeneration,
	type ReadingRunnerDeps,
} from "./subagent.ts";
export {
	createReadingTools,
	SUGGEST_READING_ACK,
	SUGGEST_READING_TOOL,
	type SuggestReadingToolContext,
} from "./tool.ts";
export { createReadingsRoutes, readingsRoutes, type CreateReadingsRoutesOptions } from "./routes.ts";

const READINGS_PROMPT = readFileSync(new URL("./prompt.md", import.meta.url), "utf8").trim();

export const readingsServer: ServerFeature = {
	id: "readings",
	mountRoutes: (app) => {
		app.route("/api/readings", readingsRoutes);
	},
	chatTools: ({ chatId, kind }) => {
		if (kind !== "teach" && kind !== "practice") return {};
		return createReadingTools({ chatId });
	},
	chatPrompt: ({ kind }) => {
		if (kind !== "teach" && kind !== "practice") return null;
		return READINGS_PROMPT;
	},
};
