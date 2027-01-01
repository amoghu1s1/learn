"use client";

import { useMemo, useRef, useState, type RefObject } from "react";
import { ListTreeIcon, SearchIcon, XIcon } from "@/components/icons";
import {
	derivedNodeStatus,
	derivePlanStatuses,
	textPartMessageId,
	type LhViewMessage,
	type PlanNodeStatus,
	type PlanTree,
	type QuestionAnswerData,
} from "@/src/core";
import { answeredCardExcerpt, answeredCardKindLabel } from "@/components/answered-card";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { MenuShell } from "@/components/menu-shell";
import { ChipButton } from "@/components/ui/chip-button";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";

export interface SessionHeadingItem {
	id: string;
	level: number;
	text: string;
	messageId: string;
	/** Zero-based index among headings inside this message's rendered DOM. */
	indexInMessage: number;
}

export interface SessionQuestionItem {
	cardId: string;
	kindLabel: string;
	excerpt: string;
	badge?: string;
}

/**
 * The sliver of Twig's ChatHighlight the outline renders. Learn has no
 * highlight registry yet, so the Highlights section stays empty until a
 * caller supplies items (with a jump handler); `color` is a swatch key
 * (yellow/green/blue/pink) or any CSS color string.
 */
export interface SessionOutlineHighlight {
	id: string;
	color: string;
	selector: { text: string };
}

const HIGHLIGHT_DOT_CSS: Record<string, string> = {
	yellow: "#eab308",
	green: "#22c55e",
	blue: "#3b82f6",
	pink: "#f472b6",
};

function cleanHeadingText(raw: string): string {
	return raw
		.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
		.replace(/[*_`~]/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

/** Extract markdown headings from tutor prose parts (ignoring fenced code blocks). */
export function extractSessionHeadings(messages: readonly LhViewMessage[]): SessionHeadingItem[] {
	const headings: SessionHeadingItem[] = [];
	const perMessageCount = new Map<string, number>();

	for (const m of messages) {
		if (m.role !== "assistant") continue;
		for (const part of m.parts) {
			if (part.type !== "text" || typeof part.text !== "string" || !part.text.trim()) continue;
			const messageId = textPartMessageId(part.id) ?? m.id;
			if (!messageId) continue;
			const lines = part.text.split(/\r?\n/);
			let fence: string | null = null;
			for (const line of lines) {
				const fenceMatch = line.match(/^\s*(```+|~~~+)/);
				if (fenceMatch) {
					const marker = fenceMatch[1]![0]!;
					if (!fence) fence = marker;
					else if (fence === marker) fence = null;
					continue;
				}
				if (fence) continue;
				const match = line.match(/^(#{1,4})\s+(.+?)\s*#*\s*$/);
				if (!match) continue;
				const text = cleanHeadingText(match[2]!);
				if (!text) continue;
				const idx = perMessageCount.get(messageId) ?? 0;
				perMessageCount.set(messageId, idx + 1);
				headings.push({
					id: `${messageId}#h${idx}`,
					level: match[1]!.length,
					text,
					messageId,
					indexInMessage: idx,
				});
			}
		}
	}
	return headings;
}

const PRACTICE_OUTCOME_BADGE: Record<string, string> = {
	solved: "solved",
	solvedWithHints: "hints",
	movedOn: "moved on",
	surrendered: "surrendered",
	dismissed: "dismissed",
};

