/**
 * In-App Profiles backend tests: default profile = DATA_ROOT, self-healing
 * registry, create modes (fresh / copy-settings / clone), settings
 * sanitization (strips fileAccess.folders while preserving shared
 * customProvider bindings), archive / restore / permanent delete lifecycle,
 * busy-guard reasons, epoch bump + SSE event on switch, and validation.
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, afterEach, describe, it } from "node:test";
import type { ServerEvent } from "../src/core/events.ts";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-profiles-"));
process.env.LH_DATA_DIR = TMP_DATA;

const { PATHS, getActiveAttachmentsDir, getActiveDataDir, getProfileEpoch, resetActiveProfileDir } = await import("../config.ts");
const { subscribe } = await import("../src/core/events.ts");
const { sanitizeSettingsForProfileCopy } = await import("../src/core/profiles.ts");
const { chatStore, closeDb, getDb } = await import("../src/store/sqlite/index.ts");
const { KV_KEYS } = await import("../src/store/sqlite/kv.ts");
const {
	ProfileBusyError,
	ProfileError,
	archiveProfile,
	createProfile,
	getBusyReasons,
	initProfiles,
	listProfiles,
	permanentlyDeleteArchivedProfile,
	profileDir,
	renameProfile,
	restoreProfile,
	switchProfile,
} = await import("../src/server/profiles.ts");
const { registerTurn, unregisterTurn } = await import("../src/server/turn-runs.ts");
const { beginTurn, endTurn } = await import("../src/server/turn-liveness.ts");

const FAKE_HANDLE = { abort() {} } as unknown as Parameters<typeof registerTurn>[1];
let defaultChatId = "";
let advaitaChatId = "";

function resetToRegistryTruth() {
	unregisterTurn("profiles-test-turn");
	endTurn("profiles-test-liveness");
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

describe("sanitizeSettingsForProfileCopy", () => {
	it("clears fileAccess.folders while keeping restricted and customProvider binding", () => {
		const input = {
			appearance: { theme: "tokyo" },
			agent: {
				fileAccess: { restricted: false, folders: ["/secret/dir"] },
			},
			customProvider: {
				baseUrl: "http://localhost:1234/v1",
				authMode: "apiKey",
				credentialBindingId: "binding-123",
			},
			__learnharness_custom_provider_binding: "should-strip",
			LH_CUSTOM_STT_AUTH: { baseUrl: "http://x", key: "k" },
		};
		const out = sanitizeSettingsForProfileCopy(input);
		assert.deepEqual((out.agent as { fileAccess: unknown }).fileAccess, {
			restricted: false,
			folders: [],
		});
		assert.deepEqual(out.customProvider, input.customProvider);
		assert.equal("__learnharness_custom_provider_binding" in out, false);
		assert.equal("LH_CUSTOM_STT_AUTH" in out, false);
		// Original input must not be mutated.
		assert.deepEqual(input.agent.fileAccess.folders, ["/secret/dir"]);
	});
});

describe("in-app profiles", () => {
	it("defaults to the built-in default profile at DATA_ROOT (zero migration)", () => {
		initProfiles();
		const { activeId, profiles, archived } = listProfiles();
		assert.equal(activeId, "default");
		assert.deepEqual(profiles.map((p) => p.id), ["default"]);
		assert.deepEqual(archived, []);
		assert.equal(profiles[0]!.isDefault, true);
		assert.equal(profiles[0]!.active, true);
		assert.equal(profiles[0]!.sessionCount, 0);
		assert.equal(profiles[0]!.nodeCount, 0);
		assert.equal(getActiveDataDir(), TMP_DATA);
		assert.equal(getActiveDataDir(), PATHS.data);
		assert.equal(getActiveAttachmentsDir(), path.join(TMP_DATA, "attachments"));
		assert.equal(profileDir("default"), TMP_DATA);
		assert.equal(fs.existsSync(path.join(TMP_DATA, "profiles.json")), false, "no registry file needed for default alone");
	});

	it("copy-settings carries sanitized settings + themes, isolates chats, and reports counts", async () => {
		const chat = chatStore.createChat("Default profile chat");
		defaultChatId = chat.id;
		const db = getDb();
		db.prepare(
			"INSERT INTO kv_documents (key, payload_json, updated_at) VALUES (?, ?, ?) " +
				"ON CONFLICT(key) DO UPDATE SET payload_json = excluded.payload_json",
		).run(
			KV_KEYS.userSettings,
			JSON.stringify({
				appearance: { theme: "seeded-theme" },
				agent: { fileAccess: { restricted: true, folders: ["/home/user/notes"] } },
				customProvider: { baseUrl: "http://localhost:8080/v1", credentialBindingId: "cred-1", authMode: "apiKey" },
				marker: "default-settings",
			}),
			new Date().toISOString(),
		);
		db.prepare("INSERT INTO themes (id, payload_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING").run(
			"seeded-theme",
			JSON.stringify({ name: "Seeded" }),
			new Date().toISOString(),
		);
		db.prepare("INSERT INTO graph_nodes (id, label, summary, payload_json) VALUES (?, ?, ?, ?)").run(
			"node-1",
			"Gravity",
			"Attracts mass",
			JSON.stringify({ id: "node-1" }),
		);

		const created = createProfile({ name: "Advaita", mode: "copy-settings" });
		assert.equal(created.id, "advaita");
		assert.equal(created.name, "Advaita");
		assert.equal(created.isDefault, false);
		assert.equal(created.sessionCount, 0);
		assert.equal(created.nodeCount, 0);
		assert.equal(listProfiles().activeId, "default");

		const events: ServerEvent[] = [];
		const unsub = subscribe((ev) => events.push(ev));
		const epochBefore = getProfileEpoch();
		try {
			const switched = await switchProfile("advaita");
			assert.equal(switched.ok, true);
			if (switched.ok) {
				assert.equal(switched.activeId, "advaita");
				assert.equal(switched.epoch, epochBefore + 1);
			}
		} finally {
			unsub();
		}

		assert.equal(
			events.some((e) => e.type === "profile-changed" && e.profileId === "advaita" && e.profileName === "Advaita"),
			true,
			"switching emits profile-changed SSE event",
		);
		assert.equal(getActiveDataDir(), path.join(TMP_DATA, "profiles", "advaita"));

		const settingsRow = getDb().prepare("SELECT payload_json FROM kv_documents WHERE key = ?").get(KV_KEYS.userSettings) as
			| { payload_json: string }
			| undefined;
		assert.ok(settingsRow);
		const parsedSettings = JSON.parse(settingsRow.payload_json) as {
			marker: string;
			agent: { fileAccess: { restricted: boolean; folders: string[] } };
			customProvider: { credentialBindingId: string };
		};
		assert.equal(parsedSettings.marker, "default-settings");
		assert.deepEqual(parsedSettings.agent.fileAccess, { restricted: true, folders: [] });
		assert.equal(parsedSettings.customProvider.credentialBindingId, "cred-1");

		assert.equal(chatStore.listChats().some((c) => c.id === defaultChatId), false);
		advaitaChatId = chatStore.createChat("Advaita profile chat").id;

		const list = listProfiles();
		const defSummary = list.profiles.find((p) => p.id === "default")!;
		const advSummary = list.profiles.find((p) => p.id === "advaita")!;
		assert.equal(defSummary.sessionCount, 1);
		assert.equal(defSummary.nodeCount, 1);
		assert.equal(advSummary.sessionCount, 1);
		assert.equal(advSummary.nodeCount, 0);

		assert.equal((await switchProfile("default")).ok, true);
		assert.equal(chatStore.listChats().some((c) => c.id === defaultChatId), true);
		assert.equal(chatStore.listChats().some((c) => c.id === advaitaChatId), false);
	});

	it("supports fresh and clone modes (clone copies chats, attachments, sanitizes settings, and settles running jobs)", async () => {
		const fresh = createProfile({ name: "Fresh One", mode: "fresh" });
		assert.equal(fresh.sessionCount, 0);
		assert.equal(fresh.nodeCount, 0);

		// Seed an attachment and a running job on default.
		const attachDir = path.join(TMP_DATA, "attachments");
		fs.mkdirSync(attachDir, { recursive: true });
		fs.writeFileSync(path.join(attachDir, "note.txt"), "hello attachment");
		const nowIso = new Date().toISOString();
		getDb().prepare(
			"INSERT INTO jobs (id, chat_id, tool_call_id, kind, status, activity, payload_json, created_at, updated_at) " +
				"VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
		).run("job-clone-1", defaultChatId, "tc-1", "research", "running", "Searching", JSON.stringify({ id: "job-clone-1", status: "running" }), nowIso, nowIso);

		const cloned = createProfile({ name: "Cloned", mode: "clone", sourceId: "default" });
		assert.equal(cloned.sessionCount, 1);
		assert.equal(cloned.nodeCount, 1);
		assert.equal(
			fs.readFileSync(path.join(profileDir(cloned.id), "attachments", "note.txt"), "utf8"),
			"hello attachment",
		);

		await switchProfile(cloned.id);
		const clonedJob = getDb().prepare("SELECT status FROM jobs WHERE id = ?").get("job-clone-1") as { status: string };
		assert.equal(clonedJob.status, "error", "cloned running jobs settle to error");
		const clonedSettings = JSON.parse(
			(getDb().prepare("SELECT payload_json FROM kv_documents WHERE key = ?").get(KV_KEYS.userSettings) as { payload_json: string }).payload_json,
		) as { agent: { fileAccess: { folders: string[] } } };
		assert.deepEqual(clonedSettings.agent.fileAccess.folders, []);

		await switchProfile("default");
		// Clean up test profiles created in this test.
		archiveProfile(fresh.id);
		archiveProfile(cloned.id);
		for (const a of listProfiles().archived) permanentlyDeleteArchivedProfile(a.archiveId);
	});

	it("refuses to switch with busyReasons when turns are active", async () => {
		registerTurn("profiles-test-turn", FAKE_HANDLE);
		beginTurn("profiles-test-liveness");
		try {
			const reasons = getBusyReasons();
			assert.ok(reasons.includes("A conversation turn is running"));
			const result = await switchProfile("advaita");
			assert.equal(result.ok, false);
			if (!result.ok && "busy" in result) {
				assert.equal(result.busy, true);
				assert.ok(result.busyReasons.includes("A conversation turn is running"));
			}
			assert.equal(listProfiles().activeId, "default");
		} finally {
			unregisterTurn("profiles-test-turn");
			endTurn("profiles-test-liveness");
		}
		assert.equal((await switchProfile("advaita")).ok, true);
		assert.equal((await switchProfile("default")).ok, true);
	});

	it("rename works (including validation), and unknown ids 404", async () => {
		const renamed = renameProfile("advaita", "Advaita Vedanta");
		assert.equal(renamed.name, "Advaita Vedanta");
		assert.throws(
			() => renameProfile("advaita", "   "),
			(e: unknown) => e instanceof ProfileError && e.status === 400,
		);
		assert.throws(
			() => createProfile({ name: "x".repeat(41), mode: "fresh" }),
			(e: unknown) => e instanceof ProfileError && e.status === 400,
		);
		assert.throws(
			() => renameProfile("nope", "Nope"),
			(e: unknown) => e instanceof ProfileError && e.status === 404,
		);
		const missing = await switchProfile("nope");
		assert.equal(missing.ok, false);
		if (!missing.ok) assert.equal("notFound" in missing && missing.notFound, true);
	});

	it("archive rejects default/active/busy, then supports restore and permanent delete", async () => {
		assert.throws(
			() => archiveProfile("default"),
			(e: unknown) => e instanceof ProfileError && e.status === 400,
		);
		await switchProfile("advaita");
		assert.throws(
			() => archiveProfile("advaita"),
			(e: unknown) => e instanceof ProfileError && e.status === 409,
		);
		await switchProfile("default");

		registerTurn("profiles-test-turn", FAKE_HANDLE);
		try {
			assert.throws(
				() => archiveProfile("advaita"),
				(e: unknown) => e instanceof ProfileBusyError && e.status === 409 && e.busyReasons.length > 0,
			);
		} finally {
			unregisterTurn("profiles-test-turn");
		}

		const archived = archiveProfile("advaita");
		assert.equal(archived.id, "advaita");
		assert.equal(archived.name, "Advaita Vedanta");
		assert.equal(fs.existsSync(profileDir("advaita")), false);
		assert.equal(listProfiles().profiles.some((p) => p.id === "advaita"), false);
		assert.equal(listProfiles().archived.some((a) => a.archiveId === archived.archiveId), true);

		// Restore puts it back cleanly.
		const restored = restoreProfile(archived.archiveId);
		assert.equal(restored.id, "advaita");
		assert.equal(restored.name, "Advaita Vedanta");
		assert.equal(listProfiles().profiles.some((p) => p.id === "advaita"), true);

		// Archive again and permanently delete.
		const archivedAgain = archiveProfile("advaita");
		permanentlyDeleteArchivedProfile(archivedAgain.archiveId);
		assert.equal(listProfiles().archived.some((a) => a.archiveId === archivedAgain.archiveId), false);
		assert.throws(
			() => permanentlyDeleteArchivedProfile("../escape"),
			(e: unknown) => e instanceof ProfileError && e.status === 400,
		);
	});

	it("ignores invalid/traversal ids in profiles.json", () => {
		const registryPath = path.join(TMP_DATA, "profiles.json");
		const prev = fs.readFileSync(registryPath, "utf8");
		try {
			fs.writeFileSync(
				registryPath,
				JSON.stringify({
					version: 1,
					activeId: "../evil",
					profiles: [
						{ id: "default", name: "Default", createdAt: 0 },
						{ id: "../evil", name: "Evil", createdAt: 1 },
						{ id: "_archived", name: "Archived", createdAt: 2 },
						{ id: "", name: "Empty", createdAt: 3 },
					],
				}),
				"utf8",
			);
			const list = listProfiles();
			assert.equal(list.activeId, "default");
			assert.deepEqual(list.profiles.map((p) => p.id), ["default"]);
		} finally {
			fs.writeFileSync(registryPath, prev, "utf8");
		}
	});

	it("refuses concurrent switchProfile calls while a switch is in flight", async () => {
		const g = globalThis as typeof globalThis & { __lhProfileSwitchInFlight?: boolean };
		const target = createProfile({ name: "Lock Target", mode: "fresh" });
		g.__lhProfileSwitchInFlight = true;
		try {
			assert.ok(getBusyReasons().includes("A profile switch is already in progress"));
			const res = await switchProfile(target.id);
			assert.equal(res.ok, false);
			if (!res.ok && "busy" in res) {
				assert.equal(res.busy, true);
				assert.ok(res.busyReasons.includes("A profile switch is already in progress"));
			}
		} finally {
			delete g.__lhProfileSwitchInFlight;
			const archived = archiveProfile(target.id);
			permanentlyDeleteArchivedProfile(archived.archiveId);
		}
	});

	it("refuses archive/restore/permanent delete when _archived is a symlink", () => {
		const target = createProfile({ name: "Symlink Target", mode: "fresh" });
		const outside = fs.mkdtempSync(path.join(os.tmpdir(), "lh-outside-"));
		const archivedPath = path.join(TMP_DATA, "profiles", "_archived");
		const hadArchived = fs.existsSync(archivedPath);
		const backupArchived = `${archivedPath}.bak`;
		if (hadArchived) fs.renameSync(archivedPath, backupArchived);
		fs.symlinkSync(outside, archivedPath);
		try {
			assert.throws(
				() => archiveProfile(target.id),
				(e: unknown) => e instanceof ProfileError && e.status === 400,
			);
			assert.throws(
				() => restoreProfile("fake-archive"),
				(e: unknown) => e instanceof ProfileError && e.status === 400,
			);
			assert.throws(
				() => permanentlyDeleteArchivedProfile("fake-archive"),
				(e: unknown) => e instanceof ProfileError && e.status === 400,
			);
		} finally {
			fs.unlinkSync(archivedPath);
			if (hadArchived) fs.renameSync(backupArchived, archivedPath);
			fs.rmSync(outside, { recursive: true, force: true });
			const archived = archiveProfile(target.id);
			permanentlyDeleteArchivedProfile(archived.archiveId);
		}
	});

	it("self-heals when profiles.json is corrupt while keeping valid directories on disk", () => {
		const orphanDir = path.join(TMP_DATA, "profiles", "recovered-study");
		fs.mkdirSync(orphanDir, { recursive: true });
		fs.writeFileSync(path.join(TMP_DATA, "profiles.json"), "{not valid json", "utf8");

		const healed = listProfiles();
		assert.equal(healed.activeId, "default");
		assert.equal(healed.profiles.some((p) => p.id === "recovered-study" && p.name === "Recovered Study"), true);

		const archived = archiveProfile("recovered-study");
		permanentlyDeleteArchivedProfile(archived.archiveId);
	});

	it("rejects duplicate names, path-like names, normalizes unicode, and handles slug collisions", () => {
		const a = createProfile({ name: "Twin Peaks", mode: "fresh" });
		const b = createProfile({ name: "Twin Peaks!", mode: "fresh" });
		const u = createProfile({ name: "émoji😀", mode: "fresh" });
		assert.equal(a.id, "twin-peaks");
		assert.equal(b.id, "twin-peaks-2");
		assert.equal(u.id, "emoji");

		assert.throws(
			() => createProfile({ name: "twin peaks", mode: "fresh" }),
			(e: unknown) => e instanceof ProfileError && e.status === 409,
		);
		for (const bad of ["a/b", "a\\b", "..x", "../evil"]) {
			assert.throws(
				() => createProfile({ name: bad, mode: "fresh" }),
				(e: unknown) => e instanceof ProfileError && e.status === 400,
				bad,
			);
		}
		for (const id of [a.id, b.id, u.id]) {
			const archived = archiveProfile(id);
			permanentlyDeleteArchivedProfile(archived.archiveId);
		}
	});
});
