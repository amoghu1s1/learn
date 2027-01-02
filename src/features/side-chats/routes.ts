/**
 * Hono HTTP sub-app mounted at `/api/chats/:chatId/side-chats`.
 *
 * Endpoints:
 * - GET    /                                     List threads + messages for `chatId`
 * - POST   /                                     Create an anchored side-chat thread
 * - POST   /:threadId/messages                   Append user message + stream SSE assistant reply
 * - POST   /:threadId/messages/:msgId/retry-strong  Stream SSE retry with Strong model replacing assistant reply
 * - DELETE /:threadId                            Delete a side-chat thread
 */
import { readFileSync } from "node:fs";
import { Hono } from "hono";
import type { RunAcpBinary } from "../../agent/antigravity/acp-agent.ts";
import { ANTIGRAVITY_PROVIDER } from "../../agent/antigravity/constants.ts";
import type { LhMessage } from "../../core/native-messages.ts";
import { resolveRoleSpec } from "../../core/settings-resolution.ts";
import { modelsNotConfigured, ROLE_SLOT } from "../../core/settings.ts";
import {
	anchorPointsAtProse,
	parseCreateSideThreadInput,
	parseSideMessageInput,
	sideChatLessonDocument,
	sideChatModelTurns,
	SideChatInputError,
	type SideChatTier,
} from "./contract.ts";
import {
	resolveSideChatEngine,
	streamSideChatReply,
	type ResolvedSideChatEngine,
} from "./service.ts";
import { createSqliteSideChatStore, type SideChatStore } from "./store.ts";

const SIDE_CHAT_PROMPT = readFileSync(new URL("./prompt.md", import.meta.url), "utf8").trim();

let cachedStore: { db: unknown; store: SideChatStore } | undefined;

const SIDE_CHAT_ACTIVE_KEY = "__lhActiveSideChats" as const;

function sideChatActiveHost(): { [SIDE_CHAT_ACTIVE_KEY]?: number } {
	return globalThis as typeof globalThis & { [SIDE_CHAT_ACTIVE_KEY]?: number };
}

/** Number of side-chat SSE responses currently streaming (profile-switch busy guard). */
export function activeSideChatCount(): number {
	return sideChatActiveHost()[SIDE_CHAT_ACTIVE_KEY] ?? 0;
}

function adjustActiveSideChats(delta: number): void {
	const host = sideChatActiveHost();
	host[SIDE_CHAT_ACTIVE_KEY] = Math.max(0, (host[SIDE_CHAT_ACTIVE_KEY] ?? 0) + delta);
}

export interface SideChatsRouteContext {
	store: SideChatStore;
	getChat: (chatId: string) => { id: string; messages: readonly LhMessage[] } | null;
	resolveEngine: (tier: SideChatTier) => ResolvedSideChatEngine | undefined;
	systemPrompt: () => string;
	/**
	 * Awaited before `resolveEngine`. Production wiring refreshes the
	 * Antigravity catalog when a slot names it (mirroring chat-handler),
	 * so a cold catalog cannot make `piEngineForSpec` throw up front.
	 */
	prepareEngine?: (tier: SideChatTier) => Promise<void>;
	/** Offline native ACP fixture (tests); production uses the managed ACP runner. */
	runAcp?: RunAcpBinary;
}

