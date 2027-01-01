import assert from "node:assert/strict";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";
import { Hono } from "hono";
import type { RunAcpBinary } from "../src/agent/antigravity/acp-agent.ts";
import { modelFromAntigravityOffer, setAntigravityModels } from "../src/agent/antigravity/catalog.ts";
import { rejectAntigravityStream } from "../src/agent/antigravity/provider.ts";
import type { PiEngine } from "../src/agent/models.ts";
import type { LhMessage } from "../src/core/native-messages.ts";
import type { UserSettings } from "../src/core/settings.ts";
import { applySchema } from "../src/store/sqlite/schema.ts";
import {
	anchorPointsAtProse,
	createSideChatsRoutes,
	createSqliteSideChatStore,
	formatUndeliveredSideExchanges,
	parseSideAnchor,
	resolveSideChatEngine,
	streamSideChatReply,
	sideChatLessonDocument,
	sideChatModelTurns,
	type SideChatTier,
} from "../src/features/side-chats/index.ts";

function makeDb(): DatabaseSync {
	const db = new DatabaseSync(":memory:");
	db.exec("PRAGMA foreign_keys = ON");
	applySchema(db);
	return db;
}

function seedChat(db: DatabaseSync, id = "chat-1", kind: "teach" | "practice" = "teach"): void {
	const now = "2026-12-30T00:00:00.000Z";
	db.prepare(
		"INSERT INTO chats (id, title, kind, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
	).run(id, `Test ${kind} chat`, kind, now, now);
}

function makeAssistantText(id: string, text: string): LhMessage {
	return {
		id,
		role: "assistant",
		content: [{ type: "text", text }],
		api: "openai-responses",
		provider: "openai",
		model: "gpt-4o-mini",
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
		stopReason: "stop",
		timestamp: Date.now(),
	} as AssistantMessage & { id: string };
}

function makeMockEngine(modelId: string, replies: string[]): PiEngine {
	let callIndex = 0;
	return {
		model: {
			id: modelId,
			name: modelId,
			api: "openai-responses",
			provider: "openai",
			baseUrl: "https://example.invalid",
			reasoning: false,
			input: ["text"],
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 128_000,
			maxTokens: 4_096,
		},
		level: "off",
		streamFn: () => {
			const text = replies[callIndex++] ?? `Reply from ${modelId}`;
			async function* gen() {
				const mid = Math.max(1, Math.floor(text.length / 2));
				yield { type: "text_delta" as const, delta: text.slice(0, mid) };
				yield { type: "text_delta" as const, delta: text.slice(mid) };
				yield { type: "done" as const, reason: "stop" as const };
			}
			const iterable = gen();
			return Object.assign(iterable, {
				result: async () => ({
					role: "assistant" as const,
					content: [{ type: "text" as const, text }],
					stopReason: "stop" as const,
				}),
			}) as unknown as ReturnType<PiEngine["streamFn"]>;
		},
	};
}

/** A minimal fake `agy acp` process: advertises one model, answers prompts
 *  with fixed text chunks then end_turn. Mirrors tests/antigravity-acp.test.ts. */
function fakeAcpRunner(modelId: string, chunks: string[]): RunAcpBinary {
	const script = `
		const readline = require("node:readline");
		const rl = readline.createInterface({ input: process.stdin });
		const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
		const MODEL = ${JSON.stringify(modelId)};
		const CHUNKS = ${JSON.stringify(chunks)};
		rl.on("line", (line) => {
			const msg = JSON.parse(line);
			if (msg.method === "initialize") {
				send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentInfo: { name: "Antigravity ACP Server", version: "1.5.28" }, agentCapabilities: { mcpCapabilities: { http: true }, sessionCapabilities: { resume: {}, close: {} } } } });
			} else if (msg.method === "session/new" || msg.method === "session/resume") {
				send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "sess_fake", configOptions: [{ id: "model", type: "select", currentValue: MODEL, options: [{ value: MODEL, name: MODEL }] }] } });
			} else if (msg.method === "session/set_model" || msg.method === "session/close" || msg.method === "session/set_config_option") {
				send({ jsonrpc: "2.0", id: msg.id, result: {} });
			} else if (msg.method === "session/prompt") {
				for (const chunk of CHUNKS) {
					send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess_fake", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: chunk } } } });
				}
				send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 5 } } });
			}
		});
	`;
	return (_args, options) =>
		spawn(process.execPath, ["-e", script], { cwd: options.cwd, env: options.env, stdio: ["pipe", "pipe", "pipe"] }) as ChildProcessWithoutNullStreams;
}

