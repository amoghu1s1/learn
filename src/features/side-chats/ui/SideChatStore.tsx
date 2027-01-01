"use client";

/**
 * SIDE QUESTIONS — the browser state (inline per-element side threads).
 *
 * Ported from Twig's `components/side-chat-state.tsx` and backed by Learn's
 * SQLite side-chat API:
 * - GET    /api/chats/:chatId/side-chats
 * - POST   /api/chats/:chatId/side-chats
 * - POST   /api/chats/:chatId/side-chats/:threadId/messages (SSE, Fast default)
 * - POST   /api/chats/:chatId/side-chats/:threadId/messages/:msgId/retry-strong
 * - DELETE /api/chats/:chatId/side-chats/:threadId
 *
 * One small external store per chat view, read per BLOCK through
 * `useSyncExternalStore`: a streaming answer or keystroke re-renders the
 * windows of ITS block only, never the transcript's other block wrappers
 * and never subscribes to `useChatMessages()`.
 */

import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useSyncExternalStore,
	type ReactNode,
} from "react";
import { textPartMessageId, type LhViewMessage } from "@/src/core";
import type { SideChatAnchor, SideChatThread, SideChatTier } from "../contract.ts";
import {
	consumePendingSideChatRequest,
	OPEN_SIDE_CHAT_EVENT,
	type OpenSideChatDetail,
} from "./side-chat-events.ts";

/** One prose block: `${partId}#${blockIndex}` — the windows stack after it. */
export function sideBlockKey(partId: string, blockIndex: number): string {
	return `${partId}#${blockIndex}`;
}

/** Live streaming state for one thread. */
export interface SideAnswerStream {
	text: string;
	tier: SideChatTier;
	/** Set when replacing an existing assistant message via Retry with Strong. */
	targetMsgId?: string;
}

/** Everything one window renders. Object identity is stable while nothing it shows changes. */
export interface SideWindowView {
	/** The thread id, or the draft id of a never-asked window. */
	key: string;
	/** Stable across draft -> saved thread (the React key). */
	renderKey: string;
	/** The block this window follows. */
	blockKey: string;
	anchor: SideChatAnchor;
	/** The saved thread — absent for a draft window (never asked). */
	thread?: SideChatThread;
	open: boolean;
	/** Quotes waiting to ride the next question. */
	quotes: readonly string[];
	/** An answer is currently streaming from the server. */
	answering: boolean;
	/** The live answer text so far. */
	streamText: string;
	/** Tier of the currently streaming answer. */
	streamTier: SideChatTier;
	/** Assistant message id being replaced by Retry with Strong, if any. */
	streamTargetMsgId?: string;
	/** A POST is in flight and its thread/stream has not settled yet. */
	sending: boolean;
	/** A request-level refusal/failure to show in the window. */
	error: string | null;
}

export interface SideCanonical {
	threads: readonly SideChatThread[];
	/** draftId -> anchor, in opening order. */
	drafts: ReadonlyMap<string, SideChatAnchor>;
	/** threadId -> open/collapsed (client-only; drafts are always open). */
	openState: ReadonlyMap<string, boolean>;
	/** window key -> quotes for the next question. */
	quotes: ReadonlyMap<string, readonly string[]>;
	/** threadId -> live stream state. */
	answering: ReadonlyMap<string, SideAnswerStream>;
	/** window keys with a POST in flight. */
	sending: ReadonlySet<string>;
	errors: ReadonlyMap<string, string>;
	/** threadId -> the draft id it was born from (its render key). */
	aliases: ReadonlyMap<string, string>;
}

export function emptySideCanonical(): SideCanonical {
	return {
		threads: [],
		drafts: new Map(),
		openState: new Map(),
		quotes: new Map(),
		answering: new Map(),
		sending: new Set(),
		errors: new Map(),
		aliases: new Map(),
	};
}

const EMPTY_QUOTES: readonly string[] = [];
const EMPTY_WINDOWS: readonly SideWindowView[] = [];

