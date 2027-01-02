/**
 * In-App Profiles: a separate SQLite DB + attachments dir per profile under
 * the shared DATA_ROOT, with `auth.json` shared globally across all of them.
 * The built-in "default" profile IS DATA_ROOT itself (zero migration); every
 * other profile `<id>` lives at `DATA_ROOT/profiles/<id>`.
 *
 * Registry: `DATA_ROOT/profiles.json` (`{ version: 1, activeId, profiles[] }`,
 * backward-compatible with older files lacking `version`). Written atomically
 * via tmp + rename. Missing or corrupt registries self-heal by scanning
 * `DATA_ROOT/profiles/` (skipping `_archived/` and symlinks), while an absent
 * registry with no profile directories stays default-only without creating a
 * file on disk.
 *
 * Deleted profiles move to `DATA_ROOT/profiles/_archived/<archiveId>/` with
 * a `.profile-meta.json` marker. The updated registry is persisted BEFORE the
 * directory moves, so a crash never leaves a dangling registry entry.
 * Permanent deletion only ever removes directories directly inside `_archived/`.
 *
 * Switching is a quiescent-point operation: `getBusyReasons()` inspects turns,
 * background jobs / wake pipeline, extractions, compactions, and active
 * side-chats. A non-empty list refuses the switch (409). Teardown then closes
 * live ACP sessions, clears transient singletons, closes the SQLite handle,
 * persists the new activeId, retargets config's active profile dir (bumping
 * the profile epoch), reopens SQLite, re-syncs the custom provider, and emits
 * `"profile-changed"` over SSE so open tabs reload cleanly.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
	DATA_ROOT,
	bumpProfileEpoch,
	getActiveDataDir,
	getProfileEpoch,
	setActiveProfileDir,
} from "../../config.ts";
import { emit } from "../core/events.ts";
import {
	ARCHIVED_PROFILES_DIR_NAME,
	DEFAULT_PROFILE_ID,
	DEFAULT_PROFILE_NAME,
	PROFILES_DIR_NAME,
	PROFILES_REGISTRY_FILE,
	sanitizeSettingsForProfileCopy,
	slugifyProfileName,
	validateProfileName,
	type ArchivedProfileRecord,
	type CreateProfileMode,
	type ProfileRecord,
	type ProfileRegistryFile,
	type ProfileSummary,
	type PublicProfile,
} from "../core/profiles.ts";
import { activeJobAbortCount, clearAllJobAborts, isJobLive } from "../agent/subagents/aborts.ts";
import { clearAllExtractionErrors, hasActiveExtractions } from "../agent/subagents/extraction.ts";
import { closeAllLiveAcpSessions } from "../agent/antigravity/acp-agent.ts";
import { writeFileAtomicSync } from "../store/atomic-write.ts";
import { closeDb, getDb, openDatabase } from "../store/sqlite/db.ts";
import { KV_KEYS } from "../store/sqlite/kv.ts";
import { activeSideChatCount } from "../features/side-chats/routes.ts";
import { clearAllChatDeletionReservations } from "./chat-deletion-reservation.ts";
import { activeCompactionCount } from "./compaction.ts";
import { syncCustomProvider } from "./custom-provider.ts";
import { clearAllParkedDismissals } from "./dismissal-park.ts";
import { hasActiveWakeWork, resetWakePipeline } from "./jobs.ts";
import { activeLivenessTurnCount, resetTurnLiveness } from "./turn-liveness.ts";
import { activeTurnCount, clearAllTurnFailures } from "./turn-runs.ts";

export type { ArchivedProfileRecord, CreateProfileMode, ProfileRecord, ProfileRegistryFile, ProfileSummary, PublicProfile };

export interface CreateProfileInput {
	name: string;
	mode?: CreateProfileMode;
	sourceId?: string;
}

export type SwitchResult =
	| { ok: true; activeId: string; epoch: number }
	| { ok: false; busy: true; busyReasons: string[]; error: string }
	| { ok: false; error: string; notFound: true };

/** HTTP-shaped refusal: routes map `status` straight onto the response. */
export class ProfileError extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.name = "ProfileError";
		this.status = status;
	}
}

