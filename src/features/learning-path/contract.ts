/**
 * Learning Paths vertical slice — shared TypeBox contracts and TypeScript types.
 * Zero Node imports so both server and client slices can import this module.
 */
import { Type, type Static } from "typebox";

// ─── Taxonomy & Status Enums ────────────────────────────────────────────────

export const NODE_TYPES = [
	"holistic",
	"concept",
	"contrast",
	"skill",
	"checkpoint",
	"bridge",
] as const;
export type NodeType = (typeof NODE_TYPES)[number];

/** Ungated epistemic statuses — learners may open any node in any order. */
export const NODE_STATUSES = ["unstarted", "in_progress", "consolidated"] as const;
export type NodeStatus = (typeof NODE_STATUSES)[number];

export const PIVOT_TYPES = ["bridge", "contrast", "skill", "holistic"] as const;
export type PivotType = (typeof PIVOT_TYPES)[number];

export const PIVOT_STATUSES = ["pending", "accepted", "dismissed"] as const;
export type PivotStatus = (typeof PIVOT_STATUSES)[number];

export const ARTIFACT_TYPES = [
	"micro_code",
	"relational_map",
	"encoding_exercise",
	"derivation_trace",
	"retrieval_cue",
	"none",
] as const;
export type ArtifactType = (typeof ARTIFACT_TYPES)[number];

export const CANONICAL_REF_KINDS = ["textbook", "course", "specification"] as const;
export type CanonicalRefKind = (typeof CANONICAL_REF_KINDS)[number];

// ─── TypeBox Helpers ────────────────────────────────────────────────────────

const litUnion = <T extends readonly string[]>(values: T) =>
	Type.Union(
		values.map((v) => Type.Literal(v)) as [
			ReturnType<typeof Type.Literal<T[number]>>,
			...ReturnType<typeof Type.Literal<T[number]>>[],
		],
	);

export const nodeTypeSchema = litUnion(NODE_TYPES);
export const nodeStatusSchema = litUnion(NODE_STATUSES);
export const pivotTypeSchema = litUnion(PIVOT_TYPES);
export const pivotStatusSchema = litUnion(PIVOT_STATUSES);
export const artifactTypeSchema = litUnion(ARTIFACT_TYPES);
export const canonicalRefKindSchema = litUnion(CANONICAL_REF_KINDS);

// ─── Source Spine & Artifact Config ─────────────────────────────────────────

export const sourceSpineEntrySchema = Type.Object({
	title: Type.String({ minLength: 1, maxLength: 300 }),
	kind: Type.Optional(Type.String({ maxLength: 60 })),
	author: Type.Optional(Type.String({ maxLength: 200 })),
	edition: Type.Optional(Type.String({ maxLength: 120 })),
	refId: Type.Optional(Type.String({ maxLength: 1024 })),
	url: Type.Optional(Type.String({ maxLength: 2000 })),
	notes: Type.Optional(Type.String({ maxLength: 2000 })),
});
export type SourceSpineEntry = Static<typeof sourceSpineEntrySchema>;

export const artifactConfigSchema = Type.Object({
	type: artifactTypeSchema,
	instructions: Type.Optional(Type.String({ maxLength: 2000 })),
});
export type ArtifactConfig = Static<typeof artifactConfigSchema>;

export const proposedNodeSchema = Type.Object({
	moduleIdx: Type.Optional(Type.Integer({ minimum: 0 })),
	nodeIdx: Type.Optional(Type.Integer({ minimum: 0 })),
	type: nodeTypeSchema,
	title: Type.String({ minLength: 1, maxLength: 300 }),
	goal: Type.Optional(Type.String({ maxLength: 4000 })),
	anchor: Type.Optional(Type.String({ maxLength: 1000 })),
	preRead: Type.Optional(Type.String({ maxLength: 1000 })),
	interleaveIds: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 128 }))),
	artifactConfig: Type.Optional(Type.Union([artifactConfigSchema, Type.Null()])),
});
export type ProposedNode = Static<typeof proposedNodeSchema>;

