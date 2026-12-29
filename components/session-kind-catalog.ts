/**
 * The client's view of session kinds and record kinds.
 * Native kinds are fixed: teach and practice. Only the knowledge graph record exists.
 */

import type { ChatKind } from "@/src/core";

export const GRAPH_RECORD_ID = "graph";
export const GRAPH_RECORD_LABEL = "Knowledge graph";

export interface CatalogSessionKind {
	id: ChatKind;
	label: string;
	shape: "teaching" | "practice";
	record?: string;
	icon?: string;
	pluginId: string;
	pluginName: string;
}

export interface CatalogRecordKind {
	id: string;
	label: string;
	purge?: boolean;
	pluginId: string;
	pluginName: string;
}

/** A record home can show: the knowledge graph. */
export type HomeRecord = { id: typeof GRAPH_RECORD_ID; label: string };

/** One entry of home's mode switch / the draft's kind. */
export interface HomeKind {
	id: ChatKind;
	label: string;
	shape: "teaching" | "practice";
	icon?: string;
}

export interface KindCatalog {
	ready: boolean;
	sessionKinds: readonly CatalogSessionKind[];
	recordKinds: readonly CatalogRecordKind[];
	homeRecords: readonly HomeRecord[];
}

export const NATIVE_KIND_CATALOG: KindCatalog = {
	ready: true,
	sessionKinds: [],
	recordKinds: [],
	homeRecords: [{ id: GRAPH_RECORD_ID, label: GRAPH_RECORD_LABEL }],
};

export function kindCatalog(): KindCatalog {
	return NATIVE_KIND_CATALOG;
}

/** The session kinds that write into a record, in switch order. */
export function kindsForRecord(_catalog: KindCatalog, recordId: string): HomeKind[] {
	return recordId === GRAPH_RECORD_ID
		? [{ id: "teach", label: "Teach", shape: "teaching" }, { id: "practice", label: "Practice", shape: "practice" }]
		: [];
}

export function sessionKindOf(_catalog: KindCatalog, _kind: ChatKind | undefined): CatalogSessionKind | undefined {
	return undefined;
}

/** Whether a new session of this kind can start from knowledge-graph picks. */
export function graphPicksFor(kind: ChatKind | undefined, _summary?: { shape?: string; record?: string }): boolean {
	return kind === "practice";
}

/** What a chat of this kind extracts into. */
export type ChatRecordView =
	| { status: "graph" }
	| { status: "none" };

export function recordOfKind(_catalog: KindCatalog, kind: ChatKind | undefined, hasRecord?: false): ChatRecordView {
	if (hasRecord === false) return { status: "none" };
	if (kind === undefined || kind === "teach") return { status: "graph" };
	return { status: "none" };
}

/** Sidebar filter segments: Teaching / Practice / All. */
export type SessionFilter = "teach" | "practice" | "all";

export function sessionFilters(_catalog?: KindCatalog): SessionFilter[] {
	return ["teach", "practice", "all"];
}

export function matchesSessionFilter(kind: ChatKind | undefined, filter: SessionFilter): boolean {
	return filter === "all" || (kind ?? "teach") === filter;
}
