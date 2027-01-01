import assert from "node:assert/strict";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import {
	createAssistantMessageEventStream,
	createFauxCore,
	fauxAssistantMessage,
	fauxText,
} from "@earendil-works/pi-ai";
import { Hono } from "hono";

import { applySchema, SCHEMA_VERSION } from "../src/store/sqlite/schema.ts";
import type { RunAcpBinary } from "../src/agent/antigravity/acp-agent.ts";
import { modelFromAntigravityOffer, setAntigravityModels } from "../src/agent/antigravity/catalog.ts";
import { rejectAntigravityStream } from "../src/agent/antigravity/provider.ts";
import type { PiEngine } from "../src/agent/models.ts";
import {
	createReadingTools,
	createReadingsRoutes,
	createSqliteReadingsStore,
	resolveReadingsEngine,
	runPassageDiscussionReply,
	runReadingGeneration,
	SUGGEST_READING_ACK,
	SUGGEST_READING_TOOL,
	type SuggestReadingOfferPayload,
} from "../src/features/readings/index.ts";

function makeMemoryDb(): DatabaseSync {
	const db = new DatabaseSync(":memory:");
	db.exec("PRAGMA foreign_keys = ON");
	applySchema(db);
	return db;
}

function insertChat(db: DatabaseSync, id: string, title: string): void {
	const now = "2026-01-01T00:00:00.000Z";
	db.prepare(
		"INSERT INTO chats (id, title, kind, created_at, updated_at) VALUES (?, ?, 'teach', ?, ?)",
	).run(id, title, now, now);
}

function insertMistake(db: DatabaseSync, id: string, concept: string): void {
	const now = "2026-01-01T00:00:00.000Z";
	db.prepare(
		`INSERT INTO mistakes (
			id, status, source_kind, subject, concept, cause,
			why_happened, how_to_avoid, problem_statement, topic, created_at, updated_at
		) VALUES (?, 'saved', 'practice', 'Calculus', ?, 'Misconception',
			'I forgot the inner derivative.', 'Always differentiate the inner function.',
			'Differentiate sin(x^2).', 'Chain rule', ?, ?)`,
	).run(id, concept, now, now);
}

function mockEngine(replyText: string): PiEngine {
	return {
		model: createFauxCore({}).getModel(),
		streamFn: () => {
			const stream = createAssistantMessageEventStream();
			const msg = fauxAssistantMessage([fauxText(replyText)]);
			queueMicrotask(() => stream.end(msg));
			return stream;
		},
	};
}

/** A minimal fake `agy acp` process answering prompts with fixed chunks. */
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

