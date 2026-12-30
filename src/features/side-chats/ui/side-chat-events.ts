/**
 * Browser-safe events for opening/anchoring the unified Side Chat panel.
 *
 * Used by:
 * - `"Ask in Side Chat"` selection action (`client.ts`)
 * - Sentence Reader's `a` shortcut (Wave 8C)
 * - `useChatController` (opens the `"side-chat"` right-panel tab)
 * - `SideChatPanel` (creates/focuses the anchored thread)
 */

export const OPEN_SIDE_CHAT_EVENT = "lh:open-side-chat";

export interface OpenSideChatDetail {
	readonly chatId: string;
	readonly blockText: string;
	readonly messageId?: string;
	readonly partId?: string;
	readonly blockIndex?: number;
	readonly initialQuestion?: string;
}

const pendingRequests = new Map<string, OpenSideChatDetail>();

export function requestOpenSideChat(detail: OpenSideChatDetail): void {
	if (typeof window === "undefined") return;
	if (detail.chatId) {
		pendingRequests.set(detail.chatId, detail);
	}
	window.dispatchEvent(new CustomEvent<OpenSideChatDetail>(OPEN_SIDE_CHAT_EVENT, { detail }));
}

export function consumePendingSideChatRequest(chatId: string): OpenSideChatDetail | null {
	const pending = pendingRequests.get(chatId) ?? null;
	if (pending) pendingRequests.delete(chatId);
	return pending;
}

export function clearPendingSideChatRequest(chatId?: string): void {
	if (chatId) {
		pendingRequests.delete(chatId);
	} else {
		pendingRequests.clear();
	}
}
