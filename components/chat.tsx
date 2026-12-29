"use client";

import { createContext, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { useChatSession } from "@/components/session";
import { SessionKindTag } from "./session-kind-icon";
import { assertClipboardSubmissionFits, encodeClipboardImages, restoreSubmittedText, type BuiltinSubmissionCapture, type CaptureClipboardSubmission, type PrepareBuiltinSubmission, type PrepareThinkingSubmission, type RestoreClearedThinking } from "./submission-adapters";
import { ClipboardImageDraft } from "./clipboard-images";
import { afterPathInputComposition, isPathInputComposing } from "./path-input";
import { useLearnerImageClipboard } from "./learner-image-clipboard";
import { SubmittedImages } from "./submitted-images";
import { usePageSurfaceBoundary, SurfaceRegion } from "./page-surfaces";
import { findSurfaceBoundary, type SurfaceTarget } from "./surface-targets";
import { RightPanelRegion, RightPanelRevealButton } from "./right-panel";
import { rightPanelOrigin } from "./right-panel-state";
import { activeProblemOccurrenceOf, buildAnswer, nativeSubmissionDraftKey, toClientQuestion, type QuestionData } from "@/src/core";
import { ComposerModelDisplay } from "./model-picker";
import { parseSessionSeed } from "./session-seed";
import { visibleQueuedSteers } from "@/components/session-core";
import { SetupDialog } from "@/components/setup-dialog";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";
import { useModelSetup, selectedModelUnavailable, openModelPicker, ZeroKeysPill } from "@/components/setup-cta";
import { useStickToBottomContext, type StickToBottomContext } from "use-stick-to-bottom";
import {
	Conversation,
	ConversationContent,
	ConversationEmptyState,
	ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import { Message, MessageContent, MessageResponse } from "@/components/ai-elements/message";
import { PathText } from "@/components/file-path-chip";
import { Reasoning, ReasoningContent, ReasoningTrigger } from "@/components/ai-elements/reasoning";
import { artifactRenderers, artifactTranscriptKind, showsSettledArtifact } from "@/components/artifacts";
import { getQuestionRenderer } from "@/components/registries/question-renderers";
import { appendToSessionNotes, SessionNotesPanel } from "@/components/session-notes";
import { selectionToMarkdown } from "@/components/selection-markdown";
import type { CodingQuestionToolInput } from "@/src/features/coding-questions/contract";
import type { CodingTestResult } from "@/src/features/coding-questions/test-result";
import { AnsweredCard } from "@/components/answered-card";
import { MalformedQuestion } from "@/components/malformed-question";
import { describeSubagentSteer, SubagentSteerCard } from "@/components/artifacts/steer-card";
import { ChatSessionComposer } from "@/components/composer";
import { useEnterSubmits } from "@/components/enter-submits";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { dockStateKey } from "@/components/dock-state-key";
import { clearOpeningPrompt, readOpeningPromptEntry, stashOpeningPrompt, updateOpeningPromptAfterImageRemoval, OPENING_IMAGES_LOST, OPENING_PROMPT_FAILURE } from "@/components/opening-prompt";
import { forwardDockWheel, useDockHeight } from "@/components/dock-height";
import { createDockMorph, createDockWidthMorph } from "@/components/dock-morph";
import { useAppearance } from "@/components/settings/appearance";
import { dockContainerMax, layoutFontKey, questionCardGeometry, rootRem, type QuestionLayout } from "@/components/question-layout";
import { QueuedSteersBody, type QueuedSteerLine } from "@/components/queued-steers";
import { DictationBar, finishDictation, joinDictation, useDictation, type Dictation } from "@/components/dictation";
import { TopBarRecordingSign } from "@/components/recording-sign";
import { useFieldCycle } from "@/components/field-cycle";
import { useOptionalInteractionLayers } from "./interaction-layers";
import { isInteractionScopeEligible, isShownOnPage } from "./input-focus";
import { JobsContext, SavedDispatchReturnsContext, savedDispatchReturns } from "@/components/jobs-context";
import { StatsBar } from "@/components/stats-bar";
import { useServerEvent, useServerResync } from "@/components/server-events";
import {
	isProviderKeyRefusal,
	firstSourceTextParts,
	firstTeachingStepByNode,
	cliContextWindowOf,
	messageAnchorId,
	sourceTextJumpId,
	textPartMessageId,
	kbdEventForAction as kbdEventForChat,
	DISCLOSURE_KINDS,
	DISCLOSURES,
	type ChatInput,
	type ChatSettings,
	type LhMessage,
	type LhViewMessage,
	type LhViewPart,
	type ModelSlotName,
} from "@/src/core";
import { PlanBlock, PlanPopup, SessionPlanPopup, latestTree } from "@/components/plan-block";
import { PlanMarginalia, planExists } from "@/components/plan-window";
import { useSessionPlanOpening } from "./session-plan-opening";
import { MermaidOverlay, SessionMermaidContext, type SessionImage } from "@/components/session-overlay";
import { AbortTurnDialog, type AbortMode } from "@/components/abort-turn-dialog";
import { ArrowRightIcon, ListTreeIcon, StickyNoteIcon, WaypointsIcon } from "lucide-react";
import type { PlanBlockData } from "@/src/core";
import { QuestionDock } from "@/components/question-dock";
import { SessionFind } from "@/components/session-find";
import { jumpToSessionTarget, resolveOverviewTarget, SessionMessageNavigation } from "@/components/session-navigation";
import { turnEntryPoints, type OverviewDestination } from "./session-overview-model";
import { SessionStructureTab, useSessionStructureFilters, useSessionStructurePanel } from "./session-structure-panel";
import { SelectionToolbar } from "@/components/selection-toolbar";
import { nativeSelectionAction, selectionActionsFor } from "@/components/selection-action-registry";
import { createCiteAction, type CitationEditTarget } from "@/components/citation-actions";
import { CitationActionsContext, type CitationActions } from "@/components/citation-chip";
import { CitationCommentPopover } from "@/components/citation-comment-popover";
import { revealCitationSource } from "@/components/citation-source";
import { useRouter } from "next/navigation";
import { PracticeDock } from "@/components/practice-dock";
import { nextProblemReady } from "@/components/practice-pause";
import { ThinkingCard, ProblemCard, type PracticeThinkingData } from "@/components/practice-cards";
import { GraphContextCard, type GraphContextData } from "@/components/graph-context-card";
import { TopBar } from "@/components/top-bar";
import { type NativeQuestionViewState, type ViewReaderRef } from "./session-view-readers";
import type { ChatKind, DispatchJobStatus, Phase3, QuestionAnswerData, QuestionFormDraft, TurnUsage, SessionPricing } from "@/src/core";
import { isSubagentSteer, newestLearnerTurnFrom, transcriptTeachingCut } from "./transcript-rows";
import { renderTranscriptFlow, type TranscriptEntry, type TranscriptEntryKind, type TranscriptGroup } from "./transcript-flow";
import { TranscriptNote, TranscriptWorkingNote, transcriptLearnerSurfaceClass } from "./transcript-entry";
import { transcriptEntryIdentity } from "./transcript-entry-identity";
import { useDemoTranscriptRows, useRestoredDemoPanels } from "./demo-transcript";
import { readingThinkingEntry } from "./thinking-block";
import { PhaseDivider } from "@/components/phase-divider";
import {
	CompactionCutDivider,
	CompactionMomentDivider,
	type CompactionDividerData,
} from "@/components/compaction-divider";
import { CoverageRing } from "@/components/extraction-coverage";
import { Button } from "@/components/ui/button";
import {
	activeProblemOf,
	pendingQuestionOf,
	malformedQuestionsOf,
	dismissedAnswer,
	endsInFailedTurn, hasPendingAcpLearnerWriteFailure,
	findPendingToolCall,
	phaseAt3,
	phaseTimeline,
	toolQuestionKind,
	questionNeedsReveal,
} from "@/src/core";
import { ReadingThinkingField } from "@/components/reading-thinking";
import { toggleAllDisclosures } from "@/components/disclosure-store";

/**
 * Width tokens (wave-5 reskin, owner decision): the teaching PROSE spans the
 * full session width with a thin px-6 margin; the composer/question DOCK is
 * deliberately narrower (~46rem centered) per the reference. Same ELEMENT,
 * same place — width polish only.
 *
 * Transcript width (Appearance, session-appearance-layout): an optional cap
 * on the whole transcript, centered (globals.css .lh-transcript-column).
 * Full (unset) is exactly the full-bleed column above.
 */
const COLUMN = "lh-transcript-column mx-auto w-full";
const DOCK = "lh-chat-dock mx-auto w-full max-w-[46rem] px-4";
// The DOCK container's fixed width (46rem, questionCardGeometry at the
// root font size — with its horizontal chrome, px-4 + the shell's 1px
// borders: an adapted card's content width plus that chrome is the
// container's max width) and the plan marginalia's
// geometry (owner, plan-placement round): the bare diagram sits in the
// dock band's RIGHT flank — MARGIN_GAP from the DOCK container's edge and
// the same from the column's right edge. The box width is pure CSS, so
// the diagram shrinks CONTINUOUSLY with the flank; MARGIN_MIN_W is only
// the fade floor (owner, resize round) — below it the marginalia fades
// out over the normal transition instead of popping away, and it stays
// mounted while the question owns the band so widening fades it back.
const MARGIN_GAP = 16;
const MARGIN_MIN_W = 220;
// The dock overlay's gradient band (h-24) — part of the reserved tail.
const GRADIENT_H = 96;
// Fold thresholds (owner, scroll round 1, tuned round 3): pixel distance
// from the bottom — position, not velocity. Leave the bottom → the box
// folds (visual only); reach it again → it re-opens. 96 (was 64, owner
// round 3) tolerates a small peek upward without folding; the dead band
// vs EXPAND_DIST absorbs trackpad drift.
const COLLAPSE_DIST = 96;
const EXPAND_DIST = 16;

/**
 * Server-sync channel for artifact renderers: the CENTRAL jobs poll in Chat
 * calls syncFromServer() when a background job settles — the wake turn's
 * steer + response are already persisted by then, so fresh messages replace
 * local state in one pull. sendText feeds the demo error-fix loop.
 * (contracts.ts "THE ASYNC PROTOCOL" §4.)
 */
export const ChatActionsContext = createContext<{
	chatId: string;
	syncFromServer: () => Promise<void>;
	/** Send a user message into the session (demo error-fix loop, W6). */
	sendText: (text: string) => void;
	/** Opens the model setup dialog (BYOK, 2026-09-22): refused job cards
	 *  deep-link into the same SetupDialog the send interception uses. */
	openSetup: () => void;
} | null>(null);

/** The BYOK refusal envelope from the transport's error text: the
 *  DefaultChatTransport throws the 503 body VERBATIM as the error message,
 *  so the machine-readable {code, missing} shape survives to here. Real
 *  errors (any other text) read as null and keep the honest banner.
 *  Exported pure for tests. */
export function parseModelsRefusal(message: string | undefined): ModelSlotName[] | null {
	if (!message) return null;
	try {
		const body = JSON.parse(message) as { code?: unknown; missing?: unknown };
		if (body.code === "models_not_configured" && Array.isArray(body.missing)
			&& body.missing.every((s) => typeof s === "string")) {
			return body.missing as ModelSlotName[];
		}
		return null;
	} catch {
		return null;
	}
}

/** The provider-key refusal's transport seam (zero-keys wave, Platform's
 *  66dbea9): same discipline as parseModelsRefusal — the 503 body rides
 *  the thrown error message verbatim, so the envelope's own matcher
 *  (core, invariant-tail) decides; the wording can never drift client-
 *  side. Exported pure for tests. */
export function parseProviderKeyRefusal(message: string | undefined): boolean {
	if (!message) return false;
	try {
		const body = JSON.parse(message) as { code?: unknown; error?: unknown };
		return body.code === "provider_key_missing" && typeof body.error === "string" && isProviderKeyRefusal(body.error);
	} catch {
		return false;
	}
}

/** Retry sends no composer text. Its refusal must not resurrect the draft
 * from an earlier, already-durable text send over today's unsent composer.
 * Retire that fallback synchronously, never when the async Retry settles:
 * a later ordinary send may own a new recovery draft by then. */
export function retryFailedResponse(
	send: (input: ChatInput) => void,
	submittedDraft: { current: string | null },
): void {
	submittedDraft.current = null;
	void send({ type: "retry" });
}

/** useLayoutEffect that is silent during SSR (client components still render on the server in Next). */
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** One immediate optimistic placeholder; only its wording changes during
 * host-managed submission evaluation. The spinner keeps its identity. */
export function PendingTurnIndicator({ evaluating }: { evaluating: boolean }) {
	return <TranscriptWorkingNote label={evaluating ? "Evaluating" : "Thinking"} />;
}

/** The Server Component handoff. Decode once per seed, before mounting the session. */
export function ChatFromSeed({ seedJson, ...props }: Omit<ComponentProps<typeof Chat>, "initialMessages" | "initialJobs"> & { seedJson: string }) {
	const { messages, jobs, modelDisplay } = useMemo(() => parseSessionSeed(seedJson), [seedJson]);
	return <ComposerModelDisplay seed={modelDisplay}>
		<Chat {...props} initialMessages={messages} initialJobs={jobs} />
	</ComposerModelDisplay>;
}

/**
 * The teaching session. All chat state lives in useChat; the server persists
 * the canonical transcript after every turn.
 *
 * The bottom blob is ONE persistent shell whose contents swap (chat composer ↔
 * question dock ↔ collapsed bar). The shell is sticky INSIDE the scroller —
 * never overlapping the transcript at rest, never covering the scrollbar —
 * and DockOverlay animates its height on variant changes.
 */
export function Chat({
	chatId,
	title,
	initialMessages,
	initialJobs,
	initialError,
	initialPrompt,
	initiallyInFlight,
	initiallyCompacting = false,
	initialConfigured = false,
	kind = "teach",
	hasRecord = kind !== "practice",
}: {
	chatId: string;
	title: string;
	initialMessages: LhMessage[];
	/** Dispatch status from disk for the first paint, before the live feed. */
	initialJobs?: DispatchJobStatus[];
	/** Memory-only settlement notice supplied on reopening. */
	initialError?: string;
	/** The exact saved session kind (default teaching when absent). */
	kind?: ChatKind;
	hasRecord?: boolean;
	initialPrompt?: string;
	/** A teacher turn is running server-side but attached to no client
	 * (navigated away mid-turn, returned while in flight). */
	initiallyInFlight?: boolean;
	/** A compaction holds the chat's model gate at mount (navigated away
	 * mid-compaction — the registry is live server state, the
	 * compaction-changed event already fired). The transcript spinner
	 * and send gates key on it. */
	initiallyCompacting?: boolean;
	/** slotsConfigured(server record) — the persistent setup CTA keys on
	 *  it (BYOK, owner 2026-09-22). The server gate stays the truth; this
	 *  only decides whether the pill rides the composer. */
	initialConfigured?: boolean;
}) {
	// Reattach plumbing (background-turn runner wave): the hook holds the
	// settled terminal's callback — a stable ref assigned below, once
	// syncFromServer exists (refs, not closures: no stale capture).
	const reattachSettledRef = useRef<() => void>(() => {});
	const [selectedModel, setSelectedModel] = useState<string | undefined>();
	const submissionMounted = useRef(true);
	const canStartModelWork = useCallback(() => true, []);
	const [preparing, setPreparing] = useState(false);

	// THE SESSION HOOK (Wave D, owner-approved 2026-09-26): the app-owned
	// replacement for useChat + the AI-SDK transport. The record is native
	// history; the VIEW (grouped, golden-master) is derived client-side
	// (core/view.ts projectView); sends are ONE explicit input event each
	// ({chatId, input} — the stash indirection died with the SDK), and the
	// turn stream is the VERBATIM AgentEvent passthrough the server emits.
	const { canonicalMessages, reconciliation, reconcile, readRecord, readStats, messages, replayDemoIds, activeMarkdownPartId, nativeMessages, hasConfirmedConversation, contextTokens, send, continueIfOwed, steer, steerQueue, submitAnswer, dismissQuestion, dismissProblem, questionDraft, questionImageDraft, saveQuestionDraft, status, evaluating, error, stop, clearError, resumeStream, setReattachSettled } =
		useChatSession({ chatId, initialMessages, initialError, initiallyInFlight, selectedModel });

	const controller = useOptionalInteractionLayers();
	const sessionFindScopeRef = useRef<HTMLDivElement | null>(null);
	const pageFrameRef = useRef<HTMLDivElement>(null);
	const rightPanelRef = useRef<HTMLElement>(null);
	const pathname = usePathname();
	const surfaceTarget = usePageSurfaceBoundary({ active: pathname === `/chat/${encodeURIComponent(chatId)}`, viewKey: chatId, bodyRef: sessionFindScopeRef, frameRef: pageFrameRef, panelRef: rightPanelRef,
		panelView: ["session", chatId] });
	const { rows: transcriptRows, reportDemoOpen } = useDemoTranscriptRows(messages, replayDemoIds, surfaceTarget);
	const shape: "teaching" | "practice" = kind === "practice" ? "practice" : "teaching";
	const [preparationError, setPreparationError] = useState<string>();
	useEffect(() => { submissionMounted.current = true; return () => { submissionMounted.current = false; }; }, []);
	const submissionLive = useRef({ nativeMessages, surfaceTarget, ready: true });
	submissionLive.current = { nativeMessages, surfaceTarget, ready: true };
	const scrollContextRef = useRef<StickToBottomContext | null>(null);
	const sourceTextParts = useMemo(() => firstSourceTextParts(messages), [messages]);
	const newestTurnFrom = newestLearnerTurnFrom(messages);
	const sideEntries = useMemo(() => turnEntryPoints(nativeMessages, messages), [nativeMessages, messages]);

	// The reattach settled terminal → the sync-and-continue seam (below).
	setReattachSettled(() => reattachSettledRef.current());

	// A turn running server-side, attached to no live view of ours (navigate
	// away mid-turn, or a wake turn discovered mid-session): the reattach
	// stream is the primary channel (resumeStream — the same rendering path
	// as a live turn); this flag is the FALLBACK liveness source — it gates
	// the composer, shows the pre-first-chunk shimmer, and drives the 1500ms
	// record poll that adopts at settle if the stream can't attach.
	const [turnInFlight, setTurnInFlight] = useState(initiallyInFlight ?? false);
	const restoredDemos = useRestoredDemoPanels(canonicalMessages, nativeMessages,
		!turnInFlight && status === "ready" && reconciliation === "ready", surfaceTarget);

	// Session title: click-to-rename (owner, 2026-09-17). Clicking the header
	// title opens edit mode with everything selected — typing replaces, arrows
	// move inside. Enter or a click away commits (PUT /api/chats/:id); Escape
	// discards. The server never bumps updatedAt on a rename (sidebar order
	// must not churn), and the sidebar patch is instant via the window event —
	// its 2.5s poll is only a backstop.
	const [titleText, setTitleText] = useState(title);
	const [renaming, setRenaming] = useState(false);
	const [titleDraft, setTitleDraft] = useState("");
	const titleInputRef = useRef<HTMLInputElement | null>(null);

	const commitRename = useCallback(
		async (next: string) => {
			setRenaming(false);
			const t = next.trim();
			if (t === "" || t === titleText) return; // empty commit = discard
			try {
				const res = await fetch(`/api/chats/${chatId}`, {
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ title: t }),
				});
				if (!res.ok) throw new Error(`rename failed: ${res.status}`);
				setTitleText(t);
				window.dispatchEvent(
					new CustomEvent("lh:chat-renamed", { detail: { id: chatId, title: t } }),
				);
			} catch (err) {
				console.error("rename failed:", err); // keep the old title
			}
		},
		[chatId, titleText],
	);

	// Select-all when edit mode opens: the click means "replace", so the
	// whole title highlights on entry (owner ask, 2026-09-17).
	useEffect(() => {
		if (renaming) {
			const el = titleInputRef.current;
			if (el) {
					el.focus();
					el.select();
			}
		}
	}, [renaming]);

	// ── Keyboard seams (shortcut wave A, 2026-09-17) ──
	// F2 opens the title rename (the chat header owns the editing state).
	useEffect(() => {
		const onRename = () => {
			if (!isShownOnPage(sessionFindScopeRef.current, controller)) return;
			setTitleDraft(titleText);
			setRenaming(true);
		};
		window.addEventListener("lh:kbd-rename-session", onRename);
		return () => window.removeEventListener("lh:kbd-rename-session", onRename);
	}, [titleText, controller]);

	// The OTHER rename surface (wave 6: the sidebar's inline rename): its
	// commit dispatches the same lh:chat-renamed event this header's rename
	// does — if it renamed THIS chat, patch the header title in place (the
	// event is the single source of truth; the header is one more listener).
	useEffect(() => {
		const onRenamed = (e: Event) => {
			const { id, title } = (e as CustomEvent<{ id: string; title: string }>).detail;
			if (id === chatId) setTitleText((prev) => (title !== prev ? title : prev));
		};
		window.addEventListener("lh:chat-renamed", onRenamed);
		return () => window.removeEventListener("lh:chat-renamed", onRenamed);
	}, [chatId]);

	// The Esc chain's last link: abort the turn. The background runner
	// decoupled turns from views, so the abort is ALWAYS the remote kill
	// (POST /api/activity/abort — any in-flight turn dies server-side, our
	// view renders the aborted-partial close when the finish arrives). A
	// LOCAL view also detaches first — stop() settles the client instantly
	// and keeps the partial; the server-side partial persists via the
	// abort's own onFinish. Inert when nothing runs (busyRef gate).
	const abortInFlightTurn = useCallback(() => {
		if (localStreamRef.current) stop();
		void fetch("/api/activity/abort", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ kind: "turn", id: chatId }),
		}).catch(() => {
			/* transient — the turn settles on its own; the record poll adopts */
		});
		// 409 not_running is the benign raced-settle: the stream's finish
			// already settled the view (or the poll fallback adopts) — nothing owed.
	}, [chatId, stop]);
	// ESC-abort guard (owner, 2026-10-02): the abort chain opens a confirm
	// popup EVERYWHERE (streams and pending questions alike). Both window
	// listeners fire per Esc, so the state gate here — not stopPropagation
	// ordering — is what keeps the popup's own Esc from chaining.
	// LAYERED ESC (owner, 2026-10-04): an open overlay CLAIMS Esc — closing
	// itself — before the abort chain may open its confirm. A mermaid focus,
	// the plan popup, or the setup dialog over a pending question must not
	// dismiss the question underneath.
	const [abortAsk, setAbortAsk] = useState<AbortMode | null>(null);
	const abortAskRef = useRef<AbortMode | null>(null);
	abortAskRef.current = abortAsk;
	const closeAbortAsk = useCallback(() => { setAbortAsk(null); }, []);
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
			// setup closes itself; null = nothing to do — both claimed.
		};
		window.addEventListener("lh:kbd-abort-turn", onAbort);
		return () => window.removeEventListener("lh:kbd-abort-turn", onAbort);
	}, [controller]);
	const confirmAbort = useCallback(
		(mode: AbortMode) => {
			closeAbortAsk();
			if (mode === "turn") {
				abortInFlightTurn();
				return;
			}
			// The practice discard (owner, 2026-10-04): ask-style — the
			// silent marker route; for a native problem the conclude synthesis
			// rides the user's next input. The composer returns immediately.
			// Mid-turn the discard also kills the running turn (park + settle).
			if (mode === "problem") {
				const problem = activeProblemRef.current;
				if (!problem) return;
				void dismissProblem(problem.toolCallId);
				if (busyRef.current) abortInFlightTurn();
				return;
			}
			// From a pending question the dismiss is silent (A2, 2026-10-03):
			// the skipped toolResult lands via the SILENT route, no turn, no
			// wake — the next plain send is the wake. MID-TURN (owner,
			// 2026-10-04 — the GLM loop): the question can only dangle because a
			// turn is STILL RUNNING, so the discard ALSO kills that turn; the
			// route parks the dismissal (202) and the settle applies it.
			const p = pendingRef.current;
			if (p) {
				const question = (p.input as { question?: string } | null)?.question ?? "";
				const reading = readingThinkingRef.current.trim() || undefined;
				clearReadingThinking();
				const answer = dismissedAnswer(toolQuestionKind(p.tool), question);
				void dismissQuestion(
					p.toolCallId,
					reading ? { ...answer, readingThinking: reading } : answer,
					p.key,
				);
				if (busyRef.current) abortInFlightTurn();
			}
		},
		[abortInFlightTurn, dismissQuestion, dismissProblem, closeAbortAsk, canStartModelWork],
	);
	// Mount continuation: if the stored transcript ends with a fulfilled tool
	// (a job result landed while no client was open), resume the lesson — the
	// SDK's sendAutomaticallyWhen only fires inside addToolOutput, so reloads
	// need this nudge. Once per mount; the turn that follows ends in text (or
	// a pending question), so no loop. NEVER while a turn is already running
	// server-side — that would double-run the teacher (the server would 409
	// it; the poll below resumes instead).
	const mountContinuation = useRef(false);
	useEffect(() => {
		if (mountContinuation.current) return;
		mountContinuation.current = true;
		if (!turnInFlight && canStartModelWork()) continueIfOwed(initialMessages);
		// mount-only by design (turnInFlight read at initial value)
	}, []);

	const pending = findPendingToolCall(messages, pendingQuestionOf(nativeMessages));
	const malformedQuestions = malformedQuestionsOf(nativeMessages);
	// The abort handler reads the pending question from a ref (the window
	// listener is mount-scoped; the value it needs is render-scoped).
	const pendingRef = useRef(pending);
	pendingRef.current = pending;

	// THE ACTIVE PRACTICE PROBLEM (practice sessions, 2026-10-04): the
	// same dock-ownership rule as a pending question — an active problem
	// replaces the composer. Computed from the NATIVE record (the fold is
	// the gate the tools themselves read), not the projected view.
	const activeProblem = activeProblemOf(nativeMessages);
	const activeProblemOccurrence = activeProblemOccurrenceOf(nativeMessages);
	const activeProblemRef = useRef(activeProblem);
	activeProblemRef.current = activeProblem;
	const activeProblemOccurrenceRef = useRef(activeProblemOccurrence);
	activeProblemOccurrenceRef.current = activeProblemOccurrence;

	const localStream = status === "submitted" || status === "streaming";
	const busy = localStream || turnInFlight || reconciliation !== "ready";
	const busyRef = useRef(busy);
	busyRef.current = busy;
	// The attach handoff (stream-reattach wave): the moment a resumed
	// stream takes over the rendering — the SDK left "ready", so
	// submitted/streaming means chunks are flowing — localStream covers
	// busy/shimmer/gates on its own. Keeping turnInFlight set would only
	// double-render the shimmer and keep the 1500ms fallback poll fighting
	// the live stream it was a fallback FOR.
	useEffect(() => {
		if (turnInFlight && (status === "submitted" || status === "streaming")) setTurnInFlight(false);
	}, [status, turnInFlight]);

	// Mid-session discovery (jobs poll, handoff watch): a server-side turn
	// exists that none of our views holds — attach to it through the same
	// resume path as mount reattach (live rendering, instant catch-up). The
	// flag stays as the fallback until the stream attaches (watcher above);
	// concurrent resume calls are SDK-guarded (a newer one aborts the older
	// request), so discovery ticks re-firing this are harmless.
	const turnInFlightRef = useRef(turnInFlight);
	turnInFlightRef.current = turnInFlight;
	const attachToRunningTurn = useCallback(() => {
		setTurnInFlight(true);
		void resumeStream();
	}, [resumeStream]);

	// The practice dock's send (ONE lane, owner 2026-10-05): POSTs the
	// thinking against the ACTIVE problem — whether it claims an answer is
	// read from the text by the agent, not declared here. Starts a turn;
	// the dock stays mounted (the problem is still active until the agent
	// concludes).
	const submitThinking = useCallback(
		(text: string) => {
			const problem = activeProblemRef.current;
			if (!problem || !canStartModelWork()) return;
			void send({ type: "thinking", problemCallId: problem.toolCallId, text });
		},
		[send, canStartModelWork],
	);

	// Teach-phase check (W5, vision §2): a pending QUIZ that lands once a
	// plan node is OCCUPIED (phaseAt3 "teach") starts collapsed behind a
	// "Check your understanding" reveal button; probe- and plan-phase
	// questions auto-open as today. Both teach quizzing tools obey the
	// law (owner, 2026-10-09: explain checks join quiz checks behind the
	// reveal); predictions of either mechanic and ask always arrive open.
	// A pending question can never precede its phase's seam in the transcript (the teacher's turn
	// ends at the question call), so the session's current phase IS the
	// question's phase.
	const requiresReveal = pending !== null && questionNeedsReveal(pending.tool, pending.input, phaseAt3(messages));

	/* The READING-THINKING channel (owner 2026-10-03): a draft field for
	 * thinking while reading the teaching prose, mounted while a check waits
	 * behind its reveal, riding the check answer (or its dismissal) as the
	 * separate `readingThinking` field. Reset per pending question. */
	const [readingThinkingSeed, setReadingThinkingSeed] = useState({ questionId: null as string | null, value: "", revision: 0 });
	const readingThinkingRef = useRef("");

	const { expandByDefault } = useAppearance().appearance;
	useEffect(() => {
		const unsubscribes = DISCLOSURE_KINDS.map((kind) => {
			const event = kbdEventForChat(DISCLOSURES[kind].action);
			const onToggle = (request: Event) => {
				if (!isShownOnPage(sessionFindScopeRef.current, controller)) return;
				request.preventDefault();
				toggleAllDisclosures(kind, expandByDefault[kind]);
			};
			window.addEventListener(event, onToggle);
			return () => window.removeEventListener(event, onToggle);
		});
		return () => {
			for (const unsubscribe of unsubscribes) unsubscribe();
		};
	}, [controller, expandByDefault]);
	const applyReadingThinking = useCallback((v: string) => {
		readingThinkingRef.current = v;
	}, []);
	const clearReadingThinking = useCallback(() => {
		readingThinkingRef.current = "";
		setReadingThinkingSeed((previous) => ({ ...previous, value: "", revision: previous.revision + 1 }));
	}, []);
	const pendingQuestionId = pending?.key ?? null;
	useLayoutEffect(() => {
		// Different calls never share a draft; a failed submission of THIS
		// call restores the reading channel alongside the form's snapshot.
		const value = pendingQuestionId ? questionDraft(pendingQuestionId)?.readingThinking ?? "" : "";
		readingThinkingRef.current = value;
		setReadingThinkingSeed((previous) =>
			previous.questionId === pendingQuestionId && previous.value === value
				? previous
				: { questionId: pendingQuestionId, value, revision: previous.revision + 1 },
		);
	}, [pendingQuestionId, questionDraft]);

	// The phase at every message (one linear fold): the transcript draws a
	// color-coded dotted divider at each boundary; the header chip reads the
	// session's current phase.
	const phases = useMemo(() => phaseTimeline(messages), [messages]);

	const [composerDraftRevision, setComposerDraftRevision] = useState(0);
	const refreshComposer = useCallback(() => setComposerDraftRevision((revision) => revision + 1), []);
	/* The composer draft ref is synchronous, so sends and dictation flushes
	 * read the latest text without a parent render per input event. Explicit
	 * resets still bump a revision so the local field can sync. */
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
	// Saved slot completeness is live, but the session's selected route
	// comes from its own ordinary model control, never today's Strong pin.
	const { catalog, configured, zeroKeys } = useModelSetup(initialConfigured);
	const catalogRef = useRef(catalog);
	catalogRef.current = catalog;
	const recordSelectedModel = useCallback((model: string | undefined) => { setSelectedModel(model); }, []);
	const [setupOpen, setSetupOpen] = useState(false);
	/** The last explicitly-sent draft (composer send): the
	 *  refusal flow restores it into the composer, where it waits for the
	 *  learner to re-send (Save never auto-sends, owner 2026-10-09).
	 *  Auto-continuations (probe answers) never set it — their refusal
	 *  opens recovery with no replay. */
	const draftRef = useRef<string | null>(null);
	const openingDraftRef = useRef<string | null>(null);
	// Stay above the morphing dock, and adopt a handed-off draft only after
	// mounting. Neither the server render nor hydration reads browser state.
	const [composerImageDraft, setComposerImageDraft] = useState(() => new ClipboardImageDraft());
	const composerClipboard = useLearnerImageClipboard(true, composerImageDraft, () => {
		// Removing a newer attachment while the opening is in flight must
		// not rewrite the recoverable opening with its visually cleared text.
		const opening = preparing ? openingDraftRef.current : null;
		updateOpeningPromptAfterImageRemoval(chatId, opening ?? textRef.current.trim(), composerImageDraft);
	});
	const [openingError, setOpeningError] = useState<string>();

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
				await send(input, () => {
					accepted = true;
					clipboard?.accepted();
				}, undefined, () => {
					if (!accepted) {
						clipboard?.restore();
						if (restoreText) restoreText(() => {});
					}
				}, () => { restoreText = clear(captured); clipboard?.hide(); });
			} catch (err) {
				clipboard?.restore();
				setPreparationError(err instanceof Error ? err.message : "Could not prepare your thinking.");
			} finally {
				setPreparing(false);
			}
		})();
	};
	const prepareText = async (supplied?: string, openingAccepted?: () => void, beforePost?: (captured: string) => boolean, captureImages?: CaptureClipboardSubmission): Promise<boolean> => {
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
			const preview = () => {
				previewed = true;
				clearedText = clearText();
				clipboard?.hide();
			};
			const accepted = () => {
				delivered = true;
				if (!previewed) clearText();
				clipboard?.accepted();
				openingAccepted?.();
			};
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
	};

	const deliverOpeningPrompt = (prompt: string, options: { captureNative?: boolean; imageDraft?: ClipboardImageDraft; captureImages?: CaptureClipboardSubmission } = {}) => {
		let submitted = prompt;
		openingDraftRef.current = prompt;
		// Mark attempted BEFORE the POST: a remount restores the draft but
		// must not race or replay the still-arriving request.
		const stashAttempt = (text: string) => stashOpeningPrompt(chatId, text, true, options.imageDraft);
		if (!stashAttempt(prompt)) {
			setOpeningError(OPENING_PROMPT_FAILURE);
			return;
		}
		setOpeningError(undefined);
		draftRef.current = prompt; // The existing 503 flow must restore it too.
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
	};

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
				if (missingImages) {
					setOpeningError(OPENING_IMAGES_LOST);
					return; // A document fallback must not send an incomplete draft.
				}
				if (entry?.attempted || initiallyInFlight) return; // Explicit resend only.
				// Automatic opening sends only the source snapshot. It must not
				// pick up the learner's subsequent edits on the destination page.
				const openingImages = imageDraft && composerClipboard.captureFrom(imageDraft);
				deliverOpeningPrompt(prompt, { imageDraft, captureImages: openingImages ? () => openingImages : undefined });
		});
		return () => { live = false; };
	}, [chatId, initialPrompt, initialMessages, initiallyInFlight, surfaceTarget, deliverOpeningPrompt, applyText, composerClipboard]);

	useEffect(() => {
		if (!hasConfirmedConversation) return;
		clearOpeningPrompt(chatId);
		// A later canonical read may confirm a lost acknowledgment. Clear
		// only the unchanged recovered draft, never the learner's newer work.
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

	// THE BYOK REFUSAL (owner, 2026-09-22): a send that lands the server's
	// 503 models_not_configured envelope renders as the SETUP FLOW, never
	// the error banner. The gate refuses BEFORE the write-ahead persist,
	// so the server record is the truth minus the refused send — the
	// optimistic message is an orphan that goes HOME: refetch the record,
	// drop the orphan, put the draft back in the composer, open the
	// dialog (the prefilled tiers carry their picks, the unpinned ones the
	// "needed" marks). The draft stays in the composer until the learner
	// re-sends it (owner ruling 2026-10-09).
	useEffect(() => {
		if (!error) return;
		const missing = parseModelsRefusal(error.message);
		// The key-refusal twin (zero-keys wave): a pinned model whose
		// provider key is gone also restores the draft. With another provider
		// connected, repair belongs to the ordinary current-session picker;
		// otherwise setup derives its exclusive provider/loading stage.
		const keyRefused = parseProviderKeyRefusal(error.message);
		if (!missing && !keyRefused) return; // a real error keeps the honest banner
		// ORDER MATTERS: clearError() flips this effect's own dep (`error`)
		// and would cancel the in-flight work below — so the banner dismiss,
		// the draft restore, and the dialog open all land TOGETHER after the
		// record refetch (the honest truth minus the refused send).
		let cancelled = false;
		void (async () => {
			try { await readRecord({ isCurrent: () => !cancelled }); }
			catch { /* refusal handling still restores the draft on a failed read */ }
			if (cancelled) return;
			// Setup and the picker take focus; let the active IME finish before
			// either one can interrupt the draft recovery queued by the send.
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
		return () => {
			cancelled = true;
		};
		// (readRecord/clearError are stable per useChat instance — the
		//  dep pair [error, chatId] is what the flow actually keys on.)
	}, [error, chatId, readRecord]);
	// Voice dictation (STT wave, 2026-09-17): finals append at the end of
	// the current text (the page owns the separator, dictate-flush style);
	// interims ghost in the stats bar's middle slot next to the meter.
	// TAB CYCLES THE CHAT'S FIELDS (owner, keyboard round 2026-10-06):
	// reading-thinking → the active dock's field → the composer, in
	// visual order, forward-only with wrap; Tab from anywhere else
	// focuses the first live field (navigate IN). Gathered from live
	// DOM at event time — the docks mount and unmount, refs would go
	// stale. The quiz dock's rows↔thinking claim never reaches here.
	const cycleChatFields = useCallback((): readonly HTMLElement[] => {
		const pick = (sel: string) => Array.from(document.querySelectorAll<HTMLElement>(sel));
		return [
			...pick('[data-testid="reading-thinking-field"] [data-file-path-input]'),
			...pick('[data-testid="question-dock"] [data-file-path-input]'),
			...pick('[data-testid="coding-question-dock"] [data-file-path-input]'),
			...pick('[data-testid="practice-dock"] [data-file-path-input]'),
			...pick('[data-testid="composer"] [data-file-path-input]'),
		];
	}, []);
	useFieldCycle(cycleChatFields);
	const recording = useDictation({
		// Ref-first (see textRef): the join is computed from the mirror so a
		// send resuming after `await finish()` reads the dictated tail.
		append: (t) => { applyText(joinDictation(textRef.current, t)); },
	});
	const dictation: Dictation = { ...recording,
		phase: recording.destinationId === "main" ? recording.phase : "idle",
		active: recording.destinationId === "main" && recording.active,
		error: recording.destinationId === "main" ? recording.error : null,
		blocked: recording.destinationId !== "main" && recording.active,
	};
	/* When a dictation run ends, the bare composer takes focus (owner
	 * 2026-10-01) — the hands are already on the keyboard from the stop.
	 * Falling edge of `active` only (idle→idle never focuses), and ONLY the
	 * composer: with a question pending the Composer is unmounted, the ref
	 * is null, and the thinking field is left alone by design. */
	const dictationWasActiveRef = useRef(false);

	// CITE (2026-10-31): selected tutor text → a citation chip in the
	// composer, then its comment popover. The transcript's scroll element
	// arrives late (StickToBottom attaches it), so it is reported up.
	const [transcriptElement, setTranscriptElement] = useState<HTMLElement | null>(null);
	const [citationEdit, setCitationEdit] = useState<CitationEditTarget | null>(null);
	const lastCiteInputRef = useRef<HTMLElement | null>(null);
	const citeInput = useCallback(() => {
		const fields = cycleChatFields();
		return fields.find((field) => field === lastCiteInputRef.current) ?? fields[0] ?? composerInputRef.current;
	}, [cycleChatFields]);
	useEffect(() => {
		const remember = (event: FocusEvent) => {
			const input = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-file-path-input]") : null;
			if (input && cycleChatFields().includes(input)) lastCiteInputRef.current = input;
		};
		document.addEventListener("focusin", remember);
		return () => document.removeEventListener("focusin", remember);
	}, [cycleChatFields]);
	const notesPanel = useSessionNotesPanel(surfaceTarget);
	const notesButtonRef = useRef<HTMLButtonElement>(null);
	const [notesFocusKey, setNotesFocusKey] = useState(0);
	const openNotes = useCallback((opener?: HTMLButtonElement | null, focus = true) => {
		const target = opener ?? notesButtonRef.current;
		if (!notesPanel.open(target, focus)) return false;
		if (focus) setNotesFocusKey(k => k + 1);
		return true;
	}, [notesPanel]);
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.isComposing) return;
			if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === "n") {
				if (!isShownOnPage(sessionFindScopeRef.current, controller)) return;
				if (openNotes(notesButtonRef.current, true)) event.preventDefault();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [controller, openNotes]);

	const citeAction = useMemo(
		() => createCiteAction({ chatId, composer: citeInput, openEditor: setCitationEdit }),
		[chatId, citeInput],
	);
	const addToNotesAction = useMemo(
		() => nativeSelectionAction({
			id: "add-to-notes",
			name: "Add to Notes",
			ariaLabel: "Add selected text to session notes",
			icon: StickyNoteIcon,
			onSelect(capture) {
				const md = selectionToMarkdown(capture)?.trim() ?? "";
				if (!md) return false;
				void appendToSessionNotes(chatId, md);
				openNotes(notesButtonRef.current, false);
				return true;
			},
		}),
		[chatId, openNotes],
	);
	const selectionActions = useMemo(() => selectionActionsFor([citeAction, addToNotesAction]), [citeAction, addToNotesAction]);
	const router = useRouter();
	const transcriptElementRef = useRef<HTMLElement | null>(null);
	transcriptElementRef.current = transcriptElement;
	const citationActions = useMemo<CitationActions>(() => ({
		editComment: (citation, source) => setCitationEdit({ citation, link: source.link, start: source.start, host: source.host, input: source.host.closest<HTMLElement>("[data-file-path-input]") ?? undefined }),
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
	useEffect(() => {
		if (dictation.active) {
			dictationWasActiveRef.current = true;
		} else if (dictationWasActiveRef.current) {
			dictationWasActiveRef.current = false;
			// Do not steal focus from a newer interaction owner.
			if (!rightPanelOrigin(document.activeElement) && isInteractionScopeEligible(composerInputRef.current, controller)) composerInputRef.current!.focus();
		}
	}, [dictation.active, controller]);

	// Jobs never gate the composer (contracts.ts "THE ASYNC PROTOCOL" §4): job
	// tools resolve with an ack mid-turn, so the learner can interject while
	// sub-agents run — a feature, not a race: the wake pipeline queues steers
	// until the current turn ends. Only a QUESTION pending or a turn in
	// flight (client or server-side wake turn) gates sending.
	// A LIVE dictation also makes the composer sendable (owner 2026-10-01):
	// the spoken text is deferred in the run's buffer — Enter must be able
	// to trigger the finish-first send (see onSend), not be gated out by an
	// empty textarea. If nothing was said, the send is a harmless no-op.
	// Steering (2026-10-03): a turn in flight no longer gates the composer —
	// Enter while a turn runs STEERS it (the quiet queue above the composer);
	// a pending question still owns the interaction (the dock replaces the
	// composer, and there is no live turn to steer anyway — questions end
	// turns).
	// Compaction (owner round 14): the RUNNING state — compaction-changed
	// flips it; the send paths, canSend, and the docks gate on it (the
	// server's registry mutex is the structural gate; this is the
	// affordance).
	const [compacting, setCompacting] = useState(initiallyCompacting);
	submissionLive.current.ready = !compacting && reconciliation === "ready";
	// A failed model response (issue #110): Retry keeps the saved input
	// and completed work, without another learner message. Offered from
	// "error" too: a dropped stream leaves the model there, and send()
	// recovers from it. Later compaction requires new input instead.
	const retryable = (status === "ready" || status === "error") && !busy && !compacting && endsInFailedTurn(nativeMessages);
	const retryFailedTurn = () => { retryFailedResponse(send, draftRef); };
	const sendAllowed = reconciliation === "ready" && !pending && !activeProblem && !compacting && !preparing;

	/* THE PRACTICE PAUSE (owner round 16; components/practice-pause.ts). */
	const nextReady = nextProblemReady({
		shape,
		idle: !pending && !activeProblem && !compacting && !busy,
		messages: nativeMessages,
	});
	const sendNext = useCallback(() => {
		if (!nextReady || preparing) return;
		if (openingDraftRef.current === null && composerClipboard.images.length) { void prepareText(undefined, undefined, undefined, composerClipboard.capture); return; }
		void send({ type: "next" });
	}, [nextReady, send, preparing, composerClipboard]);


	const syncFromServer = useCallback(async () => {
		const record = await readRecord().catch(() => undefined);
		if (!record) return;
		if (Array.isArray(record.turns)) setTurns(record.turns);
		setPricing(record.pricing);
		if (!record.turnInFlight) continueIfOwed(record.messages);
	}, [readRecord, continueIfOwed]);

	// The settled terminal's other half (stream-reattach wave): the
	// transport resolved turn-settled — no turn running, the record is
	// current. Drop the fallback busy state and adopt the record (its
	// continuation check fires the owed next turn, exactly as the poll's
	// settle branch always did).
	reattachSettledRef.current = () => {
		setTurnInFlight(false);
		void syncFromServer();
	};

	// ── Append-only record adoption (owner ground rules, 2026-09-15) ──
	// Content delivered into the record server-side — sub-agent
	// artifacts, abort notes — must become visible the
	// moment it persists, mid-turn included: it sits between messages, and
	// nothing about a running turn should hide it. The full snapshot sync
	// mid-stream is forbidden (it breaks the SDK's in-place continuation
	// merge — the stale-snapshot lesson), so adoption here is APPEND-ONLY
	// (the session hook's adoptRecord): insert the record's new ids in their canonical
	// order, never rewrite a local one, keep the in-flight tail last. The
	// full syncFromServer stays the net at idle (reorder, plan blocks, turns).
	const adoptAppendOnly = useCallback(async () => {
		try {
			await readRecord({ adoption: "append" });
		} catch {
			/* transient — the idle full sync is the net */
		}
	}, [readRecord]);

	// Turn-start window: the server inserts claimed steers right after our
	// outgoing message, BEFORE the stream produces anything — so a bounded,
	// self-terminating window of three record fetches (400ms/1s/2s) catches
	// the insert and shows the marker during the turn, then stops. No
	// standing poll — the window exists only for these seconds. (The dock
	// nudges that lived here died at S5: dispatch writes announce jobs-changed
	// from the store, extraction announces activity-changed at setPhase.)
	const turnStartStatusRef = useRef(status);
	// The window must survive the submitted→streaming flip (the stream starts
	// in well under 400ms), so the timers are guarded by this ref — dropped at
	// unmount, left alone otherwise: the window self-terminates after 2s.
	const adoptionWindowOpenRef = useRef(false);
	const turnStartTimerRefs = useRef<ReturnType<typeof setTimeout>[]>([]);
	useEffect(() => {
		const was = turnStartStatusRef.current;
		turnStartStatusRef.current = status;
		if (was === "submitted" || status !== "submitted") return;
		// A turn just started (status flipped ready → submitted): open the
		// bounded adoption window.
		adoptionWindowOpenRef.current = true;
		const timers = [400, 1000, 2000].map((ms) =>
			setTimeout(() => {
				if (adoptionWindowOpenRef.current) {
					void adoptAppendOnly();
				}
			}, ms),
		);
		// Deliberately no cleanup here: this effect re-runs on every status
		// flip, which would cancel the window at submitted→streaming.
		timers.forEach((t) => {
			turnStartTimerRefs.current.push(t);
		});
	}, [status, adoptAppendOnly]);
	useEffect(() => {
		const timers = turnStartTimerRefs;
		return () => {
			adoptionWindowOpenRef.current = false;
			timers.current.forEach(clearTimeout);
			timers.current = [];
		};
	}, []);

	const hasPlan = useMemo(() => planExists(messages), [messages]);
	const { isOpen: planOpen, isRestored: planRestored, open: openPlan, close: closePlan, docked: planDocked, onDockChange: onPlanDockChange } =
		useSessionPlanOpening(surfaceTarget, hasPlan, !busy && reconciliation === "ready");
	// The coverage ring's refresh chain (extraction-UX redesign): bumped at
	// turn settle — the moment this session's uncovered mass changes.
	const [coverageTick, setCoverageTick] = useState(0);
	// The mermaid focus (chrome-melt wave, 2026-09-19): md-blocks' expand
	// button registers the chart source here; the overlay (and the plan
	// popup) mount INSIDE the session-area div — both are session-scoped, so
	// the drag bar stays sharp and draggable while a focus owns the area.
	const [mermaidFocus, setMermaidFocus] = useState<string | null>(null);
	// Figure focus (2026-10-07): the figure card's fullscreen button — same
	// overlay shell as mermaid, but carrying the raw svg + the card's invert
	// state so the fullscreen view stays faithful to the toggled card.
	const [figureFocus, setFigureFocus] = useState<{ svg: string; inverted: boolean } | { image: SessionImage } | null>(null);

	// Overlay mirrors for the layered-Esc gate (owner 2026-10-04): the
	// lh:kbd-abort-turn handler reads these at EVENT time — declared here
	// beside their states, consumed below wherever the states live.
	const mermaidFocusRef = useRef(mermaidFocus);
	mermaidFocusRef.current = mermaidFocus;
	// The figure focus rides the mermaid layer in the Esc gate — the same
	// overlay class (session-scoped diagram focus, Esc claimed at the
	// document level by the overlay itself); the window chain must stay out.
	const figureFocusRef = useRef(figureFocus);
	figureFocusRef.current = figureFocus;
	const planOpenRef = useRef(planOpen);
	planOpenRef.current = planOpen;
	const closePlanRef = useRef(closePlan);
	closePlanRef.current = closePlan;
	const setupOpenRef = useRef(setupOpen);
	setupOpenRef.current = setupOpen;
	// The session's live plan (drives the top-bar chip; the marginalia
	// derives its own from the same transcript).
	const planTree = useMemo(() => latestTree(messages), [messages]);
	const planTeachingSteps = useMemo(() => planOpen ? firstTeachingStepByNode(messages) : null, [planOpen, messages]);
	const planNodeLink = (nodeId: string) => {
		const step = planTeachingSteps?.get(nodeId);
		if (step) return { href: `#${encodeURIComponent(messageAnchorId(step))}`, label: "Go to teaching step" };
	};
	const followPlanNode = (href: string, docked: boolean) => {
		if (!docked) closePlan();
		if (window.location.hash === href) window.dispatchEvent(new HashChangeEvent("hashchange"));
		else window.location.hash = href;
	};

	// ── Session usage (wave-4 stats bar) ──
	// The money channel: the record's turns log and read-time server Pi
	// pricing projection. Seeded once on mount (the page doesn't carry turns),
	// refreshed when the local stream settles (each turn appends to the log
	// server-side), and kept fresh by syncFromServer whenever it already
	// fetches the record. No turns yet → the bar renders "—" everywhere.
	const [turns, setTurns] = useState<TurnUsage[]>([]);
	const [pricing, setPricing] = useState<SessionPricing | undefined>();
	// The per-chat model control state (model-picker writes via PUT; the
	// record is the source of truth, lifted here so the stats bar re-renders).
	// The dock's reserved tail height (DockOverlay reports it; the spacer at
	// the end of the transcript renders it). Lives here because the spacer is
	// inside the scroller while the dock overlays OUTSIDE it — two parents.
	// 208 ≈ gradient(96) + composer block(~112): the SSR/pre-hydration
	// guess so the static paint has a sane tail. The first layout effect
	// replaces it with the measured truth before paint.
	const [dockReserve, setDockReserve] = useState(208);
	const [dockExitFloor, setDockExitFloor] = useState(0);
	const transcriptColumnRef = useRef<HTMLDivElement>(null);
	const reportDockReserve = useCallback((height: number, exitFloor?: number) => {
		setDockReserve(height);
		if (exitFloor !== undefined) setDockExitFloor(floor => Math.max(floor, exitFloor));
	}, []);
	const reclaimDockExit = (!localStream && !turnInFlight) || status === "error";
	// Release without moving the viewport as soon as growth, scrolling, or
	// a resize makes it safe. At settle, only a learner actually at the
	// bottom should move with the remainder of an undersized reply's floor.
	useIsoLayoutEffect(() => {
		const column = transcriptColumnRef.current;
		const content = column?.parentElement;
		if (!dockExitFloor || !transcriptElement || !column || !content) return;
		const clearFloor = () => setDockExitFloor(0);
		let animation: Animation | undefined;
		const cancelReclaim = () => {
			if (!animation) return;
			animation.onfinish = null;
			animation.cancel();
			animation = undefined;
		};
		const bottomTolerance = 2; // The library targets scrollHeight - clientHeight - 1.
		const updateFloor = () => {
			const { scrollTop, scrollHeight, clientHeight } = transcriptElement;
			const viewportEnd = Math.ceil(scrollTop + clientHeight);
			const naturalHeight = column.getBoundingClientRect().height + dockReserve;
			// Use physical distance, not stick-to-bottom's near-bottom zone.
			const reading = reclaimDockExit && scrollHeight - viewportEnd > bottomTolerance;
			if (reading) {
				cancelReclaim();
				// The library can reattach on a shrink near the bottom. Keep it
				// from following our own floor adjustment over the reader's input.
				scrollContextRef.current?.stopScroll();
			}
			if (scrollTop <= 0 || naturalHeight >= viewportEnd) { clearFloor(); return; }
			if (!reclaimDockExit) return;
			if (reading) {
				// Leave a few pixels beyond the reader so trimming the floor
				// can't masquerade as the learner returning to the bottom.
				const retainedFloor = viewportEnd + bottomTolerance + 1;
				if (retainedFloor < dockExitFloor) setDockExitFloor(retainedFloor);
				return;
			}
			if (animation) return;
			if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { clearFloor(); return; }
			animation = content.animate([
				{ minHeight: `${dockExitFloor}px` },
				{ minHeight: `${Math.max(clientHeight, naturalHeight)}px` },
			], { duration: 120, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", fill: "forwards" });
			animation.onfinish = clearFloor;
		};
		const observer = new ResizeObserver(updateFloor);
		observer.observe(column);
		observer.observe(transcriptElement);
		if (reclaimDockExit) observer.observe(content);
		transcriptElement.addEventListener("scroll", updateFloor, { passive: true });
		updateFloor();
		return () => {
			observer.disconnect();
			transcriptElement.removeEventListener("scroll", updateFloor);
			cancelReclaim();
		};
	}, [dockExitFloor, dockReserve, reclaimDockExit, transcriptElement]);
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
		} catch {
			// transient blip: stats stay on the last known figures
		} finally {
			if (statsRequest.current === request) statsRequest.current = null;
		}
	}, [readStats]);
	useEffect(() => {
		void syncTurns();
		return () => statsRequest.current?.abort();
	}, [syncTurns]);
	// After the learner's own turn ends the log has a fresh entry — and the
	// Post-turn settle (the SLIMMED watch — push-architecture S3,
	// 2026-10-02): our own stream just ended. Two instant LOCAL actions
	// only — the turns-only refetch lands the log entry while the server's
	// persist/endTurn lags by milliseconds, and the coverage ring re-reads
	// (this turn's messages just joined the uncovered mass). The ADOPTION
	// LOOP and the HANDOFF WATCH that lived here are RETIRED: a
	// server-initiated turn (the probe→teach handoff, a job wake, another
	// tab) is now ANNOUNCED on the events channel — the turn-started
	// subscription (below the jobs poll) attaches to it live. No polling
	// window can expire; the freeze class is gone.
	const prevStatusRef = useRef(status);
	useEffect(() => {
		const transitioned = prevStatusRef.current !== "ready" && status === "ready";
		// Every path (the old early-return skipped this on the transition
		// branch — the re-fire-on-dep-churn wart, fixed S3).
		prevStatusRef.current = status;
		if (!transitioned) return;
		// immediate: turns-only refetch — the stats bar updates even while
		// the server's persist/endTurn lags the client by milliseconds
		void syncTurns();
		// The coverage ring re-reads at turn settle too (extraction-UX
		// redesign, 2026-09-24); the ring's own running-poll handles runs.
		setCoverageTick((t) => t + 1);
		// CANONIZATION (fix B, the duplicate-previous-message bug, 2026-10-02):
		// turn-settled for OUR OWN turn arrives while the stream is still open
		// (endTurn emits from onFinish before the response terminates, so the
		// SSE frame reliably beats [DONE]) — the handler below cannot sync
		// there, it flags instead, and THIS flip consumes the flag: the record
		// reflects durable truth (a failed settlement retains its notice,
		// not its unsaved reply), so replacing the view absorbs the tail's
		// streamed c_-id copies into base under their server ids. Without
		// this the tail kept those copies forever and the next send's
		// steer-adoption window rendered them a second time. The wake handoff
		// cannot be missed by this sync: the wake fires only after the idle
		// gates + grace (≥750ms past this flip), so its turn-started event
		// lands at an idle, already-canonical view and attaches normally.
		if (settleAnnouncedRef.current) {
			settleAnnouncedRef.current = false;
			void syncFromServer();
		}
		// (The extraction-discovery nudges that lived here died at S5: the
		// pipeline announces every phase on the events channel.)
	}, [status, syncTurns, syncFromServer]);

	// A stream that died MID-FLIGHT (network): the runner decoupled the turn
	// from its view, so the server turn runs ON behind the error banner —
	// re-enter the in-flight watch (the 1500ms fallback poll adopts at
	// settle) instead of leaving the session blind until the next send's
	// 409 merge-retry heals it. One record check per error transition.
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
			} catch {
				/* transient — the banner stands; the next send's merge-retry heals */
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [status, readRecord, syncFromServer]);

	// ── Central job observability (contracts.ts "THE ASYNC PROTOCOL" §4) ──
	// ONE fetch of /api/jobs drives every job surface (transcript dispatch
	// cards, the sub-agents panel) and re-syncs the transcript exactly once
	// when a job settles. PUSH (architecture S4, 2026-10-02): the store
	// announces every job write on the events channel; the interval poll and
	// its pollMs/jobPartCount gating are RETIRED. The view fetches once on
	// mount, once per jobs-changed announcement (trailing-debounced — a
	// sub-agent run writes activity-line bursts; 250ms coalesces them at or
	// below the old 1s poll cadence), and once on channel resync.
	//
	// A settle no longer implies the record is complete: CONTINUATION
	// COALESCING flips the job done at claim time — while the learner's own
	// answer turn is still streaming (and a settle can race a second job's
	// wake turn). Syncing mid-turn would swap in a stale snapshot
	// mid-stream, which breaks the SDK's in-place continuation merge
	// (duplicate message ids). So: a settle during a busy turn defers the
	// sync; the next idle fetch adopts the finished record.
	const [jobs, setJobs] = useState<DispatchJobStatus[]>(() => initialJobs ?? []);
	const dispatchReturns = useMemo(() => savedDispatchReturns(canonicalMessages), [canonicalMessages]);
	const localStreamRef = useRef(false);
	localStreamRef.current = localStream;
	const jobStatusRef = useRef<Map<string, string>>(new Map());
	// A settle seen during a busy turn — the sync is owed, not dropped.
	const pendingSyncRef = useRef(false);
	// (The dispatch nudge effect that lived here — refreshActivity per new
	// dispatch tool part — died at S5: the store announces jobs-changed at
	// the dispatch write; the dock subscribes.)
	// First-fetch guard (the old first-tick guard): the initial read adopts
	// existing history (jobs recorded before mount) without nudging — a
	// nudge is only owed for a running job the feed hasn't seen THIS session.
	const firstFetchRef = useRef(true);
	// The trailing debounce for jobs-changed announcements (one timer), and
	// the ref the timer fires through (a stale closure must never fetch an
	// old chatId).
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
					// A settle — the blob leaves the dock via the store's jobs-changed
					// announce at this very write (S5); this handler owns the RECORD.
					// The record is only guaranteed complete when no turn is in
					// flight — locally or server-side (a coalesced settle fires
					// mid-turn by design), so the FULL sync waits for idle.
					// Ground rule (2026-09-15): delivered content shows
					// immediately anyway — adopt append-only NOW; the idle
					// sync still settles the record properly.
					if (localStreamRef.current || data.turnInFlight === true) {
						pendingSyncRef.current = true;
						void adoptAppendOnly();
					} else {
						void syncFromServer();
					}
				}
				jobStatusRef.current.set(j.id, j.status);
			}
			firstFetchRef.current = false;
			if (
				pendingSyncRef.current &&
				!localStreamRef.current &&
				data.turnInFlight !== true
			) {
				pendingSyncRef.current = false;
				void syncFromServer();
			}
			setJobs(list);
			// (Wake-turn adoption that lived here — the turnInFlight attach
			// line — died at S3: turn-started on the events channel owns
			// discovery now. turnInFlight is STILL READ above: the settle
			// logic's idle check needs it.)
		} catch {
			/* transient fetch failure — the next jobs-changed announcement re-fetches */
		}
	}, [chatId, syncFromServer, adoptAppendOnly]);
	fetchJobsRef.current = () => void fetchJobs();
	// Mount + chat switch: the IMMEDIATE (non-debounced) initial read. The
	// firstFetch guard resets with the old rule — true only when this
	// session has never seen a job (a chat switch keeps the map: job ids
	// are unique per chat, and a newly-seen running job may still nudge).
	useEffect(() => {
		firstFetchRef.current = jobStatusRef.current.size === 0;
		void fetchJobs();
	}, [fetchJobs]); // identity changes exactly on chatId
	useServerEvent("jobs-changed", (p) => {
		if (p.chatId != null && p.chatId !== chatId) return; // ours or unattributed
		if (fetchDebounceRef.current) clearTimeout(fetchDebounceRef.current);
		fetchDebounceRef.current = setTimeout(() => {
			fetchDebounceRef.current = undefined;
			fetchJobsRef.current();
		}, 250);
	});
	// Reconnect catch-up: events missed while the channel was down.
	useServerResync(() => fetchJobsRef.current());
	useEffect(
		() => () => {
			if (fetchDebounceRef.current) clearTimeout(fetchDebounceRef.current);
		},
		[],
	);

	// ── Server-initiated turn discovery (push-architecture S3, 2026-10-02) ──
	// Every turn THIS chat runs is announced on the events channel — the
	// probe→teach handoff, a job wake, another tab's send, the
	// missed-on-mount case. This replaces the retired watch loop and the
	// 1500ms fallback record poll: discovery is no longer a polling window
	// that can expire. Handlers read REFS, not closure state — events fire
	// between renders, and a ref holds the live value at event time.
	const statusRef = useRef(status);
	statusRef.current = status;
	/** Fix B (2026-10-02): turn-settled arrived for OUR OWN turn — the
	 * record is durable (endTurn fires only after persistTurn); the ready
	 * flip consumes this flag to canonize the view onto the record. See the
	 * settle effect and the turn-settled handler below. */
	const settleAnnouncedRef = useRef(false);
	useServerEvent("turn-started", (p) => {
		// Known non-issue: beginTurn emits before registerTurn in the same
		// synchronous request flow; a GET /stream inside that sub-ms window
		// gets a settled response — unwinnable by a network round-trip,
		// self-healing via the eventual turn-settled. Do not engineer around.
		if (p.chatId !== chatId) return;
		if (localStreamRef.current) return; // our OWN turn — the 409-race guard
		if (turnInFlightRef.current) return; // already attached
		attachToRunningTurn();
	});
	useServerEvent("turn-settled", (p) => {
		if (p.chatId !== chatId) return;
		if (localStreamRef.current) {
			// Our own [DONE] path owns the BUSY settle — but not a no-op (fix B,
			// 2026-10-02): the event is the record-durable guarantee (endTurn
			// fires only after persistTurn), and it reliably beats [DONE] here
			// (endTurn emits from onFinish before the response terminates). Flag
			// it; the ready flip consumes the flag and canonizes the view onto
			// the record. (If [DONE] somehow won this race instead, this branch
			// didn't run and the fully-idle branch below already synced.)
			settleAnnouncedRef.current = true;
			return;
		}
		if (turnInFlightRef.current) {
			// The attached stream's terminal frame owns the normal settle —
			// syncing HERE would swap a stale snapshot mid-stream (the
			// continuation-coalescing law, see the jobs poll above). Only
			// the error case heals: the attached stream died, and the settle
			// says persistTurn has made the record durable truth.
			if (statusRef.current === "error") {
				setTurnInFlight(false);
				clearError();
				void syncFromServer();
			}
			return;
		}
		// Fully idle — a turn we never saw (every window missed): adopt now.
		void syncFromServer();
	});
	useServerEvent("compaction-changed", (p) => {
		// The settle-kick's background summary: while it runs, sends gate
		// (the next turn's server-side ensureCompacted awaits it anyway —
		// this only keeps the affordance honest). On finish, record-changed
		// (emitted by the compaction write itself) carries the marker in.
		if (p.chatId !== chatId) return;
		setCompacting(p.running);
	});
	useServerEvent("record-changed", (p) => {
		// The silent dismissal write (A2, 2026-10-03): no turn ever ran, so
		// only the record moved. Other tabs and post-error windows adopt;
		// our OWN dismissal already rendered its optimistic append — syncing
		// here too is harmless (the adoption law swaps local ids for the
		// server's). Busy states ignore it: a running turn owns the view,
		// and the write is 409-guarded against exactly that anyway.
		if (p.chatId !== chatId) return;
		if (localStreamRef.current || turnInFlightRef.current) return;
		void syncFromServer();
	});

	const onSend = () => {
		if (!isShownOnPage(sessionFindScopeRef.current, controller) || preparing) return;
		if (openingDraftRef.current !== null) {
			deliverOpeningPrompt(textRef.current.trim(), { captureNative: true, imageDraft: composerImageDraft, captureImages: composerClipboard.capture });
			return;
		}
		void prepareText(undefined, undefined, undefined, composerClipboard.capture);
	};

	const canonicalSourceIds = useMemo(() => new Set(canonicalMessages.map(message => message.id)), [canonicalMessages]);
	const transcriptIds = useMemo(() => transcriptEntryIdentity(canonicalMessages), [canonicalMessages]);
	const structurePanel = useSessionStructurePanel(shape === "teaching" ? surfaceTarget : undefined);
	const structureButtonRef = useRef<HTMLButtonElement>(null);
	const openStructure = structurePanel.open;
	useEffect(() => {
		const shortcut = kbdEventForChat("open-session-structure");
		const onShortcut = (event: Event) => {
			const opener = structureButtonRef.current;
			if (opener && !opener.disabled && isShownOnPage(opener, controller) && openStructure(opener, true)) event.preventDefault();
		};
		window.addEventListener(shortcut, onShortcut);
		return () => window.removeEventListener(shortcut, onShortcut);
	}, [controller, openStructure]);
	const [structureFilters, setStructureFilters] = useSessionStructureFilters(chatId);
	const structureOpen = structurePanel.root !== null;
	const overviewId = useCallback((source: LhViewMessage | LhViewPart) => structureOpen ? transcriptIds.entry(source, "overview") : undefined, [structureOpen, transcriptIds]);
	const followStructure = useCallback((destination: OverviewDestination) => {
		const context = scrollContextRef.current;
		const transcript = context?.scrollRef.current;
		if (!context || !transcript) return;
		const target = resolveOverviewTarget(transcript, destination);
		if (target) jumpToSessionTarget(target, transcript, context);
	}, []);
	const renderAssistantPart = (part: LhViewPart, key: TranscriptEntry["key"]): TranscriptEntry[] => {
		const streaming = part.state === "input-streaming" || (part.id !== undefined && part.id === activeMarkdownPartId);
		const entry = (node: ReactNode, kind: TranscriptEntryKind, isQuestion = false, before?: TranscriptEntry | null): TranscriptEntry[] => {
			const item: TranscriptEntry = { key, kind, node, rail: kind === "prose" || isQuestion,
				overviewId: kind === "prose" || isQuestion ? overviewId(part) : undefined };
			return before ? [{ ...before, rail: true }, item] : [item];
		};
		const questionAnchor = (): TranscriptEntry[] => {
			const id = part.state === "input-available" ? overviewId(part) : undefined;
			return id ? [{ key: `question-anchor:${key}`, kind: "anchor", node: <span data-session-overview-entry={id} data-transcript-anchor="" /> }] : [];
		};
		if (part.state === "output-error" && part.type.startsWith("tool-") && part.errorText !== "Operation aborted") {
			return entry(<TranscriptNote align="center" testId="tool-retry">Retrying…</TranscriptNote>, "work");
		}
		switch (part.type) {
			case "text": {
				const sourceId = textPartMessageId(part.id);
				const jumpId = sourceTextJumpId(part, sourceTextParts);
				const blank = !part.text?.trim();
				return entry(
					<div id={jumpId ? messageAnchorId(jumpId) : undefined} data-source-message-id={sourceId ?? undefined} className="lh-source-passage" data-transcript-anchor={blank ? "" : undefined}
						data-transcript-entry-text={blank ? undefined : ""}>
						{!blank && <MessageResponse streaming={streaming}>{part.text}</MessageResponse>}
					</div>, blank ? "anchor" : "prose",
				);
			}
			case "data-plan-block":
				// A frozen snapshot — rendered as carried, never re-derived.
				return entry(<PlanBlock data={part.data as PlanBlockData} onOpen={openPlan} />, "block");
			case "tool-coding_question": {
				if (part.state !== "output-available") return questionAnchor();
				const input = part.input as CodingQuestionToolInput | undefined;
				const output = part.output as { answer?: string; thinking?: string; readingThinking?: string; testResult?: CodingTestResult } | undefined;
				const renderer = getQuestionRenderer("coding_question");
				if (!renderer || !input?.payload) return [];
				const reading = output?.readingThinking ? readingThinkingEntry(key, output.readingThinking) : null;
				return entry(
					renderer.questionAnswered({
						question: input.question,
						language: input.payload.language,
						answer: output?.answer ?? "",
						modelSolution: input.payload.modelSolution,
						grading: output?.testResult,
						thinking: output?.thinking,
					}),
					"block",
					true,
					reading,
				);
			}
			case "tool-quiz":
			case "tool-probe":
			case "tool-ask_user_question":
			case "tool-explain":
			case "tool-recall": {
				const malformed = !busy && malformedQuestions.find(call => call.messageId === part.sourceMessageId && call.contentIndex === part.sourceContentIndex && call.toolCallId === part.toolCallId);
				if (malformed) return entry(<MalformedQuestion disabled={!!pending || compacting}
					reason={pending ? "Answer or discard the remaining question first." : undefined}
					onRetry={() => {
						draftRef.current = null;
						void send({ type: "retry-question", messageId: malformed.messageId, contentIndex: malformed.contentIndex, toolCallId: malformed.toolCallId });
					}} />, "block", true);
				if (part.state !== "output-available") return questionAnchor();
				const answer = part.output as QuestionAnswerData;
				const reading = answer.dismissed ? null : readingThinkingEntry(key, answer.readingThinking || undefined, answer.images?.readingThinking);
				return entry(<AnsweredCard answer={answer} input={part.input} toolCallId={part.toolCallId} toolName={part.type.slice(5)} />, "block", true, reading);
			}
			default: {
				if (!part.type.startsWith("tool-")) return [];
				const toolName = part.type.slice(5);
				const Builtin = artifactRenderers[toolName];
				if (!Builtin || !showsSettledArtifact(Builtin, part)) return [];
				return entry(<Builtin part={{ ...part, state: part.state ?? "input-available", toolCallId: part.toolCallId ?? "" }} />, artifactTranscriptKind(Builtin));
			}
		}
	};

	const renderAssistantEntries = (m: LhViewMessage, teach: number | null, liveTail: boolean, _groupKey: string): TranscriptEntry[] => {
		const entries: TranscriptEntry[] = [];
		const teachingCut = (): TranscriptEntry => ({ key: "teach", kind: "cut", node: <PhaseDivider phase="teach" />, rail: true });
		if (teach === -1) entries.push(teachingCut());
		let thoughts: { key: TranscriptEntry["key"]; stepKey?: TranscriptEntry["key"]; text: string; streaming: boolean; part: LhViewPart }[] = [];
		let anchors: TranscriptEntry[] = [];
		let sourceId: string | undefined;
		let sourceStepKey: TranscriptEntry["key"] | undefined;
		let thoughtFromThisTurn = false;
		const flushThinking = (atTail = false) => {
			const first = thoughts[0];
			if (!first) return;
			const segments = thoughts.filter(({ text }) => text.trim());
			const working = thoughts.some(({ streaming }) => streaming) || (atTail && liveTail && thoughtFromThisTurn);
			if (segments.length || working) entries.push({
				key: `thought:${first.stepKey ?? first.key}`, kind: "work", provisional: !segments.length, rail: true,
				node: <Reasoning isStreaming={working}>
					<ReasoningTrigger />
					<ReasoningContent>{segments}</ReasoningContent>
				</Reasoning>,
			});
			entries.push(...anchors);
			thoughts = [];
			anchors = [];
			thoughtFromThisTurn = false;
		};
		const add = (entry: TranscriptEntry) => {
			if (entry.kind === "anchor" && thoughts.length) anchors.push(entry);
			else {
				flushThinking();
				entries.push(entry);
			}
		};

		for (const [pi, part] of m.parts.entries()) {
			if (part.type === "step-start") {
				sourceId = part.sourceMessageId;
				sourceStepKey = transcriptIds.part(part) ?? pi;
				if (teach === pi) flushThinking();
				if (sourceId && !sourceTextParts.has(sourceId)) add({ key: `anchor:${sourceStepKey}`, kind: "anchor", node: <span id={messageAnchorId(sourceId)} data-transcript-anchor="" /> });
				if (teach === pi) add(teachingCut());
				continue;
			}
			if (part.type === "reasoning") {
				// A jump to a later step inside a collapsed run lands at its
				// disclosure, not at an invisible target inside the content.
				entries.push(...anchors);
				anchors = [];
				thoughts.push({ key: transcriptIds.part(part) ?? part.id ?? pi, stepKey: sourceStepKey, part, text: part.text ?? "", streaming: part.id !== undefined && part.id === activeMarkdownPartId });
				thoughtFromThisTurn ||= sourceId !== undefined && !canonicalSourceIds.has(sourceId);
				continue;
			}
			for (const entry of renderAssistantPart(part, transcriptIds.part(part) ?? part.id ?? pi)) add(entry);
		}
		flushThinking(true);
		return entries;
	};

	const renderTranscriptMessage = (m: LhViewMessage, index?: number): TranscriptGroup => {
		const mi = index ?? -1;
		const key = transcriptIds.group(m, mi);
		const older = mi < newestTurnFrom ? "" : undefined;
		if (m.role !== "user") {
			// Teaching first begins at the node-tagged quiz's provider step,
			// not above the earlier PlanBlock if both are in the same group.
			const teach = transcriptTeachingCut(m, mi, phases);
			return {
				key, actionRail: m.role === "assistant", entries: renderAssistantEntries(m, teach, status === "streaming" && mi === messages.length - 1, key),
				wrap: (nodes, visible) => <Message from="assistant" className="lh-transcript-flow lh-transcript-assistant" data-transcript-row={visible ? "" : undefined}
					data-older-transcript-row={visible ? older : undefined} data-transcript-anchor={visible ? undefined : ""}>
					<MessageContent className={`lh-transcript-flow w-full${visible ? "" : " overflow-visible"}`} data-transcript-anchor={visible ? undefined : ""}>{nodes}</MessageContent>
				</Message>,
			};
		}
		const single = (kind: TranscriptEntryKind, node: ReactNode, isArtifact = false): TranscriptGroup => ({
			key, entries: [{ key, kind, node, rail: true,
				overviewId: kind === "learner" || isArtifact ? overviewId(m) : undefined }],
		});
		if (isSubagentSteer(m)) {
			const presentation = describeSubagentSteer(m);
			return single(presentation.kind,
				<SubagentSteerCard message={m} presentation={presentation} pageTarget={surfaceTarget} demoSourcePending={index === undefined}
					restoreDemo={restoredDemos.has(m.id)} onDemoOpen={reportDemoOpen} />, !!presentation.data);
		}
		if (m.parts.some(part => part.type === "data-probe-handoff")) return single("cut", <PhaseDivider phase="plan" />);
		// User-role system markers are not learner prose or empty bubbles.
		if (m.parts.length && m.parts.every(part => part.type.startsWith("data-"))) {
			return { key, entries: m.parts.flatMap((part, pi): TranscriptEntry[] => {
				let node: ReactNode;
				let flowKind: TranscriptEntryKind = "block";
				switch (part.type) {
					case "data-graph-context": node = <GraphContextCard data={part.data as GraphContextData} />; break;
					case "data-compaction":
						node = <CompactionMomentDivider data={part.data as CompactionDividerData} />; flowKind = "work"; break;
					case "data-compaction-cut":
						node = <CompactionCutDivider data={part.data as CompactionDividerData} />; flowKind = "cut"; break;
					case "data-practice-thinking": node = <ThinkingCard data={part.data as PracticeThinkingData} />; break;
					case "data-practice-next": node = <div data-testid="practice-next-line" className="flex items-center justify-center gap-1.5 font-ui text-xs font-medium uppercase tracking-wide text-muted-foreground">
						<ArrowRightIcon className="size-3" /> Next problem
					</div>; break;
					default: return [];
				}
				return [{ key: pi, kind: flowKind, node, rail: true }];
			}) };
		}
		// Preserve the learner's rail and literal text, not tutor Markdown.
		const learnerText = m.parts.filter(part => part.type === "text").map(part => part.text).join("\n");
		const learnerImages = m.parts.filter(part => part.type === "image");
		const learner = single("learner", <div data-testid="user-message" data-learner-passage="" data-transcript-row="" data-older-transcript-row={older}
			className={cn(transcriptLearnerSurfaceClass, "w-full py-1 pl-[14px] pr-4 font-ui text-xs")}>
			<div className="font-medium uppercase tracking-wide text-muted-foreground">You</div>
			<div className="lh-prose whitespace-pre-wrap text-foreground" data-transcript-entry-text="">
				<PathText text={learnerText} />
			</div>
			<SubmittedImages images={learnerImages.map(part => ({ type: "image" as const, data: part.data as string, mimeType: part.mimeType as string }))} />
		</div>);
		return learner;
	};

	const transcriptTail: TranscriptEntry[] = [];
	if (messages.length === 0 && !busy) transcriptTail.push({ key: "empty", kind: "block", node: <ConversationEmptyState
		title="New session" description="The teacher will open by probing what you already know." /> });
	// These cues use the spacing of reasoning but may disappear without
	// leaving a row, so neither can commit a rule.
	if (compacting) transcriptTail.push({ key: "compacting", kind: "work", provisional: true, node: <TranscriptWorkingNote label="Compacting context" /> });
	if (status === "submitted" || turnInFlight) transcriptTail.push({ key: "working", kind: "work", provisional: true, node: <PendingTurnIndicator evaluating={evaluating} /> });
	if (openingError) transcriptTail.push({ key: "opening-error", kind: "block", node: <p role="alert" className="text-sm text-destructive">{openingError}</p> });
	if (error) transcriptTail.push({ key: "error", kind: "block", node: (
		<div className="flex items-center justify-between gap-3 rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm">
			<span>Something went wrong: {error.message}</span>
			{retryable && <Button variant="outline" size="xs" data-testid="retry-failed-turn" onClick={retryFailedTurn}>Retry</Button>}
		</div>
	) });

	return (
		<ChatActionsContext.Provider
			value={{
				chatId,
				syncFromServer,
				sendText: (t: string) => { void prepareText(t); },
				openSetup: () => setSetupOpen(true),
			}}
		>
		<SessionMermaidContext.Provider
			value={{
				openMermaid: setMermaidFocus,
				openFigure: (svg, inverted) => setFigureFocus({ svg, inverted }),
				openImage: image => setFigureFocus({ image }),
			}}
		>
		<JobsContext.Provider value={jobs}>
		<SavedDispatchReturnsContext.Provider value={dispatchReturns}>
		<CitationActionsContext.Provider value={citationActions}>
		{/* The session surface: the transcript column (header + scroller) and
		    the plan-tree panel as full-height SIBLINGS — the panel spans top to
		    bottom exactly like the left sidebar, and the header spans from
		    the left sidebar's edge to the panel's edge. The
		    dock overlays the column bottom (outside the scroller); a spacer in
		    the transcript reserves its height. data-session-surface scopes the
		    session's reading rules (keep inline code/math whole when they fit, globals.css). */}
		<div ref={pageFrameRef} data-page-frame="" data-session-surface="" className="flex h-dvh min-w-0">
			<div data-lh-panel="main" className="relative flex min-w-0 flex-1 flex-col">
				{/* The top bar is its own block (owner, top-fade round 4): in flow
				    above the scroller on the plain page background — no gradient. Its
				    bottom outline (border-b border-border) matches the one that
				    separates the left sidebar — same width, same color (owner, r5).
				    h-15 (60px), not py-2: the toggle (a size-9 icon button) renders
				    only while the sidebar is CLOSED — an auto-height row would
				    collapse when it disappears and shift the header contents up.
				    60px is an ALIGNMENT, not just a size: it equals the sidebar's
				    LH wordmark band, so the header's border-b continues that
				    band's bottom edge as one line across the app (owner, round 6). */}
				<TopBar
					companionReveal={<RightPanelRevealButton target={surfaceTarget} />}
					// While renaming the bar is NOT a drag surface: app-region:drag
					// would eat the mousedown, so click-to-escape (below) could
					// never fire. Rename mode is interactive mode (owner ask) —
					// TopBar's one escape hatch.
					drag={!renaming}
					onMouseDown={(e) => {
						// Escape hitbox: any mousedown outside the input itself blurs
						// it, running the existing onBlur commit path. The input
						// shrinks to fit; clicking anywhere else in the bar exits
						// rename mode (owner ask).
						if (renaming && e.target !== titleInputRef.current) titleInputRef.current?.blur();
					}}
				>
					{renaming ? (
						<>
							<input
								ref={titleInputRef}
								value={titleDraft}
								onChange={(e) => setTitleDraft(e.target.value)}
								onKeyDown={(e) => {
									if (!isInteractionScopeEligible(e.currentTarget, controller)) return;
									if (e.key === "Enter") void commitRename(titleDraft);
									// stopPropagation claims the Esc (keyboard wave A):
									// closing rename must not also abort a turn.
									else if (e.key === "Escape") {
										controller?.claimEscape(e);
										e.stopPropagation();
										setRenaming(false);
									}
								}}
								onBlur={() => void commitRename(titleDraft)}
								spellCheck={false}
								data-plugin-chrome-title
								aria-label="Session title"
								title="Rename this session"
								className="lh-no-drag min-w-[8ch] max-w-[70%] shrink-0 bg-transparent font-title text-3xl tracking-tight caret-current outline-none [field-sizing:content]"
							/>
							{/* flex-1 spacer during rename too, so the chips stay at
							    the right edge; clicks here commit via the header
							    mousedown handler. */}
							<div className="min-w-4 flex-1" aria-hidden="true" />
						</>
					) : (
					<>
						<Hint
							// F2 renames (registry) — surfaced on the hover.
							label="Rename session"
							action="rename-session"
							side="bottom"
						>
<button
							type="button"
														onClick={() => {
								setTitleDraft(titleText);
								setRenaming(true);
							}}
							data-plugin-chrome-title
							className="lh-no-drag -mx-1.5 min-w-4 shrink cursor-text truncate rounded-md px-1.5 text-left font-title text-3xl tracking-tight transition-colors hover:bg-accent"
						>
							{titleText}
							</button>
						</Hint>
							{/* flex-1 spacer: keeps the chips at the right edge AND stays a
							    drag surface (no carve-out) — the freed bar is grippable. */}
							<div className="min-w-4 flex-1" aria-hidden="true" />
					</>
					)}
					{/* The plan chip gives access to the full-DAG popup at every width;
					    the marginalia is the wide-screen glance view. */}
					{planTree && (
						<Hint label={planOpen ? "Close the plan" : "Open the full plan"} side="bottom">
							<button
								type="button"
								data-testid="plan-chip"
								aria-expanded={planOpen}
								onClick={(e) => {
									blurAfterPointerClick(e);
									if (planOpen) closePlan(); else openPlan();
								}}
								className={cn(
									"lh-no-drag flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium uppercase tracking-wide transition-colors",
									planOpen
										? "border-border bg-accent text-foreground"
										: "border-border/80 text-muted-foreground hover:border-border hover:text-foreground",
								)}
							>
								<WaypointsIcon className="size-3.5 text-primary" aria-hidden />
								Plan
							</button>
						</Hint>
					)}
					{shape === "teaching" && (
						<Hint label="Open session structure" side="bottom">
							<button ref={structureButtonRef} type="button" data-testid="session-structure-chip" aria-label="Session structure" aria-expanded={structurePanel.shown}
								disabled={!surfaceTarget} onClick={event => structurePanel.open(event.currentTarget)}
								className={cn("lh-no-drag flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium uppercase tracking-wide transition-colors disabled:cursor-default",
									structurePanel.shown ? "border-border bg-accent text-foreground" : "border-border/80 text-muted-foreground hover:border-border hover:text-foreground")}>
								<ListTreeIcon className="size-3.5 text-primary" aria-hidden />
								Structure
							</button>
						</Hint>
					)}
					<TopBarRecordingSign />
					{/* The extraction ring (owner-locked redesign, 2026-09-24): fills
					    with uncovered vs the chunk threshold, pulses while a run is in
					    flight, vanishes when the graph is off. Click → the exact
					    numbers. A session without a record has no coverage ring. */}
					{hasRecord && <CoverageRing chatId={chatId} refreshKey={coverageTick} />}
					<Hint label="Open Notes (⌘⇧N)" side="bottom">
						<button ref={notesButtonRef} type="button" data-testid="open-notes-button" aria-label="Open Notes" aria-expanded={notesPanel.shown}
							disabled={!surfaceTarget} onClick={event => openNotes(event.currentTarget, true)}
							className={cn("lh-no-drag flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium uppercase tracking-wide transition-colors disabled:cursor-default",
								notesPanel.shown ? "border-border bg-accent text-foreground" : "border-border/80 text-muted-foreground hover:border-border hover:text-foreground")}>
							<StickyNoteIcon className="size-3.5 text-primary" aria-hidden />
							Notes
						</button>
					</Hint>
					<SessionKindTag kind={kind} />
				</TopBar>

				<SessionFind scopeRef={sessionFindScopeRef} scrollContextRef={scrollContextRef} />
				<div ref={sessionFindScopeRef} data-page-main-body="" className="lh-chat-session-layout relative flex min-h-0 flex-1">
				<Conversation className="h-full min-w-0 flex-1" initial="instant" contextRef={scrollContextRef}>
					<SessionMessageNavigation />
					<TranscriptElementReporter onElement={setTranscriptElement} />
					<ConversationContent scrollClassName="relative" className="min-h-full gap-0 p-0" style={dockExitFloor ? { minHeight: `max(100%, ${dockExitFloor}px)` } : undefined}>
						<div ref={transcriptColumnRef} data-session-find-root="" className={`${COLUMN} lh-transcript-flow flex ${dockExitFloor ? "flex-none" : "flex-1"} flex-col pt-4`}>
							{renderTranscriptFlow([...transcriptRows.map(({ message, index }) => renderTranscriptMessage(message, index)), { key: "session-tail:", entries: transcriptTail }])}
						</div>

						{/* The dock's reserved tail (DockOverlay reports its height):
						    keeps at-rest transcript content scrolling fully clear of
						    the overlay — the flow-space replacement for the old
						    sticky dock. Zero only pre-measurement (the first layout
						    effect reports before paint). */}
						<div aria-hidden data-testid="dock-spacer" style={{ height: dockReserve }} />
				</ConversationContent>
				{/* The dock: an overlay sibling of the scroller (the
				    use-stick-to-bottom pattern). The scroll-down button lives
				    INSIDE the overlay now (owner refinement round, 2026-09-24):
				    anchored to the dock block's top edge, so it rides every
				    height morph (typing, a question growing the band, the
				    fold) and NEVER overlaps the composer. */}
				<DockOverlay
					statsPortalHostRef={sessionFindScopeRef}
					pending={pending}
					onPrepareBuiltin={prepareBuiltin}
					answerImageDraft={pending ? questionImageDraft(pending.key) : undefined}
					practiceDraftKey={activeProblemOccurrence ? nativeSubmissionDraftKey(nativeMessages, activeProblemOccurrence) : undefined}
					onPrepareThinking={prepareThinking}
					preparing={preparing}
					preparationStatus={preparationError ? <p role="alert" className="px-4 py-2 text-sm text-destructive">{preparationError}</p> : null}
					reconciliation={reconciliation}
					onRetrySync={() => { void reconcile(); }}
					initialQuestionDraft={pending ? questionDraft(pending.key)?.form : undefined}
					onSaveQuestionDraft={(form) => { if (pending) saveQuestionDraft(pending.key, { form }); }}
					practice={activeProblem}
					compactionRunning={compacting}
					onSubmitThinking={submitThinking}
					chatId={chatId}
					onModelChange={recordSelectedModel}
					plan={hasPlan ? <PlanMarginalia messages={messages} /> : undefined}
					onOpenPlan={openPlan}
					requiresReveal={requiresReveal}
					readingThinking={readingThinkingSeed.value}
					readingThinkingRevision={readingThinkingSeed.revision}
					onReadingThinking={(value) => { applyReadingThinking(value); }}
					phase={phases.at(-1) ?? "probe"}
					turns={turns}
					contextTokens={contextTokens}
					cliContextWindow={cliContextWindowOf(nativeMessages)}
					pricing={pricing}
					onReserve={reportDockReserve}
					dictationSlot={<DictationBar dictation={dictation} />}
					dictationCancel={dictation.cancel}
					queuedSteers={visibleQueuedSteers(steerQueue, nativeMessages)}
					setupCta={
						zeroKeys ? (
							<ZeroKeysPill onOpen={() => setSetupOpen(true)} />
						) : (
							!configured && (
								<div className="pointer-events-auto mb-2 flex justify-center">
									<button
										type="button"
										data-testid="setup-cta"
										onClick={() => setSetupOpen(true)}
										className="rounded-sm border border-border bg-card px-3 py-1.5 font-ui text-xs text-foreground transition-colors hover:border-muted-foreground/50 hover:bg-accent cursor-pointer"
									>
										Set up your models
									</button>
								</div>
							)
						)
					}
					composer={
						<ChatSessionComposer
							// Stop aborts ANY in-flight turn (stream-reattach wave): the
							// square renders while a reattached/wake turn runs too — the
							// abort channel kills it server-side; stop() alone would
							// only detach our view.
							busy={busy}
							value={textRef.current}
							pendingInput={false}
							clipboard={composerClipboard}
							revision={composerDraftRevision}
							onChange={recordComposerText}
							inputRef={composerInputRef}
							onSend={onSend}
							onStop={abortInFlightTurn}
							sendAllowed={sendAllowed}
							dictationActive={dictation.active}
							onEscape={dictation.active ? dictation.cancel : undefined}
							// The pause affordance (owner round 16): the placeholder
							// IS the hint — empty state, exactly where Enter-on-empty
							// applies.
							nextProblem={nextReady}
							onNext={sendNext}
							placeholder={nextReady ? "Ask anything, or press Enter for the next one." : undefined}
						/>
					}
					onSubmitAnswer={(output) => {
						if (!pending || !canStartModelWork()) return;
						// THE ANSWER IS THE QUESTION CALL'S TOOL RESULT (fork 1, owner
						// 2026-09-26): one input event, one turn — the hook appends
						// the optimistic graded result (the AnsweredCard shows at
						// once) and the server's write-ahead persists it before the
						// turn; the teacher's reaction streams below it. Dismissals
						// ride the same callback (QuestionAnswerData.dismissed). The
						// reading-thinking draft rides along (owner 2026-10-03) — the
						// check answer is its only carrier.
						saveQuestionDraft(pending.key, { readingThinking: readingThinkingRef.current });
						const reading = readingThinkingRef.current.trim() || undefined;
						// The pending-id effect clears this only when the question
						// actually leaves. An offline preflight keeps the draft visible.
						const send = () => submitAnswer(pending.tool, pending.toolCallId, reading ? { ...output, readingThinking: reading } : output, pending.key);
						// Never wait for the helper. The server atomically appends new
						// raw side updates with this main answer.
						send();
					}}
				/>
				</Conversation>

				{/* The session-scoped focuses (chrome-melt wave, 2026-09-19): mounted
				    INSIDE the session area — absolute inset-0 siblings of the scroller,
				    so they own the area below the drag bar, right of the sidebar, and
				    the top bar stays sharp + draggable while a focus is open. */}
				<SurfaceRegion target={surfaceTarget}>
				{mermaidFocus !== null && (
					<MermaidOverlay chart={mermaidFocus} onClose={() => setMermaidFocus(null)} />
				)}
				{figureFocus !== null && (
					<MermaidOverlay
						{...figureFocus}
						onClose={() => setFigureFocus(null)}
					/>
				)}
				{planOpen && (surfaceTarget
					? <SessionPlanPopup pageTarget={surfaceTarget} restored={planRestored} messages={messages} onClose={closePlan} nodeLink={planNodeLink} onFollowNode={followPlanNode} onDockChange={onPlanDockChange} />
					: <PlanPopup messages={messages} onClose={closePlan} nodeLink={planNodeLink} onFollowNode={followPlanNode} />)}
				<SelectionToolbar viewport={transcriptElement} pageTarget={surfaceTarget} actions={selectionActions} />
				{citationEdit && (
					<CitationCommentPopover
						key={`${citationEdit.start}:${citationEdit.link}`}
						target={citationEdit}
						transcript={transcriptElement}
						composer={() => citationEdit.input?.isConnected ? citationEdit.input : citeInput()}
						onClose={() => setCitationEdit(null)}
						onSend={() => {
							const input = citationEdit.input?.isConnected ? citationEdit.input : citeInput();
							if (input === composerInputRef.current) onSend();
							else if (input) requestAnimationFrame(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
						}}
					/>
				)}
				</SurfaceRegion>
				<AbortTurnDialog mode={abortAsk} onClose={closeAbortAsk} onConfirm={confirmAbort} busy={busy} />
				</div>
			</div>
			<RightPanelRegion regionRef={rightPanelRef} nativeTarget={surfaceTarget} />
			{structurePanel.root && createPortal(<SessionStructureTab visible={structurePanel.shown} messages={messages} sideEntries={sideEntries}
				phaseTimeline={phases} overviewId={overviewId} plan={planTree} filters={structureFilters}
				onFilters={setStructureFilters} onJump={followStructure} />, structurePanel.root)}
			{notesPanel.root && createPortal(<SessionNotesPanel chatId={chatId} focusRequestKey={notesFocusKey} />, notesPanel.root)}
		</div>
		</CitationActionsContext.Provider>
		</SavedDispatchReturnsContext.Provider>
		</JobsContext.Provider>
		</SessionMermaidContext.Provider>
		{/* The BYOK setup flow (owner, 2026-09-22): one mount serves the
		    persistent CTA, the refused-send interception, and the job cards'
		    deep-link. Save keeps the draft in the composer — it never sends
		    (owner ruling 2026-10-09); Esc also keeps it (the dialog is
		    closable by design — the gate is the server, not this modal). */}
		<SetupDialog
			open={setupOpen}
			onClose={() => setSetupOpen(false)}
			onDone={() => {
				setSetupOpen(false);
				// Save only saves (owner ruling 2026-10-09): the draft went
				// home into the composer at refusal time and STAYS there —
				// the learner sends it themselves.
			}}
		/>
		</ChatActionsContext.Provider>
	);
}

