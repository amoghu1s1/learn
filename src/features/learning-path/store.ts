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
	modules_json?: string | null;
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
	inserted_node_id?: string | null;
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

export class PivotAlreadyResolvedError extends Error {
	readonly code = 409;
	readonly status = 409 as const;
	constructor(pivotId: string, status: string) {
		super(`Pivot "${pivotId}" has already been ${status} and cannot be resolved again.`);
		this.name = "PivotAlreadyResolvedError";
	}
}

function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
	try {
		const rows = db.prepare(`PRAGMA table_info(${table})`).all() as unknown as Array<{ name: string }>;
		return rows.some((r) => r.name === column);
	} catch { return false; }
}

export function parseModulesJson(raw: string | null | undefined): LearningPathModuleSummary[] {
	if (!raw) return [];
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (!Array.isArray(parsed)) return [];
		const out: LearningPathModuleSummary[] = [];
		parsed.forEach((item, i) => {
			if (!item || typeof item !== "object" || Array.isArray(item)) return;
			const rec = item as Record<string, unknown>;
			const idx = typeof rec.idx === "number" ? rec.idx : typeof rec.moduleIdx === "number" ? rec.moduleIdx : i;
			const title = typeof rec.title === "string" && rec.title.trim() ? rec.title.trim() : `Module ${idx + 1}`;
			out.push({ idx, title, ...(typeof rec.goal === "string" && rec.goal.trim() ? { goal: rec.goal } : {}) });
		});
		return out.sort((a,b)=>a.idx-b.idx);
	} catch { return []; }
}

export function normalizeModulesInput(mods: readonly { idx?: number; moduleIdx?: number; title: string; goal?: string }[] | undefined | null): LearningPathModuleSummary[] {
	if (!mods) return [];
	return mods.map((m,i)=>({ idx: m.idx ?? m.moduleIdx ?? i, title: m.title?.trim() ? m.title.trim() : `Module ${(m.idx ?? m.moduleIdx ?? i)+1}`, ...(m.goal?.trim()?{goal:m.goal}:{}) })).sort((a,b)=>a.idx-b.idx);
}

function rowToPath(row: PathRow): LearningPathRecord {
	const spine = parseJson<unknown>(row.source_spine_json, []);
	return {
		id: row.id,
		title: row.title,
		goal: row.goal,
		sourceSpine: Array.isArray(spine) ? (spine as SourceSpineEntry[]) : [],
		modules: parseModulesJson(row.modules_json),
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
		insertedNodeId: row.inserted_node_id ?? null,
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
	storedModules: readonly LearningPathModuleSummary[] = [],
	goalHints: ReadonlyMap<number, string> = new Map(),
): LearningPathModuleSummary[] {
	const idxSet = new Set<number>();
	const anchorHints = new Map<number, string>();
	for (const m of storedModules) idxSet.add(m.idx);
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
	const storedByIdx = new Map(storedModules.map((m) => [m.idx, m]));
	return [...idxSet].sort((a, b) => a - b).map((idx) => {
		const stored = storedByIdx.get(idx);
		const goal = stored?.goal ?? goalHints.get(idx);
		return { idx, title: stored?.title ?? titleHints.get(idx) ?? anchorHints.get(idx) ?? `Module ${idx + 1}`, ...(goal ? { goal } : {}) };
	});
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
			`SELECT COALESCE(m.path_node_id, lpc.node_id) AS eff_node_id, COUNT(*) AS cnt FROM mistakes m
			 LEFT JOIN learning_path_chats lpc ON lpc.chat_id = m.chat_id
			 WHERE (m.path_node_id IN (${placeholders})
				 OR (m.path_node_id IS NULL AND lpc.node_id IN (${placeholders})))
			   AND m.status IN ('pending', 'saved')
			 GROUP BY eff_node_id`,
		)
		.all(...nodeIds, ...nodeIds) as unknown as Array<{ eff_node_id: string | null; cnt: number }>;
	for (const row of rows) {
		if (row.eff_node_id) counts.set(row.eff_node_id, Number(row.cnt));
	}
	return counts;
}

