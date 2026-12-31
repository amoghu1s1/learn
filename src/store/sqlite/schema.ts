import type { DatabaseSync } from "node:sqlite";

export const SCHEMA_VERSION = 7;

export interface SqliteMigration {
	readonly version: number;
	readonly name: string;
	readonly sql: string;
	/** Set when the migration rebuilds a referenced table; PRAGMA foreign_keys
	 *  is a no-op inside a transaction so applySchema toggles it around BEGIN. */
	readonly disableForeignKeys?: boolean;
}

const SCHEMA_V1_SQL = `
-- 1. Chats (maps to ChatStore)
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

-- 2. Messages (normalized, branching-ready for future Twig/side-threads + FTS5 indexed)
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

-- 3. Chat Image Snapshots (maps to ChatStore.saveImageSnapshot)
CREATE TABLE IF NOT EXISTS chat_image_snapshots (
  chat_id             TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  snapshot_id         TEXT NOT NULL,
  payload_json        TEXT NOT NULL,
  created_at          TEXT NOT NULL,
  PRIMARY KEY (chat_id, snapshot_id)
);

-- 4. Chat Usage Logs (maps to ChatStore.appendTurnUsage & appendExtractionUsage)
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

-- 5. Session Notes (maps to SessionNotesStore; revision is SHA-256 hex digest or NULL)
CREATE TABLE IF NOT EXISTS session_notes (
  chat_id             TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
  content             TEXT NOT NULL DEFAULT '',
  revision            TEXT,
  updated_at          TEXT NOT NULL
);

-- 6. Background Jobs (maps to JobStore)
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

-- 7. Knowledge Graph Ledgers (maps to GraphStore & CoverageLedger & SourceOrganizationStore)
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

-- 8. Settings, Render Settings, Source Organization, Themes, Prompt Overrides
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

-- 9. Unified FTS5 Full-Text Search (Chats, Messages, Session Notes, Graph Nodes)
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

-- 10. FTS5 Sync Triggers (explicit delete + insert to avoid external-content rowid drift)
CREATE TRIGGER IF NOT EXISTS trg_chats_fts_ai AFTER INSERT ON chats BEGIN
  INSERT INTO fts_chats (chat_id, title) VALUES (NEW.id, NEW.title);
END;
CREATE TRIGGER IF NOT EXISTS trg_chats_fts_au AFTER UPDATE OF title ON chats BEGIN
  DELETE FROM fts_chats WHERE chat_id = OLD.id;
  INSERT INTO fts_chats (chat_id, title) VALUES (NEW.id, NEW.title);
END;
CREATE TRIGGER IF NOT EXISTS trg_chats_fts_ad AFTER DELETE ON chats BEGIN
  DELETE FROM fts_chats WHERE chat_id = OLD.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_messages_fts_ai AFTER INSERT ON messages BEGIN
  INSERT INTO fts_messages (message_id, chat_id, role, text_content)
  VALUES (NEW.id, NEW.chat_id, NEW.role, NEW.text_content);
END;
CREATE TRIGGER IF NOT EXISTS trg_messages_fts_au AFTER UPDATE OF role, text_content ON messages BEGIN
  DELETE FROM fts_messages WHERE message_id = OLD.id;
  INSERT INTO fts_messages (message_id, chat_id, role, text_content)
  VALUES (NEW.id, NEW.chat_id, NEW.role, NEW.text_content);
END;
CREATE TRIGGER IF NOT EXISTS trg_messages_fts_ad AFTER DELETE ON messages BEGIN
  DELETE FROM fts_messages WHERE message_id = OLD.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_session_notes_fts_ai AFTER INSERT ON session_notes BEGIN
  INSERT INTO fts_session_notes (chat_id, content) VALUES (NEW.chat_id, NEW.content);
END;
CREATE TRIGGER IF NOT EXISTS trg_session_notes_fts_au AFTER UPDATE OF content ON session_notes BEGIN
  DELETE FROM fts_session_notes WHERE chat_id = OLD.chat_id;
  INSERT INTO fts_session_notes (chat_id, content) VALUES (NEW.chat_id, NEW.content);
END;
CREATE TRIGGER IF NOT EXISTS trg_session_notes_fts_ad AFTER DELETE ON session_notes BEGIN
  DELETE FROM fts_session_notes WHERE chat_id = OLD.chat_id;
END;

CREATE TRIGGER IF NOT EXISTS trg_graph_nodes_fts_ai AFTER INSERT ON graph_nodes BEGIN
  INSERT INTO fts_graph_nodes (node_id, label, summary)
  VALUES (NEW.id, NEW.label, NEW.summary);
END;
CREATE TRIGGER IF NOT EXISTS trg_graph_nodes_fts_au AFTER UPDATE OF label, summary ON graph_nodes BEGIN
  DELETE FROM fts_graph_nodes WHERE node_id = OLD.id;
  INSERT INTO fts_graph_nodes (node_id, label, summary)
  VALUES (NEW.id, NEW.label, NEW.summary);
END;
CREATE TRIGGER IF NOT EXISTS trg_graph_nodes_fts_ad AFTER DELETE ON graph_nodes BEGIN
  DELETE FROM fts_graph_nodes WHERE node_id = OLD.id;
END;
`;