/** Extract answered Question / Check / Prediction / Explain / Code and Practice problem cards. */
export function extractSessionQuestions(messages: readonly LhViewMessage[]): SessionQuestionItem[] {
	const items: SessionQuestionItem[] = [];
	const poseByIndex: number[] = [];
	/** Monotonic non-voided pose ordinal (`Problem #n`); the stack pops on
	 *  every conclude, so this counter — not the stack depth — numbers cards. */
	let poseCount = 0;
	for (const m of messages) {
		if (m.role !== "assistant") continue;
		for (const part of m.parts) {
			const codingInput = (part.input ?? {}) as { statement?: unknown; topic?: unknown; question?: unknown; mode?: unknown };
			const isPracticeCoding =
				(part.type === "tool-coding_question" || part.type === "tool-coding_problem") &&
				(typeof codingInput.statement === "string" || typeof codingInput.mode === "string");
			if (
				(part.type === "tool-problem" ||
					part.type === "tool-practice_check" ||
					part.type === "tool-practice_match" ||
					isPracticeCoding) &&
				part.toolCallId &&
				part.state !== "output-error"
			) {
				const input = codingInput;
				const label =
					part.type === "tool-practice_check"
						? "Check"
						: part.type === "tool-practice_match"
							? "Match"
							: isPracticeCoding
								? "Code"
								: "Problem";
				const rawText =
					typeof input.topic === "string" && input.topic.trim()
						? input.topic.trim()
						: typeof input.statement === "string"
							? input.statement
							: "";
				poseByIndex.push(items.length);
				poseCount += 1;
				items.push({
					cardId: part.toolCallId,
					kindLabel: `${label} #${poseCount}`,
					excerpt: answeredCardExcerpt(rawText || "(problem)", 72),
				});
				continue;
			}
			// Teach coding question (answered card): the teach shape carries
			// `question` (+ payload.modelSolution), never a practice statement.
			if (
				part.type === "tool-coding_question" &&
				part.state === "output-available" &&
				part.toolCallId &&
				typeof codingInput.question === "string" &&
				codingInput.question.trim()
			) {
				const output = part.output as { dismissed?: unknown } | undefined;
				items.push({
					cardId: part.toolCallId,
					kindLabel: "Code",
					excerpt: answeredCardExcerpt(codingInput.question, 72),
					...(output?.dismissed === true ? { badge: "skipped" } : {}),
				});
				continue;
			}
			if (part.type === "tool-conclude" && part.state === "output-available" && poseByIndex.length > 0) {
				const outcome = typeof (part.input as { outcome?: unknown } | undefined)?.outcome === "string"
					? ((part.input as { outcome: string }).outcome)
					: "";
				// ANY conclude pops the pose stack — otherwise the next
				// conclude re-badges the previous pose. Voided drops the card.
				const idx = poseByIndex.pop()!;
				if (outcome === "voided") {
					items.splice(idx, 1);
					poseCount -= 1;
				} else if (outcome && items[idx]) {
					const badge = PRACTICE_OUTCOME_BADGE[outcome] ?? outcome;
					items[idx] = { ...items[idx]!, badge };
				}
				continue;
			}
			if (part.state !== "output-available" || !part.toolCallId) continue;
			if (
				part.type === "tool-quiz" ||
				part.type === "tool-probe" ||
				part.type === "tool-ask_user_question" ||
				part.type === "tool-explain" ||
				part.type === "tool-recall"
			) {
				const answer = part.output as QuestionAnswerData | undefined;
				if (!answer) continue;
				let badge: string | undefined;
				if (answer.dismissed) badge = "skipped";
				else if (answer.kind === "quiz") {
					badge = answer.dontKnow ? "didn't know" : answer.correct ? "correct" : "incorrect";
				}
				items.push({
					cardId: part.toolCallId,
					kindLabel: answeredCardKindLabel(answer),
					excerpt: answeredCardExcerpt(answer.questionText, 72),
					...(badge ? { badge } : {}),
				});
			}
		}
	}
	return items;
}

