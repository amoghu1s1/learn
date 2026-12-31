/**
 * Browser-safe events for opening the Universal Sentence Reader overlay
 * from Chat transcripts, Readings, and Learning Path artifacts.
 */
import type { ReaderSourceKind } from "../parser.ts";

export const OPEN_SENTENCE_READER_EVENT = "lh:open-sentence-reader";

export interface SentenceReaderRequest {
	readonly sourceKind: ReaderSourceKind;
	readonly sourceId: string;
	readonly title?: string;
	readonly markdown: string;
	readonly chatId?: string;
	readonly messageId?: string;
	readonly canAsk?: boolean;
	readonly canNote?: boolean;
	readonly canLogMistake?: boolean;
}

export const READER_CHAT_ONLY_MESSAGE = "Available inside a chat";

export interface ReaderCapabilities {
	readonly canAsk: boolean;
	readonly canNote: boolean;
	readonly canLogMistake: boolean;
}

/**
 * Capabilities derived from the opener context: Ask (Side Chat) and Note
 * (session notes) need a chat, while Log Mistake works everywhere now that
 * `LogMistakeDialog` is mounted in the root app shell. Explicit flags on the
 * request win over the `chatId` inference.
 */
export function deriveReaderCapabilities(
	request: Pick<SentenceReaderRequest, "chatId" | "canAsk" | "canNote" | "canLogMistake">,
): ReaderCapabilities {
	return {
		canAsk: request.canAsk ?? Boolean(request.chatId),
		canNote: request.canNote ?? Boolean(request.chatId),
		canLogMistake: request.canLogMistake ?? true,
	};
}

export function requestOpenSentenceReader(request: SentenceReaderRequest): void {
	if (typeof window === "undefined") return;
	if (!request.markdown.trim()) return;
	window.dispatchEvent(
		new CustomEvent<SentenceReaderRequest>(OPEN_SENTENCE_READER_EVENT, {
			detail: request,
		}),
	);
}
