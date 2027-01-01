import type { NodeStatus, NodeType, SourceSpineEntry } from "../contract.ts";

export const LEARNING_PATHS_CHANGED_EVENT = "lh:learning-paths-changed";

export function notifyLearningPathsChanged(): void {
	if (typeof window === "undefined") return;
	window.dispatchEvent(new CustomEvent(LEARNING_PATHS_CHANGED_EVENT));
}

export const NODE_TYPE_LABEL: Readonly<Record<NodeType, string>> = {
	holistic: "Holistic",
	concept: "Concept",
	contrast: "Contrast",
	skill: "Skill",
	checkpoint: "Checkpoint",
	bridge: "Bridge",
};

export const NODE_STATUS_LABEL: Readonly<Record<NodeStatus, string>> = {
	unstarted: "Unstarted",
	in_progress: "In progress",
	consolidated: "Consolidated",
};

export const ARTIFACT_KIND_OPTIONS = [
	{ value: "retrieval_cue", label: "Retrieval cue" },
	{ value: "derivation_trace", label: "Derivation trace" },
	{ value: "micro_code", label: "Micro code" },
	{ value: "relational_map", label: "Relational map" },
	{ value: "encoding_exercise", label: "Encoding exercise" },
	{ value: "note", label: "Note" },
] as const;

export const SOURCE_KIND_OPTIONS = [
	{ value: "file", label: "File" },
	{ value: "textbook", label: "Textbook" },
	{ value: "url", label: "URL" },
] as const;

export function nodeTypeBadgeClass(type: NodeType): string {
	switch (type) {
		case "holistic":
			return "border-(--lh-border-subtle) bg-(--lh-surface-sunken) text-(--lh-ink-italic)";
		case "concept":
			return "border-(--lh-border-subtle) bg-(--lh-surface-sunken) text-foreground";
		case "contrast":
			return "border-warning/45 bg-(--lh-surface-sunken) text-warning";
		case "skill":
			return "border-(--lh-border-subtle) bg-(--lh-surface-sunken) text-(--lh-ink-code)";
		case "checkpoint":
			return "border-success/45 bg-(--lh-surface-sunken) text-success";
		case "bridge":
			return "border-destructive/45 bg-(--lh-surface-sunken) text-destructive";
	}
}

export function nodeStatusBadgeClass(status: NodeStatus): string {
	switch (status) {
		case "consolidated":
			return "border-success/40 bg-success/10 text-success";
		case "in_progress":
			return "border-warning/40 bg-warning/10 text-warning";
		case "unstarted":
			return "border-border bg-muted text-muted-foreground";
	}
}

export function sourceSpineKindLabel(entry: SourceSpineEntry): string {
	if (entry.kind === "file") return "File";
	if (entry.kind === "url") return "URL";
	if (entry.kind === "textbook" || entry.kind === "course" || entry.kind === "specification") {
		return entry.kind.charAt(0).toUpperCase() + entry.kind.slice(1);
	}
	return "Canon";
}

export function formatSpinePill(entry: SourceSpineEntry): string {
	if (entry.kind === "file") {
		const rawTitle =
			entry.title.includes("/") || entry.title.includes("\\")
				? basenameOfPath(entry.title)
				: entry.title;
		const name = rawTitle.replace(/\s*\(Downloads\)\s*$/i, "").trim() || rawTitle;
		return `Uploaded · ${name}`;
	}
	const prefix = sourceSpineKindLabel(entry);
	return `${prefix} · ${entry.title}`;
}

function anchorStringField(obj: Record<string, unknown>, ...keys: string[]): string {
	for (const key of keys) {
		const value = obj[key];
		if (typeof value === "string" && value.trim().length > 0) return value.trim();
		if (typeof value === "number" && Number.isFinite(value)) return String(value);
	}
	return "";
}

/**
 * Render a raw node anchor as human text. Anchors persisted as JSON
 * (`{reference, author, edition, chapter, section, pages, ...}`) are formatted
 * Twig-style (`Reference (edition), Author — chapter …, section …, pages …`);
 * plain-text anchors fall back to the raw text unchanged.
 */
export function formatAnchor(raw: string): string {
	const trimmed = raw.trim();
	if (!trimmed) return "";
	if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return trimmed;
	let parsed: unknown;
	try {
		parsed = JSON.parse(trimmed);
	} catch {
		return trimmed.startsWith("{") && trimmed.endsWith("}") ? "" : trimmed;
	}
	if (typeof parsed === "string") return parsed.trim();
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "";

	let obj = parsed as Record<string, unknown>;
	const nested = obj.sourceAnchor;
	if (nested && typeof nested === "object" && !Array.isArray(nested)) {
		obj = nested as Record<string, unknown>;
	}

	const reference =
		anchorStringField(obj, "reference", "title", "name") ||
		anchorStringField(obj, "label", "text");
	const author = anchorStringField(obj, "author");
	const edition = anchorStringField(obj, "edition");
	const chapter = anchorStringField(obj, "chapter", "chapters");
	const section = anchorStringField(obj, "section", "sections");
	const pages = anchorStringField(obj, "pages", "page", "pageRange");

	if (!reference && !author && !edition && !chapter && !section && !pages) {
		return "";
	}

	let base = reference;
	if (edition && base && !base.includes(edition)) {
		base = `${base} (${edition})`;
	} else if (edition && !base) {
		base = edition;
	}
	if (author && base && !base.includes(author)) {
		base = `${base}, ${author}`;
	} else if (author && !base) {
		base = author;
	}

	const parts = [
		chapter && `chapter ${chapter}`,
		section && `section ${section}`,
		pages && `pages ${pages}`,
	].filter(Boolean) as string[];
	if (!base) return parts.length > 0 ? parts.join(", ") : "";
	return parts.length > 0 ? `${base} — ${parts.join(", ")}` : base;
}