function graphRowCounts(db: DatabaseSync) {
	const count = (table: string) =>
		Number((db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c);
	return {
		nodes: count("graph_nodes"),
		chains: count("graph_chains"),
		checkpoints: count("graph_checkpoints"),
		coverage: count("graph_coverage"),
	};
}

describe("readings vertical slice (Phase 7C-1)", () => {
	it("creates Migration v4 schema objects, CHECK constraints, and indexes", () => {
		const db = makeMemoryDb();
		try {
			assert.ok(SCHEMA_VERSION >= 4);
			const tables = (
				db
					.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('readings', 'reading_discussions', 'readings_fts')")
					.all() as Array<{ name: string }>
			).map((r) => r.name);
			assert.deepEqual(tables.sort(), ["reading_discussions", "readings", "readings_fts"]);

			const indexes = (
				db
					.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'readings'")
					.all() as Array<{ name: string }>
			).map((r) => r.name);
			assert.ok(indexes.includes("idx_readings_chat_id"));
			assert.ok(indexes.includes("idx_readings_path_node_id"));
			assert.ok(indexes.includes("idx_readings_kind"));
			assert.ok(indexes.includes("idx_readings_updated_at"));

			// Invalid kind rejected
			assert.throws(() => {
				db.prepare(
					`INSERT INTO readings (id, kind, title, status, snapshot_json, created_at, updated_at)
					 VALUES ('bad-kind', 'invalid', 'Bad', 'ready', '{}', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
				).run();
			});

			// Invalid status rejected
			assert.throws(() => {
				db.prepare(
					`INSERT INTO readings (id, kind, title, status, snapshot_json, created_at, updated_at)
					 VALUES ('bad-status', 'primer', 'Bad', 'queued', '{}', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
				).run();
			});
		} finally {
			db.close();
		}
	});

	it("supports full CRUD, chat_id ON DELETE SET NULL, and reading_discussions ON DELETE CASCADE", () => {
		const db = makeMemoryDb();
		try {
			insertChat(db, "chat-1", "Chain Rule Lesson");
			const store = createSqliteReadingsStore(db);

			const created = store.create({
				id: "rdg-1",
				kind: "deep-dive",
				title: "Deep dive: Chain rule",
				status: "ready",
				chatId: "chat-1",
				pathNodeId: "node-chain",
				mistakeId: "mst-1",
				snapshot: {
					kind: "deep-dive",
					capturedAt: "2026-01-01T00:00:00.000Z",
					sessionTitle: "Chain Rule Lesson",
				},
				contentMd: "The chain rule decomposes derivatives of composite functions.",
			});

			assert.equal(created.id, "rdg-1");
			assert.equal(created.chatId, "chat-1");
			assert.equal(created.status, "ready");

			const updated = store.update("rdg-1", {
				title: "Deep dive: Chain rule intuition",
				contentMd: "Updated explanation with Jacobian intuition.",
			});
			assert.equal(updated?.title, "Deep dive: Chain rule intuition");
			assert.match(updated?.contentMd ?? "", /Jacobian/);

			const disc = store.createDiscussion({
				id: "disc-1",
				readingId: "rdg-1",
				passageQuote: "Jacobian intuition",
				messages: [
					{
						id: "m-1",
						role: "user",
						content: "How does this generalize to R^n?",
						createdAt: "2026-01-01T00:01:00.000Z",
					},
				],
			});
			assert.equal(disc.messages.length, 1);

			const appended = store.appendDiscussionMessage("disc-1", {
				role: "assistant",
				content: "It becomes matrix multiplication of Jacobian matrices.",
			});
			assert.equal(appended?.messages.length, 2);

			// Deleting chat sets readings.chat_id = NULL without deleting the reading.
			db.prepare("DELETE FROM chats WHERE id = 'chat-1'").run();
			const afterChatDelete = store.get("rdg-1");
			assert.ok(afterChatDelete);
			assert.equal(afterChatDelete.chatId, null);
			assert.equal(afterChatDelete.snapshot.sessionTitle, "Chain Rule Lesson");

			// Deleting reading cascades to reading_discussions.
			assert.equal(store.delete("rdg-1"), true);
			assert.equal(store.get("rdg-1"), null);
			assert.equal(store.getDiscussion("disc-1"), null);
		} finally {
			db.close();
		}
	});

	it("getReading populates mistakeConcept/mistakeStatus and pathId/pathNodeTitle when linked, nulls when unlinked", () => {
		const db = makeMemoryDb();
		try {
			const now = "2026-01-01T00:00:00.000Z";
			insertMistake(db, "mst-link", "Chain rule inner derivative");
			db.prepare(
				"INSERT INTO learning_paths (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)",
			).run("path-1", "Calculus Path", now, now);
			db.prepare(
				`INSERT INTO learning_path_nodes (id, path_id, module_idx, node_idx, type, title, updated_at)
				 VALUES (?, 'path-1', 0, 0, 'concept', 'Limits intuition', ?)`,
			).run("lp-node-1", now);

			const store = createSqliteReadingsStore(db);
			store.create({
				id: "rdg-link",
				kind: "deep-dive",
				title: "Linked reading",
				status: "ready",
				mistakeId: "mst-link",
				pathNodeId: "lp-node-1",
				snapshot: { kind: "deep-dive", capturedAt: now },
				contentMd: "Linked body.",
			});
			store.create({
				id: "rdg-unlinked",
				kind: "overview",
				title: "Unlinked reading",
				status: "ready",
				snapshot: { kind: "overview", capturedAt: now },
				contentMd: "Unlinked body.",
			});

			const linked = store.get("rdg-link");
			assert.ok(linked);
			assert.equal(linked.mistakeConcept, "Chain rule inner derivative");
			assert.equal(linked.mistakeStatus, "saved");
			assert.equal(linked.pathId, "path-1");
			assert.equal(linked.pathNodeTitle, "Limits intuition");

			const unlinked = store.get("rdg-unlinked");
			assert.ok(unlinked);
			assert.equal(unlinked.mistakeConcept, null);
			assert.equal(unlinked.mistakeStatus, null);
			assert.equal(unlinked.pathId, null);
			assert.equal(unlinked.pathNodeTitle, null);

			// Metadata is read-only/live: dismissal is reflected on next detail fetch.
			db.prepare("UPDATE mistakes SET status = 'dismissed' WHERE id = 'mst-link'").run();
			assert.equal(store.get("rdg-link")?.mistakeStatus, "dismissed");
		} finally {
			db.close();
		}
	});

	it("freezes ReadingSnapshot at creation so later mutations never shift stored context", () => {
		const db = makeMemoryDb();
		try {
			const store = createSqliteReadingsStore(db);
			const mutableSnapshot = {
				kind: "primer" as const,
				capturedAt: "2026-01-01T00:00:00.000Z",
				sessionTitle: "Original Title",
				upcoming: ["Eigenvalues"],
			};

			const created = store.create({
				id: "rdg-freeze",
				kind: "primer",
				title: "Linear Algebra Primer",
				status: "ready",
				snapshot: mutableSnapshot,
				contentMd: "Vectors and linear maps.",
			});

			// Mutate original object after create
			mutableSnapshot.sessionTitle = "MUTATED";
			mutableSnapshot.upcoming.push("SVD");

			const reloaded = store.get(created.id);
			assert.equal(reloaded?.snapshot.sessionTitle, "Original Title");
			assert.deepEqual(reloaded?.snapshot.upcoming, ["Eigenvalues"]);
		} finally {
			db.close();
		}
	});

	it("keeps readings_fts synchronized on insert, update, and delete", () => {
		const db = makeMemoryDb();
		try {
			const store = createSqliteReadingsStore(db);
			store.create({
				id: "rdg-fts-1",
				kind: "overview",
				title: "Fourier Transform Overview",
				status: "ready",
				snapshot: { kind: "overview", capturedAt: "2026-01-01T00:00:00.000Z" },
				contentMd: "Decomposing signals into orthogonal sinusoids.",
			});

			const initial = store.search("sinusoids");
			assert.equal(initial.length, 1);
			assert.equal(initial[0]?.id, "rdg-fts-1");

			store.update("rdg-fts-1", { contentMd: "Decomposing signals via Laplace contours." });
			assert.equal(store.search("sinusoids").length, 0);
			assert.equal(store.search("Laplace").length, 1);

			store.delete("rdg-fts-1");
			assert.equal(store.search("Laplace").length, 0);
		} finally {
			db.close();
		}
	});

	it("keeps suggest_reading consent-gated (returns offer payload; zero generation or DB writes)", async () => {
		const db = makeMemoryDb();
		try {
			const tools = createReadingTools({
				chatId: "chat-42",
				hasPlanNode: (nodeId) => nodeId === "chain-rule",
			});
			const suggestTool = tools[SUGGEST_READING_TOOL];
			assert.ok(suggestTool);

			const res = await suggestTool.execute(
				"tc-1",
				{
					kind: "deep-dive",
					planNodeId: "chain-rule",
					title: "Where the chain rule comes from",
					why: "A visual tangent-line view beyond the main lesson.",
				},
				new AbortController().signal,
				() => undefined,
			);

			const details = res.details as SuggestReadingOfferPayload;
			assert.equal(details.offered, true);
			assert.equal(details.generated, false);
			assert.equal(details.chatId, "chat-42");
			assert.equal(details.kind, "deep-dive");
			assert.equal(details.planNodeId, "chain-rule");
			assert.match(JSON.stringify(res.content), new RegExp(SUGGEST_READING_ACK.slice(0, 30)));

			// Zero rows created in readings.
			const count = Number((db.prepare("SELECT COUNT(*) AS c FROM readings").get() as { c: number }).c);
			assert.equal(count, 0);

			// Invalid planNodeId rejected cleanly.
			const badRes = await suggestTool.execute(
				"tc-2",
				{
					kind: "deep-dive",
					planNodeId: "nonexistent",
					title: "Missing node",
					why: "Should fail validation.",
				},
				new AbortController().signal,
				() => undefined,
			);
			assert.match(JSON.stringify(badRes.content), /not found/);
		} finally {
			db.close();
		}
	});

	it("enforces the Doctrine Fence: reading generation & passage discussion never write to Knowledge Graph tables", async () => {
		const db = makeMemoryDb();
		try {
			const store = createSqliteReadingsStore(db);
			const before = graphRowCounts(db);

			const created = store.create({
				id: "rdg-fence",
				kind: "deep-dive",
				title: "Chain rule deep dive",
				status: "generating",
				snapshot: { kind: "deep-dive", capturedAt: "2026-01-01T00:00:00.000Z", topic: "Chain rule" },
			});

			const generated = await runReadingGeneration(created.id, {
				store,
				engine: mockEngine("The chain rule multiplies outer and inner local rates of change."),
			});
			assert.equal(generated?.status, "ready");
			assert.match(generated?.contentMd ?? "", /local rates of change/);

			const disc = store.createDiscussion({
				id: "disc-fence",
				readingId: created.id,
				passageQuote: "local rates of change",
			});
			const updatedDisc = await runPassageDiscussionReply(generated!, disc, "Why multiply instead of add?", {
				store,
				engine: mockEngine("Because scaling compounds sequentially through composed functions."),
			});
			assert.equal(updatedDisc?.messages.length, 1);
			assert.equal(updatedDisc?.messages[0]?.role, "assistant");

			const after = graphRowCounts(db);
			assert.deepEqual(after, before);
		} finally {
			db.close();
		}
	});

	it("serves /api/readings routes for mistakeId, pathNodeId, chatId, search, delete, and passage discussions", async () => {
		const db = makeMemoryDb();
		try {
			insertChat(db, "chat-api", "Calculus Session");
			insertMistake(db, "mst-api", "Chain rule inner derivative");
			const store = createSqliteReadingsStore(db);
			const app = new Hono();
			app.route(
				"/api/readings",
				createReadingsRoutes({
					engine: mockEngine("Generated reading body with clear worked examples."),
					getContext: async () => ({
						db,
						store,
						getChat: (chatId) =>
							chatId === "chat-api" ? { title: "Calculus Session", messages: [] } : null,
						resolveEngine: () => mockEngine("Fallback engine."),
					}),
				}),
			);

			// Generate deep-dive from mistakeId
			const resMistake = await app.request("/api/readings", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ mistakeId: "mst-api" }),
			});
			assert.equal(resMistake.status, 201);
			const mistakeBody = (await resMistake.json()) as { reading: { id: string; kind: string; status: string; snapshot: { mistake?: { concept: string } } } };
			assert.equal(mistakeBody.reading.kind, "deep-dive");
			assert.equal(mistakeBody.reading.status, "ready");
			assert.equal(mistakeBody.reading.snapshot.mistake?.concept, "Chain rule inner derivative");

			// Mutate mistake after reading creation; frozen snapshot stays unchanged
			db.prepare("UPDATE mistakes SET concept = 'Renamed concept' WHERE id = 'mst-api'").run();
			const resGet = await app.request(`/api/readings/${mistakeBody.reading.id}`);
			const getBody = (await resGet.json()) as { reading: { snapshot: { mistake?: { concept: string } } } };
			assert.equal(getBody.reading.snapshot.mistake?.concept, "Chain rule inner derivative");

			// Seed a real learning-path node so pathNodeId validation passes
			db.prepare("INSERT INTO learning_paths (id, title, created_at, updated_at) VALUES ('path-api', 'API Path', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')").run();
			db.prepare("INSERT INTO learning_path_nodes (id, path_id, module_idx, node_idx, type, title, updated_at) VALUES ('pn-limits', 'path-api', 0, 0, 'concept', 'Limits', '2026-01-01T00:00:00.000Z')").run();

			// Generate primer from pathNodeId
			const resPrimer = await app.request("/api/readings", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ pathNodeId: "pn-limits", topic: "Epsilon-delta limits" }),
			});
			assert.equal(resPrimer.status, 201);
			const primerBody = (await resPrimer.json()) as { reading: { id: string; kind: string; pathNodeId: string } };
			assert.equal(primerBody.reading.kind, "primer");
			assert.equal(primerBody.reading.pathNodeId, "pn-limits");

			// FTS5 search via GET /api/readings?q=...
			const resSearch = await app.request("/api/readings?q=worked");
			assert.equal(resSearch.status, 200);
			const searchBody = (await resSearch.json()) as { items: Array<{ id: string }> };
			assert.ok(searchBody.items.length >= 2);

			// Create passage discussion & follow-up message
			const resDisc = await app.request(`/api/readings/${mistakeBody.reading.id}/discussions`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ passageQuote: "worked examples", question: "Give another example?" }),
			});
			assert.equal(resDisc.status, 201);
			const discBody = (await resDisc.json()) as { discussion: { id: string; messages: Array<{ role: string }> } };
			assert.equal(discBody.discussion.messages.length, 2);

			const resMsg = await app.request(
				`/api/readings/${mistakeBody.reading.id}/discussions/${discBody.discussion.id}/messages`,
				{
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ content: "And what about sin(3x)?" }),
				},
			);
			assert.equal(resMsg.status, 201);
			const msgBody = (await resMsg.json()) as { discussion: { messages: Array<{ role: string }> } };
			assert.equal(msgBody.discussion.messages.length, 4);

			// Delete reading cascades discussions
			const resDel = await app.request(`/api/readings/${mistakeBody.reading.id}`, { method: "DELETE" });
			assert.equal(resDel.status, 200);
			assert.equal(store.getDiscussion(discBody.discussion.id), null);
		} finally {
			db.close();
		}
	});

	it("rejects nonexistent pathNodeId and nodeIds with 404 on POST /api/readings", async () => {
		const db = makeMemoryDb();
		try {
			const store = createSqliteReadingsStore(db);
			const app = new Hono();
			app.route("/api/readings", createReadingsRoutes({
				engine: mockEngine("Body."),
				getContext: async () => ({ db, store, getChat: () => null, resolveEngine: () => mockEngine("Fallback.") }),
			}));

			const badPath = await app.request("/api/readings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pathNodeId: "pn-missing", topic: "X" }) });
			assert.equal(badPath.status, 404);
			assert.match(JSON.stringify(await badPath.json()), /Unknown learning path node/);

			const badNodes = await app.request("/api/readings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ nodeIds: ["gn-missing"] }) });
			assert.equal(badNodes.status, 404);
			assert.match(JSON.stringify(await badNodes.json()), /Unknown graph node/);

			db.prepare("INSERT INTO graph_nodes (id, label, summary, payload_json) VALUES ('gn-1', 'Chain rule', 'Composite derivatives.', '{}')").run();
			db.prepare("INSERT INTO graph_nodes (id, label, summary, payload_json) VALUES ('gn-2', 'Limits', 'Approach values.', '{}')").run();
			// Partial nodeIds: ALL deduped IDs must exist; missing ones listed.
			const mixed = await app.request("/api/readings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ nodeIds: ["gn-1", "gn-missing", "gn-missing"] }) });
			assert.equal(mixed.status, 404);
			const mixedError = JSON.stringify(await mixed.json());
			assert.match(mixedError, /Unknown graph node/);
			assert.match(mixedError, /gn-missing/);
			assert.doesNotMatch(mixedError, /gn-1(?![\w-])/);

			const allValid = await app.request("/api/readings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ nodeIds: ["gn-1", "gn-2", "gn-1"] }) });
			assert.equal(allValid.status, 201);
			const allValidBody = (await allValid.json()) as { reading: { nodeIds?: string[] } };
			assert.deepEqual(allValidBody.reading.nodeIds, ["gn-1", "gn-2"]);
		} finally { db.close(); }
	});

	it("sanitizes search snippets: strips frontmatter/SVG/markdown/LaTeX, keeps <mark>", () => {
		const db = makeMemoryDb();
		try {
			const store = createSqliteReadingsStore(db);
			store.create({
				id: "rdg-snippet",
				kind: "primer",
				title: "Snippet Primer",
				status: "ready",
				snapshot: { kind: "primer", capturedAt: "2026-01-01T00:00:00.000Z" },
				contentMd:
					"---\ntitle: Secret\nsecretword: hidden\n---\n# Heading about transforms **bold** $x^2$ <svg><text>svgword</text></svg> The eigenquantities transform predictably.",
			});
			const results = store.search("eigenquantities");
			assert.equal(results.length, 1);
			const snippet = results[0]?.snippet ?? "";
			assert.match(snippet, /<mark>eigenquantities<\/mark>/);
			assert.doesNotMatch(snippet, /<svg/i);
			assert.doesNotMatch(snippet, /secretword|title: Secret/);
			assert.doesNotMatch(snippet, /\*\*/);
			assert.doesNotMatch(snippet, /#{1,6}\s/);
			assert.doesNotMatch(snippet, /\$/);
		} finally {
			db.close();
		}
	});

	it("resolves antigravity slots to managed ACP engines", () => {
		setAntigravityModels([modelFromAntigravityOffer({ id: "gemini-helium", name: "Gemini Helium" })]);
		try {
			const settings = {
				version: 1,
				models: {
					cheap: { model: { provider: "antigravity", id: "gemini-helium" } },
					strong: { model: { provider: "openai", id: "gpt-4o" } },
				},
			} as never;
			const engine = resolveReadingsEngine({ readSettings: () => settings });
			assert.ok(engine);
			assert.equal(engine.model.provider, "antigravity");
			assert.equal(engine.model.id, "gemini-helium");
		} finally {
			setAntigravityModels([]);
		}
	});

	it("routes Antigravity engines through managed ACP for generation and passage discussion", async () => {
		const db = makeMemoryDb();
		try {
			const store = createSqliteReadingsStore(db);
			const engine: PiEngine = {
				model: modelFromAntigravityOffer({ id: "gemini-4-neon", name: "Gemini Neon" }),
				streamFn: rejectAntigravityStream,
				level: "off",
			};

			const created = store.create({
				id: "rdg-acp",
				kind: "primer",
				title: "Limits primer",
				status: "generating",
				snapshot: { kind: "primer", capturedAt: "2026-01-01T00:00:00.000Z", topic: "Limits" },
			});
			const generated = await runReadingGeneration(created.id, {
				store,
				engine,
				runAcp: fakeAcpRunner("gemini-4-neon", ["ACP generated body."]),
			});
			assert.equal(generated?.status, "ready");
			assert.equal(generated?.contentMd, "ACP generated body.");
			assert.equal(generated?.errorText, null);

			const disc = store.createDiscussion({
				id: "disc-acp",
				readingId: created.id,
				passageQuote: "ACP generated body.",
			});
			const updatedDisc = await runPassageDiscussionReply(generated!, disc, "Why?", {
				store,
				engine,
				runAcp: fakeAcpRunner("gemini-4-neon", ["ACP discussion answer."]),
			});
			assert.equal(updatedDisc?.messages.length, 1);
			assert.equal(updatedDisc?.messages[0]?.role, "assistant");
			assert.equal(updatedDisc?.messages[0]?.content, "ACP discussion answer.");
		} finally {
			db.close();
		}
	});
});
