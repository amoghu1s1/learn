/**
 * Standard deep-link URLs shared by FTS5 search (server), the command
 * palette (shell), and the chat/mistakes pages that consume them.
 * Pure + browser-safe: no DOM, no network.
 */

export interface DeepLinkQuery {
	msg?: string;
	panel?: string;
	note?: string;
	mistake?: string;
}

export function chatMessageHref(chatId: string, messageId: string): string {
	return `/chat/${encodeURIComponent(chatId)}?msg=${encodeURIComponent(messageId)}`;
}

export function mistakeHref(mistakeId: string): string {
	return `/mistakes?mistake=${encodeURIComponent(mistakeId)}`;
}

export function chatNoteHref(chatId: string, noteId?: string): string {
	return `/chat/${encodeURIComponent(chatId)}?panel=notes${noteId ? `&note=${encodeURIComponent(noteId)}` : ""}`;
}

export function parseDeepLinkQuery(search: string): DeepLinkQuery {
	const raw = search.includes("?") ? search.slice(search.indexOf("?") + 1) : search;
	const params = new URLSearchParams(raw.startsWith("?") ? raw.slice(1) : raw);
	const out: DeepLinkQuery = {};
	for (const key of ["msg", "panel", "note", "mistake"] as const) {
		const value = params.get(key);
		if (value) out[key] = value;
	}
	return out;
}
