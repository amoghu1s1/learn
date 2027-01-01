/**
 * In-App Profiles (Option A): a separate SQLite DB + attachments dir per
 * profile under the shared DATA_ROOT, `auth.json` shared across all of
 * them. The built-in "default" profile IS DATA_ROOT itself (zero
 * migration); every other profile <id> lives at DATA_ROOT/profiles/<id>.
 * Registry: DATA_ROOT/profiles.json { activeId, profiles[] }.
 *
 * Switching retargets config's active profile dir and swaps the SQLite
 * singleton (closeDb + getDb); every store is lazyPerDb over getDb(), so
 * chats/graph/settings/themes/etc. all follow automatically.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { DATA_ROOT, getActiveDataDir, setActiveProfileDir } from "../../config.ts";
import { extractionStatuses } from "../agent/subagents/extraction.ts";
import { isJobLive } from "../agent/subagents/aborts.ts";
import { closeDb, getDb, openDatabase } from "../store/sqlite/db.ts";
import { KV_KEYS } from "../store/sqlite/kv.ts";
import { syncCustomProvider } from "./custom-provider.ts";
import { activeTurnCount } from "./turn-runs.ts";

export interface ProfileRecord {
	id: string;
	name: string;
	createdAt: number;
}

export interface PublicProfile extends ProfileRecord {
	isDefault: boolean;
}

export interface ProfileRegistryFile {
	activeId: string;
	profiles: ProfileRecord[];
}

export type SwitchResult =
	| { ok: true; activeId: string }
	| { ok: false; busy: true; error: string }
	| { ok: false; error: string; notFound: true };

/** HTTP-shaped refusal: routes map `status` straight onto the response. */
export class ProfileError extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

const DEFAULT_PROFILE: ProfileRecord = { id: "default", name: "Default", createdAt: 0 };
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const BUSY_ERROR = "Finish or stop active turns/background jobs before switching profiles.";

function registryFile(): string {
	return path.join(/* turbopackIgnore: true */ DATA_ROOT, "profiles.json");
}

/** The directory holding profile <id>'s DB + attachments. */
export function profileDir(id: string): string {
	return id === "default"
		? DATA_ROOT
		: path.join(/* turbopackIgnore: true */ DATA_ROOT, "profiles", id);
}

function toPublic(p: ProfileRecord): PublicProfile {
	return { id: p.id, name: p.name, createdAt: p.createdAt, isDefault: p.id === "default" };
}

let registry: ProfileRegistryFile = { activeId: "default", profiles: [{ ...DEFAULT_PROFILE }] };

function isValidRecord(v: unknown): v is ProfileRecord {
	if (!v || typeof v !== "object") return false;
	const r = v as Record<string, unknown>;
	return (
		typeof r.id === "string" &&
		SLUG_RE.test(r.id) &&
		typeof r.name === "string" &&
		r.name.trim().length > 0 &&
		typeof r.createdAt === "number"
	);
}

/** Load + validate profiles.json; absent/corrupt falls back to default-only. */
function loadRegistry(): ProfileRegistryFile {
	try {
		const raw = fs.readFileSync(registryFile(), "utf8");
		const parsed = JSON.parse(raw) as Partial<ProfileRegistryFile>;
		const profiles = Array.isArray(parsed.profiles) ? parsed.profiles.filter(isValidRecord) : [];
		if (!profiles.some((p) => p.id === "default")) profiles.unshift({ ...DEFAULT_PROFILE });
		const activeId =
			typeof parsed.activeId === "string" && profiles.some((p) => p.id === parsed.activeId)
				? parsed.activeId
				: "default";
		return { activeId, profiles };
	} catch {
		return { activeId: "default", profiles: [{ ...DEFAULT_PROFILE }] };
	}
}

/** Atomic persist: write a sidecar then rename over profiles.json. */
function persistRegistry(): void {
	const file = registryFile();
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const tmp = `${file}.tmp-${process.pid}`;
	fs.writeFileSync(tmp, JSON.stringify(registry, null, 2));
	fs.renameSync(tmp, file);
}

/**
 * Boot: load the registry and point the active profile dir at the active
 * profile. Call before the first getDb() (createHonoApp does). Safe to
 * re-call: it simply reloads from disk.
 */
export function initProfiles(): void {
	registry = loadRegistry();
	setActiveProfileDir(profileDir(registry.activeId));
}

export function activeProfileId(): string {
	return registry.activeId;
}

export function listProfiles(): { activeId: string; profiles: PublicProfile[] } {
	return { activeId: registry.activeId, profiles: registry.profiles.map(toPublic) };
}

