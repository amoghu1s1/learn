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
	const paths: string[] = [];
	try {
		for (const file of files) {
			const dir = path.join(/* turbopackIgnore: true */ attachmentsRoot, nanoid(10));
			const target = path.join(/* turbopackIgnore: true */ dir, sanitizeFilename(file.name));
			await fs.mkdir(/* turbopackIgnore: true */ dir, { recursive: true });
			const bytes = new Uint8Array(await file.arrayBuffer());
			await fs.writeFile(/* turbopackIgnore: true */ target, bytes);
			paths.push(target);
		}
		return Response.json({ paths });
	} catch {
		return Response.json({ error: "Could not save the uploaded files." }, { status: 500 });
	}
}
