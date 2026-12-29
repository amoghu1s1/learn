/**
 * Standalone idempotent CLI & library to migrate legacy JSON/JSONL files in
 * `<dataDir>` into `<dataDir>/learnharness.db` (`node:sqlite` DatabaseSync).
 *
 * Usage:
 *   npx tsx scripts/migrate-json-to-sqlite.ts --data-dir ./data [--dry-run]
 *
 * Leaves `auth.json` untouched.
 */

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import {
	isCheckpoint,
	isGraphChain,
	isGraphNode,
	isNotesSource,
	mergeGraphNodeAppend,
} from "../src/store/sqlite/graph.ts";
import { isCoverageEntry } from "../src/store/sqlite/coverage.ts";
import { KV_KEYS } from "../src/store/sqlite/kv.ts";
import { isValidSegmentPath } from "../src/core/prompt-segments.ts";
import { sanitizeRenderSettings } from "../src/core/render-settings.ts";
import { sanitizeUserSettings } from "../src/core/settings.ts";
import { parseSourceOrganization } from "../src/core/source-organization.ts";
import { isBuiltinThemeId, isThemeId, sanitizeThemeFile } from "../src/core/themes.ts";
import type { GraphNode } from "../src/core/contracts.ts";

export interface MigrateOptions {
	dryRun?: boolean;
	/** Optional override for target SQLite path (defaults to `<dataDir>/learnharness.db`). */
	dbPath?: string;
}

