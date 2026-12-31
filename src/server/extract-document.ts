/**
 * Document → persisted Markdown extraction for uploads (LP-C / P0 #3).
 *
 * `extractDocumentToMarkdown(filePath, outDir)` writes a `.md` companion into
 * `outDir` and returns `{ markdownPath, lineCount }`, or `null` for
 * unsupported types / unreadable PDFs. Text formats (.md/.markdown/.txt) are
 * copied with UTF-8 normalization (BOM stripped, CRLF → LF). PDFs prefer
 * `pdftotext` (via `execFile`, never a shell) when installed — its form-feed
 * page breaks become `## Page N` headers — and fall back to the in-repo
 * pdfjs-dist converter (`documentToMarkdown`) when it is not.
 */
import { execFile } from "node:child_process";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface ExtractedDocument {
	markdownPath: string;
	lineCount: number;
}

const TEXT_EXTS = new Set([".md", ".markdown", ".txt"]);

function countLines(text: string): number {
	if (!text) return 0;
	const lines = text.split("\n").length;
	return text.endsWith("\n") ? lines - 1 : lines;
}

function markdownPathFor(filePath: string, outDir: string): string {
	const stem = path.parse(filePath).name || "document";
	const safeStem = stem.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, "_").trim() || "document";
	return path.join(outDir, `${safeStem}.md`);
}

function normalizeText(raw: string): string {
	return raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}

/** Pages split on pdftotext's form feeds; trailing empty segments (after the
 *  final page break) are dropped, interior empty pages keep their number. */
function pdftotextToMarkdown(raw: string): string {
	const pages = raw.split("\f");
	while (pages.length > 1 && pages[pages.length - 1]!.trim() === "") pages.pop();
	return pages
		.map((page, i) => {
			const body = page.replace(/^\n+/, "").trimEnd();
			return body ? `## Page ${i + 1}\n\n${body}\n` : `## Page ${i + 1}\n`;
		})
		.join("\n");
}

async function pdfToMarkdownViaPdftotext(filePath: string): Promise<string | null> {
	try {
		const { stdout } = await execFileAsync("pdftotext", ["-layout", filePath, "-"], {
			maxBuffer: 64 * 1024 * 1024,
			encoding: "utf8",
		});
		return pdftotextToMarkdown(stdout);
	} catch {
		return null; // not installed (ENOENT) or failed — caller falls back
	}
}

async function pdfToMarkdownViaPdfjs(filePath: string): Promise<string | null> {
	try {
		const [{ getDocument }, { documentToMarkdown }] = await Promise.all([
			import("pdfjs-dist/legacy/build/pdf.mjs"),
			import("../agent/subagents/pdf-markdown.ts"),
		]);
		const data = new Uint8Array(await readFile(filePath));
		const task = getDocument({ data, verbosity: 0 });
		try {
			const pages = await documentToMarkdown(await task.promise);
			return pages
				.map((p) => (p.kind === "text" ? `## Page ${p.number}\n\n${p.markdown}\n` : `## Page ${p.number}\n`))
				.join("\n");
		} finally {
			await task.destroy();
		}
	} catch {
		return null;
	}
}

export async function extractDocumentToMarkdown(
	filePath: string,
	outDir: string,
): Promise<ExtractedDocument | null> {
	const ext = path.extname(filePath).toLowerCase();
	if (!TEXT_EXTS.has(ext) && ext !== ".pdf") return null;

	await mkdir(outDir, { recursive: true });
	const markdownPath = markdownPathFor(filePath, outDir);

	let markdown: string | null;
	if (ext === ".pdf") {
		markdown = (await pdfToMarkdownViaPdftotext(filePath)) ?? (await pdfToMarkdownViaPdfjs(filePath));
		if (markdown === null) return null;
	} else {
		markdown = normalizeText(await readFile(filePath, "utf8"));
	}

	await writeFile(markdownPath, markdown, "utf8");
	return { markdownPath, lineCount: countLines(markdown) };
}
