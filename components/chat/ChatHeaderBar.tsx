"use client";

import type { RefObject } from "react";
import { BookOpenIcon, DumbbellIcon, GitBranchIcon, NotebookPenIcon } from "@/components/icons";
import { TopBar } from "@/components/top-bar";
import { ChipButton } from "@/components/ui/chip-button";
import { TopBarRecordingSign } from "@/components/recording-sign";
import { CoverageRing } from "@/components/extraction-coverage";
import { Hint } from "@/components/ui/hint";
import { isInteractionScopeEligible } from "@/components/input-focus";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { getRightPanelTab } from "@/components/registries/right-panel-tabs";
import type { ChatKind, LhViewMessage, Phase3, PlanTree } from "@/src/core";
import { SessionOutlineChip, type SessionHeadingItem } from "@/components/session-outline";
import type { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { useOptionalChatActions, useRightPanel } from "./ChatSessionContext";

const PHASE_CHIP_LABEL: Record<Phase3, string> = {
	probe: "Probing",
	plan: "Planning",
	teach: "Teaching",
};

/** Twig's phase chip: a quiet label-only tag (no pill, no pointer events). */
function PhaseChip({ phase }: { phase: Phase3 }) {
	return (
		<span
			data-testid="phase-chip"
			data-phase={phase}
			aria-hidden="true"
			className="pointer-events-none flex h-6 shrink-0 select-none items-center text-xs font-medium whitespace-nowrap text-muted-foreground"
		>
			{PHASE_CHIP_LABEL[phase]}
		</span>
	);
}

export function ChatHeaderBar({
	chatId,
	kind,
	hasRecord,
	shape,
	phase,
	controller,
	renaming,
	titleText,
	titleDraft,
	titleInputRef,
	onTitleDraft,
	onStartRename,
	onCancelRename,
	onCommitRename,
	hasPlan,
	planOpen,
	onTogglePlan,
	messages,
	planTree,
	planJumpTargets,
	onJumpMessage,
	onJumpHeading,
	onJumpCard,
	outlineButtonRef,
	coverageTick,
	notesActive,
	onToggleNotes,
}: {
	chatId: string;
	kind: ChatKind;
	hasRecord: boolean;
	shape: "teaching" | "practice";
	/** Live session phase for the chip; teaching-shaped sessions default to Teaching. */
	phase?: Phase3;
	controller: ReturnType<typeof useOptionalInteractionLayers>;
	renaming: boolean;
	titleText: string;
	titleDraft: string;
	titleInputRef: RefObject<HTMLInputElement | null>;
	onTitleDraft: (value: string) => void;
	onStartRename: () => void;
	onCancelRename: () => void;
	onCommitRename: (value: string) => void;
	hasPlan: boolean;
	planOpen: boolean;
	onTogglePlan: () => void;
	messages: readonly LhViewMessage[];
	planTree: PlanTree | null;
	planJumpTargets: ReadonlyMap<string, string>;
	onJumpMessage: (messageId: string) => void;
	onJumpHeading: (heading: SessionHeadingItem) => void;
	onJumpCard: (cardId: string) => void;
	outlineButtonRef: RefObject<HTMLButtonElement | null>;
	coverageTick: number;
	notesActive: boolean;
	onToggleNotes: () => void;
}) {
	const actions = useOptionalChatActions();
	const { activeTab } = useRightPanel();
	const readingsOpen = activeTab === "readings";
	const readingsTab = getRightPanelTab("readings");
	return (
		<TopBar
			drag={!renaming}
			onMouseDown={(e) => {
				if (renaming && e.target !== titleInputRef.current) titleInputRef.current?.blur();
			}}
		>
			{renaming ? (
				<>
					<input
						ref={titleInputRef}
						value={titleDraft}
						onChange={(e) => onTitleDraft(e.target.value)}
						onKeyDown={(e) => {
							if (!isInteractionScopeEligible(e.currentTarget, controller)) return;
							if (e.key === "Enter") onCommitRename(titleDraft);
							else if (e.key === "Escape") {
								controller?.claimEscape(e);
								e.stopPropagation();
								onCancelRename();
							}
						}}
						onBlur={() => onCommitRename(titleDraft)}
						spellCheck={false}
						data-plugin-chrome-title
						aria-label="Session title"
						title="Rename this session"
						className="lh-no-drag min-w-[8ch] max-w-[70%] shrink-0 border-0 border-b border-border bg-transparent font-title text-3xl tracking-tight text-foreground caret-current outline-none focus-visible:border-ring [field-sizing:content]"
					/>
					<div className="min-w-4 flex-1" aria-hidden="true" />
				</>
			) : (
				<>
					<Hint label="Rename session" action="rename-session" side="bottom">
						<button
							type="button"
							onClick={onStartRename}
							data-plugin-chrome-title
							className="lh-no-drag -mx-1.5 min-w-4 shrink cursor-text truncate rounded-md px-1.5 text-left font-title text-3xl tracking-tight text-foreground transition-colors hover:bg-accent"
						>
							{titleText}
						</button>
					</Hint>
					<div className="min-w-4 flex-1" aria-hidden="true" />
				</>
			)}
			<div className="flex shrink-0 items-center gap-1 [&_svg]:text-inherit">
				{readingsTab && actions?.openRightTab && (
					<Hint label={readingsOpen ? "Close readings" : "Readings: primers, deep dives, recaps"} side="bottom">
						<ChipButton
							data-testid="readings-chip"
							variant="quiet"
							size="sm"
							aria-pressed={readingsOpen}
							onClick={(e) => {
								blurAfterPointerClick(e);
								if (readingsOpen) actions.closeRightPanel?.();
								else actions.openRightTab?.("readings");
							}}
							className="lh-no-drag text-muted-foreground hover:text-foreground"
						>
							<BookOpenIcon className="size-3.5" aria-hidden />
							Readings
						</ChipButton>
					</Hint>
				)}
				{hasPlan && (
					<Hint label={planOpen ? "Close the plan" : "Open the full plan"} side="bottom">
						<ChipButton
							data-testid="plan-chip"
							variant="quiet"
							size="sm"
							aria-expanded={planOpen}
							onClick={(e) => { blurAfterPointerClick(e); onTogglePlan(); }}
							className="lh-no-drag text-muted-foreground hover:text-foreground"
						>
							<GitBranchIcon className="size-3.5" aria-hidden />
							Plan
						</ChipButton>
					</Hint>
				)}
				<SessionOutlineChip
					messages={messages}
					planTree={planTree}
					planJumpTargets={planJumpTargets}
					onJumpMessage={onJumpMessage}
					onJumpHeading={onJumpHeading}
					onJumpCard={onJumpCard}
					buttonRef={outlineButtonRef}
				/>
				<TopBarRecordingSign />
				<Hint label="Open Notes (⌘⇧N)" side="bottom">
					<ChipButton
						data-testid="open-notes-button"
						variant="quiet"
						size="sm"
						aria-label="Open Notes"
						aria-pressed={notesActive}
						onClick={(e) => { blurAfterPointerClick(e); onToggleNotes(); }}
						className="lh-no-drag text-muted-foreground hover:text-foreground"
					>
						<NotebookPenIcon className="size-3.5" aria-hidden />
						Notes
					</ChipButton>
				</Hint>
				<span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-(--lh-border-subtle)" />
				{hasRecord && shape !== "practice" && <CoverageRing chatId={chatId} refreshKey={coverageTick} />}
				{kind === "practice" ? (
					<span
						data-testid="phase-chip"
						data-phase="practice"
						aria-hidden="true"
						className="pointer-events-none flex h-6 shrink-0 select-none items-center gap-1 text-xs font-medium whitespace-nowrap text-muted-foreground"
					>
						<DumbbellIcon className="size-3" />
						Practice
					</span>
				) : shape === "practice" ? (
					<span
						data-testid="phase-chip"
						data-phase="practice"
						aria-hidden="true"
						className="pointer-events-none flex h-6 shrink-0 select-none items-center gap-1 text-xs font-medium whitespace-nowrap text-muted-foreground"
					>
						<DumbbellIcon className="size-3" />
						Practice
					</span>
				) : (
					<PhaseChip phase={phase ?? "teach"} />
				)}
			</div>
		</TopBar>
	);
}
