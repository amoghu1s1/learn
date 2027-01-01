/**
 * In-App Profiles backend: default profile = DATA_ROOT itself, extra
 * profiles get their own SQLite DB (+ settings/themes copied over), and
 * switching swaps the DB singleton. Runs under an isolated LH_DATA_DIR
 * (set BEFORE any config-loading import — dynamic imports below).
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, afterEach, describe, it } from "node:test";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-profiles-"));
process.env.LH_DATA_DIR = TMP_DATA;

const { PATHS, getActiveDataDir, getActiveAttachmentsDir, resetActiveProfileDir } = await import("../config.ts");
const { chatStore, closeDb, getDb } = await import("../src/store/sqlite/index.ts");
const { KV_KEYS } = await import("../src/store/sqlite/kv.ts");
const {
	ProfileError,
	createProfile,
	deleteProfile,
	initProfiles,
	listProfiles,
	profileDir,
	renameProfile,
	switchProfile,
} = await import("../src/server/profiles.ts");
const { registerTurn, unregisterTurn } = await import("../src/server/turn-runs.ts");

const FAKE_HANDLE = { abort() {} } as unknown as Parameters<typeof registerTurn>[1];
let defaultChatId = "";
let advaitaChatId = "";

function resetToRegistryTruth() {
	unregisterTurn("profiles-test-turn");
	closeDb();
	resetActiveProfileDir();
	initProfiles();
}

afterEach(() => {
	resetToRegistryTruth();
});

after(() => {
	resetToRegistryTruth();
	closeDb();
	resetActiveProfileDir();
	fs.rmSync(TMP_DATA, { recursive: true, force: true });
});

describe("in-app profiles", () => {
	it("defaults to the built-in default profile at DATA_ROOT (shared auth, no migration)", () => {
		initProfiles();
		const { activeId, profiles } = listProfiles();
		assert.equal(activeId, "default");
		assert.deepEqual(
			profiles.map((p) => p.id),
			["default"],
		);
		assert.equal(profiles[0]!.isDefault, true);
		assert.equal(getActiveDataDir(), TMP_DATA);
		assert.equal(getActiveDataDir(), PATHS.data);
		assert.equal(getActiveAttachmentsDir(), path.join(TMP_DATA, "attachments"));
		assert.equal(profileDir("default"), TMP_DATA);
		assert.equal(fs.existsSync(path.join(TMP_DATA, "profiles.json")), false, "no registry file needed for the default");
	});

	it("creating a second profile copies settings + themes and isolates chats both ways", () => {
		// Seed the default profile: a chat, a settings row, a theme row.
		const chat = chatStore.createChat("Default profile chat");
		defaultChatId = chat.id;
		const db = getDb();
		db.prepare(
			"INSERT INTO kv_documents (key, payload_json, updated_at) VALUES (?, ?, ?) " +
				"ON CONFLICT(key) DO UPDATE SET payload_json = excluded.payload_json",
		).run(KV_KEYS.userSettings, JSON.stringify({ appearance: { theme: "seeded-theme" }, marker: "default-settings" }), new Date().toISOString());
		db.prepare("INSERT INTO themes (id, payload_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING").run(
			"seeded-theme",
			JSON.stringify({ name: "Seeded" }),
			new Date().toISOString(),
		);

		const created = createProfile("Advaita");
		assert.equal(created.id, "advaita");
		assert.equal(created.name, "Advaita");
		assert.equal(created.isDefault, false);
		assert.ok(created.createdAt > 0);
		assert.equal(listProfiles().activeId, "default", "creation does not switch");
		assert.ok(fs.existsSync(path.join(TMP_DATA, "profiles", "advaita", "learnharness.db")), "new profile DB created");

		// Switch: settings + themes carried over, chats did NOT.
		assert.deepEqual(switchProfile("advaita"), { ok: true, activeId: "advaita" });
		assert.equal(getActiveDataDir(), path.join(TMP_DATA, "profiles", "advaita"));
		assert.equal(getActiveAttachmentsDir(), path.join(TMP_DATA, "profiles", "advaita", "attachments"));

		const settingsRow = getDb().prepare("SELECT payload_json FROM kv_documents WHERE key = ?").get(KV_KEYS.userSettings) as
			| { payload_json: string }
			| undefined;
		assert.ok(settingsRow, "settings row copied to the new profile");
		assert.equal(JSON.parse(settingsRow.payload_json).marker, "default-settings");
		const themeRow = getDb().prepare("SELECT payload_json FROM themes WHERE id = ?").get("seeded-theme") as
			| { payload_json: string }
			| undefined;
		assert.ok(themeRow, "theme row copied to the new profile");

		assert.equal(
			chatStore.listChats().some((c) => c.id === defaultChatId),
			false,
			"default chat must NOT appear in Advaita",
		);
		const advaitaChat = chatStore.createChat("Advaita profile chat");
		advaitaChatId = advaitaChat.id;

		// Vice versa: back in Default, only the default chat is there.
		assert.deepEqual(switchProfile("default"), { ok: true, activeId: "default" });
		const titles = chatStore.listChats().map((c) => c.id);
		assert.equal(titles.includes(defaultChatId), true);
		assert.equal(titles.includes(advaitaChatId), false, "advaita chat must NOT appear in Default");

		// And Advaita still holds only its own chat.
		assert.deepEqual(switchProfile("advaita"), { ok: true, activeId: "advaita" });
		const advaitaIds = chatStore.listChats().map((c) => c.id);
		assert.equal(advaitaIds.includes(advaitaChatId), true);
		assert.equal(advaitaIds.includes(defaultChatId), false);
	});

	it("refuses to switch (409-shaped busy result) while a turn is active", () => {
		assert.equal(listProfiles().activeId, "advaita");
		registerTurn("profiles-test-turn", FAKE_HANDLE);
		try {
			const result = switchProfile("default");
			assert.equal(result.ok, false);
			if (!result.ok) {
				assert.equal("busy" in result && result.busy, true);
				assert.match(result.error, /active turns/);
			}
			assert.equal(listProfiles().activeId, "advaita", "active profile unchanged while busy");
		} finally {
			unregisterTurn("profiles-test-turn");
		}
		assert.deepEqual(switchProfile("default"), { ok: true, activeId: "default" });
	});

	it("rename works (including validation), and unknown ids 404", () => {
		const renamed = renameProfile("advaita", "Advaita Vedanta");
		assert.equal(renamed.name, "Advaita Vedanta");
		assert.equal(
			listProfiles().profiles.find((p) => p.id === "advaita")?.name,
			"Advaita Vedanta",
		);
		assert.throws(
			() => renameProfile("advaita", "   "),
			(e: unknown) => e instanceof ProfileError && e.status === 400,
		);
		assert.throws(
			() => createProfile("x".repeat(41)),
			(e: unknown) => e instanceof ProfileError && e.status === 400,
		);
		assert.throws(
			() => renameProfile("nope", "Nope"),
			(e: unknown) => e instanceof ProfileError && e.status === 404,
		);
		const missing = switchProfile("nope");
		assert.equal(missing.ok, false);
		if (!missing.ok) assert.equal("notFound" in missing && missing.notFound, true);
	});

	it("delete rejects default (400) and the active profile (409), then removes a profile", () => {
		assert.throws(
			() => deleteProfile("default"),
			(e: unknown) => e instanceof ProfileError && e.status === 400,
		);
		// Currently on default; make advaita active, then try to delete it.
		assert.deepEqual(switchProfile("advaita"), { ok: true, activeId: "advaita" });
		assert.throws(
			() => deleteProfile("advaita"),
			(e: unknown) => e instanceof ProfileError && e.status === 409,
		);
		assert.deepEqual(switchProfile("default"), { ok: true, activeId: "default" });
		deleteProfile("advaita");
		assert.equal(fs.existsSync(path.join(TMP_DATA, "profiles", "advaita")), false, "profile dir removed");
		assert.equal(
			listProfiles().profiles.some((p) => p.id === "advaita"),
			false,
		);
		assert.throws(
			() => deleteProfile("advaita"),
			(e: unknown) => e instanceof ProfileError && e.status === 404,
		);
	});

	it("rejects case-insensitive duplicate names (409) and path-like names (400)", () => {
		const target = createProfile("Dup Target");
		try {
			assert.throws(
				() => createProfile("dup target"),
				(e: unknown) => e instanceof ProfileError && e.status === 409,
			);
			assert.throws(
				() => createProfile("DEFAULT"),
				(e: unknown) => e instanceof ProfileError && e.status === 409,
			);
			assert.throws(
				() => renameProfile(target.id, "default"),
				(e: unknown) => e instanceof ProfileError && e.status === 409,
			);
			// Renaming to its own name (different case) is allowed.
			assert.equal(renameProfile(target.id, "DUP TARGET").name, "DUP TARGET");
			renameProfile(target.id, "Dup Target");
			for (const bad of ["a/b", "a\\b", "..x", "../evil"]) {
				assert.throws(
					() => createProfile(bad),
					(e: unknown) => e instanceof ProfileError && e.status === 400,
					bad,
				);
				assert.throws(
					() => renameProfile(target.id, bad),
					(e: unknown) => e instanceof ProfileError && e.status === 400,
					bad,
				);
			}
		} finally {
			deleteProfile(target.id);
		}
	});

	it("slugify normalizes unicode before stripping non-ASCII", () => {
		const created = createProfile("émoji😀");
		assert.equal(created.id, "emoji");
		deleteProfile(created.id);
	});

	it("slug collisions get -2 suffixes", () => {
		const a = createProfile("Twin Peaks");
		const b = createProfile("Twin Peaks!");
		assert.equal(a.id, "twin-peaks");
		assert.equal(b.id, "twin-peaks-2");
		deleteProfile(a.id);
		deleteProfile(b.id);
	});
});
