"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { StickyNoteIcon } from "@/components/icons";
import type { StickToBottomContext } from "use-stick-to-bottom";
import { useRouter } from "@/components/navigation";
import { useChatSession } from "@/components/session";
import { usePageSurfaceBoundary } from "@/components/page-surfaces";
import { findSurfaceBoundary } from "@/components/surface-targets";
import { rightPanelOrigin } from "@/components/right-panel-state";
import { ClipboardImageDraft } from "@/components/clipboard-images";
import { useLearnerImageClipboard } from "@/components/learner-image-clipboard";
import { afterPathInputComposition, isPathInputComposing } from "@/components/path-input";
import { assertClipboardSubmissionFits, encodeClipboardImages, restoreSubmittedText, type BuiltinSubmissionCapture, type CaptureClipboardSubmission, type PrepareBuiltinSubmission, type PrepareThinkingSubmission, type RestoreClearedThinking } from "@/components/submission-adapters";
import { clearOpeningPrompt, OPENING_IMAGES_LOST, OPENING_PROMPT_FAILURE, readOpeningPromptEntry, stashOpeningPrompt, updateOpeningPromptAfterImageRemoval } from "@/components/opening-prompt";
import { finishDictation, joinDictation, useDictation, type Dictation } from "@/components/dictation";
import { useFieldCycle } from "@/components/field-cycle";
import { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { isInteractionScopeEligible, isShownOnPage } from "@/components/input-focus";
import { savedDispatchReturns } from "@/components/jobs-context";
import { useServerEvent, useServerResync } from "@/components/server-events";
import { useAppearance } from "@/components/settings/appearance";
import { openModelPicker, selectedModelUnavailable, useModelSetup } from "@/components/setup-cta";
import { toggleAllDisclosures } from "@/components/disclosure-store";
import { latestTree } from "@/components/plan-block";
import { useSessionPlanOpening } from "@/components/session-plan-opening";
import type { SessionHeadingItem } from "@/components/session-outline";
import { jumpToSessionTarget } from "@/components/session-navigation";
import { nextProblemReady } from "@/components/practice-pause";
import { createCiteAction, type CitationEditTarget } from "@/components/citation-actions";
import type { CitationActions } from "@/components/citation-chip";
import { revealCitationSource } from "@/components/citation-source";
import { nativeSelectionAction, selectionActionsFor } from "@/components/selection-action-registry";
import { selectionToMarkdown } from "@/components/selection-markdown";
import { appendToSessionNotes } from "@/src/features/session-notes/ui";
import { ALL_FEATURE_SHORTCUTS, ALL_SELECTION_ACTIONS } from "@/src/features/client-registry";
import type { RightPanelTabId } from "@/components/registries/right-panel-tabs";
import type { AbortMode } from "@/components/abort-turn-dialog";
import type { SessionImage } from "@/components/session-overlay";
import type { ImageContent } from "@earendil-works/pi-ai";
import {
	activeProblemOccurrenceOf,
	activeProblemOf,
	buildAnswer,
	dismissedAnswer,
	DISCLOSURE_KINDS,
	DISCLOSURES,
	endsInFailedTurn,
	findPendingToolCall,
	firstTeachingStepByNode,
	kbdEventForAction as kbdEventForChat,
	malformedQuestionsOf,
	messageAnchorId,
	normalizePracticeMeta,
	parseDeepLinkQuery,
	pendingQuestionOf,
	phaseAt3,
	phaseTimeline,
	PRACTICE_WRAP_UP_TEXT,
	questionNeedsReveal,
	toolQuestionKind,
	type ChatKind,
	type DispatchJobStatus,
	type LhMessage,
	type LhViewMessage,
	type LhViewPart,
	type PracticeSessionMeta,
	type PracticeThinkingAction,
	type SessionPricing,
	type TurnUsage,
} from "@/src/core";
import {
	createChatSliceStore,
	type ChatActionsContextValue,
	type ChatTurnStatus,
} from "./ChatSessionContext";
import {
	cycleChatFields,
	escAbortTarget,
	initialPromptOwed,
	parseModelsRefusal,
	parseProviderKeyRefusal,
	retryFailedResponse,
} from "./chat-helpers";

function matchesShortcutBinding(event: KeyboardEvent, binding: string): boolean {
	const parts = binding.toLowerCase().split("+").map((p) => p.trim());
	const key = parts[parts.length - 1];
	const needMod = parts.includes("mod");
	const needShift = parts.includes("shift");
	const needAlt = parts.includes("alt");
	if (needMod && !(event.metaKey || event.ctrlKey)) return false;
	if (!needMod && (event.metaKey || event.ctrlKey)) return false;
	if (needShift !== event.shiftKey) return false;
	if (needAlt !== event.altKey) return false;
	return event.key.toLowerCase() === key;
}

export interface UseChatControllerArgs {
	chatId: string;
	title: string;
	initialMessages: LhMessage[];
	initialJobs?: DispatchJobStatus[];
	initialError?: string;
	initialPrompt?: string;
	initiallyInFlight?: boolean;
	initiallyCompacting?: boolean;
	initialConfigured?: boolean;
	initialPracticeMeta?: PracticeSessionMeta;
	kind: ChatKind;
	pathname: string;
}

export function useChatController({
	chatId,
	title,
	initialMessages,
	initialJobs,
	initialError,
	initialPrompt,
	initiallyInFlight,
	initiallyCompacting = false,
	initialConfigured = false,
	initialPracticeMeta,
	kind,
	pathname,
}: UseChatControllerArgs) {
	const reattachSettledRef = useRef<() => void>(() => {});
	const [selectedModel, setSelectedModel] = useState<string | undefined>();
	const submissionMounted = useRef(true);
	const canStartModelWork = useCallback(() => true, []);
	const [preparing, setPreparing] = useState(false);

	const {
		canonicalMessages,
		reconciliation,
		reconcile,
		readRecord,
		readStats,
		messages,
		replayDemoIds,
		activeMarkdownPartId,
		nativeMessages,
		hasConfirmedConversation,
		contextTokens,
		send,
		continueIfOwed,
		steer,
		steerQueue,
		submitAnswer,
		dismissQuestion,
		dismissProblem,
		questionDraft,
		questionImageDraft,
		saveQuestionDraft,
		status,
		evaluating,
		error,
		stop,
		clearError,
		resumeStream,
		setReattachSettled,
	} = useChatSession({ chatId, initialMessages, initialError, initiallyInFlight, selectedModel });

	const controller = useOptionalInteractionLayers();
	const sessionFindScopeRef = useRef<HTMLDivElement | null>(null);
	const pageFrameRef = useRef<HTMLDivElement>(null);
	const rightPanelRef = useRef<HTMLElement>(null);
	const surfaceTarget = usePageSurfaceBoundary({
		active: pathname === `/chat/${encodeURIComponent(chatId)}`,
		viewKey: chatId,
		bodyRef: sessionFindScopeRef,
		frameRef: pageFrameRef,
		panelRef: rightPanelRef,
		panelView: ["session", chatId],
	});

	const shape: "teaching" | "practice" = kind === "practice" ? "practice" : "teaching";
	const [preparationError, setPreparationError] = useState<string>();
	useEffect(() => { submissionMounted.current = true; return () => { submissionMounted.current = false; }; }, []);
	const submissionLive = useRef({ nativeMessages, surfaceTarget, ready: true });
	submissionLive.current = { nativeMessages, surfaceTarget, ready: true };
	const scrollContextRef = useRef<StickToBottomContext | null>(null);

	setReattachSettled(() => reattachSettledRef.current());

	const [turnInFlight, setTurnInFlight] = useState(initiallyInFlight ?? false);
	const [compacting, setCompacting] = useState(initiallyCompacting);
	const [practiceMeta, setPracticeMeta] = useState<PracticeSessionMeta>(() => normalizePracticeMeta(initialPracticeMeta));
	const updatePracticeMeta = useCallback((patch: Partial<PracticeSessionMeta>) => {
		setPracticeMeta((prev) => normalizePracticeMeta(patch, prev));
		void fetch(`/api/chats/${encodeURIComponent(chatId)}/practice`, {
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(patch),
		})
			.then(async (res) => {
				if (!res.ok) return;
				const data = (await res.json()) as { practiceMeta?: PracticeSessionMeta };
				if (data.practiceMeta) setPracticeMeta(normalizePracticeMeta(data.practiceMeta));
			})
			.catch(() => {});
	}, [chatId]);
	const [titleText, setTitleText] = useState(title);
	const [renaming, setRenaming] = useState(false);
	const [titleDraft, setTitleDraft] = useState("");
	const titleInputRef = useRef<HTMLInputElement | null>(null);
	const [setupOpen, setSetupOpen] = useState(false);
	const [abortAsk, setAbortAsk] = useState<AbortMode | null>(null);
	const abortAskRef = useRef<AbortMode | null>(null);
	abortAskRef.current = abortAsk;
	const closeAbortAsk = useCallback(() => { setAbortAsk(null); }, []);

	const [mermaidFocus, setMermaidFocus] = useState<string | null>(null);
	const [figureFocus, setFigureFocus] = useState<{ svg: string; inverted: boolean } | { image: SessionImage } | null>(null);
	const mermaidFocusRef = useRef(mermaidFocus); mermaidFocusRef.current = mermaidFocus;
	const figureFocusRef = useRef(figureFocus); figureFocusRef.current = figureFocus;
	const setupOpenRef = useRef(setupOpen); setupOpenRef.current = setupOpen;

	const [turns, setTurns] = useState<TurnUsage[]>([]);
	const [pricing, setPricing] = useState<SessionPricing | undefined>();
	const [coverageTick, setCoverageTick] = useState(0);
	const [jobs, setJobs] = useState<DispatchJobStatus[]>(() => initialJobs ?? []);
	const dispatchReturns = useMemo(() => savedDispatchReturns(canonicalMessages), [canonicalMessages]);
	const [dockReserve, setDockReserve] = useState(208);
	const [dockExitFloor, setDockExitFloor] = useState(0);
	const reportDockReserve = useCallback((height: number, exitFloor?: number) => {
		setDockReserve(height);
		if (exitFloor !== undefined) setDockExitFloor(floor => Math.max(floor, exitFloor));
	}, []);
	const clearDockExitFloor = useCallback(() => setDockExitFloor(0), []);

	// ── Right-panel tab state for the split-context RightPanelHost ──
	const [rightPanelState, setRightPanelState] = useState<{ activeTab: RightPanelTabId | null; focusKey: number }>({
		activeTab: null,
		focusKey: 0,
	});
	const openRightTab = useCallback((tab: RightPanelTabId, opts?: { focus?: boolean }) => {
		setRightPanelState((prev) => ({
			activeTab: tab,
			focusKey: opts?.focus ? prev.focusKey + 1 : prev.focusKey,
		}));
	}, []);
	const closeRightPanel = useCallback(() => {
		setRightPanelState((prev) => ({ ...prev, activeTab: null }));
	}, []);

	// ── Split-context external store ──
	const [store] = useState(() => createChatSliceStore({ messages, status: "idle", jobs, tree: null, rightPanel: rightPanelState }));
	const planTreeRaw = useMemo(() => latestTree(messages), [messages]);
	const stablePlanTreeRef = useRef<typeof planTreeRaw>(null);
	const stablePlanTreeKeyRef = useRef<string>("");
	const planTree = useMemo(() => {
		const key = planTreeRaw ? JSON.stringify(planTreeRaw) : "";
		if (key === stablePlanTreeKeyRef.current) return stablePlanTreeRef.current;
		stablePlanTreeKeyRef.current = key;
		stablePlanTreeRef.current = planTreeRaw;
		return planTreeRaw;
	}, [planTreeRaw]);

	const derivedChatStatus: ChatTurnStatus = compacting
		? "compacting"
		: status === "error"
			? "error"
			: (status === "submitted" || status === "streaming" || turnInFlight)
				? "streaming"
				: "idle";

	useEffect(() => {
		store.setState({
			messages,
			status: derivedChatStatus,
			jobs,
			tree: planTree,
			rightPanel: rightPanelState,
		});
	}, [store, messages, derivedChatStatus, jobs, planTree, rightPanelState]);

	const pending = findPendingToolCall(messages, pendingQuestionOf(nativeMessages));
	const malformedQuestions = malformedQuestionsOf(nativeMessages);
	const pendingRef = useRef(pending); pendingRef.current = pending;
	const activeProblem = activeProblemOf(nativeMessages);
	const activeProblemOccurrence = activeProblemOccurrenceOf(nativeMessages);
	const activeProblemRef = useRef(activeProblem); activeProblemRef.current = activeProblem;
	const localStream = status === "submitted" || status === "streaming";
	const localStreamRef = useRef(false); localStreamRef.current = localStream;
	const busy = localStream || turnInFlight || reconciliation !== "ready";
	const busyRef = useRef(busy); busyRef.current = busy;
	const turnInFlightRef = useRef(turnInFlight); turnInFlightRef.current = turnInFlight;
	const statusRef = useRef(status); statusRef.current = status;
	submissionLive.current.ready = !compacting && reconciliation === "ready";

	useEffect(() => {
		if (turnInFlight && (status === "submitted" || status === "streaming")) setTurnInFlight(false);
	}, [status, turnInFlight]);

	const attachToRunningTurn = useCallback(() => {
		setTurnInFlight(true);
		void resumeStream();
	}, [resumeStream]);

	const abortInFlightTurn = useCallback(() => {
		if (localStreamRef.current) stop();
		void fetch("/api/activity/abort", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ kind: "turn", id: chatId }),
		}).catch(() => {});
	}, [chatId, stop]);

	const hasPlan = planTree !== null;
	const { isOpen: planOpen, isRestored: planRestored, open: openPlan, close: closePlan, docked: planDocked, onDockChange: onPlanDockChange } =
		useSessionPlanOpening(surfaceTarget, hasPlan, !busy && reconciliation === "ready");
	const planOpenRef = useRef(planOpen); planOpenRef.current = planOpen;
	const closePlanRef = useRef(closePlan); closePlanRef.current = closePlan;
	const planTeachingSteps = useMemo(() => (planOpen ? firstTeachingStepByNode(messages) : null), [planOpen, messages]);
	const planNodeLink = (nodeId: string) => {
		const step = planTeachingSteps?.get(nodeId);
		if (step) return { href: `#${encodeURIComponent(messageAnchorId(step))}`, label: "Go to teaching step" };
	};
	const followPlanNode = (href: string, docked: boolean) => {
		if (!docked) closePlan();
		if (window.location.hash === href) window.dispatchEvent(new HashChangeEvent("hashchange"));
		else window.location.hash = href;
	};

	const requiresReveal = pending !== null && questionNeedsReveal(pending.tool, pending.input, phaseAt3(messages));
	const [readingThinkingSeed, setReadingThinkingSeed] = useState({ questionId: null as string | null, value: "", revision: 0 });
	const readingThinkingRef = useRef("");
	const applyReadingThinking = useCallback((v: string) => { readingThinkingRef.current = v; }, []);
	const clearReadingThinking = useCallback(() => {
		readingThinkingRef.current = "";
		setReadingThinkingSeed((prev) => ({ ...prev, value: "", revision: prev.revision + 1 }));
	}, []);
	const pendingQuestionId = pending?.key ?? null;
	useLayoutEffect(() => {
		const value = pendingQuestionId ? questionDraft(pendingQuestionId)?.readingThinking ?? "" : "";
		readingThinkingRef.current = value;
		setReadingThinkingSeed((prev) =>
			prev.questionId === pendingQuestionId && prev.value === value
				? prev
				: { questionId: pendingQuestionId, value, revision: prev.revision + 1 },
		);
	}, [pendingQuestionId, questionDraft]);

	const confirmAbort = useCallback(
		(mode: AbortMode) => {
			closeAbortAsk();
			if (mode === "turn") { abortInFlightTurn(); return; }
			if (mode === "problem") {
				const problem = activeProblemRef.current;
				if (!problem) return;
				void dismissProblem(problem.toolCallId);
				if (busyRef.current) abortInFlightTurn();
				return;
			}
			const p = pendingRef.current;
			if (p) {
				const question = (p.input as { question?: string } | null)?.question ?? "";
				const reading = readingThinkingRef.current.trim() || undefined;
				clearReadingThinking();
				const answer = dismissedAnswer(toolQuestionKind(p.tool), question);
				void dismissQuestion(p.toolCallId, reading ? { ...answer, readingThinking: reading } : answer, p.key);
				if (busyRef.current) abortInFlightTurn();
			}
		},
		[abortInFlightTurn, dismissQuestion, dismissProblem, closeAbortAsk, clearReadingThinking],
	);

	// Title rename
	const commitRename = useCallback(async (next: string) => {
		setRenaming(false);
		const t = next.trim();
		if (t === "" || t === titleText) return;
		try {
			const res = await fetch(`/api/chats/${chatId}`, {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ title: t }),
			});
			if (!res.ok) throw new Error(`rename failed: ${res.status}`);
			setTitleText(t);
			window.dispatchEvent(new CustomEvent("lh:chat-renamed", { detail: { id: chatId, title: t } }));
		} catch (err) {
			console.error("rename failed:", err);
		}
	}, [chatId, titleText]);

	useEffect(() => {
		if (renaming && titleInputRef.current) { titleInputRef.current.focus(); titleInputRef.current.select(); }
	}, [renaming]);

	useEffect(() => {
		const onRename = () => {
			if (!isShownOnPage(sessionFindScopeRef.current, controller)) return;
			setTitleDraft(titleText);
			setRenaming(true);
		};
		window.addEventListener("lh:kbd-rename-session", onRename);
		return () => window.removeEventListener("lh:kbd-rename-session", onRename);
	}, [titleText, controller]);

	useEffect(() => {
		const onRenamed = (e: Event) => {
			const { id, title: nextTitle } = (e as CustomEvent<{ id: string; title: string }>).detail;
			if (id === chatId) setTitleText((prev) => (nextTitle !== prev ? nextTitle : prev));
		};
		window.addEventListener("lh:chat-renamed", onRenamed);
		return () => window.removeEventListener("lh:chat-renamed", onRenamed);
	}, [chatId]);

	useEffect(() => {
		const onAbort = () => {
			if (!isShownOnPage(sessionFindScopeRef.current, controller)) return;
			const target = escAbortTarget({
				abortAsk: abortAskRef.current !== null,
				mermaidFocus: mermaidFocusRef.current !== null || figureFocusRef.current !== null,
				planOpen: planOpenRef.current && !planDocked.current,
				setupOpen: setupOpenRef.current,
				pending: pendingRef.current !== null,
				problem: activeProblemRef.current !== null,
				busy: busyRef.current,
			});
			if (target === "question") setAbortAsk("question");
			else if (target === "problem") setAbortAsk("problem");
			else if (target === "turn") setAbortAsk("turn");
			else if (target === "mermaid") setMermaidFocus(null);
			else if (target === "plan") closePlanRef.current();
		};
		window.addEventListener("lh:kbd-abort-turn", onAbort);
		return () => window.removeEventListener("lh:kbd-abort-turn", onAbort);
	}, [controller, planDocked]);

	// Mount continuation
	const mountContinuation = useRef(false);
	useEffect(() => {
		if (mountContinuation.current) return;
		mountContinuation.current = true;
		if (!turnInFlight && canStartModelWork()) continueIfOwed(initialMessages);
	}, []);

	const { expandByDefault } = useAppearance().appearance;
	useEffect(() => {
		const unsubscribes = DISCLOSURE_KINDS.map((k) => {
			const event = kbdEventForChat(DISCLOSURES[k].action);
			const onToggle = (request: Event) => {
				if (!isShownOnPage(sessionFindScopeRef.current, controller)) return;
				request.preventDefault();
				toggleAllDisclosures(k, expandByDefault[k]);
			};
			window.addEventListener(event, onToggle);
			return () => window.removeEventListener(event, onToggle);
		});
		return () => { for (const unsubscribe of unsubscribes) unsubscribe(); };
	}, [controller, expandByDefault]);

	const phases = useMemo(() => phaseTimeline(messages), [messages]);
	const [composerDraftRevision, setComposerDraftRevision] = useState(0);
	const refreshComposer = useCallback(() => setComposerDraftRevision((r) => r + 1), []);
	const textRef = useRef("");
	const composerInputRef = useRef<HTMLDivElement>(null);
	const composerEditRevision = useRef(0);
	const applyText = useCallback((v: string) => {
		textRef.current = v; composerEditRevision.current++;
		refreshComposer();
	}, [refreshComposer]);
	const recordComposerText = useCallback((v: string) => {
		textRef.current = v; composerEditRevision.current++;
	}, []);
	const { catalog, configured, zeroKeys } = useModelSetup(initialConfigured);
	const catalogRef = useRef(catalog); catalogRef.current = catalog;
	const recordSelectedModel = useCallback((model: string | undefined) => { setSelectedModel(model); }, []);
	const draftRef = useRef<string | null>(null);
	const openingDraftRef = useRef<string | null>(null);
	const [composerImageDraft, setComposerImageDraft] = useState(() => new ClipboardImageDraft());
	const composerClipboard = useLearnerImageClipboard(true, composerImageDraft, () => {
		const opening = preparing ? openingDraftRef.current : null;
		updateOpeningPromptAfterImageRemoval(chatId, opening ?? textRef.current.trim(), composerImageDraft);
	});
	const [openingError, setOpeningError] = useState<string>();

	const submitThinking = useCallback((text: string, action?: PracticeThinkingAction, images?: ImageContent[]) => {
		const problem = activeProblemRef.current;
		if (!problem || !canStartModelWork()) return;
		const occurrence = activeProblemOccurrenceOf(submissionLive.current.nativeMessages) ?? undefined;
		void send({
			type: "thinking",
			problemCallId: problem.toolCallId,
			text,
			...(action && action !== "submit" ? { action } : {}),
			...(images?.length ? { images } : {}),
			...(occurrence ? { occurrence } : {}),
		});
	}, [send, canStartModelWork]);

	const submitStructuredPractice = useCallback((submission: {
		format: "check" | "match";
		payload: Record<string, unknown>;
		passed: boolean;
		thinking?: string;
		summaryText: string;
	}) => {
		const problem = activeProblemRef.current;
		const occurrence = activeProblemOccurrenceOf(submissionLive.current.nativeMessages);
		if (!problem || !occurrence || !canStartModelWork() || busyRef.current || compacting) return;
		void send({
			type: "practice-structured-submit",
			problemCallId: occurrence.toolCallId,
			occurrence,
			...submission,
		});
	}, [send, canStartModelWork, compacting]);

	const wrapUpPractice = useCallback(() => {
		if (kind !== "practice" || busyRef.current || compacting || activeProblemRef.current || !canStartModelWork()) return;
		void send({ type: "text", text: PRACTICE_WRAP_UP_TEXT });
	}, [kind, compacting, send, canStartModelWork]);

	const activePracticeDock = useMemo(
		() => activeProblem
			? {
					toolCallId: activeProblem.toolCallId,
					toolName: activeProblemOccurrence?.toolName,
					input: activeProblem.input,
				}
			: null,
		[activeProblem, activeProblemOccurrence?.toolName],
	);

	const prepareBuiltin: PrepareBuiltinSubmission = ({ question, capture, isCurrent, captureImages }: BuiltinSubmissionCapture) => {
		const original = pending;
		if (!original || busyRef.current || compacting) return;
		const clipboard = captureImages?.();
		const occurrence = { messageId: original.messageId, contentIndex: original.contentIndex, toolCallId: original.toolCallId, toolName: original.tool };
		setPreparing(true);
		setPreparationError(undefined);
		void (async () => {
			try {
				await finishDictation();
				const raw = capture();
				const reading = readingThinkingRef.current;
				saveQuestionDraft(original.key, { readingThinking: reading });
				const encoded = await encodeClipboardImages(clipboard?.files ?? [], new AbortController().signal);
				const now = pendingQuestionOf(submissionLive.current.nativeMessages);
				if (!isCurrent() || busyRef.current || now?.messageId !== original.messageId || now.contentIndex !== original.contentIndex || now.toolCallId !== original.toolCallId || now.tool !== original.tool) return;
				const answer = buildAnswer(question, { ...raw, ...(requiresReveal && reading ? { readingThinking: reading } : {}) }, original.tool);
				const images = encoded.length ? (question.mode === "text" ? { answer: encoded } : { thinking: encoded }) : undefined;
				const input = { type: "answer" as const, toolCallId: original.toolCallId, occurrence, answer: { ...answer, ...(images ? { images } : {}) } };
				if (clipboard?.files.length && images) assertClipboardSubmissionFits(chatId, input);
				await send(input, () => { clipboard?.accepted(); }, original.key);
			} catch (err) {
				clipboard?.restore();
				setPreparationError(err instanceof Error ? err.message : "Could not prepare your answer.");
			} finally {
				setPreparing(false);
			}
		})();
	};

	const prepareThinking: PrepareThinkingSubmission = (capture, clear, captureImages) => {
		const occurrence = activeProblemOccurrenceOf(nativeMessages);
		if (!activeProblem || !occurrence || busyRef.current || compacting) return;
		const clipboard = captureImages?.();
		setPreparing(true);
		setPreparationError(undefined);
		void (async () => {
			let captured = "";
			let restoreText: RestoreClearedThinking | void;
			let accepted = false;
			try {
				await finishDictation();
				captured = capture();
				const encoded = await encodeClipboardImages(clipboard?.files ?? [], new AbortController().signal);
				if (busyRef.current || JSON.stringify(activeProblemOccurrenceOf(submissionLive.current.nativeMessages)) !== JSON.stringify(occurrence)) return;
				if (!captured.trim() && !encoded.length) {
					setPreparationError("Thinking text or images are required. Your input has been kept.");
					return;
				}
				const input = { type: "thinking" as const, problemCallId: occurrence.toolCallId, occurrence, text: captured, ...(encoded.length ? { images: encoded } : {}) };
				if (clipboard?.files.length && input.images) assertClipboardSubmissionFits(chatId, input);
				await send(input, () => { accepted = true; clipboard?.accepted(); }, undefined, () => {
					if (!accepted) { clipboard?.restore(); if (restoreText) restoreText(() => {}); }
				}, () => { restoreText = clear(captured); clipboard?.hide(); });
			} catch (err) {
				clipboard?.restore();
				setPreparationError(err instanceof Error ? err.message : "Could not prepare your thinking.");
			} finally {
				setPreparing(false);
			}
		})();
	};

	const prepareText = useCallback(async (supplied?: string, openingAccepted?: () => void, beforePost?: (captured: string) => boolean, captureImages?: CaptureClipboardSubmission): Promise<boolean> => {
		if (!surfaceTarget || pendingRef.current || activeProblemRef.current || compacting) return false;
		if (!busyRef.current && zeroKeys) { setSetupOpen(true); return false; }
		if (!busyRef.current && selectedModelUnavailable(catalog, selectedModel)) { openModelPicker(); return false; }
		const capturedRevision = composerEditRevision.current;
		const clipboard = captureImages?.();
		setPreparing(true);
		setPreparationError(undefined);
		let previewed = false, delivered = false;
		let clearedText: string | undefined;
		try {
			await finishDictation();
			const captured = supplied ?? textRef.current.trim();
			const encoded = await encodeClipboardImages(clipboard?.files ?? [], new AbortController().signal);
			if (!submissionLive.current.ready || pendingQuestionOf(submissionLive.current.nativeMessages) || activeProblemOf(submissionLive.current.nativeMessages)) return false;
			if (!captured.trim() && !encoded.length) return false;
			if (beforePost && !beforePost(captured)) return false;
			const input = { type: "text" as const, text: captured, ...(encoded.length ? { images: encoded } : {}) };
			if (clipboard?.files.length && input.images) assertClipboardSubmissionFits(chatId, input);
			draftRef.current = captured;
			const clearText = () => {
				if (isPathInputComposing(composerInputRef.current) || composerEditRevision.current !== capturedRevision || textRef.current.trim() !== captured) return;
				const previous = textRef.current;
				applyText("");
				return previous;
			};
			const preview = () => { previewed = true; clearedText = clearText(); clipboard?.hide(); };
			const accepted = () => { delivered = true; if (!previewed) clearText(); clipboard?.accepted(); openingAccepted?.(); };
			const settled = () => {
				if (previewed && !delivered && submissionMounted.current) {
					clipboard?.restore();
					const previous = clearedText;
					if (previous) {
						if (draftRef.current === captured) draftRef.current = null;
						afterPathInputComposition(composerInputRef.current, () => {
							if (submissionMounted.current) applyText(restoreSubmittedText(previous, textRef.current));
						});
					}
				}
			};
			if (busyRef.current) return await steer(captured, encoded.length ? encoded : undefined, accepted, settled, preview);
			return await send(input, accepted, undefined, settled, preview);
		} catch (err) {
			clipboard?.restore();
			setPreparationError(err instanceof Error ? err.message : "Could not send message.");
			return false;
		} finally {
			setPreparing(false);
		}
	}, [surfaceTarget, compacting, zeroKeys, catalog, selectedModel, chatId, applyText, steer, send]);

	const deliverOpeningPrompt = useCallback((prompt: string, options: { captureNative?: boolean; imageDraft?: ClipboardImageDraft; captureImages?: CaptureClipboardSubmission } = {}) => {
		let submitted = prompt;
		openingDraftRef.current = prompt;
		const stashAttempt = (text: string) => stashOpeningPrompt(chatId, text, true, options.imageDraft);
		if (!stashAttempt(prompt)) { setOpeningError(OPENING_PROMPT_FAILURE); return; }
		setOpeningError(undefined);
		draftRef.current = prompt;
		void prepareText(options.captureNative ? undefined : prompt, () => {
			clearOpeningPrompt(chatId);
			openingDraftRef.current = null;
			if (draftRef.current === submitted) draftRef.current = null;
		}, captured => {
			submitted = captured; openingDraftRef.current = captured;
			const saved = stashAttempt(captured);
			if (!saved) setOpeningError(OPENING_PROMPT_FAILURE);
			return saved;
		}, options.captureImages);
	}, [chatId, prepareText]);

	const sentInitial = useRef(false);
	useEffect(() => {
		if (sentInitial.current || !surfaceTarget) return;
		let live = true;
		queueMicrotask(() => {
			if (!live || sentInitial.current || !submissionMounted.current || submissionLive.current.surfaceTarget !== surfaceTarget || !findSurfaceBoundary(surfaceTarget)) return;
			sentInitial.current = true;
			const entry = readOpeningPromptEntry(chatId);
			const imageDraft = entry?.imageDraft;
			const missingImages = !imageDraft && !!entry?.imageCount;
			const prompt = entry && (imageDraft || missingImages) ? entry.text : initialPrompt || entry?.text || "";
			if (!initialPromptOwed(initialMessages, prompt, missingImages || !!imageDraft?.images.length)) {
				if (initialMessages.some(m => m.role === "user" || m.role === "assistant")) clearOpeningPrompt(chatId);
				return;
			}
			openingDraftRef.current = prompt;
			applyText(prompt);
			if (imageDraft) setComposerImageDraft(imageDraft);
			if (missingImages) { setOpeningError(OPENING_IMAGES_LOST); return; }
			if (entry?.attempted || initiallyInFlight) return;
			const openingImages = imageDraft && composerClipboard.captureFrom(imageDraft);
			deliverOpeningPrompt(prompt, { imageDraft, captureImages: openingImages ? () => openingImages : undefined });
		});
		return () => { live = false; };
	}, [chatId, initialPrompt, initialMessages, initiallyInFlight, surfaceTarget, deliverOpeningPrompt, applyText, composerClipboard]);

	useEffect(() => {
		if (!hasConfirmedConversation) return;
		clearOpeningPrompt(chatId);
		const opening = openingDraftRef.current;
		if (opening !== null && textRef.current === opening) {
			afterPathInputComposition(composerInputRef.current, () => {
				if (submissionMounted.current && textRef.current === opening) applyText("");
			});
		}
		if (draftRef.current === opening) draftRef.current = null;
		openingDraftRef.current = null;
		setOpeningError(undefined);
	}, [chatId, hasConfirmedConversation, applyText]);

	useEffect(() => {
		if (!error) return;
		const missing = parseModelsRefusal(error.message);
		const keyRefused = parseProviderKeyRefusal(error.message);
		if (!missing && !keyRefused) return;
		let cancelled = false;
		void (async () => {
			try { await readRecord({ isCurrent: () => !cancelled }); } catch {}
			if (cancelled) return;
			afterPathInputComposition(composerInputRef.current, () => {
				if (cancelled) return;
				if (draftRef.current !== null) {
					if (!textRef.current) applyText(draftRef.current);
					draftRef.current = null;
				}
				clearError();
				if (keyRefused && catalogRef.current?.providers.some((p) => p.keyPresent)) openModelPicker();
				else setSetupOpen(true);
			});
		})();
		return () => { cancelled = true; };
	}, [error, chatId, readRecord, applyText, clearError]);

	useFieldCycle(cycleChatFields);
	const recording = useDictation({ append: (t) => { applyText(joinDictation(textRef.current, t)); } });
	const dictation: Dictation = {
		...recording,
		phase: recording.destinationId === "main" ? recording.phase : "idle",
		active: recording.destinationId === "main" && recording.active,
		error: recording.destinationId === "main" ? recording.error : null,
		blocked: recording.destinationId !== "main" && recording.active,
	};
	const dictationWasActiveRef = useRef(false);
	useEffect(() => {
		if (dictation.active) { dictationWasActiveRef.current = true; }
		else if (dictationWasActiveRef.current) {
			dictationWasActiveRef.current = false;
			if (!rightPanelOrigin(document.activeElement) && isInteractionScopeEligible(composerInputRef.current, controller)) composerInputRef.current!.focus();
		}
	}, [dictation.active, controller]);

	// Wire ALL_FEATURE_SHORTCUTS declaratively
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.isComposing) return;
			if (!isShownOnPage(sessionFindScopeRef.current, controller)) return;
			for (const shortcut of ALL_FEATURE_SHORTCUTS) {
				if (matchesShortcutBinding(event, shortcut.binding)) {
					shortcut.run({ openRightTab: (tabId, opts) => openRightTab(tabId, opts) });
					event.preventDefault();
					return;
				}
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [controller, openRightTab]);

	const [transcriptElement, setTranscriptElement] = useState<HTMLElement | null>(null);
	const [citationEdit, setCitationEdit] = useState<CitationEditTarget | null>(null);
	const lastCiteInputRef = useRef<HTMLElement | null>(null);
	const citeInput = useCallback(() => {
		const fields = cycleChatFields();
		return fields.find((field) => field === lastCiteInputRef.current) ?? fields[0] ?? composerInputRef.current;
	}, []);
	useEffect(() => {
		const remember = (event: FocusEvent) => {
			const input = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-file-path-input]") : null;
			if (input && cycleChatFields().includes(input)) lastCiteInputRef.current = input;
		};
		document.addEventListener("focusin", remember);
		return () => document.removeEventListener("focusin", remember);
	}, []);

	const citeAction = useMemo(
		() => createCiteAction({ chatId, composer: citeInput, openEditor: setCitationEdit }),
		[chatId, citeInput],
	);
	const featureSelectionActions = useMemo(
		() => ALL_SELECTION_ACTIONS.map((action) =>
			nativeSelectionAction({
				id: action.id,
				name: action.label,
				ariaLabel: action.label,
				icon: StickyNoteIcon,
				onSelect(capture) {
					const md = selectionToMarkdown(capture)?.trim() ?? "";
					const text = md || "";
					if (!text) return false;
					void action.run({ chatId, text, markdown: md, messageId: capture.messageId });
					if (action.id === "add-to-notes") openRightTab("notes", { focus: false });
					return true;
				},
			}),
		),
		[chatId, openRightTab],
	);
	const selectionActions = useMemo(
		() => selectionActionsFor([citeAction, ...featureSelectionActions]),
		[citeAction, featureSelectionActions],
	);

	const router = useRouter();
	const transcriptElementRef = useRef<HTMLElement | null>(null);
	transcriptElementRef.current = transcriptElement;
	const citationActions = useMemo<CitationActions>(() => ({
		editComment: (citation, source) => setCitationEdit({
			citation,
			link: source.link,
			start: source.start,
			host: source.host,
			input: source.host.closest<HTMLElement>("[data-file-path-input]") ?? undefined,
		}),
		openSource: (citation) => {
			const context = scrollContextRef.current;
			revealCitationSource({
				transcript: transcriptElementRef.current,
				scroll: context ? { scrollRef: context.scrollRef, stopScroll: context.stopScroll } : null,
				citation,
				currentChatId: chatId,
				navigate: (href) => router.push(href),
			});
		},
	}), [chatId, router]);

	const retryable = (status === "ready" || status === "error") && !busy && !compacting && endsInFailedTurn(nativeMessages);
	const retryFailedTurn = useCallback(() => { retryFailedResponse(send, draftRef); }, [send]);
	const sendAllowed = reconciliation === "ready" && !pending && !activeProblem && !compacting && !preparing;
	const nextReady = nextProblemReady({ shape, idle: !pending && !activeProblem && !compacting && !busy, messages: nativeMessages });
	const sendNext = useCallback(() => {
		if (!nextReady || preparing) return;
		if (openingDraftRef.current === null && composerClipboard.images.length) {
			void prepareText(undefined, undefined, undefined, composerClipboard.capture);
			return;
		}
		void send({ type: "next" });
	}, [nextReady, send, preparing, composerClipboard, prepareText]);

	const syncFromServer = useCallback(async () => {
		const record = await readRecord().catch(() => undefined);
		if (!record) return;
		if (Array.isArray(record.turns)) setTurns(record.turns);
		setPricing(record.pricing);
		if (!record.turnInFlight) continueIfOwed(record.messages);
	}, [readRecord, continueIfOwed]);
	reattachSettledRef.current = () => { setTurnInFlight(false); void syncFromServer(); };

	const adoptAppendOnly = useCallback(async () => {
		try { await readRecord({ adoption: "append" }); } catch {}
	}, [readRecord]);

	const turnStartStatusRef = useRef(status);
	const adoptionWindowOpenRef = useRef(false);
	const turnStartTimerRefs = useRef<ReturnType<typeof setTimeout>[]>([]);
	useEffect(() => {
		const was = turnStartStatusRef.current;
		turnStartStatusRef.current = status;
		if (was === "submitted" || status !== "submitted") return;
		adoptionWindowOpenRef.current = true;
		const timers = [400, 1000, 2000].map((ms) =>
			setTimeout(() => { if (adoptionWindowOpenRef.current) void adoptAppendOnly(); }, ms),
		);
		timers.forEach((t) => { turnStartTimerRefs.current.push(t); });
	}, [status, adoptAppendOnly]);
	useEffect(() => {
		const timers = turnStartTimerRefs;
		return () => { adoptionWindowOpenRef.current = false; timers.current.forEach(clearTimeout); timers.current = []; };
	}, []);

	const statsRequest = useRef<AbortController | null>(null);
	const syncTurns = useCallback(async () => {
		statsRequest.current?.abort();
		const request = new AbortController();
		statsRequest.current = request;
		try {
			const stats = await readStats(request.signal);
			if (!stats || request.signal.aborted) return;
			if (Array.isArray(stats.turns)) setTurns(stats.turns);
			setPricing(stats.pricing);
		} catch {} finally {
			if (statsRequest.current === request) statsRequest.current = null;
		}
	}, [readStats]);
	useEffect(() => { void syncTurns(); return () => statsRequest.current?.abort(); }, [syncTurns]);

	const settleAnnouncedRef = useRef(false);
	const prevStatusRef = useRef(status);
	useEffect(() => {
		const transitioned = prevStatusRef.current !== "ready" && status === "ready";
		prevStatusRef.current = status;
		if (!transitioned) return;
		void syncTurns();
		setCoverageTick((t) => t + 1);
		if (settleAnnouncedRef.current) { settleAnnouncedRef.current = false; void syncFromServer(); }
	}, [status, syncTurns, syncFromServer]);

	const prevErrorStatusRef = useRef(status);
	useEffect(() => {
		const was = prevErrorStatusRef.current;
		prevErrorStatusRef.current = status;
		if (was === "error" || status !== "error") return;
		let cancelled = false;
		void (async () => {
			try {
				const record = await readRecord({ adoption: "none", isCurrent: () => !cancelled });
				if (!record) return;
				if (record.turnInFlight === true) setTurnInFlight(true);
				else void syncFromServer();
			} catch {}
		})();
		return () => { cancelled = true; };
	}, [status, readRecord, syncFromServer]);

	const jobStatusRef = useRef<Map<string, string>>(new Map());
	const pendingSyncRef = useRef(false);
	const fetchDebounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const fetchJobsRef = useRef<() => void>(() => {});
	const fetchJobs = useCallback(async () => {
		try {
			const res = await fetch(`/api/jobs?chatId=${encodeURIComponent(chatId)}`);
			if (!res.ok) return;
			const data = (await res.json()) as { jobs?: DispatchJobStatus[]; turnInFlight?: boolean };
			const list = data.jobs ?? [];
			for (const j of list) {
				const prev = jobStatusRef.current.get(j.id);
				if (prev === "running" && j.status !== "running") {
					if (localStreamRef.current || data.turnInFlight === true) {
						pendingSyncRef.current = true;
						void adoptAppendOnly();
					} else void syncFromServer();
				}
				jobStatusRef.current.set(j.id, j.status);
			}
			if (pendingSyncRef.current && !localStreamRef.current && data.turnInFlight !== true) {
				pendingSyncRef.current = false;
				void syncFromServer();
			}
			setJobs(list);
		} catch {}
	}, [chatId, syncFromServer, adoptAppendOnly]);
	fetchJobsRef.current = () => void fetchJobs();
	useEffect(() => { void fetchJobs(); }, [fetchJobs]);
	useServerEvent("jobs-changed", (p) => {
		if (p.chatId != null && p.chatId !== chatId) return;
		if (fetchDebounceRef.current) clearTimeout(fetchDebounceRef.current);
		fetchDebounceRef.current = setTimeout(() => { fetchDebounceRef.current = undefined; fetchJobsRef.current(); }, 250);
	});
	useServerResync(() => fetchJobsRef.current());
	useEffect(() => () => { if (fetchDebounceRef.current) clearTimeout(fetchDebounceRef.current); }, []);

	useServerEvent("turn-started", (p) => {
		if (p.chatId !== chatId || localStreamRef.current || turnInFlightRef.current) return;
		attachToRunningTurn();
	});
	useServerEvent("turn-settled", (p) => {
		if (p.chatId !== chatId) return;
		if (localStreamRef.current) { settleAnnouncedRef.current = true; return; }
		if (turnInFlightRef.current) {
			if (statusRef.current === "error") { setTurnInFlight(false); clearError(); void syncFromServer(); }
			return;
		}
		void syncFromServer();
	});
	useServerEvent("compaction-changed", (p) => { if (p.chatId === chatId) setCompacting(p.running); });
	useServerEvent("record-changed", (p) => {
		if (p.chatId !== chatId || localStreamRef.current || turnInFlightRef.current) return;
		void syncFromServer();
	});

	const onSend = useCallback(() => {
		if (!isShownOnPage(sessionFindScopeRef.current, controller) || preparing) return;
		if (openingDraftRef.current !== null) {
			deliverOpeningPrompt(textRef.current.trim(), { captureNative: true, imageDraft: composerImageDraft, captureImages: composerClipboard.capture });
			return;
		}
		void prepareText(undefined, undefined, undefined, composerClipboard.capture);
	}, [controller, preparing, deliverOpeningPrompt, composerImageDraft, composerClipboard, prepareText]);

	const outlineButtonRef = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		const shortcut = kbdEventForChat("open-session-structure");
		const onShortcut = (event: Event) => {
			const opener = outlineButtonRef.current;
			if (!opener || !isShownOnPage(opener, controller)) return;
			opener.click();
			event.preventDefault();
		};
		window.addEventListener(shortcut, onShortcut);
		return () => window.removeEventListener(shortcut, onShortcut);
	}, [controller]);

	// ── Outline jumps: scroll the transcript scroller to the target and flash
	// it (the same arrival band citation jumps paint). Plan strands resolve
	// through firstTeachingStepByNode — the anchors the transcript stamps. ──
	const planJumpTargets = useMemo(() => {
		if (!planTree) return new Map<string, string>();
		const steps = firstTeachingStepByNode(messages);
		const targets = new Map<string, string>();
		for (const node of planTree.nodes) {
			const target = steps.get(node.id);
			if (target) targets.set(node.id, target);
		}
		return targets;
	}, [planTree, messages]);

	const transcriptScope = useCallback(
		() => scrollContextRef.current?.scrollRef.current ?? sessionFindScopeRef.current,
		[],
	);
	const jumpToElement = useCallback((el: HTMLElement | null) => {
		const context = scrollContextRef.current;
		const scope = context?.scrollRef.current ?? sessionFindScopeRef.current;
		if (!el || !scope) return;
		jumpToSessionTarget(el, scope, context);
	}, []);

	const onJumpMessage = useCallback((messageId: string) => {
		const scope = transcriptScope();
		if (!scope) return;
		const el =
			scope.querySelector<HTMLElement>(`[id="${CSS.escape(messageAnchorId(messageId))}"]`) ??
			scope.querySelector<HTMLElement>(`[data-source-message-id="${CSS.escape(messageId)}"]`);
		jumpToElement(el);
	}, [jumpToElement, transcriptScope]);

	const onJumpHeading = useCallback((heading: SessionHeadingItem) => {
		const scope = transcriptScope();
		if (!scope) return;
		const passages = Array.from(scope.querySelectorAll<HTMLElement>(`[data-source-message-id="${CSS.escape(heading.messageId)}"]`));
		const headings = passages.flatMap((el) => Array.from(el.querySelectorAll<HTMLElement>("h1, h2, h3, h4")));
		const target =
			headings[heading.indexInMessage] ??
			scope.querySelector<HTMLElement>(`[id="${CSS.escape(messageAnchorId(heading.messageId))}"]`) ??
			passages[0] ??
			null;
		jumpToElement(target);
	}, [jumpToElement, transcriptScope]);

	const onJumpCard = useCallback((cardId: string) => {
		let attempts = 0;
		let clicked = false;
		const tryJump = () => {
			const scope = transcriptScope();
			const el = scope?.querySelector<HTMLElement>(`[data-answered-card="${CSS.escape(cardId)}"]`) ?? null;
			if (el && el.getAttribute("aria-expanded") !== "false") {
				jumpToElement(el);
				return;
			}
			// A collapsed answered card renders as its bar button; opening it
			// re-renders the full card, which the next frames then jump to.
			if (el && !clicked) {
				clicked = true;
				el.click();
			}
			if (++attempts < 12) window.requestAnimationFrame(tryJump);
			else if (el) jumpToElement(el);
		};
		window.requestAnimationFrame(tryJump);
	}, [jumpToElement, transcriptScope]);

	// ── Deep links (?msg= / ?panel=notes): land once, then strip the query so
	// a reload does not re-jump/re-open. Notes are one document per chat (the
	// optional &note= is accepted for forward compatibility); opening the tab
	// with focus selects/focuses that document's editor.
	const deepLinkHandledRef = useRef("");
	useEffect(() => {
		if (typeof window === "undefined") return;
		const parsed = parseDeepLinkQuery(window.location.search);
		if (!parsed.msg && parsed.panel !== "notes") return;
		const handledKey = `${chatId}:${parsed.msg ?? ""}:${parsed.panel ?? ""}:${parsed.note ?? ""}`;
		const url = new URL(window.location.href);
		const cleanQuery = () => {
			url.searchParams.delete("msg");
			url.searchParams.delete("panel");
			url.searchParams.delete("note");
			window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
		};
		if (parsed.panel === "notes" && deepLinkHandledRef.current !== handledKey) {
			deepLinkHandledRef.current = handledKey;
			openRightTab("notes", { focus: true });
		}
		if (!parsed.msg) {
			cleanQuery();
			return;
		}
		let cancelled = false;
		let attempts = 0;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const tryJump = () => {
			if (cancelled) return;
			const scope = transcriptScope();
			const el =
				scope?.querySelector<HTMLElement>(`[id="${CSS.escape(messageAnchorId(parsed.msg!))}"]`) ??
				scope?.querySelector<HTMLElement>(`[data-source-message-id="${CSS.escape(parsed.msg!)}"]`) ??
				null;
			if (el) {
				deepLinkHandledRef.current = handledKey;
				onJumpMessage(parsed.msg!);
				cleanQuery();
				return;
			}
			if (++attempts < 150) timer = setTimeout(tryJump, 64);
			else cleanQuery();
		};
		tryJump();
		return () => {
			cancelled = true;
			if (timer !== undefined) clearTimeout(timer);
		};
	}, [chatId, messages, onJumpMessage, openRightTab, transcriptScope]);

	// ── Referentially stable ChatActionsContext value (NEVER changes on token stream) ──
	const latestRef = useRef({
		syncFromServer,
		prepareText,
		send,
		steer,
		dismissQuestion,
		openRightTab,
		closeRightPanel,
		kind,
	});
	latestRef.current = { syncFromServer, prepareText, send, steer, dismissQuestion, openRightTab, closeRightPanel, kind };

	const chatActions = useMemo<ChatActionsContextValue>(() => ({
		chatId,
		kind: kind === "practice" ? "practice" : "teach",
		syncFromServer: () => latestRef.current.syncFromServer(),
		sendText: (text: string) => { void latestRef.current.prepareText(text); },
		openSetup: () => setSetupOpen(true),
		sendMessage: async (text: string) => { await latestRef.current.prepareText(text); },
		addToolOutput: async (toolCallId: string, output: unknown) => {
			await latestRef.current.send({ type: "answer", toolCallId, answer: output } as never);
		},
		dismissQuestion: async (toolCallId: string) => {
			await latestRef.current.dismissQuestion(toolCallId, dismissedAnswer("ask", ""));
		},
		steer: async (text: string) => {
			await latestRef.current.steer(text);
		},
		openRightTab: (tab, opts) => latestRef.current.openRightTab(tab, opts),
		closeRightPanel: () => latestRef.current.closeRightPanel(),
	}), [chatId, kind]);

	const clearDraftRef = useCallback(() => { draftRef.current = null; }, []);

	const submitPendingAnswer = useCallback((output: Parameters<typeof submitAnswer>[2]) => {
		if (!pending || !canStartModelWork()) return;
		saveQuestionDraft(pending.key, { readingThinking: readingThinkingRef.current });
		const reading = readingThinkingRef.current.trim() || undefined;
		submitAnswer(pending.tool, pending.toolCallId, reading ? { ...output, readingThinking: reading } : output, pending.key);
	}, [pending, canStartModelWork, saveQuestionDraft, submitAnswer]);

	const mermaidContextValue = useMemo(() => ({
		openMermaid: setMermaidFocus,
		openFigure: (svg: string, inverted: boolean) => setFigureFocus({ svg, inverted }),
		openImage: (image: SessionImage) => setFigureFocus({ image }),
	}), []);

	return {
		store,
		chatActions,
		mermaidContextValue,
		citationActions,
		controller,
		surfaceTarget,
		shape,
		sessionFindScopeRef,
		pageFrameRef,
		rightPanelRef,
		scrollContextRef,
		canonicalMessages,
		nativeMessages,
		messages,
		replayDemoIds,
		activeMarkdownPartId,
		reconciliation,
		reconcile,
		contextTokens,
		steerQueue,
		questionDraft,
		questionImageDraft,
		saveQuestionDraft,
		status,
		evaluating,
		error,
		turnInFlight,
		compacting,
		preparing,
		preparationError,
		openingError,
		retryable,
		retryFailedTurn,
		send,
		sendAllowed,
		busy,
		pending,
		malformedQuestions,
		activeProblem,
		activeProblemOccurrence,
		activePracticeDock,
		practiceMeta,
		updatePracticeMeta,
		wrapUpPractice,
		requiresReveal,
		readingThinkingSeed,
		applyReadingThinking,
		submitThinking,
		submitStructuredPractice,
		submitPendingAnswer,
		prepareBuiltin,
		prepareThinking,
		phases,
		turns,
		pricing,
		coverageTick,
		jobs,
		dispatchReturns,
		dockReserve,
		dockExitFloor,
		reportDockReserve,
		clearDockExitFloor,
		setDockExitFloor,
		titleText,
		renaming,
		setRenaming,
		titleDraft,
		setTitleDraft,
		titleInputRef,
		commitRename,
		setupOpen,
		setSetupOpen,
		configured,
		zeroKeys,
		abortAsk,
		closeAbortAsk,
		confirmAbort,
		abortInFlightTurn,
		mermaidFocus,
		setMermaidFocus,
		figureFocus,
		setFigureFocus,
		planTree,
		hasPlan,
		planOpen,
		planRestored,
		openPlan,
		closePlan,
		onPlanDockChange,
		planNodeLink,
		followPlanNode,
		rightPanelState,
		openRightTab,
		closeRightPanel,
		outlineButtonRef,
		planJumpTargets,
		onJumpMessage,
		onJumpHeading,
		onJumpCard,
		transcriptElement,
		setTranscriptElement,
		selectionActions,
		citationEdit,
		setCitationEdit,
		citeInput,
		textRef,
		composerInputRef,
		composerClipboard,
		composerDraftRevision,
		recordComposerText,
		recordSelectedModel,
		dictation,
		nextReady,
		sendNext,
		onSend,
		clearDraftRef,
	};
}
