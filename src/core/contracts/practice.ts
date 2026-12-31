/**
 * Practice session contracts — dials, dock actions, wrap-up summary,
 * and Mistakes-seeded practice context.
 * Pure browser-safe types and helpers (zero node:* imports).
 */

export const PRACTICE_COACHING_LEVELS = ["socratic", "balanced", "direct"] as const;
export type PracticeCoachingLevel = (typeof PRACTICE_COACHING_LEVELS)[number];

export const PRACTICE_DEPTHS = ["recall", "adaptive", "deep"] as const;
export type PracticeDepth = (typeof PRACTICE_DEPTHS)[number];

export const PRACTICE_PRESENTATIONS = ["auto", "theory", "applied"] as const;
export type PracticePresentation = (typeof PRACTICE_PRESENTATIONS)[number];

export interface PracticeSessionMeta {
	coaching: PracticeCoachingLevel;
	depth: PracticeDepth;
	presentation: PracticePresentation;
	verifySolutions: boolean;
	/** Mistakes this drill targets (from ?mistakeIds=); resolved on wrap-up. */
	mistakeIds?: string[];
}

/** Sanitize linked-mistake ids: deduped non-empty trimmed strings, max 25. */
export function normalizeMistakeIds(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	const seen = new Set<string>();
	const out: string[] = [];
	for (const item of value) {
		if (typeof item !== "string") continue;
		const id = item.trim();
		if (!id || seen.has(id)) continue;
		seen.add(id);
		out.push(id);
		if (out.length >= 25) break;
	}
	return out;
}

export const DEFAULT_PRACTICE_META: PracticeSessionMeta = {
	coaching: "balanced",
	depth: "adaptive",
	presentation: "auto",
	verifySolutions: false,
};

export function isPracticeCoachingLevel(v: unknown): v is PracticeCoachingLevel {
	return v === "socratic" || v === "balanced" || v === "direct";
}

export function isPracticeDepth(v: unknown): v is PracticeDepth {
	return v === "recall" || v === "adaptive" || v === "deep";
}

export function isPracticePresentation(v: unknown): v is PracticePresentation {
	return v === "auto" || v === "theory" || v === "applied";
}

export function normalizePracticeMeta(
	raw?: Partial<PracticeSessionMeta> | null,
	defaults?: Partial<PracticeSessionMeta> | null,
): PracticeSessionMeta {
	const baseCoaching = isPracticeCoachingLevel(defaults?.coaching)
		? defaults.coaching
		: DEFAULT_PRACTICE_META.coaching;
	const baseDepth = isPracticeDepth(defaults?.depth)
		? defaults.depth
		: DEFAULT_PRACTICE_META.depth;
	const basePresentation = isPracticePresentation(defaults?.presentation)
		? defaults.presentation
		: DEFAULT_PRACTICE_META.presentation;
	const baseVerify = typeof defaults?.verifySolutions === "boolean"
		? defaults.verifySolutions
		: DEFAULT_PRACTICE_META.verifySolutions;
	// An explicitly-present list wins (empty clears); omitted preserves defaults.
	const mistakeIds = raw?.mistakeIds !== undefined
		? normalizeMistakeIds(raw.mistakeIds)
		: normalizeMistakeIds(defaults?.mistakeIds);

	return {
		coaching: isPracticeCoachingLevel(raw?.coaching) ? raw.coaching : baseCoaching,
		depth: isPracticeDepth(raw?.depth) ? raw.depth : baseDepth,
		presentation: isPracticePresentation(raw?.presentation) ? raw.presentation : basePresentation,
		verifySolutions: typeof raw?.verifySolutions === "boolean" ? raw.verifySolutions : baseVerify,
		...(mistakeIds.length > 0 ? { mistakeIds } : {}),
	};
}

export const PRACTICE_THINKING_ACTIONS = [
	"submit",
	"ask",
	"hint",
	"show-solution",
	"step-down",
	"flag-bad",
] as const;
export type PracticeThinkingAction = (typeof PRACTICE_THINKING_ACTIONS)[number];

export function isPracticeThinkingAction(v: unknown): v is PracticeThinkingAction {
	return typeof v === "string" && (PRACTICE_THINKING_ACTIONS as readonly string[]).includes(v);
}

export interface PracticeSummaryItem {
	area: string;
	note: string;
	targets: string[];
}

export interface PracticeSummaryData {
	summary: string;
	solid: PracticeSummaryItem[];
	needsPractice: PracticeSummaryItem[];
	remedialTeach: PracticeSummaryItem[];
}

export interface MistakeSeedItem {
	id: string;
	question: string;
	errorType?: string;
	topic?: string;
	whatYouDid?: string;
	rule?: string;
	sessionTitle?: string;
}
