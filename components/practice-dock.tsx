"use client";

import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ImageContent } from "@earendil-works/pi-ai";
import type { ViewReaderRef } from "./session-view-readers";
import { ChevronRightIcon } from "@/components/icons";
import { ToolContentResponse } from "@/components/ai-elements/message";
import { Button } from "@/components/ui/button";
import { finishDictation, isDictationActive, joinDictation, useDictationTarget } from "@/components/dictation";
import { useEnterSubmits } from "@/components/enter-submits";
import { useOptionalInteractionLayers } from "./interaction-layers";
import { isInteractionScopeEligible } from "./input-focus";
import { afterPathInputComposition, isPathInputComposing, PathInput } from "@/components/path-input";
import { restoreSubmittedText, type PrepareThinkingSubmission } from "./submission-adapters";
import { LearnerImageStrip, useLearnerImageClipboard } from "./learner-image-clipboard";
import { PracticeDockActionBar } from "@/components/practice-dock-actions";
import type { PracticeThinkingAction } from "@/src/core";
import { cn } from "@/lib/utils";

/**
 * The Practice v2 open-ended dock:
 * - Statement above, "Your thinking" below, clean action hierarchy:
 *   `⋯` (Easier / Flag bad), Ask, Hint (preserves your draft), Show solution,
 *   and Submit thinking on the right.
 * - Stays mounted (via `hidden={!expanded}`) when collapsed on scroll so
 *   half-written traces, cursor position, and attached images survive.
 * - Window-level Enter-from-anywhere submits the trace when dictation is active
 *   or when no custom action menu is open.
 */

export interface PracticeDockProps {
	viewReader?: ViewReaderRef<string>;
	/** The active problem's tool-call id (submissions target it). */
	problemCallId: string;
	/** The pose's arguments — only the statement is the learner's. */
	input: { statement: string };
	/** Collapse state, owned by the DockOverlay. */
	expanded: boolean;
	onExpand: () => void;
	/** text — POST {type:"thinking"} (optional action & images). */
	onSubmit: (text: string, action?: PracticeThinkingAction, images?: ImageContent[]) => void;
	onPrepareSubmission?: PrepareThinkingSubmission;
	/** Host-owned alternative editor. The native statement/thinking/controls stay shared. */
	customInput?: {
		editor: ReactNode;
		thinking: string;
		onThinkingChange(value: string): void;
		ready: boolean;
		prepare: PrepareThinkingSubmission;
	};
	hasPendingInput?: boolean;
	preparing?: boolean;
	/** Escape in the thinking field stops dictation (threaded from the page). */
	onEscape?: () => void;
	/** Compaction is running for this chat. */
	compactionRunning?: boolean;
	/** Disable submit & dock actions (e.g. while a turn is already in flight). */
	disabled?: boolean;
}

