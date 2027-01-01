/**
 * Agent-facing tools for Learning Paths, strictly scoped by chat kind & link:
 * - When `kind === "architect"`:
 *     `create_learning_path`, `update_learning_path`, `propose_pivot`, `get_path_health`
 * - When `kind === "teach" || kind === "practice"` AND `learning_path_chats` links `chatId`:
 *     `get_node_brief`, `set_node_status`, `propose_pivot`, `save_path_artifact`
 * - Otherwise (unlinked Teach/Practice chat): `{}` (zero tool/prompt bloat).
 */
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { readFile } from "node:fs/promises";
import type { ChatKind } from "../../core/contracts/chat.ts";
import type { LhMessage } from "../../core/native-messages.ts";
import { invalidInputResult } from "../../agent/tool-execute.ts";
import { resolvePolicy, type FileAccessPolicy } from "../../agent/tools/file-access.ts";
import { resolveSourcePath } from "../../agent/tools/fs-shared.ts";
import { fileAccessPolicy } from "../../server/file-access.ts";
import { evaluateStrictTeachBar } from "../mistakes/tool.ts";
import {
	createLearningPathToolSchema,
	getLearningPathToolSchema,
	getNodeBriefToolSchema,
	getPathHealthToolSchema,
	listPathReadingsToolSchema,
	listPathSourcesToolSchema,
	logPathErrorToolSchema,
	proposePivotToolSchema,
	readPathSourceChunkToolSchema,
	readReadingChunkToolSchema,
	savePathArtifactToolSchema,
	setNodeStatusToolSchema,
	updateLearningPathToolSchema,
} from "./contract.ts";
import { buildChildBriefPrompt, formatSourceAnchor, isMetaSummaryArtifactContent } from "./framework.ts";

export { isMetaSummaryArtifactContent } from "./framework.ts";
import { stripLeadingFrontmatter } from "../sentence-reader/parser.ts";
import type { LearningPathStore } from "./store.ts";

export const CREATE_LEARNING_PATH_TOOL = "create_learning_path";
export const UPDATE_LEARNING_PATH_TOOL = "update_learning_path";
export const PROPOSE_PIVOT_TOOL = "propose_pivot";
export const GET_PATH_HEALTH_TOOL = "get_path_health";
export const GET_NODE_BRIEF_TOOL = "get_node_brief";
export const SET_NODE_STATUS_TOOL = "set_node_status";
export const SAVE_PATH_ARTIFACT_TOOL = "save_path_artifact";
export const GET_LEARNING_PATH_TOOL = "get_learning_path";
export const LIST_PATH_SOURCES_TOOL = "list_path_sources";
export const READ_PATH_SOURCE_CHUNK_TOOL = "read_path_source_chunk";
export const LIST_PATH_READINGS_TOOL = "list_path_readings";
export const READ_READING_CHUNK_TOOL = "read_reading_chunk";
export const LOG_PATH_ERROR_TOOL = "learning_path_log_error";

export interface LearningPathToolContext {
	readonly store: LearningPathStore;
	readonly chatId: string;
	readonly kind: ChatKind;
	/** Optional live message reader for enforcing the strict Teach bar on child error logging. */
	readonly getChatMessages?: () => readonly LhMessage[];
	/** Optional file-access policy override (tests); defaults to server fileAccessPolicy(). */
	readonly getFileAccessPolicy?: () => FileAccessPolicy;
}

function jsonToolResult(details: unknown) {
	return {
		content: [{ type: "text" as const, text: JSON.stringify(details, null, 2) }],
		details,
	};
}

function boundedLineSlice(content: string, offsetLines: number, limitLines: number) {
	const lines = content.split(/\r?\n/);
	const start = Math.min(Math.max(0, Math.trunc(offsetLines) || 0), lines.length);
	const lim = Math.min(500, Math.max(1, Math.trunc(limitLines) || 200));
	const sliceLines = lines.slice(start, start + lim);
	let text = sliceLines.join("\n");
	if (text.length > 24000) text = text.slice(0, 24000);
	return { text, startLine: start, endLine: start + sliceLines.length, totalLines: lines.length, nextOffsetLines: start + sliceLines.length < lines.length ? start + sliceLines.length : null };
}
function resolveArchitectPathId(store: LearningPathStore, chatId: string, explicit?: string): string | undefined {
	if (explicit) return explicit;
	return store.getPathByArchitectChat(chatId)?.id;
}

