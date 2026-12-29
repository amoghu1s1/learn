export type { NoteSnapshot, SaveResult, SessionNotesStore } from "./types.ts";
import type { NoteSnapshot, SaveResult, SessionNotesStore } from "./types.ts";
import type { ServerFeature } from "../server-types.ts";
import { sessionNotesStore as sqliteSessionNotesStore } from "../../store/sqlite/index.ts";
import { sessionNotesRoutes } from "./routes.ts";

const CHAT_ID_PATTERN = /^[A-Za-z0-9_-]{1,250}$/;
const RESERVED_WINDOWS_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const REVISION_PATTERN = /^[a-f0-9]{64}$/;
const LONE_SURROGATE_PATTERN = /[\uD800-\uDFFF]/u;

export class SessionNotesValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "SessionNotesValidationError";
	}
}

export function isValidNotesChatId(chatId: unknown): chatId is string {
	return (
		typeof chatId === "string" &&
		CHAT_ID_PATTERN.test(chatId) &&
		!RESERVED_WINDOWS_NAME.test(chatId)
	);
}

function assertChatId(chatId: string): void {
	if (!isValidNotesChatId(chatId)) {
		throw new SessionNotesValidationError("Expected a valid saved chat ID.");
	}
}

function assertSaveInput(text: string, expected: string | null): void {
	if (typeof text !== "string" || LONE_SURROGATE_PATTERN.test(text)) {
		throw new SessionNotesValidationError("Expected valid UTF-8 note text.");
	}
	if (expected !== null && (typeof expected !== "string" || !REVISION_PATTERN.test(expected))) {
		throw new SessionNotesValidationError("Expected a valid note revision.");
	}
}

export const sessionNotesStore: SessionNotesStore = {
	async read(chatId: string): Promise<NoteSnapshot> {
		assertChatId(chatId);
		return sqliteSessionNotesStore.read(chatId);
	},
	async save(chatId: string, text: string, expected: NoteSnapshot["revision"]): Promise<SaveResult> {
		assertChatId(chatId);
		assertSaveInput(text, expected);
		return sqliteSessionNotesStore.save(chatId, text, expected);
	},
	async deleteForChat(chatId: string): Promise<void> {
		assertChatId(chatId);
		return sqliteSessionNotesStore.deleteForChat(chatId);
	},
};

export const sessionNotesServer: ServerFeature = {
	id: "session-notes",
	mountRoutes: (app) => {
		app.route("/api/chats/:id/notes", sessionNotesRoutes);
	},
	onDeleteChat: async (chatId) => {
		const { stores } = await import("../../server/stores.ts");
		await stores.sessionNotesStore.deleteForChat(chatId);
	},
};
