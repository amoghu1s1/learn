/**
 * SQLite persistence adapter for Mistakes (Migration v3 schema).
 * Handles CRUD, transactional subject rename/merge, soft-delete + 7-day undo,
 * FTS5 search, two-stage listing, and drill prompt synthesis.
 */
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { buildSafeFtsQuery } from "../../store/sqlite/fts-search.ts";
import { withTransaction } from "../../store/sqlite/db.ts";
import {
	MISTAKE_UNDO_WINDOW_MS,
	type CreateMistakeInput,
	type MistakeCause,
	type MistakeDrillPromptResult,
	type MistakeFilter,
	type MistakeRecord,
	type MistakeSourceKind,
	type MistakeStatus,
	type MistakeSubject,
	type MistakeSummaryItem,
	type UpdateMistakeInput,
	type UpdateSubjectInput,
} from "./contract.ts";

interface MistakeRow {
	id: string;
	status: MistakeStatus;
	source_kind: MistakeSourceKind;
	chat_id: string | null;
	origin_tool_call_id: string | null;
	path_node_id: string | null;
	subject: string;
	concept: string;
	cause: MistakeCause;
	why_happened: string;
	how_to_avoid: string;
	problem_statement: string | null;
	node_ids_json: string | null;
	topic: string | null;
	miss_class: string | null;
	rung: string | null;
	created_at: string;
	updated_at: string;
	deleted_at: string | null;
}

function parseNodeIds(raw: string | null): string[] {
	if (!raw) return [];
	try {
		const parsed = JSON.parse(raw) as unknown;
		return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string" && v.length > 0) : [];
	} catch {
		return [];
	}
}

function rowToRecord(row: MistakeRow): MistakeRecord {
	return {
		id: row.id,
		status: row.status,
		sourceKind: row.source_kind,
		chatId: row.chat_id,
		originToolCallId: row.origin_tool_call_id,
		pathNodeId: row.path_node_id,
		subject: row.subject,
		concept: row.concept,
		cause: row.cause,
		whyHappened: row.why_happened,
		howToAvoid: row.how_to_avoid,
		problemStatement: row.problem_statement,
		nodeIds: parseNodeIds(row.node_ids_json),
		topic: row.topic,
		missClass: row.miss_class,
		rung: row.rung,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		deletedAt: row.deleted_at,
	};
}

function recordToSummary(record: MistakeRecord): MistakeSummaryItem {
	return {
		id: record.id,
		status: record.status,
		sourceKind: record.sourceKind,
		subject: record.subject,
		concept: record.concept,
		cause: record.cause,
		topic: record.topic,
		pathNodeId: record.pathNodeId,
		createdAt: record.createdAt,
	};
}

function normalizeSubject(raw?: string | null): string {
	const trimmed = raw?.trim();
	return trimmed && trimmed.length > 0 ? trimmed.slice(0, 80) : "General";
}

export class MistakeNotFoundError extends Error {
	constructor(id: string) {
		super(`Mistake "${id}" not found`);
		this.name = "MistakeNotFoundError";
	}
}

export class MistakeRestoreExpiredError extends Error {
	constructor(id: string) {
		super(`Mistake "${id}" can no longer be restored (7-day undo window expired)`);
		this.name = "MistakeRestoreExpiredError";
	}
}

export interface MistakesStore {
	create(input: CreateMistakeInput & { id?: string; now?: string }): MistakeRecord;
	get(id: string): MistakeRecord | null;
	list(filter?: MistakeFilter): MistakeRecord[];
	listSummary(filter?: MistakeFilter): MistakeSummaryItem[];
	update(id: string, patch: UpdateMistakeInput, now?: string): MistakeRecord | null;
	softDelete(id: string, now?: string): MistakeRecord | null;
	restore(id: string, now?: string): MistakeRecord | null;
	purgeExpiredDeleted(now?: string): number;
	listSubjects(status?: MistakeStatus): MistakeSubject[];
	updateSubject(name: string, patch: UpdateSubjectInput): MistakeSubject;
	buildDrillPrompt(ids: readonly string[]): MistakeDrillPromptResult;
}