// ─── Persisted Records ──────────────────────────────────────────────────────

export interface LearningPathRecord {
	readonly id: string;
	readonly title: string;
	readonly goal: string;
	readonly sourceSpine: SourceSpineEntry[];
	readonly modules?: LearningPathModuleSummary[];
	readonly architectChatId: string | null;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export interface LearningPathModuleSummary {
	readonly idx: number;
	readonly title: string;
	readonly goal?: string;
}

export const learningPathModuleSchema = Type.Object({
	idx: Type.Optional(Type.Integer({ minimum: 0 })),
	moduleIdx: Type.Optional(Type.Integer({ minimum: 0 })),
	title: Type.String({ minLength: 1, maxLength: 300 }),
	goal: Type.Optional(Type.String({ maxLength: 4000 })),
});
export type LearningPathModuleInput = Static<typeof learningPathModuleSchema>;

export interface LearningPathNodeRecord {
	readonly id: string;
	readonly pathId: string;
	readonly moduleIdx: number;
	readonly nodeIdx: number;
	readonly type: NodeType;
	readonly title: string;
	readonly goal: string;
	readonly anchor: string;
	readonly preRead: string;
	readonly interleaveIds: string[];
	readonly artifactConfig: ArtifactConfig | null;
	readonly status: NodeStatus;
	readonly updatedAt: string;
	/** Unresolved (pending/saved) Mistakes linked to this node; enriched read-only by the store. */
	readonly unresolvedMistakeCount?: number;
}

export interface LearningPathChatLink {
	readonly chatId: string;
	readonly pathId: string;
	readonly nodeId: string;
}

export interface LearningPathPivotRecord {
	readonly id: string;
	readonly pathId: string;
	readonly nodeId: string | null;
	readonly chatId: string | null;
	readonly pivotType: PivotType | string;
	readonly diagnosis: string;
	readonly proposedNode: ProposedNode | null;
	readonly insertedNodeId?: string | null;
	readonly status: PivotStatus;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export interface LearningPathArtifactRecord {
	readonly id: string;
	readonly pathId: string;
	readonly nodeId: string;
	readonly chatId: string | null;
	readonly kind: string;
	readonly title: string;
	readonly contentMd: string;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export interface LearningPathListItem extends LearningPathRecord {
	readonly nodeCount: number;
	readonly statusCounts: Readonly<Record<NodeStatus, number>>;
	readonly pendingPivotCount: number;
	/** Distinct module indexes present in this path (read-only, derived from nodes). */
	readonly moduleCount?: number;
	/** Real module titles when present in path metadata/nodes (read-only, derived by the store). */
	readonly modules?: LearningPathModuleSummary[];
	/** Total unresolved Mistakes watchpoints across this path's nodes (read-only). */
	readonly watchpointCount?: number;
}

export interface LearningPathDetail extends LearningPathRecord {
	readonly nodes: LearningPathNodeRecord[];
	readonly pivots: LearningPathPivotRecord[];
	readonly artifacts: LearningPathArtifactRecord[];
	readonly chatLinks: LearningPathChatLink[];
	readonly moduleCount?: number;
	readonly modules?: LearningPathModuleSummary[];
	readonly watchpointCount?: number;
}

export interface ChatLinkContext {
	readonly chatId: string;
	readonly path: LearningPathRecord;
	readonly node: LearningPathNodeRecord;
}

export interface NodePracticeSummary {
	readonly chatId: string;
	readonly title: string;
	readonly rungDistribution: Readonly<Record<string, number>>;
	readonly statusDistribution?: { solid: number; shaky: number; missed: number };
	readonly targetCount: number;
	readonly resolvedTargetCount: number;
	readonly attemptCount: number;
	readonly missCount: number;
	readonly retestQueueCount: number;
}

export interface NodeMistakeSummary {
	readonly id: string;
	readonly status: string;
	readonly subject: string;
	readonly concept: string;
	readonly cause: string;
	readonly whyHappened: string;
	readonly howToAvoid: string;
	readonly topic: string | null;
	readonly rung: string | null;
	readonly createdAt: string;
}

export interface NodeReadingSummary {
	readonly id: string;
	readonly kind: string;
	readonly title: string;
	readonly status: string;
	readonly createdAt: string;
}

export interface NodeCommandCenter {
	readonly node: LearningPathNodeRecord;
	readonly pathTitle: string;
	readonly linkedChats: Array<{
		readonly chatId: string;
		readonly title: string;
		readonly kind: string;
		readonly updatedAt: string;
	}>;
	readonly practiceSummaries: NodePracticeSummary[];
	readonly unresolvedMistakes: NodeMistakeSummary[];
	readonly readings: NodeReadingSummary[];
	readonly pendingPivots: LearningPathPivotRecord[];
	readonly artifacts: LearningPathArtifactRecord[];
}

export interface PathHealthSummary {
	readonly pathId: string;
	readonly title: string;
	readonly totalNodes: number;
	readonly moduleCount?: number;
	readonly modules?: LearningPathModuleSummary[];
	readonly watchpointCount?: number;
	readonly statusCounts: Readonly<Record<NodeStatus, number>>;
	readonly pendingPivotCount: number;
	readonly practiceRungs: Readonly<Record<string, number>>;
	readonly totalPracticeAttempts: number;
	readonly totalPracticeMisses: number;
	readonly mistakesByCause: Readonly<Record<string, number>>;
	readonly mistakesByNode: Array<{
		readonly nodeId: string | null;
		readonly nodeTitle: string | null;
		readonly count: number;
		readonly causes: Readonly<Record<string, number>>;
	}>;
}

// ─── Mutation Input Schemas ─────────────────────────────────────────────────

export const createNodeInputSchema = Type.Object({
	id: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
	moduleIdx: Type.Optional(Type.Integer({ minimum: 0 })),
	nodeIdx: Type.Optional(Type.Integer({ minimum: 0 })),
	type: nodeTypeSchema,
	title: Type.String({ minLength: 1, maxLength: 300 }),
	goal: Type.Optional(Type.String({ maxLength: 4000 })),
	anchor: Type.Optional(Type.String({ maxLength: 1000 })),
	preRead: Type.Optional(Type.String({ maxLength: 1000 })),
	interleaveIds: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 128 }))),
	artifactConfig: Type.Optional(Type.Union([artifactConfigSchema, Type.Null()])),
	status: Type.Optional(nodeStatusSchema),
});
export type CreateNodeInput = Static<typeof createNodeInputSchema>;

