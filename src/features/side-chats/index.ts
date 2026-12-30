import type { ServerFeature } from "../server-types.ts";
import { getDb } from "../../store/sqlite/index.ts";
import { formatUndeliveredSideExchanges } from "./contract.ts";
import { sideChatsRoutes } from "./routes.ts";
import { createSqliteSideChatStore, type SideChatStore } from "./store.ts";

export * from "./contract.ts";
export {
	createSqliteSideChatStore,
	type AppendSideChatMessageInput,
	type CreateSideChatThreadRecordInput,
	type ReplaceSideChatMessageInput,
	type SideChatStore,
} from "./store.ts";
export {
	resolveSideChatEngine,
	streamSideChatReply,
	type ResolvedSideChatEngine,
	type ResolveSideChatEngineDeps,
	type StreamSideChatOptions,
	type StreamSideChatResult,
} from "./service.ts";
export {
	createSideChatsRoutes,
	sideChatsRoutes,
	type CreateSideChatsRoutesOptions,
	type SideChatsRouteContext,
} from "./routes.ts";

let cachedStore: { db: unknown; store: SideChatStore } | undefined;

export function getSideChatStore(): SideChatStore {
	const db = getDb();
	if (!cachedStore || cachedStore.db !== db) {
		cachedStore = { db, store: createSqliteSideChatStore(db) };
	}
	return cachedStore.store;
}

export const sideChatsServer: ServerFeature = {
	id: "side-chats",
	mountRoutes: (app) => {
		app.route("/api/chats/:chatId/side-chats", sideChatsRoutes);
	},
	chatPrompt: ({ chatId, kind }) => {
		if (kind !== "teach" && kind !== "practice") return null;
		const undelivered = getSideChatStore().readUndeliveredSideExchanges(chatId);
		return formatUndeliveredSideExchanges(undelivered);
	},
};
