/**
 * Shared browser-safe contracts & TypeBox schemas for the Readings vertical slice.
 * Zero Node imports — safe to import from both server routes/tools and UI components.
 *
 * Doctrine fence: Readings are opt-in companion documents. They never steer a
 * lesson and never count as evidence of understanding. Nothing about a reading
 * writes to the Knowledge Graph or mastery ledgers.
 */
import { Type, type Static } from "typebox";

export const READING_KINDS = ["primer", "overview", "deep-dive", "recap", "node"] as const;
export type ReadingKind = (typeof READING_KINDS)[number];

export const READING_STATUSES = ["generating", "ready", "failed"] as const;
export type ReadingStatus = (typeof READING_STATUSES)[number];

export const SUGGEST_READING_TOOL = "suggest_reading";

export const READING_KIND_LABEL: Readonly<Record<ReadingKind, string>> = {
	primer: "Primer",
	overview: "Overview",
	"deep-dive": "Deep dive",
	recap: "Recap",
	node: "Node reading",
};

export const TRANSCRIPT_BUDGET: Readonly<Record<ReadingKind, number>> = {
	recap: 160_000,
	"deep-dive": 60_000,
	primer: 30_000,
	overview: 30_000,
	node: 0,
};

export const MAX_REQUEST_CHARS = 2_000;
export const MAX_PASSAGE_CHARS = 4_000;
export const MAX_TOPIC_CHARS = 500;
export const MAX_DISCUSSION_MESSAGE_CHARS = 4_000;

export const readingKindSchema = Type.Union([
	Type.Literal("primer"),
	Type.Literal("overview"),
	Type.Literal("deep-dive"),
	Type.Literal("recap"),
	Type.Literal("node"),
]);

export const readingStatusSchema = Type.Union([
	Type.Literal("generating"),
	Type.Literal("ready"),
	Type.Literal("failed"),
]);

export interface ReadingPropositionSnapshot {
	readonly id: string;
	readonly name: string;
	readonly statement: string;
}

export interface ReadingMistakeSnapshot {
	readonly id: string;
	readonly subject: string;
	readonly concept: string;
	readonly cause: string;
	readonly whyHappened: string;
	readonly howToAvoid: string;
	readonly problemStatement?: string | null;
	readonly topic?: string | null;
}

export interface ReadingPathNodeSnapshot {
	readonly id: string;
	readonly title?: string;
	readonly summary?: string;
}

/**
 * Everything the reading generator was given, frozen at creation.
 * Later plan rewrites, chat deletions, mistake edits, or graph changes
 * never shift the ground under an existing reading.
 */
export interface ReadingSnapshot {
	readonly kind: ReadingKind;
	readonly capturedAt: string;
	readonly sessionTitle?: string;
	readonly assessment?: string;
	readonly plan?: string;
	readonly focus?: { readonly title: string; readonly summary?: string };
	readonly upcoming?: readonly string[];
	readonly planNodes?: readonly { readonly id: string; readonly title: string }[];
	readonly transcript?: string;
	readonly transcriptTrimmed?: boolean;
	readonly propositions?: readonly ReadingPropositionSnapshot[];
	readonly chains?: readonly string[];
	readonly mistake?: ReadingMistakeSnapshot;
	readonly pathNode?: ReadingPathNodeSnapshot;
	readonly passage?: string;
	readonly messageId?: string;
	readonly topic?: string;
	readonly request?: string;
}

