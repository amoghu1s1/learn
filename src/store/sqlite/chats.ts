import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { emit } from "../../core/events.ts";
import type { ChatStore, ChatWriteOptions } from "../../core/ports.ts";
import type {
	ChatSettings,
	ChatSummary,
	ExtractionRunUsage,
	ImageSnapshot,
	PlanTree,
	PracticeSessionMeta,
	SavedChatRecord,
	TurnUsage,
} from "../../core/contracts.ts";
import { CURRENT_CHAT_VERSION, MAX_READABLE_CHAT_VERSION } from "../../core/contracts.ts";
import {
	validAntigravityResume,
	type AntigravityResumeReference,
	type StoredChatRecord,
} from "../../core/antigravity-resume.ts";
import type { LhMessage } from "../../core/native-messages.ts";
import { activeProblemOf, danglingQuestionOf } from "../../core/native-messages.ts";
import { phaseAt3Lh } from "../../core/phases.ts";
import { withTransaction } from "./db.ts";

const MAIN_BRANCH_ID = "main";

interface ChatWriteObserver {
	committed(record: SavedChatRecord, transcriptChanged: boolean): void;
	invalidate(): void;
}

interface SqliteChatWriteRegistry {
	readonly adapters: WeakMap<ChatStore, DatabaseSync>;
	readonly resolvers: WeakMap<ChatStore, () => DatabaseSync>;
	readonly byDb: WeakMap<DatabaseSync, Map<string, Set<ChatWriteObserver>>>;
}

const observerHost = globalThis as typeof globalThis & {
	__lhSqliteChatWriteObservers?: SqliteChatWriteRegistry;
};
const writeObservers = (observerHost.__lhSqliteChatWriteObservers ??= {
	adapters: new WeakMap(),
	resolvers: new WeakMap(),
	byDb: new WeakMap(),
});

/** Register a lazy ChatStore wrapper so `observeSqliteChatWrites` resolves its active DB at call time. */
export function registerLazyChatStoreResolver(store: ChatStore, resolveDb: () => DatabaseSync): void {
	writeObservers.resolvers.set(store, resolveDb);
}

function assertChatId(id: string): void {
	if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`Invalid chat id: ${id}`);
}

/**
 * Internal, live-only observation of committed writes on a SQLite ChatStore.
 * Mirrors `observeChatWrites` in `src/store/chats.ts`.
 */
export function observeSqliteChatWrites(
	store: ChatStore,
	id: string,
	observer: ChatWriteObserver,
): () => void {
	const db = writeObservers.adapters.get(store) ?? writeObservers.resolvers.get(store)?.();
	if (!db) throw new Error("Record extraction requires an observable chat store");
	assertChatId(id);
	let byChat = writeObservers.byDb.get(db);
	if (!byChat) {
		byChat = new Map();
		writeObservers.byDb.set(db, byChat);
	}
	const observers = byChat.get(id) ?? new Set<ChatWriteObserver>();
	observers.add(observer);
	byChat.set(id, observers);
	return () => {
		observers.delete(observer);
		if (observers.size === 0 && byChat.get(id) === observers) byChat.delete(id);
	};
}

function getChatObservers(db: DatabaseSync, id: string): Set<ChatWriteObserver> | undefined {
	return writeObservers.byDb.get(db)?.get(id);
}

function invalidateChatObservers(observers?: Set<ChatWriteObserver>): void {
	for (const observer of observers ?? []) {
		try {
			observer.invalidate();
		} catch {
			/* The lease owns this latch. */
		}
	}
}

function notifyChatObservers(
	db: DatabaseSync,
	id: string,
	record: StoredChatRecord,
	transcriptChanged: boolean,
): void {
	const observers = getChatObservers(db, id);
	if (!observers?.size) return;
	try {
		const current: SavedChatRecord = transcriptChanged
			? (JSON.parse(JSON.stringify(record)) as SavedChatRecord)
			: record;
		for (const observer of observers) observer.committed(current, transcriptChanged);
	} catch {
		invalidateChatObservers(observers);
	}
}

/** Extract searchable plain text from an `LhMessage` for `fts_messages`. */
export function extractMessageText(message: LhMessage): string {
	const content: unknown = message.content;
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const block of content) {
		if (
			block !== null &&
			typeof block === "object" &&
			"type" in block &&
			block.type === "text" &&
			"text" in block &&
			typeof block.text === "string" &&
			block.text.length > 0
		) {
			parts.push(block.text);
		}
	}
	return parts.join("\n");
}