function sameView(a: SideWindowView, b: SideWindowView): boolean {
	return (
		a.renderKey === b.renderKey &&
		a.anchor === b.anchor &&
		a.thread === b.thread &&
		a.open === b.open &&
		a.quotes === b.quotes &&
		a.answering === b.answering &&
		a.streamText === b.streamText &&
		a.streamTier === b.streamTier &&
		a.streamTargetMsgId === b.streamTargetMsgId &&
		a.sending === b.sending &&
		a.error === b.error
	);
}

/**
 * Derive every block's window stack — saved threads in creation order, then
 * drafts in opening order — reusing every unchanged view object and stack array.
 */
export function deriveSideWindows(
	c: SideCanonical,
	prev: ReadonlyMap<string, readonly SideWindowView[]>,
): Map<string, readonly SideWindowView[]> {
	const prevViews = new Map<string, SideWindowView>();
	for (const stack of prev.values()) {
		for (const v of stack) prevViews.set(v.key, v);
	}
	const stacks = new Map<string, SideWindowView[]>();
	const put = (view: SideWindowView) => {
		const old = prevViews.get(view.key);
		const kept = old && sameView(old, view) ? old : view;
		const stack = stacks.get(view.blockKey);
		if (stack) stack.push(kept);
		else stacks.set(view.blockKey, [kept]);
	};

	for (const thread of c.threads) {
		const live = c.answering.get(thread.id);
		put({
			key: thread.id,
			renderKey: c.aliases.get(thread.id) ?? thread.id,
			blockKey: sideBlockKey(thread.anchor.partId, thread.anchor.blockIndex),
			anchor: thread.anchor,
			thread,
			open: c.openState.get(thread.id) ?? false,
			quotes: c.quotes.get(thread.id) ?? EMPTY_QUOTES,
			answering: live !== undefined,
			streamText: live?.text ?? "",
			streamTier: live?.tier ?? "cheap",
			streamTargetMsgId: live?.targetMsgId,
			sending: c.sending.has(thread.id),
			error: c.errors.get(thread.id) ?? null,
		});
	}

	for (const [key, anchor] of c.drafts) {
		put({
			key,
			renderKey: key,
			blockKey: sideBlockKey(anchor.partId, anchor.blockIndex),
			anchor,
			open: true,
			quotes: c.quotes.get(key) ?? EMPTY_QUOTES,
			answering: false,
			streamText: "",
			streamTier: "cheap",
			sending: c.sending.has(key),
			error: c.errors.get(key) ?? null,
		});
	}

	const next = new Map<string, readonly SideWindowView[]>();
	for (const [blockKey, stack] of stacks) {
		const old = prev.get(blockKey);
		next.set(
			blockKey,
			old && old.length === stack.length && old.every((v, i) => v === stack[i]) ? old : stack,
		);
	}
	return next;
}

interface ParsedSseEvent {
	event: string;
	data: string;
}

async function consumeSseStream(
	response: Response,
	onEvent: (event: ParsedSseEvent) => void,
): Promise<void> {
	if (!response.body) {
		throw new Error("Side-chat stream did not return a response body.");
	}
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";

	const flushFrames = () => {
		let sep = buffer.indexOf("\n\n");
		while (sep !== -1) {
			const rawFrame = buffer.slice(0, sep);
			buffer = buffer.slice(sep + 2);
			let event = "message";
			const dataLines: string[] = [];
			for (const line of rawFrame.split("\n")) {
				if (line.startsWith("event:")) {
					event = line.slice(6).trim();
				} else if (line.startsWith("data:")) {
					dataLines.push(line.slice(5).trimStart());
				}
			}
			if (dataLines.length > 0) {
				onEvent({ event, data: dataLines.join("\n") });
			}
			sep = buffer.indexOf("\n\n");
		}
	};

	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		buffer += decoder.decode(value, { stream: true });
		flushFrames();
	}
	buffer += decoder.decode();
	flushFrames();
}

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
	try {
		const body = (await res.json()) as { error?: unknown };
		if (typeof body?.error === "string" && body.error.trim()) return body.error;
	} catch {
		// Fall through to default message.
	}
	return fallback;
}

let draftSeq = 0;

