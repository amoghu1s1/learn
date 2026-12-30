import type { ClientFeature } from "../../client-types.ts";
import {
	SideAskBlock,
	SideChatWindow,
	SidePassage,
	sideExcerpt,
	useSidePassage,
} from "./InlineSideChat.tsx";
import {
	SideChatProvider,
	SideChatStore,
	composerSideAnchor,
	deriveSideWindows,
	emptySideCanonical,
	parseBtw,
	sideBlockKey,
	useSideChatStore,
	useSideWindows,
	type SideAnswerStream,
	type SideCanonical,
	type SideWindowView,
} from "./SideChatStore.tsx";
import {
	clearPendingSideChatRequest,
	consumePendingSideChatRequest,
	OPEN_SIDE_CHAT_EVENT,
	requestOpenSideChat,
	type OpenSideChatDetail,
} from "./side-chat-events.ts";

/**
 * Browser-safe Side Chats feature client registration.
 * Side Chat is inline per-element (Twig parity), NOT a RightPanelHost tab.
 */
export const sideChatsClient: ClientFeature = {
	id: "side-chats",
	selectionActions: [
		{
			id: "ask-side-chat",
			label: "Ask in Side Chat",
			run: ({ chatId, text, messageId }) => {
				requestOpenSideChat({ chatId, blockText: text, messageId });
			},
		},
	],
};

export {
	SideAskBlock,
	SideChatWindow,
	SidePassage,
	sideExcerpt,
	useSidePassage,
	SideChatProvider,
	SideChatStore,
	composerSideAnchor,
	deriveSideWindows,
	emptySideCanonical,
	parseBtw,
	sideBlockKey,
	useSideChatStore,
	useSideWindows,
	type SideAnswerStream,
	type SideCanonical,
	type SideWindowView,
	OPEN_SIDE_CHAT_EVENT,
	requestOpenSideChat,
	consumePendingSideChatRequest,
	clearPendingSideChatRequest,
	type OpenSideChatDetail,
};