const SCHEMA_V2_SQL = `
CREATE TABLE chats_new (
  id                  TEXT PRIMARY KEY,
  title               TEXT NOT NULL,
  kind                TEXT NOT NULL DEFAULT 'teach' CHECK (kind IN ('teach', 'practice', 'architect')),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  tree_json           TEXT,
  settings_json       TEXT,
  practice_meta_json  TEXT,
  antigravity_resume  TEXT,
  active_branch_id    TEXT,
  version             INTEGER NOT NULL DEFAULT 2
);

INSERT INTO chats_new (
  id, title, kind, created_at, updated_at, tree_json, settings_json,
  practice_meta_json, antigravity_resume, active_branch_id, version
)
SELECT
  id, title, kind, created_at, updated_at, tree_json, settings_json,
  NULL, antigravity_resume, active_branch_id, version
FROM chats;

DROP TABLE chats;
ALTER TABLE chats_new RENAME TO chats;

CREATE INDEX IF NOT EXISTS idx_chats_updated_at ON chats(updated_at DESC);

CREATE TRIGGER IF NOT EXISTS trg_chats_fts_ai AFTER INSERT ON chats BEGIN
  INSERT INTO fts_chats (chat_id, title) VALUES (NEW.id, NEW.title);
END;
CREATE TRIGGER IF NOT EXISTS trg_chats_fts_au AFTER UPDATE OF title ON chats BEGIN
  DELETE FROM fts_chats WHERE chat_id = OLD.id;
  INSERT INTO fts_chats (chat_id, title) VALUES (NEW.id, NEW.title);
END;
CREATE TRIGGER IF NOT EXISTS trg_chats_fts_ad AFTER DELETE ON chats BEGIN
  DELETE FROM fts_chats WHERE chat_id = OLD.id;
END;
`;

