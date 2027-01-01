/**
 * Hono HTTP sub-app mounted at /api/readings.
 */
import type { DatabaseSync } from "node:sqlite";
import { Hono } from "hono";
import { Value } from "typebox/value";
import type { PiEngine } from "../../agent/models.ts";
import type { RunAcpBinary } from "../../agent/antigravity/acp-agent.ts";
import { ANTIGRAVITY_PROVIDER } from "../../agent/antigravity/constants.ts";
import { derivePlanStatusesLh, derivedNodeStatus, type PlanTree } from "../../core/contracts/plan.ts";
import type { LhMessage } from "../../core/native-messages.ts";
import { resolveRoleSpec } from "../../core/settings-resolution.ts";
import { sessionMarkdown } from "../../core/session-markdown.ts";
import {
	addDiscussionMessageInputSchema,
	budgetTranscript,
	createDiscussionInputSchema,
	generateReadingInputSchema,
	inferReadingKind,
	isReadingKind,
	isReadingStatus,
	provisionalReadingTitle,
	TRANSCRIPT_BUDGET,
	type GenerateReadingInput,
	type ReadingKind,
	type ReadingMistakeSnapshot,
	type ReadingPropositionSnapshot,
	type ReadingSnapshot,
} from "./contract.ts";
import { createSqliteReadingsStore, type ReadingsStore } from "./store.ts";
import {
	resolveReadingsEngine,
	runPassageDiscussionReply,
	runReadingGeneration,
} from "./subagent.ts";

let cachedStore: { db: unknown; store: ReadingsStore } | undefined;

async function getDefaultContext(): Promise<{
	db: DatabaseSync;
	store: ReadingsStore;
	getChat: (chatId: string) => { title: string; messages: readonly LhMessage[]; tree?: PlanTree } | null;
	resolveEngine: () => PiEngine | undefined;
	prepareEngine?: () => Promise<void>;
}> {
	const { chatStore, getDb, settingsStore } = await import("../../store/sqlite/index.ts");
	const db = getDb();
	if (!cachedStore || cachedStore.db !== db) {
		cachedStore = { db, store: createSqliteReadingsStore(db) };
	}
	return {
		db,
		store: cachedStore.store,
		getChat: (chatId) => {
			const chat = chatStore.getChat(chatId);
			if (!chat) return null;
			return {
				title: chat.title,
				messages: chat.messages,
				tree: chat.tree,
			};
		},
		resolveEngine: () => resolveReadingsEngine({ readSettings: () => settingsStore.readSettings() }),
		prepareEngine: async () => {
			const settings = settingsStore.readSettings();
			const providers = [
				resolveRoleSpec("researcher", settings)?.provider,
				resolveRoleSpec("teacher", settings)?.provider,
			];
			if (!providers.includes(ANTIGRAVITY_PROVIDER)) return;
			const { refreshConnectionCatalog } = await import("../../server/model-catalog.ts");
			await refreshConnectionCatalog(ANTIGRAVITY_PROVIDER).catch(() => undefined);
		},
	};
}

function readMistakeSnapshot(db: DatabaseSync, mistakeId: string): ReadingMistakeSnapshot | null {
	try {
		const row = db
			.prepare(
				"SELECT id, subject, concept, cause, why_happened, how_to_avoid, problem_statement, topic FROM mistakes WHERE id = ?",
			)
			.get(mistakeId) as
			| {
					id: string;
					subject: string;
					concept: string;
					cause: string;
					why_happened: string;
					how_to_avoid: string;
					problem_statement: string | null;
					topic: string | null;
			  }
			| undefined;
		if (!row) return null;
		return {
			id: row.id,
			subject: row.subject,
			concept: row.concept,
			cause: row.cause,
			whyHappened: row.why_happened,
			howToAvoid: row.how_to_avoid,
			problemStatement: row.problem_statement,
			topic: row.topic,
		};
	} catch {
		return null;
	}
}

function readGraphPropositions(db: DatabaseSync, nodeIds: readonly string[]): ReadingPropositionSnapshot[] {
	if (nodeIds.length === 0) return [];
	try {
		const rows = db
			.prepare(`SELECT id, label, summary FROM graph_nodes WHERE id IN (${nodeIds.map(() => "?").join(", ")})`)
			.all(...nodeIds) as Array<{ id: string; label: string; summary: string }>;
		return rows.map((r) => ({ id: r.id, name: r.label, statement: r.summary }));
	} catch {
		return [];
	}
}

