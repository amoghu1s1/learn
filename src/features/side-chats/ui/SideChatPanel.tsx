"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "@/client/api";
import {
	CheckIcon,
	ChevronLeftIcon,
	CircleXIcon,
	Loader2Icon,
	MessageSquareIcon,
	PlusIcon,
	SendIcon,
	SparklesIcon,
	StickyNoteIcon,
	Trash2Icon,
} from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { requestOpenLogMistake } from "../../mistakes/ui/mistake-events.ts";
import type { SideChatAnchor, SideChatMessage, SideChatThread, SideChatTier } from "../contract.ts";
import {
	consumePendingSideChatRequest,
	OPEN_SIDE_CHAT_EVENT,
	type OpenSideChatDetail,
} from "./side-chat-events.ts";

export interface SideChatPanelProps {
	chatId?: string;
	focusRequestKey?: number;
}

interface ParsedSseEvent {
	event: string;
	data: string;
}

interface NotesSnapshot {
	text: string;
	revision: string | null;
}

interface ChatSummaryResponse {
	messages?: Array<{
		id?: string;
		role?: string;
		stopReason?: string;
		content?: Array<{ type?: string; text?: string; name?: string }>;
	}>;
}

function appendParagraph(note: string, addition: string): string {
	if (!note) return addition;
	if (/(?:\r\n|\n|\r(?!\n))[\t ]*(?:\r\n|\n|\r)$/.test(note)) return note + addition;
	const ending = /(\r\n|\n|\r)[\t ]*$/.exec(note)?.[1];
	return note + (ending ?? "\n\n") + addition;
}

async function clipToSessionNotes(chatId: string, entry: string): Promise<void> {
	const url = `/api/chats/${encodeURIComponent(chatId)}/notes`;
	for (let attempt = 0; attempt < 2; attempt++) {
		const snapshot = await apiFetch<NotesSnapshot>(url, { method: "GET", cache: "no-store" });
		const nextText = appendParagraph(snapshot.text ?? "", entry);
		const response = await fetch(url, {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ text: nextText, expected: snapshot.revision ?? null }),
		});
		if (response.status === 409 && attempt === 0) continue;
		if (!response.ok) {
			let msg = response.statusText || `HTTP ${response.status}`;
			try {
				const body = (await response.json()) as { error?: unknown };
				if (typeof body?.error === "string" && body.error) msg = body.error;
			} catch {
				// Keep fallback message.
			}
			throw new Error(msg);
		}
		return;
	}
}

