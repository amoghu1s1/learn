/**
 * SQLite persistence adapter for Side Chats (`side_chats` & `side_chat_messages`, Migration v6).
 *
 * Strictly disjoint from main `messages` — side threads never pollute the main
 * teaching transcript, extraction, coverage, or compaction.
 */
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
	SideChatAnchor,
	SideChatDeliveryCounts,
	SideChatMessage,
	SideChatThread,
	SideChatTier,
	UndeliveredSideExchange,
} from "./contract.ts";

interface SideChatRow {
	id: string;
	chat_id: string;
	message_id: string;
	part_id: string;
	block_index: number;
	block_text: string;
	delivered_msg_count: number;
	created_at: string;
	updated_at: string;
}

interface SideChatMessageRow {
	id: string;
	thread_id: string;
	role: "user" | "assistant";
	content: string;
	quotes_json: string;
	model_id: string | null;
	tier: SideChatTier;
	created_at: string;
}

function parseQuotes(raw: string): string[] {
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (!Array.isArray(parsed)) return [];
		return parsed.filter((q): q is string => typeof q === "string");
	} catch {
		return [];
	}
}

function rowToMessage(row: SideChatMessageRow): SideChatMessage {
	return {
		id: row.id,
		threadId: row.thread_id,
		role: row.role,
		content: row.content,
		quotes: parseQuotes(row.quotes_json),
		modelId: row.model_id,
		tier: row.tier,
		createdAt: row.created_at,
	};
}

function rowToThread(row: SideChatRow, messages: SideChatMessage[]): SideChatThread {
	return {
		id: row.id,
		chatId: row.chat_id,
		anchor: {
			messageId: row.message_id,
			partId: row.part_id,
			blockIndex: row.block_index,
			blockText: row.block_text,
		},
		deliveredMsgCount: row.delivered_msg_count,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		messages,
	};
}

export interface CreateSideChatThreadRecordInput {
	readonly id?: string;
	readonly chatId: string;
	readonly anchor: SideChatAnchor;
	readonly now?: string;
}

export interface AppendSideChatMessageInput {
	readonly id?: string;
	readonly threadId: string;
	readonly role: "user" | "assistant";
	readonly content: string;
	readonly quotes?: readonly string[];
	readonly modelId?: string | null;
	readonly tier?: SideChatTier;
	readonly now?: string;
}

export interface ReplaceSideChatMessageInput {
	readonly id: string;
	readonly threadId: string;
	readonly content: string;
	readonly modelId?: string | null;
	readonly tier: SideChatTier;
	readonly now?: string;
}

export interface SideChatStore {
	listThreads(chatId: string): SideChatThread[];
	getThread(threadId: string, chatId?: string): SideChatThread | null;
	createThread(input: CreateSideChatThreadRecordInput): SideChatThread;
	appendMessage(input: AppendSideChatMessageInput): SideChatMessage;
	replaceMessage(input: ReplaceSideChatMessageInput): SideChatMessage | null;
	deleteThread(threadId: string, chatId?: string): boolean;
	readUndeliveredSideExchanges(chatId: string): UndeliveredSideExchange[];
	markSideExchangesDelivered(chatId: string, counts: SideChatDeliveryCounts): void;
}

