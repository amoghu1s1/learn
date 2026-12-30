"use client";

import { useEffect, useLayoutEffect } from "react";
import { isProviderKeyRefusal, type ChatInput, type ModelSlotName } from "@/src/core";

/**
 * Width tokens (wave-5 reskin, owner decision): the teaching PROSE spans the
 * full session width with a thin px-6 margin; the composer/question DOCK is
 * deliberately narrower (~46rem centered) per the reference. Same ELEMENT,
 * same place — width polish only.
 */
export const COLUMN = "lh-transcript-column mx-auto w-full";
export const DOCK = "lh-chat-dock mx-auto w-full max-w-[var(--lh-prose-width,46rem)] px-4";
export const MARGIN_GAP = 16;
export const MARGIN_MIN_W = 220;
export const GRADIENT_H = 96;
export const COLLAPSE_DIST = 96;
export const EXPAND_DIST = 16;

/** useLayoutEffect that is silent during SSR. */
export const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** The BYOK refusal envelope from the transport's error text. Exported pure for tests. */
export function parseModelsRefusal(message: string | undefined): ModelSlotName[] | null {
	if (!message) return null;
	try {
		const body = JSON.parse(message) as { code?: unknown; missing?: unknown };
		if (body.code === "models_not_configured" && Array.isArray(body.missing)
			&& body.missing.every((s) => typeof s === "string")) {
			return body.missing as ModelSlotName[];
		}
		return null;
	} catch {
		return null;
	}
}

/** The provider-key refusal's transport seam. Exported pure for tests. */
export function parseProviderKeyRefusal(message: string | undefined): boolean {
	if (!message) return false;
	try {
		const body = JSON.parse(message) as { code?: unknown; error?: unknown };
		return body.code === "provider_key_missing" && typeof body.error === "string" && isProviderKeyRefusal(body.error);
	} catch {
		return false;
	}
}

/** Retry sends no composer text. Retire the recovery draft synchronously. */
export function retryFailedResponse(
	send: (input: ChatInput) => void,
	submittedDraft: { current: string | null },
): void {
	submittedDraft.current = null;
	void send({ type: "retry" });
}

export type EscAbortTarget = "mermaid" | "plan" | "setup" | "question" | "problem" | "turn" | null;

/** Does the opening topic still owe its first send? */
export function initialPromptOwed(messages: readonly { role: string }[], prompt: string | undefined, hasImages = false): boolean {
	if (!prompt && !hasImages) return false;
	return !messages.some((m) => m.role === "user" || m.role === "assistant");
}

/** Layered-Esc priority decision. Pure for tests. */
export function escAbortTarget(s: {
	abortAsk: boolean;
	mermaidFocus: boolean;
	planOpen: boolean;
	setupOpen: boolean;
	pending: boolean;
	problem: boolean;
	busy: boolean;
}): EscAbortTarget {
	if (s.abortAsk) return null;
	if (s.mermaidFocus) return "mermaid";
	if (s.planOpen) return "plan";
	if (s.setupOpen) return "setup";
	if (s.pending) return "question";
	if (s.problem) return "problem";
	if (s.busy) return "turn";
	return null;
}

export function revealArrival(wasQuestion: boolean): { expanded: boolean; revealed: boolean } {
	return wasQuestion ? { expanded: true, revealed: true } : { expanded: false, revealed: false };
}

export function probeArrivalExpanded(isAtBottom: boolean): boolean {
	return isAtBottom;
}

export function shouldStampGeometryMute(nextH: number, prevH: number, pending: boolean): boolean {
	return pending && nextH > prevH + 1;
}

/** Gather live chat input fields in visual Tab order. */
export function cycleChatFields(): readonly HTMLElement[] {
	const pick = (sel: string) => Array.from(document.querySelectorAll<HTMLElement>(sel));
	return [
		...pick('[data-testid="reading-thinking-field"] [data-file-path-input]'),
		...pick('[data-testid="question-dock"] [data-file-path-input]'),
		...pick('[data-testid="coding-question-dock"] [data-file-path-input]'),
		...pick('[data-testid="practice-dock"] [data-file-path-input]'),
		...pick('[data-testid="composer"] [data-file-path-input]'),
	];
}
