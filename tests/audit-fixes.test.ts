import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { applySchema } from "../src/store/sqlite/schema.ts";
import { searchSqliteFts } from "../src/store/sqlite/fts-search.ts";
import { createSqliteLearningPathStore } from "../src/features/learning-path/store.ts";
import { createLearningPathTools } from "../src/features/learning-path/tool.ts";
import { evaluateStrictTeachBar } from "../src/features/mistakes/tool.ts";
import { createSqliteReadingsStore } from "../src/features/readings/store.ts";
import { projectView } from "../src/core/view.ts";
import type { LhMessage } from "../src/core/native-messages.ts";

function createTestDb(): DatabaseSync {
	const db = new DatabaseSync(":memory:");
	db.exec("PRAGMA foreign_keys = ON;");
	applySchema(db);
	return db;
}

describe("audit fixes regression suite", () => {
	it("read_path_source_chunk rejects non-spine paths and enforces file-access policy", async () => {
		const db = createTestDb();
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-audit-fix-"));
		try {
			const now = new Date().toISOString();
			db.prepare("INSERT INTO chats (id, title, kind, created_at, updated_at) VALUES ('arch_1', 'Arch', 'architect', ?, ?)").run(now, now);
			const spineFile = path.join(tmp, "spine.md");
			const unlistedFile = path.join(tmp, "secret.md");
			fs.writeFileSync(spineFile, "alpha\nbeta\ngamma\n");
			fs.writeFileSync(unlistedFile, "do not read\n");

			const store = createSqliteLearningPathStore(db);
			store.createPath({
				id: "lp_sec",
				title: "Sec Path",
				goal: "Verify file access",
				architectChatId: "arch_1",
				sourceSpine: [{ title: "Spine Notes", refId: spineFile }],
				nodes: [{ id: "n1", moduleIdx: 0, nodeIdx: 0, type: "concept", title: "N1" }],
			});

			const restrictedTools = createLearningPathTools({
				store,
				chatId: "arch_1",
				kind: "architect",
				getFileAccessPolicy: () => ({ restricted: true, folders: [] }),
			});
			const readTool = restrictedTools["read_path_source_chunk"] as unknown as {
				execute: (id: string, args: unknown) => Promise<{ isError?: boolean; details?: unknown; content: Array<{ text: string }> }>;
			};

			// Unlisted file rejected even before FS access
			const unlisted = await readTool.execute("c1", { refId: unlistedFile });
			assert.equal(unlisted.isError, true);
			assert.match(unlisted.content[0]?.text ?? "", /sourceSpine/);

			// Spine file rejected when outside restricted folders
			const blocked = await readTool.execute("c2", { refId: spineFile });
			assert.equal(blocked.isError, true);
			assert.match(blocked.content[0]?.text ?? "", /Access denied/i);

			// Spine file succeeds when folder is allowed
			const allowedTools = createLearningPathTools({
				store,
				chatId: "arch_1",
				kind: "architect",
				getFileAccessPolicy: () => ({ restricted: true, folders: [tmp] }),
			});
			const allowedRead = allowedTools["read_path_source_chunk"] as unknown as {
				execute: (id: string, args: unknown) => Promise<{ isError?: boolean; details: { text: string } }>;
			};
			const ok = await allowedRead.execute("c3", { refId: spineFile, offsetLines: 0, limitLines: 2 });
			assert.notEqual(ok.isError, true);
			assert.match(ok.details.text, /alpha/);
		} finally {
			db.close();
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});

	it("evaluateStrictTeachBar allows post-teaching coding_question and learning_path_log_error enforces it", async () => {
		const probeOnlyMessages: LhMessage[] = [
			{
				id: "m1",
				role: "toolResult",
				toolCallId: "tc-probe",
				toolName: "probe",
				isError: false,
				content: [{ type: "text", text: "probe answer" }],
				details: {},
				timestamp: 1,
			} as unknown as LhMessage,
		];
		assert.equal(evaluateStrictTeachBar(probeOnlyMessages).allowed, false);

		const postTeachCodingMessages: LhMessage[] = [
			{
				id: "m1",
				role: "toolResult",
				toolCallId: "tc-pd",
				toolName: "probe_done",
				isError: false,
				content: [{ type: "text", text: "done" }],
				details: {},
				timestamp: 1,
			} as unknown as LhMessage,
			{
				id: "m2",
				role: "assistant",
				content: [{ type: "toolCall", id: "tc-code", name: "coding_question", arguments: { nodeId: "n_code", question: "Write f()" } }],
				timestamp: 2,
			} as unknown as LhMessage,
			{
				id: "m3",
				role: "toolResult",
				toolCallId: "tc-code",
				toolName: "coding_question",
				isError: false,
				content: [{ type: "text", text: "submitted" }],
				details: { passed: false },
				timestamp: 3,
			} as unknown as LhMessage,
		];
		const gate = evaluateStrictTeachBar(postTeachCodingMessages);
		assert.equal(gate.allowed, true);
		assert.equal(gate.originToolCallId, "tc-code");
		assert.equal(gate.activeNodeId, "n_code");

		// learning_path_log_error enforces strict Teach bar when getChatMessages is supplied
		const db = createTestDb();
		try {
			const now = new Date().toISOString();
			db.prepare("INSERT INTO chats (id, title, kind, created_at, updated_at) VALUES ('teach_1', 'Teach', 'teach', ?, ?)").run(now, now);
			const store = createSqliteLearningPathStore(db);
			store.createPath({
				id: "lp_1",
				title: "P",
				goal: "G",
				nodes: [{ id: "node_1", moduleIdx: 0, nodeIdx: 0, type: "concept", title: "N1" }],
			});
			store.linkChat("teach_1", "lp_1", "node_1");

			const blockedTools = createLearningPathTools({
				store,
				chatId: "teach_1",
				kind: "teach",
				getChatMessages: () => probeOnlyMessages,
			});
			const logTool = blockedTools["learning_path_log_error"] as unknown as {
				execute: (id: string, args: unknown) => Promise<{ isError?: boolean }>;
			};
			const refused = await logTool.execute("c1", { concept: "C", whyHappened: "W", howToAvoid: "H" });
			assert.equal(refused.isError, true);

			const allowedTools = createLearningPathTools({
				store,
				chatId: "teach_1",
				kind: "teach",
				getChatMessages: () => postTeachCodingMessages,
			});
			const logToolOk = allowedTools["learning_path_log_error"] as unknown as {
				execute: (id: string, args: unknown) => Promise<{ isError?: boolean }>;
			};
			const ok = await logToolOk.execute("c2", { concept: "C", whyHappened: "W", howToAvoid: "H" });
			assert.notEqual(ok.isError, true);
		} finally {
			db.close();
		}
	});

	it("view.ts keeps practice_check and practice_match at input-available on placeholder ack", () => {
		const msgs: LhMessage[] = [
			{
				id: "a1",
				role: "assistant",
				content: [
					{ type: "toolCall", id: "tc-pc", name: "practice_check", arguments: { statement: "Q1" } },
					{ type: "toolCall", id: "tc-pm", name: "practice_match", arguments: { statement: "Q2" } },
				],
				timestamp: 1,
			} as unknown as LhMessage,
			{
				id: "tr1",
				role: "toolResult",
				toolCallId: "tc-pc",
				toolName: "practice_check",
				isError: false,
				content: [{ type: "text", text: "Posed" }],
				details: null,
				timestamp: 2,
			} as unknown as LhMessage,
			{
				id: "tr2",
				role: "toolResult",
				toolCallId: "tc-pm",
				toolName: "practice_match",
				isError: false,
				content: [{ type: "text", text: "Posed" }],
				details: null,
				timestamp: 3,
			} as unknown as LhMessage,
		];
		const view = projectView(msgs);
		const parts = view.flatMap((m) => m.parts);
		const pc = parts.find((p) => p.type === "tool-practice_check");
		const pm = parts.find((p) => p.type === "tool-practice_match");
		assert.equal(pc?.state, "input-available");
		assert.equal(pm?.state, "input-available");
	});

	it("readings store strips YAML frontmatter and readings_fts drops ghost frontmatter matches", () => {
		const db = createTestDb();
		try {
			const store = createSqliteReadingsStore(db);
			const created = store.create({
				kind: "primer",
				title: "Clean Reading",
				status: "ready",
				snapshot: { kind: "primer", topic: "T", capturedAt: new Date().toISOString() },
				contentMd: "---\nsecret_meta: hidden_token_xyz\n---\n\n# Visible Heading\n\nVisible body text.",
			});
			assert.ok(!created.contentMd.includes("hidden_token_xyz"));
			assert.equal(searchSqliteFts(db, "hidden_token_xyz").length, 0);
			assert.equal(searchSqliteFts(db, "Visible").length, 1);

			// Legacy DB row inserted directly with frontmatter also drops ghost match
			const now = new Date().toISOString();
			db.prepare(
				"INSERT INTO readings (id, kind, title, status, snapshot_json, content_md, created_at, updated_at) VALUES ('rd_legacy', 'primer', 'Legacy', 'ready', '{}', ?, ?, ?)",
			).run("---\nlegacy_fm: legacy_ghost_token\n---\n\nBody only.", now, now);
			assert.equal(searchSqliteFts(db, "legacy_ghost_token").length, 0);
		} finally {
			db.close();
		}
	});
});
