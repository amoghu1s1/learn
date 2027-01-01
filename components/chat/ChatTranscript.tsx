"use client";

import { memo, useCallback, useEffect, useMemo, useRef, type ReactNode, type RefObject } from "react";
import { ArrowRightIcon, BookOpenTextIcon } from "@/components/icons";
import { useStickToBottomContext, type StickToBottomContext } from "use-stick-to-bottom";
import { ConversationContent, ConversationEmptyState } from "@/components/ai-elements/conversation";
import { Message, MessageContent, MessageResponse } from "@/components/ai-elements/message";
import { Reasoning, ReasoningContent, ReasoningTrigger } from "@/components/ai-elements/reasoning";
import { PathText } from "@/components/file-path-chip";
import { SubmittedImages } from "@/components/submitted-images";
import { AnsweredCard } from "@/components/answered-card";
import { CardCollapseProvider, CardCollapseStore } from "@/components/card-collapse-state";
import { MalformedQuestion } from "@/components/malformed-question";
import { describeSubagentSteer, SubagentSteerCard } from "@/components/artifacts/steer-card";
import { PlanBlock } from "@/components/plan-block";
import { PhaseDivider } from "@/components/phase-divider";
import { CompactionCutDivider, CompactionMomentDivider, type CompactionDividerData } from "@/components/compaction-divider";
import { PracticeStructuredSubmitCard, ThinkingCard, type PracticeThinkingData } from "@/components/practice-cards";
import { GraphContextCard, type GraphContextData } from "@/components/graph-context-card";
import { Button } from "@/components/ui/button";
import { SessionMessageNavigation } from "@/components/session-navigation";
import { SelectionToolbar } from "@/components/selection-toolbar";
import { SvgEscalationContext, detectSettledSvgUpgrades, type SvgEscalationKind, type SvgEscalationState } from "@/components/svg-escalation";
import { getQuestionRenderer } from "@/components/registries/question-renderers";
import { getToolRenderer, artifactTranscriptKind, showsSettledArtifact } from "@/components/registries/tool-renderers";
import { artifactRenderers } from "@/components/artifacts";
import { isSubagentSteer, newestLearnerTurnFrom, transcriptTeachingCut } from "@/components/transcript-rows";
import { renderTranscriptFlow, type TranscriptEntry, type TranscriptEntryKind, type TranscriptGroup } from "@/components/transcript-flow";
import { TranscriptNote, TranscriptWorkingNote, transcriptLearnerSurfaceClass } from "@/components/transcript-entry";
import { transcriptEntryIdentity } from "@/components/transcript-entry-identity";
import { useDemoTranscriptRows, useRestoredDemoPanels } from "@/components/demo-transcript";
import { readingThinkingEntry } from "@/components/thinking-block";
import { cn } from "@/lib/utils";
import {
	firstSourceTextParts,
	messageAnchorId,
	phaseTimeline,
	sourceTextJumpId,
	textPartMessageId,
	type ChatInput,
	type LhMessage,
	type LhViewMessage,
	type LhViewPart,
	type PlanBlockData,
	type PracticeStructuredSubmitDetails,
	type QuestionAnswerData,
} from "@/src/core";
import type { CodingProblemToolInput, CodingQuestionToolInput } from "@/src/features/coding-questions/contract";
import type { CodingTestResult } from "@/src/features/coding-questions/test-result";
import type { SurfaceTarget } from "@/components/surface-targets";
import type { SelectionAction } from "@/components/selection-action-registry";
import { requestOpenSentenceReader } from "@/src/features/sentence-reader/ui/reader-events";
import { SideAskBlock, SidePassage } from "@/src/features/side-chats/ui/InlineSideChat";
import { useChatMessages, useChatStatus, useOptionalChatActions } from "./ChatSessionContext";
import { COLUMN, transcriptBottomSpacer, useIsoLayoutEffect } from "./chat-helpers";

/** One immediate optimistic placeholder; only its wording changes during evaluation. */
export function PendingTurnIndicator({ evaluating }: { evaluating: boolean }) {
	return <TranscriptWorkingNote label={evaluating ? "Evaluating" : "Thinking"} />;
}

