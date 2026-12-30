"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MessageResponse } from "@/components/ai-elements/message";
import { downloadFile, slugFilename } from "@/components/artifacts/download";
import { HostDialog } from "@/components/host-dialog";
import { Button } from "@/components/ui/button";
import { appendToSessionNotes, getSessionNotesDocuments, type DocumentState } from "./documents.ts";
import { mountEditor } from "./editor.ts";

// RightPanelHost notes-header seam (Preview/Copy/Download live in the host;
// this panel owns the editor text that backs them).
const NOTES_SET_PREVIEW = "lh-session-notes:set-preview";
const NOTES_PREVIEW_CHANGED = "lh-session-notes:preview-changed";
const NOTES_COPY_REQUEST = "lh-session-notes:copy-request";
const NOTES_COPIED = "lh-session-notes:copied";
const NOTES_DOWNLOAD_REQUEST = "lh-session-notes:download-request";
const NOTES_HAS_TEXT = "lh-session-notes:has-text";

async function copyNotesText(text: string): Promise<boolean> {
	try {
		await window.navigator.clipboard.writeText(text);
		return true;
	} catch {
		/* fall through to legacy execCommand path */
	}
	try {
		const ta = document.createElement("textarea");
		ta.value = text;
		ta.setAttribute("readonly", "");
		ta.style.position = "fixed";
		ta.style.opacity = "0";
		document.body.appendChild(ta);
		ta.select();
		const ok = document.execCommand("copy");
		ta.remove();
		return ok;
	} catch {
		return false;
	}
}

function notesExportFilename(): string {
	let resolved = "";
	const el = document.querySelector<HTMLElement>("[data-plugin-chrome-title]");
	if (el) {
		resolved = (el.tagName === "INPUT" ? (el as HTMLInputElement).value : el.textContent ?? "").trim();
	}
	const ascii = resolved.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
	const stem = /[a-z0-9]/i.test(ascii) ? slugFilename(resolved) : "session";
	return `${stem}-notes.md`;
}

export { appendToSessionNotes };

export interface SessionNotesPanelProps {
	chatId: string;
	/** Increment to request editor focus (e.g. from the mod+shift+n shortcut). */
	focusRequestKey?: number;
}

type RecoveryDialog = { mode: "load" | "copy"; draft: string };

