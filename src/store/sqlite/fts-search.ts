/**
 * Unified SQLite FTS5 search (`node:sqlite` DatabaseSync).
 *
 * Queries the four §3.2 virtual tables:
 *   fts_chats (chat_id, title)
 *   fts_messages (message_id, chat_id, role, text_content)
 *   fts_session_notes (chat_id, content)
 *   fts_graph_nodes (node_id, label, summary)
 *
 * All queries are escaped into safe quoted FTS5 phrase/token expressions so
 * arbitrary user punctuation, unmatched quotes, or reserved operators never
 * throw a SQLite syntax error.
 */

import type { DatabaseSync } from "node:sqlite";

export type FtsSource = "chat" | "message" | "session_note" | "graph_node";

export interface FtsSearchOptions {
	limit?: number;
	sources?: readonly FtsSource[];
	/** Optional chat_id scope applied to `message` and `session_note` matches. */
	chatId?: string;
}

export interface FtsSearchResult {
	source: FtsSource;
	/** chat_id for chat/session_note, message_id for message, node_id for graph_node. */
	id: string;
	chatId?: string;
	role?: string;
	snippet: string;
	/** Lower BM25 score = better match in SQLite FTS5. */
	score: number;
}

const ALL_SOURCES: readonly FtsSource[] = ["chat", "message", "session_note", "graph_node"];

/**
 * Convert an arbitrary user search string into a safe FTS5 MATCH expression.
 * Each whitespace-separated token with word/unicode characters is double-quoted
 * (internal quotes doubled) and combined with implicit AND. Returns null if no
 * searchable token remains.
 */
export function buildSafeFtsQuery(raw: string): string | null {
	const cleaned = raw
		.replace(/[\u0000-\u001f\u007f]/g, " ")
		.trim();
	if (!cleaned) return null;

	const tokens = cleaned
		.split(/\s+/)
		.map((tok) => tok.replace(/^[^\p{L}\p{N}_]+|[^\p{L}\p{N}_]+$/gu, ""))
		.filter((tok) => tok.length > 0);

	if (tokens.length === 0) return null;
	return tokens.map((tok) => `"${tok.replace(/"/g, '""')}"`).join(" ");
}

export function searchSqliteFts(
	db: DatabaseSync,
	query: string,
	options: FtsSearchOptions = {},
): FtsSearchResult[] {
	const matchExpr = buildSafeFtsQuery(query);
	if (!matchExpr) return [];

	const limit = Math.max(1, Math.min(200, Math.floor(options.limit ?? 20)));
	const activeSources = new Set<FtsSource>(options.sources ?? ALL_SOURCES);
	const results: FtsSearchResult[] = [];

	if (activeSources.has("chat")) {
		const rows = options.chatId
			? (db
					.prepare(
						"SELECT chat_id, snippet(fts_chats, 1, '<mark>', '</mark>', '…', 20) AS snippet, bm25(fts_chats) AS score " +
							"FROM fts_chats WHERE fts_chats MATCH ? AND chat_id = ? ORDER BY score ASC LIMIT ?",
					)
					.all(matchExpr, options.chatId, limit) as {
					chat_id: string;
					snippet: string;
					score: number;
				}[])
			: (db
					.prepare(
						"SELECT chat_id, snippet(fts_chats, 1, '<mark>', '</mark>', '…', 20) AS snippet, bm25(fts_chats) AS score " +
							"FROM fts_chats WHERE fts_chats MATCH ? ORDER BY score ASC LIMIT ?",
					)
					.all(matchExpr, limit) as {
					chat_id: string;
					snippet: string;
					score: number;
				}[]);
		for (const row of rows) {
			results.push({
				source: "chat",
				id: row.chat_id,
				chatId: row.chat_id,
				snippet: row.snippet,
				score: row.score,
			});
		}
	}

	if (activeSources.has("message")) {
		const rows = options.chatId
			? (db
					.prepare(
						"SELECT message_id, chat_id, role, snippet(fts_messages, 3, '<mark>', '</mark>', '…', 24) AS snippet, bm25(fts_messages) AS score " +
							"FROM fts_messages WHERE fts_messages MATCH ? AND chat_id = ? ORDER BY score ASC LIMIT ?",
					)
					.all(matchExpr, options.chatId, limit) as {
					message_id: string;
					chat_id: string;
					role: string;
					snippet: string;
					score: number;
				}[])
			: (db
					.prepare(
						"SELECT message_id, chat_id, role, snippet(fts_messages, 3, '<mark>', '</mark>', '…', 24) AS snippet, bm25(fts_messages) AS score " +
							"FROM fts_messages WHERE fts_messages MATCH ? ORDER BY score ASC LIMIT ?",
					)
					.all(matchExpr, limit) as {
					message_id: string;
					chat_id: string;
					role: string;
					snippet: string;
					score: number;
				}[]);
		for (const row of rows) {
			results.push({
				source: "message",
				id: row.message_id,
				chatId: row.chat_id,
				role: row.role,
				snippet: row.snippet,
				score: row.score,
			});
		}
	}

	if (activeSources.has("session_note")) {
		const rows = options.chatId
			? (db
					.prepare(
						"SELECT chat_id, snippet(fts_session_notes, 1, '<mark>', '</mark>', '…', 24) AS snippet, bm25(fts_session_notes) AS score " +
							"FROM fts_session_notes WHERE fts_session_notes MATCH ? AND chat_id = ? ORDER BY score ASC LIMIT ?",
					)
					.all(matchExpr, options.chatId, limit) as {
					chat_id: string;
					snippet: string;
					score: number;
				}[])
			: (db
					.prepare(
						"SELECT chat_id, snippet(fts_session_notes, 1, '<mark>', '</mark>', '…', 24) AS snippet, bm25(fts_session_notes) AS score " +
							"FROM fts_session_notes WHERE fts_session_notes MATCH ? ORDER BY score ASC LIMIT ?",
					)
					.all(matchExpr, limit) as {
					chat_id: string;
					snippet: string;
					score: number;
				}[]);
		for (const row of rows) {
			results.push({
				source: "session_note",
				id: row.chat_id,
				chatId: row.chat_id,
				snippet: row.snippet,
				score: row.score,
			});
		}
	}

	if (activeSources.has("graph_node")) {
		const rows = db
			.prepare(
				"SELECT node_id, snippet(fts_graph_nodes, -1, '<mark>', '</mark>', '…', 24) AS snippet, bm25(fts_graph_nodes) AS score " +
					"FROM fts_graph_nodes WHERE fts_graph_nodes MATCH ? ORDER BY score ASC LIMIT ?",
			)
			.all(matchExpr, limit) as {
			node_id: string;
			snippet: string;
			score: number;
		}[];
		for (const row of rows) {
			results.push({
				source: "graph_node",
				id: row.node_id,
				snippet: row.snippet,
				score: row.score,
			});
		}
	}

	results.sort((a, b) => a.score - b.score);
	return results.slice(0, limit);
}
