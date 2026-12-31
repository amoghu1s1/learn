/**
 * Hono HTTP sub-app mounted at /api/learning-paths.
 */
import { Hono } from "hono";
import { Value } from "typebox/value";
import {
	createArtifactInputSchema,
	createNodeInputSchema,
	createPathInputSchema,
	linkNodeChatInputSchema,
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

export interface PathAccessCheckResult {
	readonly refId: string;
	readonly readable: boolean;
	readonly restricted: boolean;
	readonly grantFolder: string | null;
}

export interface CreateLearningPathRoutesOptions {
	readonly getStore?: () => Promise<LearningPathStore> | LearningPathStore;
	readonly createLinkedChat?: (args: {
		kind: "teach" | "practice";
		title: string;
	}) => { id: string; title: string };
	/** Test seam; defaults to the server file-access policy check. */
	readonly checkPathAccess?: (candidate: string) => PathAccessCheckResult;
}

function isLocalPathRef(ref: string): boolean {
	return ref.startsWith("/") || ref.startsWith("~") || /^[A-Za-z]:[\\/]/.test(ref) || ref.startsWith("\\\\");
}

function slugifyFilename(raw: string, fallback: string): string {
	const cleaned = raw
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 64);
	return cleaned || fallback;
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
		.get("/:id/access-check", async (c) => {
			const store = await resolveStore();
			const path = store.getPath(c.req.param("id"));
			if (!path) return c.json({ error: "Learning path not found" }, 404);
			const checkOne =
				options.checkPathAccess ??
				(async (candidate: string) => {
					const { checkPathAccess } = await import("../../server/file-access.ts");
					return checkPathAccess(candidate);
				});
			const checks: PathAccessCheckResult[] = [];
			for (const entry of path.sourceSpine) {
				const ref = entry.refId?.trim();
				if (!ref || !isLocalPathRef(ref)) continue;
				checks.push(await checkOne(ref));
			}
			return c.json({ restricted: checks.some((ch) => ch.restricted), checks }, 200);
		})
		.get("/:id/export", async (c) => {
			const store = await resolveStore();
			const path = store.getPath(c.req.param("id"));
			if (!path) return c.json({ error: "Learning path not found" }, 404);

			const rawModule = c.req.query("module");
			let moduleFilter: number | undefined;
			if (rawModule !== undefined && rawModule.trim() !== "") {
				const parsed = Number(rawModule);
				if (!Number.isInteger(parsed) || parsed < 0) {
					return c.json({ error: "Invalid module index" }, 400);
				}
				moduleFilter = parsed;
			}

			const nodes = (
				moduleFilter !== undefined
					? path.nodes.filter((n) => n.moduleIdx === moduleFilter)
					: path.nodes
			)
				.slice()
				.sort((a, b) => a.moduleIdx - b.moduleIdx || a.nodeIdx - b.nodeIdx);

			const readingContentById = new Map<string, string>();
			if (!options.getStore) {
				try {
					const { getDb } = await import("../../store/sqlite/index.ts");
					const db = getDb();
					const hasReadings = db
						.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'readings' LIMIT 1")
						.get();
					if (hasReadings && nodes.length > 0) {
						const stmt = db.prepare(
							"SELECT id, content_md FROM readings WHERE path_node_id = ? AND status = 'ready' ORDER BY created_at DESC",
						);
						for (const node of nodes) {
							const rows = stmt.all(node.id) as unknown as Array<{ id: string; content_md: string }>;
							for (const row of rows) {
								if (row.content_md && row.content_md.trim().length > 0) {
									readingContentById.set(row.id, row.content_md.trim());
								}
							}
						}
					}
				} catch {
					/* fall back to command center metadata only */
				}
			}

			const lines: string[] = [`# ${path.title}`, ""];
			if (path.goal.trim().length > 0) {
				lines.push("## Goal", "", path.goal.trim(), "");
			}

			if (path.sourceSpine.length > 0) {
				lines.push("## Canonical Source Spine", "");
				for (const entry of path.sourceSpine) {
					const ref =
						typeof entry === "string"
							? entry
							: [entry.title, entry.author, entry.edition, entry.refId ?? entry.url]
									.filter(Boolean)
									.join(" — ");
					if (ref.trim().length > 0) lines.push(`- ${ref.trim()}`);
				}
				lines.push("");
			}

			const modules = new Map<number, typeof nodes>();
			for (const node of nodes) {
				const bucket = modules.get(node.moduleIdx);
				if (bucket) bucket.push(node);
				else modules.set(node.moduleIdx, [node]);
			}

			for (const [moduleIdx, modNodes] of modules) {
				lines.push(`## Module ${moduleIdx + 1}`, "");
				for (const node of modNodes) {
					lines.push(`### ${node.title} (${node.type}, ${node.status})`, "");
					if (node.goal.trim().length > 0) {
						lines.push(`**Goal:** ${node.goal.trim()}`, "");
					}
					if (node.anchor.trim().length > 0) {
						lines.push(`**Anchor:** ${node.anchor.trim()}`, "");
					}
					if (node.preRead.trim().length > 0) {
						lines.push(`**Pre-read:** ${node.preRead.trim()}`, "");
					}

					const cc = store.getNodeCommandCenter(node.id);
					if (cc && cc.readings.length > 0) {
						lines.push("#### Attached Readings", "");
						for (const reading of cc.readings) {
							lines.push(`- **${reading.title}** (${reading.kind})`);
							const contentMd = readingContentById.get(reading.id);
							if (contentMd) {
								lines.push("", contentMd, "");
							}
						}
						if (lines[lines.length - 1] !== "") lines.push("");
					}

					if (cc && cc.unresolvedMistakes.length > 0) {
						lines.push("#### Mistake Cues", "");
						for (const m of cc.unresolvedMistakes) {
							lines.push(
								`- **${m.concept}** (${m.cause}, ${m.subject})`,
								`  - *Why it happened:* ${m.whyHappened}`,
								`  - *How to avoid:* ${m.howToAvoid}`,
							);
						}
						lines.push("");
					}
				}
			}

			const baseSlug = slugifyFilename(path.title, "learning-path");
			const filename =
				moduleFilter !== undefined
					? `${baseSlug}-module-${moduleFilter + 1}.md`
					: `${baseSlug}-study-sheet.md`;

			return new Response(lines.join("\n").trimEnd() + "\n", {
				status: 200,
				headers: {
					"Content-Type": "text/markdown; charset=utf-8",
					"Content-Disposition": `attachment; filename="${filename}"`,
				},
			});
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
		.post("/:id/nodes/:nodeId/chats", async (c) => {
			const body = await c.req.json().catch(() => null);
			if (!body || !Value.Check(linkNodeChatInputSchema, body)) {
				return c.json({ error: "Invalid link-chat payload" }, 400);
			}
			const store = await resolveStore();
			const node = store.getNode(c.req.param("nodeId"));
			if (!node || node.pathId !== c.req.param("id")) {
				return c.json({ error: "Learning path node not found" }, 404);
			}
			const link = store.linkChat(body.chatId, node.pathId, node.id);
			return c.json({ link }, 201);
		})
		.delete("/:id/nodes/:nodeId/chats/:chatId", async (c) => {
			const store = await resolveStore();
			const node = store.getNode(c.req.param("nodeId"));
			if (!node || node.pathId !== c.req.param("id")) {
				return c.json({ error: "Learning path node not found" }, 404);
			}
			const deleted = store.unlinkChat(c.req.param("chatId"), c.req.param("id"), c.req.param("nodeId"));
			if (!deleted) return c.json({ error: "Chat link not found" }, 404);
			return c.json({ ok: true }, 200);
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
		.post("/:id/nodes/:nodeId/readings", async (c) => {
			const body = await c.req.json().catch(() => null);
			const readingId =
				body && typeof body === "object" && typeof (body as { readingId?: unknown }).readingId === "string"
					? (body as { readingId: string }).readingId.trim()
					: "";
			if (!readingId || readingId.length > 128) {
				return c.json({ error: "Invalid attach-reading payload" }, 400);
			}
			const store = await resolveStore();
			const node = store.getNode(c.req.param("nodeId"));
			if (!node || node.pathId !== c.req.param("id")) {
				return c.json({ error: "Learning path node not found" }, 404);
			}
			if (!store.attachReading(readingId, node.pathId, node.id)) {
				return c.json({ error: "Reading not found" }, 404);
			}
			const cc = store.getNodeCommandCenter(node.id);
			const reading = cc?.readings.find((r) => r.id === readingId) ?? {
				id: readingId,
				pathNodeId: node.id,
			};
			return c.json({ reading }, 201);
		})
		.delete("/:id/nodes/:nodeId/readings/:readingId", async (c) => {
			const store = await resolveStore();
			const node = store.getNode(c.req.param("nodeId"));
			if (!node || node.pathId !== c.req.param("id")) {
				return c.json({ error: "Learning path node not found" }, 404);
			}
			const detached = store.detachReading(c.req.param("readingId"), node.pathId, node.id);
			if (!detached) return c.json({ error: "Reading link not found" }, 404);
			return c.json({ ok: true }, 200);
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
