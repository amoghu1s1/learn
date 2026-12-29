/** Private read-only bridges to the actual mounted input owners; never a second state model. */
import type { QuestionData } from "@/src/core";

export interface ViewReaderRef<T> {
	current: (() => T) | null;
	changed?(): void;
}

export interface NativeQuestionViewState {
	question: QuestionData;
	draft: {
		values?: string[];
		other?: string;
		otherSelected?: boolean;
		text?: string;
		thinking?: string;
		confidence?: number;
		dontKnow?: boolean;
	};
}