export class SideChatStore {
	private canonical: SideCanonical = emptySideCanonical();
	private windows = new Map<string, readonly SideWindowView[]>();
	private listeners = new Set<() => void>();
	/** Active AbortControllers by threadId so Stop cancels the SSE stream. */
	private aborts = new Map<string, AbortController>();
	/** Composer drafts by window key (never store state — keystrokes stay local). */
	readonly composerText = new Map<string, string>();
	/** Rendered prose blocks, for event/selection anchor lookup. */
	readonly blocks = new Map<string, SideChatAnchor>();
	/** Windows whose composer should take focus once, when it mounts. */
	private pendingFocus = new Set<string>();
	/** Windows that should scroll into view once, when opened from an external event. */
	private pendingScroll = new Set<string>();

	constructor(readonly chatId: string) {}

	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	/** One block's window stack (a stable empty array when there is none). */
	windowsAt = (blockKey: string): readonly SideWindowView[] =>
		this.windows.get(blockKey) ?? EMPTY_WINDOWS;

	/** Snapshot of saved side threads. */
	threadsSnapshot(): readonly SideChatThread[] {
		return this.canonical.threads;
	}

	/** Render key (stable across draft -> saved promotion) for a thread id. */
	renderKeyFor(threadId: string): string {
		return this.canonical.aliases.get(threadId) ?? threadId;
	}

	private set(patch: Partial<SideCanonical>): void {
		this.canonical = { ...this.canonical, ...patch };
		this.windows = deriveSideWindows(this.canonical, this.windows);
		for (const listener of [...this.listeners]) listener();
	}

	private base(): string {
		return `/api/chats/${encodeURIComponent(this.chatId)}/side-chats`;
	}

	private threadFor(key: string): SideChatThread | undefined {
		return this.canonical.threads.find((t) => t.id === key);
	}

	private upsertThread(thread: SideChatThread): void {
		const others = this.canonical.threads.filter((t) => t.id !== thread.id);
		const threads = [...others, thread].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
		this.set({ threads });
	}

	private setError(key: string, error: string | null): void {
		if (error === null && !this.canonical.errors.has(key)) return;
		const errors = new Map(this.canonical.errors);
		if (error === null) errors.delete(key);
		else errors.set(key, error);
		this.set({ errors });
	}

	private setSending(key: string, value: boolean): void {
		const has = this.canonical.sending.has(key);
		if (has === value) return;
		const sending = new Set(this.canonical.sending);
		if (value) sending.add(key);
		else sending.delete(key);
		this.set({ sending });
	}

	private setAnswering(threadId: string, value: SideAnswerStream | null): void {
		const answering = new Map(this.canonical.answering);
		if (value === null) answering.delete(threadId);
		else answering.set(threadId, value);
		this.set({ answering });
	}

	/** One-shot: true exactly once after a NEW window was opened. */
	consumeFocus(key: string): boolean {
		return this.pendingFocus.delete(key);
	}

	/** One-shot: true exactly once after an external event opened this window. */
	consumeScroll(key: string): boolean {
		return this.pendingScroll.delete(key);
	}

	/** Adopt the server list on mount or after mutations. */
	async refresh(): Promise<void> {
		if (!this.chatId) return;
		let body: { threads?: SideChatThread[] };
		try {
			const res = await fetch(this.base(), { cache: "no-store" });
			if (!res.ok) return;
			body = (await res.json()) as { threads?: SideChatThread[] };
		} catch {
			return;
		}
		const threads = Array.isArray(body.threads)
			? [...body.threads].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
			: [];
		this.set({ threads });
	}

	/**
	 * Open a NEW draft window after the anchor's block (every Ask is its own
	 * window), optionally with a quote attached and an initial composer draft.
	 */
	openAt(
		anchor: SideChatAnchor,
		quote?: string,
		opts?: { initialQuestion?: string; scroll?: boolean },
	): string {
		const key = `draft_${Date.now().toString(36)}_${(draftSeq++).toString(36)}`;
		const drafts = new Map(this.canonical.drafts);
		drafts.set(key, anchor);
		const patch: Partial<SideCanonical> = { drafts };
		const trimmedQuote = quote?.trim();
		if (trimmedQuote) {
			const quotes = new Map(this.canonical.quotes);
			quotes.set(key, [trimmedQuote]);
			patch.quotes = quotes;
		}
		if (opts?.initialQuestion?.trim()) {
			this.composerText.set(key, opts.initialQuestion.trim());
		}
		this.pendingFocus.add(key);
		if (opts?.scroll) this.pendingScroll.add(key);
		this.set(patch);
		return key;
	}

