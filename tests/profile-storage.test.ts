import assert from "node:assert/strict";
import { test } from "node:test";
import {
	getActiveProfileId,
	mirrorActiveProfileKeyToLegacy,
	profileStorageGet,
	profileStorageKey,
	profileStorageRemove,
	profileStorageSet,
	setActiveProfileId,
} from "../client/profile-storage";

function installStorage(initial: Record<string, string> = {}) {
	const map = new Map(Object.entries(initial));
	const localStorage = {
		getItem: (key: string) => map.get(key) ?? null,
		setItem: (key: string, value: string) => { map.set(key, value); },
		removeItem: (key: string) => { map.delete(key); },
	};
	Object.defineProperty(globalThis, "localStorage", { value: localStorage, configurable: true });
	return map;
}

test("active profile defaults to \"default\" and persists the pointer", () => {
	const map = installStorage();
	assert.equal(getActiveProfileId(), "default");
	setActiveProfileId("advaita");
	assert.equal(map.get("learn:active-profile"), "advaita");
	assert.equal(getActiveProfileId(), "advaita");
});

test("profile keys are isolated between \"default\" and \"advaita\"", () => {
	const map = installStorage();
	assert.equal(profileStorageKey("lh:sidebar-open"), "learn:default:lh:sidebar-open");
	assert.equal(profileStorageKey("lh:sidebar-open", "advaita"), "learn:advaita:lh:sidebar-open");

	profileStorageSet("lh:sidebar-open", "0");
	assert.equal(map.get("learn:default:lh:sidebar-open"), "0");

	setActiveProfileId("advaita");
	assert.equal(profileStorageGet("lh:sidebar-open"), null);
	profileStorageSet("lh:sidebar-open", "1");
	assert.equal(profileStorageGet("lh:sidebar-open"), "1");
	assert.equal(map.get("learn:default:lh:sidebar-open"), "0");

	setActiveProfileId("default");
	assert.equal(profileStorageGet("lh:sidebar-open"), "0");

	profileStorageRemove("lh:sidebar-open");
	assert.equal(profileStorageGet("lh:sidebar-open"), null);
	setActiveProfileId("advaita");
	assert.equal(profileStorageGet("lh:sidebar-open"), "1", "removing default's key leaves advaita's intact");
});

test("default falls back to the legacy unprefixed key; other profiles never do", () => {
	const map = installStorage({ "lh:sidebar-open": "0", "lh:theme-cache": "legacy" });
	// Absent pointer => "default": pre-profiles prefs survive the upgrade.
	assert.equal(profileStorageGet("lh:sidebar-open"), "0");

	// A profile-scoped write wins over the legacy value for "default".
	profileStorageSet("lh:sidebar-open", "1");
	assert.equal(profileStorageGet("lh:sidebar-open"), "1");
	assert.equal(map.get("lh:sidebar-open"), "0", "set writes only the scoped key");

	// Removing clears the legacy fallback too, so the value can't resurrect.
	profileStorageRemove("lh:sidebar-open");
	assert.equal(profileStorageGet("lh:sidebar-open"), null);

	setActiveProfileId("advaita");
	assert.equal(profileStorageGet("lh:theme-cache"), null, "no legacy leak into other profiles");
});

test("mirroring syncs the legacy key to the active profile (index.html theme boot)", () => {
	const map = installStorage({ "lh:theme-cache": "default-theme" });
	setActiveProfileId("advaita");
	mirrorActiveProfileKeyToLegacy("lh:theme-cache");
	assert.equal(map.has("lh:theme-cache"), false, "no advaita cache yet — cleared, not the old profile's");

	profileStorageSet("lh:theme-cache", "advaita-theme");
	mirrorActiveProfileKeyToLegacy("lh:theme-cache");
	assert.equal(map.get("lh:theme-cache"), "advaita-theme");
});

test("denied storage is a no-op, never a throw", () => {
	const denied = {
		getItem: () => { throw new Error("SecurityError"); },
		setItem: () => { throw new Error("SecurityError"); },
		removeItem: () => { throw new Error("SecurityError"); },
	};
	Object.defineProperty(globalThis, "localStorage", { value: denied, configurable: true });
	assert.equal(getActiveProfileId(), "default");
	assert.equal(profileStorageGet("lh:sidebar-open"), null);
	profileStorageSet("lh:sidebar-open", "1");
	profileStorageRemove("lh:sidebar-open");
	mirrorActiveProfileKeyToLegacy("lh:theme-cache");
	setActiveProfileId("advaita");
	assert.equal(getActiveProfileId(), "default");

	Object.defineProperty(globalThis, "localStorage", { value: undefined, configurable: true });
	assert.equal(getActiveProfileId(), "default");
	assert.equal(profileStorageGet("lh:sidebar-open"), null);
	profileStorageSet("lh:sidebar-open", "1");
});
