/**
 * Profile-scoped localStorage: `learn:<profileId>:<key>` for per-profile UI
 * state, keyed by the active profile pointer `learn:active-profile`.
 * The "default" profile falls back to the legacy unprefixed keys on read,
 * so existing users keep every pref on upgrade. All access is safe when
 * storage is missing, denied, or throwing (SSR / private mode).
 */

const ACTIVE_PROFILE_KEY = "learn:active-profile";
const DEFAULT_PROFILE_ID = "default";

function storage(): Storage | null {
	try {
		return globalThis.localStorage ?? null;
	} catch {
		return null;
	}
}

export function getActiveProfileId(): string {
	try {
		const id = storage()?.getItem(ACTIVE_PROFILE_KEY);
		return id?.trim() ? id : DEFAULT_PROFILE_ID;
	} catch {
		return DEFAULT_PROFILE_ID;
	}
}

export function setActiveProfileId(id: string): void {
	if (!id?.trim()) return;
	try {
		storage()?.setItem(ACTIVE_PROFILE_KEY, id);
	} catch {
		/* storage denied — callers still work, persistence is best-effort */
	}
}

export function profileStorageKey(key: string, profileId?: string): string {
	return `learn:${profileId?.trim() ? profileId : getActiveProfileId()}:${key}`;
}

export function profileStorageGet(key: string): string | null {
	const id = getActiveProfileId();
	const store = storage();
	if (!store) return null;
	try {
		const value = store.getItem(profileStorageKey(key, id));
		if (value !== null) return value;
		// Legacy fallback, "default" only: pre-profiles keys are that profile's.
		return id === DEFAULT_PROFILE_ID ? store.getItem(key) : null;
	} catch {
		return null;
	}
}

export function profileStorageSet(key: string, value: string): void {
	try {
		storage()?.setItem(profileStorageKey(key), value);
	} catch {
		/* quota / privacy mode — in-memory state still applies for the visit */
	}
}

export function profileStorageRemove(key: string): void {
	const store = storage();
	if (!store) return;
	try {
		store.removeItem(profileStorageKey(key));
		// Default reads fall back to the legacy key — clear it too, or the
		// removed value would resurrect on the next read.
		if (getActiveProfileId() === DEFAULT_PROFILE_ID) store.removeItem(key);
	} catch {
		/* ignore */
	}
}

/**
 * Copy the active profile's value for `key` onto the legacy unprefixed key
 * (or clear it when the profile has none). For pre-React boot readers that
 * only know the legacy key (index.html's theme cache) — callers sync it
 * whenever the active profile or the value changes, so a profile switch
 * never boots with the previous profile's cached value.
 */
export function mirrorActiveProfileKeyToLegacy(key: string): void {
	const store = storage();
	if (!store) return;
	try {
		const value = store.getItem(profileStorageKey(key));
		if (value === null) store.removeItem(key);
		else store.setItem(key, value);
	} catch {
		/* ignore */
	}
}
