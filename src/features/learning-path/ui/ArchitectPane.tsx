"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch, ApiError } from "@/client/api";
import { uploadAttachments } from "@/components/file-path-drop-zone";
import { Button } from "@/components/ui/button";
import { MessageResponse } from "@/components/ai-elements/message";
import {
	ExternalLinkIcon,
	Loader2Icon,
	PaperclipIcon,
	SendIcon,
	SparklesIcon,
	SquareIcon,
	XIcon,
} from "@/components/icons";
import type { LearningPathDetail, SourceSpineEntry } from "../contract.ts";
import { basenameOfPath, notifyLearningPathsChanged } from "./path-ui-helpers.ts";

export interface ArchitectPaneProps {
	readonly path: LearningPathDetail;
	readonly prefillPrompt?: string | null;
	readonly onPrefillConsumed?: () => void;
	readonly onPathUpdated: (next: LearningPathDetail) => void;
	readonly onRefresh?: () => void;
}

const QUICK_PROMPTS = [
	{
		label: "Build curriculum from my attached files",
		text: "Please inspect the attached source files in this path's spine and propose a structured, ungated curriculum with holistic, concept, contrast, skill, and checkpoint nodes.",
	},
	{
		label: "Review path health & suggest pivots",
		text: "Review this learning path's current health, weak areas, and unresolved mistakes, and propose advisory pivot nodes where a bridge or contrast would help.",
	},
	{
		label: "Add contrast & bridge nodes",
		text: "Identify concepts in this path that learners commonly confuse and suggest contrast or bridge nodes with concrete source anchors.",
	},
	{
		label: "Suggest canonical textbook anchors",
		text: "Suggest canonical textbook chapters and sections to anchor each node in this learning path.",
	},
] as const;

const LEARNING_PATH_TOOLS = new Set([
	"create_learning_path",
	"update_learning_path",
	"propose_pivot",
	"get_path_health",
	"get_node_brief",
	"set_node_status",
	"save_path_artifact",
]);

interface RawChatMessage {
	id?: string;
	role?: string;
	content?: unknown;
	toolName?: string;
	errorMessage?: string;
	stopReason?: string;
	customType?: string;
}

interface ChatRecordResponse {
	messages?: RawChatMessage[];
	turnInFlight?: boolean;
	turnError?: string | null;
	error?: string;
}

function extractText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.filter(
			(p): p is { type: "text"; text: string } =>
				Boolean(p && typeof p === "object" && (p as { type?: string }).type === "text" && typeof (p as { text?: string }).text === "string"),
		)
		.map((p) => p.text)
		.join("\n");
}

function extractToolNames(content: unknown): string[] {
	if (!Array.isArray(content)) return [];
	const names: string[] = [];
	for (const p of content) {
		if (!p || typeof p !== "object") continue;
		const item = p as { type?: string; name?: string };
		if (item.type === "toolCall" && typeof item.name === "string" && LEARNING_PATH_TOOLS.has(item.name) && !names.includes(item.name)) {
			names.push(item.name);
		}
	}
	return names;
}

function humanizeTool(name: string): string {
	return name.replaceAll("_", " ");
}

