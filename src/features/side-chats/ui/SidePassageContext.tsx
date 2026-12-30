"use client";

/**
 * The passage seam shared by the side-chat blocks and the inline-SVG figure:
 * `ChatTranscript` wraps one persisted teacher prose part in `SidePassage`
 * (messageId/partId), and consumers below it — notably the silent in-place
 * SVG repair, which locates the exact fence to patch — read it back.
 * Own module (not InlineSideChat) so `inline-svg-figure` can consume it
 * without an import cycle through MessageResponse/md-blocks.
 */
import { createContext, useContext, useMemo, type ReactNode } from "react";

export interface SidePassageValue {
	messageId: string;
	partId: string;
	/** False while the passage is still streaming (not yet in the record). */
	enabled: boolean;
}

export const SidePassageContext = createContext<SidePassageValue | null>(null);

/** Read the enclosing persisted teacher prose passage (messageId/partId), or null. */
export function useSidePassage(): SidePassageValue | null {
	return useContext(SidePassageContext);
}

/**
 * Marks one teacher prose part for its blocks (`ChatTranscript` wraps the part's
 * `MessageResponse` in this and passes `BlockComponent={SideAskBlock}`).
 */
export function SidePassage({
	messageId,
	partId,
	enabled,
	children,
}: SidePassageValue & { children: ReactNode }) {
	const value = useMemo(
		() => ({ messageId, partId, enabled }),
		[messageId, partId, enabled],
	);
	return (
		<SidePassageContext.Provider value={value}>
			{children}
		</SidePassageContext.Provider>
	);
}
