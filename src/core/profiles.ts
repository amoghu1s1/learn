/**
 * Profile vocabulary: pure types and helpers for named, switchable data
 * profiles. A profile is one SQLite database + attachments directory under
 * DATA_ROOT (`config.ts getActiveDataDir()`). The built-in "default" profile
 * IS DATA_ROOT itself, so existing installs need zero migration.
 *
 * `auth.json` stays globally shared across all profiles in Learn.
 *
 * Browser-safe: pure logic + types only, no node imports.
 */

import { parseFileAccessSettings } from "./file-access.ts";

/** How a new profile starts:
 *  - "fresh": empty database
 *  - "copy-settings": source profile's sanitized settings + themes
 *  - "clone": full database snapshot + attachments, with sanitized settings */
export type CreateProfileMode = "fresh" | "copy-settings" | "clone";

export interface ProfileRecord {
	id: string;
	name: string;
	createdAt: number;
}

export interface ArchivedProfileRecord {
	archiveId: string;
	id: string;
	name: string;
	archivedAt: string;
	createdAt?: number;
}

export interface ProfileRegistryFile {
	version?: 1;
	activeId: string;
	profiles: ProfileRecord[];
}

export interface ProfileSummary extends ProfileRecord {
	isDefault: boolean;
	active: boolean;
	sessionCount?: number;
	nodeCount?: number;
}

/** Compatibility alias for consumers using the earlier PublicProfile name. */
export type PublicProfile = ProfileSummary;

export const DEFAULT_PROFILE_ID = "default";
export const DEFAULT_PROFILE_NAME = "Default";
export const PROFILES_DIR_NAME = "profiles";
export const ARCHIVED_PROFILES_DIR_NAME = "_archived";
export const PROFILES_REGISTRY_FILE = "profiles.json";

export type ProfileNameValidation =
	| { ok: true; name: string }
	| { ok: false; error: string };

/** Display-name rules (the id is slugified separately): trimmed, 1–40
 *  characters, no path separators, no "..", no control characters. */
export function validateProfileName(name: unknown): ProfileNameValidation {
	if (typeof name !== "string") return { ok: false, error: "Profile name is required." };
	const trimmed = name.trim();
	if (!trimmed) return { ok: false, error: "Profile name must not be empty." };
	if (trimmed.length > 40) return { ok: false, error: "Profile name must be at most 40 characters." };
	if (/[/\\]/.test(trimmed) || trimmed.includes("..") || /[\u0000-\u001f\u007f]/.test(trimmed)) {
		return { ok: false, error: "Profile name must not contain '/', '\\', '..', or control characters." };
	}
	return { ok: true, name: trimmed };
}

const RESERVED_PROFILE_IDS = new Set<string>([DEFAULT_PROFILE_ID, ARCHIVED_PROFILES_DIR_NAME]);

/** Directory-safe profile id for a display name: NFKD-folded, lowercased
 *  `a-z0-9-`, at most 32 chars, with `-2`/`-3`/… suffixes on collision
 *  (including reserved ids). Emoji-only names fall back to "profile". */
export function slugifyProfileName(name: string, existingIds: Iterable<string> = []): string {
	const taken = new Set<string>(RESERVED_PROFILE_IDS);
	for (const id of existingIds) taken.add(String(id).toLowerCase());
	let slug = typeof name === "string"
		? name
			.normalize("NFKD")
			.replace(/[\u0300-\u036f]/g, "")
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 32)
			.replace(/-+$/, "")
		: "";
	if (!slug) slug = "profile";
	let candidate = slug;
	for (let n = 2; taken.has(candidate); n++) {
		const suffix = `-${n}`;
		candidate = `${slug.slice(0, 32 - suffix.length).replace(/-+$/, "")}${suffix}`;
	}
	return candidate;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Sanitize a settings record before copying it into a new profile
 * (`copy-settings` or `clone`):
 *  - `agent.fileAccess` folder grants are cleared (`folders: []`) so a new
 *    profile never silently inherits host folder trust. The `restricted`
 *    flag is preserved (malformed policy fails closed to restricted).
 *  - `customProvider` endpoint config and credential binding stay intact
 *    because `auth.json` is globally shared across all profiles in Learn.
 *  - Stray auth-store keys are removed defensively if ever present.
 *
 * The input object is not mutated.
 */
export function sanitizeSettingsForProfileCopy(raw: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = { ...raw };
	delete out["__learnharness_custom_provider_binding"];
	delete out["LH_CUSTOM_STT_AUTH"];
	if (isRecord(raw.agent)) {
		const agent: Record<string, unknown> = { ...raw.agent };
		if (Object.hasOwn(agent, "fileAccess")) {
			const parsed = parseFileAccessSettings(agent.fileAccess);
			agent.fileAccess = { restricted: parsed.ok ? parsed.settings.restricted : true, folders: [] };
		}
		out.agent = agent;
	}
	return out;
}
