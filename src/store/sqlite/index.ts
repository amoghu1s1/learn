/**
 * Lazy SQLite singleton adapters backed by `getDb()`.
 *
 * Each adapter caches its prepared-statement instance per `DatabaseSync`
 * reference. When tests call `resetDbForTests()` (or swap `LH_DATA_DIR` and
 * reset the singleton), the next method call transparently re-binds to the
 * new database handle without stale references.
 */

import type { DatabaseSync } from "node:sqlite";
import type {
	ChatStore,
	CoverageLedger,
	GraphStore,
	JobStore,
	PromptOverrideStore,
	SessionNotesStore,
	SourceOrganizationStore,
	ThemeStore,
} from "../../core/ports.ts";
import type { GraphRenderSettings } from "../../core/render-settings.ts";
import type { UserSettings } from "../../core/settings.ts";
import { getDb, closeDb, openDatabase, resetDbForTests, withTransaction } from "./db.ts";
import {
	createSqliteChatStore,
	extractMessageText,
	observeSqliteChatWrites,
	registerLazyChatStoreResolver,
} from "./chats.ts";
import { createSqliteCoverageLedger } from "./coverage.ts";
import { buildSafeFtsQuery, searchSqliteFts, type FtsSearchOptions, type FtsSearchResult, type FtsSource } from "./fts-search.ts";
import { createSqliteGraphStore } from "./graph.ts";
import { createSqliteJobStore } from "./jobs.ts";
import {
	createSqliteRenderSettingsStore,
	createSqliteSettingsStore,
	createSqliteSourceOrganizationStore,
	DEFAULT_RENDER_SETTINGS,
	KV_KEYS,
	type SqliteRenderSettingsStore,
	type SqliteSettingsStore,
} from "./kv.ts";
import { createSqlitePromptOverrideStore } from "./prompt-overrides.ts";
import { createSqliteSessionNotesStore } from "./session-notes.ts";
import { createSqliteThemeStore } from "./themes.ts";

function lazyPerDb<T>(factory: (db: DatabaseSync) => T): () => T {
	let cached: { db: DatabaseSync; value: T } | undefined;
	return () => {
		const db = getDb();
		if (!cached || cached.db !== db) {
			cached = { db, value: factory(db) };
		}
		return cached.value;
	};
}

const getChatStore = lazyPerDb(createSqliteChatStore);
const getGraphStore = lazyPerDb(createSqliteGraphStore);
const getCoverageStore = lazyPerDb(createSqliteCoverageLedger);
const getSessionNotesStore = lazyPerDb(createSqliteSessionNotesStore);
const getSourceOrganizationStore = lazyPerDb(createSqliteSourceOrganizationStore);
const getJobStore = lazyPerDb(createSqliteJobStore);
const getSettingsStore = lazyPerDb(createSqliteSettingsStore);
const getThemeStore = lazyPerDb(createSqliteThemeStore);
const getPromptOverrideStore = lazyPerDb(createSqlitePromptOverrideStore);
const getRenderSettingsStore = lazyPerDb(createSqliteRenderSettingsStore);

export const chatStore: ChatStore = {
	createChat: (...args) => getChatStore().createChat(...args),
	getChat: (...args) => getChatStore().getChat(...args),
	listChats: (...args) => getChatStore().listChats(...args),
	saveAntigravityResume: (...args) => getChatStore().saveAntigravityResume(...args),
	saveMessages: (...args) => getChatStore().saveMessages(...args),
	saveImageSnapshot: (...args) => getChatStore().saveImageSnapshot(...args),
	saveTree: (...args) => getChatStore().saveTree(...args),
	saveSettings: (...args) => getChatStore().saveSettings(...args),
	savePracticeMeta: (...args) => getChatStore().savePracticeMeta?.(...args),
	renameChat: (...args) => getChatStore().renameChat(...args),
	deleteChat: (...args) => getChatStore().deleteChat(...args),
	appendTurnUsage: (...args) => getChatStore().appendTurnUsage(...args),
	appendExtractionUsage: (...args) => getChatStore().appendExtractionUsage(...args),
};
registerLazyChatStoreResolver(chatStore, getDb);

