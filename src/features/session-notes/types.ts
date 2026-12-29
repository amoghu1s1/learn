export interface NoteSnapshot {
	text: string;
	/** SHA-256 hex digest of UTF-8 file bytes. `null` denotes a missing note. */
	revision: string | null;
}

export type SaveResult =
	| { status: "saved"; revision: NoteSnapshot["revision"] }
	| { status: "conflict" };

export interface SessionNotesStore {
	read(chatId: string): Promise<NoteSnapshot>;
	save(chatId: string, text: string, expected: NoteSnapshot["revision"]): Promise<SaveResult>;
	deleteForChat(chatId: string): Promise<void>;
}