export const updateNodeInputSchema = Type.Object({
	moduleIdx: Type.Optional(Type.Integer({ minimum: 0 })),
	nodeIdx: Type.Optional(Type.Integer({ minimum: 0 })),
	type: Type.Optional(nodeTypeSchema),
	title: Type.Optional(Type.String({ minLength: 1, maxLength: 300 })),
	goal: Type.Optional(Type.String({ maxLength: 4000 })),
	anchor: Type.Optional(Type.String({ maxLength: 1000 })),
	preRead: Type.Optional(Type.String({ maxLength: 1000 })),
	interleaveIds: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 128 }))),
	artifactConfig: Type.Optional(Type.Union([artifactConfigSchema, Type.Null()])),
	status: Type.Optional(nodeStatusSchema),
});
export type UpdateNodeInput = Static<typeof updateNodeInputSchema>;

export const createPathInputSchema = Type.Object({
	id: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
	title: Type.String({ minLength: 1, maxLength: 300 }),
	goal: Type.Optional(Type.String({ maxLength: 4000 })),
	sourceSpine: Type.Optional(Type.Array(sourceSpineEntrySchema)),
	modules: Type.Optional(Type.Array(learningPathModuleSchema)),
	architectChatId: Type.Optional(Type.Union([Type.String({ minLength: 1, maxLength: 128 }), Type.Null()])),
	nodes: Type.Optional(Type.Array(createNodeInputSchema)),
});
export type CreatePathInput = Static<typeof createPathInputSchema>;

