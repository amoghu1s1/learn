import type { ClientFeature } from "../../client-types.ts";
import { requestOpenSideChat } from "./side-chat-events.ts";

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
	OPEN_SIDE_CHAT_EVENT,
	requestOpenSideChat,
	consumePendingSideChatRequest,
	clearPendingSideChatRequest,
	type OpenSideChatDetail,
} from "./side-chat-events.ts";