export function createSqliteSideChatStore(db: DatabaseSync): SideChatStore {
	const listMessagesForThread = (threadId: string): SideChatMessage[] => {
		const rows = db
			.prepare(
				`SELECT id, thread_id, role, content, quotes_json, model_id, tier, created_at
				 FROM side_chat_messages
				 WHERE thread_id = ?
				 ORDER BY created_at ASC, rowid ASC`,
			)
			.all(threadId) as unknown as SideChatMessageRow[];
		return rows.map(rowToMessage);
	};

	const store: SideChatStore = {
		listThreads(chatId) {
			const rows = db
				.prepare(
					`SELECT id, chat_id, message_id, part_id, block_index, block_text,
					        delivered_msg_count, created_at, updated_at
					 FROM side_chats
					 WHERE chat_id = ?
					 ORDER BY updated_at DESC, rowid DESC`,
				)
				.all(chatId) as unknown as SideChatRow[];
			if (rows.length === 0) return [];

			const msgRows = db
				.prepare(
					`SELECT m.id, m.thread_id, m.role, m.content, m.quotes_json,
					        m.model_id, m.tier, m.created_at
					 FROM side_chat_messages m
					 JOIN side_chats t ON t.id = m.thread_id
					 WHERE t.chat_id = ?
					 ORDER BY m.created_at ASC, m.rowid ASC`,
				)
				.all(chatId) as unknown as SideChatMessageRow[];

			const byThread = new Map<string, SideChatMessage[]>();
			for (const row of msgRows) {
				let list = byThread.get(row.thread_id);
				if (!list) {
					list = [];
					byThread.set(row.thread_id, list);
				}
				list.push(rowToMessage(row));
			}

			return rows.map((row) => rowToThread(row, byThread.get(row.id) ?? []));
		},

		getThread(threadId, chatId) {
			const row = (
				chatId !== undefined
					? db
							.prepare(
								`SELECT id, chat_id, message_id, part_id, block_index, block_text,
								        delivered_msg_count, created_at, updated_at
								 FROM side_chats
								 WHERE id = ? AND chat_id = ?`,
							)
							.get(threadId, chatId)
					: db
							.prepare(
								`SELECT id, chat_id, message_id, part_id, block_index, block_text,
								        delivered_msg_count, created_at, updated_at
								 FROM side_chats
								 WHERE id = ?`,
							)
							.get(threadId)
			) as unknown as SideChatRow | undefined;
			if (!row) return null;
			return rowToThread(row, listMessagesForThread(row.id));
		},

		createThread(input) {
			const id = input.id?.trim() || `side_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;
			const now = input.now ?? new Date().toISOString();
			db.prepare(
				`INSERT INTO side_chats (
					id, chat_id, message_id, part_id, block_index, block_text,
					delivered_msg_count, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
			).run(
				id,
				input.chatId,
				input.anchor.messageId,
				input.anchor.partId,
				input.anchor.blockIndex,
				input.anchor.blockText,
				now,
				now,
			);
			return {
				id,
				chatId: input.chatId,
				anchor: { ...input.anchor },
				deliveredMsgCount: 0,
				createdAt: now,
				updatedAt: now,
				messages: [],
			};
		},

		appendMessage(input) {
			const id = input.id?.trim() || `smsg_${randomUUID()}`;
			const now = input.now ?? new Date().toISOString();
			const quotes = input.quotes ? [...input.quotes] : [];
			const tier: SideChatTier = input.tier ?? "cheap";
			const modelId = input.modelId ?? null;

			db.prepare(
				`INSERT INTO side_chat_messages (
					id, thread_id, role, content, quotes_json, model_id, tier, created_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			).run(id, input.threadId, input.role, input.content, JSON.stringify(quotes), modelId, tier, now);

			db.prepare("UPDATE side_chats SET updated_at = ? WHERE id = ?").run(now, input.threadId);

			return {
				id,
				threadId: input.threadId,
				role: input.role,
				content: input.content,
				quotes,
				modelId,
				tier,
				createdAt: now,
			};
		},

		replaceMessage(input) {
			const now = input.now ?? new Date().toISOString();
			const info = db
				.prepare(
					`UPDATE side_chat_messages
					 SET content = ?, model_id = ?, tier = ?
					 WHERE id = ? AND thread_id = ?`,
				)
				.run(input.content, input.modelId ?? null, input.tier, input.id, input.threadId);
			if (Number(info.changes ?? 0) === 0) return null;

			db.prepare("UPDATE side_chats SET updated_at = ? WHERE id = ?").run(now, input.threadId);
			const row = db
				.prepare(
					`SELECT id, thread_id, role, content, quotes_json, model_id, tier, created_at
					 FROM side_chat_messages
					 WHERE id = ? AND thread_id = ?`,
				)
				.get(input.id, input.threadId) as unknown as SideChatMessageRow | undefined;
			return row ? rowToMessage(row) : null;
		},

		deleteThread(threadId, chatId) {
			const info =
				chatId !== undefined
					? db.prepare("DELETE FROM side_chats WHERE id = ? AND chat_id = ?").run(threadId, chatId)
					: db.prepare("DELETE FROM side_chats WHERE id = ?").run(threadId);
			return Number(info.changes ?? 0) > 0;
		},

		readUndeliveredSideExchanges(chatId) {
			const threads = store.listThreads(chatId);
			const undelivered: UndeliveredSideExchange[] = [];
			for (const thread of threads) {
				if (thread.messages.length <= thread.deliveredMsgCount) continue;
				const slice = thread.messages.slice(thread.deliveredMsgCount);
				if (slice.length === 0) continue;
				undelivered.push({
					threadId: thread.id,
					anchor: thread.anchor,
					deliveredMsgCount: thread.deliveredMsgCount,
					totalMsgCount: thread.messages.length,
					messages: slice,
				});
			}
			// Return oldest-updated first so the main tutor reads exchanges chronologically.
			undelivered.reverse();
			return undelivered;
		},

		markSideExchangesDelivered(chatId, counts) {
			const stmt = db.prepare(
				`UPDATE side_chats
				 SET delivered_msg_count = MAX(delivered_msg_count, ?)
				 WHERE id = ? AND chat_id = ?`,
			);
			for (const [threadId, count] of Object.entries(counts)) {
				if (!Number.isSafeInteger(count) || count < 0) continue;
				stmt.run(count, threadId, chatId);
			}
		},
	};

	return store;
}