function assessmentFromMessages(messages: readonly LhMessage[]): string | undefined {
	for (let i = messages.length - 1; i >= 0; i--) {
		const m = messages[i] as { role?: string; content?: unknown };
		if (m.role !== "assistant" || !Array.isArray(m.content)) continue;
		for (const block of m.content as Array<{ type?: string; name?: string; arguments?: unknown }>) {
			if (block.type !== "toolCall" || block.name !== "probe_done") continue;
			const a = (block.arguments as { assessment?: { strands?: unknown; summary?: unknown } } | undefined)?.assessment;
			if (!a || typeof a !== "object") continue;
			const lines: string[] = [];
			if (typeof a.summary === "string" && a.summary.trim()) lines.push(`Summary: ${a.summary.trim()}`);
			if (Array.isArray(a.strands)) {
				for (const s of a.strands as Array<{ strand?: unknown; assessment?: unknown }>) {
					if (typeof s?.strand === "string") {
						lines.push(`- ${s.strand}: ${typeof s.assessment === "string" ? s.assessment : ""}`.trimEnd());
					}
				}
			}
			if (lines.length > 0) return lines.join("\n");
		}
	}
	return undefined;
}

function planTextFromTree(tree: PlanTree | undefined, messages: readonly LhMessage[]): string | undefined {
	if (!tree || tree.nodes.length === 0) return undefined;
	const statuses = derivePlanStatusesLh(tree, messages);
	const titleById = new Map(tree.nodes.map((n) => [n.id, n.title] as const));
	const lines = tree.nodes.map((n) => {
		const summary = n.summary ? ` — ${n.summary}` : "";
		return `- [${derivedNodeStatus(statuses, n.id)}] ${n.title} (${n.id})${summary}`;
	});
	if (tree.edges.length > 0) {
		lines.push("Requires (prerequisite → dependent):");
		for (const e of tree.edges) {
			lines.push(`- ${titleById.get(e.from) ?? e.from} → ${titleById.get(e.to) ?? e.to}`);
		}
	}
	return lines.join("\n");
}

function buildSnapshotForRequest(
	db: DatabaseSync,
	kind: ReadingKind,
	input: GenerateReadingInput,
	chat: { title: string; messages: readonly LhMessage[]; tree?: PlanTree } | null,
	now: string,
): { snapshot: ReadingSnapshot; title: string; mistakeFound: boolean } {
	const mistake = input.mistakeId ? readMistakeSnapshot(db, input.mistakeId) : null;
	const propositions = input.nodeIds ? readGraphPropositions(db, input.nodeIds) : [];

	let focus: { title: string; summary?: string } | undefined;
	let upcoming: string[] | undefined;
	let planNodes: Array<{ id: string; title: string }> | undefined;
	let transcript: string | undefined;
	let transcriptTrimmed: boolean | undefined;
	let assessment: string | undefined;
	let plan: string | undefined;

	if (chat) {
		assessment = assessmentFromMessages(chat.messages);
		plan = planTextFromTree(chat.tree, chat.messages);
		if (chat.tree && chat.tree.nodes.length > 0) {
			const statuses = derivePlanStatusesLh(chat.tree, chat.messages);
			if (input.planNodeId) {
				const node = chat.tree.nodes.find((n) => n.id === input.planNodeId);
				if (node) {
					focus = { title: node.title, ...(node.summary ? { summary: node.summary } : {}) };
					upcoming = chat.tree.nodes
						.filter((n) => n.id !== node.id && derivedNodeStatus(statuses, n.id) === "upcoming")
						.map((n) => n.title);
				}
			} else if (kind === "deep-dive") {
				upcoming = chat.tree.nodes
					.filter((n) => derivedNodeStatus(statuses, n.id) === "upcoming")
					.map((n) => n.title);
			} else if (kind === "overview") {
				planNodes = chat.tree.nodes.map((n) => ({ id: n.id, title: n.title }));
				upcoming = chat.tree.nodes
					.filter((n) => derivedNodeStatus(statuses, n.id) === "upcoming")
					.map((n) => n.title);
			}
		}

		const budget = TRANSCRIPT_BUDGET[kind];
		if (budget > 0) {
			const md = sessionMarkdown(chat.messages, { anchors: false });
			if (md.trim()) {
				const budgeted = budgetTranscript(md, budget);
				transcript = budgeted.text;
				if (budgeted.trimmed) transcriptTrimmed = true;
			}
		}
	}

	const pathNode = input.pathNodeId
		? { id: input.pathNodeId, ...(input.topic ? { title: input.topic } : {}) }
		: undefined;

	const snapshot: ReadingSnapshot = {
		kind,
		capturedAt: now,
		...(chat ? { sessionTitle: chat.title } : {}),
		...(assessment ? { assessment } : {}),
		...(plan ? { plan } : {}),
		...(focus ? { focus } : {}),
		...(upcoming && upcoming.length > 0 ? { upcoming } : {}),
		...(planNodes && planNodes.length > 0 ? { planNodes } : {}),
		...(transcript ? { transcript } : {}),
		...(transcriptTrimmed ? { transcriptTrimmed: true } : {}),
		...(propositions.length > 0 ? { propositions } : {}),
		...(mistake ? { mistake } : {}),
		...(pathNode ? { pathNode } : {}),
		...(input.passage ? { passage: input.passage } : {}),
		...(input.messageId ? { messageId: input.messageId } : {}),
		...(input.topic ? { topic: input.topic } : {}),
		...(input.request ? { request: input.request } : {}),
	};

	const title = provisionalReadingTitle(kind, {
		title: input.title,
		focus: focus?.title,
		passage: input.passage,
		sessionTitle: chat?.title,
		topic: input.topic,
		mistakeConcept: mistake?.concept,
		pathNodeTitle: pathNode?.title,
		propositions,
	});

	return {
		snapshot,
		title,
		mistakeFound: Boolean(mistake),
	};
}