/**
 * The floating blob: ONE persistent shell, OVERLAID at the bottom of the
 * column (absolute — a sibling of the scroller, the use-stick-to-bottom
 * pattern; it replaced the old in-flow sticky dock, which died of the
 * fold-latency problem below). Contents swap between the chat composer and
 * the question dock; shell height morphs between variants (WAAPI, quick). A
 * spacer at the end of the transcript (rendered by ChatView from onReserve
 * reports) holds the dock's flow-space, so at-rest content scrolls fully
 * clear of the overlay.
 *
 * Why an overlay (owner, scroll round 1): an in-flow dock IS scroll geometry
 * — folding it shrinks the scroll content, so the fold had to wait until the
 * learner was a full dock-height past the bottom (any closer and the browser
 * clamp pinned them back, re-expanding the box: the oscillation). Decoupled
 * from the flow, the fold is VISUAL ONLY: it fires as soon as the learner
 * leaves the bottom, and the reserved tail only ever GROWS while a question
 * is open (a shrinking tail would reintroduce the clamp).
 *
 * Collapse: scroll up past COLLAPSE_DIST and the dock folds into a slim bar;
 * click it (or scroll back to the bottom) to re-expand. The question form
 * stays MOUNTED while collapsed (hidden, not unmounted) so a half-made
 * selection survives.
 */
