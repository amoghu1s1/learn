"use client";

/**
 * SIDE QUESTIONS — the inline per-element windows.
 *
 * Ported from Twig's `components/side-chat.tsx`:
 * - A side window opens right after the paragraph-level block it is about,
 *   splitting the teacher's passage: the text above, the window, the rest
 *   of the passage below.
 * - Closed, it is a compact one-line bar in place (plus a subtle count badge
 *   on blocks that already have side threads).
 * - Two ways in: the hover question-mark icon in each prose block's corner,
 *   and `"Ask in Side Chat"` / Sentence Reader's `a` shortcut via
 *   `OPEN_SIDE_CHAT_EVENT`.
 * - Preserves Fast/Strong tier pill, 1-click "Retry with Strong",
 *   "Log as Mistake", and "Clip to Notes" quiet footer actions.
 */

import {
	memo,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
	type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Block, type BlockProps } from "streamdown";
import {
	CheckIcon,
	ChevronDownIcon,
	ChevronRightIcon,
	ChevronUpIcon,
	CircleXIcon,
	CornerDownLeftIcon,
	MessageCircleQuestionIcon,
	MessageCircleReplyIcon,
	SparklesIcon,
	SquareIcon,
	StickyNoteIcon,
	Trash2Icon,
	XIcon,
} from "@/components/icons";
import { MessageResponse } from "@/components/ai-elements/message";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { BrailleSpinner } from "@/components/braille-spinner";
import { SvgEscalationContext } from "@/components/svg-escalation";
import { Button } from "@/components/ui/button";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { cn } from "@/lib/utils";
import { SidePassageContext, type SidePassageValue } from "./SidePassageContext.tsx";

export { SidePassage, useSidePassage } from "./SidePassageContext.tsx";
import {
	requestOpenLogMistake,
	type LogMistakePrefill,
} from "../../mistakes/ui/mistake-events.ts";
import { appendToSessionNotes } from "../../session-notes/ui/documents.ts";
import type { SideChatAnchor, SideChatMessage, SideChatTier } from "../contract.ts";
import {
	sideBlockKey,
	useSideChatStore,
	useSideWindows,
	type SideChatStore,
	type SideWindowView,
} from "./SideChatStore.tsx";

// ─── the passage seam ────────────────────────────────────────────────────────
// SidePassageContext / useSidePassage / SidePassage live in
// ./SidePassageContext.tsx (re-exported above) so the inline-SVG figure can
// read the passage without importing this module (import cycle).

/**
 * One markdown block of teacher prose: the block itself, the hover pill
 * (+ thread count badge when saved threads exist), and its inline side window
 * stack right after it.
 */
export function SideAskBlock(props: BlockProps) {
	const passage = useContext(SidePassageContext);
	const store = useSideChatStore();
	// Streamdown splits blank lines between blocks into whitespace-only blocks.
	if (!passage || !store || !props.content.trim()) return <Block {...props} />;
	return <SideBlock passage={passage} store={store} block={props} />;
}

function SideBlock({
	passage,
	store,
	block,
}: {
	passage: SidePassageValue;
	store: SideChatStore;
	block: BlockProps;
}) {
	const key = sideBlockKey(passage.partId, block.index);
	const windows = useSideWindows(key);
	const savedCount = windows.reduce((sum, w) => (w.thread ? sum + 1 : sum), 0);
	const anchor = useMemo<SideChatAnchor>(
		() => ({
			messageId: passage.messageId,
			partId: passage.partId,
			blockIndex: block.index,
			blockText: block.content,
		}),
		[passage.messageId, passage.partId, block.index, block.content],
	);

	// Register this block for selection / Sentence Reader anchor lookup.
	useEffect(() => {
		if (!passage.enabled) return;
		store.blocks.set(key, anchor);
		return () => {
			if (store.blocks.get(key) === anchor) store.blocks.delete(key);
		};
	}, [store, key, anchor, passage.enabled]);

	return (
		<>
			<div
				data-side-block={key}
				data-side-enabled={passage.enabled ? "" : undefined}
				className={cn(
					"group/sideblock relative",
					block.index === 0 && "[&>*:first-child]:mt-0",
				)}
			>
				<Block {...block} />
				{passage.enabled && (
					<div
						className={cn(
							"absolute bottom-0 right-0 z-10 flex items-center gap-1 transition-opacity",
							savedCount > 0
								? "opacity-90"
								: "opacity-60 focus-within:opacity-100 sm:opacity-0 sm:group-hover/sideblock:opacity-100",
						)}
					>
						{savedCount > 0 && (
							<span
								data-testid="side-block-count"
								className="inline-flex h-5 items-center rounded-full border border-border bg-background/90 px-1.5 font-ui text-xs font-medium tabular-nums text-muted-foreground"
							>
								{savedCount}
							</span>
						)}
						<button
							type="button"
							data-testid="side-ask"
							aria-label="Ask a side question about this paragraph"
							title="Ask a side question"
							onClick={(e) => {
								blurAfterPointerClick(e);
								store.openAt(anchor);
							}}
							className="flex size-5 items-center justify-center rounded-full bg-background/80 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
						>
							<MessageCircleQuestionIcon className="size-3.5" />
						</button>
					</div>
				)}
			</div>
			{windows.map((view) => (
				<SideChatWindow key={view.renderKey} view={view} store={store} />
			))}
		</>
	);
}

