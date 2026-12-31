import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";

import { applySchema, MIGRATIONS, SCHEMA_VERSION, type SqliteMigration } from "../src/store/sqlite/schema.ts";

function userVersion(db: DatabaseSync): number {
	const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
	return row.user_version;
}

function hasTable(db: DatabaseSync, name: string): boolean {
	return Boolean(
		db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name),
	);
}

function migrationVersions(db: DatabaseSync): number[] {
	const rows = db
		.prepare("SELECT version FROM schema_migrations ORDER BY version ASC")
		.all() as unknown as { version: number }[];
	return rows.map((row) => row.version);
}

describe("sqlite schema migrations", () => {
	it("runs v1 through v7 on a fresh :memory: database and sets user_version = 7", () => {
		const db = new DatabaseSync(":memory:");
		try {
			db.exec("PRAGMA foreign_keys = ON");
			applySchema(db);

			assert.equal(SCHEMA_VERSION, 7);
			assert.equal(userVersion(db), 7);
			assert.deepEqual(migrationVersions(db), [1, 2, 3, 4, 5, 6, 7]);
			assert.ok(hasTable(db, "schema_migrations"));
			assert.ok(hasTable(db, "chats"));
			assert.ok(hasTable(db, "messages"));
			assert.ok(hasTable(db, "session_notes"));
			assert.ok(hasTable(db, "fts_chats"));
			assert.ok(hasTable(db, "mistakes"));
			assert.ok(hasTable(db, "mistake_subjects"));
			assert.ok(hasTable(db, "mistakes_fts"));
			assert.ok(hasTable(db, "readings"));
			assert.ok(hasTable(db, "reading_discussions"));
			assert.ok(hasTable(db, "readings_fts"));
			assert.ok(hasTable(db, "learning_paths"));
			assert.ok(hasTable(db, "learning_path_nodes"));
			assert.ok(hasTable(db, "learning_path_chats"));
			assert.ok(hasTable(db, "learning_path_pivots"));
			assert.ok(hasTable(db, "learning_path_artifacts"));
			assert.ok(hasTable(db, "learning_path_nodes_fts"));
			assert.ok(hasTable(db, "side_chats"));
			assert.ok(hasTable(db, "side_chat_messages"));
			assert.ok(hasTable(db, "reader_progress"));
			const lpCols = (db.prepare("PRAGMA table_info(learning_paths)").all() as unknown as Array<{name:string}>).map(r=>r.name);
			assert.ok(lpCols.includes("modules_json"));
			const pvCols = (db.prepare("PRAGMA table_info(learning_path_pivots)").all() as unknown as Array<{name:string}>).map(r=>r.name);
			assert.ok(pvCols.includes("inserted_node_id"));

			// Re-running is a no-op.
			applySchema(db);
			assert.equal(userVersion(db), 7);
			assert.deepEqual(migrationVersions(db), [1, 2, 3, 4, 5, 6, 7]);
		} finally {
			db.close();
		}
	});

	it("upgrades a v1 database to v2 preserving existing chats, supporting practice_meta_json and kind = 'architect'", () => {
		const db = new DatabaseSync(":memory:");
		try {
			db.exec("PRAGMA foreign_keys = ON");
			applySchema(db, [MIGRATIONS[0]!]);
			assert.equal(userVersion(db), 1);

			db.prepare(
				"INSERT INTO chats (id, title, kind, created_at, updated_at) VALUES (?, ?, 'practice', ?, ?)",
			).run("v1-chat", "Existing v1 practice chat", "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");

			// v1 rejects kind = 'architect'
			assert.throws(() => {
				db.prepare(
					"INSERT INTO chats (id, title, kind, created_at, updated_at) VALUES (?, ?, 'architect', ?, ?)",
				).run("bad", "Bad", "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");
			});

			applySchema(db);
			assert.equal(userVersion(db), 7);
			assert.deepEqual(migrationVersions(db), [1, 2, 3, 4, 5, 6, 7]);

			// Existing row survives with NULL practice_meta_json
			const existing = db.prepare("SELECT id, title, kind, practice_meta_json FROM chats WHERE id = ?").get("v1-chat") as {
				id: string;
				title: string;
				kind: string;
				practice_meta_json: string | null;
			};
			assert.equal(existing.title, "Existing v1 practice chat");
			assert.equal(existing.kind, "practice");
			assert.equal(existing.practice_meta_json, null);

			// Foreign keys remain ON after v2 migration rebuild
			const fk = db.prepare("PRAGMA foreign_keys").get() as { foreign_keys: number };
			assert.equal(fk.foreign_keys, 1);

			// practice_meta_json and kind = 'architect' both work
			const metaJson = JSON.stringify({ coaching: "socratic", depth: "deep", presentation: "applied", verifySolutions: true });
			db.prepare("UPDATE chats SET practice_meta_json = ? WHERE id = ?").run(metaJson, "v1-chat");
			db.prepare(
				"INSERT INTO chats (id, title, kind, created_at, updated_at) VALUES (?, ?, 'architect', ?, ?)",
			).run("arch-1", "Path Architect", "2026-01-02T00:00:00.000Z", "2026-01-02T00:00:00.000Z");

			const archRow = db.prepare("SELECT kind FROM chats WHERE id = ?").get("arch-1") as { kind: string };
			assert.equal(archRow.kind, "architect");
			const updated = db.prepare("SELECT practice_meta_json FROM chats WHERE id = ?").get("v1-chat") as { practice_meta_json: string };
			assert.equal(updated.practice_meta_json, metaJson);

			// Recreated FTS triggers keep fts_chats in sync
			const ftsRow = db.prepare("SELECT title FROM fts_chats WHERE chat_id = ?").get("arch-1") as { title: string } | undefined;
			assert.equal(ftsRow?.title, "Path Architect");
		} finally {
			db.close();
		}
	});

	it("upgrades a simulated Phase 3 database without re-running v1 or losing data", () => {
		const db = new DatabaseSync(":memory:");
		try {
			db.exec(`
				CREATE TABLE schema_migrations (
					version    INTEGER PRIMARY KEY,
					applied_at TEXT NOT NULL
				);
				CREATE TABLE chats (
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
				CREATE VIRTUAL TABLE fts_chats USING fts5(chat_id UNINDEXED, title, tokenize = 'porter unicode61');
			`);
			db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?)").run(
				"2026-01-01T00:00:00.000Z",
			);
			db.prepare(
				"INSERT INTO chats (id, title, kind, created_at, updated_at) VALUES (?, ?, 'teach', ?, ?)",
			).run("phase3-chat", "Existing Phase 3 chat", "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");

			assert.equal(userVersion(db), 0);
			applySchema(db);

			assert.equal(userVersion(db), 7);
			assert.deepEqual(migrationVersions(db), [1, 2, 3, 4, 5, 6, 7]);
			const row = db.prepare("SELECT title FROM chats WHERE id = ?").get("phase3-chat") as
				| { title: string }
				| undefined;
			assert.equal(row?.title, "Existing Phase 3 chat");
		} finally {
			db.close();
		}
	});

	it("applies a synthetic v7 migration and preserves v1..v6 rows", () => {
		const db = new DatabaseSync(":memory:");
		try {
			db.exec("PRAGMA foreign_keys = ON");
			applySchema(db);
			db.prepare(
				"INSERT INTO chats (id, title, kind, created_at, updated_at) VALUES (?, ?, 'teach', ?, ?)",
			).run("chat-1", "Before v7", "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");

			const v7: SqliteMigration = {
				version: 8,
				name: "synthetic_v8",
				sql: "CREATE TABLE test_v7 (id TEXT PRIMARY KEY, note TEXT NOT NULL);",
			};
			applySchema(db, [...MIGRATIONS, v7]);

			assert.equal(userVersion(db), 8);
			assert.deepEqual(migrationVersions(db), [1, 2, 3, 4, 5, 6, 7, 8]);
			assert.ok(hasTable(db, "test_v7"));
			const row = db.prepare("SELECT title FROM chats WHERE id = ?").get("chat-1") as
				| { title: string }
				| undefined;
			assert.equal(row?.title, "Before v7");
		} finally {
			db.close();
		}
	});

	it("rejects a non-integer migration version before executing or interpolating SQL", () => {
		const db = new DatabaseSync(":memory:");
		try {
			applySchema(db);

			assert.throws(
				() =>
					applySchema(db, [
						...MIGRATIONS,
						{
							version: 7.5,
							name: "invalid_version",
							sql: "CREATE TABLE should_not_exist (id TEXT PRIMARY KEY);",
						},
					]),
				/Invalid SQLite migration version/,
			);
			assert.equal(userVersion(db), 7);
			assert.equal(hasTable(db, "should_not_exist"), false);
		} finally {
			db.close();
		}
	});
});