/**
 * How a teach-phase question arrives (owner ruling, 2026-09-25): collapsed
 * behind the reveal button when it follows the composer — the learner
 * reads the teaching first — but OPEN when it follows another question
 * (a queued parallel check): the reading already happened, so there is
 * nothing left to wait for and the scroll height it already had is the
 * honest height.
 */
/** The layered-Esc ruling (owner, 2026-10-04): an open overlay claims Esc —
 *  closing itself — before the abort chain may open its confirm. A mermaid
 *  focus, the plan popup, or the setup dialog over a pending question must
 *  close the OVERLAY, never dismiss the question underneath. Priority is
 *  stacking order: the abort confirm (topmost, claims via its own dialog),
 *  then the session overlays (mermaid paints above plan — later in DOM),
 *  then setup (self-closing — the gate only must not fire), then the
 *  2026-10-02 abort chain proper (question before turn). */
export type EscAbortTarget = "mermaid" | "plan" | "setup" | "question" | "problem" | "turn" | null;
	/**
 * Does the opening topic still owe its first send? The topic is the
 * server's ?prompt= or the sessionStorage stash. The gate is "no real
 * conversation yet" (no user/assistant message) — NOT emptiness: a
 * session started with map picks carries a graph-context MARKER as
 * message[0], and that scaffolding must never swallow the first send
 * (owner report, 2026-10-04: the turn went dead behind it — the old
 * `length === 0` check saw the marker and refused to fire).
 */