export interface MigrateReport {
	dbPath: string;
	dryRun: boolean;
	counts: {
		chats: number;
		messages: number;
		imageSnapshots: number;
		turnUsage: number;
		extractionUsage: number;
		jobs: number;
		sessionNotes: number;
		graphNodes: number;
		graphChains: number;
		graphCheckpoints: number;
		graphCoverage: number;
		notesSources: number;
		graphPositions: number;
		kvDocuments: number;
		themes: number;
		promptOverrides: number;
	};
	skipped: string[];
	authJsonPresent: boolean;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version             INTEGER PRIMARY KEY,
  applied_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chats (
  id                  TEXT PRIMARY KEY,
  title               TEXT NOT NULL,
  kind                TEXT NOT NULL DEFAULT 'teach' CHECK (kind IN ('teach', 'practice')),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  tree_json           TEXT,
  settings_json       TEXT,
  antigravity_resume  TEXT,
  active_branch_id    TEXT,
  version             INTEGER NOT NULL DEFAULT 2
);
CREATE INDEX IF NOT EXISTS idx_chats_updated_at ON chats(updated_at DESC);

CREATE TABLE IF NOT EXISTS messages (
  id                  TEXT PRIMARY KEY,
  chat_id             TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  seq                 INTEGER NOT NULL,
  parent_id           TEXT REFERENCES messages(id) ON DELETE SET NULL,
  branch_id           TEXT NOT NULL DEFAULT 'main',
  role                TEXT NOT NULL,
  text_content        TEXT NOT NULL DEFAULT '',
  payload_json        TEXT NOT NULL,
  created_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_chat_branch_seq ON messages(chat_id, branch_id, seq);
CREATE INDEX IF NOT EXISTS idx_messages_parent ON messages(parent_id);

CREATE TABLE IF NOT EXISTS chat_image_snapshots (
  chat_id             TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  snapshot_id         TEXT NOT NULL,
  payload_json        TEXT NOT NULL,
  created_at          TEXT NOT NULL,
  PRIMARY KEY (chat_id, snapshot_id)
);

CREATE TABLE IF NOT EXISTS chat_turn_usage (
  chat_id             TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  turn_id             TEXT NOT NULL,
  payload_json        TEXT NOT NULL,
  created_at          TEXT NOT NULL,
  PRIMARY KEY (chat_id, turn_id)
);

CREATE TABLE IF NOT EXISTS chat_extraction_usage (
  chat_id             TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  started_at          TEXT NOT NULL,
  payload_json        TEXT NOT NULL,
  PRIMARY KEY (chat_id, started_at)
);

CREATE TABLE IF NOT EXISTS session_notes (
  chat_id             TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
  content             TEXT NOT NULL DEFAULT '',
  revision            INTEGER NOT NULL DEFAULT 0,
  updated_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs (
  id                  TEXT PRIMARY KEY,
  chat_id             TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  tool_call_id        TEXT NOT NULL,
  kind                TEXT NOT NULL,
  status              TEXT NOT NULL,
  activity            TEXT NOT NULL,
  input_json          TEXT,
  result_json         TEXT,
  error_text          TEXT,
  payload_json        TEXT NOT NULL,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  UNIQUE (chat_id, tool_call_id)
);
CREATE INDEX IF NOT EXISTS idx_jobs_chat_updated ON jobs(chat_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS graph_nodes (
  rowid_seq           INTEGER PRIMARY KEY AUTOINCREMENT,
  id                  TEXT NOT NULL UNIQUE,
  label               TEXT NOT NULL DEFAULT '',
  summary             TEXT NOT NULL DEFAULT '',
  payload_json        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS graph_chains (
  rowid_seq           INTEGER PRIMARY KEY AUTOINCREMENT,
  payload_json        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS graph_checkpoints (
  rowid_seq           INTEGER PRIMARY KEY AUTOINCREMENT,
  payload_json        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS graph_coverage (
  rowid_seq           INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id             TEXT,
  message_id          TEXT,
  payload_json        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_graph_coverage_chat ON graph_coverage(chat_id);

CREATE TABLE IF NOT EXISTS notes_sources (
  id                  TEXT PRIMARY KEY,
  payload_json        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS graph_positions (
  node_id             TEXT PRIMARY KEY,
  x                   REAL NOT NULL,
  y                   REAL NOT NULL,
  updated_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kv_documents (
  key                 TEXT PRIMARY KEY,
  payload_json        TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS themes (
  id                  TEXT PRIMARY KEY,
  payload_json        TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS prompt_overrides (
  segment_path        TEXT PRIMARY KEY,
  content             TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS fts_chats USING fts5(
  chat_id UNINDEXED,
  title,
  tokenize = 'porter unicode61'
);

CREATE VIRTUAL TABLE IF NOT EXISTS fts_messages USING fts5(
  message_id UNINDEXED,
  chat_id UNINDEXED,
  role UNINDEXED,
  text_content,
  tokenize = 'porter unicode61'
);

CREATE VIRTUAL TABLE IF NOT EXISTS fts_session_notes USING fts5(
  chat_id UNINDEXED,
  content,
  tokenize = 'porter unicode61'
);

CREATE VIRTUAL TABLE IF NOT EXISTS fts_graph_nodes USING fts5(
  node_id UNINDEXED,
  label,
  summary,
  tokenize = 'porter unicode61'
);

CREATE TRIGGER IF NOT EXISTS trg_fts_chats_ai AFTER INSERT ON chats BEGIN
  DELETE FROM fts_chats WHERE chat_id = new.id;
  INSERT INTO fts_chats (chat_id, title) VALUES (new.id, new.title);
END;
CREATE TRIGGER IF NOT EXISTS trg_fts_chats_au AFTER UPDATE OF title ON chats BEGIN
  DELETE FROM fts_chats WHERE chat_id = new.id;
  INSERT INTO fts_chats (chat_id, title) VALUES (new.id, new.title);
END;
CREATE TRIGGER IF NOT EXISTS trg_fts_chats_ad AFTER DELETE ON chats BEGIN
  DELETE FROM fts_chats WHERE chat_id = old.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_fts_messages_ai AFTER INSERT ON messages BEGIN
  DELETE FROM fts_messages WHERE message_id = new.id;
  INSERT INTO fts_messages (message_id, chat_id, role, text_content)
  VALUES (new.id, new.chat_id, new.role, new.text_content);
END;
CREATE TRIGGER IF NOT EXISTS trg_fts_messages_au AFTER UPDATE OF role, text_content ON messages BEGIN
  DELETE FROM fts_messages WHERE message_id = new.id;
  INSERT INTO fts_messages (message_id, chat_id, role, text_content)
  VALUES (new.id, new.chat_id, new.role, new.text_content);
END;
CREATE TRIGGER IF NOT EXISTS trg_fts_messages_ad AFTER DELETE ON messages BEGIN
  DELETE FROM fts_messages WHERE message_id = old.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_fts_session_notes_ai AFTER INSERT ON session_notes BEGIN
  DELETE FROM fts_session_notes WHERE chat_id = new.chat_id;
  INSERT INTO fts_session_notes (chat_id, content) VALUES (new.chat_id, new.content);
END;
CREATE TRIGGER IF NOT EXISTS trg_fts_session_notes_au AFTER UPDATE OF content ON session_notes BEGIN
  DELETE FROM fts_session_notes WHERE chat_id = new.chat_id;
  INSERT INTO fts_session_notes (chat_id, content) VALUES (new.chat_id, new.content);
END;
CREATE TRIGGER IF NOT EXISTS trg_fts_session_notes_ad AFTER DELETE ON session_notes BEGIN
  DELETE FROM fts_session_notes WHERE chat_id = old.chat_id;
END;

CREATE TRIGGER IF NOT EXISTS trg_fts_graph_nodes_ai AFTER INSERT ON graph_nodes BEGIN
  DELETE FROM fts_graph_nodes WHERE node_id = new.id;
  INSERT INTO fts_graph_nodes (node_id, label, summary)
  VALUES (new.id, new.label, new.summary);
END;
CREATE TRIGGER IF NOT EXISTS trg_fts_graph_nodes_au AFTER UPDATE OF label, summary ON graph_nodes BEGIN
  DELETE FROM fts_graph_nodes WHERE node_id = new.id;
  INSERT INTO fts_graph_nodes (node_id, label, summary)
  VALUES (new.id, new.label, new.summary);
END;
CREATE TRIGGER IF NOT EXISTS trg_fts_graph_nodes_ad AFTER DELETE ON graph_nodes BEGIN
  DELETE FROM fts_graph_nodes WHERE node_id = old.id;
END;
`;

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}

function readJsonFile(filePath: string): unknown | undefined {
	if (!fs.existsSync(filePath)) return undefined;
	return JSON.parse(fs.readFileSync(filePath, "utf-8"));
}

function readJsonlFile(filePath: string): unknown[] {
	if (!fs.existsSync(filePath)) return [];
	const out: unknown[] = [];
	const lines = fs.readFileSync(filePath, "utf-8").split(/\r?\n/);
	for (const line of lines) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		try {
			out.push(JSON.parse(trimmed));
		} catch {
			// Skip corrupt JSONL line.
		}
	}
	return out;
}

function listDirSafe(dir: string): fs.Dirent[] {
	try {
		return fs.readdirSync(dir, { withFileTypes: true });
	} catch {
		return [];
	}
}

function extractMessageText(message: Record<string, unknown>): string {
	const content = message.content;
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const block of content) {
		if (typeof block === "string") {
			parts.push(block);
		} else if (isRecord(block) && block.type === "text" && typeof block.text === "string") {
			parts.push(block.text);
		}
	}
	return parts.join("\n");
}

function collectMarkdownFiles(rootDir: string): { rel: string; full: string }[] {
	const out: { rel: string; full: string }[] = [];
	const walk = (dir: string, prefix: string) => {
		for (const entry of listDirSafe(dir)) {
			const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(full, rel);
			else if (entry.isFile() && entry.name.endsWith(".md")) out.push({ rel, full });
		}
	};
	walk(rootDir, "");
	return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

export function migrateJsonDataDir(dataDir: string, opts: MigrateOptions = {}): MigrateReport {
	const resolvedDataDir = path.resolve(dataDir);
	const dryRun = Boolean(opts.dryRun);
	const targetDbPath = opts.dbPath ? path.resolve(opts.dbPath) : path.join(resolvedDataDir, "learnharness.db");
	const authJsonPresent = fs.existsSync(path.join(resolvedDataDir, "auth.json"));

	const report: MigrateReport = {
		dbPath: targetDbPath,
		dryRun,
		counts: {
			chats: 0,
			messages: 0,
			imageSnapshots: 0,
			turnUsage: 0,
			extractionUsage: 0,
			jobs: 0,
			sessionNotes: 0,
			graphNodes: 0,
			graphChains: 0,
			graphCheckpoints: 0,
			graphCoverage: 0,
			notesSources: 0,
			graphPositions: 0,
			kvDocuments: 0,
			themes: 0,
			promptOverrides: 0,
		},
		skipped: [],
		authJsonPresent,
	};

	const db = dryRun ? new DatabaseSync(":memory:") : new DatabaseSync(targetDbPath);
	try {
		if (!dryRun) {
			db.exec("PRAGMA journal_mode = WAL;");
			db.exec("PRAGMA synchronous = NORMAL;");
		}
		db.exec("PRAGMA foreign_keys = ON;");
		db.exec("PRAGMA busy_timeout = 5000;");
		db.exec(SCHEMA_SQL);

		const nowIso = new Date().toISOString();

		db.exec("BEGIN IMMEDIATE");
		try {
			// Ensure migration version 1 marker exists.
			db.prepare("INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (1, ?)").run(nowIso);

			// ── 1. chats/*.json ─────────────────────────────────────────────
			const knownChatIds = new Set<string>();
			const upsertChat = db.prepare(
				"INSERT INTO chats " +
					"(id, title, kind, created_at, updated_at, tree_json, settings_json, antigravity_resume, active_branch_id, version) " +
					"VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
					"ON CONFLICT(id) DO UPDATE SET " +
					"title = excluded.title, kind = excluded.kind, created_at = excluded.created_at, " +
					"updated_at = excluded.updated_at, tree_json = excluded.tree_json, settings_json = excluded.settings_json, " +
					"antigravity_resume = excluded.antigravity_resume, version = excluded.version",
			);
			const insertMessage = db.prepare(
				"INSERT OR IGNORE INTO messages " +
					"(id, chat_id, seq, parent_id, branch_id, role, text_content, payload_json, created_at) " +
					"VALUES (?, ?, ?, NULL, 'main', ?, ?, ?, ?)",
			);
			const insertSnapshot = db.prepare(
				"INSERT OR IGNORE INTO chat_image_snapshots (chat_id, snapshot_id, payload_json, created_at) " +
					"VALUES (?, ?, ?, ?)",
			);
			const insertTurnUsage = db.prepare(
				"INSERT OR IGNORE INTO chat_turn_usage (chat_id, turn_id, payload_json, created_at) " +
					"VALUES (?, ?, ?, ?)",
			);
			const insertExtractionUsage = db.prepare(
				"INSERT OR IGNORE INTO chat_extraction_usage (chat_id, started_at, payload_json) " +
					"VALUES (?, ?, ?)",
			);

			const chatsDir = path.join(resolvedDataDir, "chats");
			for (const entry of listDirSafe(chatsDir)) {
				if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
				const fullPath = path.join(chatsDir, entry.name);
				let parsed: unknown;
				try {
					parsed = readJsonFile(fullPath);
				} catch {
					report.skipped.push(`chats/${entry.name} (invalid JSON)`);
					continue;
				}
				if (!isRecord(parsed) || typeof parsed.id !== "string") {
					report.skipped.push(`chats/${entry.name} (missing id)`);
					continue;
				}
				const chatId = parsed.id;
				const title = typeof parsed.title === "string" ? parsed.title : "Untitled";
				const kind = parsed.kind === "practice" ? "practice" : "teach";
				const createdAt = typeof parsed.createdAt === "string" ? parsed.createdAt : nowIso;
				const updatedAt = typeof parsed.updatedAt === "string" ? parsed.updatedAt : createdAt;
				const treeJson = parsed.tree !== undefined && parsed.tree !== null ? JSON.stringify(parsed.tree) : null;
				const settingsJson =
					parsed.settings !== undefined && parsed.settings !== null ? JSON.stringify(parsed.settings) : null;
				const antigravityResume =
					parsed.antigravityResume !== undefined && parsed.antigravityResume !== null
						? JSON.stringify(parsed.antigravityResume)
						: null;
				const version = typeof parsed.version === "number" ? parsed.version : 2;

				upsertChat.run(chatId, title, kind, createdAt, updatedAt, treeJson, settingsJson, antigravityResume, null, version);
				knownChatIds.add(chatId);
				report.counts.chats++;

				if (Array.isArray(parsed.messages)) {
					for (let seq = 0; seq < parsed.messages.length; seq++) {
						const msg = parsed.messages[seq];
						if (!isRecord(msg)) continue;
						const msgId =
							typeof msg.id === "string" && msg.id.length > 0 ? msg.id : `${chatId}:msg:${seq}`;
						const role = typeof msg.role === "string" ? msg.role : "unknown";
						const textContent = extractMessageText(msg);
						const msgCreatedAt =
							typeof msg.timestamp === "number"
								? new Date(msg.timestamp).toISOString()
								: typeof msg.createdAt === "string"
									? msg.createdAt
									: updatedAt;
						const res = insertMessage.run(
							msgId,
							chatId,
							seq,
							role,
							textContent,
							JSON.stringify(msg),
							msgCreatedAt,
						);
						if (Number(res.changes) > 0) report.counts.messages++;
					}
				}

				if (isRecord(parsed.imageSnapshots)) {
					for (const [snapshotId, snap] of Object.entries(parsed.imageSnapshots)) {
						const res = insertSnapshot.run(chatId, snapshotId, JSON.stringify(snap), updatedAt);
						if (Number(res.changes) > 0) report.counts.imageSnapshots++;
					}
				}

				if (Array.isArray(parsed.usage)) {
					for (const usage of parsed.usage) {
						if (!isRecord(usage)) continue;
						const turnId = typeof usage.turnId === "string" ? usage.turnId : undefined;
						if (!turnId) continue;
						const usageCreatedAt = typeof usage.at === "string" ? usage.at : updatedAt;
						const res = insertTurnUsage.run(chatId, turnId, JSON.stringify(usage), usageCreatedAt);
						if (Number(res.changes) > 0) report.counts.turnUsage++;
					}
				}

				if (Array.isArray(parsed.extractions)) {
					for (const ext of parsed.extractions) {
						if (!isRecord(ext) || typeof ext.startedAt !== "string") continue;
						const res = insertExtractionUsage.run(chatId, ext.startedAt, JSON.stringify(ext));
						if (Number(res.changes) > 0) report.counts.extractionUsage++;
					}
				}
			}

			// Load any pre-existing chats already in DB so re-runs stay consistent.
			for (const row of db.prepare("SELECT id FROM chats").all() as { id: string }[]) {
				knownChatIds.add(row.id);
			}

			// ── 2. jobs/*.json ──────────────────────────────────────────────
			const upsertJob = db.prepare(
				"INSERT OR REPLACE INTO jobs " +
					"(id, chat_id, tool_call_id, kind, status, activity, input_json, result_json, error_text, payload_json, created_at, updated_at) " +
					"VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
			);
			const jobsDir = path.join(resolvedDataDir, "jobs");
			for (const entry of listDirSafe(jobsDir)) {
				if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
				const fullPath = path.join(jobsDir, entry.name);
				let parsed: unknown;
				try {
					parsed = readJsonFile(fullPath);
				} catch {
					report.skipped.push(`jobs/${entry.name} (invalid JSON)`);
					continue;
				}
				if (
					!isRecord(parsed) ||
					typeof parsed.id !== "string" ||
					typeof parsed.chatId !== "string" ||
					typeof parsed.toolCallId !== "string"
				) {
					report.skipped.push(`jobs/${entry.name} (invalid shape)`);
					continue;
				}
				if (!knownChatIds.has(parsed.chatId)) {
					report.skipped.push(`jobs/${entry.name} (orphan chatId ${parsed.chatId})`);
					continue;
				}
				upsertJob.run(
					parsed.id,
					parsed.chatId,
					parsed.toolCallId,
					typeof parsed.kind === "string" ? parsed.kind : "unknown",
					typeof parsed.status === "string" ? parsed.status : "done",
					typeof parsed.activity === "string" ? parsed.activity : "",
					parsed.input !== undefined ? JSON.stringify(parsed.input) : null,
					parsed.result !== undefined ? JSON.stringify(parsed.result) : null,
					typeof parsed.error === "string" ? parsed.error : null,
					JSON.stringify(parsed),
					typeof parsed.createdAt === "string" ? parsed.createdAt : nowIso,
					typeof parsed.updatedAt === "string" ? parsed.updatedAt : nowIso,
				);
				report.counts.jobs++;
			}

			// ── 3. notes/*.md ───────────────────────────────────────────────
			const upsertNote = db.prepare(
				"INSERT OR REPLACE INTO session_notes (chat_id, content, revision, updated_at) VALUES (?, ?, ?, ?)",
			);
			const notesDir = path.join(resolvedDataDir, "notes");
			for (const entry of listDirSafe(notesDir)) {
				if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
				const chatId = entry.name.slice(0, -".md".length);
				if (!knownChatIds.has(chatId)) {
					report.skipped.push(`notes/${entry.name} (orphan chatId ${chatId})`);
					continue;
				}
				const fullPath = path.join(notesDir, entry.name);
				const content = fs.readFileSync(fullPath, "utf-8");
				const mtimeIso = fs.statSync(fullPath).mtime.toISOString();
				upsertNote.run(chatId, content, 1, mtimeIso);
				report.counts.sessionNotes++;
			}

			// ── 4. graph/nodes.jsonl ────────────────────────────────────────
			const selectNode = db.prepare("SELECT payload_json FROM graph_nodes WHERE id = ?");
			const insertNode = db.prepare(
				"INSERT INTO graph_nodes (id, label, summary, payload_json) VALUES (?, ?, ?, ?)",
			);
			const updateNode = db.prepare("UPDATE graph_nodes SET payload_json = ? WHERE id = ?");

			const nodesPath = path.join(resolvedDataDir, "graph", "nodes.jsonl");
			for (const raw of readJsonlFile(nodesPath)) {
				if (!isGraphNode(raw)) continue;
				const existingRow = selectNode.get(raw.id) as { payload_json: string } | undefined;
				if (!existingRow) {
					insertNode.run(raw.id, raw.name, raw.statement, JSON.stringify(raw));
					report.counts.graphNodes++;
				} else {
					const existing = JSON.parse(existingRow.payload_json) as GraphNode;
					const merged = mergeGraphNodeAppend(existing, raw);
					updateNode.run(JSON.stringify(merged), raw.id);
				}
			}

			// ── 5. graph/chains.jsonl ───────────────────────────────────────
			const existingChains = new Set(
				(db.prepare("SELECT payload_json FROM graph_chains").all() as { payload_json: string }[]).map(
					(r) => r.payload_json,
				),
			);
			const insertChain = db.prepare("INSERT INTO graph_chains (payload_json) VALUES (?)");
			for (const raw of readJsonlFile(path.join(resolvedDataDir, "graph", "chains.jsonl"))) {
				if (!isGraphChain(raw)) continue;
				const json = JSON.stringify(raw);
				if (existingChains.has(json)) continue;
				insertChain.run(json);
				existingChains.add(json);
				report.counts.graphChains++;
			}

			// ── 6. graph/sessions.jsonl ─────────────────────────────────────
			const existingCheckpoints = new Set(
				(db.prepare("SELECT payload_json FROM graph_checkpoints").all() as { payload_json: string }[]).map(
					(r) => r.payload_json,
				),
			);
			const insertCheckpoint = db.prepare("INSERT INTO graph_checkpoints (payload_json) VALUES (?)");
			for (const raw of readJsonlFile(path.join(resolvedDataDir, "graph", "sessions.jsonl"))) {
				if (!isCheckpoint(raw)) continue;
				const json = JSON.stringify(raw);
				if (existingCheckpoints.has(json)) continue;
				insertCheckpoint.run(json);
				existingCheckpoints.add(json);
				report.counts.graphCheckpoints++;
			}

			// ── 7. graph/coverage.jsonl ─────────────────────────────────────
			const existingCoverage = new Set(
				(db.prepare("SELECT payload_json FROM graph_coverage").all() as { payload_json: string }[]).map(
					(r) => r.payload_json,
				),
			);
			const insertCoverage = db.prepare(
				"INSERT INTO graph_coverage (chat_id, message_id, payload_json) VALUES (?, ?, ?)",
			);
			for (const raw of readJsonlFile(path.join(resolvedDataDir, "graph", "coverage.jsonl"))) {
				if (!isCoverageEntry(raw)) continue;
				const json = JSON.stringify(raw);
				if (existingCoverage.has(json)) continue;
				insertCoverage.run(raw.chatId, raw.fp, json);
				existingCoverage.add(json);
				report.counts.graphCoverage++;
			}

			// ── 8. graph/sources.json ───────────────────────────────────────
			const upsertSource = db.prepare(
				"INSERT OR REPLACE INTO notes_sources (id, payload_json) VALUES (?, ?)",
			);
			const sourcesPath = path.join(resolvedDataDir, "graph", "sources.json");
			if (fs.existsSync(sourcesPath)) {
				const parsed = readJsonFile(sourcesPath);
				if (isRecord(parsed)) {
					for (const val of Object.values(parsed)) {
						if (!isNotesSource(val)) continue;
						upsertSource.run(val.id, JSON.stringify(val));
						report.counts.notesSources++;
					}
				}
			}

			// ── 9. graph/positions.json ─────────────────────────────────────
			const upsertPos = db.prepare(
				"INSERT OR REPLACE INTO graph_positions (node_id, x, y, updated_at) VALUES (?, ?, ?, ?)",
			);
			const positionsPath = path.join(resolvedDataDir, "graph", "positions.json");
			if (fs.existsSync(positionsPath)) {
				const parsed = readJsonFile(positionsPath);
				if (isRecord(parsed) && isRecord(parsed.positions)) {
					const updatedAt = typeof parsed.updatedAt === "string" ? parsed.updatedAt : nowIso;
					for (const [nodeId, val] of Object.entries(parsed.positions)) {
						if (
							isRecord(val) &&
							typeof val.x === "number" &&
							Number.isFinite(val.x) &&
							typeof val.y === "number" &&
							Number.isFinite(val.y)
						) {
							upsertPos.run(nodeId, val.x, val.y, updatedAt);
							report.counts.graphPositions++;
						}
					}
				}
			}

			// ── 10. kv_documents (source-organization, render-settings, settings) ──
			const upsertKv = db.prepare(
				"INSERT OR REPLACE INTO kv_documents (key, payload_json, updated_at) VALUES (?, ?, ?)",
			);

			const sourceOrgPath = path.join(resolvedDataDir, "graph", "source-organization.json");
			if (fs.existsSync(sourceOrgPath)) {
				const parsed = parseSourceOrganization(readJsonFile(sourceOrgPath));
				upsertKv.run(KV_KEYS.sourceOrganization, JSON.stringify(parsed), nowIso);
				report.counts.kvDocuments++;
			}

			const renderSettingsPath = path.join(resolvedDataDir, "graph", "render-settings.json");
			if (fs.existsSync(renderSettingsPath)) {
				const parsed = sanitizeRenderSettings(readJsonFile(renderSettingsPath));
				upsertKv.run(KV_KEYS.graphRenderSettings, JSON.stringify(parsed), nowIso);
				report.counts.kvDocuments++;
			}

			const settingsPath = path.join(resolvedDataDir, "settings.json");
			if (fs.existsSync(settingsPath)) {
				const parsed = sanitizeUserSettings(readJsonFile(settingsPath));
				if (parsed) {
					upsertKv.run(KV_KEYS.userSettings, JSON.stringify(parsed), nowIso);
					report.counts.kvDocuments++;
				} else {
					report.skipped.push("settings.json (invalid object)");
				}
			}

			// ── 11. themes/*.json ───────────────────────────────────────────
			const upsertTheme = db.prepare(
				"INSERT OR REPLACE INTO themes (id, payload_json, updated_at) VALUES (?, ?, ?)",
			);
			const themesDir = path.join(resolvedDataDir, "themes");
			for (const entry of listDirSafe(themesDir)) {
				if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
				const id = entry.name.slice(0, -".json".length);
				if (!isThemeId(id) || isBuiltinThemeId(id)) {
					report.skipped.push(`themes/${entry.name} (invalid theme id)`);
					continue;
				}
				try {
					const parsed = sanitizeThemeFile(readJsonFile(path.join(themesDir, entry.name)));
					if (!parsed) {
						report.skipped.push(`themes/${entry.name} (invalid theme file)`);
						continue;
					}
					upsertTheme.run(id, JSON.stringify(parsed), nowIso);
					report.counts.themes++;
				} catch {
					report.skipped.push(`themes/${entry.name} (invalid JSON)`);
				}
			}

			// ── 12. prompts/**/* ────────────────────────────────────────────
			const upsertPrompt = db.prepare(
				"INSERT OR REPLACE INTO prompt_overrides (segment_path, content, updated_at) VALUES (?, ?, ?)",
			);
			const promptsDir = path.join(resolvedDataDir, "prompts");
			for (const file of collectMarkdownFiles(promptsDir)) {
				if (!isValidSegmentPath(file.rel)) {
					report.skipped.push(`prompts/${file.rel} (invalid segment path)`);
					continue;
				}
				const content = fs.readFileSync(file.full, "utf-8");
				const mtimeIso = fs.statSync(file.full).mtime.toISOString();
				upsertPrompt.run(file.rel, content, mtimeIso);
				report.counts.promptOverrides++;
			}

			if (dryRun) {
				db.exec("ROLLBACK");
			} else {
				db.exec("COMMIT");
			}
		} catch (err) {
			db.exec("ROLLBACK");
			throw err;
		}
	} finally {
		db.close();
	}

	return report;
}

function parseCliArgs(argv: string[]): { dataDir: string; dryRun: boolean } {
	let dataDir = "./data";
	let dryRun = false;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === undefined) continue;
		if (arg === "--dry-run") {
			dryRun = true;
		} else if (arg === "--data-dir") {
			const next = argv[i + 1];
			if (!next) throw new Error("--data-dir requires a path argument");
			dataDir = next;
			i++;
		} else if (arg.startsWith("--data-dir=")) {
			dataDir = arg.slice("--data-dir=".length);
		} else {
			throw new Error(`Unknown argument: ${arg}`);
		}
	}
	return { dataDir, dryRun };
}

const isDirectEntry =
	process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectEntry) {
	const { dataDir, dryRun } = parseCliArgs(process.argv.slice(2));
	const report = migrateJsonDataDir(dataDir, { dryRun });
	console.log(JSON.stringify(report, null, 2));
}