	/** Resolve the best matching registered block for an external OpenSideChat event. */
	resolveBlockForEvent(detail: OpenSideChatDetail): SideChatAnchor | null {
		if (detail.partId) {
			const exact = this.blocks.get(sideBlockKey(detail.partId, detail.blockIndex ?? 0));
			if (exact) return exact;
		}
		const snippet = detail.blockText.trim().slice(0, 48).toLowerCase();
		const candidates = [...this.blocks.values()];
		if (detail.messageId) {
			const byMsg = candidates.filter((b) => b.messageId === detail.messageId);
			if (snippet) {
				const matched = byMsg.find((b) => b.blockText.toLowerCase().includes(snippet));
				if (matched) return matched;
			}
			if (byMsg[0]) return byMsg[0];
		}
		if (snippet) {
			const matched = [...candidates].reverse().find((b) => b.blockText.toLowerCase().includes(snippet));
			if (matched) return matched;
		}
		return candidates.at(-1) ?? null;
	}

	/** Open an inline side-chat card from `OPEN_SIDE_CHAT_EVENT` (selection or Sentence Reader). */
	openFromEvent(detail: OpenSideChatDetail): string | null {
		if (detail.chatId && detail.chatId !== this.chatId) return null;
		const anchor = this.resolveBlockForEvent(detail);
		if (!anchor) return null;
		return this.openAt(anchor, detail.blockText, {
			initialQuestion: detail.initialQuestion,
			scroll: true,
		});
	}

	removeQuote(key: string, index: number): void {
		const current = this.canonical.quotes.get(key) ?? EMPTY_QUOTES;
		const quotes = new Map(this.canonical.quotes);
		quotes.set(
			key,
			current.filter((_, i) => i !== index),
		);
		this.set({ quotes });
	}

	private discardDraft(key: string): void {
		const drafts = new Map(this.canonical.drafts);
		drafts.delete(key);
		const quotes = new Map(this.canonical.quotes);
		quotes.delete(key);
		const errors = new Map(this.canonical.errors);
		errors.delete(key);
		this.composerText.delete(key);
		this.pendingFocus.delete(key);
		this.pendingScroll.delete(key);
		this.set({ drafts, quotes, errors });
	}

	setOpen(key: string, open: boolean): void {
		const thread = this.threadFor(key);
		if (!thread) {
			if (!open && this.canonical.drafts.has(key)) this.discardDraft(key);
			return;
		}
		const openState = new Map(this.canonical.openState);
		openState.set(thread.id, open);
		this.set({ openState });
	}

	async remove(key: string): Promise<void> {
		const thread = this.threadFor(key);
		if (!thread) {
			this.discardDraft(key);
			return;
		}
		this.stop(thread.id);
		const quotes = new Map(this.canonical.quotes);
		quotes.delete(thread.id);
		const openState = new Map(this.canonical.openState);
		openState.delete(thread.id);
		const errors = new Map(this.canonical.errors);
		errors.delete(thread.id);
		this.composerText.delete(thread.id);
		this.set({
			threads: this.canonical.threads.filter((t) => t.id !== thread.id),
			quotes,
			openState,
			errors,
		});
		try {
			await fetch(`${this.base()}/${encodeURIComponent(thread.id)}`, { method: "DELETE" });
		} finally {
			void this.refresh();
		}
	}

	stop(key: string): void {
		const controller = this.aborts.get(key);
		if (controller) {
			controller.abort();
			this.aborts.delete(key);
		}
	}

