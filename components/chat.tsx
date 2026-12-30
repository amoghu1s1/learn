"use client";

import { useEffect, useMemo, useRef, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "@/components/navigation";
import { SurfaceRegion } from "./page-surfaces";
import { RightPanelRegion } from "./right-panel";
import { ComposerModelDisplay } from "./model-picker";
import { parseSessionSeed } from "./session-seed";
import { visibleQueuedSteers } from "@/components/session-core";
import { SetupDialog } from "@/components/setup-dialog";
import { ZeroKeysPill } from "@/components/setup-cta";
import { LogMistakeDialog } from "@/src/features/mistakes/ui/LogMistakeDialog";
import { SideChatProvider, SideChatStore } from "@/src/features/side-chats/ui/SideChatStore";
import { Conversation } from "@/components/ai-elements/conversation";
import { DictationBar } from "@/components/dictation";
import { JobsContext, SavedDispatchReturnsContext } from "@/components/jobs-context";
import { cliContextWindowOf, nativeSubmissionDraftKey, type ChatKind, type DispatchJobStatus, type LhMessage, type PracticeSessionMeta } from "@/src/core";
import { PracticeToolbar } from "@/components/practice-toolbar";
import { PracticeProgressStrip } from "@/components/practice-progress-strip";
import { PlanPopup, SessionPlanPopup } from "@/components/plan-block";
import { PlanMarginalia } from "@/components/plan-window";
import { MermaidOverlay, SessionMermaidContext } from "@/components/session-overlay";
import { AbortTurnDialog } from "@/components/abort-turn-dialog";
import { SessionFind } from "@/components/session-find";
import { SessionStructureTab } from "./session-structure-panel";
import { CitationActionsContext } from "@/components/citation-chip";
import { CitationCommentPopover } from "@/components/citation-comment-popover";
import {
	ChatActionsContext, ChatSessionProvider, useChatActions, useChatJobs,
	useChatMessages, useChatStatus, useChatTree, useOptionalChatActions, useRightPanel,
} from "./chat/ChatSessionContext";
import { ChatHeaderBar } from "./chat/ChatHeaderBar";
import { ChatTranscript, PendingTurnIndicator } from "./chat/ChatTranscript";
import { ChatComposer } from "./chat/ChatComposer";
import { DockOverlay } from "./chat/DockOverlay";
import { RightPanelHost } from "./chat/RightPanelHost";
import { useChatController } from "./chat/useChatController";
import {
	cycleChatFields, escAbortTarget, initialPromptOwed, parseModelsRefusal,
	parseProviderKeyRefusal, probeArrivalExpanded, retryFailedResponse,
	revealArrival, shouldStampGeometryMute, type EscAbortTarget,
} from "./chat/chat-helpers";

export {
	ChatActionsContext, ChatSessionProvider, useChatActions, useOptionalChatActions,
	useChatMessages, useChatStatus, useChatJobs, useChatTree, useRightPanel,
	DockOverlay, PendingTurnIndicator, cycleChatFields, escAbortTarget,
	initialPromptOwed, parseModelsRefusal, parseProviderKeyRefusal,
	probeArrivalExpanded, retryFailedResponse, revealArrival,
	shouldStampGeometryMute, type EscAbortTarget,
};

/** The Server Component handoff. Decode once per seed, before mounting the session. */
export function ChatFromSeed({ seedJson, ...props }: Omit<ComponentProps<typeof Chat>, "initialMessages" | "initialJobs"> & { seedJson: string }) {
	const { messages, jobs, modelDisplay } = useMemo(() => parseSessionSeed(seedJson), [seedJson]);
	return (
		<ComposerModelDisplay seed={modelDisplay}>
			<Chat {...props} initialMessages={messages} initialJobs={jobs} />
		</ComposerModelDisplay>
	);
}

/**
 * The teaching session composition shell.
 * State lives in `useChatController` + split external-store slices
 * (`ChatSessionProvider`) so streaming tokens only re-render `ChatTranscript`.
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
	initialPracticeMeta,
	kind = "teach",
	hasRecord = kind !== "practice",
}: {
	chatId: string;
	title: string;
	initialMessages: LhMessage[];
	initialJobs?: DispatchJobStatus[];
	initialError?: string;
	kind?: ChatKind;
	hasRecord?: boolean;
	initialPrompt?: string;
	initiallyInFlight?: boolean;
	initiallyCompacting?: boolean;
	initialConfigured?: boolean;
	initialPracticeMeta?: PracticeSessionMeta;
}) {
	const pathname = usePathname();
	const c = useChatController({
		chatId, title, initialMessages, initialJobs, initialError, initialPrompt,
		initiallyInFlight, initiallyCompacting, initialConfigured, initialPracticeMeta, kind, pathname,
	});
	const notesActive = c.rightPanelState.activeTab === "notes";
	const sideStoreRef = useRef<SideChatStore | null>(null);
	if (sideStoreRef.current === null || sideStoreRef.current.chatId !== chatId) {
		sideStoreRef.current = new SideChatStore(chatId);
	}
	const sideStore = sideStoreRef.current;
	useEffect(() => () => sideStore.dispose(), [sideStore]);

	return (
		<ChatSessionProvider store={c.store} actions={c.chatActions}>
			<SideChatProvider store={sideStore}>
			<SessionMermaidContext.Provider value={c.mermaidContextValue}>
				<JobsContext.Provider value={c.jobs}>
					<SavedDispatchReturnsContext.Provider value={c.dispatchReturns}>
						<CitationActionsContext.Provider value={c.citationActions}>
							<div ref={c.pageFrameRef} data-page-frame="" data-session-surface="" className="flex h-dvh min-w-0">
								<div data-lh-panel="main" className="relative flex min-w-0 flex-1 flex-col">
									<ChatHeaderBar
										chatId={chatId}
										kind={kind}
										hasRecord={hasRecord}
										shape={c.shape}
										surfaceTarget={c.surfaceTarget}
										controller={c.controller}
										renaming={c.renaming}
										titleText={c.titleText}
										titleDraft={c.titleDraft}
										titleInputRef={c.titleInputRef}
										onTitleDraft={c.setTitleDraft}
										onStartRename={() => { c.setTitleDraft(c.titleText); c.setRenaming(true); }}
										onCancelRename={() => c.setRenaming(false)}
										onCommitRename={(next) => { void c.commitRename(next); }}
										hasPlan={c.planTree !== null}
										planOpen={c.planOpen}
										onTogglePlan={() => { if (c.planOpen) c.closePlan(); else c.openPlan(); }}
										structureButtonRef={c.structureButtonRef}
										structureShown={c.structurePanel.shown}
										onOpenStructure={(opener) => { c.structurePanel.open(opener); }}
										coverageTick={c.coverageTick}
										notesActive={notesActive}
										onToggleNotes={() => {
											if (notesActive) c.closeRightPanel();
											else c.openRightTab("notes", { focus: true });
										}}
									/>
									{kind === "practice" && (
										<>
											<PracticeToolbar
												meta={c.practiceMeta}
												onChange={c.updatePracticeMeta}
												onWrapUp={c.wrapUpPractice}
												disabled={c.compacting}
												wrapUpDisabled={c.busy || c.compacting || c.activeProblem !== null}
											/>
											<PracticeProgressStrip messages={c.nativeMessages} />
										</>
									)}
									<SessionFind scopeRef={c.sessionFindScopeRef} scrollContextRef={c.scrollContextRef} />
									<div ref={c.sessionFindScopeRef} data-page-main-body="" className="lh-chat-session-layout relative flex min-h-0 flex-1">
										<Conversation className="h-full min-w-0 flex-1" initial="instant" contextRef={c.scrollContextRef}>
											<ChatTranscript
												chatId={chatId}
												canonicalMessages={c.canonicalMessages}
												nativeMessages={c.nativeMessages}
												replayDemoIds={c.replayDemoIds}
												activeMarkdownPartId={c.activeMarkdownPartId}
												surfaceTarget={c.surfaceTarget}
												reconciliation={c.reconciliation}
												submitted={c.status === "submitted"}
												turnInFlight={c.turnInFlight}
												compacting={c.compacting}
												evaluating={c.evaluating}
												error={c.error}
												openingError={c.openingError}
												retryable={c.retryable}
												busy={c.busy}
												pending={c.pending}
												malformedQuestions={c.malformedQuestions}
												dockReserve={c.dockReserve}
												dockExitFloor={c.dockExitFloor}
												transcriptElement={c.transcriptElement}
												scrollContextRef={c.scrollContextRef}
												structureOpen={c.structureOpen}
												selectionActions={c.selectionActions}
												onTranscriptElement={c.setTranscriptElement}
												onOpenPlan={c.openPlan}
												onRetryFailedTurn={c.retryFailedTurn}
												onSend={c.send}
												onClearDraftRef={c.clearDraftRef}
												onClearDockExitFloor={c.clearDockExitFloor}
												onSetDockExitFloor={c.setDockExitFloor}
											/>
											<DockOverlay
												statsPortalHostRef={c.sessionFindScopeRef}
												pending={c.pending}
												onPrepareBuiltin={c.prepareBuiltin}
												answerImageDraft={c.pending ? c.questionImageDraft(c.pending.key) : undefined}
												practiceDraftKey={c.activeProblemOccurrence ? nativeSubmissionDraftKey(c.nativeMessages, c.activeProblemOccurrence) : undefined}
												onPrepareThinking={c.prepareThinking}
												preparing={c.preparing}
												preparationStatus={c.preparationError ? <p role="alert" className="px-4 py-2 text-sm text-destructive">{c.preparationError}</p> : null}
												reconciliation={c.reconciliation}
												onRetrySync={() => { void c.reconcile(); }}
												initialQuestionDraft={c.pending ? c.questionDraft(c.pending.key)?.form : undefined}
												onSaveQuestionDraft={(form) => { if (c.pending) c.saveQuestionDraft(c.pending.key, { form }); }}
												practice={c.activePracticeDock}
												compactionRunning={c.compacting}
												onSubmitThinking={c.submitThinking}
												onSubmitStructuredPractice={c.submitStructuredPractice}
												chatId={chatId}
												onModelChange={c.recordSelectedModel}
												plan={c.hasPlan ? <PlanMarginalia messages={c.messages} /> : undefined}
												onOpenPlan={c.openPlan}
												requiresReveal={c.requiresReveal}
												readingThinking={c.readingThinkingSeed.value}
												readingThinkingRevision={c.readingThinkingSeed.revision}
												onReadingThinking={c.applyReadingThinking}
												phase={c.phases.at(-1) ?? "probe"}
												turns={c.turns}
												contextTokens={c.contextTokens}
												cliContextWindow={cliContextWindowOf(c.nativeMessages)}
												pricing={c.pricing}
												onReserve={c.reportDockReserve}
												dictationSlot={<DictationBar dictation={c.dictation} />}
												dictationCancel={c.dictation.cancel}
												queuedSteers={visibleQueuedSteers(c.steerQueue, c.nativeMessages)}
												setupCta={
													c.zeroKeys ? <ZeroKeysPill onOpen={() => c.setSetupOpen(true)} /> : !c.configured ? (
														<div className="pointer-events-auto mb-2 flex justify-center">
															<button type="button" data-testid="setup-cta" onClick={() => c.setSetupOpen(true)} className="rounded-sm border border-border bg-card px-3 py-1.5 font-ui text-xs text-foreground transition-colors hover:border-muted-foreground/50 hover:bg-accent cursor-pointer">
																Set up your models
															</button>
														</div>
													) : null
												}
												composer={
													<ChatComposer
														busyOverride={c.busy}
														value={c.textRef.current}
														clipboard={c.composerClipboard}
														revision={c.composerDraftRevision}
														onChange={c.recordComposerText}
														inputRef={c.composerInputRef}
														onSend={c.onSend}
														onStop={c.abortInFlightTurn}
														sendAllowed={c.sendAllowed}
														dictationActive={c.dictation.active}
														onEscape={c.dictation.active ? c.dictation.cancel : undefined}
														nextProblem={c.nextReady}
														onNext={c.sendNext}
														placeholder={c.nextReady ? "Ask anything, or press Enter for the next one." : undefined}
													/>
												}
												onSubmitAnswer={c.submitPendingAnswer}
											/>
										</Conversation>

										<SurfaceRegion target={c.surfaceTarget}>
											{c.mermaidFocus !== null && <MermaidOverlay chart={c.mermaidFocus} onClose={() => c.setMermaidFocus(null)} />}
											{c.figureFocus !== null && <MermaidOverlay {...c.figureFocus} onClose={() => c.setFigureFocus(null)} />}
											{c.planOpen && (c.surfaceTarget
												? <SessionPlanPopup pageTarget={c.surfaceTarget} restored={c.planRestored} messages={c.messages} onClose={c.closePlan} nodeLink={c.planNodeLink} onFollowNode={c.followPlanNode} onDockChange={c.onPlanDockChange} />
												: <PlanPopup messages={c.messages} onClose={c.closePlan} nodeLink={c.planNodeLink} onFollowNode={c.followPlanNode} />)}
											{c.citationEdit && (
												<CitationCommentPopover
													key={`${c.citationEdit.start}:${c.citationEdit.link}`}
													target={c.citationEdit}
													transcript={c.transcriptElement}
													composer={() => c.citationEdit?.input?.isConnected ? c.citationEdit.input : c.citeInput()}
													onClose={() => c.setCitationEdit(null)}
													onSend={() => {
														const input = c.citationEdit?.input?.isConnected ? c.citationEdit.input : c.citeInput();
														if (input === c.composerInputRef.current) c.onSend();
														else if (input) requestAnimationFrame(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
													}}
												/>
											)}
										</SurfaceRegion>
										<AbortTurnDialog mode={c.abortAsk} onClose={c.closeAbortAsk} onConfirm={c.confirmAbort} busy={c.busy} />
									</div>
								</div>
								<RightPanelHost />
								<RightPanelRegion regionRef={c.rightPanelRef} nativeTarget={c.surfaceTarget} />
								{c.structurePanel.root && createPortal(
									<SessionStructureTab visible={c.structurePanel.shown} messages={c.messages} sideEntries={c.sideEntries} phaseTimeline={c.phases} overviewId={c.overviewId} plan={c.planTree} filters={c.structureFilters} onFilters={c.setStructureFilters} onJump={c.followStructure} />,
									c.structurePanel.root,
								)}
							</div>
						</CitationActionsContext.Provider>
					</SavedDispatchReturnsContext.Provider>
				</JobsContext.Provider>
			</SessionMermaidContext.Provider>
			</SideChatProvider>
			<SetupDialog open={c.setupOpen} onClose={() => c.setSetupOpen(false)} onDone={() => c.setSetupOpen(false)} />
			<LogMistakeDialog />
		</ChatSessionProvider>
	);
}