/** Busy-guard refusal (HTTP 409) carrying human-readable reasons. */
export class ProfileBusyError extends ProfileError {
	readonly busyReasons: string[];
	constructor(busyReasons: string[]) {
		super(
			409,
			`Finish or stop active work before continuing (${busyReasons.join("; ")}).`,
		);
		this.name = "ProfileBusyError";
		this.busyReasons = busyReasons;
	}
}

const DEFAULT_PROFILE: ProfileRecord = { id: DEFAULT_PROFILE_ID, name: DEFAULT_PROFILE_NAME, createdAt: 0 };
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const ARCHIVE_META_FILE = ".profile-meta.json";

function registryFile(): string {
	return path.join(/* turbopackIgnore: true */ DATA_ROOT, PROFILES_REGISTRY_FILE);
}

function profilesRoot(): string {
	return path.join(/* turbopackIgnore: true */ DATA_ROOT, PROFILES_DIR_NAME);
}

function archivedRoot(): string {
	return path.join(/* turbopackIgnore: true */ profilesRoot(), ARCHIVED_PROFILES_DIR_NAME);
}

/** The directory holding profile `<id>`'s DB + attachments. */
export function profileDir(id: string): string {
	return id === DEFAULT_PROFILE_ID
		? DATA_ROOT
		: path.join(/* turbopackIgnore: true */ profilesRoot(), id);
}

function dbPathFor(dir: string): string {
	return path.join(/* turbopackIgnore: true */ dir, "learnharness.db");
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function prettifyId(id: string): string {
	return id.split("-").map((part) => (part ? part[0]!.toUpperCase() + part.slice(1) : part)).join(" ");
}

function parseTimestamp(value: unknown, fallback = 0): number {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string") {
		const parsed = Date.parse(value);
		if (Number.isFinite(parsed)) return parsed;
	}
	return fallback;
}

function isValidRecord(v: unknown): v is ProfileRecord {
	if (!isRecord(v)) return false;
	return (
		typeof v.id === "string" &&
		SLUG_RE.test(v.id) &&
		v.id !== ARCHIVED_PROFILES_DIR_NAME &&
		typeof v.name === "string" &&
		v.name.trim().length > 0 &&
		typeof v.createdAt === "number" &&
		Number.isFinite(v.createdAt)
	);
}

function normalizeRegistry(parsed: unknown): ProfileRegistryFile | null {
	if (!isRecord(parsed) || !Array.isArray(parsed.profiles)) return null;
	if (parsed.version !== undefined && parsed.version !== 1) return null;
	const seen = new Set<string>();
	const profiles: ProfileRecord[] = [];
	for (const entry of parsed.profiles) {
		if (!isValidRecord(entry)) continue;
		if (seen.has(entry.id)) continue;
		seen.add(entry.id);
		profiles.push({ id: entry.id, name: entry.name.trim(), createdAt: entry.createdAt });
	}
	if (!seen.has(DEFAULT_PROFILE_ID)) profiles.unshift({ ...DEFAULT_PROFILE });
	const activeId =
		typeof parsed.activeId === "string" && profiles.some((p) => p.id === parsed.activeId)
			? parsed.activeId
			: DEFAULT_PROFILE_ID;
	return { version: 1, activeId, profiles };
}

function scanRecoverableProfiles(): ProfileRecord[] {
	const recovered: ProfileRecord[] = [];
	const root = profilesRoot();
	let names: string[];
	try {
		names = fs.readdirSync(/* turbopackIgnore: true */ root).sort();
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return recovered;
		throw error;
	}
	for (const name of names) {
		if (name === ARCHIVED_PROFILES_DIR_NAME || !SLUG_RE.test(name) || name === DEFAULT_PROFILE_ID) continue;
		const dir = path.join(/* turbopackIgnore: true */ root, name);
		let stat: fs.Stats;
		try {
			stat = fs.lstatSync(/* turbopackIgnore: true */ dir);
		} catch {
			continue;
		}
		if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
		recovered.push({
			id: name,
			name: prettifyId(name),
			createdAt: Math.floor(stat.mtimeMs),
		});
	}
	return recovered;
}

