import { Hono } from "hono";
import { SessionNotesValidationError } from "./index.ts";

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

async function getStores() {
	const { stores } = await import("../../server/stores.ts");
	return stores;
}

export const sessionNotesRoutes = new Hono()
	.get("/", async (c) => {
		const id = c.req.param("id");
		if (!id) return c.json({ error: "Not found" }, 404);
		const stores = await getStores();
		if (!stores.chatStore.getChat(id)) {
			return c.json({ error: "Not found" }, 404);
		}
		try {
			const snapshot = await stores.sessionNotesStore.read(id);
			return c.json(snapshot, 200);
		} catch (error) {
			const status = error instanceof SessionNotesValidationError ? 400 : 500;
			return c.json({ error: errorMessage(error) }, status);
		}
	})
	.put("/", async (c) => {
		const id = c.req.param("id");
		if (!id) return c.json({ error: "Not found" }, 404);
		const stores = await getStores();
		if (!stores.chatStore.getChat(id)) {
			return c.json({ error: "Not found" }, 404);
		}

		let body: unknown;
		try {
			body = await c.req.json();
		} catch {
			return c.json({ error: "Expected a JSON request body." }, 400);
		}

		if (!body || typeof body !== "object" || Array.isArray(body)) {
			return c.json({ error: "Expected a JSON object with text and expected." }, 400);
		}
		const { text, expected } = body as { text?: unknown; expected?: unknown };
		if (typeof text !== "string") {
			return c.json({ error: "Expected note text as a string." }, 400);
		}
		if (expected !== null && typeof expected !== "string") {
			return c.json({ error: "Expected note revision as a string or null." }, 400);
		}

		try {
			const result = await stores.sessionNotesStore.save(id, text, expected);
			return c.json(result, result.status === "conflict" ? 409 : 200);
		} catch (error) {
			const status = error instanceof SessionNotesValidationError ? 400 : 500;
			return c.json({ error: errorMessage(error) }, status);
		}
	});
