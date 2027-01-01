import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-fts-unified-"));
process.env.LH_DATA_DIR = tmpDir;

const { applySchema } = await import("../src/store/sqlite/schema.ts");
const { buildSafeFtsQuery, sanitizeFtsSnippet, searchSqliteFts } = await import("../src/store/sqlite/fts-search.ts");
const { getDb, resetDbForTests } = await import("../src/store/sqlite/db.ts");
const { createSqliteMistakesStore } = await import("../src/features/mistakes/store.ts");
const { createSqliteLearningPathStore } = await import("../src/features/learning-path/store.ts");
const { createHonoApp } = await import("../src/server/http/app.ts");

function seedDatabase(db: DatabaseSync) {
	const now = "2026-12-30T00:00:00.000Z";
	const term = "fouriertransform";

	db.prepare(
		"INSERT INTO chats (id, title, kind, created_at, updated_at) VALUES (?, ?, 'teach', ?, ?)",
	).run("chat_1", `Intro to ${term}`, now, now);
	db.prepare(
		"INSERT INTO messages (id, chat_id, seq, role, text_content, payload_json, created_at) VALUES (?, ?, 0, 'assistant', ?, '{}', ?)",
	).run("msg_1", "chat_1", `The ${term} decomposes a signal into frequencies.`, now);
	db.prepare(
		"INSERT INTO session_notes (chat_id, content, revision, updated_at) VALUES (?, ?, 1, ?)",
	).run("chat_1", `Key identity for ${term} inversion.`, now);

	const lpStore = createSqliteLearningPathStore(db);
	const createdPath = lpStore.createPath({
		id: "lp_signals",
		title: "Signals and Systems",
		goal: `Master ${term} intuition and spectral analysis.`,
		sourceSpine: [{ title: "Oppenheim & Willsky", author: "Oppenheim", edition: "2nd" }],
		nodes: [
			{
				id: "node_ft",
				moduleIdx: 0,
				nodeIdx: 0,
				type: "concept",
				title: `Continuous ${term}`,
				goal: "Derive the forward and inverse integrals.",
				anchor: "Rotating phasors sweeping a signal.",
				preRead: `Review Euler's formula before studying ${term}.`,
			},
			{
				id: "node_dft",
				moduleIdx: 1,
				nodeIdx: 0,
				type: "skill",
				title: "Discrete Transform",
				goal: "Compute finite-length spectra.",
				anchor: "Sampling the unit circle.",
				preRead: "Check periodicity assumptions.",
			},
		],
	});

	db.prepare(
		"INSERT INTO readings (id, kind, title, status, chat_id, path_node_id, snapshot_json, content_md, created_at, updated_at) " +
			"VALUES (?, 'recap', ?, 'ready', ?, ?, '{}', ?, ?, ?)",
	).run(
		"read_1",
		`Recap: ${term} Basics`,
		"chat_1",
		"node_ft",
		`Saved recap explaining why ${term} preserves energy (Parseval).`,
		now,
		now,
	);

	const mistakesStore = createSqliteMistakesStore(db);
	mistakesStore.create({
		id: "m_saved_1",
		status: "saved",
		sourceKind: "manual",
		subject: "Signals",
		concept: `${term} normalization factor`,
		cause: "Forgot",
		whyHappened: "I dropped the 1/(2π) factor when inverting the spectrum.",
		howToAvoid: "Check Parseval energy balance after writing the inverse integral.",
		problemStatement: "Invert X(ω) to recover x(t).",
		pathNodeId: "node_ft",
		now,
	});
	mistakesStore.create({
		id: "m_pending_1",
		status: "pending",
		sourceKind: "manual",
		subject: "Signals",
		concept: `${term} phase sign`,
		cause: "Mix-up",
		whyHappened: "I flipped the sign inside the complex exponential.",
		howToAvoid: "Write forward = e^{-iωt} and inverse = e^{+iωt}.",
		pathNodeId: "node_ft",
		now,
	});
	const deleted = mistakesStore.create({
		id: "m_deleted_1",
		status: "saved",
		sourceKind: "manual",
		subject: "Signals",
		concept: `${term} deleted entry`,
		cause: "Forgot",
		whyHappened: "Should never appear in search or export.",
		howToAvoid: "Ignore deleted records.",
		now,
	});
	mistakesStore.softDelete(deleted.id, now);

	return { term, createdPath };
}

