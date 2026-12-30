"use client";

import { cloneElement, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type RefObject } from "react";
import { createPortal } from "react-dom";
import { FolderOpenIcon, PaperclipIcon, TypeIcon, UploadIcon } from "@/components/icons";
import { directoryReferencePath, isFileAccessFolder } from "@/src/core";
import { Hint } from "@/components/ui/hint";
import { INSERT_FILE_PATHS_EVENT } from "@/components/path-input";
import { uploadAttachments } from "@/components/file-path-drop-zone";
import { InteractionLayerOwner, useInteractionLayer, useInteractionLayers, useOptionalInteractionLayers } from "./interaction-layers";
import { INTERACTION_LAYER_Z_BASE } from "./host-dialog";
import { isInteractionScopeEligible } from "./input-focus";

/** Center over the paperclip, but clear the whole visible composer, not just
 * its bottom-aligned button. Clamp horizontally and scroll above the dock. */
export function attachmentPopupPlacement(button: { left: number; right: number }, composer: { top: number }, popupWidth: number, viewport: { width: number; height: number }) {
	const edge = 8;
	const gap = 4;
	const maxWidth = Math.max(0, viewport.width - edge * 2);
	const width = Math.min(popupWidth, maxWidth);
	return {
		left: Math.max(edge, Math.min((button.left + button.right - width) / 2, viewport.width - edge - width)),
		bottom: viewport.height - composer.top + gap,
		maxWidth,
		maxHeight: Math.max(0, Math.min(viewport.height * 0.6, composer.top - gap - edge)),
	};
}

/** Portal notices outside clipping composers with viewport-capped placement. */
function AttachmentPopup({ anchorRef, rootRef, open, close, children }: {
	anchorRef: RefObject<HTMLButtonElement | null>; rootRef: RefObject<HTMLDivElement | null>;
	open: boolean; close(): void; children: ReactElement<{ style?: CSSProperties }>;
}) {
	const controller = useInteractionLayers();
	const owner = controller.ownerOf(anchorRef.current);
	const layer = useInteractionLayer({ kind: "popup", enabled: open, rootRef, anchorRef, ownerId: owner?.id,
		onClose: reason => {
			close();
			if (reason === "escape" && controller.isPopupOrigin(anchorRef.current)) anchorRef.current?.focus();
			return "closed";
		},
	});
	const portal = controller.getPortalContainer(anchorRef.current, owner?.id);
	if (!portal) return null;
	return createPortal(<InteractionLayerOwner.Provider value={open ? layer.id : owner?.id ?? null}>
		{cloneElement(children, { style: { ...children.props.style, zIndex: INTERACTION_LAYER_Z_BASE + (open ? layer.order : owner?.order ?? 0) } })}
	</InteractionLayerOwner.Provider>, portal);
}

const MENU_ITEM =
	"flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50";

/**
 * The attach button: opens a popover with Upload files (uploads to
 * POST /api/attachments, inserting the returned paths at the caret of
 * `editorRef`), Reference folder… (native OS picker via
 * POST /api/attachments/pick-folder, falling back to an inline path input
 * when no picker/display is available), and Type path… (always-available
 * inline folder path). Pasting local paths directly into PathInput
 * continues to work unchanged.
 */