const SCHEMA_V3_SQL = `
CREATE TABLE IF NOT EXISTS mistakes (
  id                  TEXT PRIMARY KEY,
  status              TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','saved','dismissed','deleted')),
  source_kind         TEXT NOT NULL CHECK (source_kind IN ('practice','teach','manual')),
  chat_id             TEXT REFERENCES chats(id) ON DELETE SET NULL,
  origin_tool_call_id TEXT,
  path_node_id        TEXT,
  subject             TEXT NOT NULL DEFAULT 'General',
  concept             TEXT NOT NULL,
  cause               TEXT NOT NULL CHECK (cause IN ('Misconception','Mix-up','Never learned','Forgot','Didn''t apply','Wrong steps','Better method')),
  why_happened        TEXT NOT NULL,
  how_to_avoid        TEXT NOT NULL,
  problem_statement   TEXT,
  node_ids_json       TEXT,
  topic               TEXT,
  miss_class          TEXT,
  rung                TEXT,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  deleted_at          TEXT
);
CREATE INDEX IF NOT EXISTS idx_mistakes_status_subject ON mistakes(status, subject);
CREATE INDEX IF NOT EXISTS idx_mistakes_path_node ON mistakes(path_node_id);
CREATE INDEX IF NOT EXISTS idx_mistakes_chat ON mistakes(chat_id);

CREATE TABLE IF NOT EXISTS mistake_subjects (
  name  TEXT PRIMARY KEY,
  icon  TEXT,
  color TEXT
);

CREATE VIRTUAL TABLE IF NOT EXISTS mistakes_fts USING fts5(
  mistake_id UNINDEXED,
  subject,
  concept,
  cause,
  why_happened,
  how_to_avoid,
  problem_statement,
  topic,
  tokenize = 'porter unicode61'
);

CREATE TRIGGER IF NOT EXISTS trg_mistakes_fts_ai AFTER INSERT ON mistakes BEGIN
  INSERT INTO mistakes_fts (mistake_id, subject, concept, cause, why_happened, how_to_avoid, problem_statement, topic)
  VALUES (NEW.id, NEW.subject, NEW.concept, NEW.cause, NEW.why_happened, NEW.how_to_avoid, COALESCE(NEW.problem_statement, ''), COALESCE(NEW.topic, ''));
END;
CREATE TRIGGER IF NOT EXISTS trg_mistakes_fts_au AFTER UPDATE OF subject, concept, cause, why_happened, how_to_avoid, problem_statement, topic ON mistakes BEGIN
  DELETE FROM mistakes_fts WHERE mistake_id = OLD.id;
  INSERT INTO mistakes_fts (mistake_id, subject, concept, cause, why_happened, how_to_avoid, problem_statement, topic)
  VALUES (NEW.id, NEW.subject, NEW.concept, NEW.cause, NEW.why_happened, NEW.how_to_avoid, COALESCE(NEW.problem_statement, ''), COALESCE(NEW.topic, ''));
END;
CREATE TRIGGER IF NOT EXISTS trg_mistakes_fts_ad AFTER DELETE ON mistakes BEGIN
  DELETE FROM mistakes_fts WHERE mistake_id = OLD.id;
END;
`;

const SCHEMA_V4_SQL = `
CREATE TABLE IF NOT EXISTS readings (
  id             TEXT PRIMARY KEY,
  kind           TEXT NOT NULL CHECK (kind IN ('primer','overview','deep-dive','recap','node')),
  title          TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'generating' CHECK (status IN ('generating','ready','failed')),
  chat_id        TEXT REFERENCES chats(id) ON DELETE SET NULL,
  path_node_id   TEXT,
  mistake_id     TEXT,
  snapshot_json  TEXT NOT NULL,
  content_md     TEXT NOT NULL DEFAULT '',
  error_text     TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_readings_chat_id ON readings(chat_id);
CREATE INDEX IF NOT EXISTS idx_readings_path_node_id ON readings(path_node_id);
CREATE INDEX IF NOT EXISTS idx_readings_kind ON readings(kind);
CREATE INDEX IF NOT EXISTS idx_readings_updated_at ON readings(updated_at DESC);

CREATE TABLE IF NOT EXISTS reading_discussions (
  id             TEXT PRIMARY KEY,
  reading_id     TEXT NOT NULL REFERENCES readings(id) ON DELETE CASCADE,
  passage_quote  TEXT NOT NULL,
  messages_json  TEXT NOT NULL DEFAULT '[]',
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reading_discussions_reading_id ON reading_discussions(reading_id);

CREATE VIRTUAL TABLE IF NOT EXISTS readings_fts USING fts5(
  reading_id UNINDEXED,
  title,
  content_md,
  tokenize = 'porter unicode61'
);

CREATE TRIGGER IF NOT EXISTS trg_readings_fts_ai AFTER INSERT ON readings BEGIN
  INSERT INTO readings_fts (reading_id, title, content_md)
  VALUES (NEW.id, NEW.title, NEW.content_md);
END;
CREATE TRIGGER IF NOT EXISTS trg_readings_fts_au AFTER UPDATE OF title, content_md ON readings BEGIN
  DELETE FROM readings_fts WHERE reading_id = OLD.id;
  INSERT INTO readings_fts (reading_id, title, content_md)
  VALUES (NEW.id, NEW.title, NEW.content_md);
END;
CREATE TRIGGER IF NOT EXISTS trg_readings_fts_ad AFTER DELETE ON readings BEGIN
  DELETE FROM readings_fts WHERE reading_id = OLD.id;
END;
`;

