import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";

import { createSqliteGraphStore } from "../src/store/sqlite/graph.ts";
import { createSqliteCoverageLedger } from "../src/store/sqlite/coverage.ts";
import {
	createSqliteRenderSettingsStore,
	createSqliteSettingsStore,
	createSqliteSourceOrganizationStore,
} from "../src/store/sqlite/kv.ts";
import { createSqliteThemeStore } from "../src/store/sqlite/themes.ts";
import { createSqlitePromptOverrideStore } from "../src/store/sqlite/prompt-overrides.ts";
import { buildSafeFtsQuery, searchSqliteFts } from "../src/store/sqlite/fts-search.ts";
import { migrateJsonDataDir } from "../scripts/migrate-json-to-sqlite.ts";
import { DEFAULT_RENDER_SETTINGS } from "../src/core/render-settings.ts";
import { emptySourceOrganization } from "../src/core/source-organization.ts";
import type { CoverageEntry, GraphChain, GraphNode, NotesSource, SessionCheckpoint } from "../src/core/contracts.ts";
import type { ThemeFile } from "../src/core/themes.ts";

function initTestDb(): DatabaseSync {
	const db = new DatabaseSync(":memory:");
	db.exec(`
		PRAGMA foreign_keys = ON;

		CREATE TABLE chats (
			id TEXT PRIMARY KEY,
			title TEXT NOT NULL,
			kind TEXT NOT NULL DEFAULT 'teach',
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL,
			tree_json TEXT,
			settings_json TEXT,
			antigravity_resume TEXT,
			active_branch_id TEXT,
			version INTEGER NOT NULL DEFAULT 2
		);

		CREATE TABLE messages (
			id TEXT PRIMARY KEY,
			chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
			seq INTEGER NOT NULL,
			parent_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
			branch_id TEXT NOT NULL DEFAULT 'main',
			role TEXT NOT NULL,
			text_content TEXT NOT NULL DEFAULT '',
			payload_json TEXT NOT NULL,
			created_at TEXT NOT NULL
		);

		CREATE TABLE session_notes (
			chat_id TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
			content TEXT NOT NULL DEFAULT '',
			revision INTEGER NOT NULL DEFAULT 0,
			updated_at TEXT NOT NULL
		);

		CREATE TABLE graph_nodes (
			rowid_seq INTEGER PRIMARY KEY AUTOINCREMENT,
			id TEXT NOT NULL UNIQUE,
			label TEXT NOT NULL DEFAULT '',
			summary TEXT NOT NULL DEFAULT '',
			payload_json TEXT NOT NULL
		);

		CREATE TABLE graph_chains (
			rowid_seq INTEGER PRIMARY KEY AUTOINCREMENT,
			payload_json TEXT NOT NULL
		);

		CREATE TABLE graph_checkpoints (
			rowid_seq INTEGER PRIMARY KEY AUTOINCREMENT,
			payload_json TEXT NOT NULL
		);

		CREATE TABLE graph_coverage (
			rowid_seq INTEGER PRIMARY KEY AUTOINCREMENT,
			chat_id TEXT,
			message_id TEXT,
			payload_json TEXT NOT NULL
		);

		CREATE TABLE notes_sources (
			id TEXT PRIMARY KEY,
			payload_json TEXT NOT NULL
		);

		CREATE TABLE graph_positions (
			node_id TEXT PRIMARY KEY,
			x REAL NOT NULL,
			y REAL NOT NULL,
			updated_at TEXT NOT NULL
		);

		CREATE TABLE kv_documents (
			key TEXT PRIMARY KEY,
			payload_json TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);

		CREATE TABLE themes (
			id TEXT PRIMARY KEY,
			payload_json TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);

		CREATE TABLE prompt_overrides (
			segment_path TEXT PRIMARY KEY,
			content TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);

		CREATE VIRTUAL TABLE fts_chats USING fts5(chat_id UNINDEXED, title, tokenize = 'porter unicode61');
		CREATE VIRTUAL TABLE fts_messages USING fts5(message_id UNINDEXED, chat_id UNINDEXED, role UNINDEXED, text_content, tokenize = 'porter unicode61');
		CREATE VIRTUAL TABLE fts_session_notes USING fts5(chat_id UNINDEXED, content, tokenize = 'porter unicode61');
		CREATE VIRTUAL TABLE fts_graph_nodes USING fts5(node_id UNINDEXED, label, summary, tokenize = 'porter unicode61');

		CREATE TRIGGER trg_fts_chats_ai AFTER INSERT ON chats BEGIN
			DELETE FROM fts_chats WHERE chat_id = new.id;
			INSERT INTO fts_chats (chat_id, title) VALUES (new.id, new.title);
		END;
		CREATE TRIGGER trg_fts_messages_ai AFTER INSERT ON messages BEGIN
			DELETE FROM fts_messages WHERE message_id = new.id;
			INSERT INTO fts_messages (message_id, chat_id, role, text_content)
			VALUES (new.id, new.chat_id, new.role, new.text_content);
		END;
		CREATE TRIGGER trg_fts_session_notes_ai AFTER INSERT ON session_notes BEGIN
			DELETE FROM fts_session_notes WHERE chat_id = new.chat_id;
			INSERT INTO fts_session_notes (chat_id, content) VALUES (new.chat_id, new.content);
		END;
		CREATE TRIGGER trg_fts_graph_nodes_ai AFTER INSERT ON graph_nodes BEGIN
			DELETE FROM fts_graph_nodes WHERE node_id = new.id;
			INSERT INTO fts_graph_nodes (node_id, label, summary)
			VALUES (new.id, new.label, new.summary);
		END;
	`);
	return db;
}

