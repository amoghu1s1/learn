import type { ClientFeature } from "../../client-types.ts";

/**
 * Browser-safe client registration for the Universal Sentence Reader.
 * The overlay itself is mounted globally in `client/App.tsx` and triggered
 * via `requestOpenSentenceReader(...)`.
 */
export const sentenceReaderClient: ClientFeature = {
	id: "sentence-reader",
};

export {
	OPEN_SENTENCE_READER_EVENT,
	requestOpenSentenceReader,
	type SentenceReaderRequest,
} from "./reader-events.ts";
export { SentenceReaderOverlay } from "./SentenceReaderOverlay.tsx";