const SCHEMA_V5_SQL = `
CREATE TABLE IF NOT EXISTS learning_paths (
  id                 TEXT PRIMARY KEY,
  title              TEXT NOT NULL,
  goal               TEXT NOT NULL DEFAULT '',
  source_spine_json  TEXT NOT NULL DEFAULT '[]',
  architect_chat_id  TEXT REFERENCES chats(id) ON DELETE SET NULL,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS learning_path_nodes (
  id                    TEXT PRIMARY KEY,
  path_id               TEXT NOT NULL REFERENCES learning_paths(id) ON DELETE CASCADE,
  module_idx            INTEGER NOT NULL DEFAULT 0,
  node_idx              INTEGER NOT NULL DEFAULT 0,
  type                  TEXT NOT NULL CHECK (type IN ('holistic','concept','contrast','skill','checkpoint','bridge')),
  title                 TEXT NOT NULL,
  goal                  TEXT NOT NULL DEFAULT '',
  anchor                TEXT NOT NULL DEFAULT '',
  pre_read              TEXT NOT NULL DEFAULT '',
  interleave_ids_json   TEXT NOT NULL DEFAULT '[]',
  artifact_config_json  TEXT,
  status                TEXT NOT NULL DEFAULT 'unstarted' CHECK (status IN ('unstarted','in_progress','consolidated')),
  updated_at            TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lp_nodes_path_order ON learning_path_nodes(path_id, module_idx, node_idx);

CREATE TABLE IF NOT EXISTS learning_path_chats (
  chat_id  TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
  path_id  TEXT NOT NULL REFERENCES learning_paths(id) ON DELETE CASCADE,
  node_id  TEXT NOT NULL REFERENCES learning_path_nodes(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_lp_chats_node_id ON learning_path_chats(node_id);
CREATE INDEX IF NOT EXISTS idx_lp_chats_path_id ON learning_path_chats(path_id);

CREATE TABLE IF NOT EXISTS learning_path_pivots (
  id                  TEXT PRIMARY KEY,
  path_id             TEXT NOT NULL REFERENCES learning_paths(id) ON DELETE CASCADE,
  node_id             TEXT REFERENCES learning_path_nodes(id) ON DELETE SET NULL,
  chat_id             TEXT REFERENCES chats(id) ON DELETE SET NULL,
  pivot_type          TEXT NOT NULL,
  diagnosis           TEXT NOT NULL,
  proposed_node_json  TEXT,
  status              TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','dismissed')),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lp_pivots_path_status ON learning_path_pivots(path_id, status);

CREATE TABLE IF NOT EXISTS learning_path_artifacts (
  id          TEXT PRIMARY KEY,
  path_id     TEXT NOT NULL REFERENCES learning_paths(id) ON DELETE CASCADE,
  node_id     TEXT NOT NULL REFERENCES learning_path_nodes(id) ON DELETE CASCADE,
  chat_id     TEXT REFERENCES chats(id) ON DELETE SET NULL,
  kind        TEXT NOT NULL,
  title       TEXT NOT NULL,
  content_md  TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lp_artifacts_node_id ON learning_path_artifacts(node_id);

CREATE VIRTUAL TABLE IF NOT EXISTS learning_path_nodes_fts USING fts5(
  node_id UNINDEXED,
  path_id UNINDEXED,
  title,
  goal,
  anchor,
  pre_read,
  tokenize = 'porter unicode61'
);

CREATE TRIGGER IF NOT EXISTS trg_lp_nodes_fts_ai AFTER INSERT ON learning_path_nodes BEGIN
  INSERT INTO learning_path_nodes_fts (node_id, path_id, title, goal, anchor, pre_read)
  VALUES (NEW.id, NEW.path_id, NEW.title, NEW.goal, NEW.anchor, NEW.pre_read);
END;
CREATE TRIGGER IF NOT EXISTS trg_lp_nodes_fts_au AFTER UPDATE OF title, goal, anchor, pre_read ON learning_path_nodes BEGIN
  DELETE FROM learning_path_nodes_fts WHERE node_id = OLD.id;
  INSERT INTO learning_path_nodes_fts (node_id, path_id, title, goal, anchor, pre_read)
  VALUES (NEW.id, NEW.path_id, NEW.title, NEW.goal, NEW.anchor, NEW.pre_read);
END;
CREATE TRIGGER IF NOT EXISTS trg_lp_nodes_fts_ad AFTER DELETE ON learning_path_nodes BEGIN
  DELETE FROM learning_path_nodes_fts WHERE node_id = OLD.id;
END;
`;

