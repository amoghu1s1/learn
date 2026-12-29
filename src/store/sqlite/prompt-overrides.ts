/**
 * SQLite PromptOverrideStore adapter (`node:sqlite` DatabaseSync).
 *
 * Implements core/ports.ts PromptOverrideStore against the §3.2 table:
 *   prompt_overrides (segment_path, content, updated_at)
 */

import type { DatabaseSync } from "node:sqlite";
import type { PromptOverrideStore } from "../../core/ports.ts";
import { isValidSegmentPath } from "../../core/prompt-segments.ts";

export function createSqlitePromptOverrideStore(db: DatabaseSync): PromptOverrideStore {
	const selectPaths = db.prepare("SELECT segment_path FROM prompt_overrides ORDER BY segment_path ASC");
	const selectOne = db.prepare("SELECT content FROM prompt_overrides WHERE segment_path = ?");
	const upsertOne = db.prepare(
		"INSERT INTO prompt_overrides (segment_path, content, updated_at) VALUES (?, ?, ?) " +
			"ON CONFLICT(segment_path) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at",
	);
	const deleteOne = db.prepare("DELETE FROM prompt_overrides WHERE segment_path = ?");

	return {
		listOverrides(): string[] {
			const rows = selectPaths.all() as { segment_path: string }[];
			return rows
				.map((r) => r.segment_path)
				.filter((p) => isValidSegmentPath(p));
		},

		readOverride(segmentPath: string): string | null {
			if (!isValidSegmentPath(segmentPath)) return null;
			const row = selectOne.get(segmentPath) as { content: string } | undefined;
			return row ? row.content : null;
		},

		writeOverride(segmentPath: string, text: string): void {
			if (!isValidSegmentPath(segmentPath)) return;
			upsertOne.run(segmentPath, text, new Date().toISOString());
		},

		deleteOverride(segmentPath: string): void {
			if (!isValidSegmentPath(segmentPath)) return;
			deleteOne.run(segmentPath);
		},
	};
}