function messageTimestampIso(message: LhMessage, fallback: string): string {
	const ts = (message as { timestamp?: unknown }).timestamp;
	if (typeof ts === "number" && Number.isFinite(ts)) {
		return new Date(ts).toISOString();
	}
	if (typeof ts === "string" && ts.length > 0) return ts;
	return fallback;
}

interface ChatRow {
	id: string;
	title: string;
	kind: string;
	created_at: string;
	updated_at: string;
	tree_json: string | null;
	settings_json: string | null;
	practice_meta_json: string | null;
	antigravity_resume: string | null;
	active_branch_id: string | null;
	version: number;
}

interface PayloadRow {
	payload_json: string;
}

interface SnapshotRow {
	snapshot_id: string;
	payload_json: string;
}

function parseJson<T>(raw: string | null): T | undefined {
	if (raw === null) return undefined;
	return JSON.parse(raw) as T;
}

function loadStoredChat(db: DatabaseSync, id: string): StoredChatRecord | null {
	try {
		assertChatId(id);
	} catch {
		return null;
	}
	const row = db
		.prepare(
			`SELECT id, title, kind, created_at, updated_at, tree_json, settings_json,
			        practice_meta_json, antigravity_resume, active_branch_id, version
			 FROM chats WHERE id = ?`,
		)
		.get(id) as ChatRow | undefined;
	if (!row) return null;

	if (typeof row.version === "number" && row.version > MAX_READABLE_CHAT_VERSION) {
		console.error(
			`[chat ${id}] record stamped with schema version ${row.version} > ${MAX_READABLE_CHAT_VERSION} — this app build is older; refusing to read it`,
		);
		return null;
	}

	const messageRows = db
		.prepare(
			`SELECT payload_json FROM messages
			 WHERE chat_id = ? AND branch_id = ?
			 ORDER BY seq ASC`,
		)
		.all(id, MAIN_BRANCH_ID) as unknown as PayloadRow[];
	const messages = messageRows.map((r) => JSON.parse(r.payload_json) as LhMessage);

	const snapshotRows = db
		.prepare(
			`SELECT snapshot_id, payload_json FROM chat_image_snapshots
			 WHERE chat_id = ?
			 ORDER BY created_at ASC, snapshot_id ASC`,
		)
		.all(id) as unknown as SnapshotRow[];

	const turnRows = db
		.prepare(
			`SELECT payload_json FROM chat_turn_usage
			 WHERE chat_id = ?
			 ORDER BY rowid ASC`,
		)
		.all(id) as unknown as PayloadRow[];

	const extractionRows = db
		.prepare(
			`SELECT payload_json FROM chat_extraction_usage
			 WHERE chat_id = ?
			 ORDER BY rowid ASC`,
		)
		.all(id) as unknown as PayloadRow[];

	const record: StoredChatRecord = {
		id: row.id,
		title: row.title,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		messages,
		version: row.version,
		...(row.kind === "practice" || row.kind === "architect" ? { kind: row.kind } : {}),
	};

	const tree = parseJson<PlanTree>(row.tree_json);
	if (tree !== undefined) record.tree = tree;

	const settings = parseJson<ChatSettings>(row.settings_json);
	if (settings !== undefined) record.settings = settings;

	const practiceMeta = parseJson<PracticeSessionMeta>(row.practice_meta_json);
	if (practiceMeta !== undefined) record.practiceMeta = practiceMeta;

	if (snapshotRows.length > 0) {
		const imageSnapshots: Record<string, ImageSnapshot> = {};
		for (const snap of snapshotRows) {
			imageSnapshots[snap.snapshot_id] = JSON.parse(snap.payload_json) as ImageSnapshot;
		}
		record.imageSnapshots = imageSnapshots;
	}

	if (turnRows.length > 0) {
		record.turns = turnRows.map((r) => JSON.parse(r.payload_json) as TurnUsage);
	}

	if (extractionRows.length > 0) {
		record.extractions = extractionRows.map((r) => JSON.parse(r.payload_json) as ExtractionRunUsage);
	}

	const resume = parseJson<AntigravityResumeReference>(row.antigravity_resume);
	if (resume !== undefined && validAntigravityResume(resume, messages.length)) {
		record.antigravityResume = resume;
	}

	return record;
}

/**
 * SQLite adapter for `ChatStore` (WAL + branching-ready `messages` + FTS5).
 * Preserves the Silence Law (`emit("chats-changed", {})` ONLY on `createChat`,
 * `renameChat`, and `deleteChat`).
 */