/** Reports the transcript's scroll element once StickToBottom attaches it. */
export function TranscriptElementReporter({ onElement }: { onElement: (element: HTMLElement | null) => void }) {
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

export interface ChatTranscriptProps {
	chatId: string;
	canonicalMessages: readonly LhMessage[];
	nativeMessages: readonly LhMessage[];
	replayDemoIds: readonly string[];
	activeMarkdownPartId: string | undefined;
	surfaceTarget: SurfaceTarget | undefined;
	reconciliation: "ready" | "syncing" | "failed";
	submitted: boolean;
	turnInFlight: boolean;
	compacting: boolean;
	evaluating: boolean;
	error: { message: string } | null | undefined;
	openingError: string | undefined;
	retryable: boolean;
	busy: boolean;
	pending: { key: string } | null;
	malformedQuestions: readonly { messageId: string; contentIndex: number; toolCallId: string }[];
	dockReserve: number;
	dockExitFloor: number;
	transcriptElement: HTMLElement | null;
	scrollContextRef: RefObject<StickToBottomContext | null>;
	selectionActions: readonly SelectionAction[];
	onTranscriptElement: (el: HTMLElement | null) => void;
	onOpenPlan: () => void;
	onRetryFailedTurn: () => void;
	onSend: (input: ChatInput) => void;
	onClearDraftRef: () => void;
	onClearDockExitFloor: () => void;
	onSetDockExitFloor: (floor: number) => void;
}

/**
 * The ONLY component subscribed to `useChatMessages()`.
 * Renders the transcript flow, inline tool/question renderers (via registries),
 * and selection toolbar.
 */
export const ChatTranscript = memo(function ChatTranscript({
	chatId,
	canonicalMessages,
	nativeMessages,
	replayDemoIds,
	activeMarkdownPartId,
	surfaceTarget,
	reconciliation,
	submitted,
	turnInFlight,
	compacting,
	evaluating,
	error,
	openingError,
	retryable,
	busy,
	pending,
	malformedQuestions,
	dockReserve,
	dockExitFloor,
	transcriptElement,
	scrollContextRef,
	selectionActions,
	onTranscriptElement,
	onOpenPlan,
	onRetryFailedTurn,
	onSend,
	onClearDraftRef,
	onClearDockExitFloor,
	onSetDockExitFloor,
}: ChatTranscriptProps) {
	const messages = useChatMessages();
	const chatStatus = useChatStatus();
	const chatActions = useOptionalChatActions();
	const localStream = chatStatus === "streaming";
	const transcriptColumnRef = useRef<HTMLDivElement>(null);
	const cardCollapseRef = useRef<CardCollapseStore | null>(null);
	if (!cardCollapseRef.current || cardCollapseRef.current.chatId !== chatId) {
		cardCollapseRef.current = new CardCollapseStore(chatId);
	}
	const cardCollapseStore = cardCollapseRef.current;

	const latestAnsweredCardId = useMemo(() => {
		let latest: string | null = null;
		for (const m of messages as LhViewMessage[]) {
			if (m.role !== "assistant") continue;
			for (const part of m.parts) {
				if (
					(part.type === "tool-quiz" ||
						part.type === "tool-probe" ||
						part.type === "tool-ask_user_question" ||
						part.type === "tool-explain" ||
						part.type === "tool-recall") &&
					part.state === "output-available" &&
					part.toolCallId
				) {
					const answer = part.output as QuestionAnswerData | undefined;
					if (answer && !answer.dismissed) {
						latest = part.toolCallId;
					}
				}
			}
		}
		return latest;
	}, [messages]);
	useEffect(() => {
		cardCollapseStore.setLatestCardId(latestAnsweredCardId);
	}, [cardCollapseStore, latestAnsweredCardId]);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
			if (e.key.toLowerCase() !== "r") return;
			const target = e.target as HTMLElement | null;
			if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
			for (let mi = messages.length - 1; mi >= 0; mi--) {
				const m = messages[mi]!;
				if (m.role !== "assistant") continue;
				for (let pi = m.parts.length - 1; pi >= 0; pi--) {
					const part = m.parts[pi]!;
					if (part.type !== "text" || !(part.text ?? "").trim()) continue;
					const stillWriting =
						chatStatus === "streaming" &&
						mi === messages.length - 1 &&
						pi === m.parts.length - 1;
					if (stillWriting) return;
					e.preventDefault();
					const sourceId = textPartMessageId(part.id);
					requestOpenSentenceReader({
						sourceKind: "chat",
						sourceId: part.id ?? sourceId ?? `${chatId}:${mi}:${pi}`,
						markdown: part.text ?? "",
						chatId,
						...(sourceId ? { messageId: sourceId } : {}),
					});
					return;
				}
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [messages, chatStatus, chatId]);

	const settledSvgUpgrades = useMemo(() => detectSettledSvgUpgrades(messages as LhViewMessage[]), [messages]);
	const handleSvgEscalate = useCallback((_kind: SvgEscalationKind, prompt: string) => {
		if (!chatActions) return;
		if (chatActions.steer) {
			void chatActions.steer(prompt);
		} else if (chatActions.sendMessage) {
			void chatActions.sendMessage(prompt);
		} else {
			chatActions.sendText(prompt);
		}
	}, [chatActions]);
	const svgEscalationValue = useMemo<SvgEscalationState>(() => ({
		canSendText: !pending && !compacting && !!chatActions,
		hasVisualTool: true,
		hasDemoTool: true,
		blockedReason: pending ? "Answer or discard the open question first" : compacting ? "Wait for compaction to finish" : undefined,
		settledUpgrades: settledSvgUpgrades,
		onEscalate: handleSvgEscalate,
	}), [pending, compacting, chatActions, settledSvgUpgrades, handleSvgEscalate]);

	const { rows: transcriptRows, reportDemoOpen } = useDemoTranscriptRows(messages as LhViewMessage[], replayDemoIds, surfaceTarget);
	const restoredDemos = useRestoredDemoPanels(
		canonicalMessages as LhMessage[],
		nativeMessages as LhMessage[],
		!turnInFlight && chatStatus === "idle" && reconciliation === "ready",
		surfaceTarget,
	);

	const sourceTextParts = useMemo(() => firstSourceTextParts(messages as LhViewMessage[]), [messages]);
	const newestTurnFrom = newestLearnerTurnFrom(messages as LhViewMessage[]);
	const phases = useMemo(() => phaseTimeline(messages as LhViewMessage[]), [messages]);
	const canonicalSourceIds = useMemo(() => new Set(canonicalMessages.map(message => message.id)), [canonicalMessages]);
	const transcriptIds = useMemo(() => transcriptEntryIdentity(canonicalMessages as LhMessage[]), [canonicalMessages]);

	const bottomSpacer = transcriptBottomSpacer(dockReserve);
	const reclaimDockExit = (!localStream && !turnInFlight) || chatStatus === "error";
	useIsoLayoutEffect(() => {
		const column = transcriptColumnRef.current;
		const content = column?.parentElement;
		if (!dockExitFloor || !transcriptElement || !column || !content) return;
		const clearFloor = () => onClearDockExitFloor();
		let animation: Animation | undefined;
		const cancelReclaim = () => {
			if (!animation) return;
			animation.onfinish = null;
			animation.cancel();
			animation = undefined;
		};
		const bottomTolerance = 2;
		const updateFloor = () => {
			const { scrollTop, scrollHeight, clientHeight } = transcriptElement;
			const viewportEnd = Math.ceil(scrollTop + clientHeight);
			const naturalHeight = column.getBoundingClientRect().height + bottomSpacer;
			const reading = reclaimDockExit && scrollHeight - viewportEnd > bottomTolerance;
			if (reading) {
				cancelReclaim();
				scrollContextRef.current?.stopScroll();
			}
			if (scrollTop <= 0 || naturalHeight >= viewportEnd) { clearFloor(); return; }
			if (!reclaimDockExit) return;
			if (reading) {
				const retainedFloor = viewportEnd + bottomTolerance + 1;
				if (retainedFloor < dockExitFloor) onSetDockExitFloor(retainedFloor);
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
	}, [bottomSpacer, dockExitFloor, reclaimDockExit, transcriptElement, scrollContextRef, onClearDockExitFloor, onSetDockExitFloor]);

	const renderAssistantPart = (part: LhViewPart, key: TranscriptEntry["key"]): TranscriptEntry[] => {
		const streaming = part.state === "input-streaming" || (part.id !== undefined && part.id === activeMarkdownPartId);
		const entry = (node: ReactNode, kind: TranscriptEntryKind, isQuestion = false, before?: TranscriptEntry | null): TranscriptEntry[] => {
			const item: TranscriptEntry = {
				key,
				kind,
				node,
				rail: kind === "prose" || isQuestion,
			};
			return before ? [{ ...before, rail: true }, item] : [item];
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
					<div
						id={jumpId ? messageAnchorId(jumpId) : undefined}
						data-source-message-id={sourceId ?? undefined}
						className="lh-source-passage group/passage"
						data-transcript-anchor={blank ? "" : undefined}
						data-transcript-entry-text={blank ? undefined : ""}
					>
						{!blank && !streaming && (
							<button
								type="button"
								data-testid="sentence-reader-open"
								onClick={() =>
									requestOpenSentenceReader({
										sourceKind: "chat",
										sourceId: part.id ?? sourceId ?? chatId,
										markdown: part.text ?? "",
										chatId,
										...(sourceId ? { messageId: sourceId } : {}),
									})
								}
								className="mb-1 inline-flex select-none items-center gap-1 rounded px-1.5 py-0.5 font-ui text-xs text-muted-foreground opacity-60 transition-opacity hover:bg-accent hover:text-foreground hover:opacity-100"
							>
								<BookOpenTextIcon className="size-3" />
								Read by sentence
							</button>
						)}
						{!blank &&
							(sourceId ? (
								<SidePassage
									messageId={sourceId}
									partId={part.id ?? `${sourceId}-t0`}
									enabled={!streaming && !sourceId.startsWith("c_")}
								>
									<MessageResponse
										streaming={streaming}
										mode="streaming"
										parseIncompleteMarkdown={streaming}
										BlockComponent={SideAskBlock}
									>
										{part.text}
									</MessageResponse>
								</SidePassage>
							) : (
								<MessageResponse streaming={streaming}>{part.text}</MessageResponse>
							))}
					</div>,
					blank ? "anchor" : "prose",
				);
			}
			case "data-plan-block":
				return entry(<PlanBlock data={part.data as PlanBlockData} onOpen={onOpenPlan} />, "block");
			case "tool-coding_question":
			case "tool-coding_problem": {
				const rawInput = part.input as Record<string, unknown> | undefined;
				// PRACTICE shape: host fields — `statement` + top-level
				// `modelSolution` (revealed by conclude, never here). The
				// pose itself lives in the practice dock; a submitted
				// coding answer renders the submitted-code card.
				if (typeof rawInput?.statement === "string") {
					const input = part.input as CodingProblemToolInput | undefined;
					const output = part.output as { answer?: string; submission?: string; thinking?: string; testResult?: CodingTestResult } | undefined;
					const submission = output?.answer ?? output?.submission;
					if (!submission || !input?.payload) return [];
					const renderer = getQuestionRenderer("coding_question");
					if (!renderer) return [];
					return entry(
						renderer.problemSubmitted({
							language: input.payload.language,
							submission,
							thinking: output?.thinking,
							processing: output?.testResult,
						}),
						"block",
						true,
					);
				}
				// TEACH shape: `question` + `payload.modelSolution`, shown
				// only once answered (output-available) — never before.
				if (part.state !== "output-available") return [];
				const input = part.input as CodingQuestionToolInput | undefined;
				const output = part.output as { answer?: string; thinking?: string; readingThinking?: string; testResult?: CodingTestResult } | undefined;
				const renderer = getQuestionRenderer("coding_question");
				if (!renderer || !input?.payload || typeof input.question !== "string") return [];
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
				if (malformed) {
					return entry(
						<MalformedQuestion
							disabled={!!pending || compacting}
							reason={pending ? "Answer or discard the remaining question first." : undefined}
							onRetry={() => {
								onClearDraftRef();
								void onSend({ type: "retry-question", messageId: malformed.messageId, contentIndex: malformed.contentIndex, toolCallId: malformed.toolCallId });
							}}
						/>,
						"block",
						true,
					);
				}
				if (part.state !== "output-available") return [];
				const answer = part.output as QuestionAnswerData;
				const reading = answer.dismissed ? null : readingThinkingEntry(key, answer.readingThinking || undefined, answer.images?.readingThinking);
				return entry(<AnsweredCard answer={answer} input={part.input} toolCallId={part.toolCallId} toolName={part.type.slice(5)} cardId={part.toolCallId} />, "block", true, reading);
			}
			default: {
				if (!part.type.startsWith("tool-")) return [];
				const toolName = part.type.slice(5);
				const ToolRenderer = getToolRenderer(toolName);
				const Builtin = artifactRenderers[toolName];
				if (!ToolRenderer) return [];
				if (Builtin && !showsSettledArtifact(Builtin, part)) return [];
				const kind = Builtin ? artifactTranscriptKind(Builtin) : "block";
				return entry(
					<ToolRenderer
						chatId={chatId}
						toolName={toolName}
						toolCallId={part.toolCallId ?? ""}
						state={part.state ?? "input-available"}
						input={part.input}
						output={part.output}
						errorText={part.errorText}
					/>,
					kind,
				);
			}
		}
	};

	const renderAssistantEntries = (m: LhViewMessage, teach: number | null, liveTail: boolean): TranscriptEntry[] => {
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
			if (segments.length || working) {
				entries.push({
					key: `thought:${first.stepKey ?? first.key}`,
					kind: "work",
					provisional: !segments.length,
					rail: true,
					node: (
						<Reasoning isStreaming={working}>
							<ReasoningTrigger />
							<ReasoningContent>{segments}</ReasoningContent>
						</Reasoning>
					),
				});
			}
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
				if (sourceId && !sourceTextParts.has(sourceId)) {
					add({ key: `anchor:${sourceStepKey}`, kind: "anchor", node: <span id={messageAnchorId(sourceId)} data-transcript-anchor="" /> });
				}
				if (teach === pi) add(teachingCut());
				continue;
			}
			if (part.type === "reasoning") {
				entries.push(...anchors);
				anchors = [];
				thoughts.push({
					key: transcriptIds.part(part) ?? part.id ?? pi,
					stepKey: sourceStepKey,
					part,
					text: part.text ?? "",
					streaming: part.id !== undefined && part.id === activeMarkdownPartId,
				});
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
			const teach = transcriptTeachingCut(m, mi, phases);
			return {
				key,
				actionRail: m.role === "assistant",
				entries: renderAssistantEntries(m, teach, chatStatus === "streaming" && mi === messages.length - 1),
				wrap: (nodes, visible) => (
					<Message
						from="assistant"
						className="lh-transcript-flow lh-transcript-assistant"
						data-transcript-row={visible ? "" : undefined}
						data-older-transcript-row={visible ? older : undefined}
						data-transcript-anchor={visible ? undefined : ""}
					>
						<MessageContent
							className={`lh-transcript-flow w-full${visible ? "" : " overflow-visible"}`}
							data-transcript-anchor={visible ? undefined : ""}
						>
							{nodes}
						</MessageContent>
					</Message>
				),
			};
		}
		const single = (kind: TranscriptEntryKind, node: ReactNode, isArtifact = false): TranscriptGroup => ({
			key,
			entries: [{
				key,
				kind,
				node,
				rail: true,
			}],
		});
		if (isSubagentSteer(m)) {
			const presentation = describeSubagentSteer(m);
			return single(
				presentation.kind,
				<SubagentSteerCard
					message={m}
					presentation={presentation}
					pageTarget={surfaceTarget}
					demoSourcePending={index === undefined}
					restoreDemo={restoredDemos.has(m.id)}
					onDemoOpen={reportDemoOpen}
				/>,
				!!presentation.data,
			);
		}
		if (m.parts.some(part => part.type === "data-probe-handoff")) return single("cut", <PhaseDivider phase="plan" />);
		if (m.parts.length && m.parts.every(part => part.type.startsWith("data-"))) {
			return {
				key,
				entries: m.parts.flatMap((part, pi): TranscriptEntry[] => {
					let node: ReactNode;
					let flowKind: TranscriptEntryKind = "block";
					switch (part.type) {
						case "data-graph-context": node = <GraphContextCard data={part.data as GraphContextData} />; break;
						case "data-compaction":
							node = <CompactionMomentDivider data={part.data as CompactionDividerData} />; flowKind = "work"; break;
						case "data-compaction-cut":
							node = <CompactionCutDivider data={part.data as CompactionDividerData} />; flowKind = "cut"; break;
						case "data-practice-thinking": node = <ThinkingCard data={part.data as PracticeThinkingData} />; break;
						case "data-practice-structured-submit": node = <PracticeStructuredSubmitCard data={part.data as PracticeStructuredSubmitDetails} />; break;
						case "data-practice-next":
							node = (
								<div data-testid="practice-next-line" className="flex items-center justify-center gap-1.5 font-ui text-xs font-medium uppercase tracking-wide text-muted-foreground">
									<ArrowRightIcon className="size-3" /> Next problem
								</div>
							);
							break;
						default: return [];
					}
					return [{ key: pi, kind: flowKind, node, rail: true }];
				}),
			};
		}
		const learnerText = m.parts.filter(part => part.type === "text").map(part => part.text).join("\n");
		const learnerImages = m.parts.filter(part => part.type === "image");
		return single(
			"learner",
			<div
				data-testid="user-message"
				data-learner-passage=""
				data-transcript-row=""
				data-older-transcript-row={older}
				className="group my-2 w-full rounded-lg border border-border/60 bg-card/75 px-3.5 py-2.5 font-ui text-xs"
			>
				<div className="mb-1 flex items-center justify-between font-medium text-muted-foreground">You</div>
				<div className="lh-prose whitespace-pre-wrap text-foreground" data-transcript-entry-text="">
					<PathText text={learnerText} />
				</div>
				<SubmittedImages images={learnerImages.map(part => ({ type: "image" as const, data: part.data as string, mimeType: part.mimeType as string }))} />
			</div>,
		);
	};

	const transcriptTail: TranscriptEntry[] = [];
	if (messages.length === 0 && !busy) {
		transcriptTail.push({
			key: "empty",
			kind: "block",
			node: <ConversationEmptyState title="New session" description="The teacher will open by probing what you already know." />,
		});
	}
	if (compacting) {
		transcriptTail.push({ key: "compacting", kind: "work", provisional: true, node: <TranscriptWorkingNote label="Compacting context" /> });
	}
	if (submitted || turnInFlight) {
		transcriptTail.push({ key: "working", kind: "work", provisional: true, node: <PendingTurnIndicator evaluating={evaluating} /> });
	}
	if (openingError) {
		transcriptTail.push({ key: "opening-error", kind: "block", node: <p role="alert" className="text-sm text-destructive">{openingError}</p> });
	}
	if (error) {
		transcriptTail.push({
			key: "error",
			kind: "block",
			node: (
				<div className="flex items-center justify-between gap-3 rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm">
					<span>Something went wrong: {error.message}</span>
					{retryable && <Button variant="outline" size="xs" data-testid="retry-failed-turn" onClick={onRetryFailedTurn}>Retry</Button>}
				</div>
			),
		});
	}

	return (
		<>
			<SessionMessageNavigation />
			<TranscriptElementReporter onElement={onTranscriptElement} />
			<ConversationContent
				scrollClassName="relative"
				className="min-h-full gap-0 p-0"
				style={{
					scrollPaddingBottom: bottomSpacer,
					...(dockExitFloor ? { minHeight: `max(100%, ${dockExitFloor}px)` } : {}),
				}}
			>
				<CardCollapseProvider store={cardCollapseStore}>
				<SvgEscalationContext.Provider value={svgEscalationValue}>
					<div
						ref={transcriptColumnRef}
						data-session-find-root=""
						className={`${COLUMN} lh-transcript-flow flex ${dockExitFloor ? "flex-none" : "flex-1"} flex-col pt-4`}
					>
						{renderTranscriptFlow([
							...transcriptRows.map(({ message, index }) => renderTranscriptMessage(message, index)),
							{ key: "session-tail:", entries: transcriptTail },
						])}
					</div>
				</SvgEscalationContext.Provider>
				</CardCollapseProvider>
				<div aria-hidden data-testid="dock-spacer" style={{ height: bottomSpacer }} />
			</ConversationContent>
			<SelectionToolbar viewport={transcriptElement} pageTarget={surfaceTarget} actions={selectionActions} />
		</>
	);
});
