/**
 * SQLite KV document stores (`node:sqlite` DatabaseSync).
 *
 * Backs SettingsStore, SourceOrganizationStore, and render-settings against §3.2:
 *   kv_documents (key, payload_json, updated_at)
 */

import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { isDictationEngineId } from "../../core/dictation.ts";
import { emit } from "../../core/events.ts";
import { parseFileAccessSettings, type FileAccessSettingsResult } from "../../core/file-access.ts";
import type { SettingsStore, SourceOrganizationStore } from "../../core/ports.ts";
import {
	DEFAULT_RENDER_SETTINGS,
	sanitizeRenderSettings,
	type GraphRenderSettings,
} from "../../core/render-settings.ts";
import { sanitizeUserSettings, type UserSettings } from "../../core/settings.ts";
import {
	emptySourceOrganization,
	parseSourceOrganization,
	type SourceOrganization,
} from "../../core/source-organization.ts";

export const KV_KEYS = {
	userSettings: "user_settings",
	sourceOrganization: "source_organization",
	graphRenderSettings: "graph_render_settings",
} as const;

const FILE_ACCESS_ERROR =
	"File-access configuration cannot be read reliably. Learner-file access is blocked. Repair File access in Settings → Agent → Tools.";

function fileAccessFromRecord(raw: unknown): FileAccessSettingsResult {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return { ok: false, error: FILE_ACCESS_ERROR };
	}
	const agent = (raw as Record<string, unknown>).agent;
	if (agent === undefined) return { ok: true, settings: { restricted: false, folders: [] } };
	if (!agent || typeof agent !== "object" || Array.isArray(agent)) {
		return { ok: false, error: FILE_ACCESS_ERROR };
	}
	const value = (agent as Record<string, unknown>).fileAccess;
	if (value === undefined) return { ok: true, settings: { restricted: false, folders: [] } };
	const parsed = parseFileAccessSettings(value);
	if (
		!parsed.ok ||
		parsed.settings.folders.some(
			(folder) => folder !== "~" && !folder.startsWith("~/") && !path.isAbsolute(folder),
		)
	) {
		return { ok: false, error: FILE_ACCESS_ERROR };
	}
	return parsed;
}

function dictationRoutingValid(raw: unknown): boolean {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
	const dictation = (raw as Record<string, unknown>).dictation;
	if (dictation === undefined) return true;
	if (!dictation || typeof dictation !== "object" || Array.isArray(dictation)) return false;
	const engine = (dictation as Record<string, unknown>).engine;
	return engine === undefined || isDictationEngineId(engine);
}

function createKvAccessors(db: DatabaseSync) {
	const selectStmt = db.prepare("SELECT payload_json FROM kv_documents WHERE key = ?");
	const upsertStmt = db.prepare(
		"INSERT INTO kv_documents (key, payload_json, updated_at) VALUES (?, ?, ?) " +
			"ON CONFLICT(key) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at",
	);

	return {
		get(key: string): string | null {
			const row = selectStmt.get(key) as { payload_json: string } | undefined;
			return row ? row.payload_json : null;
		},
		set(key: string, value: unknown): void {
			upsertStmt.run(key, JSON.stringify(value), new Date().toISOString());
		},
	};
}

export interface SqliteSettingsStore extends SettingsStore {
	readSettingsSnapshot(): { settings: UserSettings | null; dictationRoutingValid: boolean };
	readFileAccessSettings(): FileAccessSettingsResult;
	writeSettings(raw: unknown): UserSettings;
}

export function createSqliteSettingsStore(db: DatabaseSync): SqliteSettingsStore {
	const kv = createKvAccessors(db);

	function readFileAccessSettings(): FileAccessSettingsResult {
		const raw = kv.get(KV_KEYS.userSettings);
		if (raw === null) return { ok: true, settings: { restricted: false, folders: [] } };
		try {
			return fileAccessFromRecord(JSON.parse(raw));
		} catch {
			return { ok: false, error: FILE_ACCESS_ERROR };
		}
	}

	function readSettingsSnapshot(): { settings: UserSettings | null; dictationRoutingValid: boolean } {
		const raw = kv.get(KV_KEYS.userSettings);
		if (raw === null) return { settings: null, dictationRoutingValid: true };
		let parsed: unknown;
		try {
			parsed = JSON.parse(raw);
		} catch {
			return { settings: null, dictationRoutingValid: false };
		}
		const record = sanitizeUserSettings(parsed);
		if (!record) return { settings: null, dictationRoutingValid: false };
		if (!fileAccessFromRecord(parsed).ok) {
			record.agent = { ...record.agent, fileAccess: { restricted: true, folders: [] } };
		}
		return { settings: record, dictationRoutingValid: dictationRoutingValid(parsed) };
	}

	return {
		readSettingsSnapshot,
		readFileAccessSettings,
		readSettings(): UserSettings | null {
			return readSettingsSnapshot().settings;
		},
		writeSettings(raw: unknown): UserSettings {
			const settings = sanitizeUserSettings(raw);
			if (!settings) throw new Error("settings record must be a JSON object");
			if (!readFileAccessSettings().ok && settings.agent?.fileAccess === undefined) {
				settings.agent = { ...settings.agent, fileAccess: { restricted: true, folders: [] } };
			}
			kv.set(KV_KEYS.userSettings, settings);
			return settings;
		},
	};
}

export function createSqliteSourceOrganizationStore(db: DatabaseSync): SourceOrganizationStore {
	const kv = createKvAccessors(db);

	return {
		read(): SourceOrganization {
			const raw = kv.get(KV_KEYS.sourceOrganization);
			if (raw === null) return emptySourceOrganization();
			return parseSourceOrganization(JSON.parse(raw));
		},
		write(state: SourceOrganization): void {
			const valid = parseSourceOrganization(state);
			kv.set(KV_KEYS.sourceOrganization, valid);
			emit("sources-changed", {});
		},
	};
}

export interface SqliteRenderSettingsStore {
	readRenderSettings(): GraphRenderSettings | null;
	writeRenderSettings(raw: unknown): GraphRenderSettings;
}

export function createSqliteRenderSettingsStore(db: DatabaseSync): SqliteRenderSettingsStore {
	const kv = createKvAccessors(db);

	return {
		readRenderSettings(): GraphRenderSettings | null {
			const raw = kv.get(KV_KEYS.graphRenderSettings);
			if (raw === null) return null;
			try {
				return sanitizeRenderSettings(JSON.parse(raw));
			} catch {
				return null;
			}
		},
		writeRenderSettings(raw: unknown): GraphRenderSettings {
			const settings = sanitizeRenderSettings(raw);
			kv.set(KV_KEYS.graphRenderSettings, settings);
			return settings;
		},
	};
}

export { DEFAULT_RENDER_SETTINGS };