export const graphStore: GraphStore = {
	appendNode: (...args) => getGraphStore().appendNode(...args),
	readNodes: () => getGraphStore().readNodes(),
	appendChain: (...args) => getGraphStore().appendChain(...args),
	readChains: () => getGraphStore().readChains(),
	appendCheckpoint: (...args) => getGraphStore().appendCheckpoint(...args),
	readCheckpoints: () => getGraphStore().readCheckpoints(),
	upsertSource: (...args) => getGraphStore().upsertSource(...args),
	readSources: () => getGraphStore().readSources(),
	deleteSources: (...args) => getGraphStore().deleteSources(...args),
	appendSourceUsage: (...args) => getGraphStore().appendSourceUsage(...args),
	readPositions: () => getGraphStore().readPositions(),
	writePositions: (...args) => getGraphStore().writePositions(...args),
	rewriteLedgers: (...args) => getGraphStore().rewriteLedgers(...args),
};

export const graphCoverage: CoverageLedger = {
	read: () => getCoverageStore().read(),
	append: (...args) => getCoverageStore().append(...args),
	rewrite: (...args) => getCoverageStore().rewrite(...args),
};

export const sessionNotesStore: SessionNotesStore = {
	read: (...args) => getSessionNotesStore().read(...args),
	save: (...args) => getSessionNotesStore().save(...args),
	deleteForChat: (...args) => getSessionNotesStore().deleteForChat(...args),
};

export const sourceOrganizationStore: SourceOrganizationStore = {
	read: () => getSourceOrganizationStore().read(),
	write: (...args) => getSourceOrganizationStore().write(...args),
};

export const jobStore: JobStore = {
	createJob: (...args) => getJobStore().createJob(...args),
	getJob: (...args) => getJobStore().getJob(...args),
	listJobs: (...args) => getJobStore().listJobs(...args),
	updateJob: (...args) => getJobStore().updateJob(...args),
	findJobByToolCallId: (...args) => getJobStore().findJobByToolCallId(...args),
	deleteJobsForChat: (...args) => getJobStore().deleteJobsForChat(...args),
};

export const settingsStore: SqliteSettingsStore = {
	readSettings: () => getSettingsStore().readSettings(),
	readSettingsSnapshot: () => getSettingsStore().readSettingsSnapshot(),
	readFileAccessSettings: () => getSettingsStore().readFileAccessSettings(),
	writeSettings: (...args) => getSettingsStore().writeSettings(...args),
};

export const readSettings = (): UserSettings | null => getSettingsStore().readSettings();
export const readSettingsSnapshot = () => getSettingsStore().readSettingsSnapshot();
export const readFileAccessSettings = () => getSettingsStore().readFileAccessSettings();
export const writeSettings = (raw: unknown): UserSettings => getSettingsStore().writeSettings(raw);

export const themeStore: ThemeStore = {
	listThemes: () => getThemeStore().listThemes(),
	readTheme: (...args) => getThemeStore().readTheme(...args),
	writeTheme: (...args) => getThemeStore().writeTheme(...args),
	deleteTheme: (...args) => getThemeStore().deleteTheme(...args),
};

export const promptOverrideStore: PromptOverrideStore = {
	listOverrides: () => getPromptOverrideStore().listOverrides(),
	readOverride: (...args) => getPromptOverrideStore().readOverride(...args),
	writeOverride: (...args) => getPromptOverrideStore().writeOverride(...args),
	deleteOverride: (...args) => getPromptOverrideStore().deleteOverride(...args),
};
export const promptOverrides: PromptOverrideStore = promptOverrideStore;

export const renderSettingsStore: SqliteRenderSettingsStore = {
	readRenderSettings: () => getRenderSettingsStore().readRenderSettings(),
	writeRenderSettings: (...args) => getRenderSettingsStore().writeRenderSettings(...args),
};
export const readRenderSettings = (): GraphRenderSettings | null => getRenderSettingsStore().readRenderSettings();
export const writeRenderSettings = (raw: unknown): GraphRenderSettings => getRenderSettingsStore().writeRenderSettings(raw);

export {
	getDb,
	closeDb,
	openDatabase,
	resetDbForTests,
	withTransaction,
	observeSqliteChatWrites,
	extractMessageText,
	createSqliteChatStore,
	createSqliteGraphStore,
	createSqliteCoverageLedger,
	createSqliteSessionNotesStore,
	createSqliteSourceOrganizationStore,
	createSqliteJobStore,
	createSqliteSettingsStore,
	createSqliteThemeStore,
	createSqlitePromptOverrideStore,
	createSqliteRenderSettingsStore,
	buildSafeFtsQuery,
	searchSqliteFts,
	DEFAULT_RENDER_SETTINGS,
	KV_KEYS,
	type FtsSearchOptions,
	type FtsSearchResult,
	type FtsSource,
	type SqliteRenderSettingsStore,
	type SqliteSettingsStore,
};
