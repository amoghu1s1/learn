"use client";

/**
 * THE shared inline-SVG figure:
 * a hand-drawn ```svg figure in themed ink, at natural width, inert inside
 * SvgImage, with hover corner actions (copy source, full-screen, invert,
 * PNG download, and — when explicitly allowed in chat context — escalate
 * to the teacher via `visual` or `demo`).
 *
 * Display-only: `prepareSvgFigure` and the invert backing never mutate the
 * stored source; the fallback shows the source untouched when the figure
 * cannot be drawn.
 *
 * Seams:
 * - `incomplete` (streaming fence): spinner, no source leak mid-stream.
 * - `renderFallback`: the caller's source view (md-blocks injects CodeFence;
 *   others default to a plain <pre>).
 * - `allowEscalation`: Fix (`visual`) / Make interactive (`demo`) buttons
 *   render only when the caller allows them AND ChatActionsContext is present.
 *   Zero automatic background LLM repair spend: both escalate cleanly via a
 *   teacher steer.
 * - Auto-collapse: when a subsequent `demo` or `visual` tool settles after an
 *   escalation matching this figure's `figureHint`, the original inline SVG
 *   collapses behind a quiet disclosure toggle.
 * - `inControl` is detected from the DOM: inside a <button>/<a> (quiz
 *   option) every corner action is suppressed and clicks pass to the control.
 */

import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
	CheckIcon,
	ChevronDownIcon,
	ChevronRightIcon,
	DownloadIcon,
	MaximizeIcon,
	SlidersHorizontalIcon,
	WrenchIcon,
} from "@/components/icons";
import { BrailleSpinner } from "@/components/braille-spinner";
import { cn } from "@/lib/utils";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { chartSize, useSessionMermaid } from "@/components/session-overlay";
import { SvgImage, svgImageSource } from "@/components/artifacts/svg-image";
import { downloadFile, svgToPng } from "@/components/artifacts/download";
import { InvertDiscIcon } from "@/components/artifacts/invert-disc";
import {
	FIGURE_LIGHT_INK,
	FIGURE_STAGE_INK,
	figureDisplayWidth,
	figureExportSize,
	prepareSvgFigure,
	useThemeInk,
} from "@/components/svg-figure";
import { CopyCorner, CORNER_BUTTON_TOUCH_CLASS } from "@/components/copy-corner";
import { Hint } from "@/components/ui/hint";
import { useAppearance } from "@/components/settings/appearance";
import { ChatActionsContext } from "@/components/chat";
import {
	SvgEscalationContext,
	buildSvgEscalationPrompt,
	matchSettledEscalation,
	type SvgEscalationKind,
} from "@/components/svg-escalation";

/** All corner controls share the touch-visible treatment from copy-corner:
 *  partly visible on touch viewports, hover-revealed from `sm` up. */
const CORNER_BUTTON_TOUCH = CORNER_BUTTON_TOUCH_CLASS;

const ESCALATION_COOLDOWN_MS = 1500;

function decodeNumericCodePoint(match: string, raw: string, radix: number): string {
	const cp = Number.parseInt(raw, radix);
	return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
}

/** A short human hint identifying this figure for the teacher, extracted from
 *  the SVG itself: its `<title>` if present, else the first few `<text>`
 *  strings. Collapsed/truncated to ~60 chars, entities decoded, quotes
 *  stripped. Pure. */