export function PracticeDock({
	viewReader,
	problemCallId,
	input,
	expanded,
	onExpand,
	onSubmit,
	onPrepareSubmission,
	customInput,
	hasPendingInput = false,
	preparing = false,
	onEscape,
	compactionRunning = false,
	disabled = false,
}: PracticeDockProps) {
	const controller = useOptionalInteractionLayers();
	const clipboard = useLearnerImageClipboard(Boolean(expanded && onPrepareSubmission && !customInput));
	const rootRef = useRef<HTMLElement>(null);
	const [nativeThinking, setNativeThinking] = useState("");
	const custom = useRef(customInput);
	custom.current = customInput;
	const thinking = customInput ? customInput.thinking : nativeThinking;
	const setThinking = (value: string) => {
		if (custom.current) custom.current.onThinkingChange(value);
		else setNativeThinking(value);
	};
	const thinkingRef = useRef(thinking);
	thinkingRef.current = thinking;
	const editRevision = useRef(0);
	const inputRef = useRef<HTMLDivElement>(null);

	useLayoutEffect(() => {
		if (!viewReader) return;
		const read = () => thinkingRef.current;
		viewReader.current = read;
		return () => { if (viewReader.current === read) viewReader.current = null; };
	}, [viewReader]);

	useDictationTarget(
		useCallback((t: string) => {
			const v = joinDictation(thinkingRef.current, t);
			thinkingRef.current = v;
			editRevision.current++;
			setThinking(v);
		}, []),
		true,
	);

	useLayoutEffect(() => { viewReader?.changed?.(); }, [viewReader, thinking]);

	const isDisabled = disabled || compactionRunning;

	const submit = (action: PracticeThinkingAction = "submit") => {
		if (isDisabled || preparing) return;

		if (action !== "submit") {
			const dispatchAction = () => {
				const text = thinkingRef.current;
				if (action === "ask" && !text.trim() && clipboard.images.length === 0) {
					inputRef.current?.focus();
					return;
				}
				// Hint preserves the learner's draft so they can keep refining in place.
				if (action !== "hint") {
					thinkingRef.current = "";
					setThinking("");
				}
				onSubmit(text, action);
			};
			if (isDictationActive()) {
				void finishDictation().then(dispatchAction);
			} else {
				dispatchAction();
			}
			return;
		}

		const prepare = customInput?.prepare ?? onPrepareSubmission;
		if (prepare) {
			if (customInput ? !customInput.ready : (!thinkingRef.current.trim() && !hasPendingInput && !clipboard.images.length)) return;
			let capturedRevision = editRevision.current;
			prepare(
				() => {
					capturedRevision = editRevision.current;
					return customInput ? thinkingRef.current : thinkingRef.current.trim();
				},
				(captured) => {
					if (isPathInputComposing(inputRef.current) || editRevision.current !== capturedRevision || (customInput ? thinkingRef.current : thinkingRef.current.trim()) !== captured) return;
					const previous = thinkingRef.current;
					thinkingRef.current = "";
					setThinking("");
					return (settled) => afterPathInputComposition(inputRef.current, () => {
						thinkingRef.current = restoreSubmittedText(previous, thinkingRef.current);
						setThinking(thinkingRef.current);
						settled();
					});
				},
				customInput ? undefined : clipboard.capture,
			);
			return;
		}
		const dispatchDirect = () => {
			const text = thinkingRef.current.trim();
			if (text.length === 0) return;
			thinkingRef.current = "";
			setThinking("");
			onSubmit(text, "submit");
		};
		if (isDictationActive()) {
			void finishDictation().then(dispatchDirect);
		} else {
			dispatchDirect();
		}
	};

	useEnterSubmits(() => {
		if (isDictationActive()) submit("submit");
	}, rootRef);

	const bar = (
		<button
			ref={(element) => { if (!customInput) rootRef.current = element; }}
			type="button"
			data-testid="practice-dock-bar"
			onClick={onExpand}
			className="flex w-full cursor-pointer items-center gap-2 px-4 py-3 text-left text-sm text-muted-foreground transition-colors hover:text-foreground"
		>
			<ChevronRightIcon className="size-4 shrink-0 rotate-90" />
			<span className="font-medium">Problem</span>
			<span className="min-w-0 flex-1 truncate">{input.statement}</span>
		</button>
	);
	if (!expanded && !customInput) return bar;

	const canSubmit = customInput
		? customInput.ready
		: thinking.trim().length > 0 || hasPendingInput || clipboard.images.length > 0;

	return (
		<div ref={(element) => { rootRef.current = element; }} data-testid="practice-dock" data-problem={problemCallId}>
			{!expanded && bar}
			<div hidden={!expanded}>
				<div data-dock-scroll-area="" className="max-h-[var(--dock-max-h,40vh)] overflow-y-auto px-4 pt-3 pb-2">
					<div className="mb-1 font-ui text-xs font-medium text-muted-foreground">Problem</div>
					<div className="lh-prose">
						<ToolContentResponse>{input.statement}</ToolContentResponse>
					</div>
				</div>

				{customInput?.editor}

				<div
					data-testid="practice-thinking-field"
					data-lh-flash-box=""
					className="lh-surface-sunken m-1.5 rounded-xl border border-border transition-colors focus-within:border-ring focus-within:ring-1 focus-within:ring-ring/30"
				>
					<div className="px-2.5 pt-2 font-ui text-xs font-medium text-muted-foreground">
						YOUR THINKING
					</div>
					<LearnerImageStrip clipboard={clipboard} />
					<PathInput
						ref={inputRef}
						onPasteImages={clipboard.onPasteImages}
						value={thinking}
						onValueChange={(value) => {
							thinkingRef.current = value;
							editRevision.current++;
							setThinking(value);
						}}
						onKeyDown={(e) => {
							if (!isInteractionScopeEligible(e.currentTarget, controller)) return;
							if (e.key === "Escape" && onEscape) {
								controller?.claimEscape(e);
								e.preventDefault();
								e.stopPropagation();
								onEscape();
								return;
							}
							if (e.key === "Enter" && (!e.shiftKey || e.metaKey || e.ctrlKey)) {
								e.preventDefault();
								submit("submit");
							}
						}}
						placeholder="Work here, think out loud."
						className={cn(
							"field-sizing-content lh-input max-h-64 min-h-16 w-full resize-none bg-transparent px-2.5 pb-2 outline-none placeholder:text-muted-foreground",
						)}
					/>
					{customInput ? (
						<div className="flex items-center justify-between gap-2 p-1">
							<span aria-hidden className="pl-1.5 text-xs text-muted-foreground">
								{compactionRunning ? "compacting session…" : "↵ submits · ⇧↵ newline"}
							</span>
							<Button
								type="button"
								data-testid="practice-send"
								disabled={!canSubmit || isDisabled || preparing}
								onClick={() => submit("submit")}
								className="ml-auto h-9 rounded-md px-3.5 text-sm font-medium"
							>
								Submit
							</Button>
						</div>
					) : (
						<PracticeDockActionBar
							disabled={isDisabled || preparing}
							onAction={(action) => submit(action)}
							leftSlot={
								<span aria-hidden className="hidden pl-1 text-xs text-muted-foreground sm:inline">
									{compactionRunning ? "compacting session…" : "↵ submits · ⇧↵ newline"}
								</span>
							}
							submitButton={
								<Button
									type="button"
									data-testid="practice-send"
									disabled={!canSubmit || isDisabled || preparing}
									onClick={() => submit("submit")}
									className="h-9 rounded-md px-3.5 text-sm font-medium"
								>
									Submit thinking
								</Button>
							}
						/>
					)}
				</div>
			</div>
		</div>
	);
}