export function SessionOutlineChip({
	messages,
	planTree,
	planJumpTargets,
	highlights = [],
	onJumpMessage,
	onJumpHeading,
	onJumpCard,
	onJumpHighlight,
	buttonRef,
}: {
	messages: readonly LhViewMessage[];
	planTree: PlanTree | null;
	planJumpTargets: ReadonlyMap<string, string>;
	highlights?: readonly SessionOutlineHighlight[];
	onJumpMessage: (messageId: string) => void;
	onJumpHeading: (heading: SessionHeadingItem) => void;
	onJumpCard: (cardId: string) => void;
	onJumpHighlight?: (highlight: SessionOutlineHighlight) => void;
	/** The chip button itself (the session-structure shortcut clicks/focuses it). */
	buttonRef?: RefObject<HTMLButtonElement | null>;
}) {
	const [open, setOpen] = useState(false);
	const [filter, setFilter] = useState("");
	const internalButtonRef = useRef<HTMLButtonElement>(null);
	const anchorRef = buttonRef ?? internalButtonRef;

	const headings = useMemo(() => extractSessionHeadings(messages), [messages]);
	const questions = useMemo(() => extractSessionQuestions(messages), [messages]);
	const statuses = useMemo(
		() => (planTree ? derivePlanStatuses(planTree, messages) : null),
		[planTree, messages],
	);

	const needle = filter.trim().toLowerCase();
	const match = (s: string) => !needle || s.toLowerCase().includes(needle);

	const nodes = useMemo(() => {
		if (!planTree) return [];
		return planTree.nodes
			.map((n) => ({
				...n,
				status: (statuses ? derivedNodeStatus(statuses, n.id) : "upcoming") as PlanNodeStatus,
				targetMessageId: planJumpTargets.get(n.id),
			}))
			.filter((n) => match(n.title));
	}, [planTree, statuses, planJumpTargets, needle]);

	const filteredHeadings = useMemo(() => headings.filter((h) => match(h.text)), [headings, needle]);
	const filteredQuestions = useMemo(
		() => questions.filter((q) => match(q.excerpt) || match(q.kindLabel)),
		[questions, needle],
	);
	const filteredHighlights = useMemo(
		() => highlights.filter((h) => match(h.selector.text)),
		[highlights, needle],
	);

	const totalItems = nodes.length + filteredHeadings.length + filteredQuestions.length + filteredHighlights.length;

	return (
		<div className="relative flex shrink-0 items-center">
			<Hint label={open ? "Close outline" : "Session outline & jump list"} side="bottom">
				<ChipButton
					ref={anchorRef}
					data-testid="session-outline-chip"
					variant="quiet"
					size="sm"
					aria-expanded={open}
					aria-label="Outline"
					onClick={(e) => {
						blurAfterPointerClick(e);
						setOpen((v) => !v);
					}}
					className="lh-no-drag"
				>
					<ListTreeIcon className="size-3.5 text-primary" aria-hidden />
					Outline
				</ChipButton>
			</Hint>
			{open && (
				<MenuShell
					anchorRef={anchorRef}
					testid="session-outline-popover"
					preferredSide="down"
					align="right"
					fitViewport
					highlightOptions={false}
					onClose={(reason) => {
						setOpen(false);
						if (reason === "escape") anchorRef.current?.focus({ preventScroll: true });
						return "closed";
					}}
					menuClass="lh-no-drag w-80 max-w-[calc(100vw-1rem)] rounded-xl border bg-popover text-popover-foreground lh-surface-pop"
				>
					<div role="dialog" aria-label="Session outline" className="flex flex-col font-ui text-xs">
						<div className="flex items-center gap-2 border-b border-border px-3 py-2 transition-colors focus-within:border-ring">
							<SearchIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
							<input
								value={filter}
								onChange={(e) => setFilter(e.target.value)}
								placeholder="Filter strands, headings, questions…"
								aria-label="Filter session outline"
								className="lh-input min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
							/>
							{filter && (
								<button
									type="button"
									aria-label="Clear outline filter"
									onClick={() => setFilter("")}
									className="rounded p-0.5 text-muted-foreground hover:text-foreground"
								>
									<XIcon className="size-3" />
								</button>
							)}
						</div>
						<div className="flex max-h-[calc(70vh-2.25rem)] flex-col gap-3 overflow-y-auto p-2.5">
							{totalItems === 0 && (
								<p className="py-4 text-center text-muted-foreground">
									{needle ? "No matching outline items." : "Nothing in this session yet."}
								</p>
							)}
							{nodes.length > 0 && (
								<section>
									<div className="mb-1 px-1.5 text-xs font-medium text-muted-foreground">
										Strands
									</div>
									<div className="flex flex-col gap-0.5">
										{nodes.map((n) => (
											<button
												key={n.id}
												type="button"
												disabled={!n.targetMessageId}
												onClick={() => {
													if (!n.targetMessageId) return;
													onJumpMessage(n.targetMessageId);
													setOpen(false);
												}}
												className="flex items-center gap-2 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-45"
											>
												<span
													className={cn(
														"size-2 shrink-0 rounded-full",
														n.status === "current"
															? "bg-warning"
															: n.status === "visited"
																? "bg-primary"
																: "border border-muted-foreground/50",
													)}
												/>
												<span className="min-w-0 flex-1 truncate">{n.title}</span>
											</button>
										))}
									</div>
								</section>
							)}
							{filteredHeadings.length > 0 && (
								<section>
									<div className="mb-1 px-1.5 text-xs font-medium text-muted-foreground">
										Headings
									</div>
									<div className="flex flex-col gap-0.5">
										{filteredHeadings.map((h) => (
											<button
												key={h.id}
												type="button"
												onClick={() => {
													onJumpHeading(h);
													setOpen(false);
												}}
												style={{ paddingLeft: `${6 + Math.max(0, h.level - 2) * 10}px` }}
												className="truncate rounded-md py-1 pr-1.5 text-left text-foreground/90 transition-colors hover:bg-accent"
											>
												{h.text}
											</button>
										))}
									</div>
								</section>
							)}
							{filteredQuestions.length > 0 && (
								<section>
									<div className="mb-1 px-1.5 text-xs font-medium text-muted-foreground">
										Questions
									</div>
									<div className="flex flex-col gap-0.5">
										{filteredQuestions.map((q) => (
											<button
												key={q.cardId}
												type="button"
												onClick={() => {
													onJumpCard(q.cardId);
													setOpen(false);
												}}
												className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-accent"
											>
												<span className="shrink-0 text-xs font-medium text-muted-foreground">
													{q.kindLabel}
												</span>
												<span className="min-w-0 flex-1 truncate">{q.excerpt}</span>
												{q.badge && (
													<span className="shrink-0 text-xs text-muted-foreground">{q.badge}</span>
												)}
											</button>
										))}
									</div>
								</section>
							)}
							{filteredHighlights.length > 0 && (
								<section>
									<div className="mb-1 px-1.5 text-xs font-medium text-muted-foreground">
										Highlights
									</div>
									<div className="flex flex-col gap-0.5">
										{filteredHighlights.map((h) => (
											<button
												key={h.id}
												type="button"
												onClick={() => {
													onJumpHighlight?.(h);
													setOpen(false);
												}}
												className="flex items-center gap-2 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-accent"
											>
												<span
													className="size-2 shrink-0 rounded-full"
													style={{ backgroundColor: HIGHLIGHT_DOT_CSS[h.color] ?? h.color }}
												/>
												<span className="min-w-0 flex-1 truncate">“{h.selector.text}”</span>
											</button>
										))}
									</div>
								</section>
							)}
						</div>
					</div>
				</MenuShell>
			)}
		</div>
	);
}
