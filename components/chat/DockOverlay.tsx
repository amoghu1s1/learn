"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useStickToBottomContext } from "use-stick-to-bottom";
import { ConversationScrollButton } from "@/components/ai-elements/conversation";
import { Hint } from "@/components/ui/hint";
import { Button } from "@/components/ui/button";
import type { ImageContent } from "@earendil-works/pi-ai";
import { QuestionDock } from "@/components/question-dock";
import { PracticeDock } from "@/components/practice-dock";
import { PracticeCheckDock } from "@/components/practice-check-dock";
import { PracticeMatchDock } from "@/components/practice-match-dock";
import { ReadingThinkingField } from "@/components/reading-thinking";
import { QueuedSteersBody, type QueuedSteerLine } from "@/components/queued-steers";
import { StatsBar } from "@/components/stats-bar";
import { useAppearance } from "@/components/settings/appearance";
import { useEnterSubmits } from "@/components/enter-submits";
import { finishDictation } from "@/components/dictation";
import { dockStateKey } from "@/components/dock-state-key";
import { forwardDockWheel, useDockHeight } from "@/components/dock-height";
import { createDockMorph, createDockWidthMorph } from "@/components/dock-morph";
import { dockContainerMax, layoutFontKey, questionCardGeometry, rootRem, type QuestionLayout } from "@/components/question-layout";
import { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { getQuestionRenderer } from "@/components/registries/question-renderers";
import type { ClipboardImageDraft } from "@/components/clipboard-images";
import type { PrepareBuiltinSubmission, PrepareThinkingSubmission } from "@/components/submission-adapters";
import type { NativeQuestionViewState, ViewReaderRef } from "@/components/session-view-readers";
import type { CodingQuestionToolInput } from "@/src/features/coding-questions/contract";
import type {
	cliContextWindowOf,
	pendingQuestionOf,
	Phase3,
	PracticeThinkingAction,
	QuestionAnswerData,
	QuestionFormDraft,
	SessionPricing,
	TurnUsage,
} from "@/src/core";
import {
	COLLAPSE_DIST,
	DOCK,
	EXPAND_DIST,
	GRADIENT_H,
	MARGIN_GAP,
	MARGIN_MIN_W,
	planMinimapFits,
	probeArrivalExpanded,
	revealArrival,
	shouldStampGeometryMute,
	useIsoLayoutEffect,
} from "./chat-helpers";

/**
 * The floating blob: ONE persistent shell, OVERLAID at the bottom of the
 * column (absolute — a sibling of the scroller). Contents swap between the
 * chat composer and the question/coding/practice dock; shell height morphs
 * between variants (WAAPI, quick).
 */
export function DockOverlay({
	statsPortalHostRef,
	pending,
	onPrepareBuiltin, answerImageDraft, practiceDraftKey, onPrepareThinking, preparing, preparationStatus,
	reconciliation, onRetrySync,
	initialQuestionDraft,
	onSaveQuestionDraft,
	practice,
	compactionRunning,
	onSubmitThinking,
	onSubmitStructuredPractice,
	requiresReveal,
	readingThinking,
	readingThinkingRevision,
	onReadingThinking,
	phase,
	turns,
	contextTokens,
	cliContextWindow,
	pricing,
	composer,
	onSubmitAnswer,
	chatId,
	onModelChange,
	onReserve,
	plan,
	onOpenPlan,
	dictationSlot,
	dictationCancel,
	setupCta,
	queuedSteers,
}: {
	statsPortalHostRef?: React.RefObject<HTMLElement | null>;
	pending: ReturnType<typeof pendingQuestionOf>;
	onPrepareBuiltin: PrepareBuiltinSubmission;
	answerImageDraft?: ClipboardImageDraft;
	practiceDraftKey?: string;
	onPrepareThinking: PrepareThinkingSubmission;
	preparing: boolean;
	preparationStatus: ReactNode;
	reconciliation: "ready" | "syncing" | "failed";
	onRetrySync(): void;
	initialQuestionDraft?: QuestionFormDraft;
	onSaveQuestionDraft: (draft: QuestionFormDraft) => void;
	compactionRunning: boolean;
	practice: { toolCallId: string; toolName?: string; input: unknown } | null;
	onSubmitThinking: (text: string, action?: PracticeThinkingAction, images?: ImageContent[]) => void;
	onSubmitStructuredPractice?: (submission: {
		format: "check" | "match";
		payload: Record<string, unknown>;
		passed: boolean;
		thinking?: string;
		summaryText: string;
	}) => void;
	requiresReveal: boolean;
	readingThinking: string;
	readingThinkingRevision: number;
	onReadingThinking: (v: string) => void;
	phase: Phase3;
	turns: TurnUsage[];
	contextTokens: number | null;
	cliContextWindow: ReturnType<typeof cliContextWindowOf>;
	pricing?: SessionPricing;
	composer: ReactNode;
	onSubmitAnswer: (output: QuestionAnswerData) => void;
	chatId: string;
	onModelChange: (model: string | undefined) => void;
	onReserve: (height: number, exitFloor?: number) => void;
	plan?: ReactNode;
	onOpenPlan: () => void;
	dictationSlot?: ReactNode;
	dictationCancel?: () => void;
	queuedSteers: QueuedSteerLine[];
	setupCta?: ReactNode;
}) {
	useOptionalInteractionLayers();
	const { isAtBottom, scrollToBottom, scrollRef } = useStickToBottomContext();
	const atBottomRef = useRef(isAtBottom);
	atBottomRef.current = isAtBottom;
	const [expanded, setExpanded] = useState(!requiresReveal);
	const [revealed, setRevealed] = useState(false);
	const revealPending = requiresReveal && !revealed;

	const pendingId = pending?.key ?? null;
	const readingInputRef = useRef<HTMLDivElement>(null);
	const ownsDock = !!pending || !!practice;
	const initialPendingRef = useRef(pendingId);
	const [nativeViewReader] = useState<ViewReaderRef<NativeQuestionViewState>>(() => ({ current: null }));
	const [practiceViewReader] = useState<ViewReaderRef<string>>(() => ({ current: null }));

	const prevPendingIdRef = useRef(pendingId);
	if (pendingId !== prevPendingIdRef.current) {
		const wasQuestion = prevPendingIdRef.current !== null;
		prevPendingIdRef.current = pendingId;
		if (pendingId && requiresReveal) {
			const arrival = revealArrival(wasQuestion);
			setExpanded(arrival.expanded);
			setRevealed(arrival.revealed);
		} else if (pendingId) {
			setExpanded(probeArrivalExpanded(atBottomRef.current));
		}
	}

	useEffect(() => {
		if (!pendingId || pendingId === initialPendingRef.current) return;
		if (!requiresReveal && atBottomRef.current) void suppressFoldDuringReveal();
		// fire only when a NEW question lands
	}, [pendingId]);

	const expandedRef = useRef(expanded);
	expandedRef.current = expanded;
	const pendingRef = useRef(ownsDock);
	pendingRef.current = ownsDock;
	const requiresRevealRef = useRef(requiresReveal);
	requiresRevealRef.current = requiresReveal;
	const revealedRef = useRef(revealed);
	revealedRef.current = revealed;

	const blockRef = useRef<HTMLDivElement>(null);
	const dockRef = useRef<HTMLDivElement>(null);
	const viewportRef = useRef<HTMLDivElement>(null);
	const bodyRef = useRef<HTMLDivElement>(null);
	const shellRef = useRef<HTMLDivElement>(null);
	const contentRef = useRef<HTMLDivElement>(null);
	const mode = pending
		? `question:${pending.key}`
		: practice
			? `practice:${practiceDraftKey ?? practice.toolCallId}`
			: "chat";

	const [blockW, setBlockW] = useState(0);
	const [rem, setRem] = useState(16);
	const [dockPadding, setDockPadding] = useState<number>();
	const blockWRef = useRef(0);
	const geometryAtRef = useRef(0);
	useIsoLayoutEffect(() => {
		const block = blockRef.current, dock = dockRef.current;
		if (!block || !dock) return;
		const measure = () => {
			setRem(rootRem(block.ownerDocument));
			const { paddingLeft, paddingRight } = getComputedStyle(dock);
			const padding = parseFloat(paddingLeft) + parseFloat(paddingRight);
			setDockPadding(Number.isFinite(padding) ? padding : undefined);
			const next = Math.round(block.offsetWidth);
			if (Math.abs(next - blockWRef.current) > 1) {
				blockWRef.current = next;
				setBlockW(next);
				geometryAtRef.current = Date.now();
			}
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(block);
		ro.observe(dock);
		return () => ro.disconnect();
	}, []);

	const { appearance } = useAppearance();
	const adaptive = appearance.adaptiveQuestions && !!pending;
	const containerMax = dockContainerMax(blockW, rem, appearance.transcriptMaxWidth);
	const fontKey = layoutFontKey(appearance);
	const geometry = questionCardGeometry(rem, dockPadding);
	const DOCK_W = geometry.container;
	const layoutRequest = useMemo(
		() => (adaptive && blockW > 0
			? { available: Math.max(containerMax - geometry.chrome, 0), base: geometry.base, floor: geometry.floor, key: fontKey }
			: null),
		[adaptive, blockW, containerMax, fontKey, geometry.chrome, geometry.base, geometry.floor],
	);
	const [questionLayout, setQuestionLayout] = useState<QuestionLayout | null>(null);
	const nativeW = adaptive && questionLayout ? questionLayout.width + geometry.chrome : 0;
	const preferredW = nativeW;
	const adaptedW = expanded && !revealPending && preferredW > DOCK_W ? preferredW : null;
	const dockW = Math.min(adaptedW ?? DOCK_W, blockW || Infinity);
	const widthMorphRef = useRef<ReturnType<typeof createDockWidthMorph> | null>(null);
	if (!widthMorphRef.current) widthMorphRef.current = createDockWidthMorph();
	useIsoLayoutEffect(() => () => widthMorphRef.current?.dispose(), []);

	// The plan minimap is placed and gated by MEASURED rects, never by the
	// assumed dockW: the rendered dock can be wider than the JS width (any
	// width source the assumption misses), and the assumed 220px flank
	// threshold never compared against the minimap's real rendered width —
	// together they left it sitting on the dock's right-hand options.
	// dockRightPx anchors its `left`; planMinimapFits (fresh rects, every
	// resize/morph frame) decides visibility. Hidden until first measured.
	const minimapRef = useRef<HTMLButtonElement>(null);
	const [dockRightPx, setDockRightPx] = useState<number | null>(null);
	const [minimapFits, setMinimapFits] = useState(false);
	const showPlanMinimap = !!pending && !!plan;
	const measureMinimap = useCallback(() => {
		const pane = blockRef.current, dock = dockRef.current, mini = minimapRef.current;
		if (!pane || !dock || !mini) { setMinimapFits(false); return; }
		const paneRect = pane.getBoundingClientRect();
		const dockRect = dock.getBoundingClientRect();
		const miniRect = mini.getBoundingClientRect();
		const relDockRight = Math.round(dockRect.right - paneRect.left);
		if (Number.isFinite(relDockRight)) {
			setDockRightPx((prev) => (prev === null || Math.abs(prev - relDockRight) > 1 ? relDockRight : prev));
		}
		// Mid-morph the dock's painted width is between targets: stay hidden
		// until it settles (the morph's onFinish re-measures).
		if (widthMorphRef.current?.animating()) { setMinimapFits(false); return; }
		setMinimapFits(planMinimapFits({
			paneRight: paneRect.right,
			dockRight: dockRect.right,
			minimapLeft: miniRect.left,
			minimapWidth: miniRect.width,
		}, MARGIN_GAP, MARGIN_MIN_W));
	}, []);
	useIsoLayoutEffect(() => {
		const pane = blockRef.current, dock = dockRef.current, mini = minimapRef.current;
		if (!pane || !dock) return;
		const ro = new ResizeObserver(measureMinimap);
		ro.observe(pane);
		ro.observe(dock);
		if (mini) ro.observe(mini);
		measureMinimap();
		return () => ro.disconnect();
	}, [measureMinimap, showPlanMinimap]);
	useIsoLayoutEffect(() => { measureMinimap(); });

	const reserveRef = useRef(0);
	const previousOwner = useRef(ownsDock);
	const measuringExit = useRef(false);
	useIsoLayoutEffect(() => {
		measuringExit.current = previousOwner.current && !ownsDock;
		previousOwner.current = ownsDock;
	}, [ownsDock]);
	const offer = useCallback((blockH: number) => {
		const next = blockH + GRADIENT_H;
		const prev = reserveRef.current;
		if (next <= prev + 0.5 && pendingRef.current) return;
		const scroll = measuringExit.current && next < prev ? scrollRef.current : null;
		const exitFloor = scroll && scroll.scrollTop > 0 ? Math.ceil(scroll.scrollTop + scroll.clientHeight) : undefined;
		measuringExit.current = false;
		if (shouldStampGeometryMute(next, prev, pendingRef.current)) geometryAtRef.current = Date.now();
		reserveRef.current = next;
		onReserve(next, exitFloor);
	}, [onReserve, scrollRef]);

	const [sbInset, setSbInset] = useState(0);
	const reportScrollbarInset = useCallback((inset: number) => {
		setSbInset(inset);
		const scroller = scrollRef.current;
		const column = scroller?.querySelector<HTMLElement>(".lh-transcript-column");
		if (!scroller || !column) return;
		const margin = column.offsetWidth >= scroller.clientWidth ? inset : 0;
		column.style.setProperty("--lh-transcript-native-margin", `${margin}px`);
		column.toggleAttribute("data-native-margin", margin > 0);
	}, [scrollRef]);
	const stateKey = dockStateKey(mode, ownsDock, expanded);
	const heightMorphRef = useRef<ReturnType<typeof createDockMorph> | null>(null);
	if (!heightMorphRef.current) heightMorphRef.current = createDockMorph();
	const retargetOpening = useCallback(() => heightMorphRef.current?.retarget(stateKey), [stateKey]);
	useIsoLayoutEffect(() => () => heightMorphRef.current?.dispose(), []);
	const offerSettled = useCallback((blockH: number) => {
		if (!widthMorphRef.current?.animating()) offer(blockH);
	}, [offer]);
	useDockHeight({
		scrollRef, blockRef, viewportRef, bodyRef, shellRef, contentRef,
		expanded, enabled: ownsDock, mode: `${mode}:${questionLayout?.kind ?? "default"}`, onScrollbarInset: reportScrollbarInset, onHeight: offerSettled,
		onLayout: retargetOpening,
	});

	const growthAtRef = useRef(0);
	useEffect(() => {
		const el = scrollRef.current;
		const content = el?.firstElementChild as HTMLElement | null | undefined;
		if (!el || !content) return;
		let prevH = content.getBoundingClientRect().height;
		const ro = new ResizeObserver(() => {
			const h = content.getBoundingClientRect().height;
			if (h > prevH + 0.5) growthAtRef.current = Date.now();
			prevH = Math.max(prevH, h);
		});
		ro.observe(content);
		return () => ro.disconnect();
	}, [scrollRef]);

	useEffect(() => {
		const root = blockRef.current;
		const el = scrollRef.current;
		if (!root || !el) return;
		const onWheel = (e: WheelEvent) => forwardDockWheel(e, root, el);
		root.addEventListener("wheel", onWheel, { passive: false });
		return () => root.removeEventListener("wheel", onWheel);
	}, [scrollRef]);

	const expandIntentRef = useRef(false);
	const intentTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
	const suppressFoldDuringReveal = () => {
		expandIntentRef.current = true;
		clearTimeout(intentTimerRef.current);
		intentTimerRef.current = setTimeout(() => {
			expandIntentRef.current = false;
		}, 2000);
		return Promise.resolve(scrollToBottom()).finally(() => {
			clearTimeout(intentTimerRef.current);
			expandIntentRef.current = false;
		});
	};
	const expandAndReveal = () => {
		setRevealed(true);
		setExpanded(true);
		void suppressFoldDuringReveal();
	};
	const expandAndRevealRef = useRef(expandAndReveal);
	expandAndRevealRef.current = expandAndReveal;

	useEnterSubmits(() => {
		void finishDictation().then(() => {
			expandAndRevealRef.current();
		}, () => {});
	}, blockRef, { rank: "open", modified: true, enabled: !!pending && !expanded });

	useEffect(() => {
		const el = scrollRef.current;
		if (!el) return;
		const onScroll = () => {
			if (!pendingRef.current) return;
			if (Date.now() - geometryAtRef.current < 400) return;
			if (Date.now() - growthAtRef.current < 400) return;
			const d = el.scrollHeight - el.clientHeight - el.scrollTop;
			if (expandedRef.current) {
				if (d > COLLAPSE_DIST && !expandIntentRef.current && !atBottomRef.current) setExpanded(false);
			} else if (d < EXPAND_DIST) {
				if (requiresRevealRef.current && !revealedRef.current) return;
				setExpanded(true);
				void scrollToBottom();
			}
		};
		el.addEventListener("scroll", onScroll, { passive: true });
		return () => el.removeEventListener("scroll", onScroll);
	}, [scrollRef, scrollToBottom]);

	const measureBlock = () => {
		const b = blockRef.current;
		if (b) offer(b.getBoundingClientRect().height);
	};

	const initialModeRef = useRef(mode);
	const prevExpandedForFadeRef = useRef(expanded);
	useIsoLayoutEffect(() => {
		if (prevExpandedForFadeRef.current === expanded) return;
		prevExpandedForFadeRef.current = expanded;
		contentRef.current?.animate(
			[{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "translateY(0)" }],
			{ duration: 160, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
		);
	}, [expanded]);
	useIsoLayoutEffect(() => {
		const el = shellRef.current;
		if (!el) return;
		heightMorphRef.current?.layout(el, stateKey, ownsDock && expanded, measureBlock);
	});
	useIsoLayoutEffect(() => {
		const el = dockRef.current;
		if (el) widthMorphRef.current?.layout(el, dockW, () => { measureBlock(); measureMinimap(); });
	});

	return (
		<div className="lh-chat-dock-overlay pointer-events-none absolute bottom-0" style={{ "--lh-dock-scrollbar-inset": `${sbInset}px` } as CSSProperties}>
			<div className="h-24 bg-gradient-to-t from-background via-background/85 to-transparent" />
			<div ref={blockRef} className="relative bg-background pb-5">
				<div ref={dockRef} data-dock-width={adaptedW ?? undefined} className={DOCK} style={{ maxWidth: dockW }}>
					<div ref={viewportRef} data-dock-viewport="" className="pointer-events-auto">
					<div ref={bodyRef}>
					{setupCta}
					{reconciliation === "failed" && <div role="alert" className="mb-2 rounded-2xl border bg-card px-4 py-3 text-sm">Could not sync the saved session. <Button type="button" variant="ghost" onClick={onRetrySync}>Retry syncing</Button></div>}
					<QueuedSteersBody steers={queuedSteers} />
					{pending && requiresReveal && (
						<ReadingThinkingField
							inputRef={readingInputRef}
							value={readingThinking}
							revision={readingThinkingRevision}
							onChange={onReadingThinking}
							onEscape={dictationCancel}
							onOpen={
								!expanded
									? () => {
											void finishDictation().then(() => {
												expandAndRevealRef.current();
											}, () => {});
										}
									: undefined
							}
							claim={revealPending}
						/>
					)}
					<div ref={shellRef} data-attachment-composer="" className="lh-surface-pop pointer-events-auto overflow-hidden rounded-2xl">
						{preparationStatus}
						<div
							ref={contentRef}
							key={mode}
							className={mode === initialModeRef.current ? "flow-root" : "flow-root dock-variant"}
						>
							{(() => {
								if (pending) {
									const renderer = getQuestionRenderer(pending.tool);
									if (renderer && pending.tool === "coding_question") {
										const codingInput = pending.input as CodingQuestionToolInput;
										return renderer.questionDock({
											questionId: pending.toolCallId,
											question: codingInput.question,
											payload: codingInput.payload,
											questionType: codingInput.type,
											expanded,
											onExpand: expandAndReveal,
											disabled: preparing || compactionRunning,
											runTestsOnSubmit: true,
											onSubmit: async (submission) => {
												onSubmitAnswer({
													kind: "explain",
													questionText: codingInput.question,
													text: submission.answer,
													...(submission.thinking ? { thinking: submission.thinking } : {}),
													...(submission.testResult ? { testResult: submission.testResult } : {}),
												} as unknown as QuestionAnswerData);
											},
										});
									}
									return (
										<QuestionDock
											viewReader={nativeViewReader}
											toolName={pending.tool as "quiz" | "probe" | "ask_user_question" | "explain" | "recall"}
											toolCallId={pending.toolCallId}
											input={pending.input as never}
											expanded={expanded}
											reveal={revealPending}
											phase={phase}
											onExpand={expandAndReveal}
											onSubmit={onSubmitAnswer}
											onPrepareSubmission={onPrepareBuiltin}
											imageDraft={answerImageDraft}
											preparing={preparing}
											initialDraft={initialQuestionDraft}
											onSaveDraft={onSaveQuestionDraft}
											onEscape={dictationCancel}
											dictationClaim={!revealPending}
											compactionRunning={compactionRunning}
											layoutRequest={layoutRequest}
											onLayout={setQuestionLayout}
										/>
									);
								}
								if (practice) {
									const expandPractice = () => {
										setExpanded(true);
										void suppressFoldDuringReveal();
									};
									if (practice.toolName === "practice_check" && onSubmitStructuredPractice) {
										return (
											<PracticeCheckDock
												problemCallId={practice.toolCallId}
												input={practice.input}
												expanded={expanded}
												onExpand={expandPractice}
												onSubmitStructured={onSubmitStructuredPractice}
												onAction={(action, text) => onSubmitThinking(text, action)}
												onEscape={dictationCancel}
												compactionRunning={compactionRunning}
												disabled={preparing}
											/>
										);
									}
									if (practice.toolName === "practice_match" && onSubmitStructuredPractice) {
										return (
											<PracticeMatchDock
												problemCallId={practice.toolCallId}
												input={practice.input}
												expanded={expanded}
												onExpand={expandPractice}
												onSubmitStructured={onSubmitStructuredPractice}
												onAction={(action, text) => onSubmitThinking(text, action)}
												onEscape={dictationCancel}
												compactionRunning={compactionRunning}
												disabled={preparing}
											/>
										);
									}
									return (
										<PracticeDock
											viewReader={practiceViewReader}
											problemCallId={practice.toolCallId}
											input={practice.input as { statement: string }}
											expanded={expanded}
											onExpand={expandPractice}
											onSubmit={onSubmitThinking}
											onPrepareSubmission={onPrepareThinking}
											preparing={preparing}
											onEscape={dictationCancel}
											compactionRunning={compactionRunning}
										/>
									);
								}
								return composer;
							})()}
						</div>
					</div>
					</div>
					</div>
					<StatsBar
						portalHostRef={statsPortalHostRef}
						turns={turns}
						contextTokens={contextTokens}
						cliContextWindow={cliContextWindow}
						pricing={pricing}
						dictationSlot={dictationSlot}
						chatId={chatId}
						onModelChange={onModelChange}
					/>
					<ConversationScrollButton className="pointer-events-auto bottom-full mb-2" />
				</div>
				{pending && plan && (
					<Hint label="Open the full plan" side="bottom">
						<button
							type="button"
							ref={minimapRef}
							data-testid="plan-marginalia"
							onClick={onOpenPlan}
							style={{ left: dockRightPx !== null ? `${dockRightPx + MARGIN_GAP}px` : `calc(50% + ${dockW / 2 + MARGIN_GAP}px)` }}
							className={`absolute bottom-5 right-4 top-0 cursor-pointer transition-opacity duration-300 ease-out ${
								expanded && minimapFits
									? "pointer-events-auto opacity-100"
									: "pointer-events-none opacity-0"
							}`}
						>
							{plan}
						</button>
					</Hint>
				)}
			</div>
		</div>
	);
}
