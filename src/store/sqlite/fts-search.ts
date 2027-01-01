/**
 * Unified SQLite FTS5 search (`node:sqlite` DatabaseSync).
 *
 * Queries all five personal-learning-OS search indexes:
 *   fts_chats (chat_id, title) + fts_messages (message_id, chat_id, role, text_content)
 *   mistakes_fts (mistake_id, subject, concept, cause, why_happened, how_to_avoid, problem_statement, topic)
 *   readings_fts (reading_id, title, content_md)
 *   fts_session_notes (chat_id, content)
 *   learning_path_nodes_fts (node_id, path_id, title, goal, anchor, pre_read)
 * plus the legacy knowledge graph table:
 *   fts_graph_nodes (node_id, label, summary)
 *
 * All queries are escaped into safe quoted FTS5 phrase/token expressions so
 * arbitrary user punctuation, unmatched quotes, or reserved operators never
 * throw a SQLite syntax error.
 */

import type { DatabaseSync } from "node:sqlite";
import { chatMessageHref, chatNoteHref, mistakeHref } from "../../core/deep-links.ts";

export type FtsSource =
	| "chat"
	| "message"
	| "session_note"
	| "graph_node"
	| "mistake"
	| "reading"
	| "path_node";

export interface FtsSearchOptions {
	limit?: number;
	sources?: readonly FtsSource[];
	/** Optional chat_id scope applied to `chat`, `message`, and `session_note` matches. */
	chatId?: string;
}

export interface FtsSearchResult {
	source: FtsSource;
	/**
	 * Entity ID: chat_id for chat/session_note, message_id for message,
	 * node_id for graph_node/path_node, mistake_id for mistake, reading_id for reading.
	 */
	id: string;
	chatId?: string;
	pathId?: string;
	title?: string;
	subtitle?: string;
	role?: string;
	href?: string;
	snippet: string;
	/** Lower BM25 score = better match in SQLite FTS5. */
	score: number;
}

const ALL_SOURCES: readonly FtsSource[] = [
	"chat",
	"message",
	"session_note",
	"graph_node",
	"mistake",
	"reading",
	"path_node",
];

function hasTable(db: DatabaseSync, name: string): boolean {
	const row = db
		.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1")
		.get(name);
	return Boolean(row);
}

/**
 * Convert an arbitrary user search string into a safe FTS5 MATCH expression.
 * Each whitespace-separated token with word/unicode characters is double-quoted
 * (internal quotes doubled) and combined with implicit AND. Pure alphanumeric
 * tokens of length >= 2 also get a prefix `*` (`"zeb"*`) so partial typing
 * matches (`Zeb`/`Zebra` → `ZebraTopic`, `quok` → `quokka`); tokens containing
 * internal punctuation are quoted without a prefix. Returns null if no
 * searchable token remains. Quoting + quote-doubling keeps FTS5 operators
 * (`AND`/`OR`/`NOT`/`:`, quotes, `*`, emoji-only input, NULs) literal.
 */
export function buildSafeFtsQuery(raw: string): string | null {
	if (typeof raw !== "string") return null;
	const cleaned = raw
		.replace(/[\u0000-\u001f\u007f]/g, " ")
		.trim();
	if (!cleaned) return null;

	const tokens = cleaned
		.split(/\s+/)
		.map((tok) => tok.replace(/^[^\p{L}\p{N}_]+|[^\p{L}\p{N}_]+$/gu, ""))
		.filter((tok) => tok.length > 0);

	if (tokens.length === 0) return null;
	return tokens
		.map((tok) => {
			const quoted = `"${tok.replace(/"/g, '""')}"`;
			const prefixable = tok.length >= 2 && /^[\p{L}\p{N}_]+$/u.test(tok);
			return prefixable ? `${quoted}*` : quoted;
		})
		.join(" ");
}

/**
 * Clean an FTS5 snippet for display: strip leading frontmatter, `<svg>`/
 * script/style blocks, fenced code blocks, image/data-URI markdown, raw
 * HTML tags, heading/`**`/inline-code markup and `$$` markers — while
 * preserving the `<mark>…</mark>` highlights FTS5 emitted. Links keep
 * their visible text.
 */
