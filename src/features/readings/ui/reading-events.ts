/**
 * Browser-safe events and semantic token styling helpers for the Readings UI slice.
 */
import type { ReadingKind, ReadingRecord, ReadingStatus } from "../contract.ts";

export const READINGS_CHANGED_EVENT = "lh:readings-changed";
export const OPEN_READING_IN_PANEL_EVENT = "lh:open-reading-in-panel";

export function notifyReadingsChanged(reading?: ReadingRecord): void {
	if (typeof window === "undefined") return;
	window.dispatchEvent(
		new CustomEvent<{ reading?: ReadingRecord }>(READINGS_CHANGED_EVENT, { detail: { reading } }),
	);
}

export function requestOpenReadingInPanel(readingId: string): void {
	if (typeof window === "undefined") return;
	window.dispatchEvent(
		new CustomEvent<{ readingId: string }>(OPEN_READING_IN_PANEL_EVENT, { detail: { readingId } }),
	);
}

export function readingKindBadgeClass(kind: ReadingKind): string {
	switch (kind) {
		case "primer":
			return "border-(--lh-ink-code)/40 bg-(--lh-ink-code)/10 text-(--lh-ink-code)";
		case "overview":
			return "border-(--lh-ink-italic)/40 bg-(--lh-ink-italic)/10 text-(--lh-ink-italic)";
		case "deep-dive":
			return "border-warning/40 bg-warning/10 text-warning";
		case "recap":
			return "border-success/40 bg-success/10 text-success";
		case "node":
			return "border-(--lh-border-subtle) bg-muted text-muted-foreground";
	}
}

export function readingStatusLabel(status: ReadingStatus): string {
	switch (status) {
		case "generating":
			return "Generating…";
		case "ready":
			return "Ready";
		case "failed":
			return "Failed";
	}
}

export function readingStatusBadgeClass(status: ReadingStatus): string {
	switch (status) {
		case "generating":
			return "border-warning/40 bg-warning/10 text-warning";
		case "ready":
			return "border-success/40 bg-success/10 text-success";
		case "failed":
			return "border-error/40 bg-error/10 text-error";
	}
}

export function formatReadingTime(iso: string): string {
	const ms = Date.parse(iso);
	if (!Number.isFinite(ms)) return "";
	const diffSec = Math.max(0, Math.round((Date.now() - ms) / 1000));
	if (diffSec < 60) return "just now";
	const diffMin = Math.round(diffSec / 60);
	if (diffMin < 60) return `${diffMin}m ago`;
	const diffHr = Math.round(diffMin / 60);
	if (diffHr < 24) return `${diffHr}h ago`;
	const diffDays = Math.round(diffHr / 24);
	if (diffDays >= 30) return new Date(ms).toLocaleDateString();
	return `${diffDays}d ago`;
}
