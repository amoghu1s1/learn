/**
 * SQLite persistence adapter for Learning Paths (Migration v5 schema).
 * Covers paths, nodes, chat links, advisory pivots, artifacts, FTS5 node search,
 * `getNodeCommandCenter(nodeId)`, and `getPathHealth(pathId)`.
 */
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { LhMessage } from "../../core/native-messages.ts";
import { foldPracticeLedger } from "../../core/practice-ledger.ts";
import { withTransaction } from "../../store/sqlite/db.ts";
import { buildSafeFtsQuery } from "../../store/sqlite/fts-search.ts";
import type {
	ArtifactConfig,
	ChatLinkContext,
	CreateArtifactInput,
	CreateNodeInput,
	CreatePathInput,
	CreatePivotInput,
	LearningPathArtifactRecord,
	LearningPathChatLink,
	LearningPathDetail,
	LearningPathListItem,
	LearningPathModuleSummary,
	LearningPathNodeRecord,
	LearningPathPivotRecord,
	LearningPathRecord,
	NodeCommandCenter,
	NodeMistakeSummary,
	NodePracticeSummary,
	NodeReadingSummary,
	NodeStatus,
	NodeType,
	PathHealthSummary,
	PivotStatus,
	ProposedNode,
	SourceSpineEntry,
	UpdateNodeInput,
	UpdatePathInput,
} from "./contract.ts";

interface PathRow {
	id: string;
	title: string;
	goal: string;
	source_spine_json: string;
	architect_chat_id: string | null;
	created_at: string;
	updated_at: string;
}

interface NodeRow {
	id: string;
	path_id: string;
	module_idx: number;
	node_idx: number;
	type: NodeType;
	title: string;
	goal: string;
	anchor: string;
	pre_read: string;
	interleave_ids_json: string;
	artifact_config_json: string | null;
	status: NodeStatus;
	updated_at: string;
}

interface ChatLinkRow {
	chat_id: string;
	path_id: string;
	node_id: string;
}

interface PivotRow {
	id: string;
	path_id: string;
	node_id: string | null;
	chat_id: string | null;
	pivot_type: string;
	diagnosis: string;
	proposed_node_json: string | null;
	status: PivotStatus;
	created_at: string;
	updated_at: string;
}

