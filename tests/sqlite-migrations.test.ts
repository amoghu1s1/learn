import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";

import { applySchema, MIGRATIONS, type SqliteMigration } from "../src/store/sqlite/schema.ts";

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
	it("runs v1 on a fresh :memory: database and sets user_version = 1", () => {
		const db = new DatabaseSync(":memory:");
		try {
			db.exec("PRAGMA foreign_keys = ON");
			applySchema(db);

			assert.equal(userVersion(db), 1);
			assert.deepEqual(migrationVersions(db), [1]);
			assert.ok(hasTable(db, "schema_migrations"));
			assert.ok(hasTable(db, "chats"));
			assert.ok(hasTable(db, "messages"));
			assert.ok(hasTable(db, "session_notes"));
			assert.ok(hasTable(db, "fts_chats"));

			// Re-running is a no-op.
			applySchema(db);
			assert.equal(userVersion(db), 1);
			assert.deepEqual(migrationVersions(db), [1]);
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
			`);
			db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?)").run(
				"2026-01-01T00:00:00.000Z",
			);
			db.prepare(
				"INSERT INTO chats (id, title, kind, created_at, updated_at) VALUES (?, ?, 'teach', ?, ?)",
			).run("phase3-chat", "Existing Phase 3 chat", "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");

			assert.equal(userVersion(db), 0);
			applySchema(db);

			assert.equal(userVersion(db), 1);
			assert.deepEqual(migrationVersions(db), [1]);
			const row = db.prepare("SELECT title FROM chats WHERE id = ?").get("phase3-chat") as
				| { title: string }
				| undefined;
			assert.equal(row?.title, "Existing Phase 3 chat");
		} finally {
			db.close();
		}
	});

	it("applies a synthetic v2 migration and preserves v1 rows", () => {
		const db = new DatabaseSync(":memory:");
		try {
			db.exec("PRAGMA foreign_keys = ON");
			applySchema(db);
			db.prepare(
				"INSERT INTO chats (id, title, kind, created_at, updated_at) VALUES (?, ?, 'teach', ?, ?)",
			).run("chat-1", "Before v2", "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");

			const v2: SqliteMigration = {
				version: 2,
				name: "synthetic_v2",
				sql: "CREATE TABLE test_v2 (id TEXT PRIMARY KEY, note TEXT NOT NULL);",
			};
			applySchema(db, [...MIGRATIONS, v2]);

			assert.equal(userVersion(db), 2);
			assert.deepEqual(migrationVersions(db), [1, 2]);
			assert.ok(hasTable(db, "test_v2"));
			const row = db.prepare("SELECT title FROM chats WHERE id = ?").get("chat-1") as
				| { title: string }
				| undefined;
			assert.equal(row?.title, "Before v2");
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
							version: 2.5,
							name: "invalid_version",
							sql: "CREATE TABLE should_not_exist (id TEXT PRIMARY KEY);",
						},
					]),
				/Invalid SQLite migration version/,
			);
			assert.equal(userVersion(db), 1);
			assert.equal(hasTable(db, "should_not_exist"), false);
		} finally {
			db.close();
		}
	});
});