async function getDefaultContext(): Promise<SideChatsRouteContext> {
	const { chatStore, getDb, settingsStore } = await import("../../store/sqlite/index.ts");
	const db = getDb();
	if (!cachedStore || cachedStore.db !== db) {
		cachedStore = { db, store: createSqliteSideChatStore(db) };
	}
	return {
		store: cachedStore.store,
		getChat: (chatId) => {
			const chat = chatStore.getChat(chatId);
			if (!chat) return null;
			return { id: chat.id, messages: chat.messages };
		},
		resolveEngine: (tier) => resolveSideChatEngine(tier, { readSettings: () => settingsStore.readSettings() }),
		systemPrompt: () => SIDE_CHAT_PROMPT,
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

function sseResponse(
	run: (send: (event: string, data: unknown) => void, signal: AbortSignal) => Promise<void>,
): Response {
	const encoder = new TextEncoder();
	const controller = new AbortController();

	const body = new ReadableStream<Uint8Array>({
		async start(stream) {
			let closed = false;
			adjustActiveSideChats(1);
			const send = (event: string, data: unknown) => {
				if (closed) return;
				try {
					stream.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
				} catch {
					closed = true;
				}
			};
			try {
				await run(send, controller.signal);
			} catch (error) {
				send("error", { error: error instanceof Error ? error.message : String(error) });
			} finally {
				adjustActiveSideChats(-1);
				if (!closed) {
					closed = true;
					try {
						stream.close();
					} catch {
						/* already closed */
					}
				}
			}
		},
		cancel() {
			controller.abort();
		},
	});

	return new Response(body, {
		status: 200,
		headers: {
			"Content-Type": "text/event-stream; charset=utf-8",
			"Cache-Control": "no-cache, no-transform",
			Connection: "keep-alive",
		},
	});
}

export interface CreateSideChatsRoutesOptions {
	getContext?: () => Promise<SideChatsRouteContext> | SideChatsRouteContext;
}

export function createSideChatsRoutes(options: CreateSideChatsRoutesOptions = {}) {
	const getContext = options.getContext ?? getDefaultContext;

	return new Hono()
		.get("/", async (c) => {
			const chatId = c.req.param("chatId");
			if (!chatId) return c.json({ error: "Missing chatId" }, 400);
			const { store, getChat } = await getContext();
			if (!getChat(chatId)) return c.json({ error: "Unknown chat" }, 404);
			return c.json({ threads: store.listThreads(chatId) }, 200);
		})
		.post("/", async (c) => {
			const chatId = c.req.param("chatId");
			if (!chatId) return c.json({ error: "Missing chatId" }, 400);
			let body: unknown;
			try {
				body = await c.req.json();
			} catch {
				return c.json({ error: "Invalid JSON body" }, 400);
			}
			let input: ReturnType<typeof parseCreateSideThreadInput>;
			try {
				input = parseCreateSideThreadInput(body);
			} catch (error) {
				if (error instanceof SideChatInputError) return c.json({ error: error.message }, 400);
				throw error;
			}
			const { store, getChat } = await getContext();
			const chat = getChat(chatId);
			if (!chat) return c.json({ error: "Unknown chat" }, 404);
			if (chat.messages.length > 0 && !anchorPointsAtProse(chat.messages, input.anchor)) {
				return c.json({ error: "Anchor does not point at settled teacher prose in this session" }, 400);
			}
			const thread = store.createThread({ chatId, anchor: input.anchor });
			return c.json({ thread }, 201);
		})
		.post("/:threadId/messages", async (c) => {
			const chatId = c.req.param("chatId");
			const threadId = c.req.param("threadId");
			if (!chatId || !threadId) return c.json({ error: "Missing chatId or threadId" }, 400);
			let body: unknown;
			try {
				body = await c.req.json();
			} catch {
				return c.json({ error: "Invalid JSON body" }, 400);
			}
			let input: ReturnType<typeof parseSideMessageInput>;
			try {
				input = parseSideMessageInput(body);
			} catch (error) {
				if (error instanceof SideChatInputError) return c.json({ error: error.message }, 400);
				throw error;
			}

			const { store, getChat, resolveEngine, systemPrompt, prepareEngine, runAcp } = await getContext();
			const chat = getChat(chatId);
			if (!chat) return c.json({ error: "Unknown chat" }, 404);
			const thread = store.getThread(threadId, chatId);
			if (!thread) return c.json({ error: "Unknown side thread" }, 404);

			await prepareEngine?.(input.tier).catch(() => undefined);
			const resolved = resolveEngine(input.tier);
			if (!resolved) {
				const missingSlot = input.tier === "strong" ? ROLE_SLOT.teacher : ROLE_SLOT.researcher;
				return c.json(modelsNotConfigured([missingSlot]), 503);
			}

			const userMsg = store.appendMessage({
				threadId,
				role: "user",
				content: input.content,
				quotes: input.quotes,
				tier: input.tier,
			});
			const updatedThread = store.getThread(threadId, chatId) ?? {
				...thread,
				messages: [...thread.messages, userMsg],
			};
			const lessonDoc = sideChatLessonDocument(chat.messages);
			const turns = sideChatModelTurns(updatedThread, lessonDoc);

			return sseResponse(async (send, signal) => {
				send("user", { message: userMsg, threadId });
				const result = await streamSideChatReply({
					engine: resolved.engine,
					systemPrompt: systemPrompt(),
					turns,
					signal,
					runAcp,
					onDelta: (delta, fullText) => {
						send("delta", { delta, text: fullText });
					},
				});

				if (result.outcome === "error") {
					send("error", { error: result.errorMessage ?? "The side-chat model call failed." });
					return;
				}
				const assistantMsg = store.appendMessage({
					threadId,
					role: "assistant",
					content: result.text.trim() || "(No answer was produced.)",
					modelId: resolved.modelId,
					tier: resolved.tier,
				});
				send("done", {
					message: assistantMsg,
					thread: store.getThread(threadId, chatId),
					stopped: result.outcome === "aborted",
				});
			});
		})
		.post("/:threadId/messages/:msgId/retry-strong", async (c) => {
			const chatId = c.req.param("chatId");
			const threadId = c.req.param("threadId");
			const msgId = c.req.param("msgId");
			if (!chatId || !threadId || !msgId) {
				return c.json({ error: "Missing chatId, threadId, or msgId" }, 400);
			}

			const { store, getChat, resolveEngine, systemPrompt, prepareEngine, runAcp } = await getContext();
			const chat = getChat(chatId);
			if (!chat) return c.json({ error: "Unknown chat" }, 404);
			const thread = store.getThread(threadId, chatId);
			if (!thread) return c.json({ error: "Unknown side thread" }, 404);

			const targetIndex = thread.messages.findIndex((m) => m.id === msgId);
			if (targetIndex < 0) return c.json({ error: "Unknown message" }, 404);
			const target = thread.messages[targetIndex]!;
			if (target.role !== "assistant") {
				return c.json({ error: "retry-strong targets an assistant message" }, 400);
			}

			await prepareEngine?.("strong").catch(() => undefined);
			const resolved = resolveEngine("strong");
			if (!resolved) {
				return c.json(modelsNotConfigured([ROLE_SLOT.teacher]), 503);
			}

			// Replay up to (but excluding) the assistant reply being replaced.
			const contextThread = {
				...thread,
				messages: thread.messages.slice(0, targetIndex),
			};
			if (contextThread.messages.length === 0 || contextThread.messages.at(-1)?.role !== "user") {
				return c.json({ error: "No preceding user question to retry" }, 409);
			}

			const lessonDoc = sideChatLessonDocument(chat.messages);
			const turns = sideChatModelTurns(contextThread, lessonDoc);

			return sseResponse(async (send, signal) => {
				send("start", { messageId: msgId, threadId, tier: resolved.tier, modelId: resolved.modelId });
				const result = await streamSideChatReply({
					engine: resolved.engine,
					systemPrompt: systemPrompt(),
					turns,
					signal,
					runAcp,
					onDelta: (delta, fullText) => {
						send("delta", { delta, text: fullText });
					},
				});

				if (result.outcome === "error") {
					send("error", { error: result.errorMessage ?? "The strong model retry failed." });
					return;
				}
				const replaced = store.replaceMessage({
					id: msgId,
					threadId,
					content: result.text.trim() || "(No answer was produced.)",
					modelId: resolved.modelId,
					tier: "strong",
				});
				send("done", {
					message: replaced,
					thread: store.getThread(threadId, chatId),
					stopped: result.outcome === "aborted",
				});
			});
		})
		.delete("/:threadId", async (c) => {
			const chatId = c.req.param("chatId");
			const threadId = c.req.param("threadId");
			if (!chatId || !threadId) return c.json({ error: "Missing chatId or threadId" }, 400);
			const { store, getChat } = await getContext();
			if (!getChat(chatId)) return c.json({ error: "Unknown chat" }, 404);
			const deleted = store.deleteThread(threadId, chatId);
			if (!deleted) return c.json({ error: "Unknown side thread" }, 404);
			return c.json({ deleted: true, id: threadId }, 200);
		});
}

export const sideChatsRoutes = createSideChatsRoutes();