	/** Promote a draft window to a saved thread keeping its render key stable. */
	private promoteDraft(draftKey: string, thread: SideChatThread): void {
		const drafts = new Map(this.canonical.drafts);
		drafts.delete(draftKey);
		const aliases = new Map(this.canonical.aliases);
		aliases.set(thread.id, draftKey);
		const openState = new Map(this.canonical.openState);
		openState.set(thread.id, true);
		const sending = new Set(this.canonical.sending);
		sending.delete(draftKey);
		const errors = new Map(this.canonical.errors);
		errors.delete(draftKey);
		const others = this.canonical.threads.filter((t) => t.id !== thread.id);
		const threads = [...others, thread].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
		this.set({ drafts, aliases, openState, sending, errors, threads });
	}

	/**
	 * Send the composer's question (Fast `tier: "cheap"` default).
	 * If `key` is a draft window, creates the thread first and keeps its render
	 * key so the window never remounts.
	 */
	async ask(key: string, opts: { tier?: SideChatTier } = {}): Promise<boolean> {
		const tier = opts.tier ?? "cheap";
		if (this.canonical.sending.has(key)) return false;

		let thread = this.threadFor(key);
		const anchor = thread?.anchor ?? this.canonical.drafts.get(key);
		if (!anchor) return false;
		if (thread && this.canonical.answering.has(thread.id)) return false;

		const content = (this.composerText.get(key) ?? "").trim();
		const quotes = [...(this.canonical.quotes.get(key) ?? EMPTY_QUOTES)];
		if (!content) return false;

		this.setSending(key, true);
		this.setError(key, null);

		// Create the SQLite thread if this is a draft window.
		let activeKey = key;
		if (!thread) {
			try {
				const createRes = await fetch(this.base(), {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ anchor }),
				});
				if (!createRes.ok) {
					const message = await readErrorMessage(
						createRes,
						`Could not create side question (${createRes.status}).`,
					);
					this.setSending(key, false);
					this.setError(key, message);
					return false;
				}
				const data = (await createRes.json()) as { thread?: SideChatThread };
				if (!data.thread) {
					this.setSending(key, false);
					this.setError(key, "Server did not return a side-chat thread.");
					return false;
				}
				thread = data.thread;
				activeKey = thread.id;
				this.promoteDraft(key, thread);
				this.setSending(activeKey, true);
			} catch {
				this.setSending(key, false);
				this.setError(key, "Could not reach the server.");
				return false;
			}
		}

		// Clear composer draft & pending quotes right as we send the message.
		this.composerText.delete(key);
		this.composerText.delete(activeKey);
		const clearedQuotes = new Map(this.canonical.quotes);
		clearedQuotes.delete(key);
		clearedQuotes.delete(activeKey);
		this.set({ quotes: clearedQuotes });

		this.stop(activeKey);
		const controller = new AbortController();
		this.aborts.set(activeKey, controller);
		this.setAnswering(activeKey, { text: "", tier });

		// Delivery tracking: the `user` SSE event acks that the server already
		// persisted this message; `done` acks a persisted assistant reply.
		// An SSE error with no persisted reply restores the draft so the
		// learner can retry; an abort AFTER the ack must not (resending
		// would duplicate the persisted user turn).
		let sawUserAck = false;
		let sawAssistantReply = false;
		let sawSseError = false;

		try {
			const res = await fetch(
				`${this.base()}/${encodeURIComponent(thread.id)}/messages`,
				{
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ content, quotes, tier }),
					signal: controller.signal,
				},
			);
			if (!res.ok) {
				const message = await readErrorMessage(
					res,
					`The side question failed (${res.status}).`,
				);
				this.setAnswering(activeKey, null);
				this.setSending(activeKey, false);
				this.setError(activeKey, message);
				this.composerText.set(activeKey, content);
				return false;
			}

			await consumeSseStream(res, ({ event, data }) => {
				let payload: Record<string, unknown>;
				try {
					payload = JSON.parse(data) as Record<string, unknown>;
				} catch {
					return;
				}
				if (event === "user" && payload.message) {
					sawUserAck = true;
					const userMsg = payload.message as SideChatThread["messages"][number];
					const curr = this.threadFor(activeKey);
					if (curr) {
						this.upsertThread({
							...curr,
							messages: [...curr.messages.filter((m) => m.id !== userMsg.id), userMsg],
						});
					}
					this.setSending(activeKey, false);
				} else if (event === "delta" && typeof payload.text === "string") {
					this.setAnswering(activeKey, { text: payload.text, tier });
				} else if (event === "done" && payload.thread) {
					sawAssistantReply = true;
					const updated = payload.thread as SideChatThread;
					this.setAnswering(activeKey, null);
					this.setSending(activeKey, false);
					this.upsertThread(updated);
				} else if (event === "error") {
					sawSseError = true;
					this.setAnswering(activeKey, null);
					this.setSending(activeKey, false);
					this.setError(
						activeKey,
						typeof payload.error === "string"
							? payload.error
							: "The side-chat reply failed.",
					);
					// No persisted assistant reply arrived: give the learner
					// their question back instead of an orphaned user turn.
					// (A `done` reply, by contrast, is already on the server.)
					if (!sawAssistantReply) {
						this.composerText.set(activeKey, content);
						if (key !== activeKey) this.composerText.set(key, content);
					}
				}
			});
			// An SSE error consumed cleanly still reports failure so the
			// mounted composer restores its local text from the draft above.
			return !sawSseError || sawAssistantReply;
		} catch (err) {
			const aborted = (err as { name?: string })?.name === "AbortError";
			if (!aborted) {
				this.setError(
					activeKey,
					err instanceof Error ? err.message : "Could not reach the server.",
				);
				this.composerText.set(activeKey, content);
				if (key !== activeKey) this.composerText.set(key, content);
				return false;
			}
			// Stop/abort: if the user message was already persisted & acked
			// (or a reply landed), never restore the draft — resending
			// would duplicate the turn. Returning true also stops the
			// composer's local fallback-restore from resurrecting it.
			if (sawUserAck || sawAssistantReply) return true;
			this.composerText.set(activeKey, content);
			if (key !== activeKey) this.composerText.set(key, content);
			return false;
		} finally {
			if (this.aborts.get(activeKey) === controller) this.aborts.delete(activeKey);
			this.setAnswering(activeKey, null);
			this.setSending(activeKey, false);
			void this.refresh();
		}
	}

	/** 1-click "Retry with Strong" replacing an assistant message in place. */
	async retryStrong(key: string, msgId: string): Promise<boolean> {
		const thread = this.threadFor(key);
		if (!thread) return false;
		if (this.canonical.sending.has(key) || this.canonical.answering.has(thread.id)) {
			return false;
		}

		this.stop(thread.id);
		const controller = new AbortController();
		this.aborts.set(thread.id, controller);
		this.setError(thread.id, null);
		this.setSending(thread.id, true);
		this.setAnswering(thread.id, { text: "", tier: "strong", targetMsgId: msgId });

		try {
			const res = await fetch(
				`${this.base()}/${encodeURIComponent(thread.id)}/messages/${encodeURIComponent(msgId)}/retry-strong`,
				{ method: "POST", signal: controller.signal },
			);
			if (!res.ok) {
				const message = await readErrorMessage(
					res,
					`Retry with Strong failed (${res.status}).`,
				);
				this.setError(thread.id, message);
				return false;
			}

			await consumeSseStream(res, ({ event, data }) => {
				let payload: Record<string, unknown>;
				try {
					payload = JSON.parse(data) as Record<string, unknown>;
				} catch {
					return;
				}
				if (event === "delta" && typeof payload.text === "string") {
					this.setAnswering(thread.id, {
						text: payload.text,
						tier: "strong",
						targetMsgId: msgId,
					});
				} else if (event === "done" && payload.thread) {
					this.setAnswering(thread.id, null);
					this.setSending(thread.id, false);
					this.upsertThread(payload.thread as SideChatThread);
				} else if (event === "error") {
					this.setAnswering(thread.id, null);
					this.setSending(thread.id, false);
					this.setError(
						thread.id,
						typeof payload.error === "string"
							? payload.error
							: "Retry with Strong failed.",
					);
				}
			});
			return true;
		} catch (err) {
			if ((err as { name?: string })?.name !== "AbortError") {
				this.setError(
					thread.id,
					err instanceof Error ? err.message : "Could not reach the server.",
				);
			}
			return false;
		} finally {
			if (this.aborts.get(thread.id) === controller) this.aborts.delete(thread.id);
			this.setAnswering(thread.id, null);
			this.setSending(thread.id, false);
			void this.refresh();
		}
	}

	/** Abort any live streams when the store is torn down (e.g. switching chats). */
	dispose(): void {
		for (const controller of this.aborts.values()) controller.abort();
		this.aborts.clear();
	}
}