export function initialPromptOwed(messages: readonly { role: string }[], prompt: string | undefined, hasImages = false): boolean {
	if (!prompt && !hasImages) return false;
	return !messages.some((m) => m.role === "user" || m.role === "assistant");
}

export function escAbortTarget(s: {
	abortAsk: boolean;
	mermaidFocus: boolean;
	planOpen: boolean;
	setupOpen: boolean;
	pending: boolean;
	/** An active practice problem (practice sessions, 2026-10-04): Esc
	 *  opens the discard confirm — below a pending question (the two
	 *  never coexist, but the layering stays strict), above the turn
	 *  abort (a live turn can be running BEHIND an idle problem only in
	 *  teaching sessions — practice problems end their pose turns). */
	problem: boolean;
	busy: boolean;
}): EscAbortTarget {
	if (s.abortAsk) return null; // the popup's own Esc — claimed by the dialog
	if (s.mermaidFocus) return "mermaid";
	if (s.planOpen) return "plan";
	if (s.setupOpen) return "setup";
	if (s.pending) return "question";
	if (s.problem) return "problem";
	if (s.busy) return "turn";
	return null;
}

export function revealArrival(wasQuestion: boolean): { expanded: boolean; revealed: boolean } {
	return wasQuestion ? { expanded: true, revealed: true } : { expanded: false, revealed: false };
}