export const updatePathInputSchema = Type.Object({
	title: Type.Optional(Type.String({ minLength: 1, maxLength: 300 })),
	goal: Type.Optional(Type.String({ maxLength: 4000 })),
	sourceSpine: Type.Optional(Type.Array(sourceSpineEntrySchema)),
	modules: Type.Optional(Type.Array(learningPathModuleSchema)),
	architectChatId: Type.Optional(Type.Union([Type.String({ minLength: 1, maxLength: 128 }), Type.Null()])),
	removeNodeIds: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 128 }))),
});
export type UpdatePathInput = Static<typeof updatePathInputSchema>;

export const createPivotInputSchema = Type.Object({
	pathId: Type.String({ minLength: 1, maxLength: 128 }),
	nodeId: Type.Optional(Type.Union([Type.String({ minLength: 1, maxLength: 128 }), Type.Null()])),
	pivotType: Type.String({ minLength: 1, maxLength: 80 }),
	diagnosis: Type.String({ minLength: 1, maxLength: 4000 }),
	proposedNode: Type.Optional(Type.Union([proposedNodeSchema, Type.Null()])),
});
export type CreatePivotInput = Static<typeof createPivotInputSchema>;

export const resolvePivotInputSchema = Type.Object({
	decision: Type.Union([Type.Literal("accepted"), Type.Literal("dismissed")]),
	insertProposedNode: Type.Optional(Type.Boolean()),
});
export type ResolvePivotInput = Static<typeof resolvePivotInputSchema>;

export const createArtifactInputSchema = Type.Object({
	kind: Type.String({ minLength: 1, maxLength: 80 }),
	title: Type.String({ minLength: 1, maxLength: 300 }),
	contentMd: Type.Optional(Type.String({ maxLength: 200_000 })),
	chatId: Type.Optional(Type.Union([Type.String({ minLength: 1, maxLength: 128 }), Type.Null()])),
});
export type CreateArtifactInput = Static<typeof createArtifactInputSchema>;

export const startNodeChatInputSchema = Type.Object({
	kind: Type.Union([Type.Literal("teach"), Type.Literal("practice")]),
	title: Type.Optional(Type.String({ minLength: 1, maxLength: 300 })),
});
export type StartNodeChatInput = Static<typeof startNodeChatInputSchema>;

export const linkNodeChatInputSchema = Type.Object({
	chatId: Type.String({ minLength: 1, maxLength: 128 }),
	kind: Type.Optional(Type.String({ maxLength: 60 })),
	title: Type.Optional(Type.String({ maxLength: 300 })),
});
export type LinkNodeChatInput = Static<typeof linkNodeChatInputSchema>;

// ─── Tool Input Schemas ─────────────────────────────────────────────────────

export const createLearningPathToolSchema = Type.Object({
	title: Type.String({ minLength: 1, maxLength: 300 }),
	goal: Type.String({ minLength: 1, maxLength: 4000 }),
	sourceSpine: Type.Optional(Type.Array(sourceSpineEntrySchema)),
	modules: Type.Optional(Type.Array(learningPathModuleSchema)),
	nodes: Type.Array(createNodeInputSchema, { minItems: 1 }),
});

