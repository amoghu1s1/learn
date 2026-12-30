"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HostDialog } from "@/components/host-dialog";
import { Button } from "@/components/ui/button";
import { appendToSessionNotes, getSessionNotesDocuments, type DocumentState } from "./documents.ts";
import { mountEditor } from "./editor.ts";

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
			}
			if (next.text !== null) {
				if (editorRef.current) {
					editorRef.current.update(next.text);
				} else {
					editorRef.current = mountEditor(surface, next.text, controller.signal, (text) => note.edit(text));
				}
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
	}, [note, cancelFocus, focusWhenReady]);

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
		<div className="lh-session-notes">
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
			<div ref={surfaceRef} className="lh-session-notes-editor" />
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
