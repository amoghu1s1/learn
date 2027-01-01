/**
 * Learning Paths pedagogical framework — ported from Twig's plugins/learning-path/src/core/.
 * Pure, DOM-free, zero plugin/RPC/Electron references.
 *
 * Encodes:
 * - The 7 pedagogical principles
 * - The 6-type node taxonomy (holistic, concept, contrast, skill, checkpoint, bridge)
 * - Micro-priming hooks per node type
 * - Generative artifact catalog & transparent justifications
 * - Silent child-session brief composer
 */
import {
	NODE_TYPES,
	type ArtifactConfig,
	type ArtifactType,
	type LearningPathNodeRecord,
	type LearningPathRecord,
	type NodeMistakeSummary,
	type NodeType,
	type SourceSpineEntry,
} from "./contract.ts";
import { stripLeadingFrontmatter } from "../sentence-reader/parser.ts";

/**
 * True for a one-paragraph completion/meta-summary sentence ("Saved X after
 * doing Y.") rather than the actual study artifact content. Such sentences
 * must never be persisted as artifacts (enforced by both the agent tool and
 * the HTTP artifact route).
 */
export function isMetaSummaryArtifactContent(contentMd: string): boolean {
	const body = stripLeadingFrontmatter(contentMd ?? "").trim();
	if (!body) return false;
	if (/\n\s*\n/.test(body)) return false;
	if (/^#{1,6}\s/m.test(body) || body.includes("```") || /^\s*[-*+]\s/m.test(body)) return false;
	return /^saved\b/i.test(body);
}

export interface PedagogicalPrinciple {
	readonly number: number;
	readonly title: string;
	readonly rule: string;
}

export const PEDAGOGICAL_PRINCIPLES: readonly PedagogicalPrinciple[] = [
	{
		number: 1,
		title: "Source grounding (no invented curricula)",
		rule: "Anchor every path in a canonical source spine (1–2 reputable textbooks, courses, specifications, or uploaded/reading sources). Never invent chapter numbers, page ranges, authors, or editions.",
	},
	{
		number: 2,
		title: "Proactive six-type node taxonomy",
		rule: "Use holistic, concept, contrast, skill, checkpoint, and bridge nodes proactively during design—placing holistic nodes at module starts and contrast nodes wherever ideas share surface features.",
	},
	{
		number: 3,
		title: "Conservative, advisory-only adaptation",
		rule: "Keep paths stable and legible. Never silently reorder, delete, or rename existing nodes. Record pivots as advisory suggestions for the learner to accept or dismiss.",
	},
	{
		number: 4,
		title: "Self-directed light pre-reading & loose micro-priming",
		rule: "Give dense nodes an optional pre-read pointer and open child sessions with a short prediction or intuition hook before formal definitions.",
	},
	{
		number: 5,
		title: "Multi-level interleaving (micro, meso, macro)",
		rule: "Vary problem structure within nodes (micro), alternate node types and fill interleaveIds with earlier nodes (meso), and place integrative checkpoints across modules (macro).",
	},
	{
		number: 6,
		title: "Configurable generative artifacts with transparent justifications",
		rule: "Recommend artifacts matched to the node type (micro_code, relational_map, encoding_exercise, derivation_trace, retrieval_cue, or none) with a clear pedagogical reason.",
	},
	{
		number: 7,
		title: "Ungated epistemic progression & zero pacing",
		rule: "Nodes use three ungated states: unstarted, in_progress, consolidated. Learners may open any node in any order. Order strictly by conceptual dependency—never attach grades, scores, streaks, or target dates.",
	},
];

export interface NodeTypeGuide {
	readonly type: NodeType;
	readonly label: string;
	readonly guidance: string;
	readonly microPrimingHook: string;
}

export const NODE_TYPE_GUIDE: readonly NodeTypeGuide[] = [
	{
		type: "holistic",
		label: "Holistic",
		guidance:
			"Structural maps, links and system-level relationships between ideas: why the domain decomposes this way and how pieces flow together.",
		microPrimingHook:
			"Before naming definitions, ask the learner to predict how the main pieces of this module connect, then compare their sketch with the structure you build.",
	},
	{
		type: "concept",
		label: "Isolated concept",
		guidance:
			"One load-bearing principle, theorem, mental model or mechanism, made obviously true from first principles before combining moving parts.",
		microPrimingHook:
			"Open with one concrete phenomenon or tiny case where the naive account visibly breaks, and ask for an intuition before any formal definition.",
	},
	{
		type: "contrast",
		label: "Contrast",
		guidance:
			"Explicit boundary discrimination between confusable ideas or approaches, including exact separating conditions and non-examples.",
		microPrimingHook:
			"Present two near-identical scenarios differing only at the boundary, and ask which principle applies before naming either one.",
	},
	{
		type: "skill",
		label: "Skill",
		guidance:
			"Brief procedural fluency: idioms, heuristics, notation manipulations and mechanical shortcuts that free working memory.",
		microPrimingHook:
			"Show a worked miniature and ask the learner to predict the next mechanical step before executing it.",
	},
	{
		type: "checkpoint",
		label: "Integrative checkpoint",
		guidance:
			"Multi-topic synthesis with unlabelled problems: the learner selects relevant tools without a heading naming them.",
		microPrimingHook:
			"Present one unlabelled mixed problem and ask the learner to choose a strategy before solving it.",
	},
	{
		type: "bridge",
		label: "Bridge",
		guidance:
			"Surgical, bounded repair of one missing upstream prerequisite, returning to the main spine once closed.",
		microPrimingHook:
			"Recall the exact upstream step that is missing, ask the learner to reconstruct it in one line, then repair only that step.",
	},
];

export function nodeTypeGuideFor(type: NodeType): NodeTypeGuide {
	const found = NODE_TYPE_GUIDE.find((g) => g.type === type);
	return found ?? NODE_TYPE_GUIDE[1]!;
}

export interface ArtifactCatalogEntry {
	readonly type: ArtifactType;
	readonly label: string;
	readonly bestFor: readonly NodeType[];
	readonly justification: string;
}

export const ARTIFACT_CATALOG: readonly ArtifactCatalogEntry[] = [
	{
		type: "micro_code",
		label: "Micro-Code / Implementation",
		bestFor: ["concept", "skill", "checkpoint"],
		justification:
			"Eliminates hand-waving: an interpreter, compiler, or test case exposes hidden assumptions and edge-case gaps immediately.",
	},
	{
		type: "relational_map",
		label: "Relational Map / Diagram",
		bestFor: ["holistic", "contrast"],
		justification:
			'Externalizes mental structure: forcing explicit node-and-edge labels reveals whether you understand actual causal/logical links or merely know two terms are "related."',
	},
	{
		type: "encoding_exercise",
		label: "Encoding / Compression Exercise",
		bestFor: ["concept", "contrast", "bridge"],
		justification:
			"Harnesses the generation effect: reconstructing and compressing an idea in your own words creates durable retrieval pathways that passive review cannot.",
	},
	{
		type: "derivation_trace",
		label: "Derivation / Worked Trace",
		bestFor: ["concept", "skill"],
		justification:
			"Verifies step-by-step causal continuity without relying on the textbook's visual scaffolding.",
	},
	{
		type: "retrieval_cue",
		label: "Retrieval Cue / Flashcard Seed",
		bestFor: ["skill"],
		justification:
			"Crystallizes atomic hooks and heuristics after comprehension is established so tactical fluency stays sharp.",
	},
	{
		type: "none",
		label: "None / Conversation-only",
		bestFor: [...NODE_TYPES],
		justification:
			"Conversation alone is a legitimate choice; keep it when a learner prefers dialogue, while remembering that no generated artifact means less protection against the illusion of competence.",
	},
];

export function recommendedArtifactsFor(nodeType: NodeType): readonly ArtifactType[] {
	const list = ARTIFACT_CATALOG.filter((e) => e.type !== "none" && e.bestFor.includes(nodeType)).map((e) => e.type);
	return list.length > 0 ? list : ["none"];
}

export function defaultArtifactFor(nodeType: NodeType): ArtifactType {
	return recommendedArtifactsFor(nodeType)[0] ?? "none";
}

export function resolveArtifactConfig(node: LearningPathNodeRecord): ArtifactConfig {
	return node.artifactConfig ?? { type: defaultArtifactFor(node.type) };
}

export function formatSourceSpine(spine: readonly SourceSpineEntry[]): string {
	if (spine.length === 0) return "None specified yet.";
	return spine
		.map((entry) => {
			const meta = [entry.author, entry.edition, entry.kind].filter(Boolean).join(", ");
			const loc = [entry.refId ? `file: ${entry.refId}` : null, entry.url ? `url: ${entry.url}` : null]
				.filter(Boolean)
				.join(", ");
			const base = meta ? `${entry.title} (${meta})` : entry.title;
			return loc ? `${base} — ${loc}` : base;
		})
		.join("; ");
}

export function formatSourceAnchor(anchor: string | Record<string, unknown> | null | undefined): string {
	if (!anchor) return "";
	if (typeof anchor === "string") {
		const trimmed = anchor.trim();
		if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return trimmed;
		try {
			const parsed = JSON.parse(trimmed) as unknown;
			if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "";
			return formatSourceAnchor(parsed as Record<string, unknown>);
		} catch {
			// Never fall back to raw JSON for an anchor that looks like JSON.
			return trimmed.startsWith("{") && trimmed.endsWith("}") ? "" : trimmed;
		}
	}
	const reference = [anchor.reference, anchor.source, anchor.title, anchor.name].find(
		(v): v is string => typeof v === "string" && v.trim().length > 0,
	) ?? "";
	const parts = [
		typeof anchor.chapter === "string" && anchor.chapter.trim() ? `chapter ${anchor.chapter.trim()}` : null,
		typeof anchor.section === "string" && anchor.section.trim() ? `section ${anchor.section.trim()}` : null,
		typeof anchor.pages === "string" && anchor.pages.trim() ? `pages ${anchor.pages.trim()}` : null,
	].filter(Boolean);
	return parts.length === 0 ? reference : `${reference} — ${parts.join(", ")}`;
}

/** Crisp 1-line learner opener with ZERO private context (Twig framework.ts:444-447). */
export function buildCleanOpener(
	node: Pick<LearningPathNodeRecord, "title" | "type">,
	kind: "teach" | "practice" | "teaching" | string,
): string {
	const safeTitle = node.title.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();
	return `Start ${kind === "practice" ? "practice" : "teaching"} session for "${safeTitle}".`;
}

export interface NodeBriefInput {
	readonly path: LearningPathRecord;
	readonly node: LearningPathNodeRecord;
	readonly interleavedTitles?: readonly string[];
	readonly watchpoints?: readonly NodeMistakeSummary[];
	readonly readings?: readonly { readonly id: string; readonly title: string; readonly kind?: string }[];
}

/**
 * Build a concise, bounded child-session system prompt snippet for a linked
 * Teach or Practice session. Zero bloat for unlinked chats (callers only call
 * this when `learning_path_chats` links the chat).
 */
export function buildChildBriefPrompt(input: NodeBriefInput): string {
	const { path, node, interleavedTitles = [], watchpoints = [], readings = [] } = input;
	const guide = nodeTypeGuideFor(node.type);
	const artifact = resolveArtifactConfig(node);
	const artifactEntry = ARTIFACT_CATALOG.find((e) => e.type === artifact.type);

	const lines = [
		"## Learning Path Node Brief",
		`Path: "${path.title}" (id: ${path.id})`,
		`Path goal: ${path.goal || "(not specified)"}`,
		`Source spine: ${formatSourceSpine(path.sourceSpine)}`,
		`Node: "${node.title}" (id: ${node.id}, module ${node.moduleIdx}, index ${node.nodeIdx}, type: ${node.type}, status: ${node.status})`,
		`Goal: ${node.goal || "(not specified)"}`,
	];
	if (readings.length > 0) {
		lines.push(`Linked readings: ${readings.map((r) => `"${r.title}" (id ${r.id}${r.kind ? `, ${r.kind}` : ""})`).join("; ")}`);
	}
	if (node.anchor) lines.push(`Source anchor: ${formatSourceAnchor(node.anchor)}`);
	if (node.preRead) lines.push(`Optional pre-read: ${node.preRead}`);
	lines.push(`Node guidance (${guide.label}): ${guide.guidance}`);
	lines.push(`Micro-priming hook: ${guide.microPrimingHook}`);
	if (interleavedTitles.length > 0) {
		lines.push(`Interleaved earlier nodes: ${interleavedTitles.join("; ")}`);
	}
	if (artifactEntry && artifact.type !== "none") {
		lines.push(
			`Suggested artifact: ${artifactEntry.label} (${artifact.type})${artifact.instructions ? ` — ${artifact.instructions}` : ""}`,
		);
	}
	if (watchpoints.length > 0) {
		lines.push("Active mistake watchpoints (agent-only; test before telling):");
		for (const m of watchpoints.slice(0, 8)) {
			lines.push(`- [${m.cause}] ${m.concept}: ${m.whyHappened} — how to avoid: ${m.howToAvoid}`);
		}
	}
	lines.push(
		"Tools available for this linked session: `get_node_brief` (reload latest context), `set_node_status` (`unstarted` | `in_progress` | `consolidated`), `propose_pivot` (advisory only), `learning_path_log_error` (log a path-anchored mistake/watchpoint when you diagnose a misconception), and `save_path_artifact`.",
	);
	lines.push(
		"Stay ungated and advisory: never claim the learner is behind, never prescribe target dates or schedules, and never silently restructure the path.",
	);
	return lines.join("\n");
}
