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
