"use client";

/**
 * Universal Sentence Reader overlay (zero TTS / read-aloud).
 *
 * Opens for Chat assistant messages, Readings, and Learning Path artifacts
 * via `requestOpenSentenceReader(...)`. Persists resume position in SQLite
 * (`GET`/`PUT /api/reader/progress/:sourceKind/:sourceId`) and reading
 * typography preferences in `localStorage`.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { apiFetch } from "@/client/api";
import { MessageResponse } from "@/components/ai-elements/message";
import { InlineSvgFigure } from "@/components/artifacts/inline-svg-figure";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import {
	AlertTriangleIcon,
	BookOpenIcon,
	FocusIcon,
	MessageCircleQuestionIcon,
	RotateCcwIcon,
	StickyNoteIcon,
	TypeIcon,
	XIcon,
} from "@/components/icons";
import { proseFontStack } from "@/components/settings/appearance";
import { requestOpenLogMistake } from "@/src/features/mistakes/ui/mistake-events";
import type { ReadingRecord } from "@/src/features/readings/contract";
import { notifyReadingsChanged } from "@/src/features/readings/ui/reading-events";
import { appendToSessionNotes } from "@/src/features/session-notes/ui/documents";
import { requestOpenSideChat } from "@/src/features/side-chats/ui/side-chat-events";
import {
	clampUnitIndex,
	DEFAULT_READER_PREFS,
	extractSvgSource,
	FONT_SIZE_MAX,
	FONT_SIZE_MIN,
	isReaderDyslexiaActive,
	nextSpotlightMode,
	parseReaderPrefs,
	READER_COLUMN_WIDTH_MAX,
	READER_COLUMN_WIDTH_MIN,
	READER_DYSLEXIA_PRESET,
	READER_FONT_FAMILIES,
	READER_LETTER_SPACING_MAX,
	READER_LETTER_SPACING_MIN,
	READER_LINE_HEIGHT_MAX,
	READER_LINE_HEIGHT_MIN,
	READER_PREFS_KEY,
	READER_WORD_SPACING_MAX,
	READER_WORD_SPACING_MIN,
	splitReaderUnits,
	SPOTLIGHT_MODES,
	type ReaderFontFamily,
	type ReaderPrefs,
	type ReaderUnit,
	type SpotlightMode,
} from "../parser.ts";
import { OPEN_SENTENCE_READER_EVENT, type SentenceReaderRequest } from "./reader-events.ts";

const SPOTLIGHT_LABEL: Record<SpotlightMode, string> = {
	blur: "Blur",
	dim: "Dim",
	hide: "Hide",
	off: "Off",
};

const SAVE_DEBOUNCE_MS = 300;
const GG_TIMEOUT_MS = 500;

function loadPrefs(): ReaderPrefs {
	try {
		return parseReaderPrefs(window.localStorage.getItem(READER_PREFS_KEY));
	} catch {
		return DEFAULT_READER_PREFS;
	}
}

function unrevealedClass(mode: SpotlightMode): string {
	switch (mode) {
		case "hide":
			return "opacity-0";
		case "dim":
			return "opacity-25";
		case "blur":
			return "opacity-40 blur-xs";
		case "off":
			return "";
	}
}

function readerFontStyle(prefs: ReaderPrefs): CSSProperties {
	const style: Record<string, string> = {
		"--lh-prose-size": `${prefs.fontSize}px`,
		maxWidth: `${prefs.columnWidth}rem`,
	};
	if (prefs.fontFamily && prefs.fontFamily !== "inherit") {
		style["--font-prose"] = proseFontStack(prefs.fontFamily);
	}
	if (prefs.lineHeight !== null) {
		style["--lh-prose-leading"] = String(prefs.lineHeight);
	}
	if (prefs.letterSpacing !== null) {
		style["--lh-prose-letter-spacing"] =
			prefs.letterSpacing === 0 ? "normal" : `${prefs.letterSpacing}em`;
	}
	if (prefs.wordSpacing !== null) {
		style["--lh-prose-word-spacing"] =
			prefs.wordSpacing === 0 ? "normal" : `${prefs.wordSpacing}em`;
	}
	return style as CSSProperties;
}

function readerGroupMarginClass(unit: ReaderUnit): string {
	if (unit.listDepth === undefined) return "my-5";
	return unit.listContinuation ? "my-1.5" : "mt-5 mb-1.5";
}

function navigateTo(url: string): void {
	if (typeof window === "undefined") return;
	window.history.pushState(null, "", url);
	window.dispatchEvent(new PopStateEvent("popstate"));
}

function SpacingControl({
	label,
	testid,
	min,
	max,
	step,
	value,
	fallbackValue,
	display,
	onChange,
	onReset,
}: {
	label: string;
	testid: string;
	min: number;
	max: number;
	step: number;
	value: number | null;
	fallbackValue: number;
	display: string;
	onChange: (next: number) => void;
	onReset: () => void;
}) {
	return (
		<div className="flex flex-col gap-1">
			<div className="flex items-center justify-between gap-2 text-xs">
				<span className="text-muted-foreground">{label}</span>
				<span className="flex items-center gap-2">
					<span className="tabular-nums text-card-foreground">{display}</span>
					<button
						type="button"
						disabled={value === null}
						onClick={(e) => {
							e.stopPropagation();
							onReset();
						}}
						className="rounded px-1 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
					>
						Inherit
					</button>
				</span>
			</div>
			<input
				type="range"
				data-testid={testid}
				aria-label={label}
				min={min}
				max={max}
				step={step}
				value={value ?? fallbackValue}
				onChange={(e) => {
					const rounded = Math.round(Number(e.target.value) * 100) / 100;
					onChange(rounded === 0 ? 0 : rounded);
				}}
				className="w-full accent-foreground"
			/>
		</div>
	);
}

function ReaderUnitContent({ unit }: { unit: ReaderUnit }) {
	if (unit.kind === "svg") {
		const svgSource = extractSvgSource(unit.markdown);
		if (svgSource) {
			return (
				<div className="my-3">
					<InlineSvgFigure source={svgSource} allowEscalation={false} />
				</div>
			);
		}
	}
	return (
		<MessageResponse
			mode="static"
			className={unit.inline ? "inline [&_p]:inline [&>div]:inline" : ""}
		>
			{unit.markdown}
		</MessageResponse>
	);
}

function ActiveSentenceReader({
	request,
	onClose,
}: {
	request: SentenceReaderRequest;
	onClose: () => void;
}) {
	const units = useMemo(() => splitReaderUnits(request.markdown), [request.markdown]);
	const total = units.length;
	const [prefs, setPrefs] = useState<ReaderPrefs>(() => DEFAULT_READER_PREFS);
	const [activeIndex, setActiveIndex] = useState(0);
	const [typeMenuOpen, setTypeMenuOpen] = useState(false);
	const [toast, setToast] = useState<{ message: string; tone: "ok" | "error" } | null>(null);
	const [deepDiveBusy, setDeepDiveBusy] = useState(false);
	const [progressLoaded, setProgressLoaded] = useState(false);

	const refs = useRef<(HTMLElement | null)[]>([]);
	const saveTimerRef = useRef<number | null>(null);
	const toastTimerRef = useRef<number | null>(null);
	const lastGRef = useRef<number>(0);

	const progressPath = useMemo(
		() =>
			`/api/reader/progress/${encodeURIComponent(request.sourceKind)}/${encodeURIComponent(request.sourceId)}`,
		[request.sourceKind, request.sourceId],
	);

	// Load stored reading typography preferences on mount.
	useEffect(() => {
		setPrefs(loadPrefs());
	}, []);

	const updatePrefs = useCallback((patch: Partial<ReaderPrefs>) => {
		setPrefs((prev) => {
			const next = { ...prev, ...patch };
			try {
				window.localStorage.setItem(READER_PREFS_KEY, JSON.stringify(next));
			} catch {
				// Storage blocked: keep for this session only.
			}
			return next;
		});
	}, []);

	const showToast = useCallback((message: string, tone: "ok" | "error" = "ok") => {
		setToast({ message, tone });
		if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
		toastTimerRef.current = window.setTimeout(() => {
			setToast(null);
			toastTimerRef.current = null;
		}, 2400);
	}, []);

	useEffect(() => {
		return () => {
			if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
			if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
		};
	}, []);

	// Load saved resume position from SQLite.
	useEffect(() => {
		let cancelled = false;
		setProgressLoaded(false);
		apiFetch<{ lastUnitIndex: number }>(progressPath, { cache: "no-store" })
			.then((res) => {
				if (cancelled) return;
				setActiveIndex(clampUnitIndex(res.lastUnitIndex, total));
				setProgressLoaded(true);
			})
			.catch(() => {
				if (cancelled) return;
				setActiveIndex(0);
				setProgressLoaded(true);
			});
		return () => {
			cancelled = true;
		};
	}, [progressPath, total]);

	// Debounced save of resume position whenever activeIndex changes.
	useEffect(() => {
		if (!progressLoaded || total === 0) return;
		if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
		saveTimerRef.current = window.setTimeout(() => {
			saveTimerRef.current = null;
			void apiFetch(progressPath, {
				method: "PUT",
				body: JSON.stringify({ lastUnitIndex: activeIndex }),
			}).catch(() => {
				// Non-fatal: resume position is best-effort.
			});
		}, SAVE_DEBOUNCE_MS);
	}, [activeIndex, progressLoaded, progressPath, total]);

	const goTo = useCallback(
		(idx: number) => {
			if (total === 0) return;
			setActiveIndex(clampUnitIndex(idx, total));
		},
		[total],
	);

	const focusedUnitText = units[activeIndex]?.markdown.trim() ?? "";

	const handleAskSideChat = useCallback(() => {
		if (!request.chatId || !focusedUnitText) return;
		onClose();
		requestOpenSideChat({
			chatId: request.chatId,
			messageId: request.messageId,
			blockText: focusedUnitText,
		});
	}, [request.chatId, request.messageId, focusedUnitText, onClose]);

	const handleLogMistake = useCallback(() => {
		if (!focusedUnitText) return;
		onClose();
		requestOpenLogMistake({
			chatId: request.chatId,
			problemStatement: focusedUnitText,
		});
	}, [request.chatId, focusedUnitText, onClose]);

	const handleClipToNotes = useCallback(() => {
		if (!request.chatId || !focusedUnitText) return;
		void appendToSessionNotes(request.chatId, focusedUnitText)
			.then(() => {
				showToast("Saved to notes");
			})
			.catch(() => {
				showToast("Could not save to notes", "error");
			});
	}, [request.chatId, focusedUnitText, showToast]);

	const handleDeepDive = useCallback(() => {
		if (!focusedUnitText || deepDiveBusy) return;
		setDeepDiveBusy(true);
		void apiFetch<{ reading: ReadingRecord }>("/api/readings?async=true", {
			method: "POST",
			body: JSON.stringify({
				kind: "deep-dive",
				...(request.chatId ? { chatId: request.chatId } : {}),
				passage: focusedUnitText,
			}),
		})
			.then((res) => {
				notifyReadingsChanged(res.reading);
				showToast("Deep dive started");
				onClose();
				navigateTo(`/readings/${encodeURIComponent(res.reading.id)}`);
			})
			.catch(() => {
				showToast("Could not start deep dive", "error");
			})
			.finally(() => {
				setDeepDiveBusy(false);
			});
	}, [focusedUnitText, deepDiveBusy, request.chatId, onClose, showToast]);

	const groups = useMemo(() => {
		const out: number[][] = [];
		units.forEach((u, i) => {
			if (u.startsBlock || out.length === 0) out.push([i]);
			else out[out.length - 1]!.push(i);
		});
		return out;
	}, [units]);

	// Keyboard navigation & cross-feature hooks.
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.metaKey || e.ctrlKey || e.altKey) return;
			const target = e.target as HTMLElement | null;
			if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
			const key = e.key;
			const lower = key.toLowerCase();

			if (key === "Escape") {
				e.preventDefault();
				e.stopPropagation();
				if (typeMenuOpen) {
					setTypeMenuOpen(false);
					return;
				}
				onClose();
				return;
			}
			if (typeMenuOpen && target?.closest('[data-testid="sentence-reader-type-menu"]')) {
				return;
			}
			if (key === " " || key === "ArrowDown" || key === "ArrowRight" || (!e.shiftKey && lower === "j")) {
				e.preventDefault();
				goTo(activeIndex + 1);
			} else if (key === "ArrowUp" || key === "ArrowLeft" || (!e.shiftKey && lower === "k")) {
				e.preventDefault();
				goTo(activeIndex - 1);
			} else if (e.shiftKey && lower === "g") {
				e.preventDefault();
				lastGRef.current = 0;
				goTo(total - 1);
			} else if (!e.shiftKey && lower === "g") {
				e.preventDefault();
				const now = Date.now();
				if (now - lastGRef.current <= GG_TIMEOUT_MS) {
					lastGRef.current = 0;
					goTo(0);
				} else {
					lastGRef.current = now;
				}
			} else if (key === "0" || key === "Home") {
				e.preventDefault();
				goTo(0);
			} else if (!e.shiftKey && lower === "s") {
				e.preventDefault();
				updatePrefs({ spotlightMode: nextSpotlightMode(prefs.spotlightMode) });
			} else if (!e.shiftKey && lower === "a" && request.chatId) {
				e.preventDefault();
				handleAskSideChat();
			} else if (!e.shiftKey && lower === "m") {
				e.preventDefault();
				handleLogMistake();
			} else if (!e.shiftKey && lower === "n" && request.chatId) {
				e.preventDefault();
				handleClipToNotes();
			} else if (!e.shiftKey && lower === "d") {
				e.preventDefault();
				handleDeepDive();
			} else if (key === "-" || key === "_") {
				e.preventDefault();
				updatePrefs({ fontSize: Math.max(FONT_SIZE_MIN, prefs.fontSize - 2) });
			} else if (key === "=" || key === "+") {
				e.preventDefault();
				updatePrefs({ fontSize: Math.min(FONT_SIZE_MAX, prefs.fontSize + 2) });
			}
		};
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	});

	// Scroll focused unit into view.
	useEffect(() => {
		const el = refs.current[activeIndex];
		el?.scrollIntoView({ block: "center", behavior: "smooth" });
	}, [activeIndex]);

	const dyslexiaActive = isReaderDyslexiaActive(prefs);
	const hasTypeOverride =
		prefs.fontFamily !== "inherit" ||
		prefs.lineHeight !== null ||
		prefs.letterSpacing !== null ||
		prefs.wordSpacing !== null ||
		prefs.columnWidth !== DEFAULT_READER_PREFS.columnWidth;

	const content = (
		<div
			role="dialog"
			aria-modal="true"
			aria-label={request.title ? `Sentence reader: ${request.title}` : "Sentence reader"}
			data-testid="sentence-reader"
			className="fixed inset-0 z-[90] flex flex-col bg-background text-foreground"
		>
			{typeMenuOpen && (
				<div
					aria-hidden
					className="fixed inset-0 z-10"
					onClick={(e) => {
						e.stopPropagation();
						setTypeMenuOpen(false);
					}}
				/>
			)}
			<header className="relative z-20 flex flex-wrap items-center gap-2.5 border-b border-border bg-background px-4 py-2 font-ui text-xs text-muted-foreground">
				<span data-testid="sentence-reader-progress" className="tabular-nums text-foreground">
					{total === 0 ? 0 : activeIndex + 1} / {total}
				</span>
				<button
					type="button"
					data-testid="reader-restart"
					onClick={(e) => {
						blurAfterPointerClick(e);
						goTo(0);
					}}
					disabled={activeIndex <= 0}
					aria-label="Restart from first sentence"
					title="Restart (gg / Home)"
					className="inline-flex items-center rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
				>
					<RotateCcwIcon className="size-3.5" />
				</button>
				{request.title && (
					<span className="max-w-xs truncate font-medium text-foreground">{request.title}</span>
				)}

				<div className="h-4 w-px bg-border" />

				<button
					type="button"
					data-testid="sentence-reader-spotlight"
					title="Cycle spotlight mode (s)"
					onClick={(e) => {
						blurAfterPointerClick(e);
						updatePrefs({ spotlightMode: nextSpotlightMode(prefs.spotlightMode) });
					}}
					className="inline-flex items-center gap-1 rounded border border-border bg-card px-2 py-1 text-foreground transition-colors hover:bg-accent"
				>
					<FocusIcon className="size-3.5" />
					Spotlight: {SPOTLIGHT_LABEL[prefs.spotlightMode]}
				</button>

				<div className="flex items-center gap-1">
					<button
						type="button"
						aria-label="Decrease text size"
						disabled={prefs.fontSize <= FONT_SIZE_MIN}
						onClick={(e) => {
							blurAfterPointerClick(e);
							updatePrefs({ fontSize: Math.max(FONT_SIZE_MIN, prefs.fontSize - 2) });
						}}
						className="inline-flex size-6 items-center justify-center rounded border border-border text-foreground hover:bg-accent disabled:pointer-events-none disabled:opacity-40"
					>
						-
					</button>
					<span className="w-9 text-center tabular-nums text-foreground">{prefs.fontSize}px</span>
					<button
						type="button"
						aria-label="Increase text size"
						disabled={prefs.fontSize >= FONT_SIZE_MAX}
						onClick={(e) => {
							blurAfterPointerClick(e);
							updatePrefs({ fontSize: Math.min(FONT_SIZE_MAX, prefs.fontSize + 2) });
						}}
						className="inline-flex size-6 items-center justify-center rounded border border-border text-foreground hover:bg-accent disabled:pointer-events-none disabled:opacity-40"
					>
						+
					</button>
				</div>

				<div className="relative z-20">
					<button
						type="button"
						data-testid="sentence-reader-type-trigger"
						aria-expanded={typeMenuOpen}
						aria-haspopup="dialog"
						onClick={(e) => {
							e.stopPropagation();
							blurAfterPointerClick(e);
							setTypeMenuOpen((v) => !v);
						}}
						className={`inline-flex items-center gap-1 rounded px-2 py-1 transition-colors hover:bg-accent hover:text-foreground ${
							typeMenuOpen || hasTypeOverride ? "bg-accent text-foreground" : ""
						}`}
					>
						<TypeIcon className="size-3.5" />
						Type
					</button>
					{typeMenuOpen && (
						<div
							role="dialog"
							aria-label="Reader typography"
							data-testid="sentence-reader-type-menu"
							onClick={(e) => e.stopPropagation()}
							className="absolute left-0 top-full z-20 mt-1.5 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-3 rounded-xl border border-border bg-card p-3 text-xs text-card-foreground lh-surface-pop"
						>
							<div className="flex items-center justify-between gap-2">
								<span className="font-ui text-xs uppercase tracking-widest text-muted-foreground">
									Comfort &amp; Type
								</span>
								<button
									type="button"
									onClick={() => updatePrefs(DEFAULT_READER_PREFS)}
									className="rounded px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
								>
									Reset preset
								</button>
							</div>
							<button
								type="button"
								aria-pressed={dyslexiaActive}
								onClick={() => {
									if (dyslexiaActive) {
										updatePrefs({
											fontFamily: "inherit",
											lineHeight: null,
											letterSpacing: null,
											wordSpacing: null,
											spotlightMode: "off",
										});
									} else {
										updatePrefs(READER_DYSLEXIA_PRESET);
									}
								}}
								className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors ${
									dyslexiaActive
										? "border-(--lh-accent) bg-accent text-foreground"
										: "border-border bg-background text-card-foreground hover:bg-accent/50"
								}`}
							>
								<span className="min-w-0">
									<span className="block font-medium">Dyslexia-friendly</span>
									<span className="block text-xs text-muted-foreground">
										Atkinson · 1.9 line · 0.05em / 0.16em
									</span>
								</span>
								<span className="shrink-0 rounded border border-border px-1.5 py-0.5 font-ui text-xs">
									{dyslexiaActive ? "On" : "Off"}
								</span>
							</button>
							<label className="flex flex-col gap-1">
								<span className="text-xs text-muted-foreground">Spotlight mode</span>
								<select
									value={prefs.spotlightMode}
									onChange={(e) => updatePrefs({ spotlightMode: e.target.value as SpotlightMode })}
									className="h-7 rounded border border-border bg-background px-1.5 text-xs text-foreground"
								>
									{SPOTLIGHT_MODES.map((m) => (
										<option key={m} value={m}>
											{SPOTLIGHT_LABEL[m]}
										</option>
									))}
								</select>
							</label>
							<label className="flex flex-col gap-1">
								<span className="text-xs text-muted-foreground">Font</span>
								<select
									value={prefs.fontFamily}
									onChange={(e) => updatePrefs({ fontFamily: e.target.value as ReaderFontFamily })}
									className="h-7 rounded border border-border bg-background px-1.5 text-xs text-foreground"
								>
									{READER_FONT_FAMILIES.map((family) => (
										<option key={family} value={family}>
											{family === "inherit" ? "Inherit (global)" : family}
										</option>
									))}
								</select>
							</label>
							<SpacingControl
								label="Line height"
								testid="sentence-reader-line-height"
								min={READER_LINE_HEIGHT_MIN}
								max={READER_LINE_HEIGHT_MAX}
								step={0.05}
								value={prefs.lineHeight}
								fallbackValue={1.65}
								display={prefs.lineHeight === null ? "Inherit" : String(prefs.lineHeight)}
								onChange={(lineHeight) => updatePrefs({ lineHeight })}
								onReset={() => updatePrefs({ lineHeight: null })}
							/>
							<SpacingControl
								label="Letter spacing"
								testid="sentence-reader-letter-spacing"
								min={READER_LETTER_SPACING_MIN}
								max={READER_LETTER_SPACING_MAX}
								step={0.01}
								value={prefs.letterSpacing}
								fallbackValue={0}
								display={prefs.letterSpacing === null ? "Inherit" : `${prefs.letterSpacing}em`}
								onChange={(letterSpacing) => updatePrefs({ letterSpacing })}
								onReset={() => updatePrefs({ letterSpacing: null })}
							/>
							<SpacingControl
								label="Word spacing"
								testid="sentence-reader-word-spacing"
								min={READER_WORD_SPACING_MIN}
								max={READER_WORD_SPACING_MAX}
								step={0.01}
								value={prefs.wordSpacing}
								fallbackValue={0}
								display={prefs.wordSpacing === null ? "Inherit" : `${prefs.wordSpacing}em`}
								onChange={(wordSpacing) => updatePrefs({ wordSpacing })}
								onReset={() => updatePrefs({ wordSpacing: null })}
							/>
							<div className="flex flex-col gap-1">
								<div className="flex items-center justify-between text-xs">
									<span className="text-muted-foreground">Column width</span>
									<span className="tabular-nums text-card-foreground">{prefs.columnWidth}rem</span>
								</div>
								<input
									type="range"
									data-testid="sentence-reader-width"
									aria-label="Column width"
									min={READER_COLUMN_WIDTH_MIN}
									max={READER_COLUMN_WIDTH_MAX}
									step={2}
									value={prefs.columnWidth}
									onChange={(e) => updatePrefs({ columnWidth: Number(e.target.value) })}
									className="w-full accent-foreground"
								/>
							</div>
						</div>
					)}
				</div>

				<div className="h-4 w-px bg-border" />

				{request.chatId && (
					<button
						type="button"
						data-testid="reader-ask-side-chat"
						onClick={(e) => {
							blurAfterPointerClick(e);
							handleAskSideChat();
						}}
						title="Ask in Side Chat (a)"
						className="inline-flex items-center gap-1 rounded px-1.5 py-1 hover:bg-accent hover:text-foreground"
					>
						<MessageCircleQuestionIcon className="size-3.5" />
						Ask
					</button>
				)}
				<button
					type="button"
					data-testid="reader-log-mistake"
					onClick={(e) => {
						blurAfterPointerClick(e);
						handleLogMistake();
					}}
					title="Log as Mistake (m)"
					className="inline-flex items-center gap-1 rounded px-1.5 py-1 hover:bg-accent hover:text-foreground"
				>
					<AlertTriangleIcon className="size-3.5" />
					Mistake
				</button>
				{request.chatId && (
					<button
						type="button"
						data-testid="reader-clip-note"
						onClick={(e) => {
							blurAfterPointerClick(e);
							handleClipToNotes();
						}}
						title="Clip to Session Notes (n)"
						className="inline-flex items-center gap-1 rounded px-1.5 py-1 hover:bg-accent hover:text-foreground"
					>
						<StickyNoteIcon className="size-3.5" />
						Note
					</button>
				)}
				<button
					type="button"
					data-testid="reader-deep-dive"
					disabled={deepDiveBusy || !focusedUnitText}
					onClick={(e) => {
						blurAfterPointerClick(e);
						handleDeepDive();
					}}
					title="Generate Deep Dive Reading (d)"
					className="inline-flex items-center gap-1 rounded px-1.5 py-1 hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
				>
					<BookOpenIcon className="size-3.5" />
					Deep dive
				</button>

				{toast && (
					<span
						role="status"
						data-testid="reader-toast"
						className={`rounded-full border px-2 py-0.5 text-xs ${
							toast.tone === "error"
								? "border-error/40 bg-error/10 text-error"
								: "border-success/40 bg-success/10 text-success"
						}`}
					>
						{toast.message}
					</span>
				)}

				<button
					type="button"
					data-testid="sentence-reader-close"
					onClick={onClose}
					aria-label="Close reader"
					className="ml-auto inline-flex items-center gap-1 rounded px-2 py-1 text-muted-foreground hover:bg-accent hover:text-foreground"
				>
					<XIcon className="size-3.5" />
					Close
				</button>
			</header>

			<div
				className="min-h-0 flex-1 overflow-y-auto"
				onClick={(e) => {
					if (typeMenuOpen) {
						setTypeMenuOpen(false);
						return;
					}
					const el = e.target as HTMLElement | null;
					if (
						el?.closest(
							'[data-testid="sentence-reader-type-menu"], button, a, input, textarea, select, form, label',
						)
					) {
						return;
					}
					const sel = window.getSelection();
					if (sel && !sel.isCollapsed) return;
					goTo(activeIndex + 1);
				}}
			>
				<div
					data-spotlight={prefs.spotlightMode}
					className="mx-auto px-6 py-[28vh]"
					style={readerFontStyle(prefs)}
				>
					{total === 0 ? (
						<p className="text-center font-ui text-sm text-muted-foreground">
							Nothing to read in this passage.
						</p>
					) : (
						groups.map((group) => {
							const firstUnit = units[group[0]!]!;
							const groupClass = readerGroupMarginClass(firstUnit);
							return (
								<div key={group[0]} className={groupClass}>
									{group.map((i) => {
										const u = units[i]!;
										const isCurrent = i === activeIndex;
										const isBefore = i < activeIndex;
										const isUnrevealed = i > activeIndex;
										const spotOff = prefs.spotlightMode === "off";
										const stateClass = spotOff
											? isCurrent
												? "rounded bg-accent/50 px-1"
												: ""
											: isCurrent
												? "rounded bg-accent/80 px-1 ring-1 ring-(--lh-accent)/60 text-foreground"
												: isBefore
													? "opacity-45"
													: unrevealedClass(prefs.spotlightMode);
										const cls = [
											"transition-[opacity,filter] duration-200 cursor-pointer",
											u.inline ? "inline" : "block",
											u.inline && i !== group[0] ? "ml-1" : "",
											stateClass,
										]
											.filter(Boolean)
											.join(" ");
										const listStyle = u.listDepth
											? { paddingLeft: `${u.listDepth * 1.5}rem` }
											: undefined;
										const Tag = u.inline ? "span" : "div";
										return (
											<Tag
												key={i}
												ref={(el) => {
													refs.current[i] = el;
												}}
												data-revealed={String(!isUnrevealed)}
												data-current={isCurrent ? "true" : undefined}
												data-unit-kind={u.kind}
												style={listStyle}
												onClick={(e) => {
													if (e.target instanceof HTMLElement && e.target.closest("button, a")) {
														return;
													}
													e.stopPropagation();
													goTo(i);
												}}
												className={cls}
											>
												<ReaderUnitContent unit={u} />
											</Tag>
										);
									})}
								</div>
							);
						})
					)}
				</div>
			</div>

			<footer className="border-t border-border bg-background px-4 py-1.5 text-center font-ui text-xs text-muted-foreground">
				j / Space / ↓ next · k / ↑ back · gg / G jump · s spotlight ({SPOTLIGHT_LABEL[prefs.spotlightMode]}) · {request.chatId ? "a side chat · " : ""}m mistake · {request.chatId ? "n note · " : ""}d deep dive · +/- size · Esc close
			</footer>
		</div>
	);

	return createPortal(content, document.body);
}

/**
 * Globally mounted listener host for the Universal Sentence Reader.
 * Renders nothing until `requestOpenSentenceReader(...)` is dispatched.
 */
export function SentenceReaderOverlay() {
	const [request, setRequest] = useState<SentenceReaderRequest | null>(null);

	useEffect(() => {
		const onOpen = (e: Event) => {
			const detail = (e as CustomEvent<SentenceReaderRequest>).detail;
			if (!detail?.markdown?.trim()) return;
			setRequest(detail);
		};
		window.addEventListener(OPEN_SENTENCE_READER_EVENT, onOpen);
		return () => window.removeEventListener(OPEN_SENTENCE_READER_EVENT, onOpen);
	}, []);

	if (!request) return null;
	return (
		<ActiveSentenceReader
			key={`${request.sourceKind}:${request.sourceId}:${request.markdown.length}`}
			request={request}
			onClose={() => setRequest(null)}
		/>
	);
}
