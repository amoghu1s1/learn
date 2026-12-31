import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getActiveDataDir } from "../../../config.ts";
import { applySchema } from "./schema.ts";

const DB_GLOBAL_KEY = "__lhSqliteDb" as const;
const TX_DEPTH_KEY = "__lhSqliteTxDepth" as const;

type DbGlobal = typeof globalThis & {
	[DB_GLOBAL_KEY]?: DatabaseSync;
	[TX_DEPTH_KEY]?: WeakMap<DatabaseSync, number>;
};

const g = globalThis as DbGlobal;

function getTxDepthMap(): WeakMap<DatabaseSync, number> {
	return (g[TX_DEPTH_KEY] ??= new WeakMap<DatabaseSync, number>());
}

/**
 * Open a SQLite database with the fork's standard WAL/FK/timeout pragmas
 * and apply all pending schema migrations.
 */
export function openDatabase(dbPath: string): DatabaseSync {
	if (dbPath !== ":memory:") {
		fs.mkdirSync(path.dirname(dbPath), { recursive: true });
	}
	const db = new DatabaseSync(dbPath);
	db.exec(`
		PRAGMA journal_mode = WAL;
		PRAGMA synchronous = NORMAL;
		PRAGMA foreign_keys = ON;
		PRAGMA busy_timeout = 5000;
		PRAGMA temp_store = MEMORY;
	`);
	applySchema(db);
	return db;
}

/**
 * Lazy singleton pointing at `<active-profile-dir>/learnharness.db`.
 * The dir is dynamic (config.ts getActiveDataDir): closeDb() +
 * setActiveProfileDir(next) retargets every lazyPerDb store on next use.
 */
export function getDb(): DatabaseSync {
	if (!g[DB_GLOBAL_KEY]) {
		g[DB_GLOBAL_KEY] = openDatabase(path.join(/* turbopackIgnore: true */ getActiveDataDir(), "learnharness.db"));
	}
	return g[DB_GLOBAL_KEY];
}

/** Close and clear the singleton database connection, if open. */
export function closeDb(): void {
	const existing = g[DB_GLOBAL_KEY];
	if (!existing) return;
	try {
		existing.close();
	} finally {
		delete g[DB_GLOBAL_KEY];
	}
}

/** Replace or clear the singleton database connection (for tests). */
export function resetDbForTests(db?: DatabaseSync): void {
	const existing = g[DB_GLOBAL_KEY];
	if (existing && existing !== db) {
		try {
			existing.close();
		} catch {
			/* ignore already-closed handles in test teardown */
		}
	}
	if (db) {
		g[DB_GLOBAL_KEY] = db;
	} else {
		delete g[DB_GLOBAL_KEY];
	}
}

/**
 * Execute `fn` inside a `BEGIN IMMEDIATE ... COMMIT` transaction.
 * Nested calls on the same `DatabaseSync` instance use `SAVEPOINT`.
 */
export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
	const depths = getTxDepthMap();
	const depth = depths.get(db) ?? 0;

	if (depth === 0) {
		db.exec("BEGIN IMMEDIATE");
		depths.set(db, 1);
		try {
			const result = fn();
			db.exec("COMMIT");
			return result;
		} catch (error) {
			try {
				db.exec("ROLLBACK");
			} catch {
				/* original error takes precedence */
			}
			throw error;
		} finally {
			depths.delete(db);
		}
	}

	const savepoint = `lh_sp_${depth}`;
	db.exec(`SAVEPOINT ${savepoint}`);
	depths.set(db, depth + 1);
	try {
		const result = fn();
		db.exec(`RELEASE SAVEPOINT ${savepoint}`);
		return result;
	} catch (error) {
		try {
			db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
			db.exec(`RELEASE SAVEPOINT ${savepoint}`);
		} catch {
			/* original error takes precedence */
		}
		throw error;
	} finally {
		depths.set(db, depth);
	}
}
