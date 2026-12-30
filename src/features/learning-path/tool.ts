/**
 * Agent-facing tools for Learning Paths, strictly scoped by chat kind & link:
 * - When `kind === "architect"`:
 *     `create_learning_path`, `update_learning_path`, `propose_pivot`, `get_path_health`
 * - When `kind === "teach" || kind === "practice"` AND `learning_path_chats` links `chatId`:
 *     `get_node_brief`, `set_node_status`, `propose_pivot`, `save_path_artifact`
 * - Otherwise (unlinked Teach/Practice chat): `{}` (zero tool/prompt bloat).
 */
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { ChatKind } from "../../core/contracts/chat.ts";
import { invalidInputResult } from "../../agent/tool-execute.ts";
import {
	createLearningPathToolSchema,
	getNodeBriefToolSchema,
	getPathHealthToolSchema,
	proposePivotToolSchema,
	savePathArtifactToolSchema,
	setNodeStatusToolSchema,
	updateLearningPathToolSchema,
} from "./contract.ts";
import { buildChildBriefPrompt } from "./framework.ts";
import type { LearningPathStore } from "./store.ts";

export const CREATE_LEARNING_PATH_TOOL = "create_learning_path";
export const UPDATE_LEARNING_PATH_TOOL = "update_learning_path";
export const PROPOSE_PIVOT_TOOL = "propose_pivot";
export const GET_PATH_HEALTH_TOOL = "get_path_health";
export const GET_NODE_BRIEF_TOOL = "get_node_brief";
export const SET_NODE_STATUS_TOOL = "set_node_status";
export const SAVE_PATH_ARTIFACT_TOOL = "save_path_artifact";

export interface LearningPathToolContext {
	readonly store: LearningPathStore;
	readonly chatId: string;
	readonly kind: ChatKind;
}

function jsonToolResult(details: unknown) {
	return {
		content: [{ type: "text" as const, text: JSON.stringify(details, null, 2) }],
		details,
	};
}

function createArchitectTools(store: LearningPathStore, chatId: string): Record<string, AgentTool<any>> {
	const createPathTool: AgentTool<typeof createLearningPathToolSchema> = {
		name: CREATE_LEARNING_PATH_TOOL,
		label: CREATE_LEARNING_PATH_TOOL,
		description: "Create a new Learning Path with a canonical source spine and ordered 6-type nodes.",
		parameters: createLearningPathToolSchema,
		executionMode: "sequential",
		execute: async (_toolCallId, input) => {
			const created = store.createPath({
				title: input.title,
				goal: input.goal,
				sourceSpine: input.sourceSpine,
				architectChatId: chatId,
				nodes: input.nodes,
			});
			return jsonToolResult({
				ok: true,
				pathId: created.id,
				title: created.title,
				nodeCount: created.nodes.length,
				nodes: created.nodes.map((n) => ({ id: n.id, moduleIdx: n.moduleIdx, nodeIdx: n.nodeIdx, type: n.type, title: n.title })),
			});
		},
	};

	const updatePathTool: AgentTool<typeof updateLearningPathToolSchema> = {
		name: UPDATE_LEARNING_PATH_TOOL,
		label: UPDATE_LEARNING_PATH_TOOL,
		description: "Refine an existing Learning Path (metadata, add nodes, or patch existing nodes without deleting learner state).",
		parameters: updateLearningPathToolSchema,
		executionMode: "sequential",
		execute: async (_toolCallId, input) => {
			const existing = store.getPath(input.pathId);
			if (!existing) return invalidInputResult(UPDATE_LEARNING_PATH_TOOL, [`Unknown pathId "${input.pathId}"`]);
			if (input.title !== undefined || input.goal !== undefined || input.sourceSpine !== undefined) {
				store.updatePath(input.pathId, {
					title: input.title,
					goal: input.goal,
					sourceSpine: input.sourceSpine,
				});
			}
			const added = (input.addNodes ?? []).map((n) => store.addNode(input.pathId, n)).filter(Boolean);
			const updated = (input.updateNodes ?? [])
				.map((u) => store.updateNode(u.id, u.patch))
				.filter(Boolean);
			return jsonToolResult({
				ok: true,
				pathId: input.pathId,
				addedCount: added.length,
				updatedCount: updated.length,
			});
		},
	};

	const proposePivotTool: AgentTool<typeof proposePivotToolSchema> = {
		name: PROPOSE_PIVOT_TOOL,
		label: PROPOSE_PIVOT_TOOL,
		description: "Record an advisory pivot suggestion (never silently mutates the path).",
		parameters: proposePivotToolSchema,
		executionMode: "sequential",
		execute: async (_toolCallId, input) => {
			const pathId = input.pathId ?? store.getPathByArchitectChat(chatId)?.id;
			if (!pathId) {
				return invalidInputResult(PROPOSE_PIVOT_TOOL, ["pathId is required when this architect chat is not linked to a path."]);
			}
			if (!store.getPath(pathId)) {
				return invalidInputResult(PROPOSE_PIVOT_TOOL, [`Unknown pathId "${pathId}"`]);
			}
			const pivot = store.createPivot({
				pathId,
				nodeId: input.nodeId ?? null,
				chatId,
				pivotType: input.pivotType,
				diagnosis: input.diagnosis,
				proposedNode: input.proposedNode ?? null,
			});
			return jsonToolResult({ ok: true, pivot });
		},
	};

	const getHealthTool: AgentTool<typeof getPathHealthToolSchema> = {
		name: GET_PATH_HEALTH_TOOL,
		label: GET_PATH_HEALTH_TOOL,
		description: "Get a bounded evidence summary of Practice v2 rungs and Mistakes grouped by cause and node.",
		parameters: getPathHealthToolSchema,
		executionMode: "sequential",
		execute: async (_toolCallId, input) => {
			const health = store.getPathHealth(input.pathId);
			if (!health) return invalidInputResult(GET_PATH_HEALTH_TOOL, [`Unknown pathId "${input.pathId}"`]);
			return jsonToolResult(health);
		},
	};

	return {
		[CREATE_LEARNING_PATH_TOOL]: createPathTool,
		[UPDATE_LEARNING_PATH_TOOL]: updatePathTool,
		[PROPOSE_PIVOT_TOOL]: proposePivotTool,
		[GET_PATH_HEALTH_TOOL]: getHealthTool,
	};
}

