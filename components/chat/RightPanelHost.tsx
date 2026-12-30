"use client";

import { memo, useEffect, useRef, useState } from "react";
import {
	CheckIcon,
	CopyIcon,
	DownloadIcon,
	EyeIcon,
	PanelRightCloseIcon,
	PencilIcon,
	XIcon,
} from "@/components/icons";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { Hint } from "@/components/ui/hint";
import { Button } from "@/components/ui/button";
import { getRightPanelTab } from "@/components/registries/right-panel-tabs";
import { useOptionalChatActions, useRightPanel } from "./ChatSessionContext";

// Twig notes-panel geometry/state keys (`notes-layout.ts`, `notes-state.tsx`).
const NOTES_MIN_WIDTH = 256;
const NOTES_MAX_WIDTH = 640;
const NOTES_DEFAULT_WIDTH = 352;
const NOTES_WIDTH_KEY = "lh-notes-width";
const NOTES_OPEN_KEY = "lh-notes-open";

function clampNotesWidth(px: number): number {
	if (!Number.isFinite(px)) return NOTES_DEFAULT_WIDTH;
	return Math.min(NOTES_MAX_WIDTH, Math.max(NOTES_MIN_WIDTH, Math.round(px)));
}

// SessionNotesPanel seam: the panel owns the editor/text; the host header
// drives Preview/Copy/Download over window events scoped to this chat view.
const NOTES_SET_PREVIEW = "lh-session-notes:set-preview";
const NOTES_PREVIEW_CHANGED = "lh-session-notes:preview-changed";
const NOTES_COPY_REQUEST = "lh-session-notes:copy-request";
const NOTES_COPIED = "lh-session-notes:copied";
const NOTES_DOWNLOAD_REQUEST = "lh-session-notes:download-request";
const NOTES_HAS_TEXT = "lh-session-notes:has-text";

/**
 * Uniform host for any active tab registered in `RIGHT_PANEL_TABS`.
 * Subscribes ONLY to `useRightPanel()` and `useOptionalChatActions()`, NEVER
 * to `useChatMessages()`, so streaming tokens cause 0 re-renders of
 * RightPanelHost, SessionNotesTab, or PlanPanelTab.
 */