export interface CreateReadingsRoutesOptions {
	getContext?: typeof getDefaultContext;
	engine?: PiEngine;
	/** Offline native ACP fixture (tests); production uses the managed ACP runner. */
	runAcp?: RunAcpBinary;
}

export function createReadingsRoutes(options: CreateReadingsRoutesOptions = {}) {
	const getContext = options.getContext ?? getDefaultContext;

	return new Hono()
		.get("/", async (c) => {
			const { store } = await getContext();
			const q = c.req.query("q") ?? c.req.query("query");
			const kindRaw = c.req.query("kind");
			const statusRaw = c.req.query("status");
			const chatId = c.req.query("chatId");
			const pathNodeId = c.req.query("pathNodeId");
			const mistakeId = c.req.query("mistakeId");
			const limitRaw = Number(c.req.query("limit"));
			const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(200, Math.trunc(limitRaw)) : undefined;
			const detail = c.req.query("detail") === "full" ? "full" : "summary";

			const filter = {
				query: q,
				kind: isReadingKind(kindRaw) ? kindRaw : undefined,
				status: isReadingStatus(statusRaw) ? statusRaw : undefined,
				chatId,
				pathNodeId,
				mistakeId,
				limit,
			};

			if (detail === "full") {
				return c.json({ detail: "full", items: store.list(filter) }, 200);
			}
			return c.json({ detail: "summary", items: store.listSummary(filter) }, 200);
		})
		.get("/:id", async (c) => {
			const { store } = await getContext();
			const id = c.req.param("id");
			const reading = store.get(id);
			if (!reading) return c.json({ error: "Not found" }, 404);
			const discussions = store.listDiscussions(id);
			return c.json({ reading, discussions }, 200);
		})
		.post("/", async (c) => {
			let body: unknown;
			try {
				body = await c.req.json();
			} catch {
				return c.json({ error: "Invalid JSON body" }, 400);
			}
			if (!Value.Check(generateReadingInputSchema, body)) {
				return c.json({ error: "Invalid reading generation payload" }, 400);
			}
			let input = body as GenerateReadingInput;
			const hasAnchor = Boolean(
				input.chatId || input.mistakeId || input.pathNodeId || input.topic || input.passage || (input.nodeIds && input.nodeIds.length > 0),
			);
			if (!hasAnchor) {
				return c.json(
					{ error: "Provide at least one anchor: chatId, mistakeId, pathNodeId, topic, passage, or nodeIds" },
					400,
				);
			}

			const { db, store, getChat, resolveEngine, prepareEngine } = await getContext();
			if (input.pathNodeId) {
				let pathNodeFound = false;
				try {
					pathNodeFound = Boolean(
						db.prepare("SELECT 1 AS ok FROM learning_path_nodes WHERE id = ? LIMIT 1").get(input.pathNodeId),
					);
				} catch {
					pathNodeFound = false;
				}
				if (!pathNodeFound) {
					return c.json({ error: `Unknown learning path node: ${input.pathNodeId}` }, 404);
				}
			}
			if (input.nodeIds && input.nodeIds.length > 0) {
				const dedupedNodeIds = [...new Set(input.nodeIds)];
				let foundNodeIds = new Set<string>();
				try {
					const rows = db
						.prepare(
							`SELECT id FROM graph_nodes WHERE id IN (${dedupedNodeIds.map(() => "?").join(", ")})`,
						)
						.all(...dedupedNodeIds) as Array<{ id: string }>;
					foundNodeIds = new Set(rows.map((r) => r.id));
				} catch {
					foundNodeIds = new Set<string>();
				}
				const missingNodeIds = dedupedNodeIds.filter((id) => !foundNodeIds.has(id));
				if (missingNodeIds.length > 0) {
					return c.json({ error: `Unknown graph node(s): ${missingNodeIds.join(", ")}` }, 404);
				}
				// Normalize to deduped ids for downstream snapshot building.
				input = { ...input, nodeIds: dedupedNodeIds };
			}
			const chat = input.chatId ? getChat(input.chatId) : null;
			if (input.chatId && !chat) {
				return c.json({ error: `Unknown chat: ${input.chatId}` }, 404);
			}

			const kind = inferReadingKind(input);
			const now = new Date().toISOString();
			const { snapshot, title, mistakeFound } = buildSnapshotForRequest(db, kind, input, chat, now);
			if (input.mistakeId && !mistakeFound) {
				return c.json({ error: `Unknown mistake: ${input.mistakeId}` }, 404);
			}

			const created = store.create({
				kind,
				title,
				status: "generating",
				chatId: input.chatId ?? null,
				pathNodeId: input.pathNodeId ?? null,
				mistakeId: input.mistakeId ?? null,
				snapshot,
				now,
			});

			const runAsync = c.req.query("async") === "true" || c.req.query("async") === "1";
			const runnerDeps = {
				store,
				engine: options.engine,
				resolveEngine,
				prepareEngine,
				runAcp: options.runAcp,
			};

			if (runAsync) {
				void runReadingGeneration(created.id, runnerDeps);
				return c.json({ reading: created }, 202);
			}

			const settled = (await runReadingGeneration(created.id, runnerDeps)) ?? created;
			return c.json({ reading: settled }, 201);
		})
		.delete("/:id", async (c) => {
			const { store } = await getContext();
			const id = c.req.param("id");
			const deleted = store.delete(id);
			if (!deleted) return c.json({ error: "Not found" }, 404);
			return c.json({ deleted: true, id }, 200);
		})
		.get("/:id/discussions", async (c) => {
			const { store } = await getContext();
			const id = c.req.param("id");
			const reading = store.get(id);
			if (!reading) return c.json({ error: "Not found" }, 404);
			return c.json({ discussions: store.listDiscussions(id) }, 200);
		})
		.post("/:id/discussions", async (c) => {
			let body: unknown;
			try {
				body = await c.req.json();
			} catch {
				return c.json({ error: "Invalid JSON body" }, 400);
			}
			if (!Value.Check(createDiscussionInputSchema, body)) {
				return c.json({ error: "Invalid discussion payload" }, 400);
			}
			const { store, resolveEngine, prepareEngine } = await getContext();
			const readingId = c.req.param("id");
			const reading = store.get(readingId);
			if (!reading) return c.json({ error: "Not found" }, 404);

			const now = new Date().toISOString();
			let discussion = store.createDiscussion({
				readingId,
				passageQuote: body.passageQuote,
				messages: body.question
					? [{ id: `rdgm_${crypto.randomUUID()}`, role: "user", content: body.question.trim(), createdAt: now }]
					: [],
				now,
			});

			if (body.question) {
				const withReply = await runPassageDiscussionReply(reading, discussion, body.question.trim(), {
					store,
					engine: options.engine,
					resolveEngine,
					prepareEngine,
					runAcp: options.runAcp,
				});
				if (withReply) discussion = withReply;
			}

			return c.json({ discussion }, 201);
		})
		.post("/:id/discussions/:discussionId/messages", async (c) => {
			let body: unknown;
			try {
				body = await c.req.json();
			} catch {
				return c.json({ error: "Invalid JSON body" }, 400);
			}
			if (!Value.Check(addDiscussionMessageInputSchema, body)) {
				return c.json({ error: "Invalid discussion message payload" }, 400);
			}
			const { store, resolveEngine, prepareEngine } = await getContext();
			const readingId = c.req.param("id");
			const discussionId = c.req.param("discussionId");
			const reading = store.get(readingId);
			if (!reading) return c.json({ error: "Not found" }, 404);
			const existing = store.getDiscussion(discussionId);
			if (!existing || existing.readingId !== readingId) {
				return c.json({ error: "Discussion not found" }, 404);
			}

			let updated =
				store.appendDiscussionMessage(discussionId, {
					role: "user",
					content: body.content,
				}) ?? existing;

			const withReply = await runPassageDiscussionReply(reading, updated, body.content.trim(), {
				store,
				engine: options.engine,
				resolveEngine,
				prepareEngine,
				runAcp: options.runAcp,
			});
			if (withReply) updated = withReply;

			return c.json({ discussion: updated }, 201);
		});
}

export const readingsRoutes = createReadingsRoutes();
