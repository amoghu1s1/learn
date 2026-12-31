import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import {
	chatMessageHref,
	chatNoteHref,
	mistakeHref,
	parseDeepLinkQuery,
} from "../src/core/deep-links.ts";
import { applySchema } from "../src/store/sqlite/schema.ts";
import { searchSqliteFts } from "../src/store/sqlite/fts-search.ts";
import { createSqliteMistakesStore } from "../src/features/mistakes/store.ts";

describe("deep-link builders", () => {
	it("chatMessageHref encodes chat and message ids", () => {
		assert.equal(chatMessageHref("chat_1", "msg_1"), "/chat/chat_1?msg=msg_1");
		assert.equal(chatMessageHref("a/b c", "m?x=1&y"), "/chat/a%2Fb%20c?msg=m%3Fx%3D1%26y");
	});

	it("mistakeHref encodes the mistake id", () => {
		assert.equal(mistakeHref("m_saved_1"), "/mistakes?mistake=m_saved_1");
		assert.equal(mistakeHref("a/b c"), "/mistakes?mistake=a%2Fb%20c");
	});

	it("chatNoteHref with and without a note id", () => {
		assert.equal(chatNoteHref("chat_1"), "/chat/chat_1?panel=notes");
		assert.equal(chatNoteHref("chat_1", "note/1"), "/chat/chat_1?panel=notes&note=note%2F1");
		assert.equal(chatNoteHref("a/b c"), "/chat/a%2Fb%20c?panel=notes");
	});
});

describe("parseDeepLinkQuery", () => {
	it("parses each deep-link shape", () => {
		assert.deepEqual(parseDeepLinkQuery("?msg=msg_1"), { msg: "msg_1" });
		assert.deepEqual(parseDeepLinkQuery("?mistake=m1"), { mistake: "m1" });
		assert.deepEqual(parseDeepLinkQuery("?panel=notes"), { panel: "notes" });
		assert.deepEqual(parseDeepLinkQuery("?panel=notes&note=n1"), { panel: "notes", note: "n1" });
	});

	it("accepts a bare query string, a full href, and decodes values", () => {
		assert.deepEqual(parseDeepLinkQuery("msg=msg_1&other=x"), { msg: "msg_1" });
		assert.deepEqual(parseDeepLinkQuery("/chat/chat_1?msg=a%20b"), { msg: "a b" });
	});

	it("round-trips the builders", () => {
		assert.deepEqual(parseDeepLinkQuery(chatMessageHref("c1", "m1").split("?")[1] ?? ""), { msg: "m1" });
		assert.deepEqual(parseDeepLinkQuery(mistakeHref("m1").split("?")[1] ?? ""), { mistake: "m1" });
		assert.deepEqual(parseDeepLinkQuery(chatNoteHref("c1", "n1").split("?")[1] ?? ""), { panel: "notes", note: "n1" });
		assert.deepEqual(parseDeepLinkQuery(chatNoteHref("c1").split("?")[1] ?? ""), { panel: "notes" });
	});

	it("returns {} for empty/irrelevant/empty-valued params", () => {
		assert.deepEqual(parseDeepLinkQuery(""), {});
		assert.deepEqual(parseDeepLinkQuery("?"), {});
		assert.deepEqual(parseDeepLinkQuery("?foo=bar"), {});
		assert.deepEqual(parseDeepLinkQuery("?msg="), {});
	});
});

describe("FTS href generation uses the shared builders", () => {
	it("emits deep-link hrefs for message, session_note, and mistake results", () => {
		const db = new DatabaseSync(":memory:");
		db.exec("PRAGMA foreign_keys = ON");
		applySchema(db);
		const now = "2026-12-30T00:00:00.000Z";
		const term = "fouriertransform";
		db.prepare(
			"INSERT INTO chats (id, title, kind, created_at, updated_at) VALUES (?, ?, 'teach', ?, ?)",
		).run("chat_1", `Intro to ${term}`, now, now);
		db.prepare(
			"INSERT INTO messages (id, chat_id, seq, role, text_content, payload_json, created_at) VALUES (?, ?, 0, 'assistant', ?, '{}', ?)",
		).run("msg_1", "chat_1", `The ${term} decomposes a signal into frequencies.`, now);
		db.prepare(
			"INSERT INTO session_notes (chat_id, content, revision, updated_at) VALUES (?, ?, 1, ?)",
		).run("chat_1", `Key identity for ${term} inversion.`, now);
		createSqliteMistakesStore(db).create({
			id: "m_saved_1",
			status: "saved",
			sourceKind: "manual",
			subject: "Signals",
			concept: `${term} normalization factor`,
			cause: "Forgot",
			whyHappened: "I dropped the factor when inverting.",
			howToAvoid: "Check Parseval energy balance.",
			now,
		});

		const results = searchSqliteFts(db, term, { limit: 30 });
		assert.equal(results.find((r) => r.source === "message")?.href, chatMessageHref("chat_1", "msg_1"));
		assert.equal(results.find((r) => r.source === "session_note")?.href, chatNoteHref("chat_1"));
		assert.equal(results.find((r) => r.source === "mistake")?.href, mistakeHref("m_saved_1"));
		// Unchanged link shapes stay intact.
		assert.equal(results.find((r) => r.source === "chat")?.href, "/chat/chat_1");

		db.close();
	});
});
