import type { ClientFeature } from "../../client-types.ts";
import { SideChatPanel, type SideChatPanelProps } from "./SideChatPanel.tsx";
import {
	clearPendingSideChatRequest,
	consumePendingSideChatRequest,
	OPEN_SIDE_CHAT_EVENT,
	requestOpenSideChat,
	type OpenSideChatDetail,
} from "./side-chat-events.ts";

/** Browser-safe Side Chats feature client registration. */
export const sideChatsClient: ClientFeature = {
	id: "side-chats",
	rightPanelTabs: [
		{
			id: "side-chat",
			label: "Side Chat",
			shortcut: "mod+shift+s",
			Component: SideChatPanel,
		},
	],
	selectionActions: [
		{
			id: "ask-side-chat",
			label: "Ask in Side Chat",
			run: ({ chatId, text, messageId }) => {
				requestOpenSideChat({ chatId, blockText: text, messageId });
			},
		},
	],
	shortcuts: [
		{
			id: "side-chat",
			label: "Side Chat",
			binding: "mod+shift+s",
			run: ({ openRightTab }) => openRightTab("side-chat", { focus: true }),
		},
	],
};

export {
	SideChatPanel,
	type SideChatPanelProps,
	OPEN_SIDE_CHAT_EVENT,
	requestOpenSideChat,
	consumePendingSideChatRequest,
	clearPendingSideChatRequest,
	type OpenSideChatDetail,
};
