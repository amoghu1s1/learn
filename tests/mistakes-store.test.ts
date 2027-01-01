import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";

import { applySchema, SCHEMA_VERSION } from "../src/store/sqlite/schema.ts";
import {
	createMistakeTools,
	createSqliteMistakesStore,
	evaluateStrictTeachBar,
	LIST_MISTAKES_TOOL,
	MistakeRestoreExpiredError,
	PROPOSE_MISTAKE_TOOL,
} from "../src/features/mistakes/index.ts";
import type { LhMessage } from "../src/core/native-messages.ts";

function setupDb(): DatabaseSync {
	const db = new DatabaseSync(":memory:");
	db.exec("PRAGMA foreign_keys = ON");
	applySchema(db);
	return db;
}

function insertChat(db: DatabaseSync, id: string, kind: "teach" | "practice" = "teach") {
	const now = "2026-12-01T00:00:00.000Z";
	db.prepare(
		"INSERT INTO chats (id, title, kind, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
	).run(id, `Chat ${id}`, kind, now, now);
}

function assistantToolCall(id: string, callId: string, name: string, args: Record<string, unknown>): LhMessage {
	return {
		id,
		role: "assistant",
		content: [{ type: "toolCall", id: callId, name, arguments: args }],
		api: "anthropic-messages",
		provider: "anthropic",
		model: "test",
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "toolUse",
		timestamp: Date.now(),
	} as unknown as LhMessage;
}

function toolResult(id: string, callId: string, name: string, details: Record<string, unknown> = {}, isError = false): LhMessage {
	return {
		id,
		role: "toolResult",
		toolCallId: callId,
		toolName: name,
		content: [{ type: "text", text: "ok" }],
		details,
		isError,
		timestamp: Date.now(),
	} as unknown as LhMessage;
}