export const updateLearningPathToolSchema = Type.Object({
	pathId: Type.String({ minLength: 1, maxLength: 128 }),
	title: Type.Optional(Type.String({ minLength: 1, maxLength: 300 })),
	goal: Type.Optional(Type.String({ maxLength: 4000 })),
	sourceSpine: Type.Optional(Type.Array(sourceSpineEntrySchema)),
	modules: Type.Optional(Type.Array(learningPathModuleSchema)),
	addNodes: Type.Optional(Type.Array(createNodeInputSchema)),
	removeNodeIds: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 128 }))),
	updateNodes: Type.Optional(
		Type.Array(
			Type.Object({
				id: Type.String({ minLength: 1, maxLength: 128 }),
				patch: updateNodeInputSchema,
			}),
		),
	),
});

export const proposePivotToolSchema = Type.Object({
	pathId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
	nodeId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
	pivotType: pivotTypeSchema,
	diagnosis: Type.String({ minLength: 1, maxLength: 4000 }),
	proposedNode: Type.Optional(proposedNodeSchema),
});

export const getPathHealthToolSchema = Type.Object({
	pathId: Type.String({ minLength: 1, maxLength: 128 }),
});

export const getNodeBriefToolSchema = Type.Object({});

export const setNodeStatusToolSchema = Type.Object({
	status: nodeStatusSchema,
});

export const savePathArtifactToolSchema = Type.Object({
	kind: Type.String({ minLength: 1, maxLength: 80 }),
	title: Type.String({ minLength: 1, maxLength: 300 }),
	contentMd: Type.String({ maxLength: 200_000 }),
});

export const getLearningPathToolSchema = Type.Object({
	pathId: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
	id: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
});
export const listPathSourcesToolSchema = Type.Object({
	pathId: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
});
export const readPathSourceChunkToolSchema = Type.Object({
	pathId: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
	refId: Type.Optional(Type.String({ minLength: 1, maxLength: 1024 })),
	sourceId: Type.Optional(Type.String({ minLength: 1, maxLength: 1024 })),
	filePath: Type.Optional(Type.String({ minLength: 1, maxLength: 1024 })),
	offsetLines: Type.Optional(Type.Integer({ minimum: 0 })),
	limitLines: Type.Optional(Type.Integer({ minimum: 1, maximum: 500 })),
	offset: Type.Optional(Type.Integer({ minimum: 0 })),
	limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100000 })),
});
export const listPathReadingsToolSchema = Type.Object({
	pathId: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
});
export const readReadingChunkToolSchema = Type.Object({
	readingId: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
	id: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
	offsetLines: Type.Optional(Type.Integer({ minimum: 0 })),
	limitLines: Type.Optional(Type.Integer({ minimum: 1, maximum: 500 })),
	offset: Type.Optional(Type.Integer({ minimum: 0 })),
	limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100000 })),
});
export const logPathErrorToolSchema = Type.Object({
	concept: Type.Optional(Type.String({ minLength: 1, maxLength: 300 })),
	summary: Type.Optional(Type.String({ maxLength: 2000 })),
	category: Type.Optional(Type.String({ maxLength: 128 })),
	cause: Type.Optional(Type.String({ maxLength: 128 })),
	whyHappened: Type.Optional(Type.String({ maxLength: 2000 })),
	howToAvoid: Type.Optional(Type.String({ maxLength: 2000 })),
	notes: Type.Optional(Type.String({ maxLength: 2000 })),
	diagnosis: Type.Optional(Type.String({ maxLength: 2000 })),
	subject: Type.Optional(Type.String({ maxLength: 128 })),
	topic: Type.Optional(Type.String({ maxLength: 300 })),
	problemStatement: Type.Optional(Type.String({ maxLength: 4000 })),
});

// ─── Small Type Guards ──────────────────────────────────────────────────────

export function isNodeType(value: unknown): value is NodeType {
	return typeof value === "string" && (NODE_TYPES as readonly string[]).includes(value);
}

export function isNodeStatus(value: unknown): value is NodeStatus {
	return typeof value === "string" && (NODE_STATUSES as readonly string[]).includes(value);
}

export function isPivotStatus(value: unknown): value is PivotStatus {
	return typeof value === "string" && (PIVOT_STATUSES as readonly string[]).includes(value);
}