describe("sqlite graph store", () => {
	it("appends, link-merges repeated node ids, and rewrites ledgers transactionally", () => {
		const db = initTestDb();
		const graph = createSqliteGraphStore(db);

		const n1: GraphNode = {
			id: "n_1",
			name: "Bayes Theorem",
			statement: "Posterior is proportional to likelihood times prior.",
			aliases: ["Bayes rule"],
			createdAt: "2026-01-01T00:00:00.000Z",
			provenance: [{ chatId: "c1", messageId: "m1" }],
		};
		const n1Link: GraphNode = {
			id: "n_1",
			name: "Ignored rename",
			statement: "Update beliefs using evidence.",
			aliases: ["Bayesian update", "Bayes rule"],
			createdAt: "2026-01-02T00:00:00.000Z",
			provenance: [
				{ chatId: "c1", messageId: "m1" },
				{ chatId: "c2", messageId: "m2" },
			],
		};
		const n2: GraphNode = {
			id: "n_2",
			name: "Prior",
			statement: "Initial probability distribution before observing data.",
			aliases: [],
			createdAt: "2026-01-01T00:01:00.000Z",
			provenance: [{ chatId: "c1", messageId: "m1" }],
		};

		graph.appendNode(n1);
		graph.appendNode(n1Link);
		graph.appendNode(n2);

		const nodes = graph.readNodes();
		assert.equal(nodes.length, 2);
		assert.equal(nodes[0]!.id, "n_1");
		assert.equal(nodes[0]!.name, "Bayes Theorem");
		assert.equal(nodes[0]!.statement, n1.statement);
		assert.deepEqual(nodes[0]!.provenance, [
			{ chatId: "c1", messageId: "m1" },
			{ chatId: "c2", messageId: "m2" },
		]);
		assert.ok(nodes[0]!.aliases.includes("Bayesian update"));
		assert.ok(nodes[0]!.aliases.includes("Update beliefs using evidence."));

		const chain: GraphChain = {
			id: "ch_1",
			premises: ["n_2"],
			conclusion: "n_1",
			provenance: [{ chatId: "c1", messageId: "m1" }],
			createdAt: "2026-01-01T00:02:00.000Z",
		};
		graph.appendChain(chain);
		assert.equal(graph.readChains().length, 1);

		const checkpoint: SessionCheckpoint = { chatId: "c1", foldedAt: "2026-01-01T00:05:00.000Z" };
		graph.appendCheckpoint(checkpoint);
		assert.deepEqual(graph.readCheckpoints(), [checkpoint]);

		graph.writePositions({ n_1: { x: 10, y: 20 }, n_2: { x: -5, y: 3.5 } });
		assert.deepEqual(graph.readPositions(), { n_1: { x: 10, y: 20 }, n_2: { x: -5, y: 3.5 } });
		graph.writePositions({ n_1: { x: 99, y: 1 } });
		assert.deepEqual(graph.readPositions(), { n_1: { x: 99, y: 1 } });

		const source: NotesSource = {
			id: "src_1",
			filePath: "/tmp/notes.md",
			importedAt: "2026-01-01T00:00:00.000Z",
		} as NotesSource;
		graph.upsertSource(source);
		const usage = { startedAt: "2026-01-01T00:01:00.000Z" } as any;
		graph.appendSourceUsage("src_1", usage);
		graph.appendSourceUsage("src_1", usage);
		const sourcesAfterUsage = graph.readSources();
		assert.equal(sourcesAfterUsage.length, 1);
		assert.equal(sourcesAfterUsage[0]!.extractions?.length, 1);

		// Re-upserting keeps existing extractions.
		graph.upsertSource({ ...source, filePath: "/tmp/notes-v2.md" });
		assert.equal(graph.readSources()[0]!.extractions?.length, 1);
		assert.equal(graph.readSources()[0]!.filePath, "/tmp/notes-v2.md");

		assert.equal(graph.deleteSources(new Set(["src_1", "missing"])), 1);
		assert.equal(graph.readSources().length, 0);

		// Partial rewrite leaves omitted ledgers untouched.
		graph.rewriteLedgers({ chains: [] });
		assert.equal(graph.readNodes().length, 2);
		assert.equal(graph.readChains().length, 0);
		assert.equal(graph.readCheckpoints().length, 1);

		db.close();
	});
});