function parseSseEvents(raw: string): Array<{ event: string; data: unknown }> {
	const events: Array<{ event: string; data: unknown }> = [];
	for (const block of raw.split("\n\n")) {
		const trimmed = block.trim();
		if (!trimmed) continue;
		let event = "message";
		let dataStr = "";
		for (const line of trimmed.split("\n")) {
			if (line.startsWith("event:")) event = line.slice(6).trim();
			else if (line.startsWith("data:")) dataStr += line.slice(5).trim();
		}
		if (dataStr) {
			events.push({ event, data: JSON.parse(dataStr) });
		}
	}
	return events;
}

describe("side-chats v6 schema, store, spoiler rule, and routes", () => {
	it("rejects anchors with an empty/missing partId (no invisible orphans)", () => {
		for (const partId of ["", "   ", undefined, 42]) {
			assert.throws(
				() => parseSideAnchor({ messageId: "m1", partId, blockIndex: 0, blockText: "Passage" }),
				/invalid|non-empty/,
				`partId=${JSON.stringify(partId)}`,
			);
		}
		const messages = [makeAssistantText("m1", "Bayes theorem relates prior and posterior.")];
		assert.equal(anchorPointsAtProse(messages, { messageId: "m1", partId: "", blockIndex: 0, blockText: "Passage" }), false);
		assert.equal(anchorPointsAtProse(messages, { messageId: "m1", partId: "m1-t0", blockIndex: 0, blockText: "Passage" }), true);
	});

	it("enforces ON DELETE CASCADE from chats → side_chats → side_chat_messages and supports reader_progress", () => {
		const db = makeDb();
		try {
			seedChat(db, "chat-del");
			const store = createSqliteSideChatStore(db);
			const thread = store.createThread({
				chatId: "chat-del",
				anchor: { messageId: "m1", partId: "m1-t0", blockIndex: 0, blockText: "Some passage" },
			});
			store.appendMessage({
				threadId: thread.id,
				role: "user",
				content: "Why?",
				quotes: ["Some passage"],
				tier: "cheap",
			});
			store.appendMessage({
				threadId: thread.id,
				role: "assistant",
				content: "Because.",
				modelId: "openai:gpt-4o-mini",
				tier: "cheap",
			});

			// reader_progress table works with CHECK constraint
			db.prepare(
				"INSERT INTO reader_progress (source_kind, source_id, last_unit_index, updated_at) VALUES (?, ?, ?, ?)",
			).run("chat", "chat-del", 4, "2026-12-30T00:00:00.000Z");
			assert.throws(() => {
				db.prepare(
					"INSERT INTO reader_progress (source_kind, source_id, last_unit_index, updated_at) VALUES (?, ?, ?, ?)",
				).run("invalid_kind", "x", 0, "2026-12-30T00:00:00.000Z");
			});

			// Delete chat cascades to side_chats and side_chat_messages
			db.prepare("DELETE FROM chats WHERE id = ?").run("chat-del");
			assert.equal((db.prepare("SELECT COUNT(*) AS n FROM side_chats").get() as { n: number }).n, 0);
			assert.equal((db.prepare("SELECT COUNT(*) AS n FROM side_chat_messages").get() as { n: number }).n, 0);
		} finally {
			db.close();
		}
	});

	it("enforces the strict Spoiler Rule for open quizzes and active Practice v2 problems", () => {
		const quizMessages: LhMessage[] = [
			makeAssistantText("m1", "Let's check your understanding of eigenvalues."),
			{
				id: "m2",
				role: "assistant",
				content: [
					{
						type: "toolCall",
						id: "call_quiz_open",
						name: "quiz",
						arguments: {
							question: "Which vector is an eigenvector of I?",
							options: [
								{ label: "Any nonzero vector" },
								{ label: "Only (1, 0)" },
							],
							correctAnswer: "Any nonzero vector",
							explanation: "SECRET_QUIZ_EXPLANATION",
							committed: "SECRET_QUIZ_COMMITTED",
						},
					},
				],
				api: "openai-responses",
				provider: "openai",
				model: "gpt-4o",
				usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				stopReason: "toolUse",
				timestamp: Date.now(),
			} as AssistantMessage & { id: string },
		];

		const quizDoc = sideChatLessonDocument(quizMessages);
		assert.match(quizDoc, /Which vector is an eigenvector of I\?/);
		assert.match(quizDoc, /Any nonzero vector/);
		assert.match(quizDoc, /OPEN question/);
		assert.equal(quizDoc.includes("SECRET_QUIZ_EXPLANATION"), false);
		assert.equal(quizDoc.includes("SECRET_QUIZ_COMMITTED"), false);
		assert.equal(quizDoc.includes("(correct)"), false);

		const practiceMessages: LhMessage[] = [
			makeAssistantText("p1", "Try this practice problem."),
			{
				id: "p2",
				role: "assistant",
				content: [
					{
						type: "toolCall",
						id: "call_prob_open",
						name: "problem",
						arguments: {
							statement: "Compute the determinant of [[2, 1], [1, 2]].",
							modelSolution: "SECRET_MODEL_SOLUTION_DET_3",
							explanation: "SECRET_PROBLEM_EXPLANATION",
							rubric: "SECRET_RUBRIC",
						},
					},
				],
				api: "openai-responses",
				provider: "openai",
				model: "gpt-4o",
				usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				stopReason: "toolUse",
				timestamp: Date.now(),
			} as AssistantMessage & { id: string },
			{
				id: "p3",
				role: "toolResult",
				toolCallId: "call_prob_open",
				toolName: "problem",
				content: [{ type: "text", text: "Problem posed." }],
				isError: false,
				timestamp: Date.now(),
			} as ToolResultMessage & { id: string },
		];

		const practiceDoc = sideChatLessonDocument(practiceMessages);
		assert.match(practiceDoc, /Compute the determinant of \[\[2, 1\], \[1, 2\]\]\./);
		assert.match(practiceDoc, /OPEN problem/);
		assert.equal(practiceDoc.includes("SECRET_MODEL_SOLUTION_DET_3"), false);
		assert.equal(practiceDoc.includes("SECRET_PROBLEM_EXPLANATION"), false);
		assert.equal(practiceDoc.includes("SECRET_RUBRIC"), false);
	});

	it("hands the lesson as a quoted document inside the first user turn only", () => {
		const lessonDoc = "### Teacher\n\nEnergy is conserved in an isolated system.";
		const turns = sideChatModelTurns(
			{
				anchor: {
					messageId: "m1",
					partId: "m1-t0",
					blockIndex: 0,
					blockText: "Energy is conserved in an isolated system.",
				},
				messages: [
					{
						id: "u1",
						threadId: "t1",
						role: "user",
						content: "What does isolated mean?",
						quotes: ["isolated system"],
						modelId: null,
						tier: "cheap",
						createdAt: "2026-12-30T00:00:00.000Z",
					},
					{
						id: "a1",
						threadId: "t1",
						role: "assistant",
						content: "No net external force or energy exchange.",
						quotes: [],
						modelId: "openai:gpt-4o-mini",
						tier: "cheap",
						createdAt: "2026-12-30T00:00:01.000Z",
					},
					{
						id: "u2",
						threadId: "t1",
						role: "user",
						content: "Can momentum still change?",
						quotes: [],
						modelId: null,
						tier: "cheap",
						createdAt: "2026-12-30T00:00:02.000Z",
					},
				],
			},
			lessonDoc,
		);

		assert.equal(turns.length, 3);
		assert.equal(turns[0]!.role, "user");
		assert.match(turns[0]!.text, /<lesson>[\s\S]*Energy is conserved[\s\S]*<\/lesson>/);
		assert.match(turns[0]!.text, /<passage>[\s\S]*Energy is conserved[\s\S]*<\/passage>/);
		assert.match(turns[0]!.text, /<quote>\nisolated system\n<\/quote>/);
		assert.match(turns[0]!.text, /Side question: What does isolated mean\?/);
		assert.equal(turns[1]!.role, "assistant");
		assert.equal(turns[2]!.role, "user");
		assert.equal(turns[2]!.text.includes("<lesson>"), false);
		assert.equal(turns[2]!.text, "Side question: Can momentum still change?");
	});

	it("delivers undelivered side exchanges exactly once and never decreases watermarks", () => {
		const db = makeDb();
		try {
			seedChat(db, "chat-wm");
			const store = createSqliteSideChatStore(db);
			const thread = store.createThread({
				chatId: "chat-wm",
				anchor: { messageId: "m1", partId: "m1-t0", blockIndex: 0, blockText: "Passage A" },
			});
			store.appendMessage({ threadId: thread.id, role: "user", content: "Q1" });
			store.appendMessage({ threadId: thread.id, role: "assistant", content: "A1", tier: "cheap" });

			const first = store.readUndeliveredSideExchanges("chat-wm");
			assert.equal(first.length, 1);
			assert.equal(first[0]!.messages.length, 2);
			assert.equal(first[0]!.totalMsgCount, 2);

			const formatted = formatUndeliveredSideExchanges(first);
			assert.ok(formatted && formatted.includes("Q1") && formatted.includes("A1"));

			store.markSideExchangesDelivered("chat-wm", { [thread.id]: 2 });
			assert.deepEqual(store.readUndeliveredSideExchanges("chat-wm"), []);

			// Attempt to move watermark backward — must be ignored.
			store.markSideExchangesDelivered("chat-wm", { [thread.id]: 0 });
			assert.deepEqual(store.readUndeliveredSideExchanges("chat-wm"), []);

			// New follow-up exchange: ONLY the new messages are undelivered.
			store.appendMessage({ threadId: thread.id, role: "user", content: "Q2" });
			store.appendMessage({ threadId: thread.id, role: "assistant", content: "A2", tier: "strong" });

			const second = store.readUndeliveredSideExchanges("chat-wm");
			assert.equal(second.length, 1);
			assert.deepEqual(second[0]!.messages.map((m) => m.content), ["Q2", "A2"]);
		} finally {
			db.close();
		}
	});

	it("resolves cheap (Fast) and strong tiers distinctly via resolveRoleSpec", () => {
		const settings = {
			version: 1,
			models: {
				cheap: { model: { provider: "openai", id: "gpt-4o-mini" } },
				strong: { model: { provider: "openai", id: "gpt-4o" } },
			},
		} as unknown as UserSettings;

		const cheap = resolveSideChatEngine("cheap", { readSettings: () => settings });
		const strong = resolveSideChatEngine("strong", { readSettings: () => settings });

		assert.ok(cheap);
		assert.ok(strong);
		assert.equal(cheap.tier, "cheap");
		assert.equal(cheap.modelId, "openai:gpt-4o-mini");
		assert.equal(strong.tier, "strong");
		assert.equal(strong.modelId, "openai:gpt-4o");
	});

	it("serves full HTTP CRUD, SSE streaming, and 1-click retry-strong", async () => {
		const db = makeDb();
		try {
			seedChat(db, "chat-http");
			const store = createSqliteSideChatStore(db);
			const messages: LhMessage[] = [makeAssistantText("m1", "Bayes theorem relates prior and posterior.")];
			const resolvedTiers: SideChatTier[] = [];
			const cheapEngine = makeMockEngine("gpt-4o-mini", ["Short fast clarification."]);
			const strongEngine = makeMockEngine("gpt-4o", ["Deeper strong clarification."]);

			const app = new Hono().route(
				"/api/chats/:chatId/side-chats",
				createSideChatsRoutes({
					getContext: () => ({
						store,
						getChat: (id) => (id === "chat-http" ? { id, messages } : null),
						resolveEngine: (tier) => {
							resolvedTiers.push(tier);
							return tier === "strong"
								? { engine: strongEngine, tier: "strong", modelId: "openai:gpt-4o" }
								: { engine: cheapEngine, tier: "cheap", modelId: "openai:gpt-4o-mini" };
						},
						systemPrompt: () => "Be concise.",
					}),
				}),
			);

			assert.equal(
				anchorPointsAtProse(messages, { messageId: "m1", partId: "m1-t0", blockIndex: 0, blockText: "Bayes theorem" }),
				true,
			);

			// POST / creates anchored thread
			const createRes = await app.request("/api/chats/chat-http/side-chats", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					anchor: {
						messageId: "m1",
						partId: "m1-t0",
						blockIndex: 0,
						blockText: "Bayes theorem relates prior and posterior.",
					},
				}),
			});
			assert.equal(createRes.status, 201);
			const { thread } = (await createRes.json()) as { thread: { id: string } };

			// POST /:threadId/messages defaults to cheap tier & streams SSE
			const msgRes = await app.request(`/api/chats/chat-http/side-chats/${thread.id}/messages`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ content: "What is the prior?", quotes: ["prior"] }),
			});
			assert.equal(msgRes.status, 200);
			assert.match(msgRes.headers.get("Content-Type") ?? "", /text\/event-stream/);
			const msgEvents = parseSseEvents(await msgRes.text());
			const doneEvent = msgEvents.find((e) => e.event === "done");
			assert.ok(doneEvent);
			const assistantMsg = (doneEvent.data as { message: { id: string; content: string; tier: string } }).message;
			assert.equal(assistantMsg.content, "Short fast clarification.");
			assert.equal(assistantMsg.tier, "cheap");

			// POST /:threadId/messages/:msgId/retry-strong replaces reply with strong tier
			const retryRes = await app.request(
				`/api/chats/chat-http/side-chats/${thread.id}/messages/${assistantMsg.id}/retry-strong`,
				{ method: "POST" },
			);
			assert.equal(retryRes.status, 200);
			const retryEvents = parseSseEvents(await retryRes.text());
			const retryDone = retryEvents.find((e) => e.event === "done");
			assert.ok(retryDone);
			const replaced = (retryDone.data as { message: { id: string; content: string; tier: string } }).message;
			assert.equal(replaced.id, assistantMsg.id);
			assert.equal(replaced.content, "Deeper strong clarification.");
			assert.equal(replaced.tier, "strong");
			assert.deepEqual(resolvedTiers, ["cheap", "strong"]);

			// GET / lists updated thread
			const listRes = await app.request("/api/chats/chat-http/side-chats");
			assert.equal(listRes.status, 200);
			const listBody = (await listRes.json()) as { threads: Array<{ messages: Array<{ tier: string }> }> };
			assert.equal(listBody.threads.length, 1);
			assert.equal(listBody.threads[0]!.messages.length, 2);
			assert.equal(listBody.threads[0]!.messages[1]!.tier, "strong");

			// DELETE /:threadId removes it
			const delRes = await app.request(`/api/chats/chat-http/side-chats/${thread.id}`, { method: "DELETE" });
			assert.equal(delRes.status, 200);
			const listAfter = (await (await app.request("/api/chats/chat-http/side-chats")).json()) as { threads: unknown[] };
			assert.equal(listAfter.threads.length, 0);
		} finally {
			db.close();
		}
	});

	it("resolves antigravity cheap and strong slots to managed ACP engines", () => {
		setAntigravityModels([
			modelFromAntigravityOffer({ id: "gemini-helium", name: "Gemini Helium" }),
			modelFromAntigravityOffer({ id: "gemini-4-neon", name: "Gemini Neon" }),
		]);
		try {
			const settings = {
				version: 1,
				models: {
					cheap: { model: { provider: "antigravity", id: "gemini-helium" } },
					strong: { model: { provider: "antigravity", id: "gemini-4-neon" } },
				},
			} as unknown as UserSettings;

			const cheap = resolveSideChatEngine("cheap", { readSettings: () => settings });
			const strong = resolveSideChatEngine("strong", { readSettings: () => settings });

			assert.ok(cheap);
			assert.ok(strong);
			assert.equal(cheap.modelId, "antigravity:gemini-helium");
			assert.equal(cheap.engine.model.provider, "antigravity");
			assert.equal(strong.tier, "strong");
			assert.equal(strong.modelId, "antigravity:gemini-4-neon");
			assert.equal(strong.engine.model.provider, "antigravity");
		} finally {
			setAntigravityModels([]);
		}
	});

	it("streams an Antigravity side-chat reply through managed ACP instead of raw inference", async () => {
		const engine: PiEngine = {
			model: modelFromAntigravityOffer({ id: "gemini-4-neon", name: "Gemini Neon" }),
			streamFn: rejectAntigravityStream,
			level: "off",
		};
		const deltas: Array<[string, string]> = [];
		const result = await streamSideChatReply({
			engine,
			systemPrompt: "Be concise.",
			turns: [{ role: "user", text: "Side question: What is the prior?" }],
			runAcp: fakeAcpRunner("gemini-4-neon", ["Hello ", "from ACP."]),
			onDelta: (delta, fullText) => deltas.push([delta, fullText]),
		});

		assert.equal(result.outcome, "done");
		assert.equal(result.text, "Hello from ACP.");
		assert.equal(result.errorMessage, undefined);
		assert.deepEqual(deltas, [
			["Hello ", "Hello "],
			["from ACP.", "Hello from ACP."],
		]);
	});

	it("serves Antigravity side-chat replies over SSE via the managed ACP route", async () => {
		const db = makeDb();
		try {
			seedChat(db, "chat-acp");
			const store = createSqliteSideChatStore(db);
			const messages: LhMessage[] = [makeAssistantText("m1", "Bayes theorem relates prior and posterior.")];
			const acpEngine: PiEngine = {
				model: modelFromAntigravityOffer({ id: "gemini-helium", name: "Gemini Helium" }),
				streamFn: rejectAntigravityStream,
				level: "off",
			};

			const app = new Hono().route(
				"/api/chats/:chatId/side-chats",
				createSideChatsRoutes({
					getContext: () => ({
						store,
						getChat: (id) => (id === "chat-acp" ? { id, messages } : null),
						resolveEngine: () => ({ engine: acpEngine, tier: "cheap" as const, modelId: "antigravity:gemini-helium" }),
						systemPrompt: () => "Be concise.",
						runAcp: fakeAcpRunner("gemini-helium", ["Routed via ACP."]),
					}),
				}),
			);

			const createRes = await app.request("/api/chats/chat-acp/side-chats", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					anchor: { messageId: "m1", partId: "m1-t0", blockIndex: 0, blockText: "Bayes theorem" },
				}),
			});
			assert.equal(createRes.status, 201);
			const { thread } = (await createRes.json()) as { thread: { id: string } };

			const msgRes = await app.request(`/api/chats/chat-acp/side-chats/${thread.id}/messages`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ content: "What is the prior?" }),
			});
			assert.equal(msgRes.status, 200);
			const events = parseSseEvents(await msgRes.text());
			assert.equal(events.some((e) => e.event === "error"), false);
			const deltaTexts = events
				.filter((e) => e.event === "delta")
				.map((e) => (e.data as { text: string }).text);
			assert.deepEqual(deltaTexts, ["Routed via ACP."]);
			const doneEvent = events.find((e) => e.event === "done");
			assert.ok(doneEvent);
			const assistantMsg = (doneEvent.data as { message: { content: string; modelId: string; tier: string } }).message;
			assert.equal(assistantMsg.content, "Routed via ACP.");
			assert.equal(assistantMsg.modelId, "antigravity:gemini-helium");
			assert.equal(assistantMsg.tier, "cheap");
		} finally {
			db.close();
		}
	});

	it("allows coding_question/coding_problem poses as anchors and spoiler-free lesson entries", () => {
		for (const toolName of ["coding_question", "coding_problem"] as const) {
			const messages: LhMessage[] = [
				{
					id: "cm1",
					role: "assistant",
					content: [
						{
							type: "toolCall",
							id: "call_coding_1",
							name: toolName,
							arguments: {
								question: "Write a loop that sums to n.",
								statement: "Write a loop that sums to n.",
								modelSolution: "SECRET_CODING_SOLUTION",
								payload: { language: "python", modelSolution: "SECRET_PAYLOAD_SOLUTION" },
							},
						},
					],
					api: "openai-responses",
					provider: "openai",
					model: "gpt-4o",
					usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
					stopReason: "toolUse",
					timestamp: Date.now(),
				} as AssistantMessage & { id: string },
				{
					id: "cm2",
					role: "toolResult",
					toolCallId: "call_coding_1",
					toolName,
					content: [{ type: "text", text: "Coding problem posed." }],
					isError: false,
					timestamp: Date.now(),
				} as ToolResultMessage & { id: string },
			];

			assert.equal(
				anchorPointsAtProse(messages, { messageId: "cm1", partId: "cm1-pcall_coding_1", blockIndex: 0, blockText: "Write a loop" }),
				true,
				toolName,
			);
			const doc = sideChatLessonDocument(messages);
			assert.match(doc, /Write a loop that sums to n\./, toolName);
			assert.equal(doc.includes("SECRET_CODING_SOLUTION"), false, toolName);
			assert.equal(doc.includes("SECRET_PAYLOAD_SOLUTION"), false, toolName);
		}
	});

	it("sideExcerpt strips frontmatter, svg, html, data-URIs, links and $$ markers", async () => {
		const { sideExcerpt } = await import("../src/features/side-chats/ui/InlineSideChat.tsx");
		const raw = [
			"---",
			"title: SECRET_FRONTMATTER",
			"---",
			'# Hello <svg width="10"><path d="SECRET_SVG"/></svg> <b>bold</b> [linked text](https://example.com) $$E=mc^2$$ ![alt](data:image/png;base64,SECRET_DATA) tail',
		].join("\n");
		const excerpt = sideExcerpt(raw);
		assert.match(excerpt, /^Hello bold linked text E=mc\^2 tail$/);
		for (const secret of ["SECRET_FRONTMATTER", "SECRET_SVG", "SECRET_DATA", "example.com", "<svg", "data:", "##", "$$"]) {
			assert.equal(excerpt.includes(secret), false, secret);
		}
	});

	it("SideChatStore restores the draft on SSE error with no reply, but not on abort after ack", async () => {
		const { SideChatStore } = await import("../src/features/side-chats/ui/SideChatStore.tsx");
		const originalFetch = globalThis.fetch;
		const thread = {
			id: "thread-1",
			chatId: "chat-ss",
			anchor: { messageId: "m1", partId: "m1-t0", blockIndex: 0, blockText: "Passage" },
			deliveredMsgCount: 0,
			createdAt: "2026-12-30T00:00:00.000Z",
			updatedAt: "2026-12-30T00:00:00.000Z",
			messages: [],
		};
		const sseResponse = (frames: string) =>
			new Response(frames, { status: 200, headers: { "content-type": "text/event-stream" } });

		try {
			// SSE error, no assistant reply: draft restored + reported failure.
			globalThis.fetch = (async (url: unknown, init?: { method?: string }) => {
				if (init?.method === "POST" && String(url).endsWith("/messages")) {
					return sseResponse('event: error\ndata: {"error":"model exploded"}\n\n');
				}
				if (init?.method === "POST") {
					return Response.json({ thread }, { status: 201 });
				}
				return Response.json({ threads: [thread] });
			}) as typeof fetch;
			const store = new SideChatStore("chat-ss");
			const draftKey = store.openAt(thread.anchor);
			store.composerText.set(draftKey, "Why does this hold?");
			const accepted = await store.ask(draftKey);
			assert.equal(accepted, false);
			assert.equal(store.composerText.get("thread-1"), "Why does this hold?");

			// Abort after the user ack: draft NOT restored, reported as accepted.
			const userMsg = {
				id: "u1", threadId: "thread-1", role: "user", content: "Why does this hold?",
				quotes: [], modelId: null, tier: "cheap", createdAt: "2026-12-30T00:00:01.000Z",
			};
			globalThis.fetch = (async (url: unknown, init?: { method?: string; signal?: AbortSignal }) => {
				if (init?.method === "POST" && String(url).endsWith("/messages")) {
					return new Promise<Response>((_resolve, reject) => {
						// Deliver the ack frame, then hang until Stop aborts.
						const stream = new ReadableStream({
							start(controller) {
								controller.enqueue(new TextEncoder().encode(`event: user\ndata: ${JSON.stringify({ message: userMsg })}\n\n`));
								init.signal?.addEventListener("abort", () => {
									const err = new Error("aborted");
									err.name = "AbortError";
									controller.error(err);
								});
							},
						});
						init.signal?.addEventListener("abort", () => {
							const err = new Error("aborted");
							err.name = "AbortError";
							reject(err);
						});
						_resolve(new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } }));
					});
				}
				if (init?.method === "POST") {
					return Response.json({ thread: { ...thread, messages: [userMsg] } }, { status: 201 });
				}
				return Response.json({ threads: [{ ...thread, messages: [userMsg] }] });
			}) as typeof fetch;
			const store2 = new SideChatStore("chat-ss");
			const draftKey2 = store2.openAt(thread.anchor);
			store2.composerText.set(draftKey2, "Why does this hold?");
			const asking = store2.ask(draftKey2);
			// Wait until the ack has been consumed (sending clears), then Stop.
			for (let i = 0; i < 50 && !store2.threadsSnapshot().some((t) => t.messages.some((m) => m.id === "u1")); i++) {
				await new Promise((r) => setTimeout(r, 5));
			}
			store2.stop("thread-1");
			const acceptedAfterAbort = await asking;
			assert.equal(acceptedAfterAbort, true);
			assert.equal(store2.composerText.get("thread-1") ?? "", "");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});
