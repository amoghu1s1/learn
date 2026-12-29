import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { subscribe } from "../src/core/events.ts";
import type { LhMessage } from "../src/core/native-messages.ts";
import { openDatabase, withTransaction } from "../src/store/sqlite/db.ts";
import { createSqliteChatStore, observeSqliteChatWrites } from "../src/store/sqlite/chats.ts";
import { createSqliteJobStore } from "../src/store/sqlite/jobs.ts";
import { createSqliteSessionNotesStore } from "../src/store/sqlite/session-notes.ts";

function sha256(text: string): string {
	return createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
}

function makeUserMessage(id: string, text: string, timestamp = Date.now()): LhMessage {
	return {
		id,
		role: "user",
		content: text,
		timestamp,
	};
}

function makeAssistantMessage(id: string, text: string, timestamp = Date.now()): LhMessage {
	return {
		id,
		role: "assistant",
		content: [{ type: "text", text }],
		api: "anthropic-messages",
		provider: "anthropic",
		model: "claude-sonnet-4-5",
		usage: {
			input: 10,
			output: 20,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 30,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp,
	};
}

function runSuite(label: string, makeDbPath: () => { dbPath: string; cleanup: () => void }) {
	test(`${label}: chat store CRUD, Silence Law, observer, and FTS5`, () => {
		const { dbPath, cleanup } = makeDbPath();
		const db = openDatabase(dbPath);
		const chats = createSqliteChatStore(db);

		const events: string[] = [];
		const unsub = subscribe((ev) => {
			if (ev.type === "chats-changed") events.push(ev.type);
		});

		try {
			const created = chats.createChat("Linear Algebra Review");
			assert.equal(events.length, 1);
			assert.equal(created.title, "Linear Algebra Review");
			assert.equal(chats.getChat(created.id)?.messages.length, 0);

			const observed: { transcriptChanged: boolean; count: number }[] = [];
			let invalidated = 0;
			const unobserve = observeSqliteChatWrites(chats, created.id, {
				committed(record, transcriptChanged) {
					observed.push({ transcriptChanged, count: record.messages.length });
				},
				invalidate() {
					invalidated++;
				},
			});

			const msg1 = makeUserMessage("msg_1", "Explain eigenvalues intuitively");
			const msg2 = makeAssistantMessage("msg_2", "Eigenvalues scale eigenvectors without rotating them.");
			chats.saveMessages(created.id, [msg1, msg2]);
			// Silence Law: saveMessages must NOT emit chats-changed.
			assert.equal(events.length, 1);
			assert.deepEqual(observed, [{ transcriptChanged: true, count: 2 }]);

			// Verify normalized parent_id / branch_id / seq links.
			const msgRows = db
				.prepare("SELECT id, seq, parent_id, branch_id, text_content FROM messages WHERE chat_id = ? ORDER BY seq ASC")
				.all(created.id) as unknown as {
				id: string;
				seq: number;
				parent_id: string | null;
				branch_id: string;
				text_content: string;
			}[];
			assert.equal(msgRows.length, 2);
			assert.equal(msgRows[0]!.parent_id, null);
			assert.equal(msgRows[0]!.branch_id, "main");
			assert.equal(msgRows[1]!.parent_id, "msg_1");
			assert.equal(msgRows[1]!.seq, 1);

			// Metadata writes stay silent and pass transcriptChanged = false.
			chats.saveSettings(created.id, { thinkingLevel: "medium" });
			chats.saveTree(created.id, { root: { id: "root", title: "Root", status: "active", children: [] } } as never);
			chats.appendTurnUsage(created.id, {
				id: "turn_1",
				messageId: "msg_2",
				at: new Date().toISOString(),
				model: "anthropic:claude-sonnet-4-5",
				calls: [],
			} as never);
			// Duplicate turn id is idempotent.
			chats.appendTurnUsage(created.id, {
				id: "turn_1",
				messageId: "msg_2",
				at: new Date().toISOString(),
				model: "anthropic:claude-sonnet-4-5",
				calls: [],
			} as never);
			chats.appendExtractionUsage(created.id, {
				startedAt: 1700000000000,
				at: new Date().toISOString(),
				durationMs: 120,
				stages: {
					extractor: { model: "anthropic:claude-haiku", steps: [] },
					auditor: { model: "anthropic:claude-haiku", steps: [] },
				},
			});
			chats.appendExtractionUsage(created.id, {
				startedAt: 1700000000000,
				at: new Date().toISOString(),
				durationMs: 120,
				stages: {
					extractor: { model: "anthropic:claude-haiku", steps: [] },
					auditor: { model: "anthropic:claude-haiku", steps: [] },
				},
			});
			assert.equal(events.length, 1);
			const loaded = chats.getChat(created.id)!;
			assert.equal(loaded.turns?.length, 1);
			assert.equal(loaded.extractions?.length, 1);
			assert.equal(loaded.extractions?.[0]?.startedAt, 1700000000000);

			// Image snapshot integrity.
			const imgBytes = Buffer.from("fake-png-bytes", "utf8");
			const snapId = createHash("sha256").update(imgBytes).digest("hex");
			chats.saveImageSnapshot(created.id, snapId, {
				mimeType: "image/png",
				data: imgBytes.toString("base64"),
				width: 10,
				height: 10,
			});
			assert.equal(chats.getChat(created.id)?.imageSnapshots?.[snapId]?.width, 10);

			// FTS5 search matches title and message text.
			const chatHits = db
				.prepare("SELECT chat_id FROM fts_chats WHERE fts_chats MATCH ?")
				.all("Algebra") as unknown as { chat_id: string }[];
			assert.equal(chatHits.length, 1);
			assert.equal(chatHits[0]!.chat_id, created.id);

			const msgHits = db
				.prepare("SELECT message_id FROM fts_messages WHERE fts_messages MATCH ?")
				.all("eigenvectors") as unknown as { message_id: string }[];
			assert.equal(msgHits.length, 1);
			assert.equal(msgHits[0]!.message_id, "msg_2");

			// Rename updates title, emits chats-changed, preserves updatedAt, updates FTS.
			const beforeRename = chats.getChat(created.id)!.updatedAt;
			chats.renameChat(created.id, "Spectral Theorem Notes");
			assert.equal(events.length, 2);
			assert.equal(chats.getChat(created.id)!.updatedAt, beforeRename);
			const renamedHits = db
				.prepare("SELECT chat_id FROM fts_chats WHERE fts_chats MATCH ?")
				.all("Spectral") as unknown as { chat_id: string }[];
			assert.equal(renamedHits.length, 1);
			const oldTitleHits = db
				.prepare("SELECT chat_id FROM fts_chats WHERE fts_chats MATCH ?")
				.all("Algebra") as unknown as { chat_id: string }[];
			assert.equal(oldTitleHits.length, 0);

			// listChats returns summary without turns/extractions.
			const summaries = chats.listChats();
			assert.equal(summaries.length, 1);
			assert.equal(summaries[0]!.messageCount, 2);
			assert.equal(summaries[0]!.kind, "teach");

			unobserve();
			assert.equal(invalidated, 0);
			assert.equal(chats.deleteChat(created.id), true);
			assert.equal(events.length, 3);
			assert.equal(chats.deleteChat(created.id), false);
		} finally {
			unsub();
			db.close();
			cleanup();
		}
	});

	test(`${label}: session notes optimistic concurrency, jobs UNIQUE dedup, and ON DELETE CASCADE`, async () => {
		const { dbPath, cleanup } = makeDbPath();
		const db = openDatabase(dbPath);
		const chats = createSqliteChatStore(db);
		const notes = createSqliteSessionNotesStore(db);
		const jobs = createSqliteJobStore(db);

		const jobEvents: (string | undefined)[] = [];
		const unsub = subscribe((ev) => {
			if (ev.type === "jobs-changed") jobEvents.push(ev.chatId);
		});

		try {
			const chat = chats.createChat("Cascade Test");

			// Missing note returns null revision.
			assert.deepEqual(await notes.read(chat.id), { text: "", revision: null });

			// Stale save fails with conflict.
			const badCreate = await notes.save(chat.id, "hello", "stale");
			assert.deepEqual(badCreate, { status: "conflict" });

			// Initial save succeeds with SHA-256 hex digest.
			const first = await notes.save(chat.id, "Jacobian determinant intuition", null);
			assert.deepEqual(first, {
				status: "saved",
				revision: sha256("Jacobian determinant intuition"),
			});

			// Conflict when saving with null revision after creation.
			assert.deepEqual(await notes.save(chat.id, "overwrite", null), { status: "conflict" });

			// FTS5 picks up session note content.
			const noteHits = db
				.prepare("SELECT chat_id FROM fts_session_notes WHERE fts_session_notes MATCH ?")
				.all("Jacobian") as unknown as { chat_id: string }[];
			assert.equal(noteHits.length, 1);

			// Update note with expected revision.
			const second = await notes.save(chat.id, "Updated Hessian note", first.revision);
			assert.deepEqual(second, {
				status: "saved",
				revision: sha256("Updated Hessian note"),
			});
			assert.equal(
				(
					db
						.prepare("SELECT chat_id FROM fts_session_notes WHERE fts_session_notes MATCH ?")
						.all("Jacobian") as unknown[]
				).length,
				0,
			);
			assert.equal(
				(
					db
						.prepare("SELECT chat_id FROM fts_session_notes WHERE fts_session_notes MATCH ?")
						.all("Hessian") as unknown[]
				).length,
				1,
			);

			// Jobs store CRUD + UNIQUE(chat_id, tool_call_id) + jobs-changed emission.
			const job = jobs.createJob({
				kind: "research",
				chatId: chat.id,
				toolCallId: "tc_1",
				input: { query: "hessian" },
			});
			assert.equal(jobEvents.length, 1);
			assert.equal(jobs.findJobByToolCallId(chat.id, "tc_1")?.id, job.id);
			assert.throws(() => {
				jobs.createJob({ kind: "research", chatId: chat.id, toolCallId: "tc_1" });
			});
			const updatedJob = jobs.updateJob(job.id, {
				status: "done",
				activity: "complete",
				result: { ok: true },
			});
			assert.equal(updatedJob?.status, "done");
			assert.equal(jobEvents.length, 2);

			// Nested transaction savepoint rollback does not corrupt outer transaction.
			withTransaction(db, () => {
				chats.saveMessages(chat.id, [makeUserMessage("m_outer", "Outer message")]);
				assert.throws(() => {
					withTransaction(db, () => {
						chats.saveMessages(chat.id, [makeUserMessage("m_inner", "Inner message")]);
						throw new Error("rollback inner");
					});
				});
			});
			assert.deepEqual(
				chats.getChat(chat.id)?.messages.map((m) => m.id),
				["m_outer"],
			);

			// Deleting chat cascades to messages, session_notes, jobs, and FTS5 tables.
			assert.equal(chats.deleteChat(chat.id), true);
			assert.equal(
				(db.prepare("SELECT count(*) AS c FROM messages WHERE chat_id = ?").get(chat.id) as { c: number }).c,
				0,
			);
			assert.equal(
				(db.prepare("SELECT count(*) AS c FROM session_notes WHERE chat_id = ?").get(chat.id) as { c: number }).c,
				0,
			);
			assert.equal(
				(db.prepare("SELECT count(*) AS c FROM jobs WHERE chat_id = ?").get(chat.id) as { c: number }).c,
				0,
			);
			assert.equal(
				(db.prepare("SELECT count(*) AS c FROM fts_chats").get() as { c: number }).c,
				0,
			);
			assert.equal(
				(db.prepare("SELECT count(*) AS c FROM fts_messages").get() as { c: number }).c,
				0,
			);
			assert.equal(
				(db.prepare("SELECT count(*) AS c FROM fts_session_notes").get() as { c: number }).c,
				0,
			);
		} finally {
			unsub();
			db.close();
			cleanup();
		}
	});
}

runSuite("memory", () => ({ dbPath: ":memory:", cleanup: () => {} }));
runSuite("wal-file", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-sqlite-test-"));
	return {
		dbPath: path.join(dir, "learnharness.db"),
		cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
	};
});
