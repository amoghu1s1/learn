/**
 * Hono HTTP sub-app mounted at /api/mistakes.
 */
import { Hono } from "hono";
import { Value } from "typebox/value";
import {
	createMistakeInputSchema,
	MISTAKE_CAUSES,
	MISTAKE_SOURCE_KINDS,
	MISTAKE_STATUSES,
	updateMistakeInputSchema,
	updateSubjectInputSchema,
	type MistakeCause,
	type MistakeSourceKind,
	type MistakeStatus,
} from "./contract.ts";
import { createSqliteMistakesStore, MistakeRestoreExpiredError, type MistakesStore } from "./store.ts";

let cachedStore: { db: unknown; store: MistakesStore } | undefined;

async function getMistakesStore(): Promise<MistakesStore> {
	const { getDb } = await import("../../store/sqlite/index.ts");
	const db = getDb();
	if (!cachedStore || cachedStore.db !== db) {
		cachedStore = { db, store: createSqliteMistakesStore(db) };
	}
	return cachedStore.store;
}

function asCause(raw: string | undefined): MistakeCause | undefined {
	return raw && (MISTAKE_CAUSES as readonly string[]).includes(raw) ? (raw as MistakeCause) : undefined;
}

function asStatus(raw: string | undefined): MistakeStatus | undefined {
	return raw && (MISTAKE_STATUSES as readonly string[]).includes(raw) ? (raw as MistakeStatus) : undefined;
}

function asSourceKind(raw: string | undefined): MistakeSourceKind | undefined {
	return raw && (MISTAKE_SOURCE_KINDS as readonly string[]).includes(raw) ? (raw as MistakeSourceKind) : undefined;
}

export const mistakesRoutes = new Hono()
	.get("/", async (c) => {
		const store = await getMistakesStore();
		const q = c.req.query("q") ?? c.req.query("query");
		const subject = c.req.query("subject");
		const cause = asCause(c.req.query("cause"));
		const status = asStatus(c.req.query("status"));
		const sourceKind = asSourceKind(c.req.query("sourceKind"));
		const chatId = c.req.query("chatId");
		const pathNodeId = c.req.query("pathNodeId");
		const includeDeleted = c.req.query("includeDeleted") === "true" || c.req.query("includeDeleted") === "1";
		const idsParam = c.req.query("ids");
		const ids = idsParam ? idsParam.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
		const limitRaw = Number(c.req.query("limit"));
		const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(200, Math.trunc(limitRaw)) : undefined;
		const detail = c.req.query("detail") === "summary" ? "summary" : "full";

		const filter = {
			query: q,
			subject,
			cause,
			status,
			sourceKind,
			chatId,
			pathNodeId,
			ids,
			includeDeleted,
			limit,
		};

		if (detail === "summary") {
			const items = store.listSummary(filter);
			return c.json({ detail: "summary", items }, 200);
		}
		const items = store.list(filter);
		return c.json({ detail: "full", items }, 200);
	})
	.get("/subjects", async (c) => {
		const store = await getMistakesStore();
		return c.json({ subjects: store.listSubjects() }, 200);
	})
	.patch("/subjects/:name", async (c) => {
		const name = decodeURIComponent(c.req.param("name"));
		let body: unknown;
		try {
			body = await c.req.json();
		} catch {
			return c.json({ error: "Invalid JSON body" }, 400);
		}
		if (!Value.Check(updateSubjectInputSchema, body)) {
			return c.json({ error: "Invalid subject update payload" }, 400);
		}
		const store = await getMistakesStore();
		const updated = store.updateSubject(name, body);
		return c.json({ subject: updated }, 200);
	})
	.get("/drill-prompt", async (c) => {
		const idsParam = c.req.query("ids") ?? "";
		const ids = idsParam.split(",").map((s) => s.trim()).filter(Boolean);
		if (ids.length === 0) {
			return c.json({ prompt: "", mistakes: [] }, 200);
		}
		const store = await getMistakesStore();
		return c.json(store.buildDrillPrompt(ids), 200);
	})
	.post("/", async (c) => {
		let body: unknown;
		try {
			body = await c.req.json();
		} catch {
			return c.json({ error: "Invalid JSON body" }, 400);
		}
		if (!Value.Check(createMistakeInputSchema, body)) {
			return c.json({ error: "Invalid mistake payload" }, 400);
		}
		const store = await getMistakesStore();
		const created = store.create({
			...body,
			sourceKind: body.sourceKind ?? "manual",
			status: body.status ?? "saved",
		});
		return c.json({ mistake: created }, 201);
	})
	.patch("/:id", async (c) => {
		const id = c.req.param("id");
		let body: unknown;
		try {
			body = await c.req.json();
		} catch {
			return c.json({ error: "Invalid JSON body" }, 400);
		}
		if (!Value.Check(updateMistakeInputSchema, body)) {
			return c.json({ error: "Invalid mistake update payload" }, 400);
		}
		const store = await getMistakesStore();
		const updated = store.update(id, body);
		if (!updated) return c.json({ error: "Not found" }, 404);
		return c.json({ mistake: updated }, 200);
	})
	.delete("/:id", async (c) => {
		const id = c.req.param("id");
		const store = await getMistakesStore();
		const deleted = store.softDelete(id);
		if (!deleted) return c.json({ error: "Not found" }, 404);
		return c.json({ mistake: deleted }, 200);
	})
	.post("/:id/restore", async (c) => {
		const id = c.req.param("id");
		const store = await getMistakesStore();
		try {
			const restored = store.restore(id);
			if (!restored) return c.json({ error: "Not found" }, 404);
			return c.json({ mistake: restored }, 200);
		} catch (error) {
			if (error instanceof MistakeRestoreExpiredError) {
				return c.json({ error: error.message }, 409);
			}
			throw error;
		}
	});