export function SessionNotesPanel({ chatId, focusRequestKey }: SessionNotesPanelProps) {
	const surfaceRef = useRef<HTMLDivElement>(null);
	const editorRef = useRef<ReturnType<typeof mountEditor> | null>(null);
	const resetRef = useRef(0);
	const stateRef = useRef<DocumentState | undefined>(undefined);
	const focusRequestRef = useRef<{ lifetime: AbortController; frame?: number } | undefined>(undefined);

	const note = useMemo(() => getSessionNotesDocuments()(chatId), [chatId]);
	const [docState, setDocState] = useState<DocumentState | null>(null);
	const [copiedDraft, setCopiedDraft] = useState<string | null>(null);
	const [dialog, setDialog] = useState<RecoveryDialog | null>(null);
	const [preview, setPreview] = useState(false);
	const [liveText, setLiveText] = useState("");
	const textRef = useRef("");
	const hasTextRef = useRef(false);
	const editedBeforeLoadRef = useRef(false);
	const loadAdoptedRef = useRef(false);
	const wasPreviewRef = useRef(false);

	const broadcastHasText = useCallback((text: string) => {
		const hasText = text.trim().length > 0;
		if (hasText === hasTextRef.current) return;
		hasTextRef.current = hasText;
		window.dispatchEvent(new CustomEvent(NOTES_HAS_TEXT, { detail: { hasText } }));
	}, []);

	const cancelFocus = useCallback(() => {
		const request = focusRequestRef.current;
		if (!request) return;
		if (request.frame !== undefined) window.cancelAnimationFrame(request.frame);
		request.lifetime.abort();
		focusRequestRef.current = undefined;
	}, []);

	const focusWhenReady = useCallback(() => {
		const request = focusRequestRef.current;
		const surface = surfaceRef.current;
		const editor = editorRef.current;
		if (!request || !editor || !surface || request.frame !== undefined) return;
		// Let the invoking chrome finish closing its menu and committing layout.
		request.frame = window.requestAnimationFrame(() => {
			cancelFocus();
			if (document.hasFocus() && surface.isConnected && !surface.closest("[hidden], [inert]")) {
				editor.focus();
			}
		});
	}, [cancelFocus]);

	useEffect(() => {
		const surface = surfaceRef.current;
		if (!surface) return;
		const controller = new AbortController();
		resetRef.current = 0;

		const off = note.observe((next) => {
			if (controller.signal.aborted) return;
			stateRef.current = next;
			setDocState(next);

			if (resetRef.current !== next.reset) {
				editorRef.current?.dispose();
				editorRef.current = null;
				resetRef.current = next.reset;
				editedBeforeLoadRef.current = false;
				loadAdoptedRef.current = false;
			}
			// Mount immediately (even while the saved note is still loading) so
			// the surface never shows an empty void; the empty-state
			// placeholder below covers the not-yet-loaded / empty doc.
			if (!editorRef.current) {
				const initialText = next.text ?? "";
				textRef.current = initialText;
				setLiveText(initialText);
				try {
					editorRef.current = mountEditor(surface, initialText, controller.signal, (text) => {
						textRef.current = text;
						setLiveText(text);
						if (stateRef.current?.text === null) editedBeforeLoadRef.current = true;
						broadcastHasText(text);
						note.edit(text);
					});
				} catch {
					// Editor construction is deferred to the next publish (e.g. a
					// DOM without selection APIs); the placeholder still renders.
					editorRef.current = null;
				}
			} else if (next.text !== null) {
				// Typing that beat the first load wins over adopting the loaded
				// text; the next edit flush saves the editor's full text.
				if (editedBeforeLoadRef.current && !loadAdoptedRef.current) {
					loadAdoptedRef.current = true;
				} else {
					editorRef.current.update(next.text);
					textRef.current = next.text;
					setLiveText(next.text);
				}
			}
			broadcastHasText(textRef.current);
			if (next.text !== null) {
				focusWhenReady();
			}
			if (next.error?.kind === "read") {
				cancelFocus();
			}
		});

		return () => {
			cancelFocus();
			controller.abort();
			editorRef.current?.dispose();
			editorRef.current = null;
			off();
		};
	}, [note, cancelFocus, focusWhenReady, broadcastHasText]);

	// Host-header seam: preview toggle, copy, and download for the notes tab.
	useEffect(() => {
		const onSetPreview = (e: Event) => {
			const detail = (e as CustomEvent<{ preview?: boolean }>).detail;
			if (typeof detail?.preview === "boolean") setPreview(detail.preview);
		};
		const onCopyRequest = () => {
			const text = textRef.current;
			if (!text.trim()) return;
			void copyNotesText(text).then((ok) => {
				window.dispatchEvent(new CustomEvent(NOTES_COPIED, { detail: { ok } }));
			});
		};
		const onDownloadRequest = () => {
			const text = textRef.current;
			if (!text.trim()) return;
			downloadFile(notesExportFilename(), text, "text/markdown;charset=utf-8");
		};
		window.addEventListener(NOTES_SET_PREVIEW, onSetPreview);
		window.addEventListener(NOTES_COPY_REQUEST, onCopyRequest);
		window.addEventListener(NOTES_DOWNLOAD_REQUEST, onDownloadRequest);
		return () => {
			window.removeEventListener(NOTES_SET_PREVIEW, onSetPreview);
			window.removeEventListener(NOTES_COPY_REQUEST, onCopyRequest);
			window.removeEventListener(NOTES_DOWNLOAD_REQUEST, onDownloadRequest);
		};
	}, []);

	useEffect(() => {
		window.dispatchEvent(new CustomEvent(NOTES_PREVIEW_CHANGED, { detail: { preview } }));
		if (wasPreviewRef.current && !preview) {
			const frame = window.requestAnimationFrame(() => editorRef.current?.focus());
			wasPreviewRef.current = false;
			return () => window.cancelAnimationFrame(frame);
		}
		wasPreviewRef.current = preview;
	}, [preview]);

	useEffect(() => {
		if (!focusRequestKey) return;
		cancelFocus();
		if (stateRef.current?.error?.kind === "read") return;
		const lifetime = new AbortController();
		focusRequestRef.current = { lifetime };
		const options = { capture: true, signal: lifetime.signal };
		for (const event of ["pointerdown", "keydown"] as const) {
			document.addEventListener(event, cancelFocus, options);
		}
		window.addEventListener("blur", cancelFocus, { signal: lifetime.signal });
		focusWhenReady();
		return cancelFocus;
	}, [focusRequestKey, cancelFocus, focusWhenReady]);

	const error = docState?.error ?? null;
	const conflict = error?.kind === "conflict";
	const notice = error
		? conflict
			? copiedDraft !== null && copiedDraft === docState?.text
				? `Draft copied. ${error.message}`
				: error.message
			: `${error.kind === "read" ? "Could not open notes." : "Could not save notes."} ${error.message}`
		: "";

	const handleCopyDraft = useCallback(async (draft: string) => {
		try {
			const clipboard = window.navigator.clipboard;
			if (!clipboard) throw new Error("Clipboard unavailable");
			await clipboard.writeText(draft);
			setCopiedDraft(draft);
		} catch {
			setDialog({ mode: "copy", draft });
		}
	}, []);

	const dialogTitle = dialog?.mode === "load" ? "Load saved note?" : "Copy unsaved draft";

	return (
		<div className="lh-session-notes" data-testid="session-notes-panel">
			<div className="lh-session-notes-error" hidden={!error}>
				<p role="status">{notice}</p>
				<div className="lh-session-notes-controls">
					{conflict && docState?.text !== null && docState?.text !== undefined ? (
						<>
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={docState.reloading}
								onClick={() => void handleCopyDraft(docState.text!)}
							>
								Copy draft
							</Button>
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={docState.reloading}
								onClick={() => setDialog({ mode: "load", draft: docState.text! })}
							>
								Load saved note
							</Button>
						</>
					) : error ? (
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={docState?.saving}
							onClick={() => void note.flush().catch(() => { /* Inline feedback reports the failure. */ })}
						>
							{error.kind === "read" ? "Retry load" : "Retry save"}
						</Button>
					) : null}
				</div>
			</div>
			<div className="relative min-h-0 flex-1">
				<div
					ref={surfaceRef}
					className={preview ? "hidden" : "lh-session-notes-editor absolute inset-0"}
					data-testid="notes-editor-surface"
				/>
				{preview ? (
					<div
						data-testid="notes-preview"
						onDoubleClick={() => setPreview(false)}
						className="lh-prose absolute inset-0 overflow-y-auto px-3 py-2 text-sm"
					>
						{liveText.trim() ? (
							<MessageResponse mode="static" className="h-auto">
								{liveText}
							</MessageResponse>
						) : (
							<p className="text-muted-foreground">No notes yet. Switch to Edit to start writing.</p>
						)}
					</div>
				) : (
					liveText.trim() === "" && (
						<div
							data-testid="notes-empty-placeholder"
							aria-hidden="true"
							className="pointer-events-none absolute left-3 top-2 font-prose text-sm leading-normal text-muted-foreground"
						>
							Jot down keywords, formulas, quotes…
						</div>
					)
				)}
			</div>
			<HostDialog
				open={dialog !== null}
				onClose={() => setDialog(null)}
				aria-label={dialogTitle}
				backdropProps={{ className: "fixed inset-0 flex items-center justify-center bg-black/50 p-4" }}
				frame={<div className="w-full max-w-lg rounded-lg border bg-background lh-surface-dialog" />}
			>
				{dialog && (
					<div className="lh-session-notes-recovery">
						<h2>{dialogTitle}</h2>
						<p>
							{dialog.mode === "load"
								? "Copy anything you want to keep. Loading the saved note replaces only this unsaved draft; it does not write to the file."
								: "Clipboard access was unavailable. Select and copy the draft below."}
						</p>
						<textarea readOnly value={dialog.draft} aria-label="Unsaved Markdown draft" />
						<div className="flex justify-end gap-2">
							<Button type="button" variant="outline" size="sm" onClick={() => setDialog(null)}>
								Close
							</Button>
							{dialog.mode === "load" && (
								<Button
									type="button"
									variant="destructive"
									size="sm"
									onClick={() => {
										const { draft } = dialog;
										setDialog(null);
										void note.loadSaved(draft);
									}}
								>
									Replace draft with saved note
								</Button>
							)}
						</div>
					</div>
				)}
			</HostDialog>
		</div>
	);
}
