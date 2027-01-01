/**
 * POST /api/attachments — hybrid local file attachment upload (replaces
 * Electron's getPathForFile / chooseAttachmentFolder bridge).
 *
 * Accepts multipart/form-data (field "files"), bounded by readBoundedFormData
 * (50 MB max total), writes each file under <DATA_DIR>/attachments/<id>/<name>,
 * and returns JSON { paths: string[] } with absolute local filesystem paths
 * that read / show_image / pdf / visual tools can open directly.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { nanoid } from "nanoid";
import { getActiveAttachmentsDir } from "../../../../config.ts";
import { FormBodyLimitError, readBoundedFormData } from "../../../../lib/bounded-form-data.ts";
import { extractDocumentToMarkdown } from "../../../server/extract-document.ts";


const MAX_ATTACHMENT_BODY_BYTES = 50 * 1024 * 1024;
const MAX_FILENAME_LENGTH = 200;

function sanitizeFilename(name: string): string {
	const base = path.basename(name.replace(/\\/g, "/"));
	const cleaned = base
		.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, "")
		.replace(/[<>:"/\\|?*]/g, "_")
		.trim();
	if (!cleaned || cleaned === "." || cleaned === "..") return "file";
	if (cleaned.length <= MAX_FILENAME_LENGTH) return cleaned;
	const ext = path.extname(cleaned);
	if (ext.length > 0 && ext.length < 40) {
		return `${cleaned.slice(0, MAX_FILENAME_LENGTH - ext.length)}${ext}`;
	}
	return cleaned.slice(0, MAX_FILENAME_LENGTH);
}

export async function POST(request: Request) {
	let form: FormData;
	try {
		form = await readBoundedFormData(request, MAX_ATTACHMENT_BODY_BYTES, request.signal);
	} catch (err) {
		const oversized = err instanceof FormBodyLimitError;
		return Response.json(
			{
				error: oversized
					? "Attachments exceed the 50 MB upload limit."
					: "Could not read the uploaded files.",
			},
			{ status: oversized ? 413 : 400 },
		);
	}

	const files = form.getAll("files").filter((entry): entry is File => entry instanceof File);
	if (files.length === 0) {
		return Response.json({ error: "No files uploaded." }, { status: 400 });
	}

	const attachmentsRoot = path.resolve(/* turbopackIgnore: true */ getActiveAttachmentsDir());
	// Extraction (LP-C / P0 #3): `?extract=true`, or a learning-path upload
	// (`purpose=learning-path` in query or form) of PDF/MD/TXT, also persists
	// a Markdown companion per file. `extractedPaths` is absent otherwise, so
	// existing callers see exactly `{ paths }` as before.
	const url = new URL(request.url);
	const purpose = url.searchParams.get("purpose") ?? form.get("purpose");
	const queryExtract = url.searchParams.get("extract");
	const wantExtract =
		queryExtract === "true" || queryExtract === "1" ||
		(purpose === "learning-path" &&
			files.some((f) => /\.(pdf|md|markdown|txt)$/i.test(f.name)));
	const paths: string[] = [];
	const extractedPaths: string[] = [];
	const extractionWarnings: string[] = [];
	try {
		for (const file of files) {
			const dir = path.join(/* turbopackIgnore: true */ attachmentsRoot, nanoid(10));
			const target = path.join(/* turbopackIgnore: true */ dir, sanitizeFilename(file.name));
			await fs.mkdir(/* turbopackIgnore: true */ dir, { recursive: true });
			const bytes = new Uint8Array(await file.arrayBuffer());
			await fs.writeFile(/* turbopackIgnore: true */ target, bytes);
			paths.push(target);
			if (wantExtract) {
				const extractable = /\.(pdf|md|markdown|txt)$/i.test(file.name);
				try {
					const extracted = await extractDocumentToMarkdown(target, dir);
					if (extracted) {
						extractedPaths.push(extracted.markdownPath);
					} else if (extractable) {
						extractionWarnings.push(`Could not extract text from ${sanitizeFilename(file.name)}.`);
					}
				} catch (err) {
					// Extraction is best-effort: the upload itself already succeeded.
					if (extractable) {
						const detail = err instanceof Error && err.message ? ` (${err.message})` : "";
						extractionWarnings.push(`Could not extract text from ${sanitizeFilename(file.name)}${detail}`);
					}
				}
			}
		}
		return Response.json(wantExtract ? { paths, extractedPaths, extractionWarnings } : { paths });
	} catch {
		return Response.json({ error: "Could not save the uploaded files." }, { status: 500 });
	}
}
