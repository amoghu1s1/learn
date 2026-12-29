import type { DatabaseSync } from "node:sqlite";

export const SCHEMA_VERSION = 1;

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

/** Apply idempotent schema migrations tracked in `schema_migrations`. */
export function applySchema(db: DatabaseSync): void {
	db.exec(`
		CREATE TABLE IF NOT EXISTS schema_migrations (
			version    INTEGER PRIMARY KEY,
			applied_at TEXT NOT NULL
		);
	`);

	const applied = db
		.prepare("SELECT 1 FROM schema_migrations WHERE version = ?")
		.get(SCHEMA_VERSION);

	if (!applied) {
		db.exec(SCHEMA_V1_SQL);
		db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(
			SCHEMA_VERSION,
			new Date().toISOString(),
		);
	}
}