interface SideChatContextValue {
	store: SideChatStore;
}

const SideChatContext = createContext<SideChatContextValue | null>(null);

/**
 * One provider per chat view around the session area.
 * Refetches on mount and listens to `OPEN_SIDE_CHAT_EVENT` so text-selection
 * `"Ask in Side Chat"` and Sentence Reader's `a` shortcut open the inline
 * side-chat card directly on the matching block.
 */
export function SideChatProvider({
	store,
	children,
}: {
	store: SideChatStore;
	children: ReactNode;
}) {
	useEffect(() => {
		void store.refresh();
		const pending = consumePendingSideChatRequest(store.chatId);
		if (pending) {
			window.requestAnimationFrame(() => {
				store.openFromEvent(pending);
			});
		}
		const onOpen = (event: Event) => {
			const detail = (event as CustomEvent<OpenSideChatDetail>).detail;
			if (!detail) return;
			if (detail.chatId && detail.chatId !== store.chatId) return;
			consumePendingSideChatRequest(store.chatId);
			store.openFromEvent(detail);
		};
		window.addEventListener(OPEN_SIDE_CHAT_EVENT, onOpen);
		return () => {
			window.removeEventListener(OPEN_SIDE_CHAT_EVENT, onOpen);
		};
	}, [store]);

	const value = useMemo(() => ({ store }), [store]);
	return <SideChatContext.Provider value={value}>{children}</SideChatContext.Provider>;
}

