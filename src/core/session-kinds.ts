/**
 * Session kinds — native `teach` and `practice` only.
 *
 * A chat's session kind decides whether it extracts into the knowledge graph
 * (`teach`, including absent legacy `kind`) or writes no graph records
 * (`practice`).
 */

import type { ChatKind } from "./contracts/chat.ts";

export const NATIVE_GRAPH_RECORD_KIND = "graph";

/** The agent phase used to run a turn. */
export type ConversationPhase = "practice" | "teach" | "probe" | "architect";

export type NativeSessionKind = "teach" | "practice";
export type SessionShape = "teaching" | "practice";

export function isSessionKindId(kind: unknown): kind is NativeSessionKind {
	return kind === "teach" || kind === "practice";
}

export function isNativeSessionKind(kind: ChatKind | undefined): kind is "teach" | "practice" | undefined {
	return kind === undefined || kind === "teach" || kind === "practice";
}

export function hasNoBoundRecord(_record?: unknown): boolean {
	return false;
}

/** The exact session-kind id of a saved chat (absent reads as teach). */
export function sessionKindIdOf(kind: ChatKind | undefined): NativeSessionKind {
	return kind === "practice" ? "practice" : "teach";
}

/** The lifecycle shape of a native session kind. */
export function sessionShapeOf(kind: ChatKind | undefined): SessionShape {
	return kind === "practice" ? "practice" : "teaching";
}

export interface ShapedRecord {
	kind?: string;
	shape?: SessionShape;
}

export function shapeOfRecord(record: ShapedRecord): SessionShape {
	return record.shape ?? sessionShapeOf(record.kind as ChatKind | undefined);
}

/** The record kind a chat extracts into; null for practice/architect (no extraction). */
export function recordKindIdOf(kind: ChatKind | undefined): string | null {
	return kind === "practice" || kind === "architect" ? null : NATIVE_GRAPH_RECORD_KIND;
}
