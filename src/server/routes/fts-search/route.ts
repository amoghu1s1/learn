/**
 * GET /api/fts-search?q=<query>&type=<all|chat|mistake|reading|note|path_node>&limit=<n>
 * (Also supports legacy `&sources=...&chatId=...` parameters.)
 *
 * Unified SQLite FTS5 full-text search across chat titles, messages,
 * mistakes, readings, session notes, learning path nodes, and graph nodes.
 * Does not touch /api/search, which is web search engine status.
 */

import { getDb, searchSqliteFts, type FtsSource } from "../../index.ts";

const VALID_SOURCES = new Set<FtsSource>([
	"chat",
	"message",
	"session_note",
	"graph_node",
	"mistake",
	"reading",
	"path_node",
]);

const TYPE_TO_SOURCES: Record<string, readonly FtsSource[] | undefined> = {
	all: undefined,
	chat: ["chat", "message"],
	mistake: ["mistake"],
	reading: ["reading"],
	note: ["session_note"],
	path_node: ["path_node"],
	graph_node: ["graph_node"],
};

function parseSources(raw: string | null): FtsSource[] | undefined {
	if (!raw) return undefined;
	const parsed = raw
		.split(",")
		.map((s) => s.trim())
		.filter((s): s is FtsSource => VALID_SOURCES.has(s as FtsSource));
	return parsed.length > 0 ? parsed : undefined;
}

export async function GET(request: Request) {
	const url = new URL(request.url);
	const q = url.searchParams.get("q") ?? "";
	const rawType = url.searchParams.get("type")?.trim().toLowerCase() || undefined;
	const rawLimit = url.searchParams.get("limit");
	const parsedLimit = rawLimit !== null ? Number(rawLimit) : undefined;
	const limit = parsedLimit !== undefined && Number.isFinite(parsedLimit) ? parsedLimit : undefined;
	const explicitSources = parseSources(url.searchParams.get("sources"));
	const typeSources = rawType && rawType in TYPE_TO_SOURCES ? TYPE_TO_SOURCES[rawType] : undefined;
	const sources = explicitSources ?? (typeSources ? [...typeSources] : undefined);
	const chatId = url.searchParams.get("chatId")?.trim() || undefined;

	const results = searchSqliteFts(getDb(), q, {
		...(limit !== undefined ? { limit } : {}),
		...(sources !== undefined ? { sources } : {}),
		...(chatId !== undefined ? { chatId } : {}),
	});

	return Response.json({ query: q, type: rawType ?? "all", results });
}
