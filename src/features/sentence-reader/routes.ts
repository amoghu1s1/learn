/**
 * Hono HTTP sub-app mounted at /api/reader/progress.
 *
 * - GET /:sourceKind/:sourceId -> { lastUnitIndex: number }
 * - PUT /:sourceKind/:sourceId -> validates { lastUnitIndex } and persists
 */
import { Hono } from "hono";
import { isReaderSourceKind } from "./parser.ts";
import { createSqliteReaderProgressStore, type ReaderProgressStore } from "./store.ts";

let cachedStore: { db: unknown; store: ReaderProgressStore } | undefined;

async function getDefaultStore(): Promise<ReaderProgressStore> {
	const { getDb } = await import("../../store/sqlite/index.ts");
	const db = getDb();
	if (!cachedStore || cachedStore.db !== db) {
		cachedStore = { db, store: createSqliteReaderProgressStore(db) };
	}
	return cachedStore.store;
}

export interface CreateReaderProgressRoutesOptions {
	readonly getStore?: () => Promise<ReaderProgressStore> | ReaderProgressStore;
}

export function createReaderProgressRoutes(options: CreateReaderProgressRoutesOptions = {}) {
	const resolveStore = options.getStore ?? getDefaultStore;

	return new Hono()
		.get("/:sourceKind/:sourceId", async (c) => {
			const sourceKind = c.req.param("sourceKind");
			const sourceId = c.req.param("sourceId")?.trim();
			if (!isReaderSourceKind(sourceKind)) {
				return c.json({ error: "Invalid sourceKind. Expected chat, reading, or path_artifact." }, 400);
			}
			if (!sourceId) {
				return c.json({ error: "sourceId is required." }, 400);
			}
			const store = await resolveStore();
			const lastUnitIndex = store.getProgress(sourceKind, sourceId);
			return c.json({ lastUnitIndex }, 200);
		})
		.put("/:sourceKind/:sourceId", async (c) => {
			const sourceKind = c.req.param("sourceKind");
			const sourceId = c.req.param("sourceId")?.trim();
			if (!isReaderSourceKind(sourceKind)) {
				return c.json({ error: "Invalid sourceKind. Expected chat, reading, or path_artifact." }, 400);
			}
			if (!sourceId) {
				return c.json({ error: "sourceId is required." }, 400);
			}
			let body: unknown;
			try {
				body = await c.req.json();
			} catch {
				return c.json({ error: "Expected a JSON request body." }, 400);
			}
			if (!body || typeof body !== "object" || Array.isArray(body)) {
				return c.json({ error: "Expected a JSON object with lastUnitIndex." }, 400);
			}
			const { lastUnitIndex } = body as { lastUnitIndex?: unknown };
			if (
				typeof lastUnitIndex !== "number" ||
				!Number.isFinite(lastUnitIndex) ||
				!Number.isInteger(lastUnitIndex) ||
				lastUnitIndex < 0
			) {
				return c.json({ error: "lastUnitIndex must be a non-negative integer." }, 400);
			}
			const store = await resolveStore();
			const record = store.saveProgress(sourceKind, sourceId, lastUnitIndex);
			return c.json({ lastUnitIndex: record.lastUnitIndex, updatedAt: record.updatedAt }, 200);
		});
}

export const readerProgressRoutes = createReaderProgressRoutes();
