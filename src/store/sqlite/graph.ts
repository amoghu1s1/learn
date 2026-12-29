/**
 * SQLite GraphStore adapter (`node:sqlite` DatabaseSync).
 *
 * Implements core/ports.ts GraphStore against the §3.2 tables:
 *   graph_nodes (rowid_seq, id, label, summary, payload_json)
 *   graph_chains (rowid_seq, payload_json)
 *   graph_checkpoints (rowid_seq, payload_json)
 *   notes_sources (id, payload_json)
 *   graph_positions (node_id, x, y, updated_at)
 */

import type { DatabaseSync } from "node:sqlite";
import type {
	ExtractionRunUsage,
	GraphChain,
	GraphNode,
	NotesSource,
	Position,
	ProvenancePoint,
	SessionCheckpoint,
} from "../../core/contracts.ts";
import type { GraphStore } from "../../core/ports.ts";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isString = (v: unknown): v is string => typeof v === "string";

const isProvenancePoint = (v: unknown): v is ProvenancePoint =>
	isRecord(v) && isString(v.chatId) && isString(v.messageId);

export const isGraphNode = (v: unknown): v is GraphNode =>
	isRecord(v) &&
	isString(v.id) &&
	isString(v.name) &&
	isString(v.statement) &&
	Array.isArray(v.aliases) &&
	v.aliases.every(isString) &&
	isString(v.createdAt) &&
	Array.isArray(v.provenance) &&
	v.provenance.every(isProvenancePoint);

export const isGraphChain = (v: unknown): v is GraphChain =>
	isRecord(v) &&
	isString(v.id) &&
	Array.isArray(v.premises) &&
	v.premises.length > 0 &&
	v.premises.every(isString) &&
	isString(v.conclusion) &&
	Array.isArray(v.provenance) &&
	v.provenance.every(isProvenancePoint) &&
	isString(v.createdAt);

export const isCheckpoint = (v: unknown): v is SessionCheckpoint =>
	isRecord(v) && isString(v.chatId) && isString(v.foldedAt);

export const isNotesSource = (v: unknown): v is NotesSource =>
	isRecord(v) && isString(v.id) && isString(v.filePath) && isString(v.importedAt);

const isPosition = (v: unknown): v is Position =>
	isRecord(v) &&
	typeof v.x === "number" &&
	Number.isFinite(v.x) &&
	typeof v.y === "number" &&
	Number.isFinite(v.y);

function parseJsonRow<T>(raw: string, guard: (v: unknown) => v is T): T | null {
	try {
		const parsed: unknown = JSON.parse(raw);
		return guard(parsed) ? parsed : null;
	} catch {
		return null;
	}
}

/**
 * Merge a repeated node id (link-append) into the existing node definition.
 * First write defines name/statement/createdAt; later writes union aliases
 * (including any distinct incoming statement) and provenance pairs.
 */
export function mergeGraphNodeAppend(existing: GraphNode, incoming: GraphNode): GraphNode {
	const aliasSet = new Set(existing.aliases);
	if (incoming.statement !== existing.statement && incoming.statement.length > 0) {
		aliasSet.add(incoming.statement);
	}
	for (const alias of incoming.aliases) aliasSet.add(alias);

	const seenProv = new Set(existing.provenance.map((p) => `${p.chatId}\0${p.messageId}`));
	const provenance: ProvenancePoint[] = [...existing.provenance];
	for (const p of incoming.provenance) {
		const key = `${p.chatId}\0${p.messageId}`;
		if (!seenProv.has(key)) {
			seenProv.add(key);
			provenance.push(p);
		}
	}

	return {
		...existing,
		aliases: [...aliasSet],
		provenance,
	};
}

function runInTransaction(db: DatabaseSync, fn: () => void): void {
	db.exec("BEGIN IMMEDIATE");
	try {
		fn();
		db.exec("COMMIT");
	} catch (err) {
		db.exec("ROLLBACK");
		throw err;
	}
}