describe("Phase 7E — Unified 5-table FTS5 search & Study Sheet export", () => {
	after(() => {
		if (typeof resetDbForTests === "function") resetDbForTests();
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	it("searches all 5 FTS5 indexes in-memory with BM25 ranking and excludes deleted mistakes", () => {
		const db = new DatabaseSync(":memory:");
		db.exec("PRAGMA foreign_keys = ON");
		applySchema(db);
		const { term } = seedDatabase(db);

		const results = searchSqliteFts(db, term, { limit: 30 });
		const sources = new Set(results.map((r) => r.source));
		assert.ok(sources.has("chat"), "expected chat hit");
		assert.ok(sources.has("message"), "expected message hit");
		assert.ok(sources.has("session_note"), "expected session_note hit");
		assert.ok(sources.has("mistake"), "expected mistake hit");
		assert.ok(sources.has("reading"), "expected reading hit");
		assert.ok(sources.has("path_node"), "expected path_node hit");

		assert.equal(
			results.some((r) => r.id === "m_deleted_1"),
			false,
			"soft-deleted mistake must be excluded from FTS results",
		);

		// Verify destination hrefs and monotonic BM25 score ordering.
		for (let i = 1; i < results.length; i++) {
			assert.ok(results[i - 1]!.score <= results[i]!.score, "results should be sorted by BM25 ASC");
		}
		assert.equal(results.find((r) => r.source === "chat")?.href, "/chat/chat_1");
		assert.equal(results.find((r) => r.source === "message")?.href, "/chat/chat_1?msg=msg_1");
		assert.equal(results.find((r) => r.source === "session_note")?.href, "/chat/chat_1?panel=notes");
		const mistakeHit = results.find((r) => r.source === "mistake");
		assert.ok(mistakeHit, "expected a mistake hit");
		assert.equal(mistakeHit.href, `/mistakes?mistake=${mistakeHit.id}`);
		assert.equal(results.find((r) => r.source === "reading")?.href, "/readings/read_1");
		const pathNodeHit = results.find((r) => r.source === "path_node");
		assert.ok(pathNodeHit, "expected a path_node hit");
		assert.equal(pathNodeHit.href, `/paths/lp_signals?node=${encodeURIComponent(pathNodeHit.id)}`);

		db.close();
	});

	it("sanitizes FTS snippets (frontmatter/svg/fences/markdown gone, <mark> kept)", () => {
		const raw = [
			"---",
			"title: SECRET_FRONTMATTER",
			"---",
			"# **<mark>fouriertransform</mark>** decomposes signals <svg><path d=\"SECRET_SVG\"/></svg>",
			"```ts",
			"const SECRET_CODE = 1;",
			"```",
			"![alt](data:image/png;base64,SECRET_DATA) [linked <mark>text</mark>](https://example.com/SECRET_URL) plain tail",
		].join("\n");
		const clean = sanitizeFtsSnippet(raw);
		assert.match(clean, /<mark>fouriertransform<\/mark>/);
		assert.match(clean, /linked <mark>text<\/mark>/);
		assert.match(clean, /decomposes signals/);
		assert.match(clean, /plain tail$/);
		for (const secret of ["SECRET_FRONTMATTER", "SECRET_SVG", "SECRET_CODE", "SECRET_DATA", "SECRET_URL", "example.com", "<svg", "```", "data:", "![", "]("]) {
			assert.equal(clean.includes(secret), false, secret);
		}
		assert.doesNotMatch(clean, /(^|\n)#{1,6}\s/);
		assert.equal(clean.includes("**"), false);

		// End-to-end: a stored message's snippet never surfaces raw markup.
		const db = new DatabaseSync(":memory:");
		db.exec("PRAGMA foreign_keys = ON");
		applySchema(db);
		const now = "2026-12-30T00:00:00.000Z";
		db.prepare("INSERT INTO chats (id, title, kind, created_at, updated_at) VALUES (?, ?, 'teach', ?, ?)").run("chat_raw", "Raw markup", now, now);
		db.prepare("INSERT INTO messages (id, chat_id, seq, role, text_content, payload_json, created_at) VALUES (?, ?, 0, 'assistant', ?, '{}', ?)").run(
			"msg_raw",
			"chat_raw",
			`---\ntitle: SECRET_FRONTMATTER\n---\n# **markupterm** <svg><path d="SECRET_SVG"/></svg> \`\`\`ts const SECRET_CODE=1; \`\`\` ![a](data:image/png;base64,SECRET_DATA) markupterm explained plainly here`,
			now,
		);
		const hits = searchSqliteFts(db, "markupterm", { sources: ["message"] });
		assert.ok(hits.length > 0);
		for (const hit of hits) {
			assert.match(hit.snippet, /<mark>markupterm<\/mark>/i);
			for (const secret of ["SECRET_FRONTMATTER", "SECRET_SVG", "SECRET_CODE", "SECRET_DATA", "<svg", "```", "data:", "**"]) {
				assert.equal(hit.snippet.includes(secret), false, `${secret} leaked in: ${hit.snippet}`);
			}
		}
		db.close();
	});

	it("prefix-matches partial alphanumeric tokens and never throws on hostile input", () => {
		assert.equal(buildSafeFtsQuery("Zeb"), '"Zeb"*');
		assert.equal(buildSafeFtsQuery("quok"), '"quok"*');
		assert.equal(buildSafeFtsQuery("a"), '"a"', "single-char tokens get no prefix");
		assert.equal(buildSafeFtsQuery("😀"), null);
		assert.equal(buildSafeFtsQuery(""), null);
		assert.equal(buildSafeFtsQuery("x".repeat(5000))?.length, 5003);

		const db = new DatabaseSync(":memory:");
		db.exec("PRAGMA foreign_keys = ON");
		applySchema(db);
		const now = "2026-12-30T00:00:00.000Z";
		db.prepare("INSERT INTO chats (id, title, kind, created_at, updated_at) VALUES (?, ?, 'teach', ?, ?)").run(
			"chat_z",
			"ZebraTopic and quokka facts",
			now,
			now,
		);
		for (const q of ["Zeb", "Zebra", "quok", "quokka"]) {
			const hits = searchSqliteFts(db, q);
			assert.ok(hits.some((r) => r.id === "chat_z"), `${q} should prefix-match`);
		}
		const hostile = ['"', "'", "*", "(", ")", ":", "-", "AND", "OR", "NOT", "foo:bar", "c++", "a/b", "😀", "", "  ", "x".repeat(5000), "a\u0000b", "NEAR/5", '"unterminated'];
		for (const q of hostile) {
			assert.doesNotThrow(() => searchSqliteFts(db, q), JSON.stringify(q.slice(0, 20)));
		}
		db.close();
	});

	it("serves GET /api/fts-search with type filtering and Study Sheet Markdown exports", async () => {
		const db = getDb();
		const { term } = seedDatabase(db);
		const app = createHonoApp();

		// Unified search (all)
		const allRes = await app.request(`http://localhost:3001/api/fts-search?q=${term}&type=all&limit=20`);
		assert.equal(allRes.status, 200);
		const allBody = (await allRes.json()) as { query: string; type: string; results: Array<{ source: string; href?: string }> };
		assert.equal(allBody.query, term);
		assert.equal(allBody.type, "all");
		const allSources = new Set(allBody.results.map((r) => r.source));
		assert.ok(allSources.has("chat"));
		assert.ok(allSources.has("mistake"));
		assert.ok(allSources.has("reading"));
		assert.ok(allSources.has("session_note"));
		assert.ok(allSources.has("path_node"));

		// Type filter checks
		for (const [type, expected] of [
			["chat", ["chat", "message"]],
			["mistake", ["mistake"]],
			["reading", ["reading"]],
			["note", ["session_note"]],
			["path_node", ["path_node"]],
		] as const) {
			const res = await app.request(`http://localhost:3001/api/fts-search?q=${term}&type=${type}&limit=10`);
			assert.equal(res.status, 200);
			const body = (await res.json()) as { results: Array<{ source: string }> };
			assert.ok(body.results.length > 0, `expected results for type=${type}`);
			for (const hit of body.results) {
				assert.ok((expected as readonly string[]).includes(hit.source), `unexpected source ${hit.source} for type=${type}`);
			}
		}

		// Learning path Study Sheet Markdown export (all modules)
		const exportAll = await app.request("http://localhost:3001/api/learning-paths/lp_signals/export");
		assert.equal(exportAll.status, 200);
		assert.match(exportAll.headers.get("content-type") ?? "", /text\/markdown/);
		assert.match(exportAll.headers.get("content-disposition") ?? "", /attachment; filename=".*\.md"/);
		const mdAll = await exportAll.text();
		assert.ok(mdAll.includes("# Signals and Systems"));
		assert.ok(mdAll.includes("## Goal"));
		assert.ok(mdAll.includes("Oppenheim & Willsky"));
		assert.ok(mdAll.includes(`Continuous ${term}`));
		assert.ok(mdAll.includes("Rotating phasors sweeping a signal."));
		assert.ok(mdAll.includes("Discrete Transform"));
		assert.ok(mdAll.includes("Parseval"));
		assert.ok(mdAll.includes("1/(2π)"));

		// Learning path export filtered to module 0
		const exportMod0 = await app.request("http://localhost:3001/api/learning-paths/lp_signals/export?module=0");
		assert.equal(exportMod0.status, 200);
		const mdMod0 = await exportMod0.text();
		assert.ok(mdMod0.includes(`Continuous ${term}`));
		assert.equal(mdMod0.includes("Discrete Transform"), false);

		// Mistakes Markdown export (filtered by subject)
		const mistakesExport = await app.request("http://localhost:3001/api/mistakes/export?subject=Signals");
		assert.equal(mistakesExport.status, 200);
		assert.match(mistakesExport.headers.get("content-type") ?? "", /text\/markdown/);
		assert.match(mistakesExport.headers.get("content-disposition") ?? "", /attachment; filename="mistakes-signals\.md"/);
		const mistakesMd = await mistakesExport.text();
		assert.ok(mistakesMd.includes("## Signals"));
		assert.ok(mistakesMd.includes("### Forgot"));
		assert.ok(mistakesMd.includes("1/(2π)"));
		assert.ok(mistakesMd.includes("Check Parseval energy balance"));
		assert.equal(mistakesMd.includes("deleted entry"), false);
		assert.equal(mistakesMd.includes("phase sign"), false, "pending mistake excluded from saved export");
	});
});
