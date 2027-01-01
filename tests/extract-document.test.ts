/**
 * extract-document (LP-C / P0 #3) — PDF/MD/TXT → persisted Markdown, plus the
 * Practice `pathNodeId` derivation (LP-C / P0 #8) that lives alongside it in
 * this task's verification surface.
 */
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it, before, after } from "node:test";
import { extractDocumentToMarkdown } from "../src/server/extract-document.ts";
import { tinyPdf } from "./helpers/tiny-pdf.ts";
import {
	createMistakeTools,
	getPathNodeIdFromDb,
	PROPOSE_MISTAKE_TOOL,
} from "../src/features/mistakes/tool.ts";
import type { MistakesStore } from "../src/features/mistakes/store.ts";

describe("extractDocumentToMarkdown", () => {
	let dir: string;
	let outDir: string;

	before(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), "lh-extract-"));
		outDir = path.join(dir, "out");
	});

	after(async () => {
		await fs.rm(dir, { recursive: true, force: true });
	});

	it("normalizes a .txt file (BOM stripped, CRLF → LF) into outDir as .md", async () => {
		const src = path.join(dir, "notes.txt");
		await fs.writeFile(src, "\uFEFFfirst line\r\nsecond line\r\n", "utf8");
		const res = await extractDocumentToMarkdown(src, outDir);
		assert.ok(res);
		assert.equal(res.markdownPath, path.join(outDir, "notes.md"));
		assert.equal(res.lineCount, 2);
		assert.equal(await fs.readFile(res.markdownPath, "utf8"), "first line\nsecond line\n");
	});

	it("copies a .md file into outDir", async () => {
		const src = path.join(dir, "readme.md");
		await fs.writeFile(src, "# Title\n\nBody.\n", "utf8");
		const res = await extractDocumentToMarkdown(src, outDir);
		assert.ok(res);
		assert.equal(res.lineCount, 3);
		assert.equal(await fs.readFile(res.markdownPath, "utf8"), "# Title\n\nBody.\n");
	});

	it("extracts a PDF to Markdown with ## Page N headers", async () => {
		const src = path.join(dir, "paper.pdf");
		await fs.writeFile(src, tinyPdf([
			{ runs: [{ text: "Alpha page content", x: 72, y: 700, size: 12 }] },
			{ runs: [{ text: "Beta page content", x: 72, y: 700, size: 12 }] },
		]));
		const res = await extractDocumentToMarkdown(src, outDir);
		assert.ok(res);
		assert.equal(res.markdownPath, path.join(outDir, "paper.md"));
		const md = await fs.readFile(res.markdownPath, "utf8");
		assert.match(md, /## Page 1/);
		assert.match(md, /Alpha page content/);
		assert.match(md, /## Page 2/);
		assert.match(md, /Beta page content/);
		assert.ok(res.lineCount > 0);
	});

	it("returns null for unsupported extensions", async () => {
		const src = path.join(dir, "image.png");
		await fs.writeFile(src, new Uint8Array([137, 80, 78, 71]));
		assert.equal(await extractDocumentToMarkdown(src, outDir), null);
	});
});

describe("POST /api/attachments extraction warnings", () => {
	it("returns extractionWarnings for a corrupt PDF while keeping paths on 200", async () => {
		const { POST } = await import("../src/server/routes/attachments/route.ts");
		const { setActiveProfileDir, resetActiveProfileDir } = await import("../config.ts");
		const root = await fs.mkdtemp(path.join(os.tmpdir(), "lh-attach-warn-"));
		setActiveProfileDir(root);
		try {
			const form = new FormData();
			form.append("files", new File(["not a real pdf"], "corrupt.pdf", { type: "application/pdf" }));
			form.append("files", new File(["hello\n"], "notes.txt", { type: "text/plain" }));
			const res = await POST(new Request("http://localhost/api/attachments?extract=true", { method: "POST", body: form }));
			assert.equal(res.status, 200);
			const body = (await res.json()) as { paths: string[]; extractedPaths: string[]; extractionWarnings: string[] };
			assert.equal(body.paths.length, 2);
			assert.equal(body.extractedPaths.length, 1);
			assert.ok(Array.isArray(body.extractionWarnings));
			assert.equal(body.extractionWarnings.length, 1);
			assert.match(body.extractionWarnings[0] ?? "", /corrupt\.pdf/);
		} finally {
			resetActiveProfileDir();
			await fs.rm(root, { recursive: true, force: true });
		}
	});
});

describe("Practice mistakes pathNodeId (LP-C / P0 #8)", () => {
	it("derives pathNodeId from the learning-path chat link in Practice", async () => {
		let created: { pathNodeId?: unknown } | undefined;
		const store = {
			create: (input: Record<string, unknown>) => {
				created = input;
				return { id: "m-1", ...input };
			},
		} as unknown as MistakesStore;
		const tools = createMistakeTools({
			store,
			chatId: "lp-chat-1",
			kind: "practice",
			getMessages: () => [],
			getPathNodeId: () => "node-lp-1",
		});
		const res = await tools[PROPOSE_MISTAKE_TOOL]!.execute("call-1", {
			concept: "Determinant sign",
			cause: "Mix-up",
			whyHappened: "Swapped rows without flipping the sign.",
			howToAvoid: "Count row swaps before computing.",
		});
		assert.equal(res.isError, undefined);
		assert.equal(created?.pathNodeId, "node-lp-1");
	});

	it("getPathNodeIdFromDb reads learning_path_chats and tolerates a missing table", () => {
		type Db = Parameters<typeof getPathNodeIdFromDb>[0];
		const db = {
			prepare: () => ({
				get: (chatId: unknown) => (chatId === "lp-chat-1" ? { node_id: "node-lp-1" } : undefined),
			}),
		} as unknown as Db;
		assert.equal(getPathNodeIdFromDb(db, "lp-chat-1"), "node-lp-1");
		assert.equal(getPathNodeIdFromDb(db, "other"), null);
		const broken = { prepare: () => { throw new Error("no such table"); } } as unknown as Db;
		assert.equal(getPathNodeIdFromDb(broken, "lp-chat-1"), null);
	});
});