/**
 * A PROBE question's arrival state (flicker round, 2026-09-26): open iff
 * the learner is at the bottom following along; scrolled up in history →
 * arrive as the collapsed bar (owner ruling: "it should just remain
 * closed"). Decided DURING RENDER like the teach seam above — the old
 * after-paint effect painted one stale-open frame first (the box "opened
 * and immediately closed" when scrolled up). Pure for tests.
 */
export function probeArrivalExpanded(isAtBottom: boolean): boolean {
	return isAtBottom;
}

/**
 * The geometry-mute's growth rule (flicker round, 2026-09-26): a reserve
 * GROWTH while a question is pending is the dock stretching (the dictation
 * flush landing many lines at once) — the spacer lands in that commit, the
 * smooth catch-up lags by exactly the growth, and that lag is our own
 * motion, not the learner leaving, so the fold machine ignores scroll
 * events for the mute window after (reproduced d≈152 > COLLAPSE_DIST).
 * Shrinks never stamp — that path self-muted the at-bottom re-expand and
 * left the box stuck collapsed (resize round, verified live). Pure for
 * tests.
 */
export function shouldStampGeometryMute(nextH: number, prevH: number, pending: boolean): boolean {
	return pending && nextH > prevH + 1;
}

/** Reports the transcript's scroll element once StickToBottom attaches it
 *  (its ref lands after first render, like SessionMessageNavigation's). */
