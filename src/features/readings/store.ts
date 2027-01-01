/**
 * SQLite persistence adapter for Readings and Passage Discussions (Migration v4 schema).
 * Doctrine fence: only writes to `readings` and `reading_discussions`.
 */
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { stripLeadingFrontmatter } from "../sentence-reader/parser.ts";
import { buildSafeFtsQuery } from "../../store/sqlite/fts-search.ts";
import {
	deepFreezeSnapshot,
	summarizeReadingRecord,
	type ReadingDiscussionMessage,
	type ReadingDiscussionRecord,
	type ReadingFilter,
	type ReadingKind,
	type ReadingRecord,
	type ReadingSnapshot,
	type ReadingStatus,
	type ReadingSummaryItem,
} from "./contract.ts";

interface ReadingRow {
	id: string;
	kind: ReadingKind;
	title: string;
	status: ReadingStatus;
	chat_id: string | null;
	path_node_id: string | null;
	mistake_id: string | null;
	snapshot_json: string;
	content_md: string;
	error_text: string | null;
	created_at: string;
	updated_at: string;
	snippet?: string;
	// LEFT JOIN backlink columns (absent on plain selects).
	mistake_concept?: string | null;
	mistake_status?: string | null;
	path_id?: string | null;
	path_node_title?: string | null;
}

interface ReadingDiscussionRow {
	id: string;
	reading_id: string;
	passage_quote: string;
	messages_json: string;
	created_at: string;
	updated_at: string;
}

function parseSnapshot(raw: string, fallbackKind: ReadingKind, fallbackTime: string): ReadingSnapshot {
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (parsed && typeof parsed === "object") {
			return parsed as ReadingSnapshot;
		}
	} catch {
		/* fall through to minimal snapshot */
	}
	return { kind: fallbackKind, capturedAt: fallbackTime };
}

function parseMessages(raw: string): ReadingDiscussionMessage[] {
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (!Array.isArray(parsed)) return [];
		return parsed.filter(
			(item): item is ReadingDiscussionMessage =>
				Boolean(item) &&
				typeof item === "object" &&
				typeof (item as ReadingDiscussionMessage).id === "string" &&
				((item as ReadingDiscussionMessage).role === "user" ||
					(item as ReadingDiscussionMessage).role === "assistant") &&
				typeof (item as ReadingDiscussionMessage).content === "string" &&
				typeof (item as ReadingDiscussionMessage).createdAt === "string",
		);
	} catch {
		return [];
	}
}