export function ArchitectPane({ path, prefillPrompt, onPrefillConsumed, onPathUpdated, onRefresh }: ArchitectPaneProps) {
	const fileInputRef = useRef<HTMLInputElement>(null);
	const scrollRef = useRef<HTMLDivElement>(null);
	const streamAbortRef = useRef<AbortController | null>(null);
	const loadSeqRef = useRef(0);
	const loadedChatIdRef = useRef<string | null>(null);
	const liveSlotRef = useRef<number | null>(null);
	const lastRefreshRef = useRef(0);
	const onRefreshRef = useRef(onRefresh);
	onRefreshRef.current = onRefresh;
	const onPathUpdatedRef = useRef(onPathUpdated);
	onPathUpdatedRef.current = onPathUpdated;
	const pathRef = useRef(path);
	pathRef.current = path;

	const [draft, setDraft] = useState("");
	const [attachedFiles, setAttachedFiles] = useState<SourceSpineEntry[]>([]);
	const [saveToSpine, setSaveToSpine] = useState(true);
	const [uploading, setUploading] = useState(false);
	const [sending, setSending] = useState(false);
	const [streaming, setStreaming] = useState(false);
	const [loadingHistory, setLoadingHistory] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [messages, setMessages] = useState<RawChatMessage[]>([]);
	const [liveMessages, setLiveMessages] = useState<RawChatMessage[]>([]);
	const [liveToolNames, setLiveToolNames] = useState<string[]>([]);

	const chatId = path.architectChatId ?? null;

	const refreshPath = useCallback((force = false) => {
		const now = Date.now();
		if (!force && now - lastRefreshRef.current < 1000) return;
		lastRefreshRef.current = now;
		notifyLearningPathsChanged();
		if (onRefreshRef.current) {
			onRefreshRef.current();
			return;
		}
		const current = pathRef.current;
		void apiFetch<{ path: LearningPathDetail }>(`/api/learning-paths/${encodeURIComponent(current.id)}`)
			.then((res) => onPathUpdatedRef.current(res.path))
			.catch(() => {});
	}, []);

	useEffect(() => {
		if (prefillPrompt) {
			setDraft(prefillPrompt);
			setError(null);
			onPrefillConsumed?.();
		}
	}, [prefillPrompt, onPrefillConsumed]);

	const scrollToBottom = useCallback(() => {
		const el = scrollRef.current;
		if (el) el.scrollTop = el.scrollHeight;
	}, []);

	useEffect(() => {
		scrollToBottom();
	}, [messages, liveMessages, liveToolNames, scrollToBottom]);

	const applyWireEvent = useCallback((event: Record<string, unknown>) => {
		const type = typeof event.type === "string" ? event.type : "";
		if (type === "error") {
			setError(typeof event.errorText === "string" && event.errorText ? event.errorText : "An error occurred.");
			return;
		}
		if (type === "tool_execution_start" || type === "tool_execution_end") {
			const toolName = typeof event.toolName === "string" ? event.toolName : null;
			if (toolName && LEARNING_PATH_TOOLS.has(toolName)) {
				setLiveToolNames((prev) => (prev.includes(toolName) ? prev : [...prev, toolName]));
				if (type === "tool_execution_end") refreshPath();
			}
			return;
		}
		if (type === "message_start" || type === "message_update" || type === "message_end") {
			const message = event.message as RawChatMessage | undefined;
			if (!message || message.role !== "assistant") return;
			setLiveMessages((prev) => {
				const next = [...prev];
				if (type === "message_start" || liveSlotRef.current === null || liveSlotRef.current >= next.length) {
					liveSlotRef.current = next.length;
					next.push(message);
				} else {
					next[liveSlotRef.current] = message;
				}
				return next;
			});
			if (type === "message_end") liveSlotRef.current = null;
		}
	}, [refreshPath]);

	const fetchHistory = useCallback(async (id: string) => {
		const seq = ++loadSeqRef.current;
		setLoadingHistory(true);
		try {
			const record = await apiFetch<ChatRecordResponse>(`/api/chats/${encodeURIComponent(id)}`);
			if (loadSeqRef.current !== seq || loadedChatIdRef.current !== id) return;
			setMessages(Array.isArray(record.messages) ? record.messages : []);
			if (record.turnError) setError(record.turnError);
			return record;
		} catch {
			if (loadSeqRef.current === seq) {
				// A linked-but-missing chat renders as the empty state; the
				// first send re-creates/links via ensureArchitectChat.
				setMessages([]);
			}
			return undefined;
		} finally {
			if (loadSeqRef.current === seq) setLoadingHistory(false);
		}
	}, []);

	const attachStream = useCallback(
		async (id: string) => {
			streamAbortRef.current?.abort();
			const controller = new AbortController();
			streamAbortRef.current = controller;
			liveSlotRef.current = null;
			setStreaming(true);
			try {
				const res = await fetch(`/api/chats/${encodeURIComponent(id)}/stream`, { signal: controller.signal });
				if (!res.ok || !res.body) throw new Error(`Could not attach to the Architect stream (${res.status}).`);
				const reader = res.body.getReader();
				const decoder = new TextDecoder();
				let buffer = "";
				let settled = false;
				for (;;) {
					const { value, done } = await reader.read();
					if (done) break;
					buffer += decoder.decode(value, { stream: true });
					let idx = buffer.indexOf("\n\n");
					while (idx !== -1) {
						const frame = buffer.slice(0, idx);
						buffer = buffer.slice(idx + 2);
						for (const line of frame.split("\n")) {
							const trimmed = line.trim();
							if (!trimmed.startsWith("data:")) continue;
							const data = trimmed.slice(5).trim();
							if (data === "[DONE]") {
								settled = true;
								continue;
							}
							try {
								const event = JSON.parse(data) as Record<string, unknown>;
								if (event.type === "turn-settled") {
									settled = true;
									continue;
								}
								applyWireEvent(event);
								if (event.type === "agent_end") settled = true;
							} catch {
								/* non-JSON frame: ignore */
							}
						}
						idx = buffer.indexOf("\n\n");
					}
					if (settled) {
						await reader.cancel().catch(() => {});
						break;
					}
				}
			} catch (err) {
				if (!controller.signal.aborted) {
					setError(err instanceof Error ? err.message : "The Architect stream dropped.");
				}
			} finally {
				if (streamAbortRef.current === controller) {
					streamAbortRef.current = null;
					setStreaming(false);
					setSending(false);
					liveSlotRef.current = null;
					setLiveMessages([]);
					setLiveToolNames([]);
					if (loadedChatIdRef.current === id) {
						await fetchHistory(id);
					}
					refreshPath(true);
				}
			}
		},
		[applyWireEvent, fetchHistory, refreshPath],
	);

	// Load (and reattach) whenever the linked Architect chat changes.
	useEffect(() => {
		if (!chatId) {
			loadedChatIdRef.current = null;
			setMessages([]);
			setLiveMessages([]);
			return;
		}
		if (loadedChatIdRef.current === chatId) return;
		loadedChatIdRef.current = chatId;
		setLiveMessages([]);
		setLiveToolNames([]);
		liveSlotRef.current = null;
		let cancelled = false;
		void (async () => {
			const record = await fetchHistory(chatId);
			if (cancelled) return;
			if (record?.turnInFlight) void attachStream(chatId);
		})();
		return () => {
			cancelled = true;
		};
	}, [chatId, fetchHistory, attachStream]);

	useEffect(() => {
		return () => {
			streamAbortRef.current?.abort();
			streamAbortRef.current = null;
		};
	}, []);

	const ensureArchitectChat = async (): Promise<string> => {
		const current = pathRef.current;
		if (current.architectChatId) {
			if (loadedChatIdRef.current !== current.architectChatId) {
				loadedChatIdRef.current = current.architectChatId;
				await fetchHistory(current.architectChatId);
			}
			return current.architectChatId;
		}
		const chatRes = await apiFetch<{ id: string }>("/api/chats", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				title: `Architect: ${current.title}`,
				kind: "architect",
			}),
		});
		await apiFetch(`/api/learning-paths/${encodeURIComponent(current.id)}`, {
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ architectChatId: chatRes.id }),
		});
		loadedChatIdRef.current = chatRes.id;
		onPathUpdatedRef.current({ ...pathRef.current, architectChatId: chatRes.id });
		notifyLearningPathsChanged();
		return chatRes.id;
	};

	const handleUploadFiles = async (files: File[]) => {
		if (files.length === 0 || uploading) return;
		setUploading(true);
		setError(null);
		try {
			const current = pathRef.current;
			const uploadedPaths = await uploadAttachments(files);
			const entries: SourceSpineEntry[] = uploadedPaths.map((p) => ({
				title: basenameOfPath(p),
				kind: "file",
				refId: p,
			}));
			setAttachedFiles((prev) => [...prev, ...entries]);
			if (saveToSpine) {
				const existingRefs = new Set(current.sourceSpine.map((s) => s.refId).filter(Boolean));
				const newEntries = entries.filter((e) => !e.refId || !existingRefs.has(e.refId));
				if (newEntries.length > 0) {
					const nextSpine = [...current.sourceSpine, ...newEntries];
					await apiFetch(`/api/learning-paths/${encodeURIComponent(current.id)}`, {
						method: "PATCH",
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify({ sourceSpine: nextSpine }),
					});
					onPathUpdatedRef.current({ ...current, sourceSpine: nextSpine });
					notifyLearningPathsChanged();
					refreshPath(true);
				}
			}
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not upload attached files.");
		} finally {
			setUploading(false);
		}
	};

	const handleStop = async () => {
		const id = loadedChatIdRef.current ?? pathRef.current.architectChatId;
		if (!id) return;
		try {
			await apiFetch("/api/activity/abort", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ kind: "turn", id }),
			});
		} catch {
			/* already settled: the stream terminal refetches truth */
		}
		streamAbortRef.current?.abort();
	};

	const handleSend = async (promptOverride?: string) => {
		const current = pathRef.current;
		const rawText = (promptOverride ?? draft).trim();
		if ((!rawText && attachedFiles.length === 0) || sending || streaming) return;
		setSending(true);
		setError(null);
		try {
			const id = await ensureArchitectChat();
			loadedChatIdRef.current = id;
			const spineSources = attachedFiles.length > 0 ? attachedFiles : current.sourceSpine;
			const parts: string[] = [
				`[Learning Path: "${current.title}" (id: ${current.id})]`,
				rawText || "Please inspect the attached files and update this learning path.",
			];
			if (spineSources.length > 0) {
				parts.push("", "Source spine / attached files:");
				for (const s of spineSources) {
					parts.push(`- ${s.title}${s.refId ? ` (${s.refId})` : ""}`);
				}
			}
			const composed = parts.join("\n");
			// Optimistic user bubble; the canonical refetch below absorbs it.
			const optimistic: RawChatMessage = { id: `local-${Date.now()}`, role: "user", content: rawText || composed };
			setMessages((prev) => [...prev, optimistic]);
			if (!promptOverride) setDraft("");
			setAttachedFiles([]);
			try {
				await apiFetch("/api/chat", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						chatId: id,
						input: { type: "text", text: composed },
					}),
				});
			} catch (err) {
				if (err instanceof ApiError && err.status === 409) {
					// A turn is already running (e.g. from the full chat): watch it instead.
					await fetchHistory(id);
					await attachStream(id);
					return;
				}
				throw err;
			}
			// POST acked and closed (Diet B): absorb the write-ahead user
			// message canonically, then attach through the reattach stream.
			await fetchHistory(id);
			await attachStream(id);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not send message to Architect.");
			setSending(false);
		}
	};

	const visibleMessages = messages.filter((m) => m.role === "user" || m.role === "assistant");
	const isBusy = sending || streaming;
	const hasHistory = visibleMessages.length > 0 || liveMessages.length > 0;

	const renderMessage = (msg: RawChatMessage, key: string, isLive: boolean) => {
		if (msg.role === "user") {
			const text = extractText(msg.content);
			if (!text.trim()) return null;
			return (
				<article key={key} className="flex flex-col items-end gap-1">
					<span className="font-mono text-xs text-muted-foreground">You</span>
					<div className="max-w-[92%] whitespace-pre-wrap rounded-lg border border-border bg-muted px-3 py-2 font-ui text-xs leading-relaxed text-foreground">
						{text}
					</div>
				</article>
			);
		}
		const text = extractText(msg.content);
		const tools = [...new Set([...extractToolNames(msg.content), ...(isLive ? liveToolNames : [])])];
		if (!text.trim() && tools.length === 0 && !msg.errorMessage) return null;
		return (
			<article key={key} className="flex flex-col gap-1.5">
				<span className="flex items-center gap-2 font-mono text-xs text-muted-foreground">
					Path Architect
					{isLive && <span className="text-primary">streaming…</span>}
				</span>
				{tools.length > 0 && (
					<div className="flex flex-wrap gap-1.5">
						{tools.map((name) => (
							<span
								key={name}
								className="rounded-full border border-border bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground"
							>
								{humanizeTool(name)}
							</span>
						))}
					</div>
				)}
				{text.trim() && (
					<div className="font-ui text-xs leading-relaxed text-foreground">
						<MessageResponse streaming={isLive} mode={isLive ? "streaming" : "static"}>
							{text}
						</MessageResponse>
					</div>
				)}
				{msg.errorMessage && (
					<p role="alert" className="font-ui text-xs text-destructive">
						{msg.errorMessage}
					</p>
				)}
			</article>
		);
	};

	return (
		<div className="flex min-h-0 flex-col gap-3">
			{/* Architect header */}
			<div className="flex items-center justify-between gap-2">
				<div className="flex items-center gap-2">
					<SparklesIcon className="size-4 text-primary" />
					<span className="font-ui text-xs font-semibold uppercase tracking-wide text-foreground">Path Architect</span>
					<span className="rounded-full border border-border bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground">
						{streaming ? "Streaming" : chatId ? "Linked" : "Not started"}
					</span>
				</div>
				{chatId && (
					<a
						href={`/chat/${encodeURIComponent(chatId)}`}
						className="inline-flex items-center gap-1 font-ui text-xs text-muted-foreground transition-colors hover:text-foreground"
					>
						Open full chat
						<ExternalLinkIcon className="size-3" />
					</a>
				)}
			</div>

			{/* Conversation thread (persistent embedded session) */}
			{loadingHistory && visibleMessages.length === 0 ? (
				<div className="flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-4 font-ui text-xs text-muted-foreground">
					<Loader2Icon className="size-3.5 animate-spin" />
					Loading Architect conversation…
				</div>
			) : hasHistory ? (
				<div
					ref={scrollRef}
					aria-label="Path Architect conversation"
					className="flex max-h-96 flex-col gap-3 overflow-y-auto rounded-lg border border-border bg-background p-3 pr-2"
				>
					{visibleMessages.map((msg, idx) => renderMessage(msg, msg.id ?? `msg-${idx}`, false))}
					{liveMessages.map((msg, idx) => renderMessage(msg, `live-${idx}`, true))}
					{streaming && liveMessages.length === 0 && (
						<p className="font-ui text-xs text-muted-foreground">Path Architect is working…</p>
					)}
				</div>
			) : (
				<div className="rounded-lg border border-border bg-background p-3">
					<p className="font-ui text-xs leading-relaxed text-muted-foreground">
						Describe what you want to learn and your background. Upload a PDF/text or attach files below if you
						want the path anchored to them; otherwise the Architect selects canonical textbooks.
					</p>
				</div>
			)}

			{/* Quick prompts */}
			<section className="flex flex-col gap-2">
				<h3 className="font-ui text-xs font-semibold uppercase tracking-wide text-muted-foreground">Quick prompts</h3>
				<div className="flex flex-col gap-1.5">
					{QUICK_PROMPTS.map((qp) => (
						<button
							key={qp.label}
							type="button"
							disabled={isBusy}
							onClick={() => void handleSend(qp.text)}
							className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2 text-left font-ui text-xs text-foreground transition-colors hover:border-foreground/30 hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
						>
							<span className="min-w-0 flex-1">{qp.label}</span>
							<SendIcon className="size-3 shrink-0 text-muted-foreground" />
						</button>
					))}
				</div>
			</section>

			{/* Composer */}
			<section className="flex flex-col gap-2.5 border-t border-border pt-3">
				<textarea
					value={draft}
					onChange={(e) => setDraft(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Enter" && !e.shiftKey) {
							e.preventDefault();
							void handleSend(undefined);
						}
					}}
					rows={3}
					placeholder="Ask the Architect to refine modules, add contrasts, or read attached files…"
					className="rounded-md border border-border bg-background px-3 py-2 font-ui text-xs text-foreground outline-none focus:border-primary"
				/>

				{attachedFiles.length > 0 && (
					<div className="flex flex-wrap gap-1.5">
						{attachedFiles.map((file, idx) => (
							<span
								key={`${file.refId ?? file.title}-${idx}`}
								className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 font-mono text-xs text-foreground"
							>
								<span className="max-w-40 truncate">{file.title}</span>
								<button
									type="button"
									aria-label={`Remove ${file.title}`}
									onClick={() => setAttachedFiles((prev) => prev.filter((_, i) => i !== idx))}
									className="cursor-pointer text-muted-foreground hover:text-destructive"
								>
									<XIcon className="size-3" />
								</button>
							</span>
						))}
					</div>
				)}

				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex items-center gap-2">
						<input
							ref={fileInputRef}
							type="file"
							multiple
							hidden
							onChange={(e) => {
								const files = Array.from(e.currentTarget.files ?? []);
								e.currentTarget.value = "";
								void handleUploadFiles(files);
							}}
						/>
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={uploading || isBusy}
							onClick={() => fileInputRef.current?.click()}
						>
							{uploading ? <Loader2Icon className="size-3.5 animate-spin" /> : <PaperclipIcon className="size-3.5" />}
							Attach files
						</Button>
						<label className="flex cursor-pointer items-center gap-1.5 font-ui text-xs text-muted-foreground">
							<input
								type="checkbox"
								checked={saveToSpine}
								onChange={(e) => setSaveToSpine(e.target.checked)}
								className="rounded-sm border-border accent-primary"
							/>
							Save to spine
						</label>
					</div>

					{streaming ? (
						<Button type="button" variant="outline" size="sm" onClick={() => void handleStop()}>
							<SquareIcon className="size-3.5" />
							Stop
						</Button>
					) : (
						<Button
							type="button"
							size="sm"
							disabled={sending || uploading || (!draft.trim() && attachedFiles.length === 0)}
							onClick={() => void handleSend(undefined)}
						>
							{sending ? <Loader2Icon className="size-3.5 animate-spin" /> : <SendIcon className="size-3.5" />}
							Send
						</Button>
					)}
				</div>

				{error && (
					<p role="alert" className="font-ui text-xs text-destructive">
						{error}
					</p>
				)}
			</section>
		</div>
	);
}
