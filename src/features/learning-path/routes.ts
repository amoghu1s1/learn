/**
 * Hono HTTP sub-app mounted at /api/learning-paths.
 */
import { Hono } from "hono";
import { Value } from "typebox/value";
import {
	createArtifactInputSchema,
	createNodeInputSchema,
	createPathInputSchema,
	resolvePivotInputSchema,
	startNodeChatInputSchema,
	updateNodeInputSchema,
	updatePathInputSchema,
} from "./contract.ts";
import { createSqliteLearningPathStore, type LearningPathStore } from "./store.ts";

let cachedStore: { db: unknown; store: LearningPathStore } | undefined;

async function getStore(): Promise<LearningPathStore> {
	const { getDb } = await import("../../store/sqlite/index.ts");
	const db = getDb();
	if (!cachedStore || cachedStore.db !== db) {
		cachedStore = { db, store: createSqliteLearningPathStore(db) };
	}
	return cachedStore.store;
}

export interface CreateLearningPathRoutesOptions {
	readonly getStore?: () => Promise<LearningPathStore> | LearningPathStore;
	readonly createLinkedChat?: (args: {
		kind: "teach" | "practice";
		title: string;
	}) => { id: string; title: string };
}

export function createLearningPathRoutes(options: CreateLearningPathRoutesOptions = {}) {
	const resolveStore = options.getStore ?? getStore;

	return new Hono()
		.get("/", async (c) => {
			const store = await resolveStore();
			const q = c.req.query("q");
			if (q && q.trim().length > 0) {
				const nodes = store.searchNodes(q);
				return c.json({ paths: store.listPaths(), matchingNodes: nodes }, 200);
			}
			return c.json({ paths: store.listPaths() }, 200);
		})
		.get("/chat-link/:chatId", async (c) => {
			const store = await resolveStore();
			const link = store.getChatLink(c.req.param("chatId"));
			if (!link) return c.json({ link: null }, 200);
			return c.json({ link }, 200);
		})
		.post("/", async (c) => {
			const body = await c.req.json().catch(() => null);
			if (!body || !Value.Check(createPathInputSchema, body)) {
				return c.json({ error: "Invalid learning path payload" }, 400);
			}
			const store = await resolveStore();
			const created = store.createPath(body);
			return c.json({ path: created }, 201);
		})
		.get("/:id", async (c) => {
			const store = await resolveStore();
			const path = store.getPath(c.req.param("id"));
			if (!path) return c.json({ error: "Learning path not found" }, 404);
			return c.json({ path }, 200);
		})
		.patch("/:id", async (c) => {
			const body = await c.req.json().catch(() => null);
			if (!body || !Value.Check(updatePathInputSchema, body)) {
				return c.json({ error: "Invalid learning path update payload" }, 400);
			}
			const store = await resolveStore();
			const updated = store.updatePath(c.req.param("id"), body);
			if (!updated) return c.json({ error: "Learning path not found" }, 404);
			return c.json({ path: updated }, 200);
		})
		.delete("/:id", async (c) => {
			const store = await resolveStore();
			const deleted = store.deletePath(c.req.param("id"));
			if (!deleted) return c.json({ error: "Learning path not found" }, 404);
			return c.json({ ok: true }, 200);
		})
		.post("/:id/nodes", async (c) => {
			const body = await c.req.json().catch(() => null);
			if (!body || !Value.Check(createNodeInputSchema, body)) {
				return c.json({ error: "Invalid node payload" }, 400);
			}
			const store = await resolveStore();
			const node = store.addNode(c.req.param("id"), body);
			if (!node) return c.json({ error: "Learning path not found" }, 404);
			return c.json({ node }, 201);
		})
		.patch("/:id/nodes/:nodeId", async (c) => {
			const body = await c.req.json().catch(() => null);
			if (!body || !Value.Check(updateNodeInputSchema, body)) {
				return c.json({ error: "Invalid node update payload" }, 400);
			}
			const store = await resolveStore();
			const existing = store.getNode(c.req.param("nodeId"));
			if (!existing || existing.pathId !== c.req.param("id")) {
				return c.json({ error: "Learning path node not found" }, 404);
			}
			const node = store.updateNode(existing.id, body);
			return c.json({ node }, 200);
		})
		.get("/:id/nodes/:nodeId/command-center", async (c) => {
			const store = await resolveStore();
			const cc = store.getNodeCommandCenter(c.req.param("nodeId"));
			if (!cc || cc.node.pathId !== c.req.param("id")) {
				return c.json({ error: "Learning path node not found" }, 404);
			}
			return c.json({ commandCenter: cc }, 200);
		})
		.post("/:id/nodes/:nodeId/start-chat", async (c) => {
			const body = await c.req.json().catch(() => null);
			if (!body || !Value.Check(startNodeChatInputSchema, body)) {
				return c.json({ error: "Invalid start-chat payload" }, 400);
			}
			const store = await resolveStore();
			const node = store.getNode(c.req.param("nodeId"));
			if (!node || node.pathId !== c.req.param("id")) {
				return c.json({ error: "Learning path node not found" }, 404);
			}
			const title = body.title ?? node.title;
			let chat: { id: string; title: string };
			if (options.createLinkedChat) {
				chat = options.createLinkedChat({ kind: body.kind, title });
			} else {
				const { chatStore, settingsStore } = await import("../../store/sqlite/index.ts");
				const created = chatStore.createChat(title, body.kind === "practice" ? "practice" : undefined);
				const strong = settingsStore.readSettings()?.models?.strong;
				if (strong?.model) {
					chatStore.saveSettings(created.id, {
						model: { provider: strong.model.provider, id: strong.model.id },
						thinkingLevel: strong.thinkingLevel,
					});
				}
				chat = { id: created.id, title: created.title };
			}
			const link = store.linkChat(chat.id, node.pathId, node.id);
			if (node.status === "unstarted") {
				store.updateNode(node.id, { status: "in_progress" });
			}
			return c.json({ chat, link }, 201);
		})
		.post("/:id/pivots/:pivotId/resolve", async (c) => {
			const body = await c.req.json().catch(() => null);
			if (!body || !Value.Check(resolvePivotInputSchema, body)) {
				return c.json({ error: "Invalid pivot resolution payload" }, 400);
			}
			const store = await resolveStore();
			const resolved = store.resolvePivot(
				c.req.param("id"),
				c.req.param("pivotId"),
				body.decision,
				body.insertProposedNode ?? true,
			);
			if (!resolved) return c.json({ error: "Pivot not found" }, 404);
			return c.json(resolved, 200);
		})
		.post("/:id/nodes/:nodeId/artifacts", async (c) => {
			const body = await c.req.json().catch(() => null);
			if (!body || !Value.Check(createArtifactInputSchema, body)) {
				return c.json({ error: "Invalid artifact payload" }, 400);
			}
			const store = await resolveStore();
			const artifact = store.saveArtifact(c.req.param("id"), c.req.param("nodeId"), body);
			if (!artifact) return c.json({ error: "Learning path node not found" }, 404);
			return c.json({ artifact }, 201);
		});
}

export const learningPathRoutes = createLearningPathRoutes();