function TranscriptElementReporter({ onElement }: { onElement: (element: HTMLElement | null) => void }) {
	const { scrollRef } = useStickToBottomContext();
	useEffect(() => {
		if (scrollRef.current) { onElement(scrollRef.current); return () => onElement(null); }
		const id = window.setInterval(() => {
			if (!scrollRef.current) return;
			window.clearInterval(id);
			onElement(scrollRef.current);
		}, 50);
		return () => { window.clearInterval(id); onElement(null); };
	}, [scrollRef, onElement]);
	return null;
}

function useSessionNotesPanel(target: SurfaceTarget | undefined) {
	const id = "session-notes-panel";
	const boundary = findSurfaceBoundary(target);
	const panel = boundary?.rightPanel;
	const mount = useRef<{ root: HTMLElement; detach(restoreFocus: boolean): void } | null>(null);
	const [root, setRoot] = useState<HTMLElement | null>(null);
	const [shown, setShown] = useState(false);
	useEffect(() => {
		if (!panel) { setShown(false); return; }
		const sync = () => {
			const snap = panel.getSnapshot();
			setShown(snap.active === id && snap.visible);
		};
		const off = panel.subscribe(sync);
		sync();
		return off;
	}, [panel]);
	const open = useCallback((opener: HTMLButtonElement | null, focus = true) => {
		const current = findSurfaceBoundary(target);
		const livePanel = current?.rightPanel;
		const slot = livePanel?.region.querySelector<HTMLElement>("[data-right-panel-mounts]");
		if (!current || !livePanel || !slot || current.signal.aborted || livePanel.getPageLifetime() !== current.signal) return false;
		if (mount.current) {
			if (focus) livePanel.revealEntry(id);
			return true;
		}
		const entry = slot.ownerDocument.createElement("div");
		entry.className = "relative flex min-h-0 min-w-0 flex-1 flex-col outline-none";
		entry.dataset.rightPanelEntry = "";
		entry.tabIndex = -1;
		const expire = () => detach(false);
		const detach = (restoreFocus: boolean) => {
			if (mount.current?.root !== entry) return;
			mount.current = null;
			current.signal.removeEventListener("abort", expire);
			livePanel.remove(id, restoreFocus);
			entry.remove();
			setRoot(existing => existing === entry ? null : existing);
		};
		slot.append(entry);
		mount.current = { root: entry, detach };
		current.signal.addEventListener("abort", expire, { once: true });
		livePanel.add({ id, title: "Notes", root: entry, opener, close: () => detach(true) });
		setRoot(entry);
		if (focus) livePanel.revealEntry(id);
		return true;
	}, [target]);
	useLayoutEffect(() => () => { mount.current?.detach(false); }, [target]);
	return { open, root, shown };
}

