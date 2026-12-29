/**
 * SQLite CoverageLedger adapter (`node:sqlite` DatabaseSync).
 *
 * Implements core/ports.ts CoverageLedger against the §3.2 table:
 *   graph_coverage (rowid_seq, chat_id, message_id, payload_json)
 */

import type { DatabaseSync } from "node:sqlite";
import type { CoverageEntry } from "../../core/contracts.ts";
import type { CoverageLedger } from "../../core/ports.ts";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** Strict shape guard — anything else is skipped, never guessed at. */
export const isCoverageEntry = (v: unknown): v is CoverageEntry =>
	isRecord(v) &&
	typeof v.chatId === "string" &&
	typeof v.fp === "string" &&
	typeof v.tokens === "number" &&
	typeof v.foldedAt === "string";

export function createSqliteCoverageLedger(db: DatabaseSync): CoverageLedger {
	const selectAll = db.prepare("SELECT payload_json FROM graph_coverage ORDER BY rowid_seq ASC");
	const insertRow = db.prepare(
		"INSERT INTO graph_coverage (chat_id, message_id, payload_json) VALUES (?, ?, ?)",
	);
	const deleteAll = db.prepare("DELETE FROM graph_coverage");

	return {
		read(): CoverageEntry[] {
			const rows = selectAll.all() as { payload_json: string }[];
			const out: CoverageEntry[] = [];
			for (const row of rows) {
				try {
					const parsed: unknown = JSON.parse(row.payload_json);
					if (isCoverageEntry(parsed)) out.push(parsed);
				} catch {
					// Skip corrupt rows, matching the JSONL adapter.
				}
			}
			return out;
		},

		append(entry: CoverageEntry): void {
			insertRow.run(entry.chatId, entry.fp, JSON.stringify(entry));
		},

		rewrite(entries: CoverageEntry[]): void {
			db.exec("BEGIN IMMEDIATE");
			try {
				deleteAll.run();
				for (const entry of entries) {
					insertRow.run(entry.chatId, entry.fp, JSON.stringify(entry));
				}
				db.exec("COMMIT");
			} catch (err) {
				db.exec("ROLLBACK");
				throw err;
			}
		},
	};
}
