import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { NoteSnapshot, SaveResult, SessionNotesStore } from "../../core/ports.ts";
import { withTransaction } from "./db.ts";

function sha256Hex(text: string): string {
	return createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
}

interface SessionNoteRow {
	content: string;
	revision: string | null;
}

/**
 * SQLite adapter for `SessionNotesStore`.
 * Uses SHA-256 hex digest of UTF-8 content for optimistic concurrency control.
 */
export function createSqliteSessionNotesStore(db: DatabaseSync): SessionNotesStore {
	async function read(chatId: string): Promise<NoteSnapshot> {
		const row = db
			.prepare("SELECT content, revision FROM session_notes WHERE chat_id = ?")
			.get(chatId) as SessionNoteRow | undefined;
		if (!row) return { text: "", revision: null };
		return { text: row.content, revision: row.revision };
	}

	async function save(
		chatId: string,
		text: string,
		expected: NoteSnapshot["revision"],
	): Promise<SaveResult> {
		return withTransaction(db, (): SaveResult => {
			const row = db
				.prepare("SELECT content, revision FROM session_notes WHERE chat_id = ?")
				.get(chatId) as SessionNoteRow | undefined;
			const currentRevision = row ? row.revision : null;
			if (currentRevision !== expected) {
				return { status: "conflict" };
			}
			const nextRevision = sha256Hex(text);
			const now = new Date().toISOString();
			if (row) {
				db.prepare(
					"UPDATE session_notes SET content = ?, revision = ?, updated_at = ? WHERE chat_id = ?",
				).run(text, nextRevision, now, chatId);
			} else {
				db.prepare(
					"INSERT INTO session_notes (chat_id, content, revision, updated_at) VALUES (?, ?, ?, ?)",
				).run(chatId, text, nextRevision, now);
			}
			return { status: "saved", revision: nextRevision };
		});
	}

	async function deleteForChat(chatId: string): Promise<void> {
		db.prepare("DELETE FROM session_notes WHERE chat_id = ?").run(chatId);
	}

	return {
		read,
		save,
		deleteForChat,
	};
}
