/**
 * One-time idempotent CLI importer for legacy Mistracker JSON (`mistakes`, `subjects`)
 * and Learning Path JSON (`paths`, `nodes`, `pivots`, `artifacts`) into SQLite.
 *
 * Usage:
 *   npx tsx scripts/import-legacy-features.ts --source <dir> [--db <path>] [--dry-run]
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { applySchema } from "../src/store/sqlite/schema.ts";

const VALID_CAUSES = new Set([
	"Misconception",
	"Mix-up",
	"Never learned",
	"Forgot",
	"Didn't apply",
	"Wrong steps",
	"Better method",
]);

const CAUSE_MAP: Record<string, string> = {
	misconception: "Misconception",
	discrimination_error: "Mix-up",
	"mix-up": "Mix-up",
	mixup: "Mix-up",
	prerequisite_gap: "Never learned",
	"never learned": "Never learned",
	cue_failure: "Forgot",
	forgot: "Forgot",
	"didn't apply": "Didn't apply",
	didnt_apply: "Didn't apply",
	procedural_slip: "Wrong steps",
	"wrong steps": "Wrong steps",
	"better method": "Better method",
};

const VALID_NODE_TYPES = new Set([
	"holistic",
	"concept",
	"contrast",
	"skill",
	"checkpoint",
	"bridge",
]);

const VALID_NODE_STATUSES = new Set(["unstarted", "in_progress", "consolidated"]);
const VALID_PIVOT_STATUSES = new Set(["pending", "accepted", "dismissed"]);

export interface ImportLegacyOptions {
	readonly sourceDir: string;
	readonly db: DatabaseSync;
	readonly dryRun?: boolean;
}

export interface ImportSectionCounts {
	seen: number;
	inserted: number;
	skipped: number;
}

export interface ImportLegacySummary {
	readonly dryRun: boolean;
	readonly subjects: ImportSectionCounts;
	readonly mistakes: ImportSectionCounts;
	readonly paths: ImportSectionCounts;
	readonly nodes: ImportSectionCounts;
	readonly pivots: ImportSectionCounts;
	readonly artifacts: ImportSectionCounts;
}

function deterministicId(prefix: string, seed: string): string {
	return `${prefix}_${createHash("sha256").update(seed).digest("hex").slice(0, 16)}`;
}

function asString(value: unknown, fallback = ""): string {
	return typeof value === "string" ? value : fallback;
}

function normalizeCause(raw: unknown): string {
	if (typeof raw === "string") {
		if (VALID_CAUSES.has(raw)) return raw;
		const mapped = CAUSE_MAP[raw.trim().toLowerCase()];
		if (mapped) return mapped;
	}
	return "Misconception";
}

function normalizeNodeType(raw: unknown): string {
	return typeof raw === "string" && VALID_NODE_TYPES.has(raw) ? raw : "concept";
}

function normalizeNodeStatus(raw: unknown): string {
	return typeof raw === "string" && VALID_NODE_STATUSES.has(raw) ? raw : "unstarted";
}

function normalizePivotStatus(raw: unknown): string {
	return typeof raw === "string" && VALID_PIVOT_STATUSES.has(raw) ? raw : "pending";
}

function readJsonIfExists(filePath: string): unknown | null {
	if (!fs.existsSync(filePath)) return null;
	const raw = fs.readFileSync(filePath, "utf8");
	return JSON.parse(raw) as unknown;
}

function listJsonFiles(dir: string): string[] {
	if (!fs.existsSync(dir)) return [];
	const stat = fs.statSync(dir);
	if (!stat.isDirectory()) return [];
	return fs
		.readdirSync(dir)
		.filter((name) => name.endsWith(".json"))
		.sort()
		.map((name) => path.join(dir, name));
}

function normalizeAnchor(raw: unknown): string {
	if (typeof raw === "string") return raw;
	if (raw && typeof raw === "object") {
		const obj = raw as Record<string, unknown>;
		const parts = [obj.reference, obj.chapter, obj.section, obj.pages]
			.filter((v): v is string => typeof v === "string" && v.trim().length > 0);
		return parts.join(" — ");
	}
	return "";
}

function normalizeSourceSpine(raw: unknown): unknown[] {
	if (Array.isArray(raw)) return raw;
	if (raw && typeof raw === "object") {
		const obj = raw as Record<string, unknown>;
		if (Array.isArray(obj.references)) return obj.references;
		if (Array.isArray(obj.sources)) return obj.sources;
		if (Array.isArray(obj.readings)) return obj.readings;
	}
	return [];
}

function emptyCounts(): ImportSectionCounts {
	return { seen: 0, inserted: 0, skipped: 0 };
}

export function importLegacyFeatures(options: ImportLegacyOptions): ImportLegacySummary {
	const { sourceDir, db, dryRun = false } = options;
	const now = new Date().toISOString();

	if (!dryRun) {
		applySchema(db);
	}

	const summary: ImportLegacySummary = {
		dryRun,
		subjects: emptyCounts(),
		mistakes: emptyCounts(),
		paths: emptyCounts(),
		nodes: emptyCounts(),
		pivots: emptyCounts(),
		artifacts: emptyCounts(),
	};

	const insertSubject = dryRun
		? null
		: db.prepare(
				"INSERT OR IGNORE INTO mistake_subjects (name, icon, color) VALUES (?, ?, ?)",
			);
	const insertMistake = dryRun
		? null
		: db.prepare(
				`INSERT OR IGNORE INTO mistakes (
					id, status, source_kind, chat_id, origin_tool_call_id, path_node_id,
					subject, concept, cause, why_happened, how_to_avoid, problem_statement,
					node_ids_json, topic, miss_class, rung, created_at, updated_at, deleted_at
				) VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
			);
	const insertPath = dryRun
		? null
		: db.prepare(
				`INSERT OR IGNORE INTO learning_paths (
					id, title, goal, source_spine_json, architect_chat_id, created_at, updated_at
				) VALUES (?, ?, ?, ?, NULL, ?, ?)`,
			);
	const insertNode = dryRun
		? null
		: db.prepare(
				`INSERT OR IGNORE INTO learning_path_nodes (
					id, path_id, module_idx, node_idx, type, title, goal, anchor, pre_read,
					interleave_ids_json, artifact_config_json, status, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			);
	const insertPivot = dryRun
		? null
		: db.prepare(
				`INSERT OR IGNORE INTO learning_path_pivots (
					id, path_id, node_id, chat_id, pivot_type, diagnosis, proposed_node_json, status, created_at, updated_at
				) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
			);
	const insertArtifact = dryRun
		? null
		: db.prepare(
				`INSERT OR IGNORE INTO learning_path_artifacts (
					id, path_id, node_id, chat_id, kind, title, content_md, created_at, updated_at
				) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
			);

	const runImport = () => {
		// 1. Subjects
		const subjectsRaw = readJsonIfExists(path.join(sourceDir, "subjects.json"));
		const subjectsList = Array.isArray(subjectsRaw)
			? subjectsRaw
			: subjectsRaw && typeof subjectsRaw === "object" && Array.isArray((subjectsRaw as { subjects?: unknown }).subjects)
				? (subjectsRaw as { subjects: unknown[] }).subjects
				: [];
		for (const item of subjectsList) {
			if (!item || typeof item !== "object") continue;
			const s = item as Record<string, unknown>;
			const name = asString(s.name).trim();
			if (!name) continue;
			summary.subjects.seen += 1;
			if (dryRun) {
				summary.subjects.inserted += 1;
			} else {
				const res = insertSubject!.run(name, typeof s.icon === "string" ? s.icon : null, typeof s.color === "string" ? s.color : null);
				if (Number(res.changes) > 0) summary.subjects.inserted += 1;
				else summary.subjects.skipped += 1;
			}
		}

		// 2. Mistakes (mistakes.json or mistracker.json)
		const mistakesFiles = [
			path.join(sourceDir, "mistakes.json"),
			path.join(sourceDir, "mistracker.json"),
		];
		for (const file of mistakesFiles) {
			const data = readJsonIfExists(file);
			if (!data) continue;
			if (typeof data === "object" && !Array.isArray(data) && Array.isArray((data as { subjects?: unknown }).subjects)) {
				for (const item of (data as { subjects: unknown[] }).subjects) {
					if (!item || typeof item !== "object") continue;
					const s = item as Record<string, unknown>;
					const name = asString(s.name).trim();
					if (!name) continue;
					summary.subjects.seen += 1;
					if (dryRun) summary.subjects.inserted += 1;
					else {
						const res = insertSubject!.run(name, typeof s.icon === "string" ? s.icon : null, typeof s.color === "string" ? s.color : null);
						if (Number(res.changes) > 0) summary.subjects.inserted += 1;
						else summary.subjects.skipped += 1;
					}
				}
			}
			const list = Array.isArray(data)
				? data
				: typeof data === "object" && Array.isArray((data as { mistakes?: unknown }).mistakes)
					? (data as { mistakes: unknown[] }).mistakes
					: [];
			for (const item of list) {
				if (!item || typeof item !== "object") continue;
				const m = item as Record<string, unknown>;
				const concept = asString(m.concept, asString(m.title, "")).trim();
				if (!concept) continue;
				const subject = asString(m.subject, "General").trim() || "General";
				const cause = normalizeCause(m.cause ?? m.category);
				const why = asString(m.whyHappened ?? m.why_happened ?? m.summary, concept);
				const how = asString(m.howToAvoid ?? m.how_to_avoid ?? m.notes, "Review the boundary condition.");
				const explicitCreatedAt = asString(m.createdAt ?? m.created_at);
				const createdAt = explicitCreatedAt || now;
				const updatedAt = asString(m.updatedAt ?? m.updated_at, createdAt);
				const id =
					asString(m.id).trim() ||
					deterministicId("imp_m", `${subject}|${concept}|${cause}|${why}|${explicitCreatedAt}`);
				const statusRaw = asString(m.status, "saved");
				const status =
					statusRaw === "pending" || statusRaw === "saved" || statusRaw === "dismissed"
						? statusRaw
						: "saved";
				const sourceKindRaw = asString(m.sourceKind ?? m.source_kind, "manual");
				const sourceKind =
					sourceKindRaw === "practice" || sourceKindRaw === "teach" || sourceKindRaw === "manual"
						? sourceKindRaw
						: "manual";
				const nodeIds = Array.isArray(m.nodeIds ?? m.node_ids)
					? JSON.stringify(m.nodeIds ?? m.node_ids)
					: null;
				summary.mistakes.seen += 1;
				if (dryRun) {
					summary.mistakes.inserted += 1;
				} else {
					const res = insertMistake!.run(
						id,
						status,
						sourceKind,
						typeof (m.pathNodeId ?? m.path_node_id) === "string"
							? String(m.pathNodeId ?? m.path_node_id)
							: null,
						subject,
						concept,
						cause,
						why,
						how,
						typeof (m.problemStatement ?? m.problem_statement) === "string"
							? String(m.problemStatement ?? m.problem_statement)
							: null,
						nodeIds,
						typeof m.topic === "string" ? m.topic : null,
						typeof (m.missClass ?? m.miss_class) === "string"
							? String(m.missClass ?? m.miss_class)
							: null,
						typeof m.rung === "string" ? m.rung : null,
						createdAt,
						updatedAt,
					);
					if (Number(res.changes) > 0) summary.mistakes.inserted += 1;
					else summary.mistakes.skipped += 1;
				}
			}
		}

		// 3. Learning Paths (paths.json + paths/*.json)
		const pathRecords: Record<string, unknown>[] = [];
		const pathsJson = readJsonIfExists(path.join(sourceDir, "paths.json"));
		if (Array.isArray(pathsJson)) {
			for (const p of pathsJson) if (p && typeof p === "object") pathRecords.push(p as Record<string, unknown>);
		} else if (pathsJson && typeof pathsJson === "object" && Array.isArray((pathsJson as { paths?: unknown }).paths)) {
			for (const p of (pathsJson as { paths: unknown[] }).paths) {
				if (p && typeof p === "object") pathRecords.push(p as Record<string, unknown>);
			}
		}
		for (const file of listJsonFiles(path.join(sourceDir, "paths"))) {
			const data = readJsonIfExists(file);
			if (data && typeof data === "object" && !Array.isArray(data)) {
				pathRecords.push(data as Record<string, unknown>);
			}
		}

		const recordNode = (pathId: string, moduleIdx: number, nodeIdx: number, raw: Record<string, unknown>) => {
			const title = asString(raw.title).trim();
			if (!title) return;
			const nodeId = asString(raw.id).trim() || deterministicId("imp_n", `${pathId}|${moduleIdx}|${nodeIdx}|${title}`);
			const updatedAt = asString(raw.updatedAt ?? raw.updated_at, now);
			const interleaveIds = Array.isArray(raw.interleaveIds ?? raw.interleavesNodeIds)
				? JSON.stringify(raw.interleaveIds ?? raw.interleavesNodeIds)
				: "[]";
			const artifactCfg =
				raw.artifactConfig && typeof raw.artifactConfig === "object"
					? JSON.stringify(raw.artifactConfig)
					: null;
			summary.nodes.seen += 1;
			if (dryRun) {
				summary.nodes.inserted += 1;
			} else {
				const res = insertNode!.run(
					nodeId,
					pathId,
					Number.isInteger(raw.moduleIdx) ? (raw.moduleIdx as number) : moduleIdx,
					Number.isInteger(raw.nodeIdx) ? (raw.nodeIdx as number) : nodeIdx,
					normalizeNodeType(raw.type),
					title,
					asString(raw.goal),
					normalizeAnchor(raw.anchor ?? raw.sourceAnchor),
					asString(raw.preRead ?? raw.lightPreReading),
					interleaveIds,
					artifactCfg,
					normalizeNodeStatus(raw.status ?? raw.progression),
					updatedAt,
				);
				if (Number(res.changes) > 0) summary.nodes.inserted += 1;
				else summary.nodes.skipped += 1;
			}

			if (Array.isArray(raw.pivotSuggestions)) {
				for (const pv of raw.pivotSuggestions) {
					if (!pv || typeof pv !== "object") continue;
					recordPivot(pathId, nodeId, pv as Record<string, unknown>);
				}
			}
		};

		const recordPivot = (fallbackPathId: string, fallbackNodeId: string | null, raw: Record<string, unknown>) => {
			const pathId = asString(raw.pathId ?? raw.path_id, fallbackPathId).trim();
			const diagnosis = asString(raw.diagnosis ?? raw.rationale).trim();
			if (!pathId || !diagnosis) return;
			const nodeId = typeof (raw.nodeId ?? raw.node_id) === "string" ? String(raw.nodeId ?? raw.node_id) : fallbackNodeId;
			const pivotType = asString(raw.pivotType ?? raw.pivot_type ?? raw.proposalType, "bridge");
			const createdAt = asString(raw.createdAt ?? raw.created_at, now);
			const updatedAt = asString(raw.updatedAt ?? raw.updated_at, createdAt);
			const id = asString(raw.id).trim() || deterministicId("imp_pv", `${pathId}|${nodeId ?? ""}|${pivotType}|${diagnosis}`);
			const proposedNode =
				raw.proposedNode && typeof raw.proposedNode === "object"
					? JSON.stringify(raw.proposedNode)
					: null;
			summary.pivots.seen += 1;
			if (dryRun) {
				summary.pivots.inserted += 1;
			} else {
				const res = insertPivot!.run(
					id,
					pathId,
					nodeId,
					pivotType,
					diagnosis,
					proposedNode,
					normalizePivotStatus(raw.status),
					createdAt,
					updatedAt,
				);
				if (Number(res.changes) > 0) summary.pivots.inserted += 1;
				else summary.pivots.skipped += 1;
			}
		};

		const recordArtifact = (fallbackPathId: string, raw: Record<string, unknown>) => {
			const pathId = asString(raw.pathId ?? raw.path_id, fallbackPathId).trim();
			const nodeId = asString(raw.nodeId ?? raw.node_id).trim();
			const title = asString(raw.title).trim();
			if (!pathId || !nodeId || !title) return;
			const kind = asString(raw.kind, "note");
			const contentMd = asString(raw.contentMd ?? raw.content_md);
			const createdAt = asString(raw.createdAt ?? raw.created_at, now);
			const updatedAt = asString(raw.updatedAt ?? raw.updated_at, createdAt);
			const id = asString(raw.id).trim() || deterministicId("imp_ar", `${pathId}|${nodeId}|${kind}|${title}`);
			summary.artifacts.seen += 1;
			if (dryRun) {
				summary.artifacts.inserted += 1;
			} else {
				const res = insertArtifact!.run(id, pathId, nodeId, kind, title, contentMd, createdAt, updatedAt);
				if (Number(res.changes) > 0) summary.artifacts.inserted += 1;
				else summary.artifacts.skipped += 1;
			}
		};

		for (const p of pathRecords) {
			const title = asString(p.title).trim();
			if (!title) continue;
			const pathId = asString(p.id).trim() || deterministicId("imp_p", title);
			const createdAt = asString(p.createdAt ?? p.created_at, now);
			const updatedAt = asString(p.updatedAt ?? p.updated_at, createdAt);
			const sourceSpine = JSON.stringify(normalizeSourceSpine(p.sourceSpine ?? p.source_spine));
			summary.paths.seen += 1;
			if (dryRun) {
				summary.paths.inserted += 1;
			} else {
				const res = insertPath!.run(pathId, title, asString(p.goal), sourceSpine, createdAt, updatedAt);
				if (Number(res.changes) > 0) summary.paths.inserted += 1;
				else summary.paths.skipped += 1;
			}

			if (Array.isArray(p.modules)) {
				p.modules.forEach((mod, modIdx) => {
					if (!mod || typeof mod !== "object") return;
					const nodes = (mod as { nodes?: unknown }).nodes;
					if (!Array.isArray(nodes)) return;
					nodes.forEach((node, nodeIdx) => {
						if (node && typeof node === "object") {
							recordNode(pathId, modIdx, nodeIdx, node as Record<string, unknown>);
						}
					});
				});
			}
			if (Array.isArray(p.nodes)) {
				p.nodes.forEach((node, idx) => {
					if (node && typeof node === "object") {
						recordNode(pathId, 0, idx, node as Record<string, unknown>);
					}
				});
			}
		}

		// Optional flat nodes.json, pivots.json, artifacts.json
		const flatNodes = readJsonIfExists(path.join(sourceDir, "nodes.json"));
		if (Array.isArray(flatNodes)) {
			flatNodes.forEach((n, idx) => {
				if (!n || typeof n !== "object") return;
				const rec = n as Record<string, unknown>;
				const pid = asString(rec.pathId ?? rec.path_id).trim();
				if (pid) recordNode(pid, 0, idx, rec);
			});
		}

		const flatPivots = readJsonIfExists(path.join(sourceDir, "pivots.json"));
		if (Array.isArray(flatPivots)) {
			for (const pv of flatPivots) {
				if (pv && typeof pv === "object") {
					recordPivot("", null, pv as Record<string, unknown>);
				}
			}
		}

		const flatArtifacts = readJsonIfExists(path.join(sourceDir, "artifacts.json"));
		if (Array.isArray(flatArtifacts)) {
			for (const ar of flatArtifacts) {
				if (ar && typeof ar === "object") {
					recordArtifact("", ar as Record<string, unknown>);
				}
			}
		}
	};

	if (dryRun) {
		runImport();
	} else {
		db.exec("BEGIN IMMEDIATE");
		try {
			runImport();
			db.exec("COMMIT");
		} catch (err) {
			try {
				db.exec("ROLLBACK");
			} catch {
				/* ignore */
			}
			throw err;
		}
	}

	return summary;
}

function parseCliArgs(argv: readonly string[]): { sourceDir: string; dbPath: string; dryRun: boolean } {
	let sourceDir = "";
	let dbPath = path.join(process.cwd(), "data", "learnharness.db");
	let dryRun = false;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]!;
		if (arg === "--dry-run") {
			dryRun = true;
		} else if (arg === "--source" && argv[i + 1]) {
			sourceDir = argv[++i]!;
		} else if (arg === "--db" && argv[i + 1]) {
			dbPath = argv[++i]!;
		}
	}
	if (!sourceDir) {
		throw new Error("Usage: npx tsx scripts/import-legacy-features.ts --source <dir> [--db <path>] [--dry-run]");
	}
	return { sourceDir: path.resolve(sourceDir), dbPath: path.resolve(dbPath), dryRun };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
	const args = parseCliArgs(process.argv.slice(2));
	const db = new DatabaseSync(args.dbPath);
	try {
		db.exec("PRAGMA foreign_keys = ON");
		const result = importLegacyFeatures({ sourceDir: args.sourceDir, db, dryRun: args.dryRun });
		console.log(JSON.stringify(result, null, 2));
	} finally {
		db.close();
	}
}
