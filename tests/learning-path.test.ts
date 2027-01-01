import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";

import { applySchema } from "../src/store/sqlite/schema.ts";
import {
	createLearningPathRoutes,
	createLearningPathTools,
	createSqliteLearningPathStore,
} from "../src/features/learning-path/index.ts";
import { importLegacyFeatures } from "../scripts/import-legacy-features.ts";
import { formatAnchor, stripMarkdownForPreview, summarizeRungs } from "../src/features/learning-path/ui/path-ui-helpers.ts";
import { formatSourceAnchor } from "../src/features/learning-path/framework.ts";

function setupDb(): DatabaseSync {
	const db = new DatabaseSync(":memory:");
	db.exec("PRAGMA foreign_keys = ON");
	applySchema(db);
	return db;
}

function insertChat(db: DatabaseSync, id: string, title: string, kind: "teach" | "practice" | "architect"): void {
	const now = "2026-01-01T00:00:00.000Z";
	db.prepare(
		"INSERT INTO chats (id, title, kind, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
	).run(id, title, kind, now, now);
}

describe("learning-path v5 vertical slice", () => {
	it("enforces v5 schema CRUD, FTS5 sync triggers, and pivot accept/dismiss", () => {
		const db = setupDb();
		try {
			const store = createSqliteLearningPathStore(db);
			const created = store.createPath({
				id: "lp_calc",
				title: "Calculus Foundations",
				goal: "Understand derivatives and integrals from first principles.",
				sourceSpine: [{ title: "Spivak Calculus", kind: "textbook" }],
				nodes: [
					{
						id: "n_hol",
						moduleIdx: 0,
						nodeIdx: 0,
						type: "holistic",
						title: "Map of Analysis",
						goal: "See how limits feed derivatives and integrals.",
						anchor: "Spivak Ch. 1–5",
					},
					{
						id: "n_lim",
						moduleIdx: 0,
						nodeIdx: 1,
						type: "concept",
						title: "Epsilon-Delta Limits",
						goal: "Quantify closeness precisely.",
						anchor: "Spivak Ch. 5",
						preRead: "Skim geometric motivation.",
						interleaveIds: ["n_hol"],
					},
				],
			});

			assert.equal(created.nodes.length, 2);
			assert.equal(store.listPaths()[0]?.nodeCount, 2);

			// FTS5 search finds inserted node
			const hits = store.searchNodes("Epsilon-Delta");
			assert.equal(hits.length, 1);
			assert.equal(hits[0]?.nodeId, "n_lim");

			// Updating node syncs FTS5
			store.updateNode("n_lim", { title: "Formal Limit Definition", status: "in_progress" });
			assert.equal(store.searchNodes("Epsilon-Delta").length, 0);
			assert.equal(store.searchNodes("Formal Limit")[0]?.nodeId, "n_lim");

			// Propose & accept pivot with proposed node
			const pivot = store.createPivot({
				pathId: "lp_calc",
				nodeId: "n_lim",
				pivotType: "bridge",
				diagnosis: "Absolute value inequality manipulation gap.",
				proposedNode: {
					moduleIdx: 0,
					type: "bridge",
					title: "Triangle Inequality Drill",
					goal: "Manipulate |x - a| bounds cleanly.",
				},
			});
			const accepted = store.resolvePivot("lp_calc", pivot.id, "accepted", true);
			assert.ok(accepted);
			assert.equal(accepted.pivot.status, "accepted");
			assert.equal(accepted.insertedNode?.title, "Triangle Inequality Drill");
			assert.equal(store.getPath("lp_calc")?.nodes.length, 3);

			// Dismiss pivot does not insert node
			const pivot2 = store.createPivot({
				pathId: "lp_calc",
				nodeId: "n_lim",
				pivotType: "contrast",
				diagnosis: "Optional contrast suggestion.",
				proposedNode: {
					type: "contrast",
					title: "Limit vs Continuity",
				},
			});
			const dismissed = store.resolvePivot("lp_calc", pivot2.id, "dismissed", true);
			assert.equal(dismissed?.pivot.status, "dismissed");
			assert.equal(dismissed?.insertedNode, null);
			assert.equal(store.getPath("lp_calc")?.nodes.length, 3);

			// Invalid node type is rejected by SQLite CHECK
			assert.throws(() => {
				db.prepare(
					"INSERT INTO learning_path_nodes (id, path_id, type, title, updated_at) VALUES ('bad', 'lp_calc', 'invalid_type', 'Bad', '2026-01-01T00:00:00.000Z')",
				).run();
			});
		} finally {
			db.close();
		}
	});

	it("scopes chatTools strictly: architect vs linked child vs unlinked chat (0 tools)", () => {
		const db = setupDb();
		try {
			const store = createSqliteLearningPathStore(db);
			insertChat(db, "arch-1", "Architect", "architect");
			insertChat(db, "teach-linked", "Linked Teach", "teach");
			insertChat(db, "teach-unlinked", "Unlinked Teach", "teach");

			store.createPath({
				id: "lp_1",
				title: "Linear Algebra",
				architectChatId: "arch-1",
				nodes: [{ id: "n_vec", type: "concept", title: "Vector Spaces" }],
			});
			store.linkChat("teach-linked", "lp_1", "n_vec");

			const archTools = createLearningPathTools({ store, chatId: "arch-1", kind: "architect" });
			assert.deepEqual(
				Object.keys(archTools).sort(),
				["create_learning_path", "get_learning_path", "get_path_health", "list_path_readings", "list_path_sources", "propose_pivot", "read_path_source_chunk", "read_reading_chunk", "update_learning_path"],
			);

			const linkedTools = createLearningPathTools({ store, chatId: "teach-linked", kind: "teach" });
			assert.deepEqual(
				Object.keys(linkedTools).sort(),
				["get_node_brief", "learning_path_log_error", "propose_pivot", "save_path_artifact", "set_node_status"],
			);

			const unlinkedTools = createLearningPathTools({ store, chatId: "teach-unlinked", kind: "teach" });
			assert.deepEqual(Object.keys(unlinkedTools), []);
		} finally {
			db.close();
		}
	});

	it("joins Practice v2 ledger, Mistakes, Readings, and Pivots in getNodeCommandCenter and getPathHealth", () => {
		const db = setupDb();
		try {
			const store = createSqliteLearningPathStore(db);
			store.createPath({
				id: "lp_p2",
				title: "Probability",
				nodes: [{ id: "n_bayes", type: "concept", title: "Bayes Rule" }],
			});

			insertChat(db, "prac-1", "Bayes Practice", "practice");
			store.linkChat("prac-1", "lp_p2", "n_bayes");

			// Seed a Practice v2 problem + conclude message so foldPracticeLedger() produces R3 solid + attempt
			const assistantMsg = {
				id: "m1",
				role: "assistant",
				content: [
					{
						type: "toolCall",
						id: "call_prob_1",
						name: "problem",
						arguments: {
							statement: "Compute P(D|+) given prevalence 1%.",
							mode: "composition",
							topic: "Bayes",
							targets: ["t_bayes"],
						},
					},
				],
			};
			const problemResult = {
				id: "m2",
				role: "toolResult",
				toolCallId: "call_prob_1",
				toolName: "problem",
				isError: false,
				content: [{ type: "text", text: "ok" }],
				details: { statement: "Compute P(D|+) given prevalence 1%." },
			};
			const concludeCall = {
				id: "m3",
				role: "assistant",
				content: [
					{
						type: "toolCall",
						id: "call_conc_1",
						name: "conclude",
						arguments: {
							problemCallId: "call_prob_1",
							outcome: "solved",
							rung: "R3",
							targets: ["t_bayes"],
						},
					},
				],
			};
			const concludeResult = {
				id: "m4",
				role: "toolResult",
				toolCallId: "call_conc_1",
				toolName: "conclude",
				isError: false,
				content: [{ type: "text", text: "ok" }],
				details: { outcome: "solved", rung: "R3", targets: ["t_bayes"] },
			};
			const insertMsg = db.prepare(
				"INSERT INTO messages (id, chat_id, seq, branch_id, role, text_content, payload_json, created_at) VALUES (?, 'prac-1', ?, 'main', ?, '', ?, '2026-01-01T00:00:00.000Z')",
			);
			[assistantMsg, problemResult, concludeCall, concludeResult].forEach((msg, idx) => {
				insertMsg.run(msg.id, idx, msg.role, JSON.stringify(msg));
			});

			// Seed an unresolved mistake linked to n_bayes
			db.prepare(
				`INSERT INTO mistakes (
					id, status, source_kind, path_node_id, subject, concept, cause, why_happened, how_to_avoid, created_at, updated_at
				) VALUES ('mst_1', 'saved', 'practice', 'n_bayes', 'Math', 'Base rate neglect', 'Mix-up', 'Ignored prior', 'Multiply by prior first', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
			).run();

			// Seed a reading linked to n_bayes
			db.prepare(
				`INSERT INTO readings (
					id, kind, title, status, path_node_id, snapshot_json, content_md, created_at, updated_at
				) VALUES ('rd_1', 'primer', 'Bayes Primer', 'ready', 'n_bayes', '{}', '# Primer', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
			).run();

			store.createPivot({
				pathId: "lp_p2",
				nodeId: "n_bayes",
				pivotType: "contrast",
				diagnosis: "Confuses P(A|B) and P(B|A).",
			});
			store.saveArtifact("lp_p2", "n_bayes", {
				kind: "derivation_trace",
				title: "Bayes Derivation",
				contentMd: "P(A|B) = P(B|A)P(A)/P(B)",
			});

			const cc = store.getNodeCommandCenter("n_bayes");
			assert.ok(cc);
			assert.equal(cc.linkedChats.length, 1);
			assert.equal(cc.practiceSummaries.length, 1);
			assert.equal(cc.practiceSummaries[0]?.attemptCount, 1);
			assert.equal(cc.unresolvedMistakes.length, 1);
			assert.equal(cc.unresolvedMistakes[0]?.concept, "Base rate neglect");
			assert.equal(cc.readings.length, 1);
			assert.equal(cc.readings[0]?.title, "Bayes Primer");
			assert.equal(cc.pendingPivots.length, 1);
			assert.equal(cc.artifacts.length, 1);

			const health = store.getPathHealth("lp_p2");
			assert.ok(health);
			assert.equal(health.totalNodes, 1);
			assert.equal(health.totalPracticeAttempts, 1);
			assert.equal(health.mistakesByCause["Mix-up"], 1);
			assert.equal(health.mistakesByNode[0]?.nodeId, "n_bayes");
		} finally {
			db.close();
		}
	});

	it("exposes HTTP routes for command center, start-chat, and chat-link lookup", async () => {
		const db = setupDb();
		try {
			const store = createSqliteLearningPathStore(db);
			const app = createLearningPathRoutes({
				getStore: () => store,
				createLinkedChat: ({ kind, title }) => {
					const id = `c_${kind}_1`;
					insertChat(db, id, title, kind);
					return { id, title };
				},
			});

			const createRes = await app.request("/", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					id: "lp_http",
					title: "OS Internals",
					nodes: [{ id: "n_vm", type: "concept", title: "Virtual Memory" }],
				}),
			});
			assert.equal(createRes.status, 201);

			const startRes = await app.request("/lp_http/nodes/n_vm/start-chat", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ kind: "teach" }),
			});
			assert.equal(startRes.status, 201);

			const linkRes = await app.request("/chat-link/c_teach_1");
			assert.equal(linkRes.status, 200);
			const linkJson = (await linkRes.json()) as { link: { node: { id: string; status: string } } };
			assert.equal(linkJson.link.node.id, "n_vm");
			assert.equal(linkJson.link.node.status, "in_progress");
		} finally {
			db.close();
		}
	});

	it("attaches/detaches an existing reading and exports a clean Path Study Sheet", async () => {
		const db = setupDb();
		try {
			const store = createSqliteLearningPathStore(db);
			const app = createLearningPathRoutes({
				getStore: () => store,
				checkPathAccess: (candidate) => ({
					refId: candidate,
					readable: false,
					restricted: true,
					grantFolder: "/allowed-parent",
				}),
			});
			store.createPath({
				id: "lp_sheet",
				title: "Operating Systems",
				goal: "Master virtual memory from first principles.",
				sourceSpine: [
					{ title: "OSTEP", kind: "file", refId: "/books/ostep.pdf", author: "Remzi Arpaci-Dusseau" },
				],
				nodes: [{ id: "n_vm2", moduleIdx: 0, type: "concept", title: "Paging", goal: "Translate addresses." }],
			});
			db.prepare(
				`INSERT INTO readings (id, kind, title, status, path_node_id, snapshot_json, content_md, created_at, updated_at)
				 VALUES ('rd_free', 'overview', 'Paging Overview', 'ready', NULL, '{}', '# Paging', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
			).run();
			db.prepare(
				`INSERT INTO mistakes (id, status, source_kind, path_node_id, subject, concept, cause, why_happened, how_to_avoid, created_at, updated_at)
				 VALUES ('mst_sheet', 'saved', 'practice', 'n_vm2', 'OS', 'TLB flush timing', 'Mix-up', 'Forgot ASID flush', 'Flush on context switch', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
			).run();

			// Attach existing reading -> visible in command center
			const attachRes = await app.request("/lp_sheet/nodes/n_vm2/readings", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ readingId: "rd_free" }),
			});
			assert.equal(attachRes.status, 201);
			assert.equal(store.getNodeCommandCenter("n_vm2")?.readings[0]?.title, "Paging Overview");

			// Unknown reading / unknown node are 404s
			assert.equal(
				(await app.request("/lp_sheet/nodes/n_vm2/readings", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ readingId: "rd_missing" }),
				})).status,
				404,
			);
			assert.equal(
				(await app.request("/lp_sheet/nodes/n_nope/readings", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ readingId: "rd_free" }),
				})).status,
				404,
			);

			// Study Sheet export carries title, goal, spine spine ref, module, node, reading, mistake
			const exportRes = await app.request("/lp_sheet/export");
			assert.equal(exportRes.status, 200);
			assert.match(exportRes.headers.get("content-disposition") ?? "", /study-sheet\.md/);
			const md = await exportRes.text();
			assert.match(md, /# Operating Systems/);
			assert.match(md, /Master virtual memory/);
			assert.match(md, /OSTEP/);
			assert.match(md, /\/books\/ostep\.pdf/);
			assert.match(md, /## Module 1/);
			assert.match(md, /Paging/);
			assert.match(md, /Paging Overview/);
			assert.match(md, /TLB flush timing/);

			// Access-check surfaces the injected policy result per linked path
			const accessRes = await app.request("/lp_sheet/access-check");
			assert.equal(accessRes.status, 200);
			assert.deepEqual(await accessRes.json(), {
				restricted: true,
				checks: [{ refId: "/books/ostep.pdf", readable: false, restricted: true, grantFolder: "/allowed-parent" }],
			});

			// Detach -> path_node_id NULL, gone from command center; second detach 404s
			const detachRes = await app.request("/lp_sheet/nodes/n_vm2/readings/rd_free", { method: "DELETE" });
			assert.equal(detachRes.status, 200);
			assert.equal(store.getNodeCommandCenter("n_vm2")?.readings.length, 0);
			assert.equal(
				(db.prepare("SELECT path_node_id FROM readings WHERE id = 'rd_free'").get() as { path_node_id: string | null })
					.path_node_id,
				null,
			);
			assert.equal(
				(await app.request("/lp_sheet/nodes/n_vm2/readings/rd_free", { method: "DELETE" })).status,
				404,
			);
		} finally {
			db.close();
		}
	});

	it("checkPathAccess mirrors guardSourcePath under a restricted policy", async () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-access-check-"));
		try {
			const allowed = path.join(root, "allowed");
			const outside = path.join(root, "outside");
			fs.mkdirSync(allowed);
			fs.mkdirSync(outside);
			const insideFile = path.join(allowed, "notes.md");
			const outsideFile = path.join(outside, "notes.md");
			fs.writeFileSync(insideFile, "x");
			fs.writeFileSync(outsideFile, "x");
			const { checkPathAccess } = await import("../src/server/file-access.ts");
			assert.deepEqual(checkPathAccess(insideFile, { restricted: true, folders: [allowed] }), {
				refId: insideFile,
				readable: true,
				restricted: true,
				grantFolder: null,
			});
			assert.deepEqual(checkPathAccess(outsideFile, { restricted: true, folders: [allowed] }), {
				refId: outsideFile,
				readable: false,
				restricted: true,
				grantFolder: outside,
			});
			assert.equal(checkPathAccess(outsideFile, { restricted: false, folders: [] }).readable, true);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it("imports legacy Mistracker & Learning Path JSON with --dry-run and full idempotency", () => {
		const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-legacy-import-"));
		const db = setupDb();
		try {
			fs.writeFileSync(
				path.join(tmpDir, "subjects.json"),
				JSON.stringify([{ name: "Physics", icon: "atom", color: "#3b82f6" }]),
			);
			fs.writeFileSync(
				path.join(tmpDir, "mistakes.json"),
				JSON.stringify([
					{
						subject: "Physics",
						concept: "Sign of work",
						cause: "Mix-up",
						whyHappened: "Flipped force direction.",
						howToAvoid: "Check angle between F and ds.",
					},
				]),
			);
			fs.writeFileSync(
				path.join(tmpDir, "paths.json"),
				JSON.stringify([
					{
						id: "legacy_lp_1",
						title: "Classical Mechanics",
						goal: "Master Lagrangian mechanics",
						sourceSpine: [{ title: "Taylor Classical Mechanics", kind: "textbook" }],
						modules: [
							{
								nodes: [
									{
										id: "legacy_n_1",
										type: "holistic",
										title: "Energy vs Force Viewpoints",
										goal: "Compare Newtonian and Lagrangian views.",
										sourceAnchor: { reference: "Taylor", chapter: "Ch. 7" },
										pivotSuggestions: [
											{
												id: "legacy_pv_1",
												proposalType: "bridge",
												rationale: "Review partial derivatives.",
												status: "pending",
											},
										],
									},
								],
							},
						],
					},
				]),
			);
			fs.writeFileSync(
				path.join(tmpDir, "artifacts.json"),
				JSON.stringify([
					{
						id: "legacy_ar_1",
						pathId: "legacy_lp_1",
						nodeId: "legacy_n_1",
						kind: "relational_map",
						title: "Newtonian vs Lagrangian Map",
						contentMd: "F=ma -> L=T-V",
					},
				]),
			);

			// Dry run: counts seen/inserted, writes 0 rows
			const dry = importLegacyFeatures({ sourceDir: tmpDir, db, dryRun: true });
			assert.equal(dry.dryRun, true);
			assert.equal(dry.mistakes.inserted, 1);
			assert.equal(dry.paths.inserted, 1);
			assert.equal((db.prepare("SELECT COUNT(*) AS c FROM mistakes").get() as { c: number }).c, 0);
			assert.equal((db.prepare("SELECT COUNT(*) AS c FROM learning_paths").get() as { c: number }).c, 0);

			// First real run inserts everything
			const run1 = importLegacyFeatures({ sourceDir: tmpDir, db, dryRun: false });
			assert.equal(run1.subjects.inserted, 1);
			assert.equal(run1.mistakes.inserted, 1);
			assert.equal(run1.paths.inserted, 1);
			assert.equal(run1.nodes.inserted, 1);
			assert.equal(run1.pivots.inserted, 1);
			assert.equal(run1.artifacts.inserted, 1);

			// Second real run is completely idempotent (0 inserted, all skipped)
			const run2 = importLegacyFeatures({ sourceDir: tmpDir, db, dryRun: false });
			assert.equal(run2.subjects.inserted, 0);
			assert.equal(run2.subjects.skipped, 1);
			assert.equal(run2.mistakes.inserted, 0);
			assert.equal(run2.mistakes.skipped, 1);
			assert.equal(run2.paths.inserted, 0);
			assert.equal(run2.paths.skipped, 1);
			assert.equal(run2.nodes.inserted, 0);
			assert.equal(run2.nodes.skipped, 1);
			assert.equal(run2.pivots.inserted, 0);
			assert.equal(run2.pivots.skipped, 1);
			assert.equal(run2.artifacts.inserted, 0);
			assert.equal(run2.artifacts.skipped, 1);
		} finally {
			db.close();
			fs.rmSync(tmpDir, { recursive: true, force: true });
		}
	});
	it("LP-A: start-chat prefills Teach/Practice title + clean opener, persists modules_json, forces unstarted + default interleaves", async () => {
		const db = setupDb();
		try {
			const store = createSqliteLearningPathStore(db);
			const app = createLearningPathRoutes({
				getStore: () => store,
				createLinkedChat: ({ kind, title }) => { const id = `c2_${kind}`; insertChat(db, id, title, kind); return { id, title }; },
			});
			store.createPath({
				id: "lp_mod", title: "Analysis", goal: "Limits deeply",
				modules: [{ idx: 0, title: "Limits & Continuity", goal: "Epsilon-delta fluency" }],
				sourceSpine: [{ title: "Spivak", refId: "/x/" + "a".repeat(200) + ".md" }],
				nodes: [
					{ id: "m_hol", moduleIdx: 0, nodeIdx: 0, type: "holistic", title: "Map", status: "consolidated" },
					{ id: "m_lim", moduleIdx: 0, nodeIdx: 1, type: "concept", title: "Limits" },
					{ id: "m_con", moduleIdx: 0, nodeIdx: 2, type: "concept", title: "Continuity", interleaveIds: ["m_hol", "m_hol", "unknown_x", "m_con"] },
				],
			});
			const raw = db.prepare("SELECT modules_json FROM learning_paths WHERE id='lp_mod'").get() as { modules_json: string };
			assert.match(raw.modules_json, /Limits & Continuity/);
			assert.equal(store.getPath("lp_mod")?.modules?.[0]?.title, "Limits & Continuity");
			assert.equal(store.getPath("lp_mod")?.modules?.[0]?.goal, "Epsilon-delta fluency");
			assert.equal(store.getNode("m_hol")?.status, "unstarted");
			assert.deepEqual(store.getNode("m_lim")?.interleaveIds, ["m_hol"]);
			assert.deepEqual(store.getNode("m_con")?.interleaveIds, ["m_hol"]);

			const res = await app.request("/lp_mod/nodes/m_lim/start-chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "practice" }) });
			assert.equal(res.status, 201);
			const body = await res.json() as { chat: { title: string }; openingPrompt: string };
			assert.equal(body.chat.title, "Practice: Limits");
			assert.equal(body.openingPrompt, 'Start practice session for "Limits".');
			assert.equal(store.getNode("m_lim")?.status, "in_progress");
		} finally { db.close(); }
	});

	it("LP-A: pivot pending-guard, synthesized node after anchor, inserted_node_id persisted; deletePath nullifies mistakes/readings", async () => {
		const db = setupDb();
		try {
			const store = createSqliteLearningPathStore(db);
			store.createPath({ id: "lp_pv", title: "P", nodes: [
				{ id: "pv_a", moduleIdx: 0, nodeIdx: 0, type: "concept", title: "A" },
				{ id: "pv_b", moduleIdx: 0, nodeIdx: 1, type: "concept", title: "B" },
			]});
			const pivot = store.createPivot({ pathId: "lp_pv", nodeId: "pv_a", pivotType: "bridge", diagnosis: "Missing absolute-value basics" });
			const accepted = store.resolvePivot("lp_pv", pivot.id, "accepted", true);
			assert.ok(accepted?.insertedNode);
			assert.match(accepted!.insertedNode!.title, /absolute-value/);
			assert.equal(accepted!.insertedNode!.moduleIdx, 0);
			assert.equal(accepted!.insertedNode!.nodeIdx, 1);
			assert.equal(store.getNode("pv_b")?.nodeIdx, 2);
			const row = db.prepare("SELECT inserted_node_id, status FROM learning_path_pivots WHERE id=?").get(pivot.id) as { inserted_node_id: string; status: string };
			assert.equal(row.inserted_node_id, accepted!.insertedNode!.id);
			assert.equal(store.getPath("lp_pv")?.pivots[0]?.insertedNodeId, accepted!.insertedNode!.id);
			assert.throws(() => store.resolvePivot("lp_pv", pivot.id, "accepted", true), /already been accepted/);
			// route surfaces 409
			const app = createLearningPathRoutes({ getStore: () => store });
			const r409 = await app.request(`/lp_pv/pivots/${pivot.id}/resolve`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision: "accepted" }) });
			assert.equal(r409.status, 409);

			// delete cascade nullify
			db.prepare(`INSERT INTO mistakes (id,status,source_kind,path_node_id,subject,concept,cause,why_happened,how_to_avoid,created_at,updated_at) VALUES ('mst_del','saved','practice','pv_a','S','C','Mix-up','W','H','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')`).run();
			db.prepare(`INSERT INTO readings (id,kind,title,status,path_node_id,snapshot_json,content_md,created_at,updated_at) VALUES ('rd_del','primer','R','ready','pv_a','{}','','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')`).run();
			assert.equal(store.deletePath("lp_pv"), true);
			assert.equal((db.prepare("SELECT path_node_id FROM mistakes WHERE id='mst_del'").get() as {path_node_id:string|null}).path_node_id, null);
			assert.equal((db.prepare("SELECT path_node_id FROM readings WHERE id='rd_del'").get() as {path_node_id:string|null}).path_node_id, null);
		} finally { db.close(); }
	});

	it("LP-A: link-existing validation 409, reading steal 409/force, artifact delete, nested export-json + MD module titles", async () => {
		const db = setupDb();
		try {
			const store = createSqliteLearningPathStore(db);
			const app = createLearningPathRoutes({ getStore: () => store });
			store.createPath({ id: "lp_link", title: "LinkPath", modules: [{ idx: 0, title: "Real Module Title", goal: "Mod goal" }], nodes: [
				{ id: "ln_1", moduleIdx: 0, type: "concept", title: "One" },
				{ id: "ln_2", moduleIdx: 0, type: "concept", title: "Two" },
			]});
			insertChat(db, "chat_teach", "T", "teach");
			insertChat(db, "chat_other", "O", "teach");
			store.linkChat("chat_teach", "lp_link", "ln_1");
			// steal -> 409
			let r = await app.request("/lp_link/nodes/ln_2/chats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chatId: "chat_teach", kind: "teach" }) });
			assert.equal(r.status, 409);
			// kind mismatch -> 400
			r = await app.request("/lp_link/nodes/ln_2/chats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chatId: "chat_other", kind: "practice" }) });
			assert.equal(r.status, 400);
			// missing chat -> 404
			r = await app.request("/lp_link/nodes/ln_2/chats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chatId: "nope", kind: "teach" }) });
			assert.equal(r.status, 404);
			// ok
			r = await app.request("/lp_link/nodes/ln_2/chats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chatId: "chat_other", kind: "teach" }) });
			assert.equal(r.status, 201);

			// readings steal guard
			db.prepare(`INSERT INTO readings (id,kind,title,status,path_node_id,snapshot_json,content_md,created_at,updated_at) VALUES ('rd_ln','primer','RD','ready','ln_1','{}','hi','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')`).run();
			r = await app.request("/lp_link/nodes/ln_2/readings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ readingId: "rd_ln" }) });
			assert.equal(r.status, 409);
			r = await app.request("/lp_link/nodes/ln_2/readings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ readingId: "rd_ln", force: true }) });
			assert.equal(r.status, 201);

			// artifact delete
			const art = store.saveArtifact("lp_link", "ln_1", { kind: "retrieval_cue", title: "Cue", contentMd: "x" });
			assert.ok(art);
			r = await app.request(`/lp_link/artifacts/${art!.id}`, { method: "DELETE" });
			assert.equal(r.status, 200);
			assert.equal(store.getPath("lp_link")?.artifacts.length, 0);
			r = await app.request(`/lp_link/artifacts/${art!.id}`, { method: "DELETE" });
			assert.equal(r.status, 404);

			// export-json nested
			const ej = await app.request("/lp_link/export-json");
			assert.equal(ej.status, 200);
			const ejBody = await ej.json() as { modules: Array<{title:string; nodes: unknown[]}>; sourceSpine: unknown[] };
			assert.equal(ejBody.modules[0]?.title, "Real Module Title");
			assert.equal(ejBody.modules[0]?.nodes.length, 2);
			// MD export real titles
			const mdRes = await app.request("/lp_link/export");
			assert.equal(mdRes.status, 200);
			const md = await mdRes.text();
			assert.match(md, /## Module 1: Real Module Title/);
			assert.match(md, /Mod goal/);
		} finally { db.close(); }
	});

	it("LP-A: architect get_learning_path + source/reading chunk tools, duplicate-create guard, unknown-node update, child log_error + watchpoints", async () => {
		const db = setupDb();
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-lpa-"));
		try {
			const store = createSqliteLearningPathStore(db);
			insertChat(db, "arch_lp", "Arch", "architect");
			insertChat(db, "child_lp", "Child", "teach");
			const srcFile = path.join(tmp, "notes.md");
			fs.writeFileSync(srcFile, "line1\nline2\nline3\nline4\n");
			store.createPath({
				id: "lp_tools", title: "ToolsPath", goal: "G", architectChatId: "arch_lp",
				sourceSpine: [{ title: "Notes", refId: srcFile }],
				modules: [{ idx: 0, title: "Foundations" }],
				nodes: [
					{ id: "t_a", moduleIdx: 0, nodeIdx: 0, type: "holistic", title: "A" },
					{ id: "t_b", moduleIdx: 0, nodeIdx: 1, type: "concept", title: "B", anchor: "Notes Ch.1" },
				],
			});
			store.linkChat("child_lp", "lp_tools", "t_b");
			db.prepare(`INSERT INTO readings (id,kind,title,status,path_node_id,snapshot_json,content_md,created_at,updated_at) VALUES ('rd_tools','primer','Tools Primer','ready','t_b','{}','r1\nr2\nr3','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')`).run();
			db.prepare(`INSERT INTO mistakes (id,status,source_kind,path_node_id,subject,concept,cause,why_happened,how_to_avoid,created_at,updated_at) VALUES ('mst_up','saved','teach','t_a','S','Upstream concept','Mix-up','why up','avoid up','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')`).run();

			const archTools = createLearningPathTools({ store, chatId: "arch_lp", kind: "architect" });
			const exec = async (name: string, args: unknown) => {
				const tool = archTools[name] as unknown as { execute: (id: string, args: unknown) => Promise<{ details: unknown; content: Array<{text:string}>; isError?: boolean }> };
				return tool.execute("call1", args);
			};
			let out = await exec("get_learning_path", {});
			let details = out.details as { path: { modules: Array<{title:string; nodes: Array<{id:string}>}>; nodes: unknown[] } };
			assert.equal(details.path.modules[0]?.title, "Foundations");
			assert.equal(details.path.modules[0]?.nodes[0]?.id, "t_a");

			out = await exec("list_path_sources", {});
			assert.match(JSON.stringify(out.details), /notes\.md/);
			out = await exec("read_path_source_chunk", { refId: srcFile, offsetLines: 1, limitLines: 2 });
			details = out.details as never;
			assert.match((details as unknown as {text:string}).text, /line2/);
			assert.match((details as unknown as {text:string}).text, /line3/);
			assert.doesNotMatch((details as unknown as {text:string}).text, /line1/);

			out = await exec("list_path_readings", {});
			assert.match(JSON.stringify(out.details), /Tools Primer/);
			out = await exec("read_reading_chunk", { readingId: "rd_tools", offsetLines: 1, limitLines: 1 });
			assert.match((out.details as {text:string}).text, /r2/);

			// duplicate create guard
			out = await exec("create_learning_path", { title: "Dup", goal: "g", nodes: [{ type: "concept", title: "X" }] });
			assert.equal(out.isError, true);
			assert.match(JSON.stringify(out.details), /update_learning_path/);

			// unknown node update rejected
			out = await exec("update_learning_path", { pathId: "lp_tools", updateNodes: [{ id: "no_such", patch: { title: "Z" } }] });
			assert.equal(out.isError, true);

			// child log error + watchpoints upstream
			const childTools = createLearningPathTools({ store, chatId: "child_lp", kind: "teach" });
			const logTool = childTools["learning_path_log_error"] as unknown as { execute: (id: string, args: unknown) => Promise<{details: unknown}> };
			assert.ok(logTool);
			const logged = await logTool.execute("c1", { concept: "Sign error", cause: "Mix-up", whyHappened: "flipped", howToAvoid: "check sign first" });
			assert.match(JSON.stringify(logged.details), /Sign error/);
			const wps = store.collectWatchpoints("t_b", 8);
			assert.ok(wps.some((w) => w.concept === "Upstream concept"));
			assert.ok(wps.some((w) => w.concept === "Sign error"));
			assert.ok(wps.find((w) => w.concept === "Sign error")?.howToAvoid.includes("sign"));
		} finally { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
	});

	it("access-check strips backticks from refs and MD export emits source spine once", async () => {
		const db = setupDb();
		try {
			const store = createSqliteLearningPathStore(db);
			const app = createLearningPathRoutes({
				getStore: () => store,
				checkPathAccess: (candidate) => ({ refId: candidate, readable: false, restricted: true, grantFolder: "/allowed" }),
			});
			store.createPath({
				id: "lp_bt", title: "Backtick Path", goal: "G",
				sourceSpine: [{ title: "OSTEP", kind: "file", refId: "`/books/ostep.pdf`", author: "Remzi" }],
				nodes: [{ id: "bt_n", moduleIdx: 0, type: "concept", title: "Paging" }],
			});
			const accessRes = await app.request("/lp_bt/access-check");
			assert.equal(accessRes.status, 200);
			const accessBody = (await accessRes.json()) as { restricted: boolean; checks: Array<{ refId: string }> };
			assert.equal(accessBody.restricted, true);
			assert.equal(accessBody.checks.length, 1);
			assert.equal(accessBody.checks[0]?.refId, "/books/ostep.pdf");

			const exportRes = await app.request("/lp_bt/export");
			assert.equal(exportRes.status, 200);
			const md = await exportRes.text();
			const spineLines = md.split("\n").filter((l) => l.includes("OSTEP"));
			assert.equal(spineLines.length, 1, `expected one spine line, got: ${spineLines.join(" | ")}`);
			assert.equal(md.split("/books/ostep.pdf").length - 1, 1);
		} finally { db.close(); }
	});

	it("Practice mastery repro: per-conclude rungs + explicit statusDistribution (2 solid · 1 shaky · 0 missed)", () => {
		const db = setupDb();
		try {
			const store = createSqliteLearningPathStore(db);
			store.createPath({
				id: "lp_repro",
				title: "Repro",
				nodes: [{ id: "n_repro", type: "concept", title: "Repro Node" }],
			});
			insertChat(db, "prac-repro", "Repro Practice", "practice");
			store.linkChat("prac-repro", "lp_repro", "n_repro");
			const seq: Array<{ topic: string; tool: string; outcome: string; rung: string | null }> = [
				{ topic: "Errors", tool: "problem", outcome: "solved", rung: "R1" },
				{ topic: "Errors", tool: "problem", outcome: "solvedWithHints", rung: "R2" },
				{ topic: "Quadratics", tool: "problem", outcome: "solved", rung: null },
				{ topic: "Quadratics", tool: "problem", outcome: "solved", rung: null },
				{ topic: "Rings", tool: "coding_question", outcome: "solved", rung: null },
			];
			const msgs: Array<{ id: string; role: string; payload: unknown }> = [];
			seq.forEach((s, i) => {
				const pid = `rp${i}`;
				const cid = `rc${i}`;
				const push = (role: string, payload: Record<string, unknown>) => {
					const id = `rm${msgs.length}`;
					msgs.push({ id, role, payload: { id, ...payload } });
				};
				push("assistant", { role: "assistant", content: [{ type: "toolCall", id: pid, name: s.tool, arguments: { statement: `Q${i}`, topic: s.topic, mode: "recall", modelSolution: "S" } }] });
				push("toolResult", { role: "toolResult", toolCallId: pid, toolName: s.tool, isError: false, content: [{ type: "text", text: "ok" }] });
				push("assistant", { role: "assistant", content: [{ type: "toolCall", id: cid, name: "conclude", arguments: { outcome: s.outcome, rung: s.rung, verdict: "v", retest: false } }] });
				push("toolResult", { role: "toolResult", toolCallId: cid, toolName: "conclude", isError: false, content: [{ type: "text", text: "ok" }] });
			});
			const insertMsg = db.prepare(
				"INSERT INTO messages (id, chat_id, seq, branch_id, role, text_content, payload_json, created_at) VALUES (?, 'prac-repro', ?, 'main', ?, '', ?, '2026-01-01T00:00:00.000Z')",
			);
			msgs.forEach((m, idx) => insertMsg.run(m.id, idx, m.role, JSON.stringify(m.payload)));
			const summary = store.getNodeCommandCenter("n_repro")?.practiceSummaries[0];
			assert.ok(summary);
			assert.equal(summary.attemptCount, 5);
			assert.equal(summary.targetCount, 3);
			assert.deepEqual(summary.rungDistribution, { R0: 3, R1: 1, R2: 1 });
			assert.deepEqual(summary.statusDistribution, { solid: 2, shaky: 1, missed: 0 });
			const r = summarizeRungs(summary);
			assert.deepEqual({ solid: r.solid, shaky: r.shaky, missed: r.missed }, { solid: 2, shaky: 1, missed: 0 });
			const fallback = summarizeRungs({ rungDistribution: { R2: 1 }, resolvedTargetCount: 2, missCount: 0, targetCount: 3 });
			assert.deepEqual({ solid: fallback.solid, shaky: fallback.shaky, missed: fallback.missed }, { solid: 2, shaky: 1, missed: 0 });
		} finally { db.close(); }
	});

	it("Fix-B: mixed target+topic practice unions, excludes untested graph picks, missCount=statusDistribution.missed", () => {
		const db = setupDb();
		try {
			const store = createSqliteLearningPathStore(db);
			store.createPath({ id: "lp_mix", title: "Mix", nodes: [{ id: "n_mix", type: "concept", title: "Mix Node" }] });
			insertChat(db, "prac-mix", "Mix Practice", "practice");
			store.linkChat("prac-mix", "lp_mix", "n_mix");
			const msgs: unknown[] = [
				{ id: "mx0", role: "custom", customType: "graph-context", details: { propositions: [{ id: "t_graph", name: "Graph Pick" }] } },
			];
			const pose = (i: number, args: Record<string, unknown>, outcome: string) => {
				msgs.push(
					{ id: `mxp${i}`, role: "assistant", content: [{ type: "toolCall", id: `mp${i}`, name: "problem", arguments: args }] },
					{ id: `mxr${i}`, role: "toolResult", toolCallId: `mp${i}`, toolName: "problem", isError: false, content: [{ type: "text", text: "ok" }] },
					{ id: `mxc${i}`, role: "assistant", content: [{ type: "toolCall", id: `mc${i}`, name: "conclude", arguments: { outcome, rung: null, verdict: "v", retest: false } }] },
					{ id: `mxcr${i}`, role: "toolResult", toolCallId: `mc${i}`, toolName: "conclude", isError: false, content: [{ type: "text", text: "ok" }] },
				);
			};
			pose(1, { statement: "Q1", targets: ["t_miss"], mode: "recall" }, "surrendered");
			pose(2, { statement: "Q2", targets: ["t_miss"], mode: "recall" }, "movedOn");
			pose(3, { statement: "Q3", topic: "Quadratics", mode: "recall" }, "solved");
			const insertMsg = db.prepare("INSERT INTO messages (id, chat_id, seq, branch_id, role, text_content, payload_json, created_at) VALUES (?, 'prac-mix', ?, 'main', ?, '', ?, '2026-01-01T00:00:00.000Z')");
			msgs.forEach((m, idx) => { const p = m as { id: string; role: string }; insertMsg.run(p.id, idx, p.role, JSON.stringify(m)); });
			const summary = store.getNodeCommandCenter("n_mix")?.practiceSummaries[0];
			assert.ok(summary);
			assert.deepEqual(summary.statusDistribution, { solid: 1, shaky: 0, missed: 1 });
			assert.equal(summary.targetCount, 2);
			assert.equal(summary.missCount, 1);
			assert.equal(summary.resolvedTargetCount, 1);
		} finally { db.close(); }
	});

	it("Fix-B: chatId-only mistakes count as watchpoints everywhere; moduleCount=distinct node modules; failed readings excluded", () => {
		const db = setupDb();
		try {
			const store = createSqliteLearningPathStore(db);
			store.createPath({ id: "lp_fixb", title: "FixB", modules: [{ idx: 0, title: "M0" }, { idx: 1, title: "M1 empty" }, { idx: 2, title: "M2 empty" }], nodes: [
				{ id: "fb_1", moduleIdx: 0, nodeIdx: 0, type: "concept", title: "One" },
				{ id: "fb_2", moduleIdx: 0, nodeIdx: 1, type: "concept", title: "Two" },
			]});
			assert.equal(store.getPath("lp_fixb")?.moduleCount, 1);
			assert.equal(store.listPaths().find((p) => p.id === "lp_fixb")?.moduleCount, 1);
			assert.equal(store.getPathHealth("lp_fixb")?.moduleCount, 1);
			insertChat(db, "fb_chat", "Linked", "teach");
			store.linkChat("fb_chat", "lp_fixb", "fb_1");
			db.prepare(`INSERT INTO mistakes (id,status,source_kind,chat_id,path_node_id,subject,concept,cause,why_happened,how_to_avoid,created_at,updated_at) VALUES ('mst_fb','pending','teach','fb_chat',NULL,'S','Chat-only concept','Mix-up','why','avoid','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')`).run();
			assert.equal(store.getNode("fb_1")?.unresolvedMistakeCount, 1);
			assert.ok(store.collectWatchpoints("fb_1", 8).some((w) => w.concept === "Chat-only concept"));
			assert.equal(store.getNodeCommandCenter("fb_1")?.unresolvedMistakes.length, 1);
			assert.equal(store.getPathHealth("lp_fixb")?.mistakesByCause["Mix-up"], 1);
			assert.equal(store.getPathHealth("lp_fixb")?.mistakesByNode[0]?.nodeId, "fb_1");
			assert.equal(store.listPaths().find((p) => p.id === "lp_fixb")?.watchpointCount, 1);
			assert.equal(store.getPath("lp_fixb")?.watchpointCount, 1);
			db.prepare(`INSERT INTO readings (id,kind,title,status,path_node_id,snapshot_json,content_md,created_at,updated_at) VALUES ('rd_fb_failed','primer','Failed','failed','fb_1','{}','','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')`).run();
			db.prepare(`INSERT INTO readings (id,kind,title,status,path_node_id,snapshot_json,content_md,created_at,updated_at) VALUES ('rd_fb_ready','primer','Ready','ready','fb_1','{}','','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')`).run();
			assert.deepEqual(store.getNodeCommandCenter("fb_1")?.readings.map((r) => r.id), ["rd_fb_ready"]);
		} finally { db.close(); }
	});

	it("Fix-B: link-chat rejects architect without kind + transitions unstarted; HTTP meta-artifact 400", async () => {
		const db = setupDb();
		try {
			const store = createSqliteLearningPathStore(db);
			const app = createLearningPathRoutes({ getStore: () => store });
			store.createPath({ id: "lp_fb2", title: "FB2", nodes: [{ id: "fb_n", type: "concept", title: "Node" }] });
			insertChat(db, "fb_arch", "Arch", "architect");
			insertChat(db, "fb_teach", "Teach", "teach");
			let r = await app.request("/lp_fb2/nodes/fb_n/chats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chatId: "fb_arch" }) });
			assert.equal(r.status, 400);
			r = await app.request("/lp_fb2/nodes/fb_n/chats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chatId: "fb_teach" }) });
			assert.equal(r.status, 201);
			assert.equal(store.getNode("fb_n")?.status, "in_progress");
			r = await app.request("/lp_fb2/nodes/fb_n/artifacts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "note", title: "Bad", contentMd: "Saved something after doing it." }) });
			assert.equal(r.status, 400);
			r = await app.request("/lp_fb2/nodes/fb_n/artifacts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "note", title: "Good", contentMd: "# Real\n\n- point" }) });
			assert.equal(r.status, 201);
		} finally { db.close(); }
	});

	it("Fix-B: anchors never fall back to raw JSON; preview strip removes md/svg/links/math; read_reading_chunk strips frontmatter; brief count uncapped", async () => {
		assert.equal(formatAnchor('{"unknown":1}'), "");
		assert.equal(formatAnchor("[1,2]"), "");
		assert.equal(formatAnchor("Spivak Ch. 5"), "Spivak Ch. 5");
		assert.equal(formatSourceAnchor('{"unknown":1}'), "");
		assert.equal(formatSourceAnchor("[1,2]"), "");
		assert.equal(formatSourceAnchor("Spivak Ch. 5"), "Spivak Ch. 5");
		const cleaned = stripMarkdownForPreview('# Head $x+1$ <svg><circle/></svg> [link](http://e) **bold**');
		assert.ok(!cleaned.includes("#")); assert.ok(!cleaned.includes("$")); assert.ok(!cleaned.includes("svg")); assert.ok(!cleaned.includes("http")); assert.match(cleaned, /x\+1/);
		const db = setupDb();
		try {
			const store = createSqliteLearningPathStore(db);
			insertChat(db, "fb_arch2", "Arch", "architect");
			insertChat(db, "fb_child", "Child", "teach");
			store.createPath({ id: "lp_fb3", title: "FB3", architectChatId: "fb_arch2", nodes: [{ id: "fb3_n", type: "concept", title: "N" }] });
			store.linkChat("fb_child", "lp_fb3", "fb3_n");
			db.prepare(`INSERT INTO readings (id,kind,title,status,path_node_id,snapshot_json,content_md,created_at,updated_at) VALUES ('rd_fm','primer','FM','ready','fb3_n','{}',?, '2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')`).run("---\nid: secret-id\nkind: session_artifact\n---\n# Title\n\nBody line\n");
			for (let i = 0; i < 10; i++) db.prepare(`INSERT INTO mistakes (id,status,source_kind,path_node_id,subject,concept,cause,why_happened,how_to_avoid,created_at,updated_at) VALUES (?,?,?,?,'S',?,'Mix-up','w','h','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')`).run(`mst_fb3_${i}`, "pending", "teach", "fb3_n", `Concept ${i}`);
			const archTools = createLearningPathTools({ store, chatId: "fb_arch2", kind: "architect" });
			const readTool = archTools["read_reading_chunk"] as unknown as { execute: (id: string, a: unknown) => Promise<{ details: { text: string } }> };
			const chunk = await readTool.execute("c", { readingId: "rd_fm" });
			assert.doesNotMatch(chunk.details.text, /session_artifact|secret-id/);
			assert.match(chunk.details.text, /Body line/);
			const childTools = createLearningPathTools({ store, chatId: "fb_child", kind: "teach" });
			const briefTool = childTools["get_node_brief"] as unknown as { execute: (id: string, a: unknown) => Promise<{ details: { unresolvedMistakeCount: number; watchpoints: unknown[] } }> };
			const brief = await briefTool.execute("c", {});
			assert.equal(brief.details.watchpoints.length, 8);
			assert.equal(brief.details.unresolvedMistakeCount, 10);
		} finally { db.close(); }
	});

	it("removeNodeIds deletes nodes, prunes interleaveIds, re-indexes nodeIdx, and cleans linked rows without FK errors", async () => {
		const db = setupDb();
		try {
			const store = createSqliteLearningPathStore(db);
			insertChat(db, "arch_rm", "Arch", "architect");
			insertChat(db, "teach_rm", "Teach", "teach");
			store.createPath({
				id: "lp_rm", title: "RM", architectChatId: "arch_rm",
				nodes: [
					{ id: "rm_a", moduleIdx: 0, nodeIdx: 0, type: "holistic", title: "A" },
					{ id: "rm_b", moduleIdx: 0, nodeIdx: 1, type: "concept", title: "B" },
					{ id: "rm_c", moduleIdx: 0, nodeIdx: 2, type: "concept", title: "C", interleaveIds: ["rm_b", "rm_a"] },
					{ id: "rm_d", moduleIdx: 1, nodeIdx: 0, type: "concept", title: "D", interleaveIds: ["rm_b"] },
				],
			});
			// Linked dependents on the node being removed.
			store.linkChat("teach_rm", "lp_rm", "rm_b");
			db.prepare(`INSERT INTO readings (id,kind,title,status,path_node_id,snapshot_json,content_md,created_at,updated_at) VALUES ('rd_rm','primer','R','ready','rm_b','{}','','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')`).run();
			db.prepare(`INSERT INTO mistakes (id,status,source_kind,path_node_id,subject,concept,cause,why_happened,how_to_avoid,created_at,updated_at) VALUES ('mst_rm','saved','teach','rm_b','S','C','Mix-up','W','H','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')`).run();
			const pivot = store.createPivot({ pathId: "lp_rm", nodeId: "rm_b", pivotType: "bridge", diagnosis: "gap" });
			store.saveArtifact("lp_rm", "rm_b", { kind: "note", title: "Art", contentMd: "body" });

			const archTools = createLearningPathTools({ store, chatId: "arch_rm", kind: "architect" });
			const tool = archTools["update_learning_path"] as unknown as { execute: (id: string, a: unknown) => Promise<{ details: unknown; isError?: boolean }> };
			const out = await tool.execute("c1", { pathId: "lp_rm", removeNodeIds: ["rm_b"] });
			assert.notEqual(out.isError, true);
			assert.equal((out.details as { removedCount: number }).removedCount, 1);

			assert.equal(store.getNode("rm_b"), null);
			const detail = store.getPath("lp_rm");
			assert.ok(detail);
			assert.deepEqual(detail.nodes.map((n) => n.id), ["rm_a", "rm_c", "rm_d"]);
			assert.deepEqual(detail.nodes.map((n) => n.nodeIdx), [0, 1, 0]);
			assert.deepEqual(store.getNode("rm_c")?.interleaveIds, ["rm_a"]);
			assert.deepEqual(store.getNode("rm_d")?.interleaveIds, []);
			// Dependents cleaned without FK errors.
			assert.equal((db.prepare("SELECT path_node_id FROM readings WHERE id='rd_rm'").get() as { path_node_id: string | null }).path_node_id, null);
			assert.equal((db.prepare("SELECT path_node_id FROM mistakes WHERE id='mst_rm'").get() as { path_node_id: string | null }).path_node_id, null);
			assert.equal(store.getChatLink("teach_rm"), null);
			assert.equal(detail.chatLinks.length, 0);
			assert.equal(detail.artifacts.length, 0);
			assert.equal(detail.pivots.find((p) => p.id === pivot.id)?.nodeId, null);
		} finally { db.close(); }
	});

	it("removeNodeIds with unknown id returns error cleanly and deletes nothing", async () => {
		const db = setupDb();
		try {
			const store = createSqliteLearningPathStore(db);
			insertChat(db, "arch_rm2", "Arch", "architect");
			store.createPath({
				id: "lp_rm2", title: "RM2", architectChatId: "arch_rm2",
				nodes: [
					{ id: "rm2_a", moduleIdx: 0, nodeIdx: 0, type: "concept", title: "A" },
					{ id: "rm2_b", moduleIdx: 0, nodeIdx: 1, type: "concept", title: "B" },
				],
			});
			const archTools = createLearningPathTools({ store, chatId: "arch_rm2", kind: "architect" });
			const tool = archTools["update_learning_path"] as unknown as { execute: (id: string, a: unknown) => Promise<{ details: unknown; isError?: boolean }> };
			const out = await tool.execute("c1", { pathId: "lp_rm2", removeNodeIds: ["rm2_a", "no_such_node"] });
			assert.equal(out.isError, true);
			assert.match(JSON.stringify(out.details), /no_such_node/);
			assert.deepEqual(store.getPath("lp_rm2")?.nodes.map((n) => n.id), ["rm2_a", "rm2_b"]);
			// Store-level validation also rejects unknown ids.
			assert.throws(() => store.updatePath("lp_rm2", { removeNodeIds: ["no_such_node"] }), /Unknown node id/);
			assert.deepEqual(store.getPath("lp_rm2")?.nodes.map((n) => n.id), ["rm2_a", "rm2_b"]);
		} finally { db.close(); }
	});

});
