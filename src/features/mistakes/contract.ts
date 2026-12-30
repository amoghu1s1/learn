/**
 * Shared browser-safe contracts & TypeBox schemas for the Mistakes vertical slice.
 * Zero Node imports — safe to import from both server routes/tools and UI components.
 */
import { Type, type Static } from "typebox";

export const MISTAKE_CAUSES = [
	"Misconception",
	"Mix-up",
	"Never learned",
	"Forgot",
	"Didn't apply",
	"Wrong steps",
	"Better method",
] as const;

export type MistakeCause = (typeof MISTAKE_CAUSES)[number];

export const MISTAKE_STATUSES = ["pending", "saved", "dismissed", "deleted"] as const;
export type MistakeStatus = (typeof MISTAKE_STATUSES)[number];

export const MISTAKE_SOURCE_KINDS = ["practice", "teach", "manual"] as const;
export type MistakeSourceKind = (typeof MISTAKE_SOURCE_KINDS)[number];

export const MISTAKE_UNDO_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export const mistakeCauseSchema = Type.Union(
	[
		Type.Literal("Misconception"),
		Type.Literal("Mix-up"),
		Type.Literal("Never learned"),
		Type.Literal("Forgot"),
		Type.Literal("Didn't apply"),
		Type.Literal("Wrong steps"),
		Type.Literal("Better method"),
	],
	{ description: "Root cause category for the mistake or missed opportunity." },
);

export const mistakeStatusSchema = Type.Union([
	Type.Literal("pending"),
	Type.Literal("saved"),
	Type.Literal("dismissed"),
	Type.Literal("deleted"),
]);

export const mistakeSourceKindSchema = Type.Union([
	Type.Literal("practice"),
	Type.Literal("teach"),
	Type.Literal("manual"),
]);

export const proposeMistakeInputSchema = Type.Object({
	concept: Type.String({
		minLength: 1,
		maxLength: 200,
		description: "Short concept label (e.g. 'Static friction on an incline').",
	}),
	cause: mistakeCauseSchema,
	whyHappened: Type.String({
		minLength: 1,
		maxLength: 1500,
		description: "First-person diagnosis of what happened and why that reasoning broke (e.g. 'I assumed...').",
	}),
	howToAvoid: Type.String({
		minLength: 1,
		maxLength: 1000,
		description: "Concrete cue + action rule for next time (e.g. 'When I see..., I will...').",
	}),
	subject: Type.Optional(
		Type.String({
			minLength: 1,
			maxLength: 80,
			description: "Subject bucket (defaults to 'General').",
		}),
	),
	topic: Type.Optional(Type.String({ maxLength: 160 })),
	problemStatement: Type.Optional(Type.String({ maxLength: 2000 })),
	pathNodeId: Type.Optional(Type.String({ maxLength: 200 })),
	originToolCallId: Type.Optional(Type.String({ maxLength: 200 })),
	missClass: Type.Optional(Type.String({ maxLength: 80 })),
	rung: Type.Optional(Type.String({ maxLength: 16 })),
});
export type ProposeMistakeInput = Static<typeof proposeMistakeInputSchema>;

export const createMistakeInputSchema = Type.Object({
	concept: Type.String({ minLength: 1, maxLength: 200 }),
	cause: mistakeCauseSchema,
	whyHappened: Type.String({ minLength: 1, maxLength: 1500 }),
	howToAvoid: Type.String({ minLength: 1, maxLength: 1000 }),
	subject: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
	sourceKind: Type.Optional(mistakeSourceKindSchema),
	status: Type.Optional(Type.Union([Type.Literal("pending"), Type.Literal("saved")])),
	chatId: Type.Optional(Type.Union([Type.String({ maxLength: 250 }), Type.Null()])),
	originToolCallId: Type.Optional(Type.Union([Type.String({ maxLength: 200 }), Type.Null()])),
	pathNodeId: Type.Optional(Type.Union([Type.String({ maxLength: 200 }), Type.Null()])),
	problemStatement: Type.Optional(Type.Union([Type.String({ maxLength: 2000 }), Type.Null()])),
	nodeIds: Type.Optional(Type.Array(Type.String({ maxLength: 200 }))),
	topic: Type.Optional(Type.Union([Type.String({ maxLength: 160 }), Type.Null()])),
	missClass: Type.Optional(Type.Union([Type.String({ maxLength: 80 }), Type.Null()])),
	rung: Type.Optional(Type.Union([Type.String({ maxLength: 16 }), Type.Null()])),
});
export type CreateMistakeInput = Static<typeof createMistakeInputSchema>;

