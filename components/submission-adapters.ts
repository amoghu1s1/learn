import type { AnswerRequest, ChatInput, QuestionData } from "../src/core/index.ts";
import type { ImageContent } from "@earendil-works/pi-ai";
import { MAX_IMPORT_BODY_BYTES } from "@/lib/notes-import-limits";

export type CaptureClipboardSubmission = () => { files: readonly File[]; hide(): void; restore(): void; accepted(): void };

/** A refusal keeps both attempts' work, in the order it was entered. */
export const restoreSubmittedText = (sent: string, newer: string) => sent && newer ? `${sent}\n\n${newer}` : sent || newer;

export interface BuiltinSubmissionCapture {
	question: QuestionData;
	capture(): AnswerRequest;
	isCurrent(): boolean;
	captureImages?: CaptureClipboardSubmission;
}

export type PrepareBuiltinSubmission = (capture: BuiltinSubmissionCapture) => void;
export type RestoreClearedThinking = (settled: () => void) => void;
export type PrepareThinkingSubmission = (capture: () => string, clear: (captured: string) => RestoreClearedThinking | void, captureImages?: CaptureClipboardSubmission) => void;

/** The existing proxy bounds the encoded JSON request, not just each File. */
export function assertClipboardSubmissionFits(chatId: string, input: ChatInput): void {
	if (new Blob([JSON.stringify({ chatId, input })]).size > MAX_IMPORT_BODY_BYTES)
		throw new Error("The submission is too large. Remove an image or paste a smaller one. Your input has been kept.");
}

export async function encodeClipboardImages(files: readonly File[], signal: AbortSignal): Promise<ImageContent[]> {
	const images: ImageContent[] = [];
	for (const file of files) {
		signal.throwIfAborted();
		const data = await new Promise<string>((resolve, reject) => {
			const reader = new FileReader();
			const abort = () => reader.abort();
			reader.onloadend = () => {
				signal.removeEventListener("abort", abort);
				if (signal.aborted) return reject(signal.reason);
				const url = reader.result;
				const separator = typeof url === "string" ? url.indexOf(",") : -1;
				if (typeof url !== "string" || separator < 0) return reject(new Error("Could not read the pasted image. Your input has been kept."));
				resolve(url.slice(separator + 1));
			};
			signal.addEventListener("abort", abort, { once: true });
			try { reader.readAsDataURL(file); }
			catch (error) { signal.removeEventListener("abort", abort); reject(error); }
		});
		images.push({ type: "image", mimeType: file.type, data });
	}
	return images;
}