export function createSqliteMistakesStore(db: DatabaseSync): MistakesStore {
	const ensureSubjectRow = (name: string) => {
		db.prepare("INSERT OR IGNORE INTO mistake_subjects (name, icon, color) VALUES (?, NULL, NULL)").run(name);
	};

	const buildWhere = (filter: MistakeFilter = {}): { sql: string; params: Array<string | number>; useFts: boolean } => {
		const clauses: string[] = [];
		const params: Array<string | number> = [];
		let useFts = false;

		if (filter.query?.trim()) {
			const ftsQuery = buildSafeFtsQuery(filter.query.trim());
			if (ftsQuery) {
				useFts = true;
				clauses.push("mistakes_fts MATCH ?");
				params.push(ftsQuery);
			} else {
				const like = `%${filter.query.trim()}%`;
				clauses.push(
					"(m.concept LIKE ? OR m.subject LIKE ? OR m.cause LIKE ? OR m.why_happened LIKE ? OR m.how_to_avoid LIKE ? OR COALESCE(m.problem_statement, '') LIKE ? OR COALESCE(m.topic, '') LIKE ?)",
				);
				params.push(like, like, like, like, like, like, like);
			}
		}

		if (filter.ids && filter.ids.length > 0) {
			clauses.push(`m.id IN (${filter.ids.map(() => "?").join(", ")})`);
			params.push(...filter.ids);
		}

		if (filter.status) {
			clauses.push("m.status = ?");
			params.push(filter.status);
		} else if (!filter.includeDeleted && (!filter.ids || filter.ids.length === 0)) {
			clauses.push("m.status != 'deleted'");
		}

		if (filter.subject?.trim()) {
			clauses.push("m.subject = ?");
			params.push(filter.subject.trim());
		}

		if (filter.cause) {
			clauses.push("m.cause = ?");
			params.push(filter.cause);
		}

		if (filter.sourceKind) {
			clauses.push("m.source_kind = ?");
			params.push(filter.sourceKind);
		}

		if (filter.chatId) {
			clauses.push("m.chat_id = ?");
			params.push(filter.chatId);
		}

		if (filter.pathNodeId) {
			clauses.push("m.path_node_id = ?");
			params.push(filter.pathNodeId);
		}

		return {
			sql: clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "",
			params,
			useFts,
		};
	};

	const store: MistakesStore = {
		create(input) {
			const id = input.id?.trim() || `mst_${randomUUID()}`;
			const now = input.now ?? new Date().toISOString();
			const subject = normalizeSubject(input.subject);
			const status: MistakeStatus = input.status ?? "pending";
			const sourceKind: MistakeSourceKind = input.sourceKind ?? "manual";
			const nodeIdsJson = input.nodeIds && input.nodeIds.length > 0 ? JSON.stringify([...new Set(input.nodeIds)]) : null;
			// Auto-link: when no pathNodeId is supplied, derive it from the
			// Learning Path chat link for chatId (when that table is present).
			let effectivePathNodeId = input.pathNodeId?.trim() || null;
			if (!effectivePathNodeId && input.chatId) {
				try {
					const row = db
						.prepare("SELECT node_id FROM learning_path_chats WHERE chat_id = ?")
						.get(input.chatId) as { node_id?: unknown } | undefined;
					if (typeof row?.node_id === "string" && row.node_id.trim()) effectivePathNodeId = row.node_id.trim();
				} catch {
					/* learning_path_chats absent — leave null */
				}
			}

			return withTransaction(db, () => {
				ensureSubjectRow(subject);
				db.prepare(
					`INSERT INTO mistakes (
						id, status, source_kind, chat_id, origin_tool_call_id, path_node_id,
						subject, concept, cause, why_happened, how_to_avoid,
						problem_statement, node_ids_json, topic, miss_class, rung,
						created_at, updated_at, deleted_at
					) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
				).run(
					id,
					status,
					sourceKind,
					input.chatId ?? null,
					input.originToolCallId ?? null,
					effectivePathNodeId,
					subject,
					input.concept.trim(),
					input.cause,
					input.whyHappened.trim(),
					input.howToAvoid.trim(),
					input.problemStatement?.trim() || null,
					nodeIdsJson,
					input.topic?.trim() || null,
					input.missClass?.trim() || null,
					input.rung?.trim() || null,
					now,
					now,
				);
				const row = db.prepare("SELECT * FROM mistakes WHERE id = ?").get(id) as unknown as MistakeRow;
				return rowToRecord(row);
			});
		},

		get(id) {
			const row = db.prepare("SELECT * FROM mistakes WHERE id = ?").get(id) as unknown as MistakeRow | undefined;
			return row ? rowToRecord(row) : null;
		},

		list(filter = {}) {
			const limit = Math.min(200, Math.max(1, Math.trunc(filter.limit ?? 100)));
			const { sql, params, useFts } = buildWhere(filter);
			const fromSql = useFts
				? "FROM mistakes_fts JOIN mistakes m ON m.id = mistakes_fts.mistake_id"
				: "FROM mistakes m";
			const orderSql = useFts
				? "ORDER BY bm25(mistakes_fts), m.created_at DESC, m.id ASC"
				: "ORDER BY m.created_at DESC, m.id ASC";
			const rows = db
				.prepare(`SELECT m.* ${fromSql} ${sql} ${orderSql} LIMIT ?`)
				.all(...params, limit) as unknown as MistakeRow[];
			return rows.map(rowToRecord);
		},

		listSummary(filter = {}) {
			return store.list(filter).map(recordToSummary);
		},

		update(id, patch, now = new Date().toISOString()) {
			const existing = db.prepare("SELECT * FROM mistakes WHERE id = ?").get(id) as unknown as MistakeRow | undefined;
			if (!existing) return null;

			const nextStatus = patch.status ?? existing.status;
			const nextSubject = patch.subject !== undefined ? normalizeSubject(patch.subject) : existing.subject;
			const nextConcept = patch.concept !== undefined ? patch.concept.trim() : existing.concept;
			const nextCause = patch.cause ?? existing.cause;
			const nextWhy = patch.whyHappened !== undefined ? patch.whyHappened.trim() : existing.why_happened;
			const nextHow = patch.howToAvoid !== undefined ? patch.howToAvoid.trim() : existing.how_to_avoid;
			const nextProblem =
				patch.problemStatement !== undefined ? (patch.problemStatement?.trim() || null) : existing.problem_statement;
			const nextPathNodeId =
				patch.pathNodeId !== undefined ? (patch.pathNodeId?.trim() || null) : existing.path_node_id;
			const nextNodeIdsJson =
				patch.nodeIds !== undefined
					? patch.nodeIds.length > 0
						? JSON.stringify([...new Set(patch.nodeIds)])
						: null
					: existing.node_ids_json;
			const nextTopic = patch.topic !== undefined ? (patch.topic?.trim() || null) : existing.topic;
			const nextMissClass =
				patch.missClass !== undefined ? (patch.missClass?.trim() || null) : existing.miss_class;
			const nextRung = patch.rung !== undefined ? (patch.rung?.trim() || null) : existing.rung;
			const nextDeletedAt =
				nextStatus === "deleted"
					? existing.deleted_at ?? now
					: patch.status !== undefined
						? null
						: existing.deleted_at;

			return withTransaction(db, () => {
				ensureSubjectRow(nextSubject);
				db.prepare(
					`UPDATE mistakes SET
						status = ?,
						subject = ?,
						concept = ?,
						cause = ?,
						why_happened = ?,
						how_to_avoid = ?,
						problem_statement = ?,
						path_node_id = ?,
						node_ids_json = ?,
						topic = ?,
						miss_class = ?,
						rung = ?,
						updated_at = ?,
						deleted_at = ?
					WHERE id = ?`,
				).run(
					nextStatus,
					nextSubject,
					nextConcept,
					nextCause,
					nextWhy,
					nextHow,
					nextProblem,
					nextPathNodeId,
					nextNodeIdsJson,
					nextTopic,
					nextMissClass,
					nextRung,
					now,
					nextDeletedAt,
					id,
				);
				const updated = db.prepare("SELECT * FROM mistakes WHERE id = ?").get(id) as unknown as MistakeRow;
				return rowToRecord(updated);
			});
		},

		softDelete(id, now = new Date().toISOString()) {
			const existing = db.prepare("SELECT * FROM mistakes WHERE id = ?").get(id) as unknown as MistakeRow | undefined;
			if (!existing) return null;
			db.prepare(
				"UPDATE mistakes SET status = 'deleted', deleted_at = ?, updated_at = ? WHERE id = ?",
			).run(now, now, id);
			const updated = db.prepare("SELECT * FROM mistakes WHERE id = ?").get(id) as unknown as MistakeRow;
			return rowToRecord(updated);
		},

		restore(id, now = new Date().toISOString()) {
			const existing = db.prepare("SELECT * FROM mistakes WHERE id = ?").get(id) as unknown as MistakeRow | undefined;
			if (!existing) return null;
			if (existing.status !== "deleted") return rowToRecord(existing);
			if (existing.deleted_at) {
				const deletedMs = Date.parse(existing.deleted_at);
				const nowMs = Date.parse(now);
				if (Number.isFinite(deletedMs) && Number.isFinite(nowMs) && nowMs - deletedMs > MISTAKE_UNDO_WINDOW_MS) {
					throw new MistakeRestoreExpiredError(id);
				}
			}
			db.prepare(
				"UPDATE mistakes SET status = 'saved', deleted_at = NULL, updated_at = ? WHERE id = ?",
			).run(now, id);
			const updated = db.prepare("SELECT * FROM mistakes WHERE id = ?").get(id) as unknown as MistakeRow;
			return rowToRecord(updated);
		},

		purgeExpiredDeleted(now = new Date().toISOString()) {
			const cutoffMs = Date.parse(now) - MISTAKE_UNDO_WINDOW_MS;
			if (!Number.isFinite(cutoffMs)) return 0;
			const cutoffIso = new Date(cutoffMs).toISOString();
			const info = db
				.prepare("DELETE FROM mistakes WHERE status = 'deleted' AND deleted_at IS NOT NULL AND deleted_at < ?")
				.run(cutoffIso);
			return Number(info.changes ?? 0);
		},

		listSubjects(status?: MistakeStatus) {
			const statusClause = status ? "m.status = ?" : "m.status != 'deleted'";
			const rows = db
				.prepare(
					`SELECT
						names.name AS name,
						ms.icon AS icon,
						ms.color AS color,
						COUNT(m.id) AS count
					FROM (
						SELECT name FROM mistake_subjects
						UNION
						SELECT DISTINCT subject AS name FROM mistakes WHERE status != 'deleted'
					) names
					LEFT JOIN mistake_subjects ms ON ms.name = names.name
					LEFT JOIN mistakes m ON m.subject = names.name AND ${statusClause}
					GROUP BY names.name, ms.icon, ms.color
					ORDER BY count DESC, names.name ASC`,
				)
				.all(...(status ? [status] : [])) as unknown as Array<{ name: string; icon: string | null; color: string | null; count: number }>;
			return rows
				.map((row) => ({
					name: row.name,
					icon: row.icon,
					color: row.color,
					count: Number(row.count),
				}))
				// Omit ghost (0) subjects when counting for a specific status.
				.filter((row) => !status || row.count > 0);
		},

		updateSubject(rawName, patch) {
			const oldName = rawName.trim();
			const targetName = patch.newName !== undefined ? normalizeSubject(patch.newName) : oldName;
			const now = new Date().toISOString();

			return withTransaction(db, () => {
				const oldRow = db
					.prepare("SELECT name, icon, color FROM mistake_subjects WHERE name = ?")
					.get(oldName) as unknown as { name: string; icon: string | null; color: string | null } | undefined;
				const targetRow =
					targetName !== oldName
						? (db
								.prepare("SELECT name, icon, color FROM mistake_subjects WHERE name = ?")
								.get(targetName) as unknown as { name: string; icon: string | null; color: string | null } | undefined)
						: oldRow;

				const nextIcon = patch.icon !== undefined ? patch.icon : (targetRow?.icon ?? oldRow?.icon ?? null);
				const nextColor = patch.color !== undefined ? patch.color : (targetRow?.color ?? oldRow?.color ?? null);

				if (targetName !== oldName) {
					db.prepare(
						"INSERT OR REPLACE INTO mistake_subjects (name, icon, color) VALUES (?, ?, ?)",
					).run(targetName, nextIcon, nextColor);
					db.prepare("UPDATE mistakes SET subject = ?, updated_at = ? WHERE subject = ?").run(
						targetName,
						now,
						oldName,
					);
					db.prepare("DELETE FROM mistake_subjects WHERE name = ?").run(oldName);
				} else {
					db.prepare(
						"INSERT OR REPLACE INTO mistake_subjects (name, icon, color) VALUES (?, ?, ?)",
					).run(targetName, nextIcon, nextColor);
				}

				const countRow = db
					.prepare("SELECT COUNT(*) AS count FROM mistakes WHERE subject = ? AND status != 'deleted'")
					.get(targetName) as unknown as { count: number };

				return {
					name: targetName,
					icon: nextIcon,
					color: nextColor,
					count: Number(countRow.count),
				};
			});
		},

		buildDrillPrompt(ids) {
			const uniqueIds = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
			if (uniqueIds.length === 0) {
				return { prompt: "", mistakes: [] };
			}
			const rows = db
				.prepare(`SELECT * FROM mistakes WHERE id IN (${uniqueIds.map(() => "?").join(", ")}) AND status != 'deleted'`)
				.all(...uniqueIds) as unknown as MistakeRow[];
			const byId = new Map(rows.map((r) => [r.id, rowToRecord(r)]));
			const mistakes = uniqueIds
				.map((id) => byId.get(id))
				.filter((record): record is MistakeRecord => record !== undefined);

			if (mistakes.length === 0) {
				return { prompt: "", mistakes: [] };
			}

			const lines = [
				`Drill these ${mistakes.length} mistake${mistakes.length === 1 ? "" : "s"} with fresh problems (new surfaces, same underlying traps). Check whether the rule actually fires under pressure:`,
				"",
			];
			for (const [index, m] of mistakes.entries()) {
				lines.push(`${index + 1}. **${m.concept}** (${m.subject} · ${m.cause})`);
				lines.push(`   - Why it happened: ${m.whyHappened}`);
				lines.push(`   - Rule to test: ${m.howToAvoid}`);
				if (m.topic) lines.push(`   - Topic: ${m.topic}`);
			}
			return { prompt: lines.join("\n"), mistakes };
		},
	};

	return store;
}
