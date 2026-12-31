/**
 * Browser-safe events, prefill types, and semantic token styling helpers
 * for the Mistakes UI slice.
 */
import type { MistakeCause, MistakeRecord, MistakeSourceKind, MistakeStatus } from "../contract.ts";
import { LEARNING_PATHS_CHANGED_EVENT } from "../../learning-path/ui/path-ui-helpers.ts";

export interface LogMistakePrefill {
	readonly chatId?: string;
	readonly sourceKind?: MistakeSourceKind;
	readonly concept?: string;
	readonly subject?: string;
	readonly whyHappened?: string;
	readonly howToAvoid?: string;
	readonly problemStatement?: string;
}

export const OPEN_LOG_MISTAKE_EVENT = "lh:open-log-mistake";
export const MISTAKES_CHANGED_EVENT = "lh:mistakes-changed";

export function requestOpenLogMistake(prefill: LogMistakePrefill = {}): void {
	if (typeof window === "undefined") return;
	window.dispatchEvent(new CustomEvent<LogMistakePrefill>(OPEN_LOG_MISTAKE_EVENT, { detail: prefill }));
}

export function notifyMistakesChanged(mistake?: MistakeRecord): void {
	if (typeof window === "undefined") return;
	window.dispatchEvent(new CustomEvent<{ mistake?: MistakeRecord }>(MISTAKES_CHANGED_EVENT, { detail: { mistake } }));
	// Mistake status feeds Learning Path watchpoint counts — share the bus.
	window.dispatchEvent(new CustomEvent(LEARNING_PATHS_CHANGED_EVENT));
}

export function causeBadgeClass(cause: MistakeCause): string {
	switch (cause) {
		case "Misconception":
			return "border-error/40 bg-error/10 text-error";
		case "Mix-up":
			return "border-warning/40 bg-warning/10 text-warning";
		case "Never learned":
			return "border-(--lh-ink-italic)/40 bg-(--lh-ink-italic)/10 text-(--lh-ink-italic)";
		case "Forgot":
			return "border-(--lh-ink-code)/40 bg-(--lh-ink-code)/10 text-(--lh-ink-code)";
		case "Didn't apply":
			return "border-warning/40 bg-warning/10 text-warning";
		case "Wrong steps":
			return "border-error/40 bg-error/10 text-error";
		case "Better method":
			return "border-success/40 bg-success/10 text-success";
	}
}

export function statusBadgeLabel(status: MistakeStatus): string {
	switch (status) {
		case "pending":
			return "Pending";
		case "saved":
			return "Saved";
		case "dismissed":
			return "Dismissed";
		case "deleted":
			return "Deleted";
	}
}

export function statusBadgeClass(status: MistakeStatus): string {
	switch (status) {
		case "pending":
			return "border-warning/40 bg-warning/10 text-warning";
		case "saved":
			return "border-success/40 bg-success/10 text-success";
		case "dismissed":
			return "border-border bg-muted text-muted-foreground";
		case "deleted":
			return "border-error/40 bg-error/10 text-error";
	}
}