export const RightPanelHost = memo(function RightPanelHost() {
	const { activeTab, focusKey } = useRightPanel();
	const actions = useOptionalChatActions();

	const [savedWidth, setSavedWidth] = useState(NOTES_DEFAULT_WIDTH);
	const [dragWidth, setDragWidth] = useState<number | null>(null);
	const [preview, setPreview] = useState(false);
	const [copied, setCopied] = useState(false);
	const [hasNotes, setHasNotes] = useState(false);
	const drag = useRef<{ x: number; width: number } | null>(null);
	const restoredRef = useRef(false);
	const copyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

	// Persisted width (`lh-notes-width`), read after mount to avoid SSR drift.
	useEffect(() => {
		try {
			const raw = window.localStorage.getItem(NOTES_WIDTH_KEY);
			if (raw != null) setSavedWidth(clampNotesWidth(Number(raw)));
		} catch {
			// Storage is optional; the default width stands.
		}
	}, []);

	// Persisted open tab (`lh-notes-open`): restore Notes once on mount when
	// nothing else opened the panel, then keep the key in sync with the tab.
	useEffect(() => {
		if (restoredRef.current || !actions?.openRightTab) return;
		if (activeTab) {
			restoredRef.current = true;
			return;
		}
		restoredRef.current = true;
		try {
			if (window.localStorage.getItem(NOTES_OPEN_KEY) === "1" && getRightPanelTab("notes")) {
				actions.openRightTab("notes");
			}
		} catch {
			// Storage is optional.
		}
	}, [activeTab, actions]);

	useEffect(() => {
		try {
			window.localStorage.setItem(NOTES_OPEN_KEY, activeTab === "notes" ? "1" : "0");
		} catch {
			// Storage is optional.
		}
		if (activeTab !== "notes") {
			setPreview(false);
			setHasNotes(false);
		}
	}, [activeTab]);

	useEffect(() => {
		const onPreviewChanged = (e: Event) => {
			const detail = (e as CustomEvent<{ preview?: boolean }>).detail;
			if (typeof detail?.preview === "boolean") setPreview(detail.preview);
		};
		const onCopied = (e: Event) => {
			const detail = (e as CustomEvent<{ ok?: boolean }>).detail;
			if (!detail?.ok) return;
			setCopied(true);
			clearTimeout(copyTimerRef.current);
			copyTimerRef.current = setTimeout(() => setCopied(false), 1500);
		};
		const onHasText = (e: Event) => {
			const detail = (e as CustomEvent<{ hasText?: boolean }>).detail;
			if (typeof detail?.hasText === "boolean") setHasNotes(detail.hasText);
		};
		window.addEventListener(NOTES_PREVIEW_CHANGED, onPreviewChanged);
		window.addEventListener(NOTES_COPIED, onCopied);
		window.addEventListener(NOTES_HAS_TEXT, onHasText);
		return () => {
			window.removeEventListener(NOTES_PREVIEW_CHANGED, onPreviewChanged);
			window.removeEventListener(NOTES_COPIED, onCopied);
			window.removeEventListener(NOTES_HAS_TEXT, onHasText);
			clearTimeout(copyTimerRef.current);
		};
	}, []);

	const tab = getRightPanelTab(activeTab ?? undefined);
	if (!tab) return null;

	const width = dragWidth ?? savedWidth;
	const isNotes = tab.id === "notes";
	const persistWidth = (px: number) => {
		const next = clampNotesWidth(px);
		setSavedWidth(next);
		try {
			window.localStorage.setItem(NOTES_WIDTH_KEY, String(next));
		} catch {
			// Storage is optional; the width still applies this session.
		}
	};
	const closePanel = () => actions?.closeRightPanel?.();
	const dispatchNotes = (type: string, detail?: Record<string, unknown>) => {
		window.dispatchEvent(new CustomEvent(type, { detail }));
	};

	const TabComponent = tab.Component;
	return (
		<aside
			data-testid="right-panel-host"
			data-active-tab={tab.id}
			className="relative flex h-full min-h-0 shrink-0 flex-col border-l border-(--lh-border-subtle) bg-background"
			style={{ width }}
		>
			{isNotes ? (
				<div className="flex h-15 shrink-0 select-none items-center gap-1.5 border-b border-(--lh-border-subtle) px-3">
					<span className="min-w-0 flex-1 truncate text-sm font-medium">Notes</span>
					<Hint label={preview ? "Switch to edit" : "Preview markdown"} side="bottom">
						<Button
							type="button"
							variant="ghost"
							size="xs"
							data-testid="notes-preview-toggle"
							aria-pressed={preview}
							aria-label={preview ? "Switch to edit" : "Preview markdown"}
							onClick={(e) => {
								blurAfterPointerClick(e);
								const next = !preview;
								setPreview(next);
								dispatchNotes(NOTES_SET_PREVIEW, { preview: next });
							}}
							className="text-muted-foreground opacity-70 transition-opacity hover:text-foreground hover:opacity-100 focus-visible:opacity-100"
						>
							{preview ? <PencilIcon className="size-3.5" /> : <EyeIcon className="size-3.5" />}
							<span>{preview ? "Edit" : "Preview"}</span>
						</Button>
					</Hint>
					<Hint label={copied ? "Copied" : "Copy notes"} side="bottom">
						<Button
							type="button"
							variant="ghost"
							size="icon-xs"
							data-testid="notes-copy"
							aria-label="Copy notes"
							disabled={!hasNotes}
							onClick={(e) => {
								blurAfterPointerClick(e);
								dispatchNotes(NOTES_COPY_REQUEST);
							}}
							className="text-muted-foreground opacity-70 transition-opacity hover:text-foreground hover:opacity-100 focus-visible:opacity-100"
						>
							{copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
						</Button>
					</Hint>
					<Hint label="Download notes (.md)" side="bottom">
						<Button
							type="button"
							variant="ghost"
							size="icon-xs"
							data-testid="notes-download"
							aria-label="Download notes as Markdown"
							disabled={!hasNotes}
							onClick={(e) => {
								blurAfterPointerClick(e);
								dispatchNotes(NOTES_DOWNLOAD_REQUEST);
							}}
							className="text-muted-foreground opacity-70 transition-opacity hover:text-foreground hover:opacity-100 focus-visible:opacity-100"
						>
							<DownloadIcon className="size-3.5" />
						</Button>
					</Hint>
					<Hint label="Fold notes" side="bottom">
						<Button
							type="button"
							variant="ghost"
							size="icon-sm"
							aria-label="Fold notes"
							title="Fold notes"
							onClick={(e) => {
								blurAfterPointerClick(e);
								closePanel();
							}}
							className="text-muted-foreground opacity-70 transition-opacity hover:text-foreground hover:opacity-100 focus-visible:opacity-100"
						>
							<PanelRightCloseIcon className="size-4" />
						</Button>
					</Hint>
				</div>
			) : (
				<div className="flex h-11 shrink-0 items-center justify-between border-b border-(--lh-border-subtle) px-3">
					<span className="font-ui text-xs font-medium uppercase tracking-wide text-muted-foreground">
						{tab.label}
					</span>
					<Button
						type="button"
						variant="ghost"
						size="icon"
						className="size-7 text-muted-foreground hover:text-foreground"
						aria-label={`Close ${tab.label}`}
						onClick={() => actions?.closeRightPanel?.()}
					>
						<XIcon className="size-3.5" aria-hidden="true" />
					</Button>
				</div>
			)}
			<div className="flex min-h-0 flex-1 flex-col overflow-hidden">
				<TabComponent chatId={actions?.chatId} focusRequestKey={focusKey} />
			</div>
			<div
				role="separator"
				aria-orientation="vertical"
				aria-label={isNotes ? "Resize notes" : "Resize right panel"}
				aria-valuenow={width}
				aria-valuemin={NOTES_MIN_WIDTH}
				aria-valuemax={NOTES_MAX_WIDTH}
				tabIndex={0}
				data-testid="right-panel-resize"
				className="lh-no-drag absolute inset-y-0 left-0 z-10 w-1.5 cursor-col-resize touch-none hover:bg-border focus-visible:bg-border focus-visible:outline-none"
				onPointerDown={(e) => {
					if (e.button !== 0) return;
					e.currentTarget.setPointerCapture(e.pointerId);
					drag.current = { x: e.clientX, width };
				}}
				onPointerMove={(e) => {
					if (drag.current) setDragWidth(clampNotesWidth(drag.current.width + drag.current.x - e.clientX));
				}}
				onPointerUp={(e) => {
					if (!drag.current) return;
					persistWidth(drag.current.width + drag.current.x - e.clientX);
					drag.current = null;
					setDragWidth(null);
				}}
				onPointerCancel={() => {
					drag.current = null;
					setDragWidth(null);
				}}
				onKeyDown={(e) => {
					if (e.key === "ArrowLeft") {
						e.preventDefault();
						persistWidth(width + 16);
					} else if (e.key === "ArrowRight") {
						e.preventDefault();
						persistWidth(width - 16);
					}
				}}
				onDoubleClick={() => persistWidth(NOTES_DEFAULT_WIDTH)}
			/>
		</aside>
	);
});