export function sanitizeFtsSnippet(snippet: string): string {
	if (typeof snippet !== "string" || snippet.length === 0) return "";
	const MARK_OPEN = "FTSMARKOPENPLACEHOLDER";
	const MARK_CLOSE = "FTSMARKCLOSEPLACEHOLDER";
	let s = snippet
		.replace(/<mark>/gi, MARK_OPEN)
		.replace(/<\/mark>/gi, MARK_CLOSE)
		// Leading YAML frontmatter (optionally behind the snippet ellipsis).
		.replace(/^\s*(?:…|\.\.\.)?\s*---[ \t]*(?:\r?\n[\s\S]*?\r?\n---|\r?\n[\s\S]*$)/, " ")
		// Snippet window cut INTO the frontmatter: a yaml-ish tail (or, behind
		// the ellipsis, any first line) followed by the closing `---` line.
		.replace(/^\s*(?:…|\.\.\.)?\s*(?:[A-Za-z0-9_-]+:[^\n]*\r?\n)+---[ \t]*(?:\r?\n|$)/, " ")
		.replace(/^\s*(?:…|\.\.\.)[ \t]*[^\n]*\r?\n---[ \t]*(?:\r?\n|$)/, " ")
		// Raw figure/script blocks — closed, or truncated by the snippet window.
		.replace(/<svg\b[^>]*>[\s\S]*?<\/svg\s*>/gi, " ")
		.replace(/<svg\b[^>]*>[\s\S]*$/gi, " ")
		.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
		.replace(/<(script|style)\b[^>]*>[\s\S]*$/gi, " ")
		// Fenced code blocks (closed, or truncated by the snippet window).
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/```[\s\S]*$/g, " ")
		.replace(/~~~[\s\S]*?~~~/g, " ")
		.replace(/~~~[\s\S]*$/g, " ")
		// Image markdown (including data URIs) is not prose.
		.replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
		.replace(/!\[[^\]]*\]\[[^\]]*\]/g, " ")
		.replace(/\bdata:[^\s)]+/gi, " ")
		// Links keep their visible text only.
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1")
		// Remaining HTML tags (autolinks vanish; inner text survives).
		.replace(/<\/?[A-Za-z][^>]*>/g, " ")
		.replace(/\$\$/g, " ")
		// Heading markers, emphasis/code markup, blockquote markers.
		.replace(/(^|\n)[ \t]{0,3}#{1,6}[ \t]+/g, "$1")
		.replace(/\*\*([^*]+)\*\*/g, "$1")
		.replace(/__([^_]+)__/g, "$1")
		.replace(/`([^`]*)`/g, "$1")
		.replace(/(^|\n)[ \t]*>[ \t]?/g, "$1")
		.replace(/\s+/g, " ")
		.trim();
	// A snippet cut mid-frontmatter/fence can still start with a `---` line;
	// drop any such leading residue left after the structured pass.
	s = s.replace(/^---\s*/, "").replace(/^\s*\n---\s*/, " ").trim();
	return s.split(MARK_OPEN).join("<mark>").split(MARK_CLOSE).join("</mark>");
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

	if (activeSources.has("chat") && hasTable(db, "fts_chats")) {
		const rows = options.chatId
			? (db
					.prepare(
						"SELECT f.chat_id, f.title, snippet(fts_chats, 1, '<mark>', '</mark>', '…', 20) AS snippet, bm25(fts_chats) AS score " +
							"FROM fts_chats f WHERE fts_chats MATCH ? AND f.chat_id = ? ORDER BY score ASC LIMIT ?",
					)
					.all(matchExpr, options.chatId, limit) as {
					chat_id: string;
					title: string;
					snippet: string;
					score: number;
				}[])
			: (db
					.prepare(
						"SELECT f.chat_id, f.title, snippet(fts_chats, 1, '<mark>', '</mark>', '…', 20) AS snippet, bm25(fts_chats) AS score " +
							"FROM fts_chats f WHERE fts_chats MATCH ? ORDER BY score ASC LIMIT ?",
					)
					.all(matchExpr, limit) as {
					chat_id: string;
					title: string;
					snippet: string;
					score: number;
				}[]);
		for (const row of rows) {
			results.push({
				source: "chat",
				id: row.chat_id,
				chatId: row.chat_id,
				title: row.title,
				href: `/chat/${row.chat_id}`,
				snippet: sanitizeFtsSnippet(row.snippet),
				score: row.score,
			});
		}
	}

	if (activeSources.has("message") && hasTable(db, "fts_messages")) {
		const rows = options.chatId
			? (db
					.prepare(
						"SELECT f.message_id, f.chat_id, f.role, c.title AS chat_title, snippet(fts_messages, 3, '<mark>', '</mark>', '…', 24) AS snippet, bm25(fts_messages) AS score " +
							"FROM fts_messages f LEFT JOIN chats c ON c.id = f.chat_id WHERE fts_messages MATCH ? AND f.chat_id = ? ORDER BY score ASC LIMIT ?",
					)
					.all(matchExpr, options.chatId, limit) as {
					message_id: string;
					chat_id: string;
					role: string;
					chat_title: string | null;
					snippet: string;
					score: number;
				}[])
			: (db
					.prepare(
						"SELECT f.message_id, f.chat_id, f.role, c.title AS chat_title, snippet(fts_messages, 3, '<mark>', '</mark>', '…', 24) AS snippet, bm25(fts_messages) AS score " +
							"FROM fts_messages f LEFT JOIN chats c ON c.id = f.chat_id WHERE fts_messages MATCH ? ORDER BY score ASC LIMIT ?",
					)
					.all(matchExpr, limit) as {
					message_id: string;
					chat_id: string;
					role: string;
					chat_title: string | null;
					snippet: string;
					score: number;
				}[]);
		for (const row of rows) {
			results.push({
				source: "message",
				id: row.message_id,
				chatId: row.chat_id,
				role: row.role,
				...(row.chat_title ? { title: row.chat_title } : {}),
				href: chatMessageHref(row.chat_id, row.message_id),
				snippet: sanitizeFtsSnippet(row.snippet),
				score: row.score,
			});
		}
	}

	if (activeSources.has("session_note") && hasTable(db, "fts_session_notes")) {
		const rows = options.chatId
			? (db
					.prepare(
						"SELECT f.chat_id, c.title AS chat_title, snippet(fts_session_notes, 1, '<mark>', '</mark>', '…', 24) AS snippet, bm25(fts_session_notes) AS score " +
							"FROM fts_session_notes f LEFT JOIN chats c ON c.id = f.chat_id WHERE fts_session_notes MATCH ? AND f.chat_id = ? ORDER BY score ASC LIMIT ?",
					)
					.all(matchExpr, options.chatId, limit) as {
					chat_id: string;
					chat_title: string | null;
					snippet: string;
					score: number;
				}[])
			: (db
					.prepare(
						"SELECT f.chat_id, c.title AS chat_title, snippet(fts_session_notes, 1, '<mark>', '</mark>', '…', 24) AS snippet, bm25(fts_session_notes) AS score " +
							"FROM fts_session_notes f LEFT JOIN chats c ON c.id = f.chat_id WHERE fts_session_notes MATCH ? ORDER BY score ASC LIMIT ?",
					)
					.all(matchExpr, limit) as {
					chat_id: string;
					chat_title: string | null;
					snippet: string;
					score: number;
				}[]);
		for (const row of rows) {
			results.push({
				source: "session_note",
				id: row.chat_id,
				chatId: row.chat_id,
				...(row.chat_title ? { title: row.chat_title } : {}),
				href: chatNoteHref(row.chat_id),
				snippet: sanitizeFtsSnippet(row.snippet),
				score: row.score,
			});
		}
	}

	if (activeSources.has("graph_node") && hasTable(db, "fts_graph_nodes")) {
		const rows = db
			.prepare(
				"SELECT node_id, label, snippet(fts_graph_nodes, -1, '<mark>', '</mark>', '…', 24) AS snippet, bm25(fts_graph_nodes) AS score " +
					"FROM fts_graph_nodes WHERE fts_graph_nodes MATCH ? ORDER BY score ASC LIMIT ?",
			)
			.all(matchExpr, limit) as {
			node_id: string;
			label: string;
			snippet: string;
			score: number;
		}[];
		for (const row of rows) {
			results.push({
				source: "graph_node",
				id: row.node_id,
				title: row.label,
				href: `/?node=${encodeURIComponent(row.node_id)}`,
				snippet: sanitizeFtsSnippet(row.snippet),
				score: row.score,
			});
		}
	}

	if (activeSources.has("mistake") && hasTable(db, "mistakes_fts") && hasTable(db, "mistakes")) {
		const rows = db
			.prepare(
				"SELECT m.id AS mistake_id, m.concept, m.subject, m.cause, m.status, " +
					"snippet(mistakes_fts, -1, '<mark>', '</mark>', '…', 24) AS snippet, bm25(mistakes_fts) AS score " +
					"FROM mistakes_fts JOIN mistakes m ON m.id = mistakes_fts.mistake_id " +
					"WHERE mistakes_fts MATCH ? AND m.deleted_at IS NULL AND m.status IN ('pending', 'saved') " +
					"ORDER BY score ASC LIMIT ?",
			)
			.all(matchExpr, limit) as {
			mistake_id: string;
			concept: string;
			subject: string;
			cause: string;
			status: string;
			snippet: string;
			score: number;
		}[];
		for (const row of rows) {
			results.push({
				source: "mistake",
				id: row.mistake_id,
				title: row.concept,
				subtitle: `${row.subject} · ${row.cause}`,
				href: mistakeHref(row.mistake_id),
				snippet: sanitizeFtsSnippet(row.snippet),
				score: row.score,
			});
		}
	}

	if (activeSources.has("reading") && hasTable(db, "readings_fts") && hasTable(db, "readings")) {
		const rows = db
			.prepare(
				"SELECT r.id AS reading_id, r.title, r.kind, " +
					"snippet(readings_fts, -1, '<mark>', '</mark>', '…', 24) AS snippet, bm25(readings_fts) AS score " +
					"FROM readings_fts JOIN readings r ON r.id = readings_fts.reading_id " +
					"WHERE readings_fts MATCH ? " +
					"ORDER BY score ASC LIMIT ?",
			)
			.all(matchExpr, limit) as {
			reading_id: string;
			title: string;
			kind: string;
			snippet: string;
			score: number;
		}[];
		for (const row of rows) {
			const snippet = sanitizeFtsSnippet(row.snippet);
			// Drop frontmatter-only ghost matches where stripping YAML frontmatter removed all highlights.
			if (!snippet.includes("<mark>")) continue;
			results.push({
				source: "reading",
				id: row.reading_id,
				title: row.title,
				subtitle: row.kind,
				href: `/readings/${row.reading_id}`,
				snippet,
				score: row.score,
			});
		}
	}

	if (
		activeSources.has("path_node") &&
		hasTable(db, "learning_path_nodes_fts") &&
		hasTable(db, "learning_path_nodes")
	) {
		const rows = db
			.prepare(
				"SELECT n.id AS node_id, n.path_id, n.title, n.goal, p.title AS path_title, " +
					"snippet(learning_path_nodes_fts, -1, '<mark>', '</mark>', '…', 24) AS snippet, bm25(learning_path_nodes_fts) AS score " +
					"FROM learning_path_nodes_fts " +
					"JOIN learning_path_nodes n ON n.id = learning_path_nodes_fts.node_id " +
					"LEFT JOIN learning_paths p ON p.id = n.path_id " +
					"WHERE learning_path_nodes_fts MATCH ? " +
					"ORDER BY score ASC LIMIT ?",
			)
			.all(matchExpr, limit) as {
			node_id: string;
			path_id: string;
			title: string;
			goal: string;
			path_title: string | null;
			snippet: string;
			score: number;
		}[];
		for (const row of rows) {
			results.push({
				source: "path_node",
				id: row.node_id,
				pathId: row.path_id,
				title: row.title,
				...(row.path_title ? { subtitle: row.path_title } : row.goal ? { subtitle: row.goal } : {}),
				href: `/paths/${row.path_id}?node=${encodeURIComponent(row.node_id)}`,
				snippet: sanitizeFtsSnippet(row.snippet),
				score: row.score,
			});
		}
	}

	results.sort((a, b) => a.score - b.score);
	return results.slice(0, limit);
}