describe("sqlite coverage ledger", () => {
	it("reads in append order and rewrites atomically", () => {
		const db = initTestDb();
		const ledger = createSqliteCoverageLedger(db);
		const e1: CoverageEntry = { chatId: "c1", fp: "fp1", tokens: 120, foldedAt: "2026-01-01T00:00:00.000Z" };
		const e2: CoverageEntry = { chatId: "c1", fp: "fp2", tokens: 80, foldedAt: "2026-01-01T00:01:00.000Z" };

		ledger.append(e1);
		ledger.append(e2);
		assert.deepEqual(ledger.read(), [e1, e2]);

		ledger.rewrite([e2]);
		assert.deepEqual(ledger.read(), [e2]);

		ledger.rewrite([]);
		assert.deepEqual(ledger.read(), []);
		db.close();
	});
});

describe("sqlite kv stores", () => {
	it("handles settings, source organization, and render settings", () => {
		const db = initTestDb();
		const settings = createSqliteSettingsStore(db);
		assert.equal(settings.readSettings(), null);
		assert.equal(settings.readSettingsSnapshot().dictationRoutingValid, true);
		assert.deepEqual(settings.readFileAccessSettings(), {
			ok: true,
			settings: { restricted: false, folders: [] },
		});

		const written = settings.writeSettings({ version: 1, appearance: { theme: "dark" } });
		assert.ok(written);
		assert.deepEqual(settings.readSettings(), written);

		const orgStore = createSqliteSourceOrganizationStore(db);
		assert.deepEqual(orgStore.read(), emptySourceOrganization());
		const nextOrg = {
			...emptySourceOrganization(),
			folders: [{ id: "f1", name: "Math", parentId: null, createdAt: "2026-01-01T00:00:00.000Z" }],
		};
		orgStore.write(nextOrg);
		assert.deepEqual(orgStore.read().folders.length, 1);

		const renderStore = createSqliteRenderSettingsStore(db);
		assert.equal(renderStore.readRenderSettings(), null);
		const savedRender = renderStore.writeRenderSettings({ ...DEFAULT_RENDER_SETTINGS, showLabels: false });
		assert.deepEqual(renderStore.readRenderSettings(), savedRender);
		db.close();
	});
});

