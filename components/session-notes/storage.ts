import type { NoteSnapshot, SaveResult } from "@/src/features/session-notes/types";

export type { NoteSnapshot, SaveResult };

export interface NoteStorage {
	read(chatId: string): Promise<NoteSnapshot>;
	save(chatId: string, text: string, expected: NoteSnapshot["revision"]): Promise<SaveResult>;
}

async function readErrorMessage(response: Response): Promise<string> {
	try {
		const data = (await response.json()) as { error?: unknown };
		if (typeof data?.error === "string" && data.error) return data.error;
	} catch {
		// Fall back to HTTP status text below.
	}
	return response.statusText || `HTTP ${response.status}`;
}

export function createHttpNoteStorage(): NoteStorage {
	return {
		async read(chatId) {
			const response = await fetch(`/api/chats/${encodeURIComponent(chatId)}/notes`, {
				method: "GET",
				cache: "no-store",
			});
			if (!response.ok) throw new Error(await readErrorMessage(response));
			return (await response.json()) as NoteSnapshot;
		},

		async save(chatId, text, expected) {
			const response = await fetch(`/api/chats/${encodeURIComponent(chatId)}/notes`, {
				method: "PUT",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ text, expected }),
			});
			if (response.status === 409) {
				return { status: "conflict" };
			}
			if (!response.ok) throw new Error(await readErrorMessage(response));
			return (await response.json()) as SaveResult;
		},
	};
}