function validateName(name: unknown): string {
	if (typeof name !== "string") throw new ProfileError(400, "Profile name is required.");
	const trimmed = name.trim();
	if (!trimmed) throw new ProfileError(400, "Profile name must not be empty.");
	if (trimmed.length > 40) throw new ProfileError(400, "Profile name must be at most 40 characters.");
	if (trimmed.includes("/") || trimmed.includes("\\") || trimmed.includes("..")) {
		throw new ProfileError(400, "Profile name must not contain '/', '\\', or '..'.");
	}
	return trimmed;
}

function assertNameAvailable(clean: string, excludeId?: string): void {
	const wanted = clean.toLowerCase();
	if (registry.profiles.some((p) => p.id !== excludeId && p.name.toLowerCase() === wanted)) {
		throw new ProfileError(409, "A profile with that name already exists.");
	}
}

function slugify(name: string): string {
	const slug = name
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 32)
		.replace(/-+$/g, "");
	return slug || "profile";
}

function uniqueId(base: string): string {
	const taken = new Set(registry.profiles.map((p) => p.id));
	let id = base;
	for (let n = 2; taken.has(id); n++) {
		const suffix = `-${n}`;
		id = `${base.slice(0, 32 - suffix.length)}${suffix}`;
	}
	return id;
}

/** Copy settings (kv) + themes rows from the current profile's DB into a fresh one. */
function copySettingsAndThemes(targetDir: string): void {
	const current = getDb();
	const settingsRows = current
		.prepare("SELECT key, payload_json, updated_at FROM kv_documents WHERE key IN (?, ?)")
		.all(KV_KEYS.userSettings, "settings") as { key: string; payload_json: string; updated_at: string }[];
	const themeRows = current
		.prepare("SELECT id, payload_json, updated_at FROM themes")
		.all() as { id: string; payload_json: string; updated_at: string }[];

	const next = openDatabase(path.join(/* turbopackIgnore: true */ targetDir, "learnharness.db"));
	try {
		const insKv = next.prepare(
			"INSERT INTO kv_documents (key, payload_json, updated_at) VALUES (?, ?, ?) " +
				"ON CONFLICT(key) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at",
		);
		for (const row of settingsRows) insKv.run(row.key, row.payload_json, row.updated_at);
		const insTheme = next.prepare(
			"INSERT INTO themes (id, payload_json, updated_at) VALUES (?, ?, ?) " +
				"ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at",
		);
		for (const row of themeRows) insTheme.run(row.id, row.payload_json, row.updated_at);
	} finally {
		next.close();
	}
}

export function createProfile(name: string): PublicProfile {
	const clean = validateName(name);
	assertNameAvailable(clean);
	const id = uniqueId(slugify(clean));
	const dir = profileDir(id);
	fs.mkdirSync(dir, { recursive: true });
	try {
		copySettingsAndThemes(dir);
	} catch (err) {
		fs.rmSync(dir, { recursive: true, force: true });
		throw err;
	}
	const record: ProfileRecord = { id, name: clean, createdAt: Date.now() };
	registry.profiles.push(record);
	persistRegistry();
	return toPublic(record);
}

export function renameProfile(id: string, name: string): PublicProfile {
	const clean = validateName(name);
	const record = registry.profiles.find((p) => p.id === id);
	if (!record) throw new ProfileError(404, "Profile not found.");
	assertNameAvailable(clean, id);
	record.name = clean;
	persistRegistry();
	return toPublic(record);
}

export function deleteProfile(id: string): void {
	if (id === "default") throw new ProfileError(400, "The default profile cannot be deleted.");
	const idx = registry.profiles.findIndex((p) => p.id === id);
	if (idx < 0) throw new ProfileError(404, "Profile not found.");
	if (registry.activeId === id) {
		throw new ProfileError(409, "Cannot delete the active profile. Switch to another profile first.");
	}
	fs.rmSync(profileDir(id), { recursive: true, force: true });
	registry.profiles.splice(idx, 1);
	persistRegistry();
}

/** Live work that a DB swap would orphan: turns, extractions, running jobs. */
function isBusy(): boolean {
	if (activeTurnCount() > 0) return true;
	// Registry entries exist only while a run is live; honor a `running` flag if present.
	if (extractionStatuses().some((e) => (e as { running?: boolean }).running ?? true)) return true;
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
}

export function switchProfile(id: string): SwitchResult {
	if (!registry.profiles.some((p) => p.id === id)) {
		return { ok: false, error: "Profile not found.", notFound: true };
	}
	if (isBusy()) return { ok: false, busy: true, error: BUSY_ERROR };
	if (id === registry.activeId) {
		// Confirm the dir still points at this profile (e.g. after a reset).
		if (getActiveDataDir() !== profileDir(id)) {
			closeDb();
			setActiveProfileDir(profileDir(id));
			getDb();
		}
		return { ok: true, activeId: id };
	}
	closeDb();
	registry.activeId = id;
	persistRegistry();
	setActiveProfileDir(profileDir(id));
	getDb();
	syncCustomProvider();
	return { ok: true, activeId: id };
}