export interface ReadingRecord {
	readonly id: string;
	readonly kind: ReadingKind;
	readonly title: string;
	readonly status: ReadingStatus;
	readonly chatId: string | null;
	readonly pathNodeId: string | null;
	readonly mistakeId: string | null;
	/** Read-only backlink metadata, populated by LEFT JOINs in the store (detail responses). */
	readonly mistakeConcept?: string | null;
	readonly mistakeStatus?: string | null;
	readonly pathId?: string | null;
	readonly pathNodeTitle?: string | null;
	/** Graph node ids this reading was generated from (derived from snapshot propositions). */
	readonly nodeIds?: readonly string[];
	readonly snapshot: ReadingSnapshot;
	readonly contentMd: string;
	readonly errorText: string | null;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export interface ReadingSummaryItem {
	readonly id: string;
	readonly kind: ReadingKind;
	readonly title: string;
	readonly status: ReadingStatus;
	readonly chatId: string | null;
	readonly pathNodeId: string | null;
	readonly mistakeId: string | null;
	readonly createdAt: string;
	readonly updatedAt: string;
	readonly snippet?: string;
}

export interface ReadingFilter {
	readonly query?: string;
	readonly kind?: ReadingKind;
	readonly status?: ReadingStatus;
	readonly chatId?: string;
	readonly pathNodeId?: string;
	readonly mistakeId?: string;
	readonly limit?: number;
}

export const discussionRoleSchema = Type.Union([Type.Literal("user"), Type.Literal("assistant")]);
export type DiscussionMessageRole = Static<typeof discussionRoleSchema>;

export interface ReadingDiscussionMessage {
	readonly id: string;
	readonly role: DiscussionMessageRole;
	readonly content: string;
	readonly createdAt: string;
}

export interface ReadingDiscussionRecord {
	readonly id: string;
	readonly readingId: string;
	readonly passageQuote: string;
	readonly messages: ReadingDiscussionMessage[];
	readonly createdAt: string;
	readonly updatedAt: string;
}

export const generateReadingInputSchema = Type.Object({
	kind: Type.Optional(readingKindSchema),
	title: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
	chatId: Type.Optional(Type.String({ minLength: 1, maxLength: 250 })),
	planNodeId: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
	messageId: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
	passage: Type.Optional(Type.String({ minLength: 1, maxLength: MAX_PASSAGE_CHARS })),
	pathNodeId: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
	mistakeId: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
	topic: Type.Optional(Type.String({ minLength: 1, maxLength: MAX_TOPIC_CHARS })),
	request: Type.Optional(Type.String({ minLength: 1, maxLength: MAX_REQUEST_CHARS })),
	nodeIds: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { maxItems: 64 })),
});
export type GenerateReadingInput = Static<typeof generateReadingInputSchema>;

export const createDiscussionInputSchema = Type.Object({
	passageQuote: Type.String({ minLength: 1, maxLength: MAX_PASSAGE_CHARS }),
	question: Type.Optional(Type.String({ minLength: 1, maxLength: MAX_DISCUSSION_MESSAGE_CHARS })),
});
export type CreateDiscussionInput = Static<typeof createDiscussionInputSchema>;

export const addDiscussionMessageInputSchema = Type.Object({
	content: Type.String({ minLength: 1, maxLength: MAX_DISCUSSION_MESSAGE_CHARS }),
});
export type AddDiscussionMessageInput = Static<typeof addDiscussionMessageInputSchema>;

export const suggestReadingInputSchema = Type.Object({
	kind: Type.Union([
		Type.Literal("primer"),
		Type.Literal("overview"),
		Type.Literal("deep-dive"),
		Type.Literal("recap"),
	]),
	title: Type.String({
		minLength: 1,
		maxLength: 160,
		description: "Short title for the offer card, e.g. 'Where the chain rule comes from'.",
	}),
	why: Type.String({
		minLength: 1,
		maxLength: 400,
		description: "One sentence to the learner: what the reading would add outside the main lesson path.",
	}),
	planNodeId: Type.Optional(
		Type.String({
			minLength: 1,
			maxLength: 200,
			description: "Optional plan node slug for deep-dive offers.",
		}),
	),
	passage: Type.Optional(
		Type.String({
			minLength: 1,
			maxLength: MAX_PASSAGE_CHARS,
			description: "Optional quoted passage for deep-dive offers.",
		}),
	),
});
export type SuggestReadingInput = Static<typeof suggestReadingInputSchema>;