function rowToReading(row: ReadingRow): ReadingRecord {
	const snapshot = parseSnapshot(row.snapshot_json, row.kind, row.created_at);
	const nodeIds = (snapshot.propositions ?? []).map((p) => p.id).filter(Boolean);
	return {
		id: row.id,
		kind: row.kind,
		title: row.title,
		status: row.status,
		chatId: row.chat_id,
		pathNodeId: row.path_node_id,
		mistakeId: row.mistake_id,
		mistakeConcept: row.mistake_concept ?? null,
		mistakeStatus: row.mistake_status ?? null,
		pathId: row.path_id ?? null,
		pathNodeTitle: row.path_node_title ?? null,
		...(nodeIds.length > 0 ? { nodeIds } : {}),
		snapshot,
		contentMd: row.content_md,
		errorText: row.error_text,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

/** Sanitize an FTS snippet for display: strip leading frontmatter, SVG
 *  blocks, other HTML tags, raw markdown markers and LaTeX delimiters,
 *  while preserving `<mark>...</mark>` highlight tags for the UI. */
export function sanitizeReadingSnippet(snippet: string | undefined): string | undefined {
	if (!snippet) return undefined;
	let out = snippet;
	// Strip SVG blocks entirely (including any mark tags inside them).
	out = out.replace(/<svg\b[^>]*>[\s\S]*?<\/svg\s*>/gi, " ");
	// Strip leading YAML frontmatter (snippet may start with the … ellipsis).
	out = out.replace(/^(\s*…\s*)?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n?/, "$1");
	// Strip all HTML tags except <mark>/</mark>.
	out = out.replace(/<(?!\/?mark\b)[^>]*>/gi, " ");
	// Strip raw markdown: heading hashes, bold/italic delimiters, code ticks, links.
	out = out.replace(/(^|[\s…])#{1,6}\s+/g, "$1");
	out = out.replace(/\*\*([^*]+)\*\*/g, "$1");
	out = out.replace(/__([^_]+)__/g, "$1");
	out = out.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1$2");
	out = out.replace(/`{1,3}([^`]*)`{1,3}/g, "$1");
	out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1");
	// Strip LaTeX delimiters, keeping the inner text readable.
	out = out.replace(/\$\$([\s\S]+?)\$\$/g, "$1");
	out = out.replace(/\\\[([\s\S]+?)\\\]/g, "$1");
	out = out.replace(/\\\(([\s\S]+?)\\\)/g, "$1");
	out = out.replace(/\$([^$\n]+)\$/g, "$1");
	out = out.replace(/[ \t]+/g, " ").replace(/\s+([.,;:!?])/g, "$1").trim();
	return out.length > 0 ? out : undefined;
}

function rowToDiscussion(row: ReadingDiscussionRow): ReadingDiscussionRecord {
	return {
		id: row.id,
		readingId: row.reading_id,
		passageQuote: row.passage_quote,
		messages: parseMessages(row.messages_json),
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

export interface CreateReadingRecordInput {
	readonly id?: string;
	readonly kind: ReadingKind;
	readonly title: string;
	readonly status?: ReadingStatus;
	readonly chatId?: string | null;
	readonly pathNodeId?: string | null;
	readonly mistakeId?: string | null;
	readonly snapshot: ReadingSnapshot;
	readonly contentMd?: string;
	readonly errorText?: string | null;
	readonly now?: string;
}

export interface UpdateReadingRecordPatch {
	readonly title?: string;
	readonly status?: ReadingStatus;
	readonly contentMd?: string;
	readonly errorText?: string | null;
}

export interface CreateDiscussionRecordInput {
	readonly id?: string;
	readonly readingId: string;
	readonly passageQuote: string;
	readonly messages?: readonly ReadingDiscussionMessage[];
	readonly now?: string;
}

export interface ReadingsStore {
	create(input: CreateReadingRecordInput): ReadingRecord;
	get(id: string): ReadingRecord | null;
	list(filter?: ReadingFilter): ReadingRecord[];
	listSummary(filter?: ReadingFilter): ReadingSummaryItem[];
	search(query: string, limit?: number): ReadingSummaryItem[];
	update(id: string, patch: UpdateReadingRecordPatch, now?: string): ReadingRecord | null;
	delete(id: string): boolean;

	listDiscussions(readingId: string): ReadingDiscussionRecord[];
	getDiscussion(id: string): ReadingDiscussionRecord | null;
	createDiscussion(input: CreateDiscussionRecordInput): ReadingDiscussionRecord;
	appendDiscussionMessage(
		discussionId: string,
		message: Omit<ReadingDiscussionMessage, "id" | "createdAt"> & { id?: string; createdAt?: string },
		now?: string,
	): ReadingDiscussionRecord | null;
	deleteDiscussion(id: string): boolean;
}

export function createSqliteReadingsStore(db: DatabaseSync): ReadingsStore {
	const buildWhere = (filter: ReadingFilter = {}): { sql: string; params: Array<string | number>; useFts: boolean } => {
		const clauses: string[] = [];
		const params: Array<string | number> = [];
		let useFts = false;

		if (filter.query?.trim()) {
			const ftsQuery = buildSafeFtsQuery(filter.query.trim());
			if (ftsQuery) {
				useFts = true;
				clauses.push("readings_fts MATCH ?");
				params.push(ftsQuery);
			} else {
				const like = `%${filter.query.trim()}%`;
				clauses.push("(r.title LIKE ? OR r.content_md LIKE ?)");
				params.push(like, like);
			}
		}

		if (filter.kind) {
			clauses.push("r.kind = ?");
			params.push(filter.kind);
		}
		if (filter.status) {
			clauses.push("r.status = ?");
			params.push(filter.status);
		}
		if (filter.chatId) {
			clauses.push("r.chat_id = ?");
			params.push(filter.chatId);
		}
		if (filter.pathNodeId) {
			clauses.push("r.path_node_id = ?");
			params.push(filter.pathNodeId);
		}
		if (filter.mistakeId) {
			clauses.push("r.mistake_id = ?");
			params.push(filter.mistakeId);
		}

		return {
			sql: clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "",
			params,
			useFts,
		};
	};

	// Detail fetch enriched with read-only mistake/path backlink metadata via
	// LEFT JOINs (no schema change; unlink rows simply yield NULL columns).
	// Falls back to a plain select if the joined tables are absent.
	const fetchReadingRow = (id: string): ReadingRow | undefined => {
		try {
			const joined = db
				.prepare(
					`SELECT r.*, m.concept AS mistake_concept, m.status AS mistake_status,
						p.path_id AS path_id, p.title AS path_node_title
					 FROM readings r
					 LEFT JOIN mistakes m ON m.id = r.mistake_id
					 LEFT JOIN learning_path_nodes p ON p.id = r.path_node_id
					 WHERE r.id = ?`,
				)
				.get(id) as unknown as ReadingRow | undefined;
			if (joined) return joined;
		} catch {
			/* fall through to plain select */
		}
		return db.prepare("SELECT * FROM readings WHERE id = ?").get(id) as unknown as ReadingRow | undefined;
	};

	const store: ReadingsStore = {
		create(input) {
			const id = input.id?.trim() || `rdg_${randomUUID()}`;
			const now = input.now ?? new Date().toISOString();
			const status: ReadingStatus = input.status ?? "generating";
			const frozen = deepFreezeSnapshot(input.snapshot);

			db.prepare(
				`INSERT INTO readings (
					id, kind, title, status, chat_id, path_node_id, mistake_id,
					snapshot_json, content_md, error_text, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			).run(
				id,
				input.kind,
				input.title.trim(),
				status,
				input.chatId ?? null,
				input.pathNodeId ?? null,
				input.mistakeId ?? null,
				JSON.stringify(frozen),
				stripLeadingFrontmatter(input.contentMd ?? ""),
				input.errorText ?? null,
				now,
				now,
			);

			const row = fetchReadingRow(id);
			return rowToReading(row as ReadingRow);
		},

		get(id) {
			const row = fetchReadingRow(id);
			return row ? rowToReading(row) : null;
		},

		list(filter = {}) {
			const limit = Math.min(200, Math.max(1, Math.trunc(filter.limit ?? 100)));
			const { sql, params, useFts } = buildWhere(filter);
			const fromSql = useFts
				? "FROM readings_fts JOIN readings r ON r.id = readings_fts.reading_id"
				: "FROM readings r";
			const orderSql = useFts
				? "ORDER BY bm25(readings_fts), r.updated_at DESC, r.id ASC"
				: "ORDER BY r.updated_at DESC, r.id ASC";
			const rows = db
				.prepare(`SELECT r.* ${fromSql} ${sql} ${orderSql} LIMIT ?`)
				.all(...params, limit) as unknown as ReadingRow[];
			return rows.map(rowToReading);
		},

		listSummary(filter = {}) {
			const limit = Math.min(200, Math.max(1, Math.trunc(filter.limit ?? 100)));
			const { sql, params, useFts } = buildWhere(filter);
			const fromSql = useFts
				? "FROM readings_fts JOIN readings r ON r.id = readings_fts.reading_id"
				: "FROM readings r";
			const selectSnippet = useFts
				? ", snippet(readings_fts, 2, '<mark>', '</mark>', '…', 24) AS snippet"
				: "";
			const orderSql = useFts
				? "ORDER BY bm25(readings_fts), r.updated_at DESC, r.id ASC"
				: "ORDER BY r.updated_at DESC, r.id ASC";
			const rows = db
				.prepare(`SELECT r.*${selectSnippet} ${fromSql} ${sql} ${orderSql} LIMIT ?`)
				.all(...params, limit) as unknown as ReadingRow[];
			return rows.map((row) => summarizeReadingRecord(rowToReading(row), sanitizeReadingSnippet(row.snippet)));
		},

		search(query, limit = 20) {
			if (!query.trim()) return [];
			return store.listSummary({ query, limit });
		},

		update(id, patch, now = new Date().toISOString()) {
			const existing = db.prepare("SELECT * FROM readings WHERE id = ?").get(id) as unknown as ReadingRow | undefined;
			if (!existing) return null;

			const nextTitle = patch.title !== undefined ? patch.title.trim() : existing.title;
			const nextStatus = patch.status ?? existing.status;
			const nextContentMd = patch.contentMd !== undefined ? stripLeadingFrontmatter(patch.contentMd) : existing.content_md;
			const nextErrorText = patch.errorText !== undefined ? patch.errorText : existing.error_text;

			db.prepare(
				`UPDATE readings SET
					title = ?,
					status = ?,
					content_md = ?,
					error_text = ?,
					updated_at = ?
				WHERE id = ?`,
			).run(nextTitle, nextStatus, nextContentMd, nextErrorText, now, id);

			const updated = fetchReadingRow(id) as ReadingRow;
			return rowToReading(updated);
		},

		delete(id) {
			const info = db.prepare("DELETE FROM readings WHERE id = ?").run(id);
			return Number(info.changes ?? 0) > 0;
		},

		listDiscussions(readingId) {
			const rows = db
				.prepare("SELECT * FROM reading_discussions WHERE reading_id = ? ORDER BY created_at ASC, id ASC")
				.all(readingId) as unknown as ReadingDiscussionRow[];
			return rows.map(rowToDiscussion);
		},

		getDiscussion(id) {
			const row = db
				.prepare("SELECT * FROM reading_discussions WHERE id = ?")
				.get(id) as unknown as ReadingDiscussionRow | undefined;
			return row ? rowToDiscussion(row) : null;
		},

		createDiscussion(input) {
			const id = input.id?.trim() || `rdgd_${randomUUID()}`;
			const now = input.now ?? new Date().toISOString();
			const messages = input.messages ? [...input.messages] : [];
			db.prepare(
				`INSERT INTO reading_discussions (
					id, reading_id, passage_quote, messages_json, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?)`,
			).run(id, input.readingId, input.passageQuote.trim(), JSON.stringify(messages), now, now);
			const row = db
				.prepare("SELECT * FROM reading_discussions WHERE id = ?")
				.get(id) as unknown as ReadingDiscussionRow;
			return rowToDiscussion(row);
		},

		appendDiscussionMessage(discussionId, message, now = new Date().toISOString()) {
			const existing = db
				.prepare("SELECT * FROM reading_discussions WHERE id = ?")
				.get(discussionId) as unknown as ReadingDiscussionRow | undefined;
			if (!existing) return null;
			const messages = parseMessages(existing.messages_json);
			const nextMessage: ReadingDiscussionMessage = {
				id: message.id?.trim() || `rdgm_${randomUUID()}`,
				role: message.role,
				content: message.content.trim(),
				createdAt: message.createdAt ?? now,
			};
			messages.push(nextMessage);
			db.prepare(
				"UPDATE reading_discussions SET messages_json = ?, updated_at = ? WHERE id = ?",
			).run(JSON.stringify(messages), now, discussionId);
			const updated = db
				.prepare("SELECT * FROM reading_discussions WHERE id = ?")
				.get(discussionId) as unknown as ReadingDiscussionRow;
			return rowToDiscussion(updated);
		},

		deleteDiscussion(id) {
			const info = db.prepare("DELETE FROM reading_discussions WHERE id = ?").run(id);
			return Number(info.changes ?? 0) > 0;
		},
	};

	return store;
}