export function basenameOfPath(rawPath: string): string {
	const normalized = rawPath.replace(/\\/g, "/").replace(/\/+$/, "");
	const parts = normalized.split("/");
	return parts[parts.length - 1] || rawPath;
}

export function formatRelativeDate(iso: string): string {
	const ms = Date.parse(iso);
	if (Number.isNaN(ms)) return "";
	const diffMin = Math.round((Date.now() - ms) / 60_000);
	if (diffMin < 1) return "just now";
	if (diffMin < 60) return `${diffMin}m ago`;
	const diffHr = Math.round(diffMin / 60);
	if (diffHr < 24) return `${diffHr}h ago`;
	const diffDay = Math.round(diffHr / 24);
	if (diffDay < 30) return `${diffDay}d ago`;
	return new Date(ms).toLocaleDateString();
}

export function slugifyFilename(title: string): string {
	return (
		title
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 64) || "learning-path"
	);
}

export function downloadJson(filename: string, data: unknown): void {
	if (typeof document === "undefined") return;
	const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	a.href = url;
	a.download = filename;
	document.body.appendChild(a);
	a.click();
	a.remove();
	URL.revokeObjectURL(url);
}

/** Strip markdown/HTML syntax so card previews read as plain text. */
export function stripMarkdownForPreview(raw: string): string {
	if (!raw) return "";
	let text = raw;
	text = text.replace(/^---[\s\S]*?^---[ \t]*$/m, "");
	text = text.replace(/<svg\b[^>]*>[\s\S]*?<\/svg\s*>/gi, " ");
	text = text.replace(/```[^\n]*\n?[\s\S]*?(?:```|$)/g, " ");
	text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
	text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
	text = text.replace(/<[^>]+>/g, " ");
	text = text.replace(/\$\$[\s\S]*?\$\$/g, (m) => m.replace(/\$/g, ""));
	text = text.replace(/\$([^$\n]+)\$/g, "$1");
	text = text
		.split("\n")
		.map((line) =>
			line
				.replace(/^\s{0,3}#{1,6}\s*/, "")
				.replace(/^\s*>\s?/, "")
				.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ""),
		)
		.join("\n");
	text = text.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/__([^_]+)__/g, "$1");
	text = text.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1$2").replace(/(^|[^_])_([^_\n]+)_/g, "$1$2");
	text = text.replace(/`([^`]*)`/g, "$1");
	return text.replace(/\s+/g, " ").trim();
}

export interface PracticeRungSummaryInput {
	readonly rungDistribution?: Readonly<Record<string, number>>;
	/** Per-item outcome counts keyed by ledger status/outcome (when the server provides them). */
	readonly statusDistribution?: Readonly<Record<string, number>>;
	readonly outcomeDistribution?: Readonly<Record<string, number>>;
	readonly resolvedTargetCount?: number;
	readonly missCount?: number;
	readonly targetCount?: number;
}

const SOLID_KEYS = new Set(["solid", "solved"]);
const SHAKY_KEYS = new Set(["shaky", "retest", "solvedwithhints"]);
const MISSED_KEYS = new Set(["missed", "stuck", "surrendered", "movedon"]);

/**
 * Bucket practice outcomes strictly by ledger status/outcome — never by rung
 * height (a higher rung means MORE hints were needed, i.e. weaker, not solid).
 * Uses the server's explicit `statusDistribution` directly when present;
 * otherwise falls back to resolvedTargetCount / missCount over `targetCount`
 * (per-topic denominator — rung totals are per-conclude and can exceed it).
 */
export function summarizeRungs(
	input: Readonly<Record<string, number>> | PracticeRungSummaryInput,
): {
	solid: number;
	shaky: number;
	missed: number;
	rungs: Array<{ rung: string; count: number }>;
} {
	const summary: PracticeRungSummaryInput =
		"rungDistribution" in input || "statusDistribution" in input || "resolvedTargetCount" in input
			? (input as PracticeRungSummaryInput)
			: { rungDistribution: input as Readonly<Record<string, number>> };
	const rungDistribution = summary.rungDistribution ?? {};
	const order = ["R0", "R1", "R2", "R3", "R4", "R5"];
	const rungs = order.map((rung) => ({ rung, count: rungDistribution[rung] ?? 0 }));
	const tested = rungs.reduce((sum, r) => sum + r.count, 0);

	const statusDist = summary.statusDistribution ?? summary.outcomeDistribution;
	if (statusDist) {
		let solid = 0;
		let shaky = 0;
		let missed = 0;
		for (const [key, count] of Object.entries(statusDist)) {
			const normalized = key.toLowerCase().replace(/[^a-z]/g, "");
			if (SOLID_KEYS.has(normalized)) solid += count;
			else if (SHAKY_KEYS.has(normalized)) shaky += count;
			else if (MISSED_KEYS.has(normalized)) missed += count;
		}
		return { solid, shaky, missed, rungs };
	}

	const solid = summary.resolvedTargetCount ?? 0;
	const missed = summary.missCount ?? 0;
	const denominator = summary.targetCount ?? tested;
	const shaky = Math.max(0, denominator - solid - missed);
	return { solid, shaky, missed, rungs };
}