export function createSqliteGraphStore(db: DatabaseSync): GraphStore {
	const selectNodeById = db.prepare("SELECT payload_json FROM graph_nodes WHERE id = ?");
	const insertNode = db.prepare(
		"INSERT INTO graph_nodes (id, label, summary, payload_json) VALUES (?, ?, ?, ?)",
	);
	const updateNodePayload = db.prepare("UPDATE graph_nodes SET payload_json = ? WHERE id = ?");
	const selectAllNodes = db.prepare("SELECT payload_json FROM graph_nodes ORDER BY rowid_seq ASC");

	const insertChain = db.prepare("INSERT INTO graph_chains (payload_json) VALUES (?)");
	const selectAllChains = db.prepare("SELECT payload_json FROM graph_chains ORDER BY rowid_seq ASC");

	const insertCheckpoint = db.prepare("INSERT INTO graph_checkpoints (payload_json) VALUES (?)");
	const selectAllCheckpoints = db.prepare("SELECT payload_json FROM graph_checkpoints ORDER BY rowid_seq ASC");

	const selectSourceById = db.prepare("SELECT payload_json FROM notes_sources WHERE id = ?");
	const upsertSourceStmt = db.prepare(
		"INSERT INTO notes_sources (id, payload_json) VALUES (?, ?) " +
			"ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json",
	);
	const selectAllSources = db.prepare("SELECT payload_json FROM notes_sources");
	const deleteSourceById = db.prepare("DELETE FROM notes_sources WHERE id = ?");

	const selectAllPositions = db.prepare("SELECT node_id, x, y FROM graph_positions");
	const deleteAllPositions = db.prepare("DELETE FROM graph_positions");
	const insertPosition = db.prepare(
		"INSERT INTO graph_positions (node_id, x, y, updated_at) VALUES (?, ?, ?, ?)",
	);

	function upsertNodeRow(node: GraphNode): void {
		const row = selectNodeById.get(node.id) as { payload_json: string } | undefined;
		if (!row) {
			insertNode.run(node.id, node.name, node.statement, JSON.stringify(node));
			return;
		}
		const existing = parseJsonRow(row.payload_json, isGraphNode);
		if (!existing) {
			updateNodePayload.run(JSON.stringify(node), node.id);
			return;
		}
		const merged = mergeGraphNodeAppend(existing, node);
		updateNodePayload.run(JSON.stringify(merged), node.id);
	}

	return {
		appendNode(node: GraphNode): void {
			upsertNodeRow(node);
		},

		readNodes(): GraphNode[] {
			const rows = selectAllNodes.all() as { payload_json: string }[];
			const out: GraphNode[] = [];
			for (const row of rows) {
				const parsed = parseJsonRow(row.payload_json, isGraphNode);
				if (parsed) out.push(parsed);
			}
			return out;
		},

		appendChain(assertion: GraphChain): void {
			insertChain.run(JSON.stringify(assertion));
		},

		readChains(): GraphChain[] {
			const rows = selectAllChains.all() as { payload_json: string }[];
			const out: GraphChain[] = [];
			for (const row of rows) {
				const parsed = parseJsonRow(row.payload_json, isGraphChain);
				if (parsed) out.push(parsed);
			}
			return out;
		},

		appendCheckpoint(checkpoint: SessionCheckpoint): void {
			insertCheckpoint.run(JSON.stringify(checkpoint));
		},

		readCheckpoints(): SessionCheckpoint[] {
			const rows = selectAllCheckpoints.all() as { payload_json: string }[];
			const out: SessionCheckpoint[] = [];
			for (const row of rows) {
				const parsed = parseJsonRow(row.payload_json, isCheckpoint);
				if (parsed) out.push(parsed);
			}
			return out;
		},

		upsertSource(source: NotesSource): void {
			const row = selectSourceById.get(source.id) as { payload_json: string } | undefined;
			const prev = row ? parseJsonRow(row.payload_json, isNotesSource) : null;
			const next: NotesSource = prev ? { ...source, extractions: prev.extractions } : source;
			upsertSourceStmt.run(next.id, JSON.stringify(next));
		},

		readSources(): NotesSource[] {
			const rows = selectAllSources.all() as { payload_json: string }[];
			const out: NotesSource[] = [];
			for (const row of rows) {
				const parsed = parseJsonRow(row.payload_json, isNotesSource);
				if (parsed) out.push(parsed);
			}
			return out;
		},

		deleteSources(ids: ReadonlySet<string>): number {
			if (ids.size === 0) return 0;
			let removed = 0;
			runInTransaction(db, () => {
				for (const id of ids) {
					const result = deleteSourceById.run(id);
					removed += Number(result.changes);
				}
			});
			return removed;
		},

		appendSourceUsage(id: string, entry: ExtractionRunUsage): void {
			const row = selectSourceById.get(id) as { payload_json: string } | undefined;
			if (!row) return;
			const source = parseJsonRow(row.payload_json, isNotesSource);
			if (!source) return;
			const alreadyPresent = source.extractions?.some((r) => r.startedAt === entry.startedAt) ?? false;
			if (alreadyPresent) return;
			const next: NotesSource = {
				...source,
				extractions: [...(source.extractions ?? []), entry],
			};
			upsertSourceStmt.run(next.id, JSON.stringify(next));
		},

		readPositions(): Record<string, Position> {
			const rows = selectAllPositions.all() as { node_id: string; x: number; y: number }[];
			const out: Record<string, Position> = {};
			for (const row of rows) {
				const pos = { x: row.x, y: row.y };
				if (isPosition(pos)) out[row.node_id] = pos;
			}
			return out;
		},

		writePositions(positions: Record<string, Position>): void {
			const updatedAt = new Date().toISOString();
			runInTransaction(db, () => {
				deleteAllPositions.run();
				for (const [nodeId, pos] of Object.entries(positions)) {
					if (!isPosition(pos)) continue;
					insertPosition.run(nodeId, pos.x, pos.y, updatedAt);
				}
			});
		},

		rewriteLedgers(next: {
			nodes?: GraphNode[];
			chains?: GraphChain[];
			checkpoints?: SessionCheckpoint[];
		}): void {
			runInTransaction(db, () => {
				if (next.nodes !== undefined) {
					db.exec("DELETE FROM graph_nodes");
					for (const node of next.nodes) {
						upsertNodeRow(node);
					}
				}
				if (next.chains !== undefined) {
					db.exec("DELETE FROM graph_chains");
					for (const chain of next.chains) {
						insertChain.run(JSON.stringify(chain));
					}
				}
				if (next.checkpoints !== undefined) {
					db.exec("DELETE FROM graph_checkpoints");
					for (const checkpoint of next.checkpoints) {
						insertCheckpoint.run(JSON.stringify(checkpoint));
					}
				}
			});
		},
	};
}
