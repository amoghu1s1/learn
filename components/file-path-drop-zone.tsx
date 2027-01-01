"use client";

import { useEffect, useRef, useState } from "react";
import { FileSymlinkIcon, XIcon } from "@/components/icons";
import { quoteFilePath } from "@/src/core";
import { appendToPrimaryInput } from "@/components/dictation";
import { INSERT_FILE_PATHS_EVENT } from "@/components/path-input";

export const FOLDER_DROP_NOTICE =
	"Folders can't be dropped in the browser — use the paperclip → Reference folder, or paste the folder's absolute path.";

export interface UploadAttachmentsOptions {
	/** Query appended to `/api/attachments`, e.g. `?extract=true&purpose=learning-path`. */
	readonly query?: string;
	/** When extraction ran, return each file's extracted Markdown companion in
	 *  place of the original path (matched by directory + stem, so a failed
	 *  extraction for one file never shifts another file's companion). */
	readonly preferExtracted?: boolean;
	/** Called with server extraction warnings (corrupt PDF/text etc.) when present; existing callers may omit it. */
	readonly onExtractionWarnings?: (warnings: string[]) => void;
}

export async function uploadAttachments(
	files: readonly File[],
	options?: UploadAttachmentsOptions,
): Promise<string[]> {
	const form = new FormData();
	for (const file of files) form.append("files", file);
	const res = await fetch(`/api/attachments${options?.query ?? ""}`, { method: "POST", body: form });
	const body = (await res.json().catch(() => ({}))) as {
		paths?: unknown;
		extractedPaths?: unknown;
		extractionWarnings?: unknown;
		error?: unknown;
	};
	if (!res.ok) {
		throw new Error(typeof body.error === "string" ? body.error : `Could not upload files (${res.status}).`);
	}
	const extractionWarnings = Array.isArray(body.extractionWarnings)
		? body.extractionWarnings.filter((w): w is string => typeof w === "string" && w.length > 0)
		: [];
	if (extractionWarnings.length > 0) {
		if (options?.onExtractionWarnings) options.onExtractionWarnings(extractionWarnings);
		else console.warn(extractionWarnings.join(" "));
	}
	if (!Array.isArray(body.paths) || body.paths.some((p) => typeof p !== "string")) {
		throw new Error("Server returned an invalid attachment response.");
	}
	const paths = body.paths as string[];
	if (!options?.preferExtracted || !Array.isArray(body.extractedPaths)) return paths;
	const extracted = body.extractedPaths.filter((p): p is string => typeof p === "string");
	const stemOf = (p: string) => p.slice(p.lastIndexOf("/") + 1).replace(/\.[^.]*$/, "");
	const dirOf = (p: string) => p.slice(0, p.lastIndexOf("/") + 1);
	return paths.map((p) => extracted.find((e) => dirOf(e) === dirOf(p) && stemOf(e) === stemOf(p)) ?? p);
}

/** The content area only: the sidebar is deliberately outside this zone.
 * Dropped files are uploaded to <DATA_DIR>/attachments and their returned
 * local paths enter drafts as quoted chips. Pasting local paths directly
 * into a PathInput continues to work in-place. */
export function FilePathDropZone({ children, className, onContentRoot }: {
	children: React.ReactNode;
	className?: string;
	onContentRoot?: (element: HTMLElement | null) => void;
}) {
	const root = useRef<HTMLElement>(null);
	useEffect(() => {
		onContentRoot?.(root.current);
		return () => { onContentRoot?.(null); };
	}, [onContentRoot]);
	const depth = useRef(0);
	const [dragging, setDragging] = useState(false);
	const [notice, setNotice] = useState("");
	const hasFiles = (event: React.DragEvent) => Array.from(event.dataTransfer.types).includes("Files");
	const clearDrag = () => { depth.current = 0; setDragging(false); };
	useEffect(() => {
		// The sidebar remains a non-target, but dropping a file there must not
		// navigate the app away. No indicator or attachment is produced there.
		const preventOutsideNavigation = (event: DragEvent) => {
			if (Array.from(event.dataTransfer?.types ?? []).includes("Files")
				&& event.target instanceof Node && !root.current?.contains(event.target)) event.preventDefault();
		};
		window.addEventListener("dragover", preventOutsideNavigation);
		window.addEventListener("drop", preventOutsideNavigation);
		return () => {
			window.removeEventListener("dragover", preventOutsideNavigation);
			window.removeEventListener("drop", preventOutsideNavigation);
		};
	}, []);
	return (
		<main
			ref={root}
			className={className}
			data-testid="file-path-drop-zone"
			onDragEnter={(event) => {
				if (!hasFiles(event)) return;
				event.preventDefault();
				depth.current++;
				setDragging(true);
				setNotice("");
			}}
			onDragOver={(event) => {
				if (!hasFiles(event)) return;
				event.preventDefault();
				event.dataTransfer.dropEffect = "copy";
			}}
			onDragLeave={(event) => {
				if (!hasFiles(event)) return;
				depth.current = Math.max(0, depth.current - 1);
				if (depth.current === 0) setDragging(false);
			}}
			onDragEnd={clearDrag}
			onDrop={(event) => {
				if (!hasFiles(event)) return;
				event.preventDefault();
				event.stopPropagation();
				clearDrag();
				const droppedDirectory = Array.from(event.dataTransfer.items ?? []).some((item) => {
					try {
						return item.webkitGetAsEntry?.()?.isDirectory === true;
					} catch {
						return false;
					}
				});
				const files = Array.from(event.dataTransfer.files);
				if (files.length === 0) {
					setNotice(droppedDirectory ? FOLDER_DROP_NOTICE : "No files were dropped.");
					return;
				}
				const zone = event.currentTarget;
				const focused = document.activeElement?.closest<HTMLElement>("[data-file-path-input]");
				const target = focused && zone.contains(focused) ? focused : null;
				void (async () => {
					try {
						let extractionWarning = "";
						const paths = await uploadAttachments(files, {
							onExtractionWarnings: (warnings) => {
								extractionWarning = warnings.join(" ");
							},
						});
						if (paths.length === 0) {
							setNotice("No files could be attached.");
							return;
						}
						if (target && target.isConnected) {
							target.dispatchEvent(new CustomEvent(INSERT_FILE_PATHS_EVENT, { detail: paths }));
						} else if (!appendToPrimaryInput(paths.map(quoteFilePath).join(" "))) {
							setNotice("Open a chat to attach files.");
							return;
						}
						setNotice(extractionWarning || (droppedDirectory ? FOLDER_DROP_NOTICE : ""));
					} catch (err) {
						setNotice(err instanceof Error ? err.message : "Could not upload the dropped files.");
					}
				})();
			}}
		>
			{children}
			{dragging && (
				<div data-testid="file-path-drop-indicator" className="pointer-events-none absolute inset-2 z-50 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-background/85 p-6 text-center backdrop-blur-sm">
					<div className="flex max-w-md flex-col items-center gap-3">
						<FileSymlinkIcon className="size-8 text-primary" aria-hidden />
						<span className="font-ui text-sm">Drop to attach files</span>
					</div>
				</div>
			)}
			{notice && <div role="status" className="absolute bottom-2 left-1/2 z-50 flex max-w-[90%] -translate-x-1/2 items-center gap-2 rounded-md border bg-card px-3 py-2 font-ui text-xs shadow-sm">
				<span>{notice}</span>
				<button type="button" aria-label="Dismiss attachment notice" onClick={() => setNotice("")} className="shrink-0 rounded-sm p-1 hover:bg-accent"><XIcon className="size-3" aria-hidden /></button>
			</div>}
		</main>
	);
}
