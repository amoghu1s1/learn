/**
 * SQLite ThemeStore adapter (`node:sqlite` DatabaseSync).
 *
 * Implements core/ports.ts ThemeStore against the §3.2 table:
 *   themes (id, payload_json, updated_at)
 */

import type { DatabaseSync } from "node:sqlite";
import type { ThemeStore } from "../../core/ports.ts";
import { isBuiltinThemeId, isThemeId, sanitizeThemeFile, type Theme, type ThemeFile } from "../../core/themes.ts";

export function createSqliteThemeStore(db: DatabaseSync): ThemeStore {
	const selectAll = db.prepare("SELECT id, payload_json FROM themes ORDER BY id ASC");
	const selectOne = db.prepare("SELECT payload_json FROM themes WHERE id = ?");
	const upsertOne = db.prepare(
		"INSERT INTO themes (id, payload_json, updated_at) VALUES (?, ?, ?) " +
			"ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at",
	);
	const deleteOne = db.prepare("DELETE FROM themes WHERE id = ?");

	function parseTheme(id: string, raw: string): Theme | null {
		if (!isThemeId(id) || isBuiltinThemeId(id)) return null;
		try {
			const theme = sanitizeThemeFile(JSON.parse(raw));
			return theme ? { ...theme, id, builtin: false } : null;
		} catch {
			return null;
		}
	}

	return {
		listThemes(): Theme[] {
			const rows = selectAll.all() as { id: string; payload_json: string }[];
			const out: Theme[] = [];
			for (const row of rows) {
				const theme = parseTheme(row.id, row.payload_json);
				if (theme) out.push(theme);
			}
			return out;
		},

		readTheme(id: string): Theme | null {
			if (!isThemeId(id) || isBuiltinThemeId(id)) return null;
			const row = selectOne.get(id) as { payload_json: string } | undefined;
			return row ? parseTheme(id, row.payload_json) : null;
		},

		writeTheme(id: string, theme: ThemeFile): void {
			if (!isThemeId(id) || isBuiltinThemeId(id)) {
				throw new Error(`Invalid custom theme id "${id}"`);
			}
			const file: ThemeFile = { name: theme.name, mode: theme.mode, colors: theme.colors };
			upsertOne.run(id, JSON.stringify(file), new Date().toISOString());
		},

		deleteTheme(id: string): void {
			if (!isThemeId(id) || isBuiltinThemeId(id)) return;
			deleteOne.run(id);
		},
	};
}
