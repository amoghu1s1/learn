/**
 * SQLite persistence adapter for Universal Sentence Reader resume progress
 * (`reader_progress`, Migration v6).
 */
import type { DatabaseSync } from "node:sqlite";
import type { ReaderSourceKind } from "./parser.ts";

export interface ReaderProgressRecord {
	readonly sourceKind: ReaderSourceKind;
	readonly sourceId: string;
	readonly lastUnitIndex: number;
	readonly updatedAt: string;
}

export interface ReaderProgressStore {
	getProgress(sourceKind: ReaderSourceKind, sourceId: string): number;
	saveProgress(
		sourceKind: ReaderSourceKind,
		sourceId: string,
		lastUnitIndex: number,
	): ReaderProgressRecord;
}

export function createSqliteReaderProgressStore(db: DatabaseSync): ReaderProgressStore {
	return {
		getProgress(sourceKind, sourceId) {
			const row = db
				.prepare(
					`SELECT last_unit_index
					 FROM reader_progress
					 WHERE source_kind = ? AND source_id = ?`,
				)
				.get(sourceKind, sourceId) as { last_unit_index: number } | undefined;
			const value = row?.last_unit_index;
			return typeof value === "number" && Number.isFinite(value) && value >= 0
				? Math.floor(value)
				: 0;
		},

		saveProgress(sourceKind, sourceId, lastUnitIndex) {
			const normalized = Math.max(0, Math.floor(lastUnitIndex));
			const updatedAt = new Date().toISOString();
			db.prepare(
				`INSERT INTO reader_progress (source_kind, source_id, last_unit_index, updated_at)
				 VALUES (?, ?, ?, ?)
				 ON CONFLICT (source_kind, source_id) DO UPDATE SET
				   last_unit_index = excluded.last_unit_index,
				   updated_at = excluded.updated_at`,
			).run(sourceKind, sourceId, normalized, updatedAt);
			return {
				sourceKind,
				sourceId,
				lastUnitIndex: normalized,
				updatedAt,
			};
		},
	};
}