function createChildChatTools(store: LearningPathStore, chatId: string): Record<string, AgentTool<any>> {
	const link = store.getChatLink(chatId);
	if (!link) return {};

	const getBriefTool: AgentTool<typeof getNodeBriefToolSchema> = {
		name: GET_NODE_BRIEF_TOOL,
		label: GET_NODE_BRIEF_TOOL,
		description: "Fetch the current Learning Path node brief, interleaved node titles, and active mistake watchpoints.",
		parameters: getNodeBriefToolSchema,
		executionMode: "sequential",
		execute: async () => {
			const current = store.getChatLink(chatId);
			if (!current) return invalidInputResult(GET_NODE_BRIEF_TOOL, ["Chat is no longer linked to a Learning Path node."]);
			const cc = store.getNodeCommandCenter(current.node.id);
			const interleavedTitles = current.node.interleaveIds
				.map((id) => store.getNode(id)?.title)
				.filter((t): t is string => Boolean(t));
			const brief = buildChildBriefPrompt({
				path: current.path,
				node: current.node,
				interleavedTitles,
				watchpoints: cc?.unresolvedMistakes ?? [],
			});
			return jsonToolResult({
				pathId: current.path.id,
				pathTitle: current.path.title,
				node: current.node,
				brief,
				unresolvedMistakeCount: cc?.unresolvedMistakes.length ?? 0,
				practiceSummaryCount: cc?.practiceSummaries.length ?? 0,
			});
		},
	};

	const setStatusTool: AgentTool<typeof setNodeStatusToolSchema> = {
		name: SET_NODE_STATUS_TOOL,
		label: SET_NODE_STATUS_TOOL,
		description: "Update the linked Learning Path node's ungated epistemic status (unstarted, in_progress, consolidated).",
		parameters: setNodeStatusToolSchema,
		executionMode: "sequential",
		execute: async (_toolCallId, input) => {
			const current = store.getChatLink(chatId);
			if (!current) return invalidInputResult(SET_NODE_STATUS_TOOL, ["Chat is no longer linked to a Learning Path node."]);
			const updated = store.updateNode(current.node.id, { status: input.status });
			return jsonToolResult({ ok: true, nodeId: current.node.id, status: updated?.status ?? input.status });
		},
	};

	const proposePivotTool: AgentTool<typeof proposePivotToolSchema> = {
		name: PROPOSE_PIVOT_TOOL,
		label: PROPOSE_PIVOT_TOOL,
		description: "Record an advisory pivot suggestion for the parent Learning Path (e.g., missing prerequisite bridge or contrast node).",
		parameters: proposePivotToolSchema,
		executionMode: "sequential",
		execute: async (_toolCallId, input) => {
			const current = store.getChatLink(chatId);
			if (!current) return invalidInputResult(PROPOSE_PIVOT_TOOL, ["Chat is no longer linked to a Learning Path node."]);
			const pivot = store.createPivot({
				pathId: current.path.id,
				nodeId: input.nodeId ?? current.node.id,
				chatId,
				pivotType: input.pivotType,
				diagnosis: input.diagnosis,
				proposedNode: input.proposedNode ?? null,
			});
			return jsonToolResult({ ok: true, pivot });
		},
	};

	const saveArtifactTool: AgentTool<typeof savePathArtifactToolSchema> = {
		name: SAVE_PATH_ARTIFACT_TOOL,
		label: SAVE_PATH_ARTIFACT_TOOL,
		description: "Save a generative artifact (code, relational map, encoding note, derivation trace, retrieval cue) to the linked Learning Path node.",
		parameters: savePathArtifactToolSchema,
		executionMode: "sequential",
		execute: async (_toolCallId, input) => {
			const current = store.getChatLink(chatId);
			if (!current) return invalidInputResult(SAVE_PATH_ARTIFACT_TOOL, ["Chat is no longer linked to a Learning Path node."]);
			const artifact = store.saveArtifact(current.path.id, current.node.id, {
				kind: input.kind,
				title: input.title,
				contentMd: input.contentMd,
				chatId,
			});
			return jsonToolResult({ ok: true, artifact });
		},
	};

	return {
		[GET_NODE_BRIEF_TOOL]: getBriefTool,
		[SET_NODE_STATUS_TOOL]: setStatusTool,
		[PROPOSE_PIVOT_TOOL]: proposePivotTool,
		[SAVE_PATH_ARTIFACT_TOOL]: saveArtifactTool,
	};
}

export function createLearningPathTools(ctx: LearningPathToolContext): Record<string, AgentTool<any>> {
	if (ctx.kind === "architect") {
		return createArchitectTools(ctx.store, ctx.chatId);
	}
	if (ctx.kind === "teach" || ctx.kind === "practice") {
		return createChildChatTools(ctx.store, ctx.chatId);
	}
	return {};
}