export function createSqliteChatStore(db: DatabaseSync): ChatStore {
	function createChat(title: string, kind?: "practice" | "architect"): SavedChatRecord {
		const now = new Date().toISOString();
		const id = `chat_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 8)}`;
		const normalizedTitle = title.trim() || "Untitled session";
		const dbKind = kind === "practice" || kind === "architect" ? kind : "teach";
		db.prepare(
			`INSERT INTO chats (id, title, kind, created_at, updated_at, version)
			 VALUES (?, ?, ?, ?, ?, ?)`,
		).run(id, normalizedTitle, dbKind, now, now, CURRENT_CHAT_VERSION);

		const saved: SavedChatRecord = {
			id,
			title: normalizedTitle,
			createdAt: now,
			updatedAt: now,
			messages: [],
			version: CURRENT_CHAT_VERSION,
			...(kind !== undefined ? { kind } : {}),
		};
		emit("chats-changed", {});
		return saved;
	}

	function getChat(id: string): StoredChatRecord | null {
		try {
			return loadStoredChat(db, id);
		} catch (err) {
			console.error(`[chat ${id}] sqlite read failed:`, err);
			return null;
		}
	}

	function listChats(projectMessages?: (record: StoredChatRecord) => readonly LhMessage[]): ChatSummary[] {
		try {
			const rows = db
				.prepare("SELECT id FROM chats ORDER BY updated_at DESC")
				.all() as unknown as { id: string }[];
			const summaries: ChatSummary[] = [];
			for (const row of rows) {
				try {
					const record = loadStoredChat(db, row.id);
					if (!record) continue;
					const {
						messages,
						tree: _tree,
						turns: _turns,
						extractions: _extractions,
						imageSnapshots: _imageSnapshots,
						antigravityResume: _antigravityResume,
						...summary
					} = record;
					const projected = projectMessages?.(record) ?? messages;
					summaries.push({
						...summary,
						kind: summary.kind ?? "teach",
						messageCount: messages.length,
						phase: phaseAt3Lh(messages),
						pendingQuestion: danglingQuestionOf(projected) !== null,
						pendingProblem: activeProblemOf(projected) !== null,
					});
				} catch (err) {
					console.error(`[chat ${row.id}] summary read or projection failed:`, err);
				}
			}
			return summaries;
		} catch {
			return [];
		}
	}

	function saveMessages(id: string, messages: LhMessage[], _options?: ChatWriteOptions): void {
		const observers = getChatObservers(db, id);
		let updated: StoredChatRecord;
		try {
			updated = withTransaction(db, () => {
				const existing = loadStoredChat(db, id);
				if (!existing) throw new Error(`Chat not found: ${id}`);

				// Invalidate synchronized prefix on rewrite/truncation or compaction.
				const count = existing.antigravityResume?.messageCount;
				let nextResume = existing.antigravityResume;
				if (
					count !== undefined &&
					(messages.length < count ||
						JSON.stringify(messages.slice(0, count)) !==
							JSON.stringify(existing.messages.slice(0, count)) ||
						messages
							.slice(count)
							.some((m) => m.role === "custom" && m.customType === "compaction"))
				) {
					nextResume = undefined;
				}

				const now = new Date().toISOString();
				db.prepare(
					`UPDATE chats
					 SET updated_at = ?, antigravity_resume = ?, version = ?
					 WHERE id = ?`,
				).run(
					now,
					nextResume ? JSON.stringify(nextResume) : null,
					CURRENT_CHAT_VERSION,
					id,
				);

				// Replace branch rows inside the same transaction. Triggers keep fts_messages synced.
				db.prepare("DELETE FROM messages WHERE chat_id = ? AND branch_id = ?").run(
					id,
					MAIN_BRANCH_ID,
				);

				const insertMsg = db.prepare(
					`INSERT INTO messages (id, chat_id, seq, parent_id, branch_id, role, text_content, payload_json, created_at)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				);
				const existsInOtherChat = db.prepare(
					"SELECT 1 FROM messages WHERE id = ? AND chat_id != ? LIMIT 1",
				);

				const seenIds = new Set<string>();
				let prevId: string | null = null;
				for (let seq = 0; seq < messages.length; seq++) {
					const msg = messages[seq]!;
					let rowId = typeof msg.id === "string" && msg.id.length > 0 ? msg.id : `${id}:seq:${seq}`;
					if (seenIds.has(rowId) || existsInOtherChat.get(rowId, id)) {
						rowId = `${id}:${typeof msg.id === "string" && msg.id.length > 0 ? msg.id : "msg"}:${seq}`;
					}
					seenIds.add(rowId);
					insertMsg.run(
						rowId,
						id,
						seq,
						prevId,
						MAIN_BRANCH_ID,
						msg.role,
						extractMessageText(msg),
						JSON.stringify(msg),
						messageTimestampIso(msg, now),
					);
					prevId = rowId;
				}

				const nextRecord: StoredChatRecord = {
					...existing,
					messages,
					updatedAt: now,
					version: CURRENT_CHAT_VERSION,
				};
				if (nextResume) {
					nextRecord.antigravityResume = nextResume;
				} else {
					delete nextRecord.antigravityResume;
				}
				return nextRecord;
			});
		} catch (error) {
			invalidateChatObservers(observers);
			throw error;
		}
		notifyChatObservers(db, id, updated, true);
	}

	function saveAntigravityResume(id: string, reference?: AntigravityResumeReference): void {
		const observers = getChatObservers(db, id);
		let updated: StoredChatRecord | null = null;
		try {
			updated = withTransaction(db, () => {
				const existing = loadStoredChat(db, id);
				if (!existing) throw new Error(`Chat not found: ${id}`);
				if (reference) {
					if (!validAntigravityResume(reference, existing.messages.length)) {
						throw new Error("Invalid Antigravity resume reference");
					}
					const normalized: AntigravityResumeReference = {
						sessionId: reference.sessionId,
						messageCount: reference.messageCount,
						fingerprint: reference.fingerprint,
					};
					db.prepare("UPDATE chats SET antigravity_resume = ?, version = ? WHERE id = ?").run(
						JSON.stringify(normalized),
						CURRENT_CHAT_VERSION,
						id,
					);
					return { ...existing, antigravityResume: normalized, version: CURRENT_CHAT_VERSION };
				}
				if (!existing.antigravityResume) return null;
				db.prepare("UPDATE chats SET antigravity_resume = NULL, version = ? WHERE id = ?").run(
					CURRENT_CHAT_VERSION,
					id,
				);
				const cleared = { ...existing, version: CURRENT_CHAT_VERSION };
				delete cleared.antigravityResume;
				return cleared;
			});
		} catch (error) {
			invalidateChatObservers(observers);
			throw error;
		}
		if (updated) notifyChatObservers(db, id, updated, false);
	}

	function saveImageSnapshot(id: string, snapshotId: string, image: ImageSnapshot): void {
		if (
			!/^[a-f0-9]{64}$/.test(snapshotId) ||
			createHash("sha256").update(Buffer.from(image.data, "base64")).digest("hex") !== snapshotId
		) {
			throw new Error("Invalid image snapshot identity");
		}
		const observers = getChatObservers(db, id);
		let updated: StoredChatRecord | null = null;
		try {
			updated = withTransaction(db, () => {
				const existing = loadStoredChat(db, id);
				if (!existing) throw new Error(`Chat not found: ${id}`);
				const already = db
					.prepare("SELECT 1 FROM chat_image_snapshots WHERE chat_id = ? AND snapshot_id = ?")
					.get(id, snapshotId);
				if (already) return null;
				const stored: ImageSnapshot = {
					mimeType: image.mimeType,
					data: image.data,
					width: image.width,
					height: image.height,
				};
				db.prepare(
					`INSERT INTO chat_image_snapshots (chat_id, snapshot_id, payload_json, created_at)
					 VALUES (?, ?, ?, ?)`,
				).run(id, snapshotId, JSON.stringify(stored), new Date().toISOString());
				return {
					...existing,
					imageSnapshots: { ...existing.imageSnapshots, [snapshotId]: stored },
				};
			});
		} catch (error) {
			invalidateChatObservers(observers);
			throw error;
		}
		if (updated) notifyChatObservers(db, id, updated, false);
	}

	function saveTree(id: string, tree: PlanTree): void {
		const observers = getChatObservers(db, id);
		let updated: StoredChatRecord;
		try {
			updated = withTransaction(db, () => {
				const existing = loadStoredChat(db, id);
				if (!existing) throw new Error(`Chat not found: ${id}`);
				db.prepare("UPDATE chats SET tree_json = ?, version = ? WHERE id = ?").run(
					JSON.stringify(tree),
					CURRENT_CHAT_VERSION,
					id,
				);
				return { ...existing, tree, version: CURRENT_CHAT_VERSION };
			});
		} catch (error) {
			invalidateChatObservers(observers);
			throw error;
		}
		notifyChatObservers(db, id, updated, false);
	}

	function appendTurnUsage(id: string, entry: TurnUsage, _options?: ChatWriteOptions): void {
		const observers = getChatObservers(db, id);
		let updated: StoredChatRecord;
		try {
			updated = withTransaction(db, () => {
				const existing = loadStoredChat(db, id);
				if (!existing) throw new Error(`Chat not found: ${id}`);
				const result = db
					.prepare(
						`INSERT OR IGNORE INTO chat_turn_usage (chat_id, turn_id, payload_json, created_at)
						 VALUES (?, ?, ?, ?)`,
					)
					.run(id, entry.id, JSON.stringify(entry), new Date().toISOString());
				if (result.changes === 0) return existing;
				return { ...existing, turns: [...(existing.turns ?? []), entry] };
			});
		} catch (error) {
			invalidateChatObservers(observers);
			throw error;
		}
		notifyChatObservers(db, id, updated, false);
	}

	function appendExtractionUsage(id: string, entry: ExtractionRunUsage): void {
		const observers = getChatObservers(db, id);
		let updated: StoredChatRecord;
		try {
			updated = withTransaction(db, () => {
				const existing = loadStoredChat(db, id);
				if (!existing) throw new Error(`Chat not found: ${id}`);
				const result = db
					.prepare(
						`INSERT OR IGNORE INTO chat_extraction_usage (chat_id, started_at, payload_json)
						 VALUES (?, ?, ?)`,
					)
					.run(id, String(entry.startedAt), JSON.stringify(entry));
				if (result.changes === 0) return existing;
				return { ...existing, extractions: [...(existing.extractions ?? []), entry] };
			});
		} catch (error) {
			invalidateChatObservers(observers);
			throw error;
		}
		notifyChatObservers(db, id, updated, false);
	}

	function saveSettings(id: string, settings: ChatSettings): void {
		const observers = getChatObservers(db, id);
		let updated: StoredChatRecord;
		try {
			updated = withTransaction(db, () => {
				const existing = loadStoredChat(db, id);
				if (!existing) throw new Error(`Chat not found: ${id}`);
				db.prepare("UPDATE chats SET settings_json = ?, version = ? WHERE id = ?").run(
					JSON.stringify(settings),
					CURRENT_CHAT_VERSION,
					id,
				);
				return { ...existing, settings, version: CURRENT_CHAT_VERSION };
			});
		} catch (error) {
			invalidateChatObservers(observers);
			throw error;
		}
		notifyChatObservers(db, id, updated, false);
	}

	function savePracticeMeta(id: string, practiceMeta: PracticeSessionMeta): void {
		const observers = getChatObservers(db, id);
		let updated: StoredChatRecord;
		try {
			updated = withTransaction(db, () => {
				const existing = loadStoredChat(db, id);
				if (!existing) throw new Error(`Chat not found: ${id}`);
				db.prepare("UPDATE chats SET practice_meta_json = ?, version = ? WHERE id = ?").run(
					JSON.stringify(practiceMeta),
					CURRENT_CHAT_VERSION,
					id,
				);
				return { ...existing, practiceMeta, version: CURRENT_CHAT_VERSION };
			});
		} catch (error) {
			invalidateChatObservers(observers);
			throw error;
		}
		notifyChatObservers(db, id, updated, false);
	}

	function renameChat(id: string, title: string): SavedChatRecord {
		const observers = getChatObservers(db, id);
		let updated: StoredChatRecord;
		try {
			updated = withTransaction(db, () => {
				const existing = loadStoredChat(db, id);
				if (!existing) throw new Error(`Chat not found: ${id}`);
				const normalizedTitle = title.trim() || "Untitled session";
				db.prepare("UPDATE chats SET title = ?, version = ? WHERE id = ?").run(
					normalizedTitle,
					CURRENT_CHAT_VERSION,
					id,
				);
				return { ...existing, title: normalizedTitle, version: CURRENT_CHAT_VERSION };
			});
		} catch (error) {
			invalidateChatObservers(observers);
			throw error;
		}
		notifyChatObservers(db, id, updated, false);
		emit("chats-changed", {});
		return updated;
	}

	function deleteChat(id: string): boolean {
		try {
			assertChatId(id);
		} catch {
			return false;
		}
		const result = db.prepare("DELETE FROM chats WHERE id = ?").run(id);
		if (result.changes === 0) return false;
		invalidateChatObservers(getChatObservers(db, id));
		emit("chats-changed", {});
		return true;
	}

	const store: ChatStore = {
		createChat,
		getChat,
		listChats,
		saveAntigravityResume,
		saveMessages,
		saveImageSnapshot,
		saveTree,
		saveSettings,
		savePracticeMeta,
		renameChat,
		deleteChat,
		appendTurnUsage,
		appendExtractionUsage,
	};
	writeObservers.adapters.set(store, db);
	return store;
}