export function AttachFilesButton({ editorRef }: { editorRef: React.RefObject<HTMLDivElement | null> }) {
	const controller = useOptionalInteractionLayers();
	const pickerRef = useRef<HTMLInputElement>(null);
	const buttonRef = useRef<HTMLButtonElement>(null);
	const popupRef = useRef<HTMLDivElement>(null);
	const folderInputRef = useRef<HTMLInputElement>(null);
	const [notice, setNotice] = useState("");
	const [menuOpen, setMenuOpen] = useState(false);
	const [folderMode, setFolderMode] = useState<"menu" | "type">("menu");
	const [folderPath, setFolderPath] = useState("");
	const [folderError, setFolderError] = useState("");
	const [folderNotice, setFolderNotice] = useState("");
	const [pickingFolder, setPickingFolder] = useState(false);
	const [uploading, setUploading] = useState(false);
	const [placement, setPlacement] = useState<ReturnType<typeof attachmentPopupPlacement> | null>(null);
	const popupOpen = menuOpen || notice !== "";
	const closePopup = () => {
		setMenuOpen(false);
		setNotice("");
		setFolderError("");
		setFolderNotice("");
	};
	const insertFolderPath = (raw: string) => {
		const trimmed = raw.trim();
		const candidate = trimmed === "~" ? "~/" : trimmed;
		if (!isFileAccessFolder(candidate)) {
			setFolderError("Enter an absolute folder path (starting with / or ~/).");
			return;
		}
		let path: string;
		try {
			path = directoryReferencePath(candidate);
		} catch {
			setFolderError("Enter an absolute folder path (starting with / or ~/).");
			return;
		}
		const editor = editorRef.current;
		if (editor?.isConnected && editor === editorRef.current) {
			editor.dispatchEvent(new CustomEvent(INSERT_FILE_PATHS_EVENT, { detail: [path] }));
		}
		setFolderPath("");
		closePopup();
	};
	const pickReferenceFolder = async () => {
		if (pickingFolder) return;
		setPickingFolder(true);
		setFolderError("");
		try {
			const res = await fetch("/api/attachments/pick-folder", { method: "POST" });
			const body = (await res.json().catch(() => null)) as { ok?: unknown; cancelled?: unknown; path?: unknown } | null;
			if (res.ok && body?.ok === true && typeof body.path === "string") {
				const editor = editorRef.current;
				if (editor?.isConnected && editor === editorRef.current) {
					editor.dispatchEvent(new CustomEvent(INSERT_FILE_PATHS_EVENT, { detail: [body.path] }));
				}
				closePopup();
				return;
			}
			if (res.ok && body?.cancelled === true) {
				closePopup();
				return;
			}
			setFolderMode("type");
			setFolderNotice("No folder picker available on this system — type the folder path instead.");
		} catch {
			setFolderMode("type");
			setFolderNotice("No folder picker available on this system — type the folder path instead.");
		} finally {
			setPickingFolder(false);
		}
	};
	useLayoutEffect(() => {
		if (!popupOpen) { setPlacement(null); return; }
		const button = buttonRef.current;
		const popup = popupRef.current;
		if (!button || !popup) return;
		const composer = button.closest<HTMLElement>("[data-attachment-composer]") ?? button;
		const place = () => {
			setPlacement(attachmentPopupPlacement(button.getBoundingClientRect(), composer.getBoundingClientRect(),
				popup.getBoundingClientRect().width, { width: window.innerWidth, height: window.innerHeight }));
		};
		place();
		const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
		observer?.observe(composer);
		observer?.observe(popup);
		window.addEventListener("scroll", place, true);
		window.addEventListener("resize", place);
		return () => { observer?.disconnect(); window.removeEventListener("scroll", place, true); window.removeEventListener("resize", place); };
	}, [popupOpen, folderMode]);
	useEffect(() => {
		if (!popupOpen) return;
		const dismissOutside = (event: PointerEvent) => {
			if (isInteractionScopeEligible(popupRef.current, controller) && event.target instanceof Node && !popupRef.current?.contains(event.target) && !buttonRef.current?.contains(event.target)) {
				closePopup();
			}
		};
		document.addEventListener("pointerdown", dismissOutside);
		return () => document.removeEventListener("pointerdown", dismissOutside);
	}, [popupOpen, controller]);
	useEffect(() => {
		if (!popupOpen) return;
		const dismissEscape = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			closePopup();
			buttonRef.current?.focus();
		};
		document.addEventListener("keydown", dismissEscape);
		return () => document.removeEventListener("keydown", dismissEscape);
	}, [popupOpen]);
	useEffect(() => {
		if (menuOpen && folderMode === "type") folderInputRef.current?.focus();
	}, [menuOpen, folderMode]);
	return (
		<div className="relative shrink-0">
			<input
				ref={pickerRef}
				type="file"
				multiple
				hidden
				data-testid="attach-files-input"
				onChange={(e) => {
					const files = Array.from(e.currentTarget.files ?? []);
					e.currentTarget.value = ""; // allow re-picking the same file
					if (files.length === 0) return;
					const editor = editorRef.current;
					setNotice("");
					setMenuOpen(false);
					setUploading(true);
					void (async () => {
						try {
							const paths = await uploadAttachments(files);
							if (paths.length === 0) {
								setNotice("No files could be attached.");
								return;
							}
							if (editor?.isConnected && editor === editorRef.current) {
								editor.dispatchEvent(new CustomEvent(INSERT_FILE_PATHS_EVENT, { detail: paths }));
							}
						} catch (err) {
							setNotice(err instanceof Error ? err.message : "Could not upload the selected files.");
						} finally {
							setUploading(false);
						}
					})();
				}}
			/>
			<Hint label={uploading ? "Uploading files…" : "Attach files"}>
				<button
					ref={buttonRef}
					type="button"
					aria-label="Attach files"
					aria-haspopup="menu"
					aria-expanded={menuOpen}
					aria-busy={uploading || undefined}
					disabled={uploading}
					data-testid="attach-files"
					onClick={() => {
						if (menuOpen) { closePopup(); return; }
						setNotice("");
						setFolderMode("menu");
						setFolderError("");
						setFolderNotice("");
						setMenuOpen(true);
					}}
					className="flex size-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-default disabled:opacity-40"
				>
					<PaperclipIcon className="size-4" />
				</button>
			</Hint>
			{popupOpen && <AttachmentPopup anchorRef={buttonRef} rootRef={popupRef} open={menuOpen} close={closePopup}><div ref={popupRef} role={menuOpen ? "menu" : "status"}
				aria-label={menuOpen ? "Attach files" : undefined}
				data-testid="attachment-popup"
				style={{ position: "fixed", zIndex: 60, ...(placement ?? { left: 0, top: 0, visibility: "hidden" }), overflowY: "auto" }}
				className={menuOpen
					? "w-72 max-w-[calc(100vw-1rem)] rounded-xl border bg-card p-2 text-xs lh-surface-pop"
					: "w-64 rounded-lg border bg-card p-2 text-xs text-muted-foreground lh-surface-pop"}>
				{menuOpen ? (folderMode === "menu" ? (
					<div className="flex flex-col gap-0.5">
						<button
							type="button"
							data-testid="attachment-upload"
							onClick={() => { closePopup(); pickerRef.current?.click(); }}
							className={MENU_ITEM}
						>
							<UploadIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
							<span className="min-w-0 flex-1">
								Upload files
								<span className="block text-muted-foreground">The path enters your message after upload</span>
							</span>
						</button>
						<button
							type="button"
							data-testid="attachment-reference-folder"
							disabled={pickingFolder}
							onClick={() => void pickReferenceFolder()}
							className={MENU_ITEM}
						>
							<FolderOpenIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
							<span className="min-w-0 flex-1">
								Reference folder…
								<span className="block text-muted-foreground">Insert one directory path</span>
							</span>
						</button>
						<button
							type="button"
							data-testid="attachment-type-path"
							onClick={() => { setFolderError(""); setFolderMode("type"); }}
							className={MENU_ITEM}
						>
							<TypeIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
							<span className="min-w-0 flex-1">
								Type path…
								<span className="block text-muted-foreground">Paste an absolute folder path</span>
							</span>
						</button>
						{pickingFolder && <p className="px-2 pt-1 text-muted-foreground">Choosing folder…</p>}
					</div>
				) : (
					<div>
						{folderNotice && <p className="mb-1.5 text-muted-foreground">{folderNotice}</p>}
						<label htmlFor="attachment-folder-path" className="mb-1.5 block text-foreground">Folder path</label>
						<div className="flex items-center gap-1.5">
							<input
								ref={folderInputRef}
								id="attachment-folder-path"
								type="text"
								data-testid="attachment-folder-path-input"
								aria-label="Folder path"
								placeholder="/path/to/folder or ~/folder"
								autoComplete="off"
								spellCheck={false}
								value={folderPath}
								onChange={(e) => { setFolderPath(e.currentTarget.value); if (folderError) setFolderError(""); }}
								onKeyDown={(e) => {
									if (e.key !== "Enter") return;
									e.preventDefault();
									insertFolderPath(e.currentTarget.value);
								}}
								className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
							/>
							<button
								type="button"
								data-testid="attachment-folder-insert"
								onClick={() => insertFolderPath(folderInputRef.current?.value ?? folderPath)}
								className="shrink-0 rounded-md bg-accent px-2.5 py-1.5 text-foreground transition-colors hover:bg-accent hover:text-foreground"
							>
								Insert
							</button>
						</div>
						{folderError && <p role="alert" className="mt-1.5 text-destructive">{folderError}</p>}
						<p className="mt-1.5 text-muted-foreground">The agent reads it subject to Settings → File access.</p>
					</div>
				)) : notice}
			</div></AttachmentPopup>}
		</div>
	);
}