interface ArtifactRow {
	id: string;
	path_id: string;
	node_id: string;
	chat_id: string | null;
	kind: string;
	title: string;
	content_md: string;
	created_at: string;
	updated_at: string;
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
	if (!raw) return fallback;
	try {
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

function rowToPath(row: PathRow): LearningPathRecord {
	const spine = parseJson<unknown>(row.source_spine_json, []);
	return {
		id: row.id,
		title: row.title,
		goal: row.goal,
		sourceSpine: Array.isArray(spine) ? (spine as SourceSpineEntry[]) : [],
		architectChatId: row.architect_chat_id,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

function rowToNode(row: NodeRow): LearningPathNodeRecord {
	const interleave = parseJson<unknown>(row.interleave_ids_json, []);
	const artifactConfig = parseJson<ArtifactConfig | null>(row.artifact_config_json, null);
	return {
		id: row.id,
		pathId: row.path_id,
		moduleIdx: row.module_idx,
		nodeIdx: row.node_idx,
		type: row.type,
		title: row.title,
		goal: row.goal,
		anchor: row.anchor,
		preRead: row.pre_read,
		interleaveIds: Array.isArray(interleave)
			? interleave.filter((v): v is string => typeof v === "string" && v.length > 0)
			: [],
		artifactConfig,
		status: row.status,
		updatedAt: row.updated_at,
		unresolvedMistakeCount: 0,
	};
}

function rowToPivot(row: PivotRow): LearningPathPivotRecord {
	return {
		id: row.id,
		pathId: row.path_id,
		nodeId: row.node_id,
		chatId: row.chat_id,
		pivotType: row.pivot_type,
		diagnosis: row.diagnosis,
		proposedNode: parseJson<ProposedNode | null>(row.proposed_node_json, null),
		status: row.status,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

function rowToArtifact(row: ArtifactRow): LearningPathArtifactRecord {
	return {
		id: row.id,
		pathId: row.path_id,
		nodeId: row.node_id,
		chatId: row.chat_id,
		kind: row.kind,
		title: row.title,
		contentMd: row.content_md,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

function emptyStatusCounts(): Record<NodeStatus, number> {
	return { unstarted: 0, in_progress: 0, consolidated: 0 };
}

function hasTable(db: DatabaseSync, tableName: string): boolean {
	return Boolean(
		db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(tableName),
	);
}

function moduleTitleHintsFromSpineJson(raw: string | null | undefined): Map<number, string> {
	const hints = new Map<number, string>();
	if (!raw) return hints;
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return hints;
	}
	const collect = (items: unknown) => {
		if (!Array.isArray(items)) return;
		items.forEach((item, position) => {
			if (!item || typeof item !== "object" || Array.isArray(item)) return;
			const rec = item as Record<string, unknown>;
			const idx =
				typeof rec.idx === "number"
					? rec.idx
					: typeof rec.moduleIdx === "number"
						? rec.moduleIdx
						: typeof rec.module === "number"
							? rec.module
							: null;
			const title =
				typeof rec.moduleTitle === "string"
					? rec.moduleTitle
					: idx !== null && typeof rec.title === "string"
						? rec.title
						: null;
			if (title && title.trim().length > 0) {
				hints.set(idx ?? position, title.trim());
			}
		});
	};
	if (Array.isArray(parsed)) {
		collect(parsed);
	} else if (parsed && typeof parsed === "object") {
		collect((parsed as Record<string, unknown>).modules);
	}
	return hints;
}

function buildModuleSummaries(
	nodeLikes: ReadonlyArray<{ moduleIdx: number; anchor?: string }>,
	titleHints: ReadonlyMap<number, string> = new Map(),
): LearningPathModuleSummary[] {
	const idxSet = new Set<number>();
	const anchorHints = new Map<number, string>();
	for (const node of nodeLikes) {
		idxSet.add(node.moduleIdx);
		if (anchorHints.has(node.moduleIdx) || !node.anchor) continue;
		try {
			const parsed = JSON.parse(node.anchor) as unknown;
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
				const rec = parsed as Record<string, unknown>;
				const title =
					typeof rec.moduleTitle === "string"
						? rec.moduleTitle
						: typeof rec.module === "string"
							? rec.module
							: null;
				if (title && title.trim().length > 0) anchorHints.set(node.moduleIdx, title.trim());
			}
		} catch {
			/* plain-text anchor carries no module title */
		}
	}
	return [...idxSet].sort((a, b) => a - b).map((idx) => ({
		idx,
		title: titleHints.get(idx) ?? anchorHints.get(idx) ?? `Module ${idx + 1}`,
	}));
}

function unresolvedMistakeCountsByNode(
	db: DatabaseSync,
	nodeIds: readonly string[],
): Map<string, number> {
	const counts = new Map<string, number>();
	if (nodeIds.length === 0 || !hasTable(db, "mistakes")) return counts;
	const placeholders = nodeIds.map(() => "?").join(", ");
	const rows = db
		.prepare(
			`SELECT path_node_id, COUNT(*) AS cnt FROM mistakes
			 WHERE path_node_id IN (${placeholders}) AND status IN ('pending', 'saved')
			 GROUP BY path_node_id`,
		)
		.all(...nodeIds) as unknown as Array<{ path_node_id: string | null; cnt: number }>;
	for (const row of rows) {
		if (row.path_node_id) counts.set(row.path_node_id, Number(row.cnt));
	}
	return counts;
}

function countWatchpointsForPath(db: DatabaseSync, pathId: string): number {
	if (!hasTable(db, "mistakes")) return 0;
	const row = db
		.prepare(
			`SELECT COUNT(*) AS cnt FROM mistakes m
			 JOIN learning_path_nodes n ON n.id = m.path_node_id
			 WHERE n.path_id = ? AND m.status IN ('pending', 'saved')`,
		)
		.get(pathId) as { cnt: number } | undefined;
	return Number(row?.cnt ?? 0);
}

function summarizePracticeChat(
	db: DatabaseSync,
	chatId: string,
	title: string,
): NodePracticeSummary {
	const msgRows = db
		.prepare(
			"SELECT payload_json FROM messages WHERE chat_id = ? AND branch_id = 'main' ORDER BY seq ASC",
		)
		.all(chatId) as unknown as Array<{ payload_json: string }>;

	const messages: LhMessage[] = [];
	for (const row of msgRows) {
		try {
			const parsed = JSON.parse(row.payload_json) as LhMessage;
			if (parsed && typeof parsed === "object") messages.push(parsed);
		} catch {
			/* ignore malformed message */
		}
	}

	const ledger = foldPracticeLedger(messages);
	const items = ledger.targets.length > 0 ? ledger.targets : ledger.topics;
	const rungDistribution: Record<string, number> = {};
	let resolvedTargetCount = 0;
	let missCount = 0;
	for (const item of items) {
		if (item.highestRung !== null) {
			const key = `R${item.highestRung}`;
			rungDistribution[key] = (rungDistribution[key] ?? 0) + 1;
		}
		if (item.status === "solid") resolvedTargetCount += 1;
		if (item.status === "missed") missCount += 1;
	}
	return {
		chatId,
		title,
		rungDistribution,
		targetCount: items.length,
		resolvedTargetCount,
		attemptCount: ledger.problemsAttempted,
		missCount: Math.max(missCount, ledger.problemsRevealed),
		retestQueueCount: ledger.retestQueue.length,
	};
}

export interface NodeSearchResult {
	readonly nodeId: string;
	readonly pathId: string;
	readonly pathTitle: string;
	readonly title: string;
	readonly snippet: string;
	readonly score: number;
}

export interface LearningPathStore {
	listPaths(): LearningPathListItem[];
	getPath(id: string): LearningPathDetail | null;
	getPathByArchitectChat(architectChatId: string): LearningPathDetail | null;
	createPath(input: CreatePathInput, now?: string): LearningPathDetail;
	updatePath(id: string, patch: UpdatePathInput, now?: string): LearningPathRecord | null;
	deletePath(id: string): boolean;

	getNode(nodeId: string): LearningPathNodeRecord | null;
	addNode(pathId: string, input: CreateNodeInput, now?: string): LearningPathNodeRecord | null;
	updateNode(nodeId: string, patch: UpdateNodeInput, now?: string): LearningPathNodeRecord | null;
	searchNodes(query: string, limit?: number): NodeSearchResult[];

	linkChat(chatId: string, pathId: string, nodeId: string): LearningPathChatLink;
	unlinkChat(chatId: string, pathId: string, nodeId: string): boolean;
	getChatLink(chatId: string): ChatLinkContext | null;
	listNodeChats(nodeId: string): LearningPathChatLink[];

	/** Attach an existing reading to a node (`readings.path_node_id = nodeId`). */
	attachReading(readingId: string, pathId: string, nodeId: string): boolean;
	/** Detach a reading from a node (`readings.path_node_id = NULL`). */
	detachReading(readingId: string, pathId: string, nodeId: string): boolean;

	createPivot(
		input: CreatePivotInput & { id?: string; chatId?: string | null },
		now?: string,
	): LearningPathPivotRecord;
	resolvePivot(
		pathId: string,
		pivotId: string,
		decision: "accepted" | "dismissed",
		insertProposedNode?: boolean,
		now?: string,
	): { pivot: LearningPathPivotRecord; insertedNode: LearningPathNodeRecord | null } | null;

	saveArtifact(
		pathId: string,
		nodeId: string,
		input: CreateArtifactInput & { id?: string },
		now?: string,
	): LearningPathArtifactRecord | null;

	getNodeCommandCenter(nodeId: string): NodeCommandCenter | null;
	getPathHealth(pathId: string): PathHealthSummary | null;
}

export function createSqliteLearningPathStore(db: DatabaseSync): LearningPathStore {
	function insertNodeRow(
		pathId: string,
		input: CreateNodeInput,
		fallbackIdx: number,
		timestamp: string,
	): LearningPathNodeRecord {
		const id = input.id ?? `lpn_${randomUUID().slice(0, 12)}`;
		const moduleIdx = input.moduleIdx ?? 0;
		const nodeIdx = input.nodeIdx ?? fallbackIdx;
		const goal = input.goal ?? "";
		const anchor = input.anchor ?? "";
		const preRead = input.preRead ?? "";
		const interleaveIds = input.interleaveIds ?? [];
		const artifactConfig = input.artifactConfig ?? null;
		const status: NodeStatus = input.status ?? "unstarted";

		db.prepare(
			`INSERT INTO learning_path_nodes (
				id, path_id, module_idx, node_idx, type, title, goal, anchor, pre_read,
				interleave_ids_json, artifact_config_json, status, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		).run(
			id,
			pathId,
			moduleIdx,
			nodeIdx,
			input.type,
			input.title,
			goal,
			anchor,
			preRead,
			JSON.stringify(interleaveIds),
			artifactConfig ? JSON.stringify(artifactConfig) : null,
			status,
			timestamp,
		);

		return {
			id,
			pathId,
			moduleIdx,
			nodeIdx,
			type: input.type,
			title: input.title,
			goal,
			anchor,
			preRead,
			interleaveIds: [...interleaveIds],
			artifactConfig,
			status,
			updatedAt: timestamp,
			unresolvedMistakeCount: 0,
		};
	}

	function getPathRecord(id: string): LearningPathRecord | null {
		const row = db
			.prepare("SELECT * FROM learning_paths WHERE id = ?")
			.get(id) as PathRow | undefined;
		return row ? rowToPath(row) : null;
	}

	function getPathDetail(id: string): LearningPathDetail | null {
		const path = getPathRecord(id);
		if (!path) return null;
		const nodeRows = db
			.prepare(
				"SELECT * FROM learning_path_nodes WHERE path_id = ? ORDER BY module_idx ASC, node_idx ASC, id ASC",
			)
			.all(id) as unknown as NodeRow[];
		const pivotRows = db
			.prepare("SELECT * FROM learning_path_pivots WHERE path_id = ? ORDER BY created_at DESC")
			.all(id) as unknown as PivotRow[];
		const artifactRows = db
			.prepare("SELECT * FROM learning_path_artifacts WHERE path_id = ? ORDER BY updated_at DESC")
			.all(id) as unknown as ArtifactRow[];
		const linkRows = db
			.prepare("SELECT chat_id, path_id, node_id FROM learning_path_chats WHERE path_id = ?")
			.all(id) as unknown as ChatLinkRow[];
		const baseNodes = nodeRows.map(rowToNode);
		const mistakeCounts = unresolvedMistakeCountsByNode(
			db,
			baseNodes.map((n) => n.id),
		);
		const nodes = baseNodes.map((n) => ({
			...n,
			unresolvedMistakeCount: mistakeCounts.get(n.id) ?? 0,
		}));
		const spineRow = db
			.prepare("SELECT source_spine_json FROM learning_paths WHERE id = ?")
			.get(id) as { source_spine_json: string } | undefined;
		const modules = buildModuleSummaries(
			nodes,
			moduleTitleHintsFromSpineJson(spineRow?.source_spine_json),
		);
		return {
			...path,
			nodes,
			pivots: pivotRows.map(rowToPivot),
			artifacts: artifactRows.map(rowToArtifact),
			chatLinks: linkRows.map((r) => ({ chatId: r.chat_id, pathId: r.path_id, nodeId: r.node_id })),
			modules,
			moduleCount: modules.length,
			watchpointCount: nodes.reduce((acc, n) => acc + (n.unresolvedMistakeCount ?? 0), 0),
		};
	}

	function getNode(nodeId: string): LearningPathNodeRecord | null {
		const row = db
			.prepare("SELECT * FROM learning_path_nodes WHERE id = ?")
			.get(nodeId) as NodeRow | undefined;
		if (!row) return null;
		const node = rowToNode(row);
		const counts = unresolvedMistakeCountsByNode(db, [node.id]);
		return { ...node, unresolvedMistakeCount: counts.get(node.id) ?? 0 };
	}

	return {
		listPaths() {
			const rows = db
				.prepare("SELECT * FROM learning_paths ORDER BY updated_at DESC")
				.all() as unknown as PathRow[];
			return rows.map((row) => {
				const path = rowToPath(row);
				const statusRows = db
					.prepare("SELECT status, COUNT(*) AS cnt FROM learning_path_nodes WHERE path_id = ? GROUP BY status")
					.all(path.id) as unknown as Array<{ status: NodeStatus; cnt: number }>;
				const statusCounts = emptyStatusCounts();
				let nodeCount = 0;
				for (const s of statusRows) {
					if (s.status in statusCounts) {
						statusCounts[s.status] = Number(s.cnt);
						nodeCount += Number(s.cnt);
					}
				}
				const pivotRow = db
					.prepare(
						"SELECT COUNT(*) AS cnt FROM learning_path_pivots WHERE path_id = ? AND status = 'pending'",
					)
					.get(path.id) as { cnt: number };
				const moduleRows = db
					.prepare(
						"SELECT module_idx, anchor FROM learning_path_nodes WHERE path_id = ? ORDER BY module_idx ASC, node_idx ASC",
					)
					.all(path.id) as unknown as Array<{ module_idx: number; anchor: string }>;
				const modules = buildModuleSummaries(
					moduleRows.map((r) => ({ moduleIdx: r.module_idx, anchor: r.anchor })),
					moduleTitleHintsFromSpineJson(row.source_spine_json),
				);
				return {
					...path,
					nodeCount,
					statusCounts,
					pendingPivotCount: Number(pivotRow?.cnt ?? 0),
					modules,
					moduleCount: modules.length,
					watchpointCount: countWatchpointsForPath(db, path.id),
				};
			});
		},

		getPath: getPathDetail,

		getPathByArchitectChat(architectChatId: string) {
			const row = db
				.prepare("SELECT id FROM learning_paths WHERE architect_chat_id = ? ORDER BY updated_at DESC LIMIT 1")
				.get(architectChatId) as { id: string } | undefined;
			return row ? getPathDetail(row.id) : null;
		},

		createPath(input, now = new Date().toISOString()) {
			const id = input.id ?? `lp_${randomUUID().slice(0, 12)}`;
			return withTransaction(db, () => {
				db.prepare(
					`INSERT INTO learning_paths (
						id, title, goal, source_spine_json, architect_chat_id, created_at, updated_at
					) VALUES (?, ?, ?, ?, ?, ?, ?)`,
				).run(
					id,
					input.title,
					input.goal ?? "",
					JSON.stringify(input.sourceSpine ?? []),
					input.architectChatId ?? null,
					now,
					now,
				);
				const nodes = (input.nodes ?? []).map((n, idx) => insertNodeRow(id, n, idx, now));
				const modules = buildModuleSummaries(
					nodes,
					moduleTitleHintsFromSpineJson(JSON.stringify(input.sourceSpine ?? [])),
				);
				return {
					id,
					title: input.title,
					goal: input.goal ?? "",
					sourceSpine: [...(input.sourceSpine ?? [])],
					architectChatId: input.architectChatId ?? null,
					createdAt: now,
					updatedAt: now,
					nodes,
					pivots: [],
					artifacts: [],
					chatLinks: [],
					modules,
					moduleCount: modules.length,
					watchpointCount: 0,
				};
			});
		},

		updatePath(id, patch, now = new Date().toISOString()) {
			const existing = getPathRecord(id);
			if (!existing) return null;
			const nextTitle = patch.title ?? existing.title;
			const nextGoal = patch.goal ?? existing.goal;
			const nextSpine = patch.sourceSpine ?? existing.sourceSpine;
			const nextArchitectChatId =
				patch.architectChatId === undefined ? existing.architectChatId : patch.architectChatId;
			db.prepare(
				`UPDATE learning_paths
				 SET title = ?, goal = ?, source_spine_json = ?, architect_chat_id = ?, updated_at = ?
				 WHERE id = ?`,
			).run(nextTitle, nextGoal, JSON.stringify(nextSpine), nextArchitectChatId, now, id);
			return {
				...existing,
				title: nextTitle,
				goal: nextGoal,
				sourceSpine: nextSpine,
				architectChatId: nextArchitectChatId,
				updatedAt: now,
			};
		},

		deletePath(id) {
			const result = db.prepare("DELETE FROM learning_paths WHERE id = ?").run(id);
			return Number(result.changes) > 0;
		},

		getNode,

		addNode(pathId, input, now = new Date().toISOString()) {
			if (!getPathRecord(pathId)) return null;
			return withTransaction(db, () => {
				const maxRow = db
					.prepare(
						"SELECT MAX(node_idx) AS max_idx FROM learning_path_nodes WHERE path_id = ? AND module_idx = ?",
					)
					.get(pathId, input.moduleIdx ?? 0) as { max_idx: number | null } | undefined;
				const nextIdx = (maxRow?.max_idx ?? -1) + 1;
				const node = insertNodeRow(pathId, input, nextIdx, now);
				db.prepare("UPDATE learning_paths SET updated_at = ? WHERE id = ?").run(now, pathId);
				return node;
			});
		},

		updateNode(nodeId, patch, now = new Date().toISOString()) {
			const existing = getNode(nodeId);
			if (!existing) return null;
			const next: LearningPathNodeRecord = {
				...existing,
				moduleIdx: patch.moduleIdx ?? existing.moduleIdx,
				nodeIdx: patch.nodeIdx ?? existing.nodeIdx,
				type: patch.type ?? existing.type,
				title: patch.title ?? existing.title,
				goal: patch.goal ?? existing.goal,
				anchor: patch.anchor ?? existing.anchor,
				preRead: patch.preRead ?? existing.preRead,
				interleaveIds: patch.interleaveIds ?? existing.interleaveIds,
				artifactConfig:
					patch.artifactConfig === undefined ? existing.artifactConfig : patch.artifactConfig,
				status: patch.status ?? existing.status,
				updatedAt: now,
			};
			withTransaction(db, () => {
				db.prepare(
					`UPDATE learning_path_nodes
					 SET module_idx = ?, node_idx = ?, type = ?, title = ?, goal = ?, anchor = ?,
					     pre_read = ?, interleave_ids_json = ?, artifact_config_json = ?, status = ?, updated_at = ?
					 WHERE id = ?`,
				).run(
					next.moduleIdx,
					next.nodeIdx,
					next.type,
					next.title,
					next.goal,
					next.anchor,
					next.preRead,
					JSON.stringify(next.interleaveIds),
					next.artifactConfig ? JSON.stringify(next.artifactConfig) : null,
					next.status,
					next.updatedAt,
					nodeId,
				);
				db.prepare("UPDATE learning_paths SET updated_at = ? WHERE id = ?").run(now, existing.pathId);
			});
			return next;
		},

		searchNodes(query, limit = 20) {
			const ftsQuery = buildSafeFtsQuery(query);
			if (!ftsQuery) return [];
			const capped = Math.max(1, Math.min(100, Math.trunc(limit)));
			const rows = db
				.prepare(
					`SELECT f.node_id, f.path_id, p.title AS path_title, n.title,
					        snippet(learning_path_nodes_fts, 2, '[', ']', '...', 18) AS snippet,
					        bm25(learning_path_nodes_fts) AS score
					 FROM learning_path_nodes_fts f
					 JOIN learning_path_nodes n ON n.id = f.node_id
					 JOIN learning_paths p ON p.id = f.path_id
					 WHERE learning_path_nodes_fts MATCH ?
					 ORDER BY score ASC
					 LIMIT ?`,
				)
				.all(ftsQuery, capped) as unknown as Array<{
				node_id: string;
				path_id: string;
				path_title: string;
				title: string;
				snippet: string;
				score: number;
			}>;
			return rows.map((r) => ({
				nodeId: r.node_id,
				pathId: r.path_id,
				pathTitle: r.path_title,
				title: r.title,
				snippet: r.snippet,
				score: r.score,
			}));
		},

		linkChat(chatId, pathId, nodeId) {
			db.prepare(
				`INSERT INTO learning_path_chats (chat_id, path_id, node_id)
				 VALUES (?, ?, ?)
				 ON CONFLICT(chat_id) DO UPDATE SET path_id = excluded.path_id, node_id = excluded.node_id`,
			).run(chatId, pathId, nodeId);
			return { chatId, pathId, nodeId };
		},

		unlinkChat(chatId, pathId, nodeId) {
			const result = db
				.prepare(
					"DELETE FROM learning_path_chats WHERE chat_id = ? AND path_id = ? AND node_id = ?",
				)
				.run(chatId, pathId, nodeId);
			return Number(result.changes) > 0;
		},

		getChatLink(chatId) {
			const link = db
				.prepare("SELECT chat_id, path_id, node_id FROM learning_path_chats WHERE chat_id = ?")
				.get(chatId) as ChatLinkRow | undefined;
			if (!link) return null;
			const path = getPathRecord(link.path_id);
			const node = getNode(link.node_id);
			if (!path || !node) return null;
			return { chatId: link.chat_id, path, node };
		},

		listNodeChats(nodeId) {
			const rows = db
				.prepare("SELECT chat_id, path_id, node_id FROM learning_path_chats WHERE node_id = ?")
				.all(nodeId) as unknown as ChatLinkRow[];
			return rows.map((r) => ({ chatId: r.chat_id, pathId: r.path_id, nodeId: r.node_id }));
		},

		attachReading(readingId, pathId, nodeId) {
			const node = getNode(nodeId);
			if (!node || node.pathId !== pathId || !hasTable(db, "readings")) return false;
			const exists = db.prepare("SELECT id FROM readings WHERE id = ?").get(readingId);
			if (!exists) return false;
			const result = db
				.prepare("UPDATE readings SET path_node_id = ? WHERE id = ?")
				.run(nodeId, readingId);
			return Number(result.changes) > 0;
		},

		detachReading(readingId, pathId, nodeId) {
			const node = getNode(nodeId);
			if (!node || node.pathId !== pathId || !hasTable(db, "readings")) return false;
			const result = db
				.prepare("UPDATE readings SET path_node_id = NULL WHERE id = ? AND path_node_id = ?")
				.run(readingId, nodeId);
			return Number(result.changes) > 0;
		},

		createPivot(input, now = new Date().toISOString()) {
			const id = input.id ?? `lpp_${randomUUID().slice(0, 12)}`;
			db.prepare(
				`INSERT INTO learning_path_pivots (
					id, path_id, node_id, chat_id, pivot_type, diagnosis, proposed_node_json, status, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
			).run(
				id,
				input.pathId,
				input.nodeId ?? null,
				input.chatId ?? null,
				input.pivotType,
				input.diagnosis,
				input.proposedNode ? JSON.stringify(input.proposedNode) : null,
				now,
				now,
			);
			return {
				id,
				pathId: input.pathId,
				nodeId: input.nodeId ?? null,
				chatId: input.chatId ?? null,
				pivotType: input.pivotType,
				diagnosis: input.diagnosis,
				proposedNode: input.proposedNode ?? null,
				status: "pending",
				createdAt: now,
				updatedAt: now,
			};
		},

		resolvePivot(pathId, pivotId, decision, insertProposedNode = true, now = new Date().toISOString()) {
			const row = db
				.prepare("SELECT * FROM learning_path_pivots WHERE id = ? AND path_id = ?")
				.get(pivotId, pathId) as PivotRow | undefined;
			if (!row) return null;
			const pivot = rowToPivot(row);
			return withTransaction(db, () => {
				db.prepare("UPDATE learning_path_pivots SET status = ?, updated_at = ? WHERE id = ?").run(
					decision,
					now,
					pivotId,
				);
				let insertedNode: LearningPathNodeRecord | null = null;
				if (decision === "accepted" && insertProposedNode && pivot.proposedNode) {
					const prop = pivot.proposedNode;
					const moduleIdx = prop.moduleIdx ?? 0;
					const maxRow = db
						.prepare(
							"SELECT MAX(node_idx) AS max_idx FROM learning_path_nodes WHERE path_id = ? AND module_idx = ?",
						)
						.get(pathId, moduleIdx) as { max_idx: number | null } | undefined;
					insertedNode = insertNodeRow(
						pathId,
						{
							moduleIdx,
							nodeIdx: prop.nodeIdx ?? (maxRow?.max_idx ?? -1) + 1,
							type: prop.type,
							title: prop.title,
							goal: prop.goal,
							anchor: prop.anchor,
							preRead: prop.preRead,
							interleaveIds: prop.interleaveIds,
							artifactConfig: prop.artifactConfig,
						},
						(maxRow?.max_idx ?? -1) + 1,
						now,
					);
				}
				db.prepare("UPDATE learning_paths SET updated_at = ? WHERE id = ?").run(now, pathId);
				return {
					pivot: { ...pivot, status: decision, updatedAt: now },
					insertedNode,
				};
			});
		},

		saveArtifact(pathId, nodeId, input, now = new Date().toISOString()) {
			const node = getNode(nodeId);
			if (!node || node.pathId !== pathId) return null;
			const id = input.id ?? `lpa_${randomUUID().slice(0, 12)}`;
			db.prepare(
				`INSERT INTO learning_path_artifacts (
					id, path_id, node_id, chat_id, kind, title, content_md, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			).run(
				id,
				pathId,
				nodeId,
				input.chatId ?? null,
				input.kind,
				input.title,
				input.contentMd ?? "",
				now,
				now,
			);
			return {
				id,
				pathId,
				nodeId,
				chatId: input.chatId ?? null,
				kind: input.kind,
				title: input.title,
				contentMd: input.contentMd ?? "",
				createdAt: now,
				updatedAt: now,
			};
		},

		getNodeCommandCenter(nodeId) {
			const node = getNode(nodeId);
			if (!node) return null;
			const path = getPathRecord(node.pathId);
			if (!path) return null;

			const chatRows = db
				.prepare(
					`SELECT c.id AS chat_id, c.title, c.kind, c.updated_at
					 FROM learning_path_chats lpc
					 JOIN chats c ON c.id = lpc.chat_id
					 WHERE lpc.node_id = ?
					 ORDER BY c.updated_at DESC`,
				)
				.all(nodeId) as unknown as Array<{
				chat_id: string;
				title: string;
				kind: string;
				updated_at: string;
			}>;

			const practiceSummaries: NodePracticeSummary[] = chatRows
				.filter((r) => r.kind === "practice")
				.map((r) => summarizePracticeChat(db, r.chat_id, r.title));

			const unresolvedMistakes: NodeMistakeSummary[] = hasTable(db, "mistakes")
				? (
						db
							.prepare(
								`SELECT id, status, subject, concept, cause, why_happened, how_to_avoid, topic, rung, created_at
								 FROM mistakes
								 WHERE path_node_id = ? AND status IN ('pending', 'saved')
								 ORDER BY created_at DESC`,
							)
							.all(nodeId) as unknown as Array<{
							id: string;
							status: string;
							subject: string;
							concept: string;
							cause: string;
							why_happened: string;
							how_to_avoid: string;
							topic: string | null;
							rung: string | null;
							created_at: string;
						}>
					).map((m) => ({
						id: m.id,
						status: m.status,
						subject: m.subject,
						concept: m.concept,
						cause: m.cause,
						whyHappened: m.why_happened,
						howToAvoid: m.how_to_avoid,
						topic: m.topic,
						rung: m.rung,
						createdAt: m.created_at,
					}))
				: [];

			const readings: NodeReadingSummary[] = hasTable(db, "readings")
				? (
						db
							.prepare(
								`SELECT id, kind, title, status, created_at
								 FROM readings
								 WHERE path_node_id = ?
								 ORDER BY created_at DESC`,
							)
							.all(nodeId) as unknown as Array<{
							id: string;
							kind: string;
							title: string;
							status: string;
							created_at: string;
						}>
					).map((r) => ({
						id: r.id,
						kind: r.kind,
						title: r.title,
						status: r.status,
						createdAt: r.created_at,
					}))
				: [];

			const pendingPivotRows = db
				.prepare(
					"SELECT * FROM learning_path_pivots WHERE path_id = ? AND node_id = ? AND status = 'pending' ORDER BY created_at DESC",
				)
				.all(node.pathId, nodeId) as unknown as PivotRow[];

			const artifactRows = db
				.prepare(
					"SELECT * FROM learning_path_artifacts WHERE node_id = ? ORDER BY updated_at DESC",
				)
				.all(nodeId) as unknown as ArtifactRow[];

			return {
				node,
				pathTitle: path.title,
				linkedChats: chatRows.map((c) => ({
					chatId: c.chat_id,
					title: c.title,
					kind: c.kind,
					updatedAt: c.updated_at,
				})),
				practiceSummaries,
				unresolvedMistakes,
				readings,
				pendingPivots: pendingPivotRows.map(rowToPivot),
				artifacts: artifactRows.map(rowToArtifact),
			};
		},

		getPathHealth(pathId) {
			const detail = getPathDetail(pathId);
			if (!detail) return null;

			const statusCounts = emptyStatusCounts();
			const nodeTitleById = new Map<string, string>();
			for (const n of detail.nodes) {
				statusCounts[n.status] += 1;
				nodeTitleById.set(n.id, n.title);
			}

			const practiceChats = db
				.prepare(
					`SELECT c.id AS chat_id, c.title
					 FROM learning_path_chats lpc
					 JOIN chats c ON c.id = lpc.chat_id
					 WHERE lpc.path_id = ? AND c.kind = 'practice'`,
				)
				.all(pathId) as unknown as Array<{ chat_id: string; title: string }>;

			const practiceRungs: Record<string, number> = {};
			let totalPracticeAttempts = 0;
			let totalPracticeMisses = 0;
			for (const pc of practiceChats) {
				const summary = summarizePracticeChat(db, pc.chat_id, pc.title);
				totalPracticeAttempts += summary.attemptCount;
				totalPracticeMisses += summary.missCount;
				for (const [rung, count] of Object.entries(summary.rungDistribution)) {
					practiceRungs[rung] = (practiceRungs[rung] ?? 0) + count;
				}
			}

			const mistakesByCause: Record<string, number> = {};
			const nodeBucket = new Map<string, { nodeId: string | null; nodeTitle: string | null; count: number; causes: Record<string, number> }>();

			if (hasTable(db, "mistakes") && detail.nodes.length > 0) {
				const nodeIds = detail.nodes.map((n) => n.id);
				const placeholders = nodeIds.map(() => "?").join(", ");
				const mRows = db
					.prepare(
						`SELECT path_node_id, cause, COUNT(*) AS cnt
						 FROM mistakes
						 WHERE path_node_id IN (${placeholders}) AND status IN ('pending', 'saved')
						 GROUP BY path_node_id, cause`,
					)
					.all(...nodeIds) as unknown as Array<{
					path_node_id: string | null;
					cause: string;
					cnt: number;
				}>;
				for (const mr of mRows) {
					const cnt = Number(mr.cnt);
					mistakesByCause[mr.cause] = (mistakesByCause[mr.cause] ?? 0) + cnt;
					const key = mr.path_node_id ?? "__none__";
					let bucket = nodeBucket.get(key);
					if (!bucket) {
						bucket = {
							nodeId: mr.path_node_id,
							nodeTitle: mr.path_node_id ? (nodeTitleById.get(mr.path_node_id) ?? null) : null,
							count: 0,
							causes: {},
						};
						nodeBucket.set(key, bucket);
					}
					bucket.count += cnt;
					bucket.causes[mr.cause] = (bucket.causes[mr.cause] ?? 0) + cnt;
				}
			}

			return {
				pathId: detail.id,
				title: detail.title,
				totalNodes: detail.nodes.length,
				modules: detail.modules ?? [],
				moduleCount: detail.moduleCount ?? new Set(detail.nodes.map((n) => n.moduleIdx)).size,
				watchpointCount:
					detail.watchpointCount ??
					[...nodeBucket.values()].reduce((acc, b) => acc + b.count, 0),
				statusCounts,
				pendingPivotCount: detail.pivots.filter((p) => p.status === "pending").length,
				practiceRungs,
				totalPracticeAttempts,
				totalPracticeMisses,
				mistakesByCause,
				mistakesByNode: [...nodeBucket.values()].sort((a, b) => b.count - a.count),
			};
		},
	};
}