function persistRegistry(next: ProfileRegistryFile): void {
	const file = registryFile();
	fs.mkdirSync(path.dirname(file), { recursive: true });
	writeFileAtomicSync(file, `${JSON.stringify({ version: 1, activeId: next.activeId, profiles: next.profiles }, null, "\t")}\n`);
}

function healRegistry(persistIfEmpty: boolean): ProfileRegistryFile {
	const recovered = scanRecoverableProfiles();
	const next: ProfileRegistryFile = {
		version: 1,
		activeId: DEFAULT_PROFILE_ID,
		profiles: [{ ...DEFAULT_PROFILE }, ...recovered],
	};
	if (persistIfEmpty || recovered.length > 0) persistRegistry(next);
	return next;
}

/** Load + validate `profiles.json`; missing files with no extra directories
 *  stay default-only without touching disk; corrupt files or orphaned profile
 *  directories self-heal and persist atomically. */
function loadRegistry(): ProfileRegistryFile {
	let raw: string;
	try {
		raw = fs.readFileSync(registryFile(), "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return healRegistry(false);
		return healRegistry(true);
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return healRegistry(true);
	}
	const normalized = normalizeRegistry(parsed);
	if (!normalized) return healRegistry(true);
	return normalized;
}

/**
 * Boot: load the registry and point the active profile dir at the active
 * profile. Call before the first `getDb()` (`createHonoApp` does). Safe to
 * re-call: it simply reloads from disk.
 */
export function initProfiles(): void {
	const registry = loadRegistry();
	setActiveProfileDir(profileDir(registry.activeId));
}

export function activeProfileId(): string {
	return loadRegistry().activeId;
}

function readDbCounts(dir: string, isActive: boolean): { sessionCount: number; nodeCount: number } {
	const dbFile = dbPathFor(dir);
	if (isActive) {
		try {
			const db = getDb();
			const sessionCount = Number((db.prepare("SELECT COUNT(*) AS n FROM chats").get() as { n?: number } | undefined)?.n ?? 0);
			const nodeCount = Number((db.prepare("SELECT COUNT(*) AS n FROM graph_nodes").get() as { n?: number } | undefined)?.n ?? 0);
			return { sessionCount, nodeCount };
		} catch {
			return { sessionCount: 0, nodeCount: 0 };
		}
	}
	if (!fs.existsSync(dbFile)) return { sessionCount: 0, nodeCount: 0 };
	let db: DatabaseSync | undefined;
	try {
		db = new DatabaseSync(dbFile, { readOnly: true });
		const sessionCount = Number((db.prepare("SELECT COUNT(*) AS n FROM chats").get() as { n?: number } | undefined)?.n ?? 0);
		const nodeCount = Number((db.prepare("SELECT COUNT(*) AS n FROM graph_nodes").get() as { n?: number } | undefined)?.n ?? 0);
		return { sessionCount, nodeCount };
	} catch {
		return { sessionCount: 0, nodeCount: 0 };
	} finally {
		try { db?.close(); } catch { /* ignore */ }
	}
}

function summarize(p: ProfileRecord, activeId: string): ProfileSummary {
	const active = p.id === activeId;
	const { sessionCount, nodeCount } = readDbCounts(profileDir(p.id), active);
	return {
		id: p.id,
		name: p.name,
		createdAt: p.createdAt,
		isDefault: p.id === DEFAULT_PROFILE_ID,
		active,
		sessionCount,
		nodeCount,
	};
}

function deriveIdFromArchiveId(archiveId: string): string {
	return archiveId.replace(/-\d{4}-\d{2}-\d{2}T[\d.-]+$/, "").replace(/-\d+$/, "") || archiveId;
}

function listArchived(): ArchivedProfileRecord[] {
	const root = archivedRoot();
	let names: string[];
	try {
		names = fs.readdirSync(/* turbopackIgnore: true */ root).sort();
	} catch {
		return [];
	}
	const archived: ArchivedProfileRecord[] = [];
	for (const name of names) {
		const dir = path.join(/* turbopackIgnore: true */ root, name);
		let stat: fs.Stats;
		try {
			stat = fs.lstatSync(/* turbopackIgnore: true */ dir);
		} catch {
			continue;
		}
		if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
		let meta: Record<string, unknown> = {};
		try {
			const parsed: unknown = JSON.parse(fs.readFileSync(path.join(/* turbopackIgnore: true */ dir, ARCHIVE_META_FILE), "utf8"));
			if (isRecord(parsed)) meta = parsed;
		} catch {
			/* fall back to directory name */
		}
		const id = typeof meta.id === "string" ? meta.id : deriveIdFromArchiveId(name);
		archived.push({
			archiveId: typeof meta.archiveId === "string" ? meta.archiveId : name,
			id,
			name: typeof meta.name === "string" ? meta.name : prettifyId(id),
			archivedAt: typeof meta.archivedAt === "string" ? meta.archivedAt : stat.mtime.toISOString(),
			createdAt: parseTimestamp(meta.createdAt, Math.floor(stat.mtimeMs)),
		});
	}
	return archived.sort((a, b) => b.archivedAt.localeCompare(a.archivedAt));
}

export function listProfiles(): {
	activeId: string;
	epoch: number;
	profiles: ProfileSummary[];
	archived: ArchivedProfileRecord[];
} {
	const registry = loadRegistry();
	return {
		activeId: registry.activeId,
		epoch: getProfileEpoch(),
		profiles: registry.profiles.map((p) => summarize(p, registry.activeId)),
		archived: listArchived(),
	};
}

function validateName(name: unknown): string {
	const result = validateProfileName(name);
	if (!result.ok) throw new ProfileError(400, result.error);
	return result.name;
}

function assertNameAvailable(registry: ProfileRegistryFile, clean: string, excludeId?: string): void {
	const wanted = clean.toLowerCase();
	if (registry.profiles.some((p) => p.id !== excludeId && p.name.toLowerCase() === wanted)) {
		throw new ProfileError(409, "A profile with that name already exists.");
	}
}

function sanitizeSettingsPayload(payloadJson: string): string {
	try {
		const parsed: unknown = JSON.parse(payloadJson);
		if (!isRecord(parsed)) return payloadJson;
		return JSON.stringify(sanitizeSettingsForProfileCopy(parsed));
	} catch {
		return payloadJson;
	}
}

function sanitizeCopiedDb(targetDb: DatabaseSync, markTransientJobsError: boolean): void {
	const settingsRows = targetDb
		.prepare("SELECT key, payload_json, updated_at FROM kv_documents WHERE key IN (?, ?)")
		.all(KV_KEYS.userSettings, "settings") as { key: string; payload_json: string; updated_at: string }[];
	const updateKv = targetDb.prepare("UPDATE kv_documents SET payload_json = ? WHERE key = ?");
	for (const row of settingsRows) {
		updateKv.run(sanitizeSettingsPayload(row.payload_json), row.key);
	}
	if (!markTransientJobsError) return;
	const nowIso = new Date().toISOString();
	const activeJobs = targetDb
		.prepare("SELECT id, payload_json FROM jobs WHERE status IN ('running', 'queued')")
		.all() as { id: string; payload_json: string }[];
	const updateJob = targetDb.prepare(
		"UPDATE jobs SET status = 'error', error_text = ?, payload_json = ?, updated_at = ? WHERE id = ?",
	);
	for (const row of activeJobs) {
		let nextPayload = row.payload_json;
		try {
			const parsed: unknown = JSON.parse(row.payload_json);
			if (isRecord(parsed)) {
				nextPayload = JSON.stringify({ ...parsed, status: "error", error: "Interrupted by profile clone" });
			}
		} catch {
			/* keep original payload */
		}
		updateJob.run("Interrupted by profile clone", nextPayload, nowIso, row.id);
	}
}

function withSourceDb<T>(sourceId: string, activeId: string, fn: (db: DatabaseSync) => T): T {
	if (sourceId === activeId) return fn(getDb());
	const sourceDbPath = dbPathFor(profileDir(sourceId));
	const db = openDatabase(sourceDbPath);
	try {
		return fn(db);
	} finally {
		db.close();
	}
}

/** Copy sanitized settings (kv) + themes rows from the source profile's DB into a fresh one. */
function copySettingsAndThemes(sourceId: string, activeId: string, targetDir: string): void {
	const { settingsRows, themeRows } = withSourceDb(sourceId, activeId, (source) => ({
		settingsRows: source
			.prepare("SELECT key, payload_json, updated_at FROM kv_documents WHERE key IN (?, ?)")
			.all(KV_KEYS.userSettings, "settings") as { key: string; payload_json: string; updated_at: string }[],
		themeRows: source
			.prepare("SELECT id, payload_json, updated_at FROM themes")
			.all() as { id: string; payload_json: string; updated_at: string }[],
	}));

	const next = openDatabase(dbPathFor(targetDir));
	try {
		const insKv = next.prepare(
			"INSERT INTO kv_documents (key, payload_json, updated_at) VALUES (?, ?, ?) " +
				"ON CONFLICT(key) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at",
		);
		for (const row of settingsRows) {
			insKv.run(row.key, sanitizeSettingsPayload(row.payload_json), row.updated_at);
		}
		const insTheme = next.prepare(
			"INSERT INTO themes (id, payload_json, updated_at) VALUES (?, ?, ?) " +
				"ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at",
		);
		for (const row of themeRows) {
			insTheme.run(row.id, row.payload_json, row.updated_at);
		}
	} finally {
		next.close();
	}
}

/** Snapshot the source profile's SQLite DB + attachments directory, then
 *  sanitize copied settings and settle any transient running/queued jobs. */
function cloneProfileData(sourceId: string, activeId: string, targetDir: string): void {
	const targetDbPath = dbPathFor(targetDir);
	const sourceDir = profileDir(sourceId);
	const escapedTarget = targetDbPath.replace(/'/g, "''");
	withSourceDb(sourceId, activeId, (source) => {
		source.exec(`VACUUM INTO '${escapedTarget}'`);
	});
	const next = openDatabase(targetDbPath);
	try {
		sanitizeCopiedDb(next, true);
	} finally {
		next.close();
	}
	const srcAttachments = path.join(/* turbopackIgnore: true */ sourceDir, "attachments");
	if (fs.existsSync(srcAttachments)) {
		fs.cpSync(/* turbopackIgnore: true */ srcAttachments, path.join(/* turbopackIgnore: true */ targetDir, "attachments"), {
			recursive: true,
		});
	}
}

export function createProfile(input: string | CreateProfileInput): ProfileSummary {
	const opts: CreateProfileInput = typeof input === "string" ? { name: input } : input;
	const clean = validateName(opts?.name);
	const mode: CreateProfileMode = opts?.mode ?? "copy-settings";
	if (mode !== "fresh" && mode !== "copy-settings" && mode !== "clone") {
		throw new ProfileError(400, 'Profile mode must be "fresh", "copy-settings", or "clone".');
	}
	const registry = loadRegistry();
	assertNameAvailable(registry, clean);

	const sourceId = opts?.sourceId ?? registry.activeId;
	if (mode !== "fresh" && !registry.profiles.some((p) => p.id === sourceId)) {
		throw new ProfileError(404, "Source profile not found.");
	}

	const takenIds = new Set(registry.profiles.map((p) => p.id));
	let id = slugifyProfileName(clean, takenIds);
	while (fs.existsSync(profileDir(id))) {
		takenIds.add(id);
		id = slugifyProfileName(clean, takenIds);
	}

	const dir = profileDir(id);
	fs.mkdirSync(dir, { recursive: true });
	try {
		if (mode === "fresh") {
			const next = openDatabase(dbPathFor(dir));
			next.close();
		} else if (mode === "copy-settings") {
			copySettingsAndThemes(sourceId, registry.activeId, dir);
		} else {
			cloneProfileData(sourceId, registry.activeId, dir);
		}
	} catch (err) {
		fs.rmSync(dir, { recursive: true, force: true });
		throw err;
	}
	const record: ProfileRecord = { id, name: clean, createdAt: Date.now() };
	const next: ProfileRegistryFile = { version: 1, activeId: registry.activeId, profiles: [...registry.profiles, record] };
	persistRegistry(next);
	return summarize(record, next.activeId);
}

export function renameProfile(id: string, name: string): ProfileSummary {
	const clean = validateName(name);
	const registry = loadRegistry();
	const record = registry.profiles.find((p) => p.id === id);
	if (!record) throw new ProfileError(404, "Profile not found.");
	assertNameAvailable(registry, clean, id);
	record.name = clean;
	persistRegistry(registry);
	return summarize(record, registry.activeId);
}

// ─── busy-guard ─────────────────────────────────────────────────────────────

function hasLiveRunningJobRow(): boolean {
	try {
		const rows = getDb()
			.prepare("SELECT id, payload_json FROM jobs WHERE status = 'running'")
			.all() as { id: string; payload_json: string }[];
		return rows.some((row) => {
			try {
				const job = JSON.parse(row.payload_json) as { status?: string };
				return job.status === "running" && isJobLive(row.id);
			} catch {
				return isJobLive(row.id);
			}
		});
	} catch {
		return false;
	}
}

/** Global mutex flag preventing concurrent async profile switches / archives. */
const SWITCH_LOCK_KEY = "__lhProfileSwitchInFlight" as const;

function switchLockHost(): { [SWITCH_LOCK_KEY]?: boolean } {
	return globalThis as typeof globalThis & { [SWITCH_LOCK_KEY]?: boolean };
}

function isSwitchInFlight(): boolean {
	return switchLockHost()[SWITCH_LOCK_KEY] === true;
}

/** Reject symlinked `profiles/` or `profiles/_archived/` parent directories. */
function assertRealDirectory(dir: string, label: string, allowMissing = false): void {
	let stat: fs.Stats;
	try {
		stat = fs.lstatSync(/* turbopackIgnore: true */ dir);
	} catch (error) {
		if (allowMissing && (error as NodeJS.ErrnoException).code === "ENOENT") return;
		throw new ProfileError(400, `Invalid ${label} directory.`);
	}
	if (!stat.isDirectory() || stat.isSymbolicLink()) {
		throw new ProfileError(400, `Invalid ${label} directory.`);
	}
}

/** Human-readable reasons why switching or archiving must wait. Empty = quiescent. */
export function getBusyReasons(): string[] {
	const reasons: string[] = [];
	if (isSwitchInFlight()) reasons.push("A profile switch is already in progress");
	if (activeTurnCount() > 0 || activeLivenessTurnCount() > 0) reasons.push("A conversation turn is running");
	if (hasActiveWakeWork() || activeJobAbortCount() > 0 || hasLiveRunningJobRow()) reasons.push("A background job is running");
	if (hasActiveExtractions()) reasons.push("An extraction is running");
	if (activeCompactionCount() > 0) reasons.push("A compaction is running");
	if (activeSideChatCount() > 0) reasons.push("A side conversation is running");
	return reasons;
}

function assertNotBusy(): void {
	const reasons = getBusyReasons();
	if (reasons.length > 0) throw new ProfileBusyError(reasons);
}

// ─── archive / restore / permanent delete ───────────────────────────────────

/** Strict single-segment resolution under `profiles/_archived/`. */
function archivedDirFor(archiveId: string): string {
	if (
		typeof archiveId !== "string" || !archiveId || archiveId === "." || archiveId === ".." ||
		path.basename(archiveId) !== archiveId || /[/\\\u0000]/.test(archiveId)
	) {
		throw new ProfileError(400, "Invalid archived profile id.");
	}
	const root = path.resolve(/* turbopackIgnore: true */ archivedRoot());
	const candidate = path.resolve(/* turbopackIgnore: true */ root, archiveId);
	if (path.dirname(candidate) !== root) throw new ProfileError(400, "Invalid archived profile id.");
	return candidate;
}

function archiveTimestamp(): string {
	return new Date().toISOString().replace(/[:.]/g, "-");
}

export function archiveProfile(id: string): ArchivedProfileRecord {
	if (id === DEFAULT_PROFILE_ID) throw new ProfileError(400, "The default profile cannot be archived.");
	const registry = loadRegistry();
	const record = registry.profiles.find((p) => p.id === id);
	if (!record) throw new ProfileError(404, "Profile not found.");
	if (registry.activeId === id) {
		throw new ProfileError(409, "Cannot archive the active profile. Switch to another profile first.");
	}
	assertNotBusy();

	const archivedAt = new Date().toISOString();
	const ts = archiveTimestamp();
	let archiveId = `${id}-${ts}`;
	assertRealDirectory(profilesRoot(), "profiles", true);
	assertRealDirectory(archivedRoot(), "archived profiles", true);
	for (let n = 2; fs.existsSync(archivedDirFor(archiveId)); n++) archiveId = `${id}-${ts}-${n}`;
	const archived: ArchivedProfileRecord = {
		archiveId,
		id: record.id,
		name: record.name,
		archivedAt,
		createdAt: record.createdAt,
	};

	// Persist registry BEFORE moving the folder so a crash leaves a healable
	// directory rather than a registry row pointing at a missing folder.
	persistRegistry({
		version: 1,
		activeId: registry.activeId,
		profiles: registry.profiles.filter((p) => p.id !== id),
	});

	const sourceDir = profileDir(id);
	const targetDir = archivedDirFor(archiveId);
	fs.mkdirSync(archivedRoot(), { recursive: true });
	if (fs.existsSync(sourceDir)) {
		writeFileAtomicSync(path.join(/* turbopackIgnore: true */ sourceDir, ARCHIVE_META_FILE), `${JSON.stringify(archived, null, "\t")}\n`);
		fs.renameSync(sourceDir, targetDir);
	} else {
		fs.mkdirSync(targetDir, { recursive: true });
		writeFileAtomicSync(path.join(/* turbopackIgnore: true */ targetDir, ARCHIVE_META_FILE), `${JSON.stringify(archived, null, "\t")}\n`);
	}
	return archived;
}

export function restoreProfile(archiveId: string): ProfileSummary {
	assertRealDirectory(profilesRoot(), "profiles", true);
	assertRealDirectory(archivedRoot(), "archived profiles", true);
	const sourceDir = archivedDirFor(archiveId);
	let stat: fs.Stats;
	try {
		stat = fs.lstatSync(/* turbopackIgnore: true */ sourceDir);
	} catch {
		throw new ProfileError(404, "Archived profile not found.");
	}
	if (!stat.isDirectory() || stat.isSymbolicLink()) throw new ProfileError(404, "Archived profile not found.");

	let meta: Record<string, unknown> = {};
	try {
		const parsed: unknown = JSON.parse(fs.readFileSync(path.join(/* turbopackIgnore: true */ sourceDir, ARCHIVE_META_FILE), "utf8"));
		if (isRecord(parsed)) meta = parsed;
	} catch {
		/* derive from directory name */
	}
	const id = typeof meta.id === "string" ? meta.id : deriveIdFromArchiveId(path.basename(sourceDir));
	if (id === DEFAULT_PROFILE_ID || id === ARCHIVED_PROFILES_DIR_NAME || !SLUG_RE.test(id)) {
		throw new ProfileError(400, "This archived profile cannot be restored under its original id.");
	}
	const registry = loadRegistry();
	if (registry.profiles.some((p) => p.id === id)) {
		throw new ProfileError(409, `A profile with id "${id}" already exists.`);
	}
	const targetDir = profileDir(id);
	if (fs.existsSync(targetDir)) {
		throw new ProfileError(409, `The profile folder for "${id}" already exists.`);
	}

	fs.mkdirSync(profilesRoot(), { recursive: true });
	fs.renameSync(sourceDir, targetDir);
	try { fs.rmSync(path.join(/* turbopackIgnore: true */ targetDir, ARCHIVE_META_FILE), { force: true }); } catch { /* ignore */ }

	const record: ProfileRecord = {
		id,
		name: typeof meta.name === "string" && meta.name.trim() ? meta.name.trim() : prettifyId(id),
		createdAt: parseTimestamp(meta.createdAt, parseTimestamp(meta.archivedAt, Date.now())),
	};
	const next: ProfileRegistryFile = { version: 1, activeId: registry.activeId, profiles: [...registry.profiles, record] };
	persistRegistry(next);
	return summarize(record, next.activeId);
}

export function permanentlyDeleteArchivedProfile(archiveId: string): { archiveId: string } {
	assertRealDirectory(profilesRoot(), "profiles", true);
	assertRealDirectory(archivedRoot(), "archived profiles", true);
	const dir = archivedDirFor(archiveId);
	let stat: fs.Stats;
	try {
		stat = fs.lstatSync(/* turbopackIgnore: true */ dir);
	} catch {
		throw new ProfileError(404, "Archived profile not found.");
	}
	if (!stat.isDirectory() || stat.isSymbolicLink()) throw new ProfileError(400, "Invalid archived profile id.");
	fs.rmSync(dir, { recursive: true, force: true });
	return { archiveId };
}

/** Switch the active profile in-process after verifying quiescence. */
export async function switchProfile(id: string): Promise<SwitchResult> {
	if (isSwitchInFlight()) {
		const busyReasons = ["A profile switch is already in progress"];
		return {
			ok: false,
			busy: true,
			busyReasons,
			error: "Finish or stop active work before switching profiles (A profile switch is already in progress).",
		};
	}

	const registry = loadRegistry();
	const record = registry.profiles.find((p) => p.id === id);
	if (!record) return { ok: false, error: "Profile not found.", notFound: true };

	const busyReasons = getBusyReasons();
	if (busyReasons.length > 0) {
		return {
			ok: false,
			busy: true,
			busyReasons,
			error: `Finish or stop active work before switching profiles (${busyReasons.join("; ")}).`,
		};
	}

	if (id === registry.activeId) {
		if (getActiveDataDir() !== profileDir(id)) {
			closeDb();
			setActiveProfileDir(profileDir(id));
			getDb();
		}
		return { ok: true, activeId: id, epoch: getProfileEpoch() };
	}

	const lock = switchLockHost();
	lock[SWITCH_LOCK_KEY] = true;
	try {
		await closeAllLiveAcpSessions();
		resetWakePipeline();
		clearAllJobAborts();
		clearAllTurnFailures();
		resetTurnLiveness();
		clearAllExtractionErrors();
		clearAllParkedDismissals();
		clearAllChatDeletionReservations();
		closeDb();

		persistRegistry({ version: 1, activeId: id, profiles: registry.profiles });
		setActiveProfileDir(profileDir(id));
		const epoch = bumpProfileEpoch();
		getDb();
		syncCustomProvider();
		emit("profile-changed", { profileId: record.id, profileName: record.name, epoch });
		return { ok: true, activeId: id, epoch };
	} finally {
		delete lock[SWITCH_LOCK_KEY];
	}
}
