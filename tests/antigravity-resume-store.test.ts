import assert from "node:assert/strict";
import fs, { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test, type TestContext } from "node:test";
import type { LhMessage } from "../src/core/native-messages.ts";

const scratch = mkdtempSync(join(tmpdir(), "lh-agy-resume-store-"));
process.env.LH_DATA_DIR = scratch;
after(() => rmSync(scratch, { recursive: true, force: true }));
const { chatStore } = await import("../src/store/sqlite/index.ts");
const { PATHS } = await import("../config.ts");
const userMessage = (id: string, content: string): LhMessage => ({ id, role: "user", content, timestamp: 1 });
const reference = { sessionId: "private-cli-session", messageCount: 1, fingerprint: "a".repeat(64) };

function holdChatRename(t: TestContext, id: string): string {
	// Model a Windows sharing violation that outlasts retries but does not
	// prevent the actual filesystem write. This is not a native handle test.
	const file = join(PATHS.chats, `${id}.json`);
	const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
	Object.defineProperty(process, "platform", { value: "win32" });
	t.after(() => Object.defineProperty(process, "platform", platform));
	const rename = fs.renameSync;
	t.mock.method(fs, "renameSync", (...args: Parameters<typeof rename>) => {
		if (args[1] === file) throw Object.assign(new Error("fixture sharing violation"), { code: "EPERM" });
		return rename(...args);
	});
	t.mock.method(console, "warn", () => {});
	return file;
}

test("native resume metadata is local-only, does not announce activity, survives new input, and can be invalidated before dispatch", () => {
	const chat = chatStore.createChat("Lesson");
	assert.equal(chatStore.getChat(chat.id)?.antigravityResume, undefined);
	const input = userMessage("m1", "First input");
	chatStore.saveMessages(chat.id, [input]);
	const updatedAt = chatStore.getChat(chat.id)!.updatedAt;
	chatStore.saveAntigravityResume(chat.id, { ...reference, prompt: "never store this" } as typeof reference);
	assert.deepEqual(chatStore.getChat(chat.id)!.antigravityResume, reference);
	assert.equal(chatStore.getChat(chat.id)!.updatedAt, updatedAt);
	assert(!JSON.stringify(chatStore.listChats()).includes(reference.sessionId));
	chatStore.saveMessages(chat.id, [input, userMessage("m2", "Next input")]);
	assert.deepEqual(chatStore.getChat(chat.id)!.antigravityResume, reference, "append-only input preserves exact synchronized prefix for runtime validation");
	chatStore.saveAntigravityResume(chat.id);
	assert.equal(chatStore.getChat(chat.id)!.antigravityResume, undefined, "invalidation is durable before native operation");
});

test("versioned native config fingerprint retains the same three-field record", () => {
	const chat = chatStore.createChat("Config update");
	chatStore.saveMessages(chat.id, [userMessage("m1", "First input")]);
	for (const version of [3, 4]) {
		const versioned = { ...reference, fingerprint: `v${version}:${"a".repeat(64)}:${"b".repeat(64)}:${"c".repeat(64)}` };
		chatStore.saveAntigravityResume(chat.id, versioned);
		assert.deepEqual(chatStore.getChat(chat.id)?.antigravityResume, versioned);
		assert.throws(() => chatStore.saveAntigravityResume(chat.id, { ...reference, fingerprint: `v${version}:${"a".repeat(64)}` }), /Invalid Antigravity resume/);
	}
	assert.throws(() => chatStore.saveAntigravityResume(chat.id, { ...reference, fingerprint: `v5:${"a".repeat(64)}:${"b".repeat(64)}:${"c".repeat(64)}` }), /Invalid Antigravity resume/);
});

test("modeled Windows: ordinary saves fall back without a side ref as before", (t) => {
	const chat = chatStore.createChat("Main only");
	const input = userMessage("m1", "First input");
	chatStore.saveMessages(chat.id, [input]);
	chatStore.saveAntigravityResume(chat.id, reference);
	holdChatRename(t, chat.id);
	const appended = [input, userMessage("m2", "Ordinary append")];
	chatStore.saveMessages(chat.id, appended);
	assert.deepEqual(chatStore.getChat(chat.id)?.messages, appended);
	assert.deepEqual(chatStore.getChat(chat.id)?.antigravityResume, reference);
});

test("main reference survives settings changes but not prefix edits, compaction, malformed metadata, or deletion", async () => {
	const chat = chatStore.createChat("Other lesson");
	const input = userMessage("m1", "First input");
	chatStore.saveMessages(chat.id, [input]);
	chatStore.saveAntigravityResume(chat.id, reference);
	chatStore.saveMessages(chat.id, [userMessage("m1", "Edited input")]);
	assert.equal(chatStore.getChat(chat.id)!.antigravityResume, undefined, "same ID is not the same prefix");
	chatStore.saveAntigravityResume(chat.id, reference);
	chatStore.saveMessages(chat.id, [...chatStore.getChat(chat.id)!.messages, { id: "compact", role: "custom", customType: "compaction", content: "Summary", timestamp: 2 }] as LhMessage[]);
	assert.equal(chatStore.getChat(chat.id)!.antigravityResume, undefined);
	chatStore.saveAntigravityResume(chat.id, reference);
	chatStore.saveSettings(chat.id, { model: { provider: "other", id: "model" } });
	assert.deepEqual(chatStore.getChat(chat.id)!.antigravityResume, reference);
	assert.throws(() => chatStore.saveAntigravityResume(chat.id, { ...reference, messageCount: 999 }), /Invalid Antigravity resume/);
	const { getDb } = await import("../src/store/sqlite/index.ts");
	getDb().prepare("UPDATE chats SET antigravity_resume = ? WHERE id = ?").run(JSON.stringify({ ...reference, fingerprint: "not-a-fingerprint" }), chat.id);
	assert.equal(chatStore.getChat(chat.id)!.antigravityResume, undefined);
	assert.equal(chatStore.getChat(chat.id)!.messages.length, 2, "a bad local cache cannot hide learning history");
	chatStore.saveAntigravityResume(chat.id, reference);
	assert(chatStore.deleteChat(chat.id));
	assert.equal(chatStore.getChat(chat.id), null);
});