/** Host-only composition/test seam. */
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
	/** The local session body, outside the transcript's clipping container. */
	statsPortalHostRef?: React.RefObject<HTMLElement | null>;
	pending: ReturnType<typeof pendingQuestionOf>;
	onPrepareBuiltin: PrepareBuiltinSubmission;
	answerImageDraft?: ClipboardImageDraft;
	practiceDraftKey?: string;
	onPrepareThinking: PrepareThinkingSubmission;
	preparing: boolean;
	preparationStatus: React.ReactNode;
	reconciliation: "ready" | "syncing" | "failed";
	onRetrySync(): void;
	initialQuestionDraft?: QuestionFormDraft;
	onSaveQuestionDraft: (draft: QuestionFormDraft) => void;
	/** Compaction running for this chat (round 14) — the docks' submit
	 *  affordance gate (the server's registry is the real one). */
	compactionRunning: boolean;
	/** The ACTIVE practice problem (practice sessions, 2026-10-04):
	 *  {toolCallId, input} — dock ownership exactly like a pending
	 *  question (the composer is replaced); null in teaching sessions. */
	practice: { toolCallId: string; input: unknown } | null;
	/** (commit, text) — the practice dock's two submit lanes. */
	onSubmitThinking: (text: string) => void;
	/** Teach-phase pending question: arrives collapsed behind the reveal button (W5). */
	requiresReveal: boolean;
	/** The reading-thinking draft (owner 2026-10-03) — owned by ChatView so
	 *  the submit + dismissal seams (outside this overlay) can merge it. */
	readingThinking: string;
	readingThinkingRevision: number;
	onReadingThinking: (v: string) => void;
	/** Session phase at the pending question — scales the thinking field. */
	phase: Phase3;
	/** The session's usage log — the stats bar beneath the composer folds it. */
	turns: TurnUsage[];
	contextTokens: number | null;
	cliContextWindow: ReturnType<typeof cliContextWindowOf>;
	pricing?: SessionPricing;
	composer: React.ReactNode;
	onSubmitAnswer: (output: QuestionAnswerData) => void;
	/** The model control's pass-through (the stats bar hosts it). */
	chatId: string;
	onModelChange: (model: string | undefined) => void;
	/** Reports the dock's settled height (block + gradient), and on a
	 *  shrinking exit from a docked question/problem, the current viewport's
	 *  lower edge in transcript coordinates. */
	onReserve: (height: number, exitFloor?: number) => void;
	/** The plan marginalia's content (the bare diagram) — rendered only
	 *  while a question owns the band. Null until a plan exists. */
	plan?: React.ReactNode;
	/** Opens the full-DAG popup (the marginalia + chip share it). */
	onOpenPlan: () => void;
	/** The dictation strip (STT wave): rendered in the stats bar's middle
	 *  slot — the mic button + live meter (components/dictation.tsx). */
	dictationSlot?: React.ReactNode;
	/** Esc in a pending question's field stops dictation (the strip is the
	 *  stats bar's; the stop belongs to the page-owned hook, threaded down). */
	dictationCancel?: () => void;
	/** The queued-steer indicator's lines (composer steering, 2026-10-03):
	 *  already filtered by visibleQueuedSteers — only undrained steers. */
	queuedSteers: QueuedSteerLine[];
	/** The persistent setup CTA (BYOK, owner 2026-09-22): the same pill
	 *  home and /chat/new carry, above the composer while slots are unset. */
	setupCta?: React.ReactNode;
}) {
	const controller = useOptionalInteractionLayers();
	const { isAtBottom, scrollToBottom, scrollRef } = useStickToBottomContext();
	// Render-fresh bottom state (flicker round): the arrival block below reads
	// it DURING RENDER — the same value the after-paint effect used to read a
	// frame too late. Assigned per render like the other refs below.
	const atBottomRef = useRef(isAtBottom);
	atBottomRef.current = isAtBottom;
	// Teach-phase mount (session reload with a pending check): the dock starts
	// as the collapsed invitation too — the check must not pop open on reload.
	const [expanded, setExpanded] = useState(!requiresReveal);
	// Reveal state (W5): false until the learner clicks the invitation. While
	// false, the scroll machine must NOT auto-expand at the bottom — the
	// learner reads the teaching first and opens the check when ready. Once
	// revealed, the normal collapse machine rules apply untouched.
	const [revealed, setRevealed] = useState(false);
	const revealPending = requiresReveal && !revealed;

	const pendingId = pending?.key ?? null;
	const readingInputRef = useRef<HTMLDivElement>(null);
	const ownsDock = !!pending || !!practice;
	const initialPendingRef = useRef(pendingId);
	const [nativeViewReader] = useState<ViewReaderRef<NativeQuestionViewState>>(() => ({ current: null }));
	const [practiceViewReader] = useState<ViewReaderRef<string>>(() => ({ current: null }));

	// Teach-question ARRIVAL state, applied during render — BEFORE the
	// first paint (owner, scroll-honesty round 2026-09-25). Until now the
	// stale expanded=true left by the previous question painted one frame
	// of the OPEN question: the dock measured itself tall, permanently
	// reserved that height, and the collapse after the paint could never
	// give it back (fold immunity) — so a collapsed teach question scrolled
	// the transcript as if it had opened. Resetting here means the paint
	// measures the bar, the reserve keeps the composer's height, and the
	// only motion is the teaching text itself.
	const prevPendingIdRef = useRef(pendingId);
	if (pendingId !== prevPendingIdRef.current) {
		const wasQuestion = prevPendingIdRef.current !== null;
		prevPendingIdRef.current = pendingId;
		if (pendingId && requiresReveal) {
			const arrival = revealArrival(wasQuestion);
			setExpanded(arrival.expanded);
			setRevealed(arrival.revealed);
		} else if (pendingId) {
			// Probe arrival (flicker round): open iff following at the bottom.
			// Painted in THIS render — no stale-open frame, no after-paint flip.
			setExpanded(probeArrivalExpanded(atBottomRef.current));
		}
	}

	// New question MID-SESSION (flicker round): the open/closed state itself
	// is decided DURING RENDER above; this effect only owns the reveal
	// scroll for the at-bottom arrival — and now under the SAME fold
	// suppression the teach reveal uses (the arrival's growth used to
	// out-run the scroll catch-up, the position machine read the lag as the
	// learner leaving, and the dock flashed open → bar → open; reproduced
	// frame-by-frame 2026-09-26, d peaked ~405px). On session mount the dock
	// starts in its initial state — no scroll, no morph.
	useEffect(() => {
		if (!pendingId || pendingId === initialPendingRef.current) return;
		if (!requiresReveal && atBottomRef.current) void suppressFoldDuringReveal();
		// fire only when a NEW question lands
	}, [pendingId]);

	// ── Fold machine (position, not velocity — owner, scroll round 1) ──
	// The dock is an overlay: folding is visual-only and scroll geometry never
	// moves, so the thresholds can hug the bottom. Leave it → fold; reach it
	// again → re-open. The dead band keeps trackpad drift from chattering.
	const expandedRef = useRef(expanded);
	expandedRef.current = expanded;
	// Dock ownership (the fold machine, the reserve immunity, the arrival
	// states): a pending question OR an active practice problem — either
	// replaces the composer and owns the band.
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

	// The plan marginalia's flank width (owner, plan-placement round): from
	// the DOCK container's right edge to the block's right edge — the bare
	// diagram's canvas. Tracked LIVE by a ResizeObserver on the block
	// (owner, resize round): every geometry change — window resize, sidebar
	// toggle, scrollbar appearance, the box's own rewrap — reports the real
	// width instantly, so the fade floor never lags behind reality (the old
	// render-time measurement went stale during drag-resizes and the mount
	// decision popped late).
	const [blockW, setBlockW] = useState(0);
	// The root font size: the dock's rem geometry in px.
	const [rem, setRem] = useState(16);
	const [dockPadding, setDockPadding] = useState<number>();
	const blockWRef = useRef(0);
	// Part A of the same round (the resize mute): any block size change
	// stamps this — the fold machine ignores scroll events for a beat after,
	// because a resize/rewrap re-clamps scrollTop and emits PHANTOM scroll
	// events mid-transient (the box flickered to the bar and back).
	// Width changes stamp HERE (column resizes); height growth stamps at
	// the OFFER (see offer below) — the spacer growing is the phantom-scroll
	// source, not the field stretching. SHRINKS never stamp anywhere: the
	// fold's own morph shrinks the block and gives back the reserve, and
	// stamping that self-mutes the at-bottom re-expand — the box got stuck
	// collapsed (resize round).
	const geometryAtRef = useRef(0);
	useIsoLayoutEffect(() => {
		const block = blockRef.current, dock = dockRef.current;
		if (!block || !dock) return;
		const measure = () => {
			setRem(rootRem(block.ownerDocument));
			// Use the same padding the container query picked for the shell.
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
		// Padding can change the content box even if the outer width doesn't.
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
	const flankW = Math.round(blockW / 2 - dockW / 2 - 2 * MARGIN_GAP);
	const widthMorphRef = useRef<ReturnType<typeof createDockWidthMorph> | null>(null);
	if (!widthMorphRef.current) widthMorphRef.current = createDockWidthMorph();
	useIsoLayoutEffect(() => () => widthMorphRef.current?.dispose(), []);

	// While a question or problem owns the dock, its reserve only grows.
	// On exit the composer can give back the extra space, but not below
	// the viewport's current lower edge: that would clamp scrollTop up.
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
		// Stamp growth at the source, including child-only field resizes, so
		// stick-to-bottom's catch-up is not mistaken for the learner leaving.
		if (shouldStampGeometryMute(next, prev, pendingRef.current)) geometryAtRef.current = Date.now();
		reserveRef.current = next;
		onReserve(next, exitFloor);
	}, [onReserve, scrollRef]);

	// The overlay must not paint over the scroller's scrollbar (owner, scroll
	// round 2): the scroller reserves symmetric gutters (scrollbar-gutter:
	// stable both-edges). Inset both sides of the dock by that same width
	// to center it alongside the transcript, including on classic platforms.
	// Budget the whole solid dock, leaving only its question area flexible.
	// The hook measures natural, visible content before the morph/reserve
	// effect below. Short windows scroll the reading/question/answer body;
	// the stats/model toolbar remains outside that overflow viewport.
	const [sbInset, setSbInset] = useState(0);
	const reportScrollbarInset = useCallback((inset: number) => {
		setSbInset(inset);
		const scroller = scrollRef.current;
		const column = scroller?.querySelector<HTMLElement>(".lh-transcript-column");
		if (!scroller || !column) return;
		// If a cap leaves space outside the column, center in its padding
		// alone. Otherwise include the native allowance in the right margin.
		const margin = column.offsetWidth >= scroller.clientWidth ? inset : 0;
		column.style.setProperty("--lh-transcript-native-margin", `${margin}px`);
		column.toggleAttribute("data-native-margin", margin > 0);
	}, [scrollRef]);
	const stateKey = dockStateKey(mode, ownsDock, expanded);
	const heightMorphRef = useRef<ReturnType<typeof createDockMorph> | null>(null);
	if (!heightMorphRef.current) heightMorphRef.current = createDockMorph();
	const retargetOpening = useCallback(() => heightMorphRef.current?.retarget(stateKey), [stateKey]);
	useIsoLayoutEffect(() => () => heightMorphRef.current?.dispose(), []);
	// Mid-width-morph block heights are not settled; the morph's finish
	// offers the natural height instead (measureBlock below).
	const offerSettled = useCallback((blockH: number) => {
		if (!widthMorphRef.current?.animating()) offer(blockH);
	}, [offer]);
	useDockHeight({
		scrollRef, blockRef, viewportRef, bodyRef, shellRef, contentRef,
		// The two-column row replaces the question scroll area as the
		// height-variable region: reconnect the observers when it swaps.
		expanded, enabled: ownsDock, mode: `${mode}:${questionLayout?.kind ?? "default"}`, onScrollbarInset: reportScrollbarInset, onHeight: offerSettled,
		onLayout: retargetOpening,
	});

	// GROWTH MUTE (owner round, 2026-10-05 — the generation churn): during a
	// live turn the transcript content grows and stick-to-bottom chases it;
	// the transient distance-from-bottom used to read as the learner
	// leaving, folding the dock open↔bar ("disappear and appear again").
	// A ResizeObserver on the scroller's content stamps the SAME mute the
	// dock's own resizes use — growth frames can never fold. Shrinks stamp
	// nothing (the fold's own morph shrinks the reserve; muting that would
	// self-mute the at-bottom re-expand).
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

	// Wheel over the dock must still scroll the transcript (owner, scroll
	// round 2): the overlay is a SIBLING of the scroller, so the browser's
	// native scroll chaining stops at the overlay (the old in-flow dock
	// chained for free). Internal scrollers — the question area, textarea
	// overflow, the model menus — keep native scrolling, including their
	// own edge chaining; only when nothing under the cursor can take the
	// delta do we forward it to the transcript.
	useEffect(() => {
		const root = blockRef.current;
		const el = scrollRef.current;
		if (!root || !el) return;
		const onWheel = (e: WheelEvent) => forwardDockWheel(e, root, el);
		root.addEventListener("wheel", onWheel, { passive: false });
		return () => root.removeEventListener("wheel", onWheel);
	}, [scrollRef]);

	// Explicit expand (bar click): the smooth scroll to the bottom takes
	// hundreds of ms, during which the position is still legitimately inside
	// the collapse zone — the machine would instantly re-collapse the dock
	// (open → snap shut → reopen at the bottom, the flicker). Suppress the
	// collapse branch until the reveal scroll settles or is interrupted.
	// (Flicker round, 2026-09-26: extracted — the probe arrival at the
	// bottom is the SAME motion class and needs the same cover; the owner's
	// phrasing: the arrival's open and its scroll-to-bottom "should be the
	// same kind of motion".)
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
		setRevealed(true); // the teach-check invitation was accepted (W5)
		setExpanded(true);
		void suppressFoldDuringReveal();
	};
	const expandAndRevealRef = useRef(expandAndReveal);
	expandAndRevealRef.current = expandAndReveal;
	// ENTER OPENS THE WAITING CHECK (owner, keyboard round 2026-10-06):
	// while a question waits with the dock CLOSED — behind its reveal
	// invitation or collapsed by scroll — Enter is never dead. Any live
	// dictation FINISHES FIRST (the flush lands in the reading-thinking
	// field, its live claim — the nothing-gets-lost law), then the check
	// opens. The reading-thinking field opens from inside.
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
			// Resize mute (owner, resize round): a geometry change re-clamps
			// scrollTop and the browser emits the clamp as a scroll event —
			// reading the transient position folded the box to the bar for a
			// flicker. Real scrolling resumes after the brief mute window.
			if (Date.now() - geometryAtRef.current < 400) return;
			// Growth mute (owner round, 2026-10-05): the transcript growing
			// under a live turn is not the learner leaving.
			if (Date.now() - growthAtRef.current < 400) return;
			const d = el.scrollHeight - el.clientHeight - el.scrollTop;
			if (expandedRef.current) {
				// INTENT-GATED FOLD (owner ruling, 2026-10-05): distance alone
				// folded on stick-to-bottom's catch-up transients; a real fold
				// needs the distance AND stick-to-bottom agreeing the learner
				// left the bottom.
				if (d > COLLAPSE_DIST && !expandIntentRef.current && !atBottomRef.current) setExpanded(false);
			} else if (d < EXPAND_DIST) {
				// Teach checks stay collapsed until the learner opens them (W5): the
				// at-bottom auto-expand would pop the form over the teaching.
				if (requiresRevealRef.current && !revealedRef.current) return;
				setExpanded(true);
				void scrollToBottom();
			}
		};
		el.addEventListener("scroll", onScroll, { passive: true });
		return () => el.removeEventListener("scroll", onScroll);
	}, [scrollRef, scrollToBottom]);

	// The settled block height (gradient excluded), offered to the spacer.
	// Only ever called with NATURAL heights — never the animated mid-morph
	// value (the iso effect's getAnimations guard wraps every call).
	const measureBlock = () => {
		const b = blockRef.current;
		if (b) offer(b.getBoundingClientRect().height);
	};

	// The opening variant of a session appears instantly — the fade/rise is
	// reserved for mid-session transitions.
	const initialModeRef = useRef(mode);

	// Height morph: animate the shell from its previous height to its new one
	// whenever the variant (chat ↔ question ↔ collapsed bar) changes. Typing
	// growth keeps the same stateKey and is NOT animated.
	// The fold's CONTENT fade (owner round, 2026-10-05): the shell height
	// morphs, but the bar↔form content used to hard-swap. A WAAPI fade/rise
	// on the toggle — no remount, so the question form's state survives.
	const prevExpandedForFadeRef = useRef(expanded);
	useIsoLayoutEffect(() => {
		if (prevExpandedForFadeRef.current === expanded) return;
		prevExpandedForFadeRef.current = expanded;
		contentRef.current?.animate(
			[{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "translateY(0)" }],
			{ duration: 160, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
		);
	}, [expanded]);
	// The height-morph key (components/dock-state-key.ts): the expanded
	// term (the fold) belongs to EVERY docked variant — question AND
	// practice (owner fix, 2026-10-06). Typing growth keeps the key and
	// never animates; the fold/unfold morphs like teaching always has.
	useIsoLayoutEffect(() => {
		const el = shellRef.current;
		if (!el) return;
		// The private controller owns only this shell's height animation. Late
		// child layout can retarget an opening over its remaining original time;
		// closing and ordinary typing retain their existing behavior.
		heightMorphRef.current?.layout(el, stateKey, ownsDock && expanded, measureBlock);
	});
	// The width morph (adaptive question layout): AFTER the height morph has
	// measured its natural target at the final width; same duration/easing.
	useIsoLayoutEffect(() => {
		const el = dockRef.current;
		if (el) widthMorphRef.current?.layout(el, adaptedW ?? DOCK_W, measureBlock);
	});

	return (
		<div className="lh-chat-dock-overlay pointer-events-none absolute bottom-0" style={{ "--lh-dock-scrollbar-inset": `${sbInset}px` } as CSSProperties}>
			<div className="h-24 bg-gradient-to-t from-background via-background/85 to-transparent" />
			<div ref={blockRef} className="relative bg-background pb-5">
				<div ref={dockRef} data-dock-width={adaptedW ?? undefined} className={DOCK} style={adaptedW ? { maxWidth: adaptedW } : undefined}>
					<div ref={viewportRef} data-dock-viewport="" className="pointer-events-auto">
					<div ref={bodyRef}>
					{setupCta}
					{reconciliation === "failed" && <div role="alert" className="mb-2 rounded-2xl border bg-card px-4 py-3 text-sm">Could not sync the saved session. <Button type="button" variant="ghost" onClick={onRetrySync}>Retry syncing</Button></div>}
					{/* The queued-steer indicator (owner spec 2026-10-03): quiet
					    one-liners above the shell - right-aligned to where its corner
					    rounding starts, truncated, no background, no container. A
					    line dies when its card lands (visibleQueuedSteers). */}
					<QueuedSteersBody steers={queuedSteers} />
					{/* The reading-thinking field (owner 2026-10-03): mounted while a
					    teach-phase check waits — the same cue that collapses it. It
					    claims dictated speech until the learner reveals the check
					    (the dock reclaims then). Rides the check answer on submit. */}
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
					<div ref={shellRef} data-attachment-composer="" className="pointer-events-auto overflow-hidden rounded-2xl border bg-card shadow-lg">
						{preparationStatus}
						{/* Include descendant margins (notably practice thinking's
						    bottom margin) in the natural content measurement. */}
						<div
							ref={contentRef}
							key={mode}
							className={mode === initialModeRef.current ? "flow-root" : "flow-root dock-variant"}
						>
							{pending?.tool === "coding_question" ? (() => {
								const codingInput = pending.input as CodingQuestionToolInput;
								const renderer = getQuestionRenderer("coding_question");
								return renderer ? renderer.questionDock({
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
								}) : null;
							})() : pending ? (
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
							) : practice ? (
								<PracticeDock
									viewReader={practiceViewReader}
									problemCallId={practice.toolCallId}
									input={practice.input as { statement: string }}
									expanded={expanded}
									onExpand={() => {
										setExpanded(true);
										void suppressFoldDuringReveal();
									}}
									onSubmit={onSubmitThinking}
									onPrepareSubmission={onPrepareThinking}
									preparing={preparing}
									onEscape={dictationCancel}
									compactionRunning={compactionRunning}
								/>
							) : (
								composer
							)}
						</div>
					</div>
					</div>
					</div>
					{/* The stats row: beneath the composer/question shell, not
					    flush to the screen bottom — static height, outside the
					    morphing shell so it never joins a height animation. */}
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
					{/* The scroll-down disc (moved here from the Conversation,
					    owner refinement round 2026-09-24): anchored to the BLOCK's
					    top edge — above the composer shell AND the stats row, in
					    the gradient's transparent band — so it never overlaps
					    any dock element. Because the anchor is the block itself
					    (not the scroller's bottom), it rides every height change
					    LIVE: typing growth, a pending question expanding the
					    band, the 180ms fold morph. pointer-events-auto: the
					    overlay is none by default. The isAtBottom/scrollToBottom
					    context still reaches it — DockOverlay is a Conversation
					    child. */}
					<ConversationScrollButton className="pointer-events-auto bottom-full mb-2" />
				</div>
				{/* The plan marginalia (owner, plan-placement round): the bare
				    diagram in the band's right flank — boundaless, meet-fitted, part
				    of the lesson's page rather than a floating widget. Mounted only
				    while a question owns the band (its reserved height is the canvas);
				    folding the dock fades + blurs it out of existence, so reading
				    the transcript in full wipes the margin clean. Click → popup.
				    Width (owner, resize round): the box shrinks continuously with
				    the flank; below MARGIN_MIN_W it FADES (never pops away — no
				    mid-question unmount), and widening past the floor fades it
				    back in. Stop its left edge at right-4 when the flank runs
				    out, so the button and its hidden SVG probe stay in the log. */}
				{pending && plan && (
					<Hint label="Open the full plan" side="bottom">
<button
						type="button"
						data-testid="plan-marginalia"
						onClick={onOpenPlan}
						style={{ left: `min(50% + ${dockW / 2 + MARGIN_GAP}px, 100% - var(--spacing) * 4)` }}
						className={`absolute bottom-5 right-4 top-0 cursor-pointer transition-[filter,opacity] duration-300 ease-out ${
							expanded && flankW >= MARGIN_MIN_W
								? "pointer-events-auto opacity-100 blur-0"
								: "pointer-events-none opacity-0 blur-md"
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
