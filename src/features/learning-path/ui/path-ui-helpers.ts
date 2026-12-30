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
			return "border-border bg-muted text-foreground";
		case "concept":
			return "border-border bg-card text-foreground";
		case "contrast":
			return "border-warning/40 bg-warning/10 text-warning";
		case "skill":
			return "border-border bg-accent text-accent-foreground";
		case "checkpoint":
			return "border-success/40 bg-success/10 text-success";
		case "bridge":
			return "border-destructive/40 bg-destructive/10 text-destructive";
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
	const prefix = sourceSpineKindLabel(entry);
	return `${prefix} · ${entry.title}`;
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

export function summarizeRungs(rungDistribution: Readonly<Record<string, number>>): {
	solid: number;
	shaky: number;
	missed: number;
	rungs: Array<{ rung: string; count: number }>;
} {
	const order = ["R0", "R1", "R2", "R3", "R4", "R5"];
	let solid = 0;
	let shaky = 0;
	let missed = 0;
	const rungs: Array<{ rung: string; count: number }> = [];
	for (const rung of order) {
		const count = rungDistribution[rung] ?? 0;
		rungs.push({ rung, count });
		if (rung === "R4" || rung === "R5") solid += count;
		else if (rung === "R2" || rung === "R3") shaky += count;
		else missed += count;
	}
	return { solid, shaky, missed, rungs };
}