const SCHEMA_V6_SQL = `
-- 1. Side Chats (contention-free per-block threads + delivery watermark)
CREATE TABLE IF NOT EXISTS side_chats (
  id                  TEXT PRIMARY KEY,
  chat_id             TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  message_id          TEXT NOT NULL,
  part_id             TEXT NOT NULL DEFAULT '',
  block_index         INTEGER NOT NULL DEFAULT 0,
  block_text          TEXT NOT NULL DEFAULT '',
  delivered_msg_count INTEGER NOT NULL DEFAULT 0,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_side_chats_chat ON side_chats(chat_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS side_chat_messages (
  id                  TEXT PRIMARY KEY,
  thread_id           TEXT NOT NULL REFERENCES side_chats(id) ON DELETE CASCADE,
  role                TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content             TEXT NOT NULL,
  quotes_json         TEXT NOT NULL DEFAULT '[]',
  model_id            TEXT,
  tier                TEXT NOT NULL DEFAULT 'cheap' CHECK (tier IN ('cheap', 'strong')),
  created_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_side_chat_messages_thread ON side_chat_messages(thread_id, created_at ASC);

-- 2. Universal Sentence Reader Resume Position
CREATE TABLE IF NOT EXISTS reader_progress (
  source_kind         TEXT NOT NULL CHECK (source_kind IN ('chat', 'reading', 'path_artifact')),
  source_id           TEXT NOT NULL,
  last_unit_index     INTEGER NOT NULL DEFAULT 0,
  updated_at          TEXT NOT NULL,
  PRIMARY KEY (source_kind, source_id)
);
`;

const SCHEMA_V7_SQL = `
ALTER TABLE learning_paths ADD COLUMN modules_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE learning_path_pivots ADD COLUMN inserted_node_id TEXT;
`;

export const MIGRATIONS: readonly SqliteMigration[] = [
	{ version: 1, name: "initial_schema_and_fts5", sql: SCHEMA_V1_SQL },
	{ version: 2, name: "practice_meta_and_architect_kind", sql: SCHEMA_V2_SQL, disableForeignKeys: true },
	{ version: 3, name: "mistakes_and_fts5", sql: SCHEMA_V3_SQL },
	{ version: 4, name: "readings_discussions_and_fts5", sql: SCHEMA_V4_SQL },
	{ version: 5, name: "learning_paths_and_fts5", sql: SCHEMA_V5_SQL },
	{ version: 6, name: "side_chats_and_reader_progress", sql: SCHEMA_V6_SQL },
	{ version: 7, name: "learning_path_modules_and_pivot_inserted_node", sql: SCHEMA_V7_SQL },
];

