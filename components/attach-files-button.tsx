"use client";

import { cloneElement, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type RefObject } from "react";
import { createPortal } from "react-dom";
import { PaperclipIcon } from "@/components/icons";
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

/**
 * The attach button: opens the file picker, uploads selected files to
 * POST /api/attachments (<DATA_DIR>/attachments/<id>/<filename>), and inserts
 * the returned local filesystem paths at the caret of `editorRef`.
 * Pasting local paths directly into PathInput continues to work unchanged.
 */
export function AttachFilesButton({ editorRef }: { editorRef: React.RefObject<HTMLDivElement | null> }) {
	const controller = useOptionalInteractionLayers();
	const pickerRef = useRef<HTMLInputElement>(null);
	const buttonRef = useRef<HTMLButtonElement>(null);
	const popupRef = useRef<HTMLDivElement>(null);
	const [notice, setNotice] = useState("");
	const [uploading, setUploading] = useState(false);
	const [placement, setPlacement] = useState<ReturnType<typeof attachmentPopupPlacement> | null>(null);
	useLayoutEffect(() => {
		if (!notice) { setPlacement(null); return; }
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
	}, [notice]);
	useEffect(() => {
		if (!notice) return;
		const dismissOutside = (event: PointerEvent) => {
			if (isInteractionScopeEligible(popupRef.current, controller) && event.target instanceof Node && !popupRef.current?.contains(event.target) && !buttonRef.current?.contains(event.target)) {
				setNotice("");
			}
		};
		document.addEventListener("pointerdown", dismissOutside);
		return () => document.removeEventListener("pointerdown", dismissOutside);
	}, [notice, controller]);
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
					aria-busy={uploading || undefined}
					disabled={uploading}
					data-testid="attach-files"
					onClick={() => { setNotice(""); pickerRef.current?.click(); }}
					className="flex size-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-default disabled:opacity-40"
				>
					<PaperclipIcon className="size-4" />
				</button>
			</Hint>
			{notice && <AttachmentPopup anchorRef={buttonRef} rootRef={popupRef} open={false} close={() => setNotice("")}><div ref={popupRef} role="status"
				data-testid="attachment-popup"
				style={{ position: "fixed", zIndex: 60, ...(placement ?? { left: 0, top: 0, visibility: "hidden" }), overflowY: "auto" }}
				className="w-64 rounded-lg border bg-card p-2 text-xs text-muted-foreground lh-surface-pop">
				{notice}
			</div></AttachmentPopup>}
		</div>
	);
}