// ─── helpers ─────────────────────────────────────────────────────────────────

/** One-line, markdown-light excerpt for the closed bar and header. */
export function sideExcerpt(text: string, max = 80): string {
	const flat = text
		// Leading YAML frontmatter never belongs in prose excerpts.
		.replace(/^\s*---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n?/, " ")
		// Raw figures/markup blocks (closed or truncated) are not prose.
		.replace(/<svg\b[^>]*>[\s\S]*?<\/svg\s*>/gi, " ")
		.replace(/<svg\b[^>]*>[\s\S]*$/gi, " ")
		.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
		// Image / data-URI markdown is not prose.
		.replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
		.replace(/!\[[^\]]*\]\[[^\]]*\]/g, " ")
		.replace(/\bdata:[^\s)]+/gi, " ")
		// Links keep their visible text only.
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1")
		// Remaining HTML tags (inner text survives; autolinks vanish).
		.replace(/<[^>]+>/g, " ")
		// Display-math delimiters are markup, not prose.
		.replace(/\$\$/g, " ")
		.replace(/[#>*_`]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Clean one-line provenance tying a clipped/logged reply back to its passage. */
export function sideChatProvenanceLine(
	chatId: string,
	anchor: SideChatAnchor,
	threadId?: string,
): string {
	const shortAnchor = sideExcerpt(anchor.blockText, 120);
	const jump = `[Jump to message](/chat/${encodeURIComponent(chatId)}?msg=${encodeURIComponent(anchor.messageId)})`;
	const refs = [
		threadId ? `thread ${threadId}` : null,
		`message ${anchor.messageId}`,
	].filter(Boolean);
	return `> *From side chat on “${shortAnchor}”*${refs.length > 0 ? ` (${refs.join(" · ")})` : ""} — ${jump}`;
}

function formatExchangeNote(
	anchorText: string,
	question: string | undefined,
	answer: string,
	provenanceLine?: string,
): string {
	const lines: string[] = ["### Side Chat Clarification"];
	if (anchorText.trim()) {
		lines.push(`> ${anchorText.trim().replace(/\n+/g, "\n> ")}`);
	}
	if (question?.trim()) {
		lines.push(`**Q:** ${question.trim()}`);
	}
	lines.push(`**A:** ${answer.trim()}`);
	if (provenanceLine?.trim()) {
		lines.push(provenanceLine.trim());
	}
	return lines.join("\n\n");
}

function TierPill({ tier }: { tier: SideChatTier }) {
	const isStrong = tier === "strong";
	return (
		<span
			data-testid="side-chat-tier"
			className={cn(
				"font-ui text-xs leading-none",
				isStrong ? "font-medium text-foreground" : "text-muted-foreground",
			)}
		>
			{isStrong ? "Strong" : "Fast"}
		</span>
	);
}

// ─── the inline window ───────────────────────────────────────────────────────

export const SideChatWindow = memo(function SideChatWindow({
	view,
	store,
}: {
	view: SideWindowView;
	store: SideChatStore;
}) {
	const messages = view.thread?.messages ?? [];
	const questions = messages.filter((m) => m.role === "user").length;
	const firstQuote =
		messages.find((m) => m.role === "user")?.quotes?.[0] ?? view.quotes[0];
	const excerpt = sideExcerpt(firstQuote ?? view.anchor.blockText);

	if (!view.open) {
		return (
			<button
				type="button"
				data-testid="side-chat-bar"
				data-side-window={view.renderKey}
				aria-expanded={false}
				aria-label={`Open side question: ${excerpt}`}
				onClick={(e) => {
					blurAfterPointerClick(e);
					store.setOpen(view.key, true);
				}}
				className="flex w-full min-w-0 items-center gap-2 rounded-lg border border-(--lh-border-subtle) bg-card px-3 py-1.5 text-left font-ui text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
			>
				<ChevronRightIcon className="size-3 shrink-0" />
				<MessageCircleQuestionIcon className="size-3 shrink-0" />
				<span className="min-w-0 truncate">“{excerpt}”</span>
				<span className="ml-auto flex shrink-0 items-center gap-1.5 tabular-nums">
					{view.answering && <BrailleSpinner label="Answering" />}
					{questions}
				</span>
			</button>
		);
	}
	return (
		<OpenWindow
			view={view}
			store={store}
			messages={messages}
			excerpt={excerpt}
		/>
	);
});

function OpenWindow({
	view,
	store,
	messages,
	excerpt,
}: {
	view: SideWindowView;
	store: SideChatStore;
	messages: readonly SideChatMessage[];
	excerpt: string;
}) {
	const [confirming, setConfirming] = useState(false);
	const [clippedMsgId, setClippedMsgId] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const sectionRef = useRef<HTMLElement>(null);
	const composerRef = useRef<HTMLTextAreaElement>(null);
	const clippedTimerRef = useRef<number | null>(null);
	const busy = view.answering || view.sending;

	useEffect(() => {
		return () => {
			if (clippedTimerRef.current !== null) {
				window.clearTimeout(clippedTimerRef.current);
			}
		};
	}, []);

	useEffect(() => {
		if (store.consumeScroll(view.key) || store.consumeScroll(view.renderKey)) {
			sectionRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
		}
	}, [store, view.key, view.renderKey]);

	const handleClipToNotes = async (
		msg: SideChatMessage,
		question: string | undefined,
	) => {
		setActionError(null);
		try {
			const entry = formatExchangeNote(
				view.anchor.blockText,
				question,
				msg.content,
				sideChatProvenanceLine(
					store.chatId,
					view.thread?.anchor ?? view.anchor,
					view.thread?.id,
				),
			);
			await appendToSessionNotes(store.chatId, entry);
			setClippedMsgId(msg.id);
			if (clippedTimerRef.current !== null) {
				window.clearTimeout(clippedTimerRef.current);
			}
			clippedTimerRef.current = window.setTimeout(() => {
				setClippedMsgId((curr) => (curr === msg.id ? null : curr));
			}, 2000);
		} catch (err) {
			setActionError(
				err instanceof Error ? err.message : "Could not clip to notes.",
			);
		}
	};

	const handleLogMistake = (
		msg: SideChatMessage,
		question: string | undefined,
	) => {
		const parts: string[] = [];
		if (question?.trim()) parts.push(`Question: ${question.trim()}`);
		parts.push(`Clarification: ${msg.content.trim()}`);
		const anchor = view.thread?.anchor ?? view.anchor;
		const sourceMessageId = anchor.messageId;
		const threadId = view.thread?.id;
		const provenance = sideChatProvenanceLine(store.chatId, anchor, threadId);
		// POST /api/mistakes caps problemStatement at 2000 chars; clip the
		// anchor so the provenance reference always survives intact.
		const anchorBudget = Math.max(0, 2000 - provenance.length - 2);
		const clippedAnchor =
			anchor.blockText.length > anchorBudget
				? `${anchor.blockText.slice(0, anchorBudget)}…`
				: anchor.blockText;
		const prefill: LogMistakePrefill & {
			sourceMessageId: string;
			threadId?: string;
		} = {
			chatId: store.chatId,
			sourceKind: "manual",
			sourceMessageId,
			...(threadId ? { threadId } : {}),
			problemStatement: `${clippedAnchor}\n\n${provenance}`,
			whyHappened: parts.join("\n\n"),
		};
		requestOpenLogMistake(prefill);
	};

	return (
		<SvgEscalationContext.Provider value={null}>
			<section
				ref={sectionRef}
				data-testid="side-chat-window"
				data-side-window={view.renderKey}
				aria-label="Side question"
				className="group/sidechat flex flex-col gap-4 overflow-hidden rounded-xl border border-(--lh-border-subtle) border-l-2 border-l-primary/60 bg-card/90 px-5 py-4 text-card-foreground"
			>
				<header className="flex min-h-9 items-center">
					{view.thread ? (
						<button
							type="button"
							data-side-toggle=""
							data-testid="side-chat-toggle"
							aria-expanded
							aria-label="Collapse side question"
							onClick={(e) => {
								blurAfterPointerClick(e);
								store.setOpen(view.key, false);
							}}
							className="flex min-w-0 flex-1 items-center gap-2 text-left"
						>
							<ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" />
							<SideHeaderTitle excerpt={excerpt} />
						</button>
					) : (
						<div className="flex min-w-0 flex-1 items-center gap-2">
							<SideHeaderTitle excerpt={excerpt} />
						</div>
					)}
					<div
						className={
							confirming
								? "flex shrink-0 items-center gap-1"
								: "flex shrink-0 items-center gap-1 opacity-60 transition-opacity focus-within:opacity-100 sm:opacity-0 sm:group-hover/sidechat:opacity-100"
						}
					>
						{confirming ? (
							<>
								<span className="font-ui text-xs text-muted-foreground">
									Delete this side question?
								</span>
								<Button
									size="xs"
									variant="destructive"
									data-testid="side-chat-delete-confirm"
									onClick={() => {
										setConfirming(false);
										void store.remove(view.key);
									}}
								>
									Delete
								</Button>
								<Button
									size="xs"
									variant="ghost"
									onClick={() => setConfirming(false)}
								>
									Cancel
								</Button>
							</>
						) : (
							<>
								{messages.length > 0 && (
									<Button
										size="icon-xs"
										variant="ghost"
										data-testid="side-chat-jump"
										aria-label="Jump to follow-up question"
										title="Ask a follow-up"
										onClick={(e) => {
											blurAfterPointerClick(e);
											const input = composerRef.current;
											if (!input) return;
											input.scrollIntoView({
												block: "center",
												behavior: "smooth",
											});
											input.focus({ preventScroll: true });
										}}
									>
										<MessageCircleReplyIcon />
									</Button>
								)}
								{view.thread && (
									<Button
										size="icon-xs"
										variant="ghost"
										data-testid="side-chat-delete"
										aria-label="Delete side question"
										onClick={(e) => {
											blurAfterPointerClick(e);
											setConfirming(true);
										}}
									>
										<Trash2Icon />
									</Button>
								)}
								{!view.thread && (
									<Button
										size="icon-xs"
										variant="ghost"
										data-testid="side-chat-close"
										aria-label="Discard side question"
										onClick={(e) => {
											blurAfterPointerClick(e);
											store.setOpen(view.key, false);
										}}
									>
										<XIcon />
									</Button>
								)}
							</>
						)}
					</div>
				</header>

				{(messages.length > 0 ||
					view.answering ||
					view.error ||
					actionError) && (
					<div className="flex flex-col gap-4">
						{messages.map((m, i) => {
							if (m.role === "user") {
								return <SideQuestionRow key={m.id} message={m} />;
							}
							const isReplacing =
								view.answering && view.streamTargetMsgId === m.id;
							const prevUser =
								i > 0 && messages[i - 1]?.role === "user"
									? messages[i - 1]?.content
									: undefined;
							return (
								<SideAnswer
									key={m.id}
									message={m}
									isReplacing={isReplacing}
									streamText={isReplacing ? view.streamText : undefined}
									streamTier={isReplacing ? view.streamTier : undefined}
									busy={busy}
									clipped={clippedMsgId === m.id}
									onRetryStrong={() => {
										void store.retryStrong(view.key, m.id);
									}}
									onLogMistake={() => handleLogMistake(m, prevUser)}
									onClipToNotes={() => {
										void handleClipToNotes(m, prevUser);
									}}
								/>
							);
						})}

						{view.answering &&
							!view.streamTargetMsgId &&
							(view.streamText ? (
								<div
									data-testid="side-chat-streaming"
									className="flex flex-col gap-2.5"
								>
									<TierPill tier={view.streamTier} />
									<div className="lh-prose min-w-0">
										<MessageResponse isAnimating>
											{view.streamText}
										</MessageResponse>
									</div>
								</div>
							) : (
								<span className="flex items-center gap-2 font-ui text-xs font-medium uppercase tracking-wide text-muted-foreground">
									<BrailleSpinner label="Answering" />
									<Shimmer duration={1}>ANSWERING…</Shimmer>
								</span>
							))}

						{(view.error || actionError) && (
							<p
								role="alert"
								data-testid="side-chat-error"
								className="text-sm text-destructive"
							>
								{view.error ?? actionError}
							</p>
						)}
					</div>
				)}

				<SideComposer
					view={view}
					store={store}
					hasMessages={messages.length > 0}
					inputRef={composerRef}
					onCollapse={
						view.thread
							? () => {
									store.setOpen(view.key, false);
									window.requestAnimationFrame(() => {
										document
											.querySelector(
												`[data-side-window="${CSS.escape(view.renderKey)}"]`,
											)
											?.scrollIntoView({ block: "nearest" });
									});
								}
							: undefined
					}
				/>
			</section>
		</SvgEscalationContext.Provider>
	);
}

function SideHeaderTitle({ excerpt }: { excerpt: string }) {
	return (
		<span className="min-w-0 truncate font-prose text-sm italic leading-snug text-muted-foreground">
			“{excerpt}”
		</span>
	);
}

function SideQuestionRow({ message }: { message: SideChatMessage }) {
	return (
		<div data-testid="side-chat-question" className="w-full">
			{(message.quotes ?? []).map((q, i) => (
				<blockquote
					key={i}
					className="lh-prose mb-1.5 line-clamp-4 whitespace-pre-wrap text-sm italic leading-relaxed text-muted-foreground"
				>
					“{q}”
				</blockquote>
			))}
			<div className="whitespace-pre-wrap font-ui text-sm font-medium leading-relaxed text-foreground">
				{message.content}
			</div>
		</div>
	);
}

function SideAnswer({
	message,
	isReplacing,
	streamText,
	streamTier,
	busy,
	clipped,
	onRetryStrong,
	onLogMistake,
	onClipToNotes,
}: {
	message: SideChatMessage;
	isReplacing: boolean;
	streamText?: string;
	streamTier?: SideChatTier;
	busy: boolean;
	clipped: boolean;
	onRetryStrong: () => void;
	onLogMistake: () => void;
	onClipToNotes: () => void;
}) {
	const displayTier = isReplacing ? (streamTier ?? "strong") : message.tier;
	const displayText = isReplacing ? (streamText ?? "") : message.content;

	return (
		<div
			data-testid="side-chat-answer"
			className="flex min-w-0 flex-col gap-2"
		>
			<TierPill tier={displayTier} />

			{isReplacing && !displayText ? (
				<span className="flex items-center gap-2 font-ui text-xs font-medium uppercase tracking-wide text-muted-foreground">
					<BrailleSpinner label="Retrying with Strong" />
					<Shimmer duration={1}>RETRYING…</Shimmer>
				</span>
			) : (
				displayText && (
					<div className="lh-prose min-w-0">
						<MessageResponse isAnimating={isReplacing}>
							{displayText}
						</MessageResponse>
					</div>
				)
			)}

			{!isReplacing && (
				<div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1">
					<button
						type="button"
						data-testid="side-chat-log-mistake"
						onClick={(e) => {
							blurAfterPointerClick(e);
							onLogMistake();
						}}
						className="inline-flex items-center gap-1 py-1 font-ui text-xs text-muted-foreground transition-colors hover:text-foreground"
					>
						<CircleXIcon className="size-3" />
						Log as Mistake
					</button>
					<button
						type="button"
						data-testid="side-chat-clip-notes"
						onClick={(e) => {
							blurAfterPointerClick(e);
							onClipToNotes();
						}}
						className={cn(
							"inline-flex items-center gap-1 py-1 font-ui text-xs transition-colors",
							clipped
								? "text-success"
								: "text-muted-foreground hover:text-foreground",
						)}
					>
						{clipped ? (
							<>
								<CheckIcon className="size-3" />
								Clipped
							</>
						) : (
							<>
								<StickyNoteIcon className="size-3" />
								Clip to Notes
							</>
						)}
					</button>
					{message.tier === "cheap" && (
						<button
							type="button"
							data-testid="side-chat-retry-strong"
							disabled={busy}
							onClick={(e) => {
								blurAfterPointerClick(e);
								onRetryStrong();
							}}
							className="inline-flex items-center gap-1 py-1 font-ui text-xs text-muted-foreground transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
						>
							<SparklesIcon className="size-3" />
							Retry with Strong
						</button>
					)}
				</div>
			)}
		</div>
	);
}

function SideComposer({
	view,
	store,
	hasMessages,
	inputRef,
	onCollapse,
}: {
	view: SideWindowView;
	store: SideChatStore;
	hasMessages: boolean;
	inputRef: React.RefObject<HTMLTextAreaElement | null>;
	onCollapse?: () => void;
}) {
	const [text, setText] = useState(
		() => store.composerText.get(view.key) ?? "",
	);

	// Take focus once when a NEW window mounts (never steals focus on reopen).
	useEffect(() => {
		if (store.consumeFocus(view.key) || store.consumeFocus(view.renderKey)) {
			inputRef.current?.focus({ preventScroll: true });
		}
	}, [store, view.key, view.renderKey, inputRef]);

	const busy = view.answering || view.sending;
	const canSend = !busy && text.trim().length > 0;

	const send = async () => {
		if (!canSend) return;
		const sent = text;
		setText("");
		const accepted = await store.ask(view.key, { tier: "cheap" });
		if (!accepted) {
			const fallback = store.composerText.get(view.key) ?? sent;
			setText((curr) => (curr.length === 0 ? fallback : curr));
		}
	};

	const onKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
		if (e.key === "Tab" || e.key === "Escape" || e.key === "Enter") {
			e.stopPropagation();
		}
		if (e.key === "Escape") {
			e.preventDefault();
			inputRef.current?.blur();
			return;
		}
		if (e.key === "Enter" && (e.metaKey || e.ctrlKey || !e.shiftKey)) {
			e.preventDefault();
			void send();
		}
	};

	return (
		<div>
			{view.quotes.length > 0 && (
				<div className="mb-2 flex flex-col gap-1" data-testid="side-chat-quotes">
					{view.quotes.map((q, i) => (
						<div key={i} className="flex items-start gap-2 px-1 py-0.5">
							<span className="lh-prose line-clamp-2 min-w-0 flex-1 text-sm italic text-muted-foreground">
								“{q}”
							</span>
							<button
								type="button"
								aria-label="Remove quote"
								onClick={() => store.removeQuote(view.key, i)}
								className="mt-0.5 shrink-0 rounded text-muted-foreground hover:text-foreground"
							>
								<XIcon className="size-3.5" />
							</button>
						</div>
					))}
				</div>
			)}
			<div className="flex items-center gap-1">
				{onCollapse && (
					<Button
						size="icon-xs"
						variant="ghost"
						data-testid="side-chat-collapse-bottom"
						aria-label="Collapse side question"
						title="Collapse"
						onClick={(e) => {
							blurAfterPointerClick(e);
							onCollapse();
						}}
					>
						<ChevronUpIcon />
					</Button>
				)}
				<form
					className="flex min-w-0 flex-1 items-end gap-1.5 rounded-xl border border-(--lh-border-subtle) bg-background p-1 transition-colors focus-within:border-border"
					onSubmit={(e) => {
						e.preventDefault();
						void send();
					}}
				>
					<textarea
						ref={inputRef}
						data-testid="side-chat-input"
						rows={1}
						value={text}
						onChange={(e) => {
							setText(e.target.value);
							store.composerText.set(view.key, e.target.value);
						}}
						onKeyDown={onKeyDown}
						placeholder={
							hasMessages ? "Ask a follow-up…" : "Ask about this paragraph…"
						}
						className="field-sizing-content lh-input max-h-40 min-h-8 flex-1 resize-none bg-transparent px-2 py-1.5 font-ui text-sm outline-none placeholder:text-muted-foreground"
					/>
					{view.answering ? (
						<button
							type="button"
							data-testid="side-chat-stop"
							aria-label="Stop answer"
							onClick={() => store.stop(view.key)}
							className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground transition-colors hover:bg-accent"
						>
							<SquareIcon className="size-3.5" />
						</button>
					) : (
						<button
							type="submit"
							data-testid="side-chat-send"
							aria-label="Send side question"
							disabled={!canSend}
							className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-40"
						>
							<CornerDownLeftIcon className="size-4" />
						</button>
					)}
				</form>
			</div>
		</div>
	);
}
