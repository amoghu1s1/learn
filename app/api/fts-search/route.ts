/**
 * GET /api/fts-search?q=...&limit=...&sources=...&chatId=...
 *
 * Unified SQLite FTS5 full-text search across chat titles, messages,
 * session notes, and graph nodes (does not touch /api/search, which is
 * web search engine status).
 */

import { getDb, searchSqliteFts, type FtsSource } from "@/src/server";

export const dynamic = "force-dynamic";

const VALID_SOURCES = new Set<FtsSource>(["chat", "message", "session_note", "graph_node"]);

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
	const rawLimit = url.searchParams.get("limit");
	const parsedLimit = rawLimit !== null ? Number(rawLimit) : undefined;
	const limit = parsedLimit !== undefined && Number.isFinite(parsedLimit) ? parsedLimit : undefined;
	const sources = parseSources(url.searchParams.get("sources"));
	const chatId = url.searchParams.get("chatId")?.trim() || undefined;

	const results = searchSqliteFts(getDb(), q, {
		...(limit !== undefined ? { limit } : {}),
		...(sources !== undefined ? { sources } : {}),
		...(chatId !== undefined ? { chatId } : {}),
	});

	return Response.json({ query: q, results });
}