describe("sqlite themes & prompt overrides", () => {
	it("persists, sorts, validates ids, and deletes custom themes", () => {
		const db = initTestDb();
		const themes = createSqliteThemeStore(db);
		const themeFile: ThemeFile = {
			name: "Ocean",
			mode: "dark",
			colors: {
				background: "#001122",
				accent: "#33aaee",
				surface: "#0a1f33",
				bold: "#ffffff",
				border: "#1f3a52",
				italic: "#b8d7f0",
				text: "#eef6ff",
				code: "#77ccff",
				textMuted: "#88aacc",
				error: "#ff5566",
				success: "#44dd88",
				warning: "#ffbb44",
			},
		};

		themes.writeTheme("z-ocean", themeFile);
		themes.writeTheme("a-ocean", { ...themeFile, name: "Alpha Ocean" });

		assert.throws(() => themes.writeTheme("../escape", themeFile));
		const list = themes.listThemes();
		assert.deepEqual(
			list.map((t) => t.id),
			["a-ocean", "z-ocean"],
		);
		assert.equal(themes.readTheme("z-ocean")?.builtin, false);
		assert.equal(themes.readTheme("missing"), null);

		themes.deleteTheme("a-ocean");
		assert.equal(themes.readTheme("a-ocean"), null);
		db.close();
	});

	it("persists, sorts, rejects traversal paths, and deletes prompt overrides", () => {
		const db = initTestDb();
		const prompts = createSqlitePromptOverrideStore(db);

		prompts.writeOverride("teacher/20-teaching.md", "Custom teaching");
		prompts.writeOverride("system-prompt.md", "Base override");
		prompts.writeOverride("../evil.md", "Should be ignored");

		assert.deepEqual(prompts.listOverrides(), ["system-prompt.md", "teacher/20-teaching.md"]);
		assert.equal(prompts.readOverride("teacher/20-teaching.md"), "Custom teaching");
		assert.equal(prompts.readOverride("../evil.md"), null);

		prompts.deleteOverride("system-prompt.md");
		assert.deepEqual(prompts.listOverrides(), ["teacher/20-teaching.md"]);
		db.close();
	});
});

describe("sqlite fts5 search", () => {
	it("searches across all 4 tables with bm25/snippets and survives hostile punctuation", () => {
		const db = initTestDb();
		db.prepare(
			"INSERT INTO chats (id, title, kind, created_at, updated_at) VALUES (?, ?, 'teach', ?, ?)",
		).run("c1", "Eigenvalues and eigenvectors", "2026-01-01", "2026-01-01");
		db.prepare(
			"INSERT INTO messages (id, chat_id, seq, role, text_content, payload_json, created_at) VALUES (?, ?, 0, 'assistant', ?, '{}', ?)",
		).run("m1", "c1", "An eigenvalue measures how an eigenvector scales.", "2026-01-01");
		db.prepare(
			"INSERT INTO session_notes (chat_id, content, revision, updated_at) VALUES (?, ?, 1, ?)",
		).run("c1", "Remember: eigenvalue decomposition requires a square matrix.", "2026-01-01");
		db.prepare(
			"INSERT INTO graph_nodes (id, label, summary, payload_json) VALUES (?, ?, ?, '{}')",
		).run("n1", "Eigenvalue", "Scalar lambda satisfying Av = lambda v.");

		const results = searchSqliteFts(db, "eigenvalue");
		const sources = new Set(results.map((r) => r.source));
		assert.deepEqual(sources, new Set(["chat", "message", "session_note", "graph_node"]));
		for (const r of results) {
			assert.ok(r.snippet.includes("<mark>"));
			assert.equal(typeof r.score, "number");
		}

		// Filter by source and chatId.
		const onlyMsgs = searchSqliteFts(db, "eigenvalue", { sources: ["message"], chatId: "c1" });
		assert.equal(onlyMsgs.length, 1);
		assert.equal(onlyMsgs[0]!.id, "m1");
		assert.equal(searchSqliteFts(db, "eigenvalue", { sources: ["message"], chatId: "c_other" }).length, 0);

		// Hostile queries must never throw.
		assert.equal(buildSafeFtsQuery('   "" *** () : NEAR/5  '), "NEAR/5".length > 0 ? '"NEAR/5"' : null);
		for (const hostile of ['', '   ', '"""', 'AND OR NOT', '(foo', 'eigenvalue" * ^ +']) {
			assert.doesNotThrow(() => searchSqliteFts(db, hostile));
		}

		db.close();
	});
});