function countWatchpointsForPath(db: DatabaseSync, pathId: string): number {
	if (!hasTable(db, "mistakes")) return 0;
	const row = db
		.prepare(
			`SELECT COUNT(*) AS cnt FROM mistakes m
			 LEFT JOIN learning_path_nodes n ON n.id = m.path_node_id
			 LEFT JOIN learning_path_chats lpc ON lpc.chat_id = m.chat_id
			 WHERE COALESCE(n.path_id, lpc.path_id) = ? AND m.status IN ('pending', 'saved')`,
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
	// Union target + topic work (mixed sessions carry both); exclude
	// `untested` graph-context picks so they never inflate denominators.
	const items = [...ledger.targets, ...ledger.topics].filter((i) => i.status !== "untested");
	// Per-conclude tally from the fold (R0 = clean solve; R1+R2 on one topic both kept).
	const rungDistribution: Record<string, number> = { ...(ledger.rungDistribution ?? {}) };
	const statusDistribution = { solid: 0, shaky: 0, missed: 0 };
	let resolvedTargetCount = 0;
	for (const item of items) {
		if (item.status === "solid" || item.status === "shaky" || item.status === "missed") {
			statusDistribution[item.status] += 1;
		}
		if (item.status === "solid") resolvedTargetCount += 1;
	}
	return {
		chatId,
		title,
		rungDistribution,
		statusDistribution,
		targetCount: items.length,
		resolvedTargetCount,
		attemptCount: ledger.problemsAttempted,
		missCount: statusDistribution.missed,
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
	attachReading(readingId: string, pathId: string, nodeId: string, opts?: { force?: boolean }): boolean;
	deleteArtifact(pathId: string, artifactId: string, nodeId?: string): boolean;
	findChat(chatId: string): { id: string; title: string; kind: string } | null;
	getReading(readingId: string): { id: string; kind: string; title: string; status: string; pathNodeId: string | null; contentMd?: string; createdAt: string; updatedAt: string } | null;
	listReadings(limit?: number): Array<{ id: string; kind: string; title: string; status: string; pathNodeId: string | null; updatedAt: string }>;
	collectWatchpoints(nodeId: string, limit?: number): NodeMistakeSummary[];
	logPathError(nodeId: string, input: { concept: string; cause?: string; whyHappened: string; howToAvoid: string; subject?: string; topic?: string | null; problemStatement?: string | null; chatId?: string | null; sourceKind?: string }, now?: string): NodeMistakeSummary | null;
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
		opts?: { knownIds?: ReadonlySet<string>; defaultInterleaveIds?: readonly string[] },
	): LearningPathNodeRecord {
		const id = input.id ?? `lpn_${randomUUID().slice(0, 12)}`;
		const moduleIdx = input.moduleIdx ?? 0;
		const nodeIdx = input.nodeIdx ?? fallbackIdx;
		const goal = input.goal ?? "";
		const anchor = input.anchor ?? "";
		const preRead = input.preRead ?? "";
		let interleaveIds: string[] = input.interleaveIds ? [...input.interleaveIds] : [...(opts?.defaultInterleaveIds ?? [])];
		{
			const seen = new Set<string>();
			interleaveIds = interleaveIds.filter((x) => {
				if (!x || x === id || seen.has(x)) return false;
				if (opts?.knownIds && !opts.knownIds.has(x)) return false;
				seen.add(x); return true;
			});
		}
		const artifactConfig = input.artifactConfig ?? null;
		const status: NodeStatus = "unstarted";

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
		let spineRow: { source_spine_json: string; modules_json?: string | null } | undefined;
		try {
			spineRow = db.prepare("SELECT source_spine_json, modules_json FROM learning_paths WHERE id = ?").get(id) as { source_spine_json: string; modules_json?: string | null } | undefined;
		} catch {
			spineRow = db.prepare("SELECT source_spine_json FROM learning_paths WHERE id = ?").get(id) as { source_spine_json: string } | undefined;
		}
		const storedModules = parseModulesJson(spineRow?.modules_json) .length ? parseModulesJson(spineRow?.modules_json) : (path.modules ?? []);
		const modules = buildModuleSummaries(
			nodes,
			moduleTitleHintsFromSpineJson(spineRow?.source_spine_json),
			storedModules.length ? storedModules : parseModulesJson(undefined),
		);
		return {
			...path,
			nodes,
			pivots: pivotRows.map(rowToPivot),
			artifacts: artifactRows.map(rowToArtifact),
			chatLinks: linkRows.map((r) => ({ chatId: r.chat_id, pathId: r.path_id, nodeId: r.node_id })),
			modules,
			moduleCount: new Set(nodes.map((n) => n.moduleIdx)).size,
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
				const storedMods = parseModulesJson(row.modules_json);
				const modules = buildModuleSummaries(
					moduleRows.map((r) => ({ moduleIdx: r.module_idx, anchor: r.anchor })),
					moduleTitleHintsFromSpineJson(row.source_spine_json),
					storedMods.length ? storedMods : (path.modules ?? []),
				);
				return {
					...path,
					nodeCount,
					statusCounts,
					pendingPivotCount: Number(pivotRow?.cnt ?? 0),
					modules,
					moduleCount: new Set(moduleRows.map((r) => r.module_idx)).size,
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
			const hasModsCol = hasColumn(db, "learning_paths", "modules_json");
			return withTransaction(db, () => {
				const nodeInputs = input.nodes ?? [];
				const assignedIds = nodeInputs.map((n) => n.id ?? `lpn_${randomUUID().slice(0, 12)}`);
				const knownIds = new Set(assignedIds);
				if (hasModsCol) {
					db.prepare(
						`INSERT INTO learning_paths (
							id, title, goal, source_spine_json, modules_json, architect_chat_id, created_at, updated_at
						) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
					).run(
						id,
						input.title,
						input.goal ?? "",
						JSON.stringify(input.sourceSpine ?? []),
						JSON.stringify(normalizeModulesInput(input.modules).length ? normalizeModulesInput(input.modules) : []),
						input.architectChatId ?? null,
						now,
						now,
					);
				} else {
					db.prepare(
						`INSERT INTO learning_paths (
							id, title, goal, source_spine_json, architect_chat_id, created_at, updated_at
						) VALUES (?, ?, ?, ?, ?, ?, ?)`,
					).run(id, input.title, input.goal ?? "", JSON.stringify(input.sourceSpine ?? []), input.architectChatId ?? null, now, now);
				}
				const nodes = nodeInputs.map((n, idx) => insertNodeRow(id, { ...n, id: assignedIds[idx] }, idx, now, { knownIds, defaultInterleaveIds: assignedIds.slice(0, idx).slice(-2) }));
				let modules = normalizeModulesInput(input.modules);
				if (!modules.length) {
					modules = buildModuleSummaries(nodes, moduleTitleHintsFromSpineJson(JSON.stringify(input.sourceSpine ?? [])));
					// persist derived only if caller supplied modules; keep derived in return
					modules = modules.map((m) => ({ idx: m.idx, title: m.title }));
				} else {
					modules = buildModuleSummaries(nodes, moduleTitleHintsFromSpineJson(JSON.stringify(input.sourceSpine ?? [])), modules);
				}
				if (hasModsCol && normalizeModulesInput(input.modules).length) {
					db.prepare("UPDATE learning_paths SET modules_json = ? WHERE id = ?").run(JSON.stringify(normalizeModulesInput(input.modules)), id);
				}
				return {
					id,
					title: input.title,
					goal: input.goal ?? "",
					sourceSpine: [...(input.sourceSpine ?? [])],
					modules,
					architectChatId: input.architectChatId ?? null,
					createdAt: now,
					updatedAt: now,
					nodes,
					pivots: [],
					artifacts: [],
					chatLinks: [],
					moduleCount: new Set(nodes.map((n) => n.moduleIdx)).size,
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
			const nextModules = patch.modules !== undefined ? normalizeModulesInput(patch.modules) : (existing.modules ?? []);
			const removeNodeIds = [...new Set(patch.removeNodeIds ?? [])];
			return withTransaction(db, () => {
				if (removeNodeIds.length > 0) {
					// Validate every ID exists on this path before mutating anything.
					const rows = db
						.prepare("SELECT id FROM learning_path_nodes WHERE path_id = ?")
						.all(id) as unknown as Array<{ id: string }>;
					const known = new Set(rows.map((r) => r.id));
					const unknown = removeNodeIds.filter((n) => !known.has(n));
					if (unknown.length > 0) {
						throw new Error(`Unknown node id(s) for path "${id}": ${unknown.join(", ")}`);
					}
					const placeholders = removeNodeIds.map(() => "?").join(", ");
					// Dependent rows: chats/artifacts FK CASCADE and pivots FK SET NULL,
					// but readings/mistakes path_node_id has no FK — clean up explicitly
					// so deletion works regardless of PRAGMA foreign_keys.
					if (hasTable(db, "readings")) {
						try { db.prepare(`UPDATE readings SET path_node_id = NULL WHERE path_node_id IN (${placeholders})`).run(...removeNodeIds); } catch { /* table shape variant */ }
					}
					if (hasTable(db, "mistakes")) {
						try { db.prepare(`UPDATE mistakes SET path_node_id = NULL WHERE path_node_id IN (${placeholders})`).run(...removeNodeIds); } catch { /* table shape variant */ }
					}
					try { db.prepare(`DELETE FROM learning_path_chats WHERE node_id IN (${placeholders})`).run(...removeNodeIds); } catch { /* ignore */ }
					try { db.prepare(`DELETE FROM learning_path_artifacts WHERE node_id IN (${placeholders})`).run(...removeNodeIds); } catch { /* ignore */ }
					try { db.prepare(`UPDATE learning_path_pivots SET node_id = NULL WHERE node_id IN (${placeholders})`).run(...removeNodeIds); } catch { /* ignore */ }
					if (hasColumn(db, "learning_path_pivots", "inserted_node_id")) {
						try { db.prepare(`UPDATE learning_path_pivots SET inserted_node_id = NULL WHERE inserted_node_id IN (${placeholders})`).run(...removeNodeIds); } catch { /* ignore */ }
					}
					db.prepare(`DELETE FROM learning_path_nodes WHERE path_id = ? AND id IN (${placeholders})`).run(id, ...removeNodeIds);
					// Prune deleted ids from survivors' interleaveIds (the only id-list
					// field on nodes; there is no prereqIds column) and re-index nodeIdx
					// sequentially within each module.
					const removed = new Set(removeNodeIds);
					const survivors = db
						.prepare("SELECT id, module_idx, node_idx, interleave_ids_json FROM learning_path_nodes WHERE path_id = ? ORDER BY module_idx ASC, node_idx ASC, id ASC")
						.all(id) as unknown as Array<{ id: string; module_idx: number; node_idx: number; interleave_ids_json: string }>;
					const byModule = new Map<number, typeof survivors>();
					for (const row of survivors) {
						const list = byModule.get(row.module_idx) ?? [];
						list.push(row);
						byModule.set(row.module_idx, list);
					}
					for (const list of byModule.values()) {
						list.forEach((row, idx) => {
							const interleave = parseJson<unknown>(row.interleave_ids_json, []);
							const pruned = Array.isArray(interleave)
								? interleave.filter((v): v is string => typeof v === "string" && !removed.has(v))
								: [];
							const interleaveChanged = JSON.stringify(pruned) !== JSON.stringify(Array.isArray(interleave) ? interleave : []);
							if (idx !== row.node_idx || interleaveChanged) {
								db.prepare("UPDATE learning_path_nodes SET node_idx = ?, interleave_ids_json = ?, updated_at = ? WHERE id = ?")
									.run(idx, JSON.stringify(pruned), now, row.id);
							}
						});
					}
				}
				if (hasColumn(db, "learning_paths", "modules_json")) {
					db.prepare(
						`UPDATE learning_paths
						 SET title = ?, goal = ?, source_spine_json = ?, modules_json = ?, architect_chat_id = ?, updated_at = ?
						 WHERE id = ?`,
					).run(nextTitle, nextGoal, JSON.stringify(nextSpine), JSON.stringify(nextModules), nextArchitectChatId, now, id);
				} else {
					db.prepare(
						`UPDATE learning_paths
						 SET title = ?, goal = ?, source_spine_json = ?, architect_chat_id = ?, updated_at = ?
						 WHERE id = ?`,
					).run(nextTitle, nextGoal, JSON.stringify(nextSpine), nextArchitectChatId, now, id);
				}
				return {
					...existing,
					title: nextTitle,
					goal: nextGoal,
					sourceSpine: nextSpine,
					modules: nextModules,
					architectChatId: nextArchitectChatId,
					updatedAt: now,
				};
			});
		},

		deletePath(id) {
			let deleted = false;
			withTransaction(db, () => {
				if (hasTable(db, "mistakes")) {
					try { db.prepare("UPDATE mistakes SET path_node_id = NULL WHERE path_node_id IN (SELECT id FROM learning_path_nodes WHERE path_id = ?)").run(id); } catch { /* table shape variant */ }
				}
				if (hasTable(db, "readings")) {
					try { db.prepare("UPDATE readings SET path_node_id = NULL WHERE path_node_id IN (SELECT id FROM learning_path_nodes WHERE path_id = ?)").run(id); } catch { /* ignore */ }
				}
				const result = db.prepare("DELETE FROM learning_paths WHERE id = ?").run(id);
				deleted = Number(result.changes) > 0;
			});
			return deleted;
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
				const existingRows = db.prepare("SELECT id FROM learning_path_nodes WHERE path_id = ? ORDER BY module_idx ASC, node_idx ASC, id ASC").all(pathId) as unknown as Array<{id:string}>;
				const knownIds = new Set(existingRows.map(r=>r.id));
				const assignedId = input.id ?? `lpn_${randomUUID().slice(0, 12)}`;
				knownIds.add(assignedId);
				const node = insertNodeRow(pathId, { ...input, id: assignedId }, nextIdx, now, { knownIds, defaultInterleaveIds: existingRows.slice(-2).map(r=>r.id) });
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

		attachReading(readingId, pathId, nodeId, opts?: { force?: boolean }) {
			const node = getNode(nodeId);
			if (!node || node.pathId !== pathId || !hasTable(db, "readings")) return false;
			const exists = db.prepare("SELECT id, path_node_id FROM readings WHERE id = ?").get(readingId) as { id: string; path_node_id: string | null } | undefined;
			if (!exists) return false;
			if (exists.path_node_id && exists.path_node_id !== nodeId && !opts?.force) return false;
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
			return withTransaction(db, () => {
				const row = db
					.prepare("SELECT * FROM learning_path_pivots WHERE id = ? AND path_id = ?")
					.get(pivotId, pathId) as PivotRow | undefined;
				if (!row) return null;
				if (row.status !== "pending") throw new PivotAlreadyResolvedError(pivotId, row.status);
				const pivot = rowToPivot(row);
				let insertedNode: LearningPathNodeRecord | null = null;
				if (decision === "accepted" && insertProposedNode) {
					const anchorNode = pivot.nodeId ? getNode(pivot.nodeId) : null;
					const prop = pivot.proposedNode;
					const moduleIdx = anchorNode ? anchorNode.moduleIdx : (prop?.moduleIdx ?? 0);
					let insertIdx: number;
					if (anchorNode) {
						insertIdx = anchorNode.nodeIdx + 1;
						db.prepare("UPDATE learning_path_nodes SET node_idx = node_idx + 1 WHERE path_id = ? AND module_idx = ? AND node_idx >= ?").run(pathId, moduleIdx, insertIdx);
					} else {
						const maxRow = db.prepare("SELECT MAX(node_idx) AS max_idx FROM learning_path_nodes WHERE path_id = ? AND module_idx = ?").get(pathId, moduleIdx) as { max_idx: number | null } | undefined;
						insertIdx = (maxRow?.max_idx ?? -1) + 1;
					}
					const diagnosisLine = (pivot.diagnosis || "").split(/[\r\n]+/).map((s) => s.trim()).filter(Boolean)[0] ?? "";
					const fallbackTitle = diagnosisLine ? diagnosisLine.slice(0, 120) : "Bridge repair";
					const validTypes: string[] = ["holistic","concept","contrast","skill","checkpoint","bridge"];
					const proposedType = prop?.type && validTypes.includes(prop.type) ? prop.type : (validTypes.includes(pivot.pivotType) ? pivot.pivotType as NodeType : "bridge");
					const knownRows = db.prepare("SELECT id FROM learning_path_nodes WHERE path_id = ?").all(pathId) as unknown as Array<{id:string}>;
					const knownIds = new Set(knownRows.map(r=>r.id));
					insertedNode = insertNodeRow(
						pathId,
						{
							moduleIdx,
							nodeIdx: insertIdx,
							type: proposedType,
							title: prop?.title ?? fallbackTitle,
							goal: prop?.goal ?? pivot.diagnosis,
							anchor: prop?.anchor ?? anchorNode?.anchor ?? "",
							preRead: prop?.preRead ?? "",
							interleaveIds: prop?.interleaveIds && prop.interleaveIds.length ? prop.interleaveIds : (anchorNode ? [anchorNode.id] : []),
							artifactConfig: prop?.artifactConfig ?? null,
						},
						insertIdx,
						now,
						{ knownIds },
					);
					knownIds.add(insertedNode.id);
				}
				const hasInsertedCol = hasColumn(db, "learning_path_pivots", "inserted_node_id");
				if (hasInsertedCol) {
					db.prepare("UPDATE learning_path_pivots SET status = ?, inserted_node_id = ?, updated_at = ? WHERE id = ?").run(decision, insertedNode?.id ?? null, now, pivotId);
				} else {
					db.prepare("UPDATE learning_path_pivots SET status = ?, updated_at = ? WHERE id = ?").run(decision, now, pivotId);
				}
				db.prepare("UPDATE learning_paths SET updated_at = ? WHERE id = ?").run(now, pathId);
				return {
					pivot: { ...pivot, status: decision, insertedNodeId: insertedNode?.id ?? null, updatedAt: now },
					insertedNode,
				};
			});
		},

		deleteArtifact(pathId, artifactId, nodeId) {
			const row = db.prepare("SELECT id, node_id FROM learning_path_artifacts WHERE id = ? AND path_id = ?").get(artifactId, pathId) as { id: string; node_id: string } | undefined;
			if (!row) return false;
			if (nodeId && row.node_id !== nodeId) return false;
			const r = db.prepare("DELETE FROM learning_path_artifacts WHERE id = ?").run(artifactId);
			return Number(r.changes) > 0;
		},

		findChat(chatId) {
			if (!hasTable(db, "chats")) return null;
			const row = db.prepare("SELECT id, title, kind FROM chats WHERE id = ?").get(chatId) as { id: string; title: string; kind: string } | undefined;
			return row ?? null;
		},

		getReading(readingId) {
			if (!hasTable(db, "readings")) return null;
			const row = db.prepare("SELECT id, kind, title, status, path_node_id, content_md, created_at, updated_at FROM readings WHERE id = ?").get(readingId) as { id: string; kind: string; title: string; status: string; path_node_id: string | null; content_md: string; created_at: string; updated_at: string } | undefined;
			if (!row) return null;
			return { id: row.id, kind: row.kind, title: row.title, status: row.status, pathNodeId: row.path_node_id, contentMd: row.content_md, createdAt: row.created_at, updatedAt: row.updated_at };
		},

		listReadings(limit = 100) {
			if (!hasTable(db, "readings")) return [];
			const capped = Math.max(1, Math.min(500, Math.trunc(limit) || 100));
			const rows = db.prepare("SELECT id, kind, title, status, path_node_id, updated_at FROM readings ORDER BY updated_at DESC LIMIT ?").all(capped) as unknown as Array<{ id: string; kind: string; title: string; status: string; path_node_id: string | null; updated_at: string }>;
			return rows.map((r) => ({ id: r.id, kind: r.kind, title: r.title, status: r.status, pathNodeId: r.path_node_id, updatedAt: r.updated_at }));
		},

		collectWatchpoints(nodeId, limit = 8) {
			const node = getNode(nodeId);
			if (!node || !hasTable(db, "mistakes")) return [];
			const max = Math.max(0, Math.trunc(limit));
			if (max === 0) return [];
			const orderedRows = db.prepare("SELECT * FROM learning_path_nodes WHERE path_id = ? ORDER BY module_idx ASC, node_idx ASC, id ASC").all(node.pathId) as unknown as NodeRow[];
			const ordered = orderedRows.map(rowToNode);
			const idx = ordered.findIndex((n) => n.id === nodeId);
			if (idx === -1) return [];
			const upstream = ordered.slice(0, idx);
			const interleaved = node.interleaveIds.map((id) => ordered.find((n) => n.id === id)).filter((n): n is LearningPathNodeRecord => Boolean(n));
			const seen = new Set<string>();
			const sources: LearningPathNodeRecord[] = [];
			for (const src of [node, ...interleaved, ...[...upstream].reverse()]) {
				if (seen.has(src.id)) continue;
				seen.add(src.id); sources.push(src);
			}
			const out: NodeMistakeSummary[] = [];
			for (const src of sources) {
				const rows = db.prepare(`SELECT id, status, subject, concept, cause, why_happened, how_to_avoid, topic, rung, created_at FROM mistakes WHERE (path_node_id = ? OR (path_node_id IS NULL AND chat_id IN (SELECT chat_id FROM learning_path_chats WHERE node_id = ?))) AND status IN ('pending','saved') ORDER BY created_at DESC`).all(src.id, src.id) as unknown as Array<{ id: string; status: string; subject: string; concept: string; cause: string; why_happened: string; how_to_avoid: string; topic: string | null; rung: string | null; created_at: string }>;
				for (const m of rows) {
					out.push({ id: m.id, status: m.status, subject: m.subject, concept: m.concept, cause: m.cause, whyHappened: m.why_happened, howToAvoid: m.how_to_avoid, topic: m.topic, rung: m.rung, createdAt: m.created_at });
					if (out.length >= max) return out;
				}
			}
			return out;
		},

		logPathError(nodeId, input, now = new Date().toISOString()) {
			const node = getNode(nodeId);
			if (!node || !hasTable(db, "mistakes")) return null;
			const validCauses = ["Misconception","Mix-up","Never learned","Forgot","Didn't apply","Wrong steps","Better method"];
			const cause = input.cause && validCauses.includes(input.cause) ? input.cause : "Misconception";
			const sourceKind = input.sourceKind === "practice" ? "practice" : input.sourceKind === "teach" ? "teach" : "manual";
			const id = `mst_${randomUUID().slice(0, 12)}`;
			const subject = input.subject?.trim() || "General";
			const concept = input.concept.trim() || "Path node misunderstanding";
			const why = input.whyHappened.trim() || concept;
			const avoid = input.howToAvoid.trim() || "Verify quietly whether the repair held before moving on.";
			db.prepare(`INSERT INTO mistakes (id, status, source_kind, chat_id, path_node_id, subject, concept, cause, why_happened, how_to_avoid, problem_statement, topic, rung, created_at, updated_at) VALUES (?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`).run(id, sourceKind, input.chatId ?? null, nodeId, subject, concept, cause, why, avoid, input.problemStatement ?? null, input.topic ?? null, now, now);
			return { id, status: "pending", subject, concept, cause, whyHappened: why, howToAvoid: avoid, topic: input.topic ?? null, rung: null, createdAt: now };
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
								 WHERE (path_node_id = ? OR (path_node_id IS NULL AND chat_id IN (SELECT chat_id FROM learning_path_chats WHERE node_id = ?))) AND status IN ('pending', 'saved')
								 ORDER BY created_at DESC`,
							)
							.all(nodeId, nodeId) as unknown as Array<{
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
								 WHERE path_node_id = ? AND status != 'failed'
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
						`SELECT COALESCE(m.path_node_id, lpc.node_id) AS path_node_id, m.cause, COUNT(*) AS cnt
						 FROM mistakes m
						 LEFT JOIN learning_path_chats lpc ON lpc.chat_id = m.chat_id
						 WHERE (m.path_node_id IN (${placeholders}) OR (m.path_node_id IS NULL AND lpc.node_id IN (${placeholders}))) AND m.status IN ('pending', 'saved')
						 GROUP BY path_node_id, m.cause`,
					)
					.all(...nodeIds, ...nodeIds) as unknown as Array<{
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
				moduleCount: new Set(detail.nodes.map((n) => n.moduleIdx)).size,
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