function createArchitectTools(
	store: LearningPathStore,
	chatId: string,
	getFileAccessPolicy: () => FileAccessPolicy = fileAccessPolicy,
): Record<string, AgentTool<any>> {
	const createPathTool: AgentTool<typeof createLearningPathToolSchema> = {
		name: CREATE_LEARNING_PATH_TOOL,
		label: CREATE_LEARNING_PATH_TOOL,
		description: "Create a new Learning Path with a canonical source spine and ordered 6-type nodes.",
		parameters: createLearningPathToolSchema,
		executionMode: "sequential",
		execute: async (_toolCallId, input) => {
			const owned = store.getPathByArchitectChat(chatId);
			if (owned) {
				return invalidInputResult(CREATE_LEARNING_PATH_TOOL, [`This Architect conversation already owns path "${owned.title}" (id "${owned.id}"). Call get_learning_path and use update_learning_path to refine it instead of creating a duplicate.`]);
			}
			const created = store.createPath({
				title: input.title,
				goal: input.goal,
				sourceSpine: input.sourceSpine,
				modules: input.modules,
				architectChatId: chatId,
				nodes: input.nodes.map((n) => ({ ...n, status: "unstarted" as const })),
			});
			return jsonToolResult({
				ok: true,
				pathId: created.id,
				title: created.title,
				nodeCount: created.nodes.length,
				modules: created.modules ?? [],
				nodes: created.nodes.map((n) => ({ id: n.id, moduleIdx: n.moduleIdx, nodeIdx: n.nodeIdx, type: n.type, title: n.title, anchor: n.anchor, interleaveIds: n.interleaveIds, status: n.status })),
			});
		},
	};

	const updatePathTool: AgentTool<typeof updateLearningPathToolSchema> = {
		name: UPDATE_LEARNING_PATH_TOOL,
		label: UPDATE_LEARNING_PATH_TOOL,
		description: "Refine an existing Learning Path (metadata, add nodes, patch existing nodes, or remove nodes via removeNodeIds when the learner explicitly asks to delete/merge them).",
		parameters: updateLearningPathToolSchema,
		executionMode: "sequential",
		execute: async (_toolCallId, input) => {
			const existing = store.getPath(input.pathId);
			if (!existing) return invalidInputResult(UPDATE_LEARNING_PATH_TOOL, [`Unknown pathId "${input.pathId}"`]);
			if (input.updateNodes?.length) {
				const unknown = input.updateNodes.map((u) => u.id).filter((id) => { const n = store.getNode(id); return !n || n.pathId !== input.pathId; });
				if (unknown.length) return invalidInputResult(UPDATE_LEARNING_PATH_TOOL, [`Unknown node id(s) for path "${input.pathId}": ${unknown.join(", ")}`]);
			}
			const removeNodeIds = [...new Set(input.removeNodeIds ?? [])];
			if (removeNodeIds.length) {
				const knownIds = new Set(existing.nodes.map((n) => n.id));
				const unknown = removeNodeIds.filter((id) => !knownIds.has(id));
				if (unknown.length) return invalidInputResult(UPDATE_LEARNING_PATH_TOOL, [`Unknown node id(s) for path "${input.pathId}": ${unknown.join(", ")}`]);
				const overlap = [
					...(input.updateNodes ?? []).map((u) => u.id),
					...(input.addNodes ?? []).map((n) => n.id).filter((id): id is string => Boolean(id)),
				].filter((id) => removeNodeIds.includes(id));
				if (overlap.length) return invalidInputResult(UPDATE_LEARNING_PATH_TOOL, [`Node id(s) cannot be both removed and updated/added in one call: ${[...new Set(overlap)].join(", ")}`]);
			}
			if (input.title !== undefined || input.goal !== undefined || input.sourceSpine !== undefined || input.modules !== undefined || removeNodeIds.length) {
				store.updatePath(input.pathId, {
					title: input.title,
					goal: input.goal,
					sourceSpine: input.sourceSpine,
					modules: input.modules,
					...(removeNodeIds.length ? { removeNodeIds } : {}),
				});
			}
			const removedSet = new Set(removeNodeIds);
			const added = (input.addNodes ?? []).map((n) => store.addNode(input.pathId, { ...n, status: "unstarted" as const })).filter(Boolean);
			const updated = (input.updateNodes ?? [])
				.map((u) => store.updateNode(u.id, u.patch.interleaveIds
					? { ...u.patch, interleaveIds: u.patch.interleaveIds.filter((id) => !removedSet.has(id)) }
					: u.patch))
				.filter(Boolean);
			return jsonToolResult({
				ok: true,
				pathId: input.pathId,
				addedCount: added.length,
				updatedCount: updated.length,
				removedCount: removeNodeIds.length,
				removedNodeIds: removeNodeIds,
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


	const getLearningPathTool: AgentTool<typeof getLearningPathToolSchema> = {
		name: GET_LEARNING_PATH_TOOL,
		label: GET_LEARNING_PATH_TOOL,
		description: "Read the full id-bearing outline of a learning path (modules, nodes with ids/anchors/interleaves/status, sourceSpine, pivots) before refining it. Omit id to use this Architect chat's path.",
		parameters: getLearningPathToolSchema,
		executionMode: "sequential",
		execute: async (_id, input) => {
			const explicit = input.pathId ?? input.id;
			const pathId = resolveArchitectPathId(store, chatId, explicit);
			if (!pathId) {
				const known = store.listPaths().map((x) => ({ id: x.id, title: x.title }));
				return jsonToolResult({ ok: true, paths: known });
			}
			const detail = store.getPath(pathId);
			if (!detail) return invalidInputResult(GET_LEARNING_PATH_TOOL, [`Unknown learning path "${pathId}"`]);
			const modules = (detail.modules ?? []).map((m) => ({
				idx: m.idx,
				title: m.title,
				...(m.goal ? { goal: m.goal } : {}),
				nodes: detail.nodes.filter((n) => n.moduleIdx === m.idx).map((n) => ({ id: n.id, moduleIdx: n.moduleIdx, nodeIdx: n.nodeIdx, type: n.type, title: n.title, goal: n.goal, anchor: n.anchor, anchorFormatted: formatSourceAnchor(n.anchor), formattedAnchor: formatSourceAnchor(n.anchor), preRead: n.preRead, interleaveIds: n.interleaveIds, interleavesNodeIds: n.interleaveIds, artifactConfig: n.artifactConfig, status: n.status })),
			}));
			// modules present in nodes but not summaries
			for (const n of detail.nodes) {
				if (!modules.some((m) => m.idx === n.moduleIdx)) modules.push({ idx: n.moduleIdx, title: `Module ${n.moduleIdx + 1}`, nodes: detail.nodes.filter((x) => x.moduleIdx === n.moduleIdx).map((x) => ({ id: x.id, moduleIdx: x.moduleIdx, nodeIdx: x.nodeIdx, type: x.type, title: x.title, goal: x.goal, anchor: x.anchor, anchorFormatted: formatSourceAnchor(x.anchor), formattedAnchor: formatSourceAnchor(x.anchor), preRead: x.preRead, interleaveIds: x.interleaveIds, interleavesNodeIds: x.interleaveIds, artifactConfig: x.artifactConfig, status: x.status })) });
			}
			modules.sort((a, b) => a.idx - b.idx);
			const outline = { id: detail.id, title: detail.title, goal: detail.goal, sourceSpine: detail.sourceSpine, modules, nodes: detail.nodes, pivots: detail.pivots, artifacts: detail.artifacts, chatLinks: detail.chatLinks, architectChatId: detail.architectChatId };
			return jsonToolResult({ ok: true, path: outline, ...outline });
		},
	};

	const listSourcesTool: AgentTool<typeof listPathSourcesToolSchema> = {
		name: LIST_PATH_SOURCES_TOOL,
		label: LIST_PATH_SOURCES_TOOL,
		description: "List uploaded/linked .md/.txt source files in a path's sourceSpine (refId values) that can be read with read_path_source_chunk.",
		parameters: listPathSourcesToolSchema,
		executionMode: "sequential",
		execute: async (_id, input) => {
			const pathId = resolveArchitectPathId(store, chatId, input.pathId);
			if (!pathId) {
				// No path yet: list spine entries across known paths? Return empty with hint via error
				return invalidInputResult(LIST_PATH_SOURCES_TOOL, ["pathId is required when this Architect chat has no learning path yet."]);
			}
			const detail = store.getPath(pathId);
			if (!detail) return invalidInputResult(LIST_PATH_SOURCES_TOOL, [`Unknown pathId "${pathId}"`]);
			const sources = detail.sourceSpine.map((e, idx) => ({ idx, title: e.title, kind: e.kind ?? null, author: e.author ?? null, edition: e.edition ?? null, refId: e.refId ?? null, sourceId: e.refId ?? null, url: e.url ?? null }));
			return jsonToolResult({ ok: true, pathId, sources });
		},
	};

	const readSourceChunkTool: AgentTool<typeof readPathSourceChunkToolSchema> = {
		name: READ_PATH_SOURCE_CHUNK_TOOL,
		label: READ_PATH_SOURCE_CHUNK_TOOL,
		description: "Read a bounded line-range chunk (offsetLines/limitLines) from a .md/.txt file listed in the path sourceSpine by refId/sourceId.",
		parameters: readPathSourceChunkToolSchema,
		executionMode: "sequential",
		execute: async (_id, input) => {
			const pathId = resolveArchitectPathId(store, chatId, input.pathId);
			if (!pathId) return invalidInputResult(READ_PATH_SOURCE_CHUNK_TOOL, ["pathId is required when this Architect chat has no learning path yet."]);
			const detail = store.getPath(pathId);
			if (!detail) return invalidInputResult(READ_PATH_SOURCE_CHUNK_TOOL, [`Unknown pathId "${pathId}"`]);
			const rawRef = input.refId ?? input.sourceId ?? input.filePath;
			if (!rawRef) return invalidInputResult(READ_PATH_SOURCE_CHUNK_TOOL, ["refId (or sourceId/filePath) is required; call list_path_sources first."]);
			const cleanRef = rawRef.trim().replace(/`/g, "");
			const entry = detail.sourceSpine.find((e) => {
				const eRef = e.refId?.trim().replace(/`/g, "");
				return eRef === cleanRef || e.title === rawRef || e.url === rawRef;
			});
			if (!entry?.refId) {
				return invalidInputResult(READ_PATH_SOURCE_CHUNK_TOOL, [`Source "${rawRef}" is not listed in this learning path's sourceSpine; call list_path_sources first.`]);
			}
			const candidate = entry.refId.trim().replace(/`/g, "");
			if (!/\.(md|txt)$/i.test(candidate)) return invalidInputResult(READ_PATH_SOURCE_CHUNK_TOOL, [`Source "${candidate}" is not a .md/.txt file that can be chunk-read.`]);
			let checkedPath: string;
			try {
				checkedPath = resolveSourcePath(candidate, resolvePolicy(getFileAccessPolicy()));
			} catch (err) {
				return invalidInputResult(READ_PATH_SOURCE_CHUNK_TOOL, [err instanceof Error ? err.message : String(err)]);
			}
			let content: string;
			try { content = await readFile(checkedPath, "utf8"); }
			catch (err) { return invalidInputResult(READ_PATH_SOURCE_CHUNK_TOOL, [`Cannot read source "${candidate}": ${err instanceof Error ? err.message : String(err)}`]); }
			const offsetLines = input.offsetLines ?? input.offset ?? 0;
			const limitLines = input.limitLines ?? 200;
			// If caller used char-style limit, still bound by lines above; char cap applied in slice
			const chunk = boundedLineSlice(content, offsetLines, limitLines);
			return jsonToolResult({ ok: true, pathId, refId: candidate, sourceId: candidate, title: entry?.title ?? candidate, ...chunk, offsetLines: chunk.startLine, limitLines });
		},
	};

	const listReadingsTool: AgentTool<typeof listPathReadingsToolSchema> = {
		name: LIST_PATH_READINGS_TOOL,
		label: LIST_PATH_READINGS_TOOL,
		description: "List existing Readings (id/title/kind/status) that can be anchored to a learning path node or read with read_reading_chunk.",
		parameters: listPathReadingsToolSchema,
		executionMode: "sequential",
		execute: async () => {
			const readings = typeof store.listReadings === "function" ? store.listReadings(100) : [];
			return jsonToolResult({ ok: true, readings });
		},
	};

	const readReadingChunkTool: AgentTool<typeof readReadingChunkToolSchema> = {
		name: READ_READING_CHUNK_TOOL,
		label: READ_READING_CHUNK_TOOL,
		description: "Read a bounded line-range chunk (offsetLines/limitLines) of a Reading's markdown content by readingId.",
		parameters: readReadingChunkToolSchema,
		executionMode: "sequential",
		execute: async (_id, input) => {
			const readingId = input.readingId ?? input.id;
			if (!readingId) return invalidInputResult(READ_READING_CHUNK_TOOL, ["readingId is required; call list_path_readings first."]);
			const rec = typeof store.getReading === "function" ? store.getReading(readingId) : null;
			if (!rec) return invalidInputResult(READ_READING_CHUNK_TOOL, [`Unknown reading "${readingId}"`]);
			const offsetLines = input.offsetLines ?? input.offset ?? 0;
			const limitLines = input.limitLines ?? 200;
			const chunk = boundedLineSlice(stripLeadingFrontmatter(rec.contentMd ?? ""), offsetLines, limitLines);
			return jsonToolResult({ ok: true, readingId: rec.id, id: rec.id, title: rec.title, kind: rec.kind, status: rec.status, pathNodeId: rec.pathNodeId, ...chunk, offsetLines: chunk.startLine, limitLines });
		},
	};

	return {
		[CREATE_LEARNING_PATH_TOOL]: createPathTool,
		[UPDATE_LEARNING_PATH_TOOL]: updatePathTool,
		[PROPOSE_PIVOT_TOOL]: proposePivotTool,
		[GET_PATH_HEALTH_TOOL]: getHealthTool,
		[GET_LEARNING_PATH_TOOL]: getLearningPathTool,
		[LIST_PATH_SOURCES_TOOL]: listSourcesTool,
		[READ_PATH_SOURCE_CHUNK_TOOL]: readSourceChunkTool,
		[LIST_PATH_READINGS_TOOL]: listReadingsTool,
		[READ_READING_CHUNK_TOOL]: readReadingChunkTool,
	};
}

function createChildChatTools(
	store: LearningPathStore,
	chatId: string,
	kind: ChatKind,
	getChatMessages?: () => readonly LhMessage[],
): Record<string, AgentTool<any>> {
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
			const watchpoints = typeof store.collectWatchpoints === "function" ? store.collectWatchpoints(current.node.id, 8) : (cc?.unresolvedMistakes ?? []);
			const brief = buildChildBriefPrompt({
				path: current.path,
				node: current.node,
				interleavedTitles,
				watchpoints,
				readings: cc?.readings ?? [],
			});
			return jsonToolResult({
				pathId: current.path.id,
				pathTitle: current.path.title,
				node: current.node,
				brief,
				watchpoints,
				readings: cc?.readings ?? [],
				unresolvedMistakeCount: store.getNode(current.node.id)?.unresolvedMistakeCount ?? watchpoints.length,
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
		description: "Save a generative artifact (code, relational map, encoding note, derivation trace, retrieval cue) to the linked Learning Path node. contentMd must be the actual study artifact itself — never a one-line meta-summary/completion sentence such as \"Saved X after doing Y.\" (rejected).",
		parameters: savePathArtifactToolSchema,
		executionMode: "sequential",
		execute: async (_toolCallId, input) => {
			const current = store.getChatLink(chatId);
			if (!current) return invalidInputResult(SAVE_PATH_ARTIFACT_TOOL, ["Chat is no longer linked to a Learning Path node."]);
			if (isMetaSummaryArtifactContent(input.contentMd ?? "")) {
				return invalidInputResult(SAVE_PATH_ARTIFACT_TOOL, ["contentMd looks like a one-line completion/meta-summary (\"Saved …\") rather than an artifact. Save the actual study reference/map/cheatsheet/code itself; do not save status or completion sentences as artifacts."]);
			}
			const artifact = store.saveArtifact(current.path.id, current.node.id, {
				kind: input.kind,
				title: input.title,
				contentMd: input.contentMd,
				chatId,
			});
			return jsonToolResult({ ok: true, artifact });
		},
	};


	const logErrorTool: AgentTool<typeof logPathErrorToolSchema> = {
		name: LOG_PATH_ERROR_TOOL,
		label: LOG_PATH_ERROR_TOOL,
		description: "Log a path-anchored mistake/watchpoint for the linked node (diagnosed misconception, miss, or fragile pass) so future sessions can watch for it.",
		parameters: logPathErrorToolSchema,
		executionMode: "sequential",
		execute: async (_id, input) => {
			const current = store.getChatLink(chatId);
			if (!current) return invalidInputResult(LOG_PATH_ERROR_TOOL, ["Chat is no longer linked to a Learning Path node."]);
			if (kind === "teach" && getChatMessages) {
				const gate = evaluateStrictTeachBar(getChatMessages());
				if (!gate.allowed) {
					return invalidInputResult(LOG_PATH_ERROR_TOOL, [gate.reason ?? "learning_path_log_error refused by strict Teach bar."]);
				}
			}
			const concept = (input.concept ?? input.summary ?? "").trim();
			const why = (input.whyHappened ?? input.diagnosis ?? input.summary ?? input.notes ?? concept).trim();
			if (!concept && !why) return invalidInputResult(LOG_PATH_ERROR_TOOL, ["concept (or summary) and whyHappened are required."]);
			let cause = input.cause ?? input.category ?? "Misconception";
			const categoryMap: Record<string,string> = { misconception: "Misconception", discrimination_error: "Mix-up", prerequisite_gap: "Never learned", procedural_slip: "Wrong steps", cue_failure: "Forgot", "mix-up": "Mix-up", forgot: "Forgot" };
			if (categoryMap[cause]) cause = categoryMap[cause]!;
			const rec = typeof store.logPathError === "function" ? store.logPathError(current.node.id, {
				concept: concept || why.slice(0, 120) || "Path node misunderstanding",
				cause, whyHappened: why || concept, howToAvoid: (input.howToAvoid ?? "").trim() || "Verify quietly whether the repair held before moving on.",
				subject: input.subject, topic: input.topic ?? null, problemStatement: input.problemStatement ?? null, chatId, sourceKind: (store.findChat?.(chatId)?.kind === "practice" ? "practice" : "teach"),
			}) : null;
			if (!rec) return invalidInputResult(LOG_PATH_ERROR_TOOL, ["Could not log path error for this node."]);
			return jsonToolResult({ ok: true, mistake: rec, pathNodeId: current.node.id, nodeId: current.node.id });
		},
	};

	return {
		[GET_NODE_BRIEF_TOOL]: getBriefTool,
		[SET_NODE_STATUS_TOOL]: setStatusTool,
		[PROPOSE_PIVOT_TOOL]: proposePivotTool,
		[SAVE_PATH_ARTIFACT_TOOL]: saveArtifactTool,
		[LOG_PATH_ERROR_TOOL]: logErrorTool,
	};
}

export function createLearningPathTools(ctx: LearningPathToolContext): Record<string, AgentTool<any>> {
	if (ctx.kind === "architect") {
		return createArchitectTools(ctx.store, ctx.chatId, ctx.getFileAccessPolicy);
	}
	if (ctx.kind === "teach" || ctx.kind === "practice") {
		return createChildChatTools(ctx.store, ctx.chatId, ctx.kind, ctx.getChatMessages);
	}
	return {};
}