export function figureHint(source: string): string | null {
	const decode = (s: string) =>
		s
			.replace(/&#x([0-9a-fA-F]+);/g, (match, hex: string) => decodeNumericCodePoint(match, hex, 16))
			.replace(/&#(\d+);/g, (match, dec: string) => decodeNumericCodePoint(match, dec, 10))
			.replace(/&lt;/g, "<")
			.replace(/&gt;/g, ">")
			.replace(/&quot;/g, '"')
			.replace(/&apos;/g, "'")
			.replace(/&amp;/g, "&");
	const clean = (raw: string) =>
		decode(raw.replace(/<[^>]+>/g, ""))
			.replace(/\s+/g, " ")
			.replace(/["“”]/g, "")
			.trim();
	const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(source)?.[1];
	if (title) {
		const t = clean(title);
		if (t) return t.length > 60 ? `${t.slice(0, 57).trimEnd()}…` : t;
	}
	const texts: string[] = [];
	for (const m of source.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/gi)) {
		const t = clean(m[1] ?? "");
		if (t) texts.push(t);
		if (texts.length >= 3) break;
	}
	if (!texts.length) return null;
	const joined = texts.join(", ");
	return joined.length > 60 ? `${joined.slice(0, 57).trimEnd()}…` : joined;
}

export function InlineSvgFigure({
	source,
	incomplete = false,
	showControls = true,
	allowEscalation = false,
	renderFallback,
	className,
}: {
	source: string;
	/** A still-streaming fence: show the spinner, never the source. */
	incomplete?: boolean;
	/** Corner actions master switch (inControl still wins). */
	showControls?: boolean;
	/** Fix (`visual`) / Make interactive (`demo`) escalation buttons, gated on ChatActionsContext. */
	allowEscalation?: boolean;
	/** Source view for the couldn't-draw fallback; defaults to plain <pre>. */
	renderFallback?: (source: string) => ReactNode;
	className?: string;
}) {
	const holderRef = useRef<HTMLDivElement>(null);
	const ink = useThemeInk(holderRef);
	const { resolvedMode } = useAppearance();
	const overlay = useSessionMermaid();
	const actions = useContext(ChatActionsContext);
	const escalation = useContext(SvgEscalationContext);
	// The svg the browser refused to draw (a new source gets a fresh try).
	const [refused, setRefused] = useState<string | null>(null);
	// Display-only invert (local state): rescues figures with hardcoded
	// light/dark fills by flipping the backing surface AND re-preparing ink
	// without a CSS filter (dark theme: bg-white + dark ink rescues #000;
	// light theme: bg-neutral-950 + light ink rescues #fff).
	// Never written back to the stored source.
	const [inverted, setInverted] = useState(false);
	const [sentKind, setSentKind] = useState<SvgEscalationKind | null>(null);
	const [expandedAfterUpgrade, setExpandedAfterUpgrade] = useState(false);
	const cooldownTimerRef = useRef<number | undefined>(undefined);
	useEffect(() => () => {
		window.clearTimeout(cooldownTimerRef.current);
	}, []);
	// Inside a button or link (a quiz option), the figure is part of that
	// control: no corner buttons nested in it, a click goes to the control.
	const [inControl, setInControl] = useState(false);
	const displayInk = ink === null ? null : inverted ? (resolvedMode === "light" ? FIGURE_LIGHT_INK : FIGURE_STAGE_INK) : ink;
	const svg = useMemo(() => (incomplete || displayInk === null ? null : prepareSvgFigure(source, displayInk)), [incomplete, displayInk, source]);
	const naturalSize = useMemo(() => (svg ? chartSize(svg) : null), [svg]);
	useEffect(() => {
		setInControl(!!holderRef.current?.closest("button, a, [role='button']"));
	}, [svg !== null]);
	const hint = useMemo(() => figureHint(source), [source]);

	const upgradedKind = useMemo(
		() => matchSettledEscalation(hint, escalation?.settledUpgrades),
		[hint, escalation?.settledUpgrades],
	);

	const showEscalation = allowEscalation && !!actions;
	const escalationBlocked = escalation !== null && !escalation.canSendText;
	const blockedLabel = escalation?.blockedReason ?? "Unavailable right now";
	const canFix = showEscalation && (escalation === null || escalation.hasVisualTool);
	const canDemo = showEscalation && (escalation === null || escalation.hasDemoTool);

	const triggerEscalation = (kind: SvgEscalationKind) => {
		if (!actions || escalationBlocked || sentKind !== null) return;
		const prompt = buildSvgEscalationPrompt(kind, hint, source);
		if (escalation?.onEscalate) {
			escalation.onEscalate(kind, prompt, hint);
		} else if (actions.steer) {
			void actions.steer(prompt);
		} else {
			actions.sendText(prompt);
		}
		setSentKind(kind);
		window.clearTimeout(cooldownTimerRef.current);
		cooldownTimerRef.current = window.setTimeout(() => {
			setSentKind(null);
		}, ESCALATION_COOLDOWN_MS);
	};

	const renderBody = () => {
		if (!incomplete && ink !== null && (svg === null || refused === svg)) {
			return (
				<div data-testid="md-svg-source" className={className}>
					<div className="mb-1 flex items-center justify-between gap-2">
						<p className="text-xs text-muted-foreground">This figure couldn&apos;t be drawn. Its source:</p>
						{canFix && (
							<button
								type="button"
								data-testid="md-svg-fix"
								aria-label="Fix with precise visual"
								disabled={escalationBlocked || sentKind !== null}
								onClick={(e) => {
									blurAfterPointerClick(e);
									triggerEscalation("visual");
								}}
								className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2 py-0.5 font-ui text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
							>
								{sentKind === "visual" ? (
									<>
										<CheckIcon className="size-3" />
										<span>Requested</span>
									</>
								) : (
									<>
										<WrenchIcon className="size-3" />
										<span>Fix</span>
									</>
								)}
							</button>
						)}
					</div>
					{renderFallback ? (
						renderFallback(source)
					) : (
						<pre className="overflow-x-auto rounded-md bg-muted/50 p-3 font-mono text-xs">{source}</pre>
					)}
				</div>
			);
		}
		const invertBacking = resolvedMode === "light" ? "rounded-lg bg-neutral-950 p-2" : "rounded-lg bg-white p-2";
		return (
			<div data-testid="md-svg" className={cn("group/md relative my-4", className)}>
				<div
					className={cn("relative mx-auto w-full", inverted && invertBacking)}
					style={naturalSize ? { maxWidth: `${figureDisplayWidth(naturalSize.w)}px` } : undefined}
				>
					<div
						ref={holderRef}
						className="flex w-full justify-center transition-opacity duration-200"
					>
						{svg ? (
							<SvgImage svg={svg} className="block h-auto w-full" onError={() => setRefused(svg)} />
						) : (
							<div className="my-4 flex justify-center" aria-busy="true">
								<BrailleSpinner label="Rendering figure" className="text-muted-foreground" />
							</div>
						)}
					</div>
				</div>
				{svg && showControls && !inControl && (
					<div data-testid="md-svg-actions" className="mt-1.5 flex items-center justify-end gap-0.5">
						<CopyCorner getText={() => source} label="Copy figure source" touchVisible />
						{overlay && (
							<Hint label="Open full-screen" side="bottom">
								<button
									type="button"
									aria-label="Expand figure"
									data-testid="md-svg-expand"
									className={CORNER_BUTTON_TOUCH}
									onClick={(e) => {
										blurAfterPointerClick(e);
										// The full-screen stage is white: dark ink there; the
										// invert state rides along like the visual card's.
										const staged = prepareSvgFigure(source, FIGURE_STAGE_INK);
										if (staged) overlay.openFigure(staged, inverted);
									}}
								>
									<MaximizeIcon className="size-3.5" />
								</button>
							</Hint>
						)}
						<Hint label="Invert figure colors" side="bottom">
							<button
								type="button"
								aria-label="Invert figure brightness"
								aria-pressed={inverted}
								data-testid="md-svg-invert"
								className={CORNER_BUTTON_TOUCH}
								onClick={(e) => {
									blurAfterPointerClick(e);
									setInverted((v) => !v);
								}}
							>
								<InvertDiscIcon className="size-3.5" />
							</button>
						</Hint>
						<Hint label="Download as PNG" side="bottom">
							<button
								type="button"
								aria-label="Download figure as PNG"
								data-testid="md-svg-download"
								className={CORNER_BUTTON_TOUCH}
								onClick={(e) => {
									blurAfterPointerClick(e);
									// Export on the white stage ink so the PNG reads the same
									// in every theme; svgImageSource applies the same
									// display-only repairs SvgImage uses (xmlns/bare &).
									const staged = prepareSvgFigure(source, FIGURE_STAGE_INK);
									if (!staged) return;
									void svgToPng(svgImageSource(staged), 2, figureExportSize(naturalSize))
										.then((blob) => downloadFile("figure.png", blob, "image/png"))
										.catch(() => {
											/* rasterizing failed; the figure still readable inline */
										});
								}}
							>
								<DownloadIcon className="size-3.5" />
							</button>
						</Hint>
						{canFix && (
							<Hint label={escalationBlocked ? blockedLabel : sentKind === "visual" ? "Requested visual" : "Fix with precise visual"} side="bottom">
								<button
									type="button"
									aria-label="Fix with precise visual"
									data-testid="md-svg-fix"
									disabled={escalationBlocked || sentKind !== null}
									className={cn(CORNER_BUTTON_TOUCH, "disabled:cursor-not-allowed disabled:opacity-40")}
									onClick={(e) => {
										blurAfterPointerClick(e);
										triggerEscalation("visual");
									}}
								>
									{sentKind === "visual" ? (
										<CheckIcon className="size-3.5" />
									) : (
										<WrenchIcon className="size-3.5" />
									)}
								</button>
							</Hint>
						)}
						{canDemo && (
							<Hint label={escalationBlocked ? blockedLabel : sentKind === "demo" ? "Requested demo" : "Make interactive"} side="bottom">
								<button
									type="button"
									aria-label="Make interactive"
									data-testid="md-svg-demo"
									disabled={escalationBlocked || sentKind !== null}
									className={cn(CORNER_BUTTON_TOUCH, "disabled:cursor-not-allowed disabled:opacity-40")}
									onClick={(e) => {
										blurAfterPointerClick(e);
										triggerEscalation("demo");
									}}
								>
									{sentKind === "demo" ? (
										<CheckIcon className="size-3.5" />
									) : (
										<SlidersHorizontalIcon className="size-3.5" />
									)}
								</button>
							</Hint>
						)}
					</div>
				)}
			</div>
		);
	};

	if (upgradedKind) {
		const replacedLabel = upgradedKind === "demo" ? "Replaced by interactive demo" : "Replaced by visual";
		return (
			<div data-testid="md-svg-replaced" data-upgraded-kind={upgradedKind} className={cn("my-3", className)}>
				<button
					type="button"
					aria-expanded={expandedAfterUpgrade}
					onClick={(e) => {
						blurAfterPointerClick(e);
						setExpandedAfterUpgrade((v) => !v);
					}}
					className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2.5 py-1 font-ui text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
				>
					{expandedAfterUpgrade ? (
						<ChevronDownIcon className="size-3.5 shrink-0" />
					) : (
						<ChevronRightIcon className="size-3.5 shrink-0" />
					)}
					<span>{replacedLabel}</span>
					{hint && <span className="truncate opacity-75">· {hint}</span>}
				</button>
				{expandedAfterUpgrade && renderBody()}
			</div>
		);
	}

	return renderBody();
}