/** Drop `ALTER TABLE … ADD COLUMN …` statements whose column already exists (idempotent v7 re-apply). */
function filterExistingAddColumns(db: DatabaseSync, sql: string): string {
	const existing = (table: string): Set<string> => {
		try {
			const rows = db.prepare(`PRAGMA table_info(${table})`).all() as unknown as Array<{ name: string }>;
			return new Set(rows.map((r) => r.name));
		} catch {
			return new Set();
		}
	};
	return sql
		.split(";")
		.map((stmt) => stmt.trim())
		.filter((stmt) => {
			const m = stmt.match(/^ALTER\s+TABLE\s+(\w+)\s+ADD\s+COLUMN\s+(\w+)/i);
			if (!m) return stmt.length > 0;
			return !existing(m[1]!).has(m[2]!);
		})
		.map((stmt) => `${stmt};`)
		.join("\n");
}

/** Apply pending schema migrations in order, tracked by `PRAGMA user_version`. */
export function applySchema(
	db: DatabaseSync,
	migrations: readonly SqliteMigration[] = MIGRATIONS,
): void {
	for (const migration of migrations) {
		if (!Number.isInteger(migration.version) || migration.version <= 0) {
			throw new Error(
				`Invalid SQLite migration version for "${migration.name}": ${String(migration.version)}. Version must be a positive integer.`,
			);
		}
	}

	const versionRow = db.prepare("PRAGMA user_version").get() as { user_version: number } | undefined;
	let currentVersion = versionRow?.user_version ?? 0;

	// Upgrade databases created before user_version tracking existed: Phase 3
	// DBs already have schema_migrations rows while user_version stays 0. Check
	// sqlite_master first so brand-new databases never query a missing table.
	if (currentVersion === 0) {
		const hasMigrationsTable = db
			.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")
			.get();
		if (hasMigrationsTable) {
			const maxRow = db.prepare("SELECT MAX(version) AS v FROM schema_migrations").get() as
				| { v: number | null }
				| undefined;
			const existingVersion = maxRow?.v ?? 0;
			if (Number.isInteger(existingVersion) && existingVersion >= 1) {
				// Validate before interpolation: SQLite PRAGMA syntax cannot bind `?`.
				db.exec(`PRAGMA user_version = ${existingVersion}`);
				currentVersion = existingVersion;
			}
		}
	}

	db.exec(`
		CREATE TABLE IF NOT EXISTS schema_migrations (
			version    INTEGER PRIMARY KEY,
			applied_at TEXT NOT NULL
		);
	`);

	for (const migration of migrations) {
		if (migration.version <= currentVersion) continue;

		const prevFk = migration.disableForeignKeys
			? ((db.prepare("PRAGMA foreign_keys").get() as { foreign_keys?: number } | undefined)?.foreign_keys ?? 0) === 1
			: false;
		if (prevFk) db.exec("PRAGMA foreign_keys = OFF");
		try {
			db.exec("BEGIN IMMEDIATE");
			try {
				db.exec(migration.version === 7 ? filterExistingAddColumns(db, migration.sql) : migration.sql);
				db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(
					migration.version,
					new Date().toISOString(),
				);
				// The version is a validated positive integer; SQLite PRAGMA cannot
				// take bound parameters.
				db.exec(`PRAGMA user_version = ${migration.version}`);
				db.exec("COMMIT");
			} catch (error) {
				try {
					db.exec("ROLLBACK");
				} catch {
					/* original error takes precedence */
				}
				throw error;
			}
		} finally {
			if (prevFk) db.exec("PRAGMA foreign_keys = ON");
		}
		currentVersion = migration.version;
	}
}
