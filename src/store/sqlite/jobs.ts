import type { DatabaseSync } from "node:sqlite";
import { emit } from "../../core/events.ts";
import type { CreateJobInit, JobPatch, JobStore } from "../../core/ports.ts";
import type { JobRecord } from "../../core/contracts.ts";
import { withTransaction } from "./db.ts";

interface PayloadRow {
	payload_json: string;
}

/**
 * SQLite adapter for `JobStore`.
 * Uses `UNIQUE(chat_id, tool_call_id)` for O(1) spawn-hook dedup lookups and
 * emits `jobs-changed` after `createJob`, `updateJob`, and non-empty `deleteJobsForChat`.
 */
export function createSqliteJobStore(db: DatabaseSync): JobStore {
	function createJob(init: CreateJobInit): JobRecord {
		const now = new Date().toISOString();
		const record: JobRecord = {
			id: `job_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 8)}`,
			kind: init.kind,
			chatId: init.chatId,
			toolCallId: init.toolCallId,
			...(init.input !== undefined ? { input: init.input } : {}),
			status: "running",
			activity: init.activity ?? "starting",
			createdAt: now,
			updatedAt: now,
		};
		db.prepare(
			`INSERT INTO jobs (
				id, chat_id, tool_call_id, kind, status, activity,
				input_json, result_json, error_text, payload_json, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		).run(
			record.id,
			record.chatId,
			record.toolCallId,
			record.kind,
			record.status,
			record.activity,
			record.input !== undefined ? JSON.stringify(record.input) : null,
			null,
			null,
			JSON.stringify(record),
			record.createdAt,
			record.updatedAt,
		);
		emit("jobs-changed", { chatId: init.chatId });
		return record;
	}

	function getJob(id: string): JobRecord | null {
		const row = db
			.prepare("SELECT payload_json FROM jobs WHERE id = ?")
			.get(id) as PayloadRow | undefined;
		return row ? (JSON.parse(row.payload_json) as JobRecord) : null;
	}

	function updateJob(id: string, patch: JobPatch): JobRecord | null {
		const next = withTransaction(db, () => {
			const row = db
				.prepare("SELECT payload_json FROM jobs WHERE id = ?")
				.get(id) as PayloadRow | undefined;
			if (!row) return null;
			const current = JSON.parse(row.payload_json) as JobRecord;
			const updated: JobRecord = {
				...current,
				...patch,
				updatedAt: patch.updatedAt ?? new Date().toISOString(),
			};
			db.prepare(
				`UPDATE jobs
				 SET status = ?, activity = ?, input_json = ?, result_json = ?,
				     error_text = ?, payload_json = ?, updated_at = ?
				 WHERE id = ?`,
			).run(
				updated.status,
				updated.activity,
				updated.input !== undefined ? JSON.stringify(updated.input) : null,
				updated.result !== undefined ? JSON.stringify(updated.result) : null,
				updated.error ?? null,
				JSON.stringify(updated),
				updated.updatedAt,
				id,
			);
			return updated;
		});
		if (!next) return null;
		emit("jobs-changed", { chatId: next.chatId });
		return next;
	}

	function listJobs(chatId: string): JobRecord[] {
		const rows = db
			.prepare(
				"SELECT payload_json FROM jobs WHERE chat_id = ? ORDER BY updated_at DESC",
			)
			.all(chatId) as unknown as PayloadRow[];
		return rows.map((r) => JSON.parse(r.payload_json) as JobRecord);
	}

	function findJobByToolCallId(chatId: string, toolCallId: string): JobRecord | null {
		const row = db
			.prepare(
				"SELECT payload_json FROM jobs WHERE chat_id = ? AND tool_call_id = ?",
			)
			.get(chatId, toolCallId) as PayloadRow | undefined;
		return row ? (JSON.parse(row.payload_json) as JobRecord) : null;
	}

	function deleteJobsForChat(chatId: string): number {
		const result = db.prepare("DELETE FROM jobs WHERE chat_id = ?").run(chatId);
		const removed = Number(result.changes);
		if (removed > 0) emit("jobs-changed", { chatId });
		return removed;
	}

	return {
		createJob,
		getJob,
		updateJob,
		listJobs,
		findJobByToolCallId,
		deleteJobsForChat,
	};
}
