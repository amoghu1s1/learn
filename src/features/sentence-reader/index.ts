import type { ServerFeature } from "../server-types.ts";
import { getDb } from "../../store/sqlite/index.ts";
import { readerProgressRoutes } from "./routes.ts";
import { createSqliteReaderProgressStore, type ReaderProgressStore } from "./store.ts";

export * from "./parser.ts";
export {
	createSqliteReaderProgressStore,
	type ReaderProgressRecord,
	type ReaderProgressStore,
} from "./store.ts";
export {
	createReaderProgressRoutes,
	readerProgressRoutes,
	type CreateReaderProgressRoutesOptions,
} from "./routes.ts";

let cachedStore: { db: unknown; store: ReaderProgressStore } | undefined;

export function getReaderProgressStore(): ReaderProgressStore {
	const db = getDb();
	if (!cachedStore || cachedStore.db !== db) {
		cachedStore = { db, store: createSqliteReaderProgressStore(db) };
	}
	return cachedStore.store;
}

export const sentenceReaderServer: ServerFeature = {
	id: "sentence-reader",
	mountRoutes: (app) => {
		app.route("/api/reader/progress", readerProgressRoutes);
	},
};
