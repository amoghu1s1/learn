"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch, ApiError } from "@/client/api";
import { uploadAttachments } from "@/components/file-path-drop-zone";
import { Button } from "@/components/ui/button";
import { MessageResponse } from "@/components/ai-elements/message";
import {
	CornerDownLeftIcon,
	Loader2Icon,
	SquareIcon,
	UploadIcon,
	XIcon,
} from "@/components/icons";
import { DictationBar, joinDictation, useDictation } from "@/components/dictation";
import { ModelControl } from "@/components/model-picker";
import type { LearningPathDetail, SourceSpineEntry } from "../contract.ts";
import { basenameOfPath, notifyLearningPathsChanged } from "./path-ui-helpers.ts";

export interface ArchitectPaneProps {
	readonly path: LearningPathDetail;
	readonly prefillPrompt?: string | null;
	readonly onPrefillConsumed?: () => void;
	readonly onPathUpdated: (next: LearningPathDetail) => void;
	readonly onRefresh?: () => void;
}

const LEARNING_PATH_TOOLS = new Set([
	"create_learning_path",
	"update_learning_path",
	"propose_pivot",
	"get_path_health",
	"get_learning_path",
	"list_path_sources",
	"read_path_source_chunk",
	"list_path_readings",
	"read_reading_chunk",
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
	const draftRef = useRef("");
	draftRef.current = draft;
	const [attachedFiles, setAttachedFiles] = useState<SourceSpineEntry[]>([]);
	const [uploading, setUploading] = useState(false);
	const [uploadStatus, setUploadStatus] = useState("");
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
		setUploadStatus(`Converting ${files.map((f) => f.name).join(", ")}…`);
		try {
			const current = pathRef.current;
			const uploadedPaths = await uploadAttachments(files, {
				query: "?extract=true&purpose=learning-path",
				preferExtracted: true,
				onExtractionWarnings: (warnings) => setUploadStatus(warnings.join(" ")),
			});
			const entries: SourceSpineEntry[] = uploadedPaths.map((p) => ({
				title: basenameOfPath(p),
				kind: "file",
				refId: p,
			}));
			setAttachedFiles((prev) => [...prev, ...entries]);
			// Twig parity: every upload lands in the source spine immediately
			// and stays attached to the next Architect message.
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
			setUploadStatus(`Uploaded "${entries.map((e) => e.title).join('", "')}"`);
		} catch (err) {
			setUploadStatus("");
			setError(err instanceof Error ? err.message : "Could not upload attached files.");
		} finally {
			setUploading(false);
		}
	};

	// "New draft" (Twig header): mint + link a fresh Architect chat; the old
	// chat stays persisted in the DB, unlinked from this path.
	const handleNewDraft = async () => {
		if (sending || streaming) return;
		setError(null);
		try {
			const current = pathRef.current;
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
			streamAbortRef.current?.abort();
			loadedChatIdRef.current = chatRes.id;
			liveSlotRef.current = null;
			setMessages([]);
			setLiveMessages([]);
			setLiveToolNames([]);
			setAttachedFiles([]);
			onPathUpdatedRef.current({ ...pathRef.current, architectChatId: chatRes.id });
			notifyLearningPathsChanged();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not create a new Architect draft.");
		}
	};

	// Dictation appends finals to the Architect draft (Learn's clean wiring,
	// cf. new-session): joinDictation against the live draft, never a stale closure.
	const dictation = useDictation({
		append: (t) => setDraft((prev) => joinDictation(prev, t)),
		disabled: sending || streaming,
	});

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

	const handleSend = async () => {
		// Finish dictation first (cf. new-session): finals land in the draft,
		// then the send reads the ref mirror so the dictated tail survives.
		if (dictation.active) {
			try {
				await dictation.finish();
			} catch {
				return;
			}
		}
		const current = pathRef.current;
		const rawText = draftRef.current.trim();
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
			setDraft("");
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
			const text = extractText(msg.content).replace(/^\[Learning Path:[^\]]*\]\s*\n?/, "");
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

	const visibleCount = visibleMessages.length + liveMessages.filter((m) => m.role === "user" || m.role === "assistant").length;
	const statusLabel = chatId ? `${streaming ? "streaming" : "idle"} · ${visibleCount} msg` : "idle · 0 msg";

	return (
		<div className="flex min-h-0 flex-1 flex-col gap-3">
			{/* Header (Twig .lp-arch-head): PATH ARCHITECT · live status/count · New draft */}
			<div className="flex shrink-0 items-center justify-between gap-2">
				<span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Path Architect</span>
				<span className="font-mono text-xs text-muted-foreground tabular-nums">{statusLabel}</span>
				<Button type="button" variant="ghost" size="xs" disabled={isBusy} onClick={() => void handleNewDraft()}>
					New draft
				</Button>
			</div>

			{/* Conversation thread (persistent embedded session) */}
			{loadingHistory && visibleMessages.length === 0 ? (
				<div className="flex min-h-0 flex-1 items-center gap-2 rounded-lg border border-(--lh-border-subtle) bg-background px-3 py-4 font-ui text-xs text-muted-foreground">
					<Loader2Icon className="size-3.5 animate-spin" />
					Loading Architect conversation…
				</div>
			) : hasHistory ? (
				<div
					ref={scrollRef}
					aria-label="Path Architect conversation"
					className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto rounded-lg border border-(--lh-border-subtle) bg-background p-3 pr-2"
				>
					{visibleMessages.map((msg, idx) => renderMessage(msg, msg.id ?? `msg-${idx}`, false))}
					{liveMessages.map((msg, idx) => renderMessage(msg, `live-${idx}`, true))}
					{streaming && liveMessages.length === 0 && (
						<p className="font-ui text-xs text-muted-foreground">Path Architect is working…</p>
					)}
				</div>
			) : (
				<div className="min-h-0 flex-1 rounded-lg border border-(--lh-border-subtle) bg-(--lh-surface-sunken) p-3">
					<p className="font-ui text-xs leading-relaxed text-muted-foreground">
						Describe what you want to learn and your background. Upload a PDF/text or reference a Twig Reading if you
						want the path anchored to it; otherwise the Architect selects canonical textbooks.
					</p>
				</div>
			)}

			{/* Bottom composer stack: upload row (Twig .lp-arch-tools) directly above the composer box */}
			<section className="flex shrink-0 flex-col gap-2">
				<div className="flex flex-wrap items-center gap-2">
					<input
						ref={fileInputRef}
						type="file"
						multiple
						accept=".pdf,.md,.markdown,.txt,application/pdf,text/markdown,text/plain"
						aria-label="Upload PDF or text source for Architect"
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
						size="xs"
						disabled={uploading || isBusy}
						onClick={() => fileInputRef.current?.click()}
					>
						{uploading ? <Loader2Icon className="size-3.5 animate-spin" /> : <UploadIcon className="size-3.5" />}
						Upload PDF / Text
					</Button>
					{uploadStatus && <span className="font-mono text-xs text-muted-foreground">{uploadStatus}</span>}
				</div>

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

				<div className="rounded-2xl border border-(--lh-border-subtle) bg-card p-1.5">
					<textarea
						value={draft}
						onChange={(e) => setDraft(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "Enter" && !e.shiftKey) {
								e.preventDefault();
								void handleSend();
							}
						}}
						rows={3}
						placeholder={chatId ? "Refine modules, add contrasts, or adjust anchors..." : "Describe your learning goal & background (source optional)…"}
						className="field-sizing-content lh-input max-h-48 min-h-10 w-full flex-1 resize-none bg-transparent px-2.5 py-2 font-ui text-xs text-foreground outline-none placeholder:text-muted-foreground"
					/>
					<div className="flex items-end justify-end">
						{streaming ? (
							<button
								type="button"
								aria-label="Stop"
								onClick={() => void handleStop()}
								className="flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
							>
								<SquareIcon className="size-4" />
							</button>
						) : (
							<button
								type="button"
								aria-label="Send"
								disabled={sending || uploading || (!draft.trim() && attachedFiles.length === 0 && !dictation.active)}
								onClick={() => void handleSend()}
								className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm ring-1 ring-foreground/20 outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
							>
								{sending ? <Loader2Icon className="size-4 animate-spin" /> : <CornerDownLeftIcon className="size-5" />}
							</button>
						)}
					</div>
				</div>

				{/* Under the composer box (Learn StatsBar wiring): Dictate + model/thinking.
				    ModelControl binds this Architect chat's own record (PUT
				    /api/chats/:id/settings); POST /api/chat resolves that record
				    server-side, so a pick here IS what the next turn sends. */}
				<div className="flex items-center gap-2">
					<div className="min-w-0 flex-1">
						<DictationBar dictation={dictation} disabled={isBusy} />
					</div>
					<ModelControl chatId={chatId ?? undefined} />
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
