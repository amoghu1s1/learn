import type { NodeStatus, NodeType } from "../contract.ts";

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

export function nodeTypeBadgeClass(type: NodeType): string {
	switch (type) {
		case "holistic":
			return "border-primary/40 bg-primary/10 text-primary";
		case "concept":
			return "border-border bg-secondary text-secondary-foreground";
		case "contrast":
			return "border-primary/30 bg-accent text-accent-foreground";
		case "skill":
			return "border-border bg-muted text-foreground";
		case "checkpoint":
			return "border-foreground/30 bg-foreground/10 text-foreground";
		case "bridge":
			return "border-destructive/40 bg-destructive/10 text-destructive";
	}
}

export function nodeStatusBadgeClass(status: NodeStatus): string {
	switch (status) {
		case "consolidated":
			return "border-primary/40 bg-primary/10 text-primary";
		case "in_progress":
			return "border-border bg-accent text-accent-foreground";
		case "unstarted":
			return "border-border bg-muted text-muted-foreground";
	}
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