export interface SuggestReadingOfferPayload {
	readonly offered: true;
	readonly generated: false;
	readonly kind: "primer" | "overview" | "deep-dive" | "recap";
	readonly title: string;
	readonly why: string;
	readonly chatId: string;
	readonly planNodeId: string | null;
	readonly passage: string | null;
}

export function isReadingKind(v: unknown): v is ReadingKind {
	return typeof v === "string" && (READING_KINDS as readonly string[]).includes(v);
}

export function isReadingStatus(v: unknown): v is ReadingStatus {
	return typeof v === "string" && (READING_STATUSES as readonly string[]).includes(v);
}

export function inferReadingKind(input: GenerateReadingInput): ReadingKind {
	if (input.kind) return input.kind;
	if (input.mistakeId || input.passage || input.planNodeId) return "deep-dive";
	if (input.pathNodeId) return "primer";
	if (input.nodeIds && input.nodeIds.length > 0) return "node";
	if (input.chatId) return "recap";
	return "overview";
}

export function provisionalReadingTitle(
	kind: ReadingKind,
	ctx: {
		title?: string;
		focus?: string;
		passage?: string;
		sessionTitle?: string;
		topic?: string;
		mistakeConcept?: string;
		pathNodeTitle?: string;
		propositions?: readonly ReadingPropositionSnapshot[];
	},
): string {
	if (ctx.title?.trim()) return ctx.title.trim().slice(0, 200);
	const clip = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
	if (ctx.mistakeConcept) return `Deep dive: ${clip(ctx.mistakeConcept)}`;
	if (ctx.pathNodeTitle) return `${READING_KIND_LABEL[kind]}: ${clip(ctx.pathNodeTitle)}`;
	switch (kind) {
		case "primer":
			return `Primer: ${clip(ctx.topic ?? ctx.sessionTitle ?? "this lesson")}`;
		case "overview":
			return `Overview: ${clip(ctx.topic ?? ctx.sessionTitle ?? "this topic")}`;
		case "recap":
			return `Recap: ${clip(ctx.sessionTitle ?? "session")}`;
		case "deep-dive":
			if (ctx.focus) return `Deep dive: ${clip(ctx.focus)}`;
			return `Deep dive: “${clip(ctx.passage ?? ctx.topic ?? "passage", 48)}”`;
		case "node": {
			const names = (ctx.propositions ?? []).map((p) => p.name);
			if (names.length === 0) return "Node reading";
			return `Deep dive: ${clip(names.slice(0, 3).join(", ") + (names.length > 3 ? ` +${names.length - 3}` : ""))}`;
		}
	}
}

export function budgetTranscript(markdown: string, budget: number): { text: string; trimmed: boolean } {
	if (budget <= 0) return { text: "", trimmed: markdown.length > 0 };
	if (markdown.length <= budget) return { text: markdown, trimmed: false };
	const head = Math.floor(budget * 0.2);
	const tail = budget - head;
	return {
		text: `${markdown.slice(0, head)}\n\n[… ${markdown.length - budget} characters of the middle of the session omitted …]\n\n${markdown.slice(markdown.length - tail)}`,
		trimmed: true,
	};
}

export function summarizeReadingRecord(record: ReadingRecord, snippet?: string): ReadingSummaryItem {
	return {
		id: record.id,
		kind: record.kind,
		title: record.title,
		status: record.status,
		chatId: record.chatId,
		pathNodeId: record.pathNodeId,
		mistakeId: record.mistakeId,
		createdAt: record.createdAt,
		updatedAt: record.updatedAt,
		...(snippet ? { snippet } : {}),
	};
}

export function deepFreezeSnapshot(snapshot: ReadingSnapshot): ReadingSnapshot {
	return JSON.parse(JSON.stringify(snapshot)) as ReadingSnapshot;
}
