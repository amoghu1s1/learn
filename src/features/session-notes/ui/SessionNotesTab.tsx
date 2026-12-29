"use client";

import { SessionNotesPanel } from "./SessionNotesPanel.tsx";

export interface SessionNotesTabProps {
	/** Supplied by the chat session context/right-panel host when mounted in a chat. */
	chatId?: string;
	/** Increment to request editor focus (e.g. from the mod+shift+n shortcut). */
	focusRequestKey?: number;
}

/** Right-panel tab adapter around the standalone notes panel. */
export function SessionNotesTab({ chatId, focusRequestKey }: SessionNotesTabProps) {
	if (!chatId) return null;
	return <SessionNotesPanel chatId={chatId} focusRequestKey={focusRequestKey} />;
}