describe("mistakes vertical slice (v3 migration, store, tools)", () => {
	it("creates v3 schema and supports CRUD + all 7 causes", () => {
		const db = setupDb();
		try {
			assert.ok(SCHEMA_VERSION >= 3);
			const store = createSqliteMistakesStore(db);

			const created = store.create({
				subject: "Physics",
				concept: "Static friction direction",
				cause: "Misconception",
				whyHappened: "I assumed friction always points opposite to motion.",
				howToAvoid: "When I see a stationary block on an incline, I check which way it would slide without friction.",
				status: "saved",
				sourceKind: "manual",
			});
			assert.equal(created.subject, "Physics");
			assert.equal(created.status, "saved");
			assert.equal(store.get(created.id)?.concept, "Static friction direction");

			const better = store.create({
				subject: "Algorithms",
				concept: "Prefix sums instead of nested loops",
				cause: "Better method",
				whyHappened: "I recomputed every subarray sum from scratch.",
				howToAvoid: "When I see repeated range-sum queries, I build a prefix array first.",
				status: "pending",
				sourceKind: "practice",
			});
			assert.equal(better.cause, "Better method");

			const updated = store.update(created.id, {
				concept: "Static friction on a ramp",
				cause: "Mix-up",
			});
			assert.equal(updated?.concept, "Static friction on a ramp");
			assert.equal(updated?.cause, "Mix-up");

			// Invalid cause rejected by CHECK constraint
			assert.throws(() => {
				db.prepare(
					`INSERT INTO mistakes (id, status, source_kind, subject, concept, cause, why_happened, how_to_avoid, created_at, updated_at)
					 VALUES ('bad', 'saved', 'manual', 'Math', 'X', 'NotACause', 'why', 'how', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
				).run();
			});
		} finally {
			db.close();
		}
	});

	it("preserves mistakes with chat_id = NULL when deleting a chat (ON DELETE SET NULL)", () => {
		const db = setupDb();
		try {
			insertChat(db, "chat-del", "practice");
			const store = createSqliteMistakesStore(db);

			const m = store.create({
				chatId: "chat-del",
				subject: "Calculus",
				concept: "Chain rule factor",
				cause: "Forgot",
				whyHappened: "I differentiated the outer function and forgot the inner derivative.",
				howToAvoid: "When I see nested functions f(g(x)), I immediately write '* g'(x)' as a placeholder.",
				status: "saved",
				sourceKind: "practice",
			});
			assert.equal(m.chatId, "chat-del");

			db.prepare("DELETE FROM chats WHERE id = ?").run("chat-del");
			const survived = store.get(m.id);
			assert.ok(survived);
			assert.equal(survived.chatId, null);
			assert.equal(survived.concept, "Chain rule factor");
		} finally {
			db.close();
		}
	});

	it("renames and merges subjects in a single transaction", () => {
		const db = setupDb();
		try {
			const store = createSqliteMistakesStore(db);
			store.create({
				subject: "Calc",
				concept: "u-substitution bounds",
				cause: "Wrong steps",
				whyHappened: "I forgot to change the limits.",
				howToAvoid: "When I substitute u, I immediately rewrite the upper and lower bounds in u.",
				status: "saved",
			});
			store.create({
				subject: "Calculus",
				concept: "Integration by parts sign",
				cause: "Wrong steps",
				whyHappened: "I dropped the minus sign.",
				howToAvoid: "When I apply IBP, I put brackets around v*du.",
				status: "saved",
			});

			const merged = store.updateSubject("Calc", { newName: "Calculus", color: "#3b82f6" });
			assert.equal(merged.name, "Calculus");
			assert.equal(merged.count, 2);
			assert.equal(merged.color, "#3b82f6");

			const subjects = store.listSubjects();
			assert.equal(subjects.length, 1);
			assert.equal(subjects[0]?.name, "Calculus");
			assert.equal(subjects[0]?.count, 2);
		} finally {
			db.close();
		}
	});

	it("supports soft-delete and 7-day undo restore, rejecting expired restores", () => {
		const db = setupDb();
		try {
			const store = createSqliteMistakesStore(db);
			const m = store.create({
				subject: "Linear Algebra",
				concept: "Non-commutative matrix multiply",
				cause: "Mix-up",
				whyHappened: "I swapped AB and BA.",
				howToAvoid: "When I multiply matrices, I check inner dimensions and never commute.",
				status: "saved",
				now: "2026-12-01T00:00:00.000Z",
			});

			const deleted = store.softDelete(m.id, "2026-12-01T00:00:00.000Z");
			assert.equal(deleted?.status, "deleted");
			assert.equal(store.list({}).length, 0);

			// Within 7 days -> restore succeeds
			const restored = store.restore(m.id, "2026-12-06T00:00:00.000Z");
			assert.equal(restored?.status, "saved");
			assert.equal(restored?.deletedAt, null);

			// Soft-delete again, then try restoring after 8 days -> throws MistakeRestoreExpiredError
			store.softDelete(m.id, "2026-12-01T00:00:00.000Z");
			assert.throws(
				() => store.restore(m.id, "2026-12-09T00:00:01.000Z"),
				MistakeRestoreExpiredError,
			);

			const purged = store.purgeExpiredDeleted("2026-12-09T00:00:01.000Z");
			assert.equal(purged, 1);
			assert.equal(store.get(m.id), null);
		} finally {
			db.close();
		}
	});

	it("indexes mistakes in FTS5 and keeps triggers in sync on update and delete", () => {
		const db = setupDb();
		try {
			const store = createSqliteMistakesStore(db);
			const m = store.create({
				subject: "Probability",
				concept: "Bayes theorem denominator",
				cause: "Didn't apply",
				whyHappened: "I forgot to normalize by the total probability of evidence.",
				howToAvoid: "When I invert conditional probability, I write the full law of total probability first.",
				problemStatement: "Given a rare disease with 1% prevalence and 95% sensitivity...",
				topic: "conditional probability",
				status: "saved",
			});

			assert.equal(store.list({ query: "prevalence" }).length, 1);
			assert.equal(store.list({ query: "normalize" }).length, 1);

			store.update(m.id, { whyHappened: "I skipped the partition sum." });
			assert.equal(store.list({ query: "normalize" }).length, 0);
			assert.equal(store.list({ query: "partition" }).length, 1);

			db.prepare("DELETE FROM mistakes WHERE id = ?").run(m.id);
			assert.equal(store.list({ query: "partition" }).length, 0);
		} finally {
			db.close();
		}
	});

	it("supports two-stage list_mistakes tool (summary -> ids)", async () => {
		const db = setupDb();
		try {
			const store = createSqliteMistakesStore(db);
			const m1 = store.create({
				subject: "Physics",
				concept: "Impulse vs work",
				cause: "Mix-up",
				whyHappened: "I used F*d when I needed F*t.",
				howToAvoid: "When I see momentum change, I reach for F*t.",
				status: "saved",
			});
			store.create({
				subject: "Physics",
				concept: "Vector sign in 1D",
				cause: "Wrong steps",
				whyHappened: "I forgot to fix the positive axis.",
				howToAvoid: "When I start kinematics, I draw a +x arrow first.",
				status: "saved",
			});

			const tools = createMistakeTools({
				store,
				chatId: "c1",
				kind: "teach",
				getMessages: () => [],
			});

			const stage1 = await tools[LIST_MISTAKES_TOOL]!.execute("call-1", { detail: "summary" });
			const text1 = (stage1.content[0] as { text: string }).text;
			assert.match(text1, /2 mistakes \(summary/);
			assert.match(text1, new RegExp(m1.id));
			assert.doesNotMatch(text1, /I used F\*d/);

			const stage2 = await tools[LIST_MISTAKES_TOOL]!.execute("call-2", { ids: [m1.id] });
			const text2 = (stage2.content[0] as { text: string }).text;
			assert.match(text2, /Impulse vs work/);
			assert.match(text2, /I used F\*d/);
			assert.doesNotMatch(text2, /Vector sign in 1D/);
		} finally {
			db.close();
		}
	});

	it("auto-enriches Practice propose_mistake from foldPracticeLedger", async () => {
		const db = setupDb();
		try {
			insertChat(db, "prac-1", "practice");
			const store = createSqliteMistakesStore(db);

			const messages: LhMessage[] = [
				assistantToolCall("m1", "pose-1", "problem", {
					statement: "Compute the determinant of a 3x3 singular matrix.",
					topic: "determinants",
					target: ["node-det", "node-rank"],
					mode: "composition",
				}),
				toolResult("m2", "pose-1", "problem", { ok: true }),
				assistantToolCall("m3", "conc-1", "conclude", {
					outcome: "solvedWithHints",
					rung: "R3",
					missClass: "cue-miss",
				}),
				toolResult("m4", "conc-1", "conclude", { ok: true }),
			];

			const tools = createMistakeTools({
				store,
				chatId: "prac-1",
				kind: "practice",
				getMessages: () => messages,
			});

			const res = await tools[PROPOSE_MISTAKE_TOOL]!.execute("prop-1", {
				concept: "Linearly dependent rows imply zero determinant",
				cause: "Didn't apply",
				whyHappened: "I started cofactor expansion instead of spotting row 3 = row 1 + row 2.",
				howToAvoid: "When I see a 3x3 determinant, I scan for linear combinations first.",
			});
			assert.equal(res.isError, undefined);
			const saved = res.details as {
				status: string;
				sourceKind: string;
				problemStatement: string | null;
				nodeIds: string[];
				topic: string | null;
				rung: string | null;
				missClass: string | null;
			};
			assert.equal(saved.status, "pending");
			assert.equal(saved.sourceKind, "practice");
			assert.equal(saved.problemStatement, "Compute the determinant of a 3x3 singular matrix.");
			assert.deepEqual(saved.nodeIds, ["node-det", "node-rank"]);
			assert.equal(saved.topic, "determinants");
			assert.equal(saved.rung, "R3");
			assert.equal(saved.missClass, "cue-miss");
		} finally {
			db.close();
		}
	});

	it("enforces strict Teach bar: blocks probe/predict, allows post-teaching quiz/explain with active nodeId", async () => {
		const db = setupDb();
		try {
			insertChat(db, "teach-1", "teach");
			const store = createSqliteMistakesStore(db);

			// 1. Pre-probe_done (diagnostic probe turn) -> BLOCKED
			const probeMessages: LhMessage[] = [
				assistantToolCall("m1", "q-probe", "quiz", { nodeId: "n0" }),
				toolResult("m2", "q-probe", "quiz", { correct: false }),
			];
			assert.equal(evaluateStrictTeachBar(probeMessages).allowed, false);

			// 2. Post-probe_done, untaught predict -> BLOCKED
			const predictMessages: LhMessage[] = [
				assistantToolCall("m0", "pd-1", "probe_done", {}),
				toolResult("m0r", "pd-1", "probe_done", { ok: true }),
				assistantToolCall("m1", "q-pred", "quiz", { type: "predict", nodeId: "n1" }),
				toolResult("m2", "q-pred", "quiz", { correct: false, questionType: "predict" }),
			];
			assert.equal(evaluateStrictTeachBar(predictMessages).allowed, false);

			const toolsPredict = createMistakeTools({
				store,
				chatId: "teach-1",
				kind: "teach",
				getMessages: () => predictMessages,
			});
			const blockedRes = await toolsPredict[PROPOSE_MISTAKE_TOOL]!.execute("prop-bad", {
				concept: "Prediction guess",
				cause: "Never learned",
				whyHappened: "I guessed before learning.",
				howToAvoid: "Learn it first.",
			});
			assert.equal(blockedRes.isError, true);
			assert.equal(store.list({}).length, 0);

			// 3. Post-teaching quiz check -> ALLOWED + attaches nodeId
			const teachQuizMessages: LhMessage[] = [
				assistantToolCall("m0", "pd-1", "probe_done", {}),
				toolResult("m0r", "pd-1", "probe_done", { ok: true }),
				assistantToolCall("m1", "q-check", "quiz", { nodeId: "plan-node-42" }),
				toolResult("m2", "q-check", "quiz", { correct: false }),
			];
			const gateQuiz = evaluateStrictTeachBar(teachQuizMessages);
			assert.equal(gateQuiz.allowed, true);
			assert.equal(gateQuiz.activeNodeId, "plan-node-42");

			const toolsTeach = createMistakeTools({
				store,
				chatId: "teach-1",
				kind: "teach",
				getMessages: () => teachQuizMessages,
			});
			const okRes = await toolsTeach[PROPOSE_MISTAKE_TOOL]!.execute("prop-ok", {
				concept: "Eigenvalue multiplicity",
				cause: "Mix-up",
				whyHappened: "I confused algebraic and geometric multiplicity.",
				howToAvoid: "When I check diagonalizability, I compare eigenspace dimension to algebraic multiplicity.",
			});
			assert.equal(okRes.isError, undefined);
			const saved = okRes.details as { pathNodeId: string | null; nodeIds: string[]; originToolCallId: string | null };
			// Teach plan slug must NOT be written into pathNodeId/nodeIds.
			assert.equal(saved.pathNodeId, null);
			assert.deepEqual(saved.nodeIds, []);
			assert.equal(saved.originToolCallId, "q-check");

			// Derived chat-link pathNodeId wins over model-supplied value.
			const toolsDerived = createMistakeTools({
				store,
				chatId: "teach-1",
				kind: "teach",
				getMessages: () => teachQuizMessages,
				getPathNodeId: () => "lp-derived-node",
			});
			const derivedRes = await toolsDerived[PROPOSE_MISTAKE_TOOL]!.execute("prop-derived", {
				concept: "Derived link wins",
				cause: "Mix-up",
				whyHappened: "Mixed up the derived link.",
				howToAvoid: "Trust the chat link.",
				pathNodeId: "model-supplied-slug",
			});
			assert.equal((derivedRes.details as { pathNodeId: string | null }).pathNodeId, "lp-derived-node");

			// 4. Post-teaching explain check -> ALLOWED
			const teachExplainMessages: LhMessage[] = [
				assistantToolCall("m0", "pd-1", "probe_done", {}),
				toolResult("m0r", "pd-1", "probe_done", { ok: true }),
				assistantToolCall("m1", "ex-1", "explain", { nodeId: "plan-node-99" }),
				toolResult("m2", "ex-1", "explain", { kind: "explain" }),
			];
			const gateExplain = evaluateStrictTeachBar(teachExplainMessages);
			assert.equal(gateExplain.allowed, true);
			assert.equal(gateExplain.activeNodeId, "plan-node-99");
		} finally {
			db.close();
		}
	});

	it("listSubjects(status) counts only that status and omits ghost (0) subjects", () => {
		const db = setupDb();
		try {
			const store = createSqliteMistakesStore(db);
			const base = { cause: "Forgot" as const, whyHappened: "why", howToAvoid: "how" };
			store.create({ ...base, subject: "Physics", concept: "saved physics", status: "saved" });
			store.create({ ...base, subject: "Physics", concept: "pending physics", status: "pending" });
			store.create({ ...base, subject: "Chemistry", concept: "pending chem", status: "pending" });
			const bio = store.create({ ...base, subject: "Biology", concept: "dismissed bio", status: "saved" });
			store.update(bio.id, { status: "dismissed" });

			const savedSubjects = store.listSubjects("saved");
			assert.deepEqual(savedSubjects.map((s) => [s.name, s.count]), [["Physics", 1]]);

			const pendingSubjects = store.listSubjects("pending");
			assert.deepEqual(
				pendingSubjects.map((s) => [s.name, s.count]).sort(),
				[
					["Chemistry", 1],
					["Physics", 1],
				],
			);
		} finally {
			db.close();
		}
	});

	it("auto-links pathNodeId from learning_path_chats when created via chatId only", () => {
		const db = setupDb();
		try {
			const now = "2026-12-01T00:00:00.000Z";
			insertChat(db, "chat-lp", "practice");
			db.prepare("INSERT INTO learning_paths (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)").run("path-1", "P", now, now);
			db.prepare(
				"INSERT INTO learning_path_nodes (id, path_id, module_idx, node_idx, type, title, updated_at) VALUES (?, 'path-1', 0, 0, 'concept', 'Nodes', ?)",
			).run("lp-node-1", now);
			db.prepare("INSERT INTO learning_path_chats (chat_id, path_id, node_id) VALUES ('chat-lp', 'path-1', 'lp-node-1')").run();

			const store = createSqliteMistakesStore(db);
			const auto = store.create({
				chatId: "chat-lp",
				subject: "Math",
				concept: "Auto linked",
				cause: "Forgot",
				whyHappened: "Forgot.",
				howToAvoid: "Link it.",
				status: "pending",
			});
			assert.equal(auto.pathNodeId, "lp-node-1");

			const explicit = store.create({
				chatId: "chat-lp",
				pathNodeId: "lp-explicit",
				subject: "Math",
				concept: "Explicit wins",
				cause: "Forgot",
				whyHappened: "Forgot.",
				howToAvoid: "Link it.",
				status: "pending",
			});
			assert.equal(explicit.pathNodeId, "lp-explicit");
		} finally {
			db.close();
		}
	});

	it("enriches Practice mistakes from coding_question/coding_problem poses", async () => {
		const db = setupDb();
		try {
			insertChat(db, "prac-code", "practice");
			const store = createSqliteMistakesStore(db);
			const messages: LhMessage[] = [
				assistantToolCall("m1", "code-1", "coding_question", {
					question: "Reverse the linked list in place.",
					topic: "Linked lists",
					nodeId: "gn-reverse",
				}),
				toolResult("m2", "code-1", "coding_question", { ok: true }),
			];
			const tools = createMistakeTools({
				store,
				chatId: "prac-code",
				kind: "practice",
				getMessages: () => messages,
			});
			const res = await tools[PROPOSE_MISTAKE_TOOL]!.execute("prop-code", {
				concept: "Dropped the prev pointer",
				cause: "Wrong steps",
				whyHappened: "I overwrote next before saving prev.",
				howToAvoid: "Save prev before rewiring next.",
			});
			assert.equal(res.isError, undefined);
			const saved = res.details as { problemStatement: string | null; nodeIds: string[]; topic: string | null };
			assert.equal(saved.problemStatement, "Reverse the linked list in place.");
			assert.deepEqual(saved.nodeIds, ["gn-reverse"]);
			assert.equal(saved.topic, "Linked lists");
		} finally {
			db.close();
		}
	});

	it("builds a concise drill prompt for selected mistake IDs", () => {
		const db = setupDb();
		try {
			const store = createSqliteMistakesStore(db);
			const m = store.create({
				subject: "Stats",
				concept: "p-value interpretation",
				cause: "Misconception",
				whyHappened: "I treated p-value as P(H0 is true).",
				howToAvoid: "When I interpret p, I condition on H0 being true.",
				topic: "hypothesis testing",
				status: "saved",
			});

			const { prompt, mistakes } = store.buildDrillPrompt([m.id]);
			assert.equal(mistakes.length, 1);
			assert.match(prompt, /p-value interpretation/);
			assert.match(prompt, /condition on H0/);
		} finally {
			db.close();
		}
	});
});