describe("migrateJsonDataDir", () => {
	it("supports dry-run, migrates fixture data idempotently, preserves auth.json, and indexes FTS5", () => {
		const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-migrate-test-"));
		try {
			fs.mkdirSync(path.join(tmpDir, "chats"), { recursive: true });
			fs.mkdirSync(path.join(tmpDir, "jobs"), { recursive: true });
			fs.mkdirSync(path.join(tmpDir, "notes"), { recursive: true });
			fs.mkdirSync(path.join(tmpDir, "graph"), { recursive: true });
			fs.mkdirSync(path.join(tmpDir, "themes"), { recursive: true });
			fs.mkdirSync(path.join(tmpDir, "prompts", "teacher"), { recursive: true });

			// auth.json must stay untouched.
			fs.writeFileSync(path.join(tmpDir, "auth.json"), JSON.stringify({ OPENAI_API_KEY: "sk-test-keep" }), "utf-8");

			fs.writeFileSync(
				path.join(tmpDir, "chats", "c1.json"),
				JSON.stringify({
					id: "c1",
					title: "Gradient Descent Basics",
					kind: "teach",
					createdAt: "2026-01-01T00:00:00.000Z",
					updatedAt: "2026-01-01T00:10:00.000Z",
					messages: [
						{ id: "m1", role: "user", content: "Explain gradient descent learning rate." },
						{
							id: "m2",
							role: "assistant",
							content: [{ type: "text", text: "Step opposite to the gradient scaled by eta." }],
						},
					],
					imageSnapshots: { s1: { mimeType: "image/png", data: "abc" } },
					usage: [{ turnId: "t1", tokens: 100 }],
					extractions: [{ startedAt: "2026-01-01T00:05:00.000Z" }],
				}),
			);

			fs.writeFileSync(
				path.join(tmpDir, "jobs", "j1.json"),
				JSON.stringify({
					id: "j1",
					chatId: "c1",
					toolCallId: "tc1",
					kind: "research",
					status: "done",
					activity: "finished",
					createdAt: "2026-01-01T00:01:00.000Z",
					updatedAt: "2026-01-01T00:02:00.000Z",
				}),
			);

			fs.writeFileSync(path.join(tmpDir, "notes", "c1.md"), "# Notes\nGradient descent converges when convex.");

			const node1: GraphNode = {
				id: "n1",
				name: "Gradient Descent",
				statement: "Iterative first-order optimization algorithm.",
				aliases: [],
				createdAt: "2026-01-01T00:00:00.000Z",
				provenance: [{ chatId: "c1", messageId: "m1" }],
			};
			const node1Link: GraphNode = {
				...node1,
				aliases: ["Steepest descent"],
				provenance: [{ chatId: "c1", messageId: "m2" }],
			};
			fs.writeFileSync(
				path.join(tmpDir, "graph", "nodes.jsonl"),
				`${JSON.stringify(node1)}\n${JSON.stringify(node1Link)}\n`,
			);
			fs.writeFileSync(
				path.join(tmpDir, "graph", "chains.jsonl"),
				`${JSON.stringify({
					id: "ch1",
					premises: ["n1"],
					conclusion: "n2",
					provenance: [{ chatId: "c1", messageId: "m1" }],
					createdAt: "2026-01-01T00:00:00.000Z",
				})}\n`,
			);
			fs.writeFileSync(
				path.join(tmpDir, "graph", "sessions.jsonl"),
				`${JSON.stringify({ chatId: "c1", foldedAt: "2026-01-01T00:10:00.000Z" })}\n`,
			);
			fs.writeFileSync(
				path.join(tmpDir, "graph", "coverage.jsonl"),
				`${JSON.stringify({ chatId: "c1", fp: "fp1", tokens: 50, foldedAt: "2026-01-01T00:10:00.000Z" })}\n`,
			);
			fs.writeFileSync(
				path.join(tmpDir, "graph", "sources.json"),
				JSON.stringify({ src1: { id: "src1", filePath: "/tmp/a.md", importedAt: "2026-01-01T00:00:00.000Z" } }),
			);
			fs.writeFileSync(
				path.join(tmpDir, "graph", "source-organization.json"),
				JSON.stringify(emptySourceOrganization()),
			);
			fs.writeFileSync(
				path.join(tmpDir, "graph", "positions.json"),
				JSON.stringify({ positions: { n1: { x: 12, y: 34 } }, updatedAt: "2026-01-01T00:10:00.000Z" }),
			);
			fs.writeFileSync(
				path.join(tmpDir, "graph", "render-settings.json"),
				JSON.stringify(DEFAULT_RENDER_SETTINGS),
			);
			fs.writeFileSync(path.join(tmpDir, "settings.json"), JSON.stringify({ version: 1 }));
			fs.writeFileSync(
				path.join(tmpDir, "themes", "solar.json"),
				JSON.stringify({
					name: "Solar",
					mode: "light",
					colors: {
						background: "#fdf6e3",
						accent: "#268bd2",
						surface: "#eee8d5",
						bold: "#073642",
						border: "#93a1a1",
						italic: "#586e75",
						text: "#073642",
						code: "#2aa198",
						textMuted: "#657b83",
						error: "#dc322f",
						success: "#859900",
						warning: "#b58900",
					},
				}),
			);
			fs.writeFileSync(path.join(tmpDir, "prompts", "teacher", "20-teaching.md"), "Custom teacher prompt");

			// 1. Dry-run creates no DB file.
			const dry = migrateJsonDataDir(tmpDir, { dryRun: true });
			assert.equal(dry.dryRun, true);
			assert.equal(dry.counts.chats, 1);
			assert.equal(dry.counts.messages, 2);
			assert.equal(dry.authJsonPresent, true);
			assert.equal(fs.existsSync(path.join(tmpDir, "learnharness.db")), false);

			// 2. First real run.
			const first = migrateJsonDataDir(tmpDir);
			assert.equal(first.counts.chats, 1);
			assert.equal(first.counts.messages, 2);
			assert.equal(first.counts.imageSnapshots, 1);
			assert.equal(first.counts.turnUsage, 1);
			assert.equal(first.counts.extractionUsage, 1);
			assert.equal(first.counts.jobs, 1);
			assert.equal(first.counts.sessionNotes, 1);
			assert.equal(first.counts.graphNodes, 1);
			assert.equal(first.counts.graphChains, 1);
			assert.equal(first.counts.graphCheckpoints, 1);
			assert.equal(first.counts.graphCoverage, 1);
			assert.equal(first.counts.notesSources, 1);
			assert.equal(first.counts.graphPositions, 1);
			assert.equal(first.counts.kvDocuments, 3);
			assert.equal(first.counts.themes, 1);
			assert.equal(first.counts.promptOverrides, 1);

			// 3. Re-run is idempotent (no duplicate rows in ledgers or messages).
			const second = migrateJsonDataDir(tmpDir);
			assert.equal(second.counts.messages, 0);
			assert.equal(second.counts.graphNodes, 0);
			assert.equal(second.counts.graphChains, 0);
			assert.equal(second.counts.graphCheckpoints, 0);
			assert.equal(second.counts.graphCoverage, 0);

			// Verify DB contents & FTS5 search.
			const db = new DatabaseSync(path.join(tmpDir, "learnharness.db"));
			try {
				const graph = createSqliteGraphStore(db);
				assert.equal(graph.readNodes().length, 1);
				assert.deepEqual(graph.readNodes()[0]!.provenance.length, 2);
				assert.equal(graph.readChains().length, 1);
				assert.equal(graph.readCheckpoints().length, 1);
				assert.deepEqual(graph.readPositions(), { n1: { x: 12, y: 34 } });

				const hits = searchSqliteFts(db, "gradient descent");
				assert.ok(hits.some((h) => h.source === "chat"));
				assert.ok(hits.some((h) => h.source === "message"));
				assert.ok(hits.some((h) => h.source === "session_note"));
				assert.ok(hits.some((h) => h.source === "graph_node"));
			} finally {
				db.close();
			}

			// auth.json untouched.
			assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tmpDir, "auth.json"), "utf-8")), {
				OPENAI_API_KEY: "sk-test-keep",
			});
		} finally {
			fs.rmSync(tmpDir, { recursive: true, force: true });
		}
	});
});