async function resolveFallbackAnchor(
	chatId: string,
	blockText: string,
): Promise<SideChatAnchor | null> {
	const data = await apiFetch<ChatSummaryResponse>(`/api/chats/${encodeURIComponent(chatId)}`, {
		method: "GET",
		cache: "no-store",
	});
	const messages = Array.isArray(data?.messages) ? data.messages : [];
	for (let i = messages.length - 1; i >= 0; i--) {
		const msg = messages[i];
		if (!msg || msg.role !== "assistant" || !msg.id) continue;
		if (msg.stopReason === "pending" || msg.stopReason === "error" || msg.stopReason === "aborted") {
			continue;
		}
		const textBlock = msg.content?.find((b) => b.type === "text" && typeof b.text === "string" && b.text.trim());
		const fallbackText = blockText.trim() || textBlock?.text?.trim().slice(0, 200) || "Lesson passage";
		return {
			messageId: msg.id,
			partId: "",
			blockIndex: 0,
			blockText: fallbackText,
		};
	}
	return null;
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

function previewText(text: string, max = 140): string {
	const normalized = text.replace(/\s+/g, " ").trim();
	return normalized.length > max ? `${normalized.slice(0, max - 1)}…` : normalized;
}

function formatExchangeNote(anchorText: string, question: string | undefined, answer: string): string {
	const lines: string[] = ["### Side Chat Clarification"];
	if (anchorText.trim()) {
		lines.push(`> ${anchorText.trim().replace(/\n+/g, "\n> ")}`);
	}
	if (question?.trim()) {
		lines.push(`**Q:** ${question.trim()}`);
	}
	lines.push(`**A:** ${answer.trim()}`);
	return lines.join("\n\n");
}

function TierPill({ tier }: { tier: SideChatTier }) {
	const isStrong = tier === "strong";
	return (
		<span
			className={cn(
				"inline-flex items-center rounded-full border px-1.5 py-0.5 font-ui text-xs font-medium leading-none",
				isStrong
					? "border-primary/40 bg-primary/10 text-primary"
					: "border-border bg-muted text-muted-foreground",
			)}
		>
			{isStrong ? "Strong" : "Fast"}
		</span>
	);
}

/**
 * Unified Side Chat panel docked in RightPanelHost.
 * NEVER subscribes to `useChatMessages()`, so main-turn streaming never
 * stutters side-chat typing or thread browsing.
 */
export function SideChatPanel({ chatId, focusRequestKey = 0 }: SideChatPanelProps) {
	const [threads, setThreads] = useState<SideChatThread[]>([]);
	const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [draft, setDraft] = useState("");
	const [streamingText, setStreamingText] = useState<string | null>(null);
	const [streamingTargetId, setStreamingTargetId] = useState<string | null>(null);
	const [streamingTier, setStreamingTier] = useState<SideChatTier>("cheap");
	const [busy, setBusy] = useState(false);
	const [creatingNew, setCreatingNew] = useState(false);
	const [newAnchorText, setNewAnchorText] = useState("");
	const [clippedMsgId, setClippedMsgId] = useState<string | null>(null);

	const inputRef = useRef<HTMLTextAreaElement | null>(null);
	const abortRef = useRef<AbortController | null>(null);
	const clippedTimerRef = useRef<number | null>(null);

	const activeThread = useMemo(
		() => threads.find((t) => t.id === activeThreadId) ?? null,
		[threads, activeThreadId],
	);

	const cancelStream = useCallback(() => {
		abortRef.current?.abort();
		abortRef.current = null;
	}, []);

	useEffect(() => {
		return () => {
			cancelStream();
			if (clippedTimerRef.current !== null) window.clearTimeout(clippedTimerRef.current);
		};
	}, [cancelStream]);

	const loadThreads = useCallback(async (targetChatId: string) => {
		setLoading(true);
		setError(null);
		try {
			const data = await apiFetch<{ threads: SideChatThread[] }>(
				`/api/chats/${encodeURIComponent(targetChatId)}/side-chats`,
				{ method: "GET", cache: "no-store" },
			);
			setThreads(Array.isArray(data.threads) ? data.threads : []);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to load side chats.");
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		cancelStream();
		setStreamingText(null);
		setStreamingTargetId(null);
		setBusy(false);
		setCreatingNew(false);
		setNewAnchorText("");
		setDraft("");
		if (!chatId) {
			setThreads([]);
			setActiveThreadId(null);
			return;
		}
		setActiveThreadId(null);
		void loadThreads(chatId);
	}, [chatId, cancelStream, loadThreads]);

	useEffect(() => {
		if (focusRequestKey > 0) {
			inputRef.current?.focus();
		}
	}, [focusRequestKey, activeThreadId]);

	const createThreadFromAnchor = useCallback(
		async (targetChatId: string, anchor: SideChatAnchor, initialQuestion?: string) => {
			setError(null);
			setBusy(true);
			try {
				const data = await apiFetch<{ thread: SideChatThread }>(
					`/api/chats/${encodeURIComponent(targetChatId)}/side-chats`,
					{
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ anchor }),
					},
				);
				const created = data.thread;
				setThreads((prev) => [created, ...prev.filter((t) => t.id !== created.id)]);
				setActiveThreadId(created.id);
				setCreatingNew(false);
				setNewAnchorText("");
				if (initialQuestion?.trim()) {
					setDraft(initialQuestion.trim());
				}
				window.setTimeout(() => inputRef.current?.focus(), 0);
				return created;
			} catch (err) {
				setError(err instanceof Error ? err.message : "Could not create side chat.");
				return null;
			} finally {
				setBusy(false);
			}
		},
		[],
	);

	const handleOpenSideChat = useCallback(
		async (detail: OpenSideChatDetail) => {
			if (!chatId || (detail.chatId && detail.chatId !== chatId)) return;
			const blockText = detail.blockText.trim();
			if (!blockText) {
				setCreatingNew(true);
				return;
			}

			let anchor: SideChatAnchor | null = null;
			if (detail.messageId) {
				anchor = {
					messageId: detail.messageId,
					partId: detail.partId ?? "",
					blockIndex: detail.blockIndex ?? 0,
					blockText,
				};
			} else {
				try {
					anchor = await resolveFallbackAnchor(chatId, blockText);
				} catch {
					anchor = null;
				}
			}

			if (!anchor) {
				setError("Send a lesson message first to anchor a side question.");
				return;
			}

			await createThreadFromAnchor(chatId, anchor, detail.initialQuestion);
		},
		[chatId, createThreadFromAnchor],
	);

	useEffect(() => {
		if (!chatId) return;
		const pending = consumePendingSideChatRequest(chatId);
		if (pending) {
			void handleOpenSideChat(pending);
		}
		const onOpen = (event: Event) => {
			const detail = (event as CustomEvent<OpenSideChatDetail>).detail;
			if (!detail) return;
			if (detail.chatId && detail.chatId !== chatId) return;
			consumePendingSideChatRequest(chatId);
			void handleOpenSideChat(detail);
		};
		window.addEventListener(OPEN_SIDE_CHAT_EVENT, onOpen);
		return () => window.removeEventListener(OPEN_SIDE_CHAT_EVENT, onOpen);
	}, [chatId, handleOpenSideChat]);

	const handleDeleteThread = useCallback(
		async (threadId: string) => {
			if (!chatId) return;
			setError(null);
			try {
				await apiFetch(`/api/chats/${encodeURIComponent(chatId)}/side-chats/${encodeURIComponent(threadId)}`, {
					method: "DELETE",
				});
				setThreads((prev) => prev.filter((t) => t.id !== threadId));
				if (activeThreadId === threadId) {
					cancelStream();
					setActiveThreadId(null);
					setStreamingText(null);
					setStreamingTargetId(null);
				}
			} catch (err) {
				setError(err instanceof Error ? err.message : "Could not delete side chat.");
			}
		},
		[chatId, activeThreadId, cancelStream],
	);

	const handleCreateManualThread = useCallback(async () => {
		if (!chatId) return;
		const passage = newAnchorText.trim();
		if (!passage) {
			setError("Paste or type a short passage or topic to anchor this side question.");
			return;
		}
		try {
			const anchor = await resolveFallbackAnchor(chatId, passage);
			if (!anchor) {
				setError("Send a lesson message first to anchor a side question.");
				return;
			}
			await createThreadFromAnchor(chatId, anchor);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not find an assistant message to anchor to.");
		}
	}, [chatId, newAnchorText, createThreadFromAnchor]);

	const handleSendMessage = useCallback(
		async (tier: SideChatTier = "cheap") => {
			if (!chatId || !activeThread || busy) return;
			const content = draft.trim();
			if (!content) return;

			cancelStream();
			const controller = new AbortController();
			abortRef.current = controller;

			setError(null);
			setBusy(true);
			setDraft("");
			setStreamingTier(tier);
			setStreamingTargetId(null);
			setStreamingText("");

			try {
				const response = await fetch(
					`/api/chats/${encodeURIComponent(chatId)}/side-chats/${encodeURIComponent(activeThread.id)}/messages`,
					{
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ content, tier }),
						signal: controller.signal,
					},
				);
				if (!response.ok) {
					let msg = response.statusText || `HTTP ${response.status}`;
					try {
						const body = (await response.json()) as { error?: unknown };
						if (typeof body?.error === "string" && body.error) msg = body.error;
					} catch {
						// Keep fallback.
					}
					throw new Error(msg);
				}

				await consumeSseStream(response, ({ event, data }) => {
					const payload = JSON.parse(data) as Record<string, unknown>;
					if (event === "user" && payload.message) {
						const userMsg = payload.message as SideChatMessage;
						setThreads((prev) =>
							prev.map((t) =>
								t.id === activeThread.id
									? { ...t, messages: [...t.messages.filter((m) => m.id !== userMsg.id), userMsg] }
									: t,
							),
						);
					} else if (event === "delta" && typeof payload.text === "string") {
						setStreamingText(payload.text);
					} else if (event === "done" && payload.thread) {
						const updated = payload.thread as SideChatThread;
						setThreads((prev) => [updated, ...prev.filter((t) => t.id !== updated.id)]);
						setStreamingText(null);
					} else if (event === "error") {
						setError(typeof payload.error === "string" ? payload.error : "Side-chat reply failed.");
						setStreamingText(null);
					}
				});
			} catch (err) {
				if ((err as { name?: string })?.name !== "AbortError") {
					setError(err instanceof Error ? err.message : "Side-chat reply failed.");
					setDraft(content);
				}
				setStreamingText(null);
			} finally {
				if (abortRef.current === controller) abortRef.current = null;
				setBusy(false);
			}
		},
		[chatId, activeThread, busy, draft, cancelStream],
	);

	const handleRetryStrong = useCallback(
		async (msg: SideChatMessage) => {
			if (!chatId || !activeThread || busy) return;

			cancelStream();
			const controller = new AbortController();
			abortRef.current = controller;

			setError(null);
			setBusy(true);
			setStreamingTier("strong");
			setStreamingTargetId(msg.id);
			setStreamingText("");

			try {
				const response = await fetch(
					`/api/chats/${encodeURIComponent(chatId)}/side-chats/${encodeURIComponent(activeThread.id)}/messages/${encodeURIComponent(msg.id)}/retry-strong`,
					{
						method: "POST",
						signal: controller.signal,
					},
				);
				if (!response.ok) {
					let msgText = response.statusText || `HTTP ${response.status}`;
					try {
						const body = (await response.json()) as { error?: unknown };
						if (typeof body?.error === "string" && body.error) msgText = body.error;
					} catch {
						// Keep fallback.
					}
					throw new Error(msgText);
				}

				await consumeSseStream(response, ({ event, data }) => {
					const payload = JSON.parse(data) as Record<string, unknown>;
					if (event === "delta" && typeof payload.text === "string") {
						setStreamingText(payload.text);
					} else if (event === "done" && payload.thread) {
						const updated = payload.thread as SideChatThread;
						setThreads((prev) => [updated, ...prev.filter((t) => t.id !== updated.id)]);
						setStreamingText(null);
						setStreamingTargetId(null);
					} else if (event === "error") {
						setError(typeof payload.error === "string" ? payload.error : "Strong retry failed.");
						setStreamingText(null);
						setStreamingTargetId(null);
					}
				});
			} catch (err) {
				if ((err as { name?: string })?.name !== "AbortError") {
					setError(err instanceof Error ? err.message : "Strong retry failed.");
				}
				setStreamingText(null);
				setStreamingTargetId(null);
			} finally {
				if (abortRef.current === controller) abortRef.current = null;
				setBusy(false);
			}
		},
		[chatId, activeThread, busy, cancelStream],
	);

	const handleClipToNotes = useCallback(
		async (msg: SideChatMessage, question: string | undefined) => {
			if (!chatId || !activeThread) return;
			setError(null);
			try {
				const entry = formatExchangeNote(activeThread.anchor.blockText, question, msg.content);
				await clipToSessionNotes(chatId, entry);
				setClippedMsgId(msg.id);
				if (clippedTimerRef.current !== null) window.clearTimeout(clippedTimerRef.current);
				clippedTimerRef.current = window.setTimeout(() => {
					setClippedMsgId((curr) => (curr === msg.id ? null : curr));
				}, 2000);
			} catch (err) {
				setError(err instanceof Error ? err.message : "Could not clip to notes.");
			}
		},
		[chatId, activeThread],
	);

	const handleLogMistake = useCallback(
		(msg: SideChatMessage, question: string | undefined) => {
			if (!chatId || !activeThread) return;
			const parts: string[] = [];
			if (question?.trim()) parts.push(`Question: ${question.trim()}`);
			parts.push(`Clarification: ${msg.content.trim()}`);
			requestOpenLogMistake({
				chatId,
				sourceKind: "manual",
				problemStatement: activeThread.anchor.blockText,
				whyHappened: parts.join("\n\n"),
			});
		},
		[chatId, activeThread],
	);

	if (!chatId) {
		return (
			<div data-testid="side-chat-panel" className="flex flex-1 items-center justify-center p-4 text-center">
				<p className="font-ui text-xs text-muted-foreground">Open a lesson session to start a side chat.</p>
			</div>
		);
	}

	return (
		<div data-testid="side-chat-panel" className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
			{/* Sub-header */}
			<div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3 py-2">
				{activeThread ? (
					<button
						type="button"
						className="inline-flex items-center gap-1 font-ui text-xs text-muted-foreground transition-colors hover:text-foreground"
						onClick={() => {
							cancelStream();
							setStreamingText(null);
							setStreamingTargetId(null);
							setActiveThreadId(null);
						}}
					>
						<ChevronLeftIcon className="size-3.5" aria-hidden="true" />
						All threads
					</button>
				) : (
					<span className="inline-flex items-center gap-1.5 font-ui text-xs text-muted-foreground">
						<MessageSquareIcon className="size-3.5" aria-hidden="true" />
						{threads.length} {threads.length === 1 ? "thread" : "threads"}
					</span>
				)}
				<Button
					type="button"
					variant="ghost"
					size="sm"
					className="h-7 gap-1 px-2 font-ui text-xs"
					onClick={() => {
						setActiveThreadId(null);
						setCreatingNew(true);
						setError(null);
					}}
				>
					<PlusIcon className="size-3.5" aria-hidden="true" />
					New side question
				</Button>
			</div>

			{error && (
				<div
					role="alert"
					className="mx-3 mt-2 rounded-md border border-error/40 bg-error/10 px-2.5 py-2 font-ui text-xs text-error"
				>
					{error}
				</div>
			)}

			{/* Thread view vs. Thread list */}
			{activeThread ? (
				<div className="flex min-h-0 flex-1 flex-col">
					{/* Anchored passage quote */}
					<div className="shrink-0 border-b border-border/60 bg-muted/30 px-3 py-2.5">
						<div className="flex items-start justify-between gap-2">
							<blockquote className="border-l-2 border-primary/50 pl-2.5 font-sans text-xs leading-relaxed text-muted-foreground">
								{previewText(activeThread.anchor.blockText, 220)}
							</blockquote>
							<Button
								type="button"
								variant="ghost"
								size="icon"
								className="size-6 shrink-0 text-muted-foreground hover:text-error"
								aria-label="Delete side chat thread"
								onClick={() => void handleDeleteThread(activeThread.id)}
							>
								<Trash2Icon className="size-3.5" aria-hidden="true" />
							</Button>
						</div>
					</div>

					{/* Messages */}
					<div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3">
						{activeThread.messages.length === 0 && streamingText === null && (
							<p className="font-ui text-xs text-muted-foreground">
								Ask a quick clarifying question about this passage. It stays out of the main lesson flow.
							</p>
						)}

						{activeThread.messages.map((msg, idx) => {
							const isReplacing = streamingTargetId === msg.id && streamingText !== null;
							const displayContent = isReplacing ? streamingText : msg.content;
							const prevUser =
								idx > 0 && activeThread.messages[idx - 1]?.role === "user"
									? activeThread.messages[idx - 1]?.content
									: undefined;

							if (msg.role === "user") {
								return (
									<div
										key={msg.id}
										className="self-end rounded-lg border border-border bg-muted/60 px-3 py-2 font-sans text-xs leading-relaxed text-foreground"
									>
										{msg.content}
									</div>
								);
							}

							return (
								<div
									key={msg.id}
									className="flex flex-col gap-2 rounded-lg border border-border/70 bg-background px-3 py-2.5"
								>
									<div className="flex items-center justify-between gap-2">
										<TierPill tier={isReplacing ? streamingTier : msg.tier} />
										{msg.tier === "cheap" && !isReplacing && (
											<button
												type="button"
												disabled={busy}
												className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-ui text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
												onClick={() => void handleRetryStrong(msg)}
											>
												<SparklesIcon className="size-3" aria-hidden="true" />
												Retry with Strong
											</button>
										)}
									</div>
									<div className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-foreground">
										{displayContent || (isReplacing ? "Thinking…" : "")}
									</div>
									{!isReplacing && (
										<div className="flex items-center gap-1.5 border-t border-border/50 pt-1.5">
											<button
												type="button"
												className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-ui text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
												onClick={() => handleLogMistake(msg, prevUser)}
											>
												<CircleXIcon className="size-3" aria-hidden="true" />
												Log as Mistake
											</button>
											<button
												type="button"
												className={cn(
													"inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-ui text-xs transition-colors hover:bg-muted",
													clippedMsgId === msg.id
														? "text-success"
														: "text-muted-foreground hover:text-foreground",
												)}
												onClick={() => void handleClipToNotes(msg, prevUser)}
											>
												{clippedMsgId === msg.id ? (
													<>
														<CheckIcon className="size-3" aria-hidden="true" />
														Clipped
													</>
												) : (
													<>
														<StickyNoteIcon className="size-3" aria-hidden="true" />
														Clip to Notes
													</>
												)}
											</button>
										</div>
									)}
								</div>
							);
						})}

						{streamingText !== null && streamingTargetId === null && (
							<div className="flex flex-col gap-2 rounded-lg border border-border/70 bg-background px-3 py-2.5">
								<div className="flex items-center gap-1.5">
									<TierPill tier={streamingTier} />
									<Loader2Icon className="size-3 animate-spin text-muted-foreground" aria-hidden="true" />
								</div>
								<div className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-foreground">
									{streamingText || "Thinking…"}
								</div>
							</div>
						)}
					</div>

					{/* Composer */}
					<form
						className="shrink-0 border-t border-border p-3"
						onSubmit={(e) => {
							e.preventDefault();
							void handleSendMessage("cheap");
						}}
					>
						<div className="flex flex-col gap-2">
							<textarea
								ref={inputRef}
								value={draft}
								onChange={(e) => setDraft(e.target.value)}
								onKeyDown={(e) => {
									if (e.key === "Enter" && !e.shiftKey) {
										e.preventDefault();
										void handleSendMessage("cheap");
									}
								}}
								rows={2}
								placeholder="Ask a quick side question…"
								aria-label="Side chat question"
								className="w-full resize-none rounded-md border border-border bg-background px-2.5 py-2 font-sans text-xs text-foreground placeholder:text-muted-foreground focus:border-primary/60 focus:outline-none"
							/>
							<div className="flex items-center justify-between gap-2">
								<span className="font-ui text-xs text-muted-foreground">Defaults to Fast model</span>
								<Button
									type="submit"
									size="sm"
									disabled={busy || !draft.trim()}
									className="h-7 gap-1 px-2.5 font-ui text-xs"
								>
									{busy ? (
										<Loader2Icon className="size-3 animate-spin" aria-hidden="true" />
									) : (
										<SendIcon className="size-3" aria-hidden="true" />
									)}
									Ask
								</Button>
							</div>
						</div>
					</form>
				</div>
			) : (
				<div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
					{creatingNew && (
						<div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 p-3">
							<label htmlFor="side-chat-anchor" className="font-ui text-xs font-medium text-foreground">
								Anchor passage or topic
							</label>
							<textarea
								id="side-chat-anchor"
								value={newAnchorText}
								onChange={(e) => setNewAnchorText(e.target.value)}
								rows={2}
								placeholder="What part of the lesson do you want to ask about?"
								className="w-full resize-none rounded-md border border-border bg-background px-2.5 py-1.5 font-sans text-xs text-foreground placeholder:text-muted-foreground focus:border-primary/60 focus:outline-none"
							/>
							<div className="flex items-center justify-end gap-1.5">
								<Button
									type="button"
									variant="ghost"
									size="sm"
									className="h-7 px-2 font-ui text-xs"
									onClick={() => {
										setCreatingNew(false);
										setNewAnchorText("");
									}}
								>
									Cancel
								</Button>
								<Button
									type="button"
									size="sm"
									disabled={busy || !newAnchorText.trim()}
									className="h-7 px-2.5 font-ui text-xs"
									onClick={() => void handleCreateManualThread()}
								>
									Start thread
								</Button>
							</div>
						</div>
					)}

					{loading && (
						<div className="flex items-center justify-center py-8 text-muted-foreground">
							<Loader2Icon className="size-4 animate-spin" aria-hidden="true" />
						</div>
					)}

					{!loading && threads.length === 0 && !creatingNew && (
						<div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
							<MessageSquareIcon className="size-5 text-muted-foreground" aria-hidden="true" />
							<p className="font-ui text-xs text-muted-foreground">
								No side chats yet. Select text in the lesson and choose “Ask in Side Chat”, or start a new side question.
							</p>
						</div>
					)}

					{threads.map((thread) => {
						const lastMsg = thread.messages.at(-1);
						return (
							<div
								key={thread.id}
								className="group flex flex-col gap-1.5 rounded-lg border border-border/70 bg-background p-2.5 transition-colors hover:border-border hover:bg-muted/30"
							>
								<div className="flex items-start justify-between gap-2">
									<button
										type="button"
										className="min-w-0 flex-1 text-left"
										onClick={() => setActiveThreadId(thread.id)}
									>
										<p className="line-clamp-2 border-l-2 border-primary/40 pl-2 font-sans text-xs text-foreground">
											{previewText(thread.anchor.blockText, 120)}
										</p>
									</button>
									<Button
										type="button"
										variant="ghost"
										size="icon"
										className="size-6 shrink-0 text-muted-foreground opacity-70 hover:text-error hover:opacity-100"
										aria-label="Delete side chat thread"
										onClick={() => void handleDeleteThread(thread.id)}
									>
										<Trash2Icon className="size-3.5" aria-hidden="true" />
									</Button>
								</div>
								<div className="flex items-center justify-between gap-2 pl-2 font-ui text-xs text-muted-foreground">
									<span className="truncate">
										{lastMsg ? previewText(lastMsg.content, 60) : "Empty thread"}
									</span>
									<span className="shrink-0">{thread.messages.length} msgs</span>
								</div>
							</div>
						);
					})}
				</div>
			)}
		</div>
	);
}
