"use client";

import type { RefObject } from "react";
import { ListTreeIcon, StickyNoteIcon, WaypointsIcon } from "@/components/icons";
import { TopBar } from "@/components/top-bar";
import { RightPanelRevealButton } from "@/components/right-panel";
import { TopBarRecordingSign } from "@/components/recording-sign";
import { SessionKindTag } from "@/components/session-kind-icon";
import { CoverageRing } from "@/components/extraction-coverage";
import { Hint } from "@/components/ui/hint";
import { isInteractionScopeEligible } from "@/components/input-focus";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { cn } from "@/lib/utils";
import type { ChatKind } from "@/src/core";
import type { SurfaceTarget } from "@/components/surface-targets";
import type { useOptionalInteractionLayers } from "@/components/interaction-layers";
import { NodeContextBanner } from "@/src/features/learning-path/ui/NodeContextBanner.tsx";

export function ChatHeaderBar({
	chatId,
	kind,
	hasRecord,
	shape,
	surfaceTarget,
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
	structureButtonRef,
	structureShown,
	onOpenStructure,
	coverageTick,
	notesActive,
	onToggleNotes,
}: {
	chatId: string;
	kind: ChatKind;
	hasRecord: boolean;
	shape: "teaching" | "practice";
	surfaceTarget: SurfaceTarget | undefined;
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
	structureButtonRef: RefObject<HTMLButtonElement | null>;
	structureShown: boolean;
	onOpenStructure: (opener: HTMLButtonElement) => void;
	coverageTick: number;
	notesActive: boolean;
	onToggleNotes: () => void;
}) {
	return (
		<TopBar
			companionReveal={<RightPanelRevealButton target={surfaceTarget} />}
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
						className="lh-no-drag min-w-[8ch] max-w-[70%] shrink-0 bg-transparent font-title text-3xl tracking-tight caret-current outline-none [field-sizing:content]"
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
							className="lh-no-drag -mx-1.5 min-w-4 shrink cursor-text truncate rounded-md px-1.5 text-left font-title text-3xl tracking-tight transition-colors hover:bg-accent"
						>
							{titleText}
						</button>
					</Hint>
					<div className="min-w-4 flex-1" aria-hidden="true" />
				</>
			)}
			<NodeContextBanner chatId={chatId} />
			{hasPlan && (
				<Hint label={planOpen ? "Close the plan" : "Open the full plan"} side="bottom">
					<button
						type="button"
						data-testid="plan-chip"
						aria-expanded={planOpen}
						onClick={(e) => { blurAfterPointerClick(e); onTogglePlan(); }}
						className={cn(
							"lh-no-drag flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium uppercase tracking-wide transition-colors",
							planOpen ? "border-border bg-accent text-foreground" : "border-border/80 text-muted-foreground hover:border-border hover:text-foreground",
						)}
					>
						<WaypointsIcon className="size-3.5 text-primary" aria-hidden />
						Plan
					</button>
				</Hint>
			)}
			{shape === "teaching" && (
				<Hint label="Open session structure" side="bottom">
					<button
						ref={structureButtonRef}
						type="button"
						data-testid="session-structure-chip"
						aria-label="Session structure"
						aria-expanded={structureShown}
						disabled={!surfaceTarget}
						onClick={(event) => onOpenStructure(event.currentTarget)}
						className={cn(
							"lh-no-drag flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium uppercase tracking-wide transition-colors disabled:cursor-default",
							structureShown ? "border-border bg-accent text-foreground" : "border-border/80 text-muted-foreground hover:border-border hover:text-foreground",
						)}
					>
						<ListTreeIcon className="size-3.5 text-primary" aria-hidden />
						Structure
					</button>
				</Hint>
			)}
			<TopBarRecordingSign />
			{hasRecord && <CoverageRing chatId={chatId} refreshKey={coverageTick} />}
			<Hint label="Open Notes (⌘⇧N)" side="bottom">
				<button
					type="button"
					data-testid="open-notes-button"
					aria-label="Open Notes"
					aria-expanded={notesActive}
					onClick={(e) => { blurAfterPointerClick(e); onToggleNotes(); }}
					className={cn(
						"lh-no-drag flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium uppercase tracking-wide transition-colors",
						notesActive ? "border-border bg-accent text-foreground" : "border-border/80 text-muted-foreground hover:border-border hover:text-foreground",
					)}
				>
					<StickyNoteIcon className="size-3.5 text-primary" aria-hidden />
					Notes
				</button>
			</Hint>
			<SessionKindTag kind={kind} />
		</TopBar>
	);
}
