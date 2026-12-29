"use client";

import { memo, type RefObject } from "react";
import { ChatSessionComposer } from "@/components/composer";
import type { ClipboardImageDraft } from "@/components/clipboard-images";
import type { useLearnerImageClipboard } from "@/components/learner-image-clipboard";
import { useChatStatus } from "./ChatSessionContext";

export interface ChatComposerProps {
	value: string;
	clipboard: ReturnType<typeof useLearnerImageClipboard>;
	revision: number;
	onChange: (value: string) => void;
	inputRef: RefObject<HTMLDivElement | null>;
	onSend: () => void;
	onStop: () => void;
	sendAllowed: boolean;
	dictationActive: boolean;
	onEscape?: () => void;
	nextProblem?: boolean;
	onNext?: () => void;
	placeholder?: string;
	busyOverride?: boolean;
}

/**
 * Primary chat composer dock wrapper.
 * Subscribes to `useChatStatus()` (NEVER `useChatMessages()`), so streamed
 * tokens never re-render the composer input.
 */
export const ChatComposer = memo(function ChatComposer({
	busyOverride,
	value,
	clipboard,
	revision,
	onChange,
	inputRef,
	onSend,
	onStop,
	sendAllowed,
	dictationActive,
	onEscape,
	nextProblem,
	onNext,
	placeholder,
}: ChatComposerProps) {
	const status = useChatStatus();
	const busy = busyOverride ?? status === "streaming";

	return (
		<ChatSessionComposer
			busy={busy}
			value={value}
			pendingInput={false}
			clipboard={clipboard}
			revision={revision}
			onChange={onChange}
			inputRef={inputRef}
			onSend={onSend}
			onStop={onStop}
			sendAllowed={sendAllowed}
			dictationActive={dictationActive}
			onEscape={onEscape}
			nextProblem={nextProblem}
			onNext={onNext}
			placeholder={placeholder}
		/>
	);
});

export type { ClipboardImageDraft };