export const updateMistakeInputSchema = Type.Object({
	status: Type.Optional(mistakeStatusSchema),
	subject: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
	concept: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
	cause: Type.Optional(mistakeCauseSchema),
	whyHappened: Type.Optional(Type.String({ minLength: 1, maxLength: 1500 })),
	howToAvoid: Type.Optional(Type.String({ minLength: 1, maxLength: 1000 })),
	problemStatement: Type.Optional(Type.Union([Type.String({ maxLength: 2000 }), Type.Null()])),
	pathNodeId: Type.Optional(Type.Union([Type.String({ maxLength: 200 }), Type.Null()])),
	nodeIds: Type.Optional(Type.Array(Type.String({ maxLength: 200 }))),
	topic: Type.Optional(Type.Union([Type.String({ maxLength: 160 }), Type.Null()])),
	missClass: Type.Optional(Type.Union([Type.String({ maxLength: 80 }), Type.Null()])),
	rung: Type.Optional(Type.Union([Type.String({ maxLength: 16 }), Type.Null()])),
});
export type UpdateMistakeInput = Static<typeof updateMistakeInputSchema>;

export const updateSubjectInputSchema = Type.Object({
	newName: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
	icon: Type.Optional(Type.Union([Type.String({ maxLength: 64 }), Type.Null()])),
	color: Type.Optional(Type.Union([Type.String({ maxLength: 32 }), Type.Null()])),
});
export type UpdateSubjectInput = Static<typeof updateSubjectInputSchema>;

export const listMistakesInputSchema = Type.Object({
	detail: Type.Optional(
		Type.Union([Type.Literal("summary"), Type.Literal("full")], {
			description: "Stage 1: 'summary' returns compact one-liners. Stage 2: pass 'ids' (or detail 'full') for complete entries.",
		}),
	),
	ids: Type.Optional(
		Type.Array(Type.String({ minLength: 1 }), {
			maxItems: 25,
			description: "Fetch full records for these exact mistake IDs.",
		}),
	),
	query: Type.Optional(Type.String({ maxLength: 200, description: "FTS5 search across concept, cause, notes, topic, and problem." })),
	subject: Type.Optional(Type.String({ maxLength: 80 })),
	cause: Type.Optional(mistakeCauseSchema),
	status: Type.Optional(mistakeStatusSchema),
	sourceKind: Type.Optional(mistakeSourceKindSchema),
	chatId: Type.Optional(Type.String({ maxLength: 250 })),
	pathNodeId: Type.Optional(Type.String({ maxLength: 200 })),
	limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
});
export type ListMistakesInput = Static<typeof listMistakesInputSchema>;

export interface MistakeRecord {
	readonly id: string;
	readonly status: MistakeStatus;
	readonly sourceKind: MistakeSourceKind;
	readonly chatId: string | null;
	readonly originToolCallId: string | null;
	readonly pathNodeId: string | null;
	readonly subject: string;
	readonly concept: string;
	readonly cause: MistakeCause;
	readonly whyHappened: string;
	readonly howToAvoid: string;
	readonly problemStatement: string | null;
	readonly nodeIds: string[];
	readonly topic: string | null;
	readonly missClass: string | null;
	readonly rung: string | null;
	readonly createdAt: string;
	readonly updatedAt: string;
	readonly deletedAt: string | null;
}

export interface MistakeSummaryItem {
	readonly id: string;
	readonly status: MistakeStatus;
	readonly sourceKind: MistakeSourceKind;
	readonly subject: string;
	readonly concept: string;
	readonly cause: MistakeCause;
	readonly topic: string | null;
	readonly pathNodeId: string | null;
	readonly createdAt: string;
}

export interface MistakeSubject {
	readonly name: string;
	readonly icon: string | null;
	readonly color: string | null;
	readonly count: number;
}

export interface MistakeFilter {
	readonly query?: string;
	readonly subject?: string;
	readonly cause?: MistakeCause;
	readonly status?: MistakeStatus;
	readonly sourceKind?: MistakeSourceKind;
	readonly chatId?: string;
	readonly pathNodeId?: string;
	readonly ids?: readonly string[];
	readonly includeDeleted?: boolean;
	readonly limit?: number;
}

export interface MistakeDrillPromptResult {
	readonly prompt: string;
	readonly mistakes: MistakeRecord[];
}