/** The store (null outside a provider — prose renders without side chats). */
export function useSideChatStore(): SideChatStore | null {
	return useContext(SideChatContext)?.store ?? null;
}

const NO_STORE_SUBSCRIBE = () => () => {};
const NO_WINDOWS = () => EMPTY_WINDOWS;

/** One block's window stack; re-renders only when that stack changes. */
export function useSideWindows(blockKey: string): readonly SideWindowView[] {
	const store = useSideChatStore();
	const getSnapshot = useCallback(
		() => store?.windowsAt(blockKey) ?? EMPTY_WINDOWS,
		[store, blockKey],
	);
	return useSyncExternalStore(
		store?.subscribe ?? NO_STORE_SUBSCRIBE,
		store ? getSnapshot : NO_WINDOWS,
		store ? getSnapshot : NO_WINDOWS,
	);
}

// ─── /btw (the composer's side-question action) ─────────────────────────────

/** `/btw <question>` in the composer: the question, or "" for a bare `/btw`. */
export function parseBtw(text: string): { question: string } | null {
	const match = /^\s*\/btw(?:\s+([\s\S]*))?$/.exec(text);
	return match ? { question: (match[1] ?? "").trim() } : null;
}

/**
 * The anchor for a composer-opened side question: the most recent SETTLED
 * teacher prose part (live `c_` ids are not in the record yet).
 */
export function composerSideAnchor(
	messages: readonly LhViewMessage[],
): SideChatAnchor | null {
	type TextPart = { id: string; text: string };
	for (const message of [...messages].reverse()) {
		if (message.role !== "assistant") continue;
		const parts = message.parts.filter(
			(p): p is typeof p & TextPart =>
				p.type === "text" &&
				typeof p.text === "string" &&
				p.text.trim() !== "" &&
				typeof p.id === "string" &&
				p.id !== "",
		);
		const part = parts.at(-1);
		if (!part) continue;
		const messageId = textPartMessageId(part.id);
		if (!messageId || messageId.startsWith("c_")) continue;
		return { messageId, partId: part.id, blockIndex: 0, blockText: part.text };
	}
	return null;
}
