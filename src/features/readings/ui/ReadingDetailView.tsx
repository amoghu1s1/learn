"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "@/client/api";
import { MessageResponse } from "@/components/ai-elements/message";
import { Link } from "@/components/navigation";
import { Button } from "@/components/ui/button";
import {
	ArrowLeftIcon,
	BookOpenIcon,
	BookOpenTextIcon,
	ExternalLinkIcon,
	Loader2Icon,
	NetworkIcon,
	MessageSquareIcon,
	SendIcon,
	Trash2Icon,
	XIcon,
} from "@/components/icons";
import { cn } from "@/lib/utils";
import {
	READING_KIND_LABEL,
	type ReadingDiscussionRecord,
	type ReadingRecord,
} from "../contract.ts";
import {
	formatReadingTime,
	notifyReadingsChanged,
	readingKindBadgeClass,
	readingStatusBadgeClass,
	readingStatusLabel,
} from "./reading-events.ts";
import { requestOpenSentenceReader } from "@/src/features/sentence-reader/ui/reader-events";
import { MISTAKES_CHANGED_EVENT } from "@/src/features/mistakes/ui/mistake-events";
import { LEARNING_PATHS_CHANGED_EVENT } from "@/src/features/learning-path/ui/path-ui-helpers";

/** Strip leading YAML frontmatter (`---\n...\n---`) if present. */
export function stripLeadingFrontmatter(content: string): string {
	return content.replace(/^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n?/, "");
}

export interface ReadingDetailViewProps {
	readonly readingId: string;
	readonly compact?: boolean;
	readonly onBack?: () => void;
	readonly onDeleted?: (id: string) => void;
	readonly onTitleResolved?: (title: string) => void;
}

export function ReadingDetailView({
	readingId,
	compact = false,
	onBack,
	onDeleted,
	onTitleResolved,
}: ReadingDetailViewProps) {
	const [reading, setReading] = useState<ReadingRecord | null>(null);
	const [discussions, setDiscussions] = useState<ReadingDiscussionRecord[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [deleting, setDeleting] = useState(false);
	const [markingMistake, setMarkingMistake] = useState(false);
	const [mistakeStatusOverride, setMistakeStatusOverride] = useState<string | null>(null);

	// Passage Discuss drawer state
	const [discussOpen, setDiscussOpen] = useState(false);
	const [passageQuote, setPassageQuote] = useState("");
	const [initialQuestion, setInitialQuestion] = useState("");
	const [creatingThread, setCreatingThread] = useState(false);
	const [discussError, setDiscussError] = useState<string | null>(null);
	const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
	const [sendingReplyId, setSendingReplyId] = useState<string | null>(null);
	const [selectedSnippet, setSelectedSnippet] = useState<string>("");
	const bodyRef = useRef<HTMLDivElement | null>(null);

	const fetchReading = useCallback(
		async (silent = false) => {
			if (!silent) setLoading(true);
			try {
				const res = await apiFetch<{
					reading: ReadingRecord;
					discussions: ReadingDiscussionRecord[];
				}>(`/api/readings/${encodeURIComponent(readingId)}`);
				setReading(res.reading);
				setDiscussions(res.discussions ?? []);
				setError(null);
			} catch (err) {
				setError(err instanceof Error ? err.message : "Failed to load reading.");
			} finally {
				if (!silent) setLoading(false);
			}
		},
		[readingId],
	);

	useEffect(() => {
		void fetchReading(false);
	}, [fetchReading]);

	useEffect(() => {
		if (reading?.title) onTitleResolved?.(reading.title);
	}, [reading?.title, onTitleResolved]);

	// Poll while the reading is still being generated.
	useEffect(() => {
		if (!reading || reading.status !== "generating") return;
		const timer = window.setInterval(() => {
			void fetchReading(true);
		}, 1500);
		return () => window.clearInterval(timer);
	}, [reading?.status, fetchReading]);

	const openSentenceReader = useCallback(() => {
		if (!reading?.contentMd?.trim()) return;
		requestOpenSentenceReader({
			sourceKind: "reading",
			sourceId: reading.id,
			title: reading.title,
			markdown: reading.contentMd,
			...(reading.chatId ? { chatId: reading.chatId } : {}),
		});
	}, [reading]);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
			if (e.key.toLowerCase() !== "r") return;
			const target = e.target as HTMLElement | null;
			if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
			if (!reading?.contentMd?.trim()) return;
			e.preventDefault();
			openSentenceReader();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [reading?.contentMd, openSentenceReader]);

	const handleDelete = async () => {
		if (!reading) return;
		setDeleting(true);
		setError(null);
		try {
			await apiFetch(`/api/readings/${encodeURIComponent(reading.id)}`, {
				method: "DELETE",
			});
			notifyReadingsChanged();
			onDeleted?.(reading.id);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not delete reading.");
		} finally {
			setDeleting(false);
		}
	};

	useEffect(() => {
		setMistakeStatusOverride(null);
	}, [readingId]);

	const handleMarkMistakeAddressed = async () => {
		if (!reading?.mistakeId || markingMistake) return;
		setMarkingMistake(true);
		setError(null);
		try {
			await apiFetch(`/api/mistakes/${encodeURIComponent(reading.mistakeId)}`, {
				method: "PATCH",
				body: JSON.stringify({ status: "dismissed" }),
			});
			setMistakeStatusOverride("dismissed");
			window.dispatchEvent(new CustomEvent(MISTAKES_CHANGED_EVENT));
			window.dispatchEvent(new CustomEvent(LEARNING_PATHS_CHANGED_EVENT));
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not mark mistake addressed.");
		} finally {
			setMarkingMistake(false);
		}
	};

	const captureSelection = () => {
		const sel = typeof window !== "undefined" ? window.getSelection() : null;
		const text = sel?.toString().trim() ?? "";
		if (text && bodyRef.current && sel?.anchorNode && bodyRef.current.contains(sel.anchorNode)) {
			setSelectedSnippet(text.slice(0, 1000));
		} else {
			setSelectedSnippet("");
		}
	};

	const startDiscussFromSelection = () => {
		if (!selectedSnippet) return;
		setPassageQuote(selectedSnippet);
		setDiscussOpen(true);
		setDiscussError(null);
	};

	const handleCreateDiscussion = async (e: React.FormEvent) => {
		e.preventDefault();
		const quote = passageQuote.trim();
		if (!quote) {
			setDiscussError("Quote a passage from the reading to discuss.");
			return;
		}
		setCreatingThread(true);
		setDiscussError(null);
		try {
			const res = await apiFetch<{ discussion: ReadingDiscussionRecord }>(
				`/api/readings/${encodeURIComponent(readingId)}/discussions`,
				{
					method: "POST",
					body: JSON.stringify({
						passageQuote: quote,
						...(initialQuestion.trim() ? { question: initialQuestion.trim() } : {}),
					}),
				},
			);
			setDiscussions((prev) => [res.discussion, ...prev]);
			setPassageQuote("");
			setInitialQuestion("");
			setSelectedSnippet("");
		} catch (err) {
			setDiscussError(err instanceof Error ? err.message : "Could not start passage discussion.");
		} finally {
			setCreatingThread(false);
		}
	};

	const handleSendReply = async (discussionId: string) => {
		const content = (replyDrafts[discussionId] ?? "").trim();
		if (!content) return;
		setSendingReplyId(discussionId);
		setDiscussError(null);
		try {
			const res = await apiFetch<{ discussion: ReadingDiscussionRecord }>(
				`/api/readings/${encodeURIComponent(readingId)}/discussions/${encodeURIComponent(discussionId)}/messages`,
				{
					method: "POST",
					body: JSON.stringify({ content }),
				},
			);
			setDiscussions((prev) =>
				prev.map((d) => (d.id === discussionId ? res.discussion : d)),
			);
			setReplyDrafts((prev) => ({ ...prev, [discussionId]: "" }));
		} catch (err) {
			setDiscussError(err instanceof Error ? err.message : "Could not send message.");
		} finally {
			setSendingReplyId(null);
		}
	};

	if (loading) {
		return (
			<div className="flex flex-1 items-center justify-center p-6 font-ui text-xs text-muted-foreground">
				<Loader2Icon className="mr-2 size-3.5 animate-spin" />
				Loading reading…
			</div>
		);
	}

	if (error && !reading) {
		return (
			<div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
				<p role="alert" className="font-ui text-sm text-error">
					{error}
				</p>
				{onBack && (
					<Button type="button" variant="outline" size="xs" onClick={onBack}>
						<ArrowLeftIcon className="size-3" />
						Back
					</Button>
				)}
			</div>
		);
	}

	if (!reading) return null;

	const effectiveMistakeStatus = mistakeStatusOverride ?? reading.mistakeStatus ?? null;
	const showMarkMistakeAddressed =
		Boolean(reading.mistakeId) && effectiveMistakeStatus !== "dismissed" && effectiveMistakeStatus !== "deleted";
	const mistakeAddressed = Boolean(reading.mistakeId) && effectiveMistakeStatus === "dismissed";
	const graphNodeIds =
		reading.nodeIds && reading.nodeIds.length > 0
			? reading.nodeIds
			: (reading.snapshot.propositions ?? []).map((p) => p.id).filter(Boolean);
	const backlinkChipClass =
		"inline-flex items-center gap-1 rounded-sm border border-(--lh-border-subtle) lh-surface-sunken px-1.5 py-0.5 font-ui text-xs text-foreground transition-colors hover:bg-accent/60";

	return (
		<div className="flex min-h-0 flex-1 flex-col bg-background">
			<div
				className={cn(
					"flex flex-wrap items-center justify-between gap-2 border-b border-(--lh-border-subtle)",
					compact ? "px-3 py-2" : "px-4 py-3 sm:px-6",
				)}
			>
				<div className="flex min-w-0 flex-wrap items-center gap-2">
					{onBack && (
						<Button type="button" variant="ghost" size="icon-xs" aria-label="Back to readings" onClick={onBack}>
							<ArrowLeftIcon className="size-3.5" />
						</Button>
					)}
					<span
						className={cn(
							"inline-flex items-center rounded-sm border px-1.5 py-0.5 font-ui text-xs font-medium",
							readingKindBadgeClass(reading.kind),
						)}
					>
						{READING_KIND_LABEL[reading.kind]}
					</span>
					<span
						className={cn(
							"inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5 font-ui text-xs",
							readingStatusBadgeClass(reading.status),
						)}
					>
						{reading.status === "generating" && <Loader2Icon className="size-3 animate-spin" />}
						{readingStatusLabel(reading.status)}
					</span>
					{reading.updatedAt && (
						<span className="font-ui text-xs text-muted-foreground">
							{formatReadingTime(reading.updatedAt)}
						</span>
					)}
				</div>

				<div className="flex items-center gap-1.5">
					{compact && (
						<Link
							href={`/readings/${encodeURIComponent(reading.id)}`}
							aria-label="Open full page"
							className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
						>
							<ExternalLinkIcon className="size-3.5" />
						</Link>
					)}
					<Button
						type="button"
						variant="ghost"
						size="icon-xs"
						aria-label={`Delete ${reading.title}`}
						disabled={deleting}
						onClick={() => void handleDelete()}
					>
						<Trash2Icon className="size-3.5" />
					</Button>
				</div>
			</div>

			{error && (
				<p role="alert" className="border-b border-error/40 bg-error/10 px-4 py-2 font-ui text-xs text-error">
					{error}
				</p>
			)}

			<div className={cn("flex min-h-0 flex-1 overflow-hidden", compact ? "flex-col" : "flex-col lg:flex-row")}>
				<div
					ref={bodyRef}
					onMouseUp={captureSelection}
					className={cn(
						"min-h-0 flex-1 overflow-y-auto",
						compact ? "px-3.5 py-4" : "px-4 py-6 sm:px-6",
					)}
				>
					<div className={cn("mx-auto w-full space-y-5", compact ? "max-w-none" : "max-w-[var(--lh-prose-width,46rem)]")}>
						<div className="space-y-2 border-b border-(--lh-border-subtle) pb-5">
							<h1
								className={cn(
									"font-title text-foreground",
									compact ? "text-base leading-snug" : "text-3xl tracking-tight leading-tight",
								)}
							>
								{reading.title}
							</h1>
							<p className="font-ui text-xs text-muted-foreground">
								Optional companion reading · does not affect mastery or the Knowledge Graph
							</p>
							{(reading.mistakeId || (reading.pathNodeId && reading.pathId) || graphNodeIds.length > 0) && (
								<div className="flex flex-wrap items-center gap-1.5 pt-0.5">
									{reading.mistakeId && (
										<>
											<Link
												href={`/mistakes?mistake=${encodeURIComponent(reading.mistakeId)}`}
												className={backlinkChipClass}
											>
												From mistake: {reading.mistakeConcept ?? reading.mistakeId}
											</Link>
											{showMarkMistakeAddressed && (
												<Button
													type="button"
													variant="outline"
													size="xs"
													disabled={markingMistake}
													onClick={() => void handleMarkMistakeAddressed()}
												>
													{markingMistake ? <Loader2Icon className="size-3 animate-spin" /> : null}
													Mark mistake addressed
												</Button>
											)}
											{mistakeAddressed && (
												<span className="font-ui text-xs text-muted-foreground">Addressed</span>
											)}
										</>
									)}
									{reading.pathNodeId && reading.pathId && (
										<Link
											href={`/paths/${encodeURIComponent(reading.pathId)}`}
											className={backlinkChipClass}
										>
											Path node: {reading.pathNodeTitle ?? reading.pathNodeId}
										</Link>
									)}
									{graphNodeIds.length > 0 && (
										<Link href="/" className={backlinkChipClass}>
											<NetworkIcon className="size-3" />
											From Knowledge Graph
										</Link>
									)}
								</div>
							)}
							<div className="flex flex-wrap items-center gap-2 pt-1.5">
								{reading.contentMd?.trim() && (
									<Button
										type="button"
										size="sm"
										data-testid="reading-sentence-reader-open"
										title="Read by sentence (Mod+R)"
										onClick={openSentenceReader}
									>
										<BookOpenTextIcon className="size-3.5" />
										Read by sentence
									</Button>
								)}
								<Button
									type="button"
									variant="ghost"
									size="sm"
									aria-pressed={discussOpen}
									className={discussOpen ? "bg-accent text-accent-foreground" : undefined}
									onClick={() => setDiscussOpen((v) => !v)}
								>
									<MessageSquareIcon className="size-3.5" />
									Discuss{discussions.length > 0 ? ` (${discussions.length})` : ""}
								</Button>
							</div>
						</div>

						{selectedSnippet && (
							<div className="flex items-center justify-between gap-2 rounded-md border border-(--lh-border-subtle) lh-surface-sunken px-3 py-1.5 font-ui text-xs">
								<span className="truncate text-muted-foreground">
									Selected: “{selectedSnippet.slice(0, 80)}{selectedSnippet.length > 80 ? "…" : ""}”
								</span>
								<Button type="button" variant="default" size="xs" onClick={startDiscussFromSelection}>
									<MessageSquareIcon className="size-3" />
									Discuss passage
								</Button>
							</div>
						)}

						{reading.status === "generating" ? (
							<div className="flex items-center gap-2.5 rounded-lg border border-(--lh-border-subtle) lh-surface-sunken px-4 py-6 font-ui text-sm text-muted-foreground">
								<Loader2Icon className="size-4 shrink-0 animate-spin text-warning" />
								<span>Writing your reading from a frozen snapshot of the context…</span>
							</div>
						) : reading.status === "failed" ? (
							<div className="space-y-2 rounded-lg border border-error/40 bg-error/10 px-4 py-4 font-ui text-sm text-error">
								<p className="font-medium">Generation failed</p>
								<p className="text-xs">{reading.errorText ?? "An unexpected error occurred."}</p>
							</div>
						) : reading.contentMd ? (
							<div className="prose-reading text-sm leading-relaxed text-foreground">
								<MessageResponse>{stripLeadingFrontmatter(reading.contentMd)}</MessageResponse>
							</div>
						) : (
							<div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-(--lh-border-subtle) bg-card px-6 py-10 text-center font-ui text-xs text-muted-foreground">
								<BookOpenIcon className="size-5 text-muted-foreground" />
								This reading has no content yet.
							</div>
						)}
					</div>
				</div>

				{discussOpen && (
					<aside
						data-testid="passage-discuss-panel"
						className={cn(
							"flex min-h-0 flex-col border-(--lh-border-subtle) bg-card",
							compact ? "max-h-[55%] border-t" : "w-full border-t lg:w-96 lg:border-t-0 lg:border-l",
						)}
					>
						<div className="flex items-center justify-between gap-2 border-b border-(--lh-border-subtle) px-3.5 py-2.5">
							<div className="flex items-center gap-1.5 font-ui text-xs font-medium text-foreground">
								<MessageSquareIcon className="size-3.5 text-muted-foreground" />
								Passage Discuss
							</div>
							<Button
								type="button"
								variant="ghost"
								size="icon-xs"
								aria-label="Close passage discuss"
								onClick={() => setDiscussOpen(false)}
							>
								<XIcon className="size-3.5" />
							</Button>
						</div>

						<div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5">
							<form onSubmit={(e) => void handleCreateDiscussion(e)} className="space-y-2 rounded-md border border-(--lh-border-subtle) lh-surface-sunken p-2.5">
								<label className="block space-y-1 font-ui text-xs">
									<span className="text-muted-foreground">Quoted passage</span>
									<textarea
										rows={2}
										value={passageQuote}
										onChange={(e) => setPassageQuote(e.target.value)}
										placeholder="Paste or select a passage from the reading…"
										className="w-full resize-y rounded-md border border-input bg-background px-2 py-1.5 text-xs text-foreground outline-none transition-[color,border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
									/>
								</label>
								<label className="block space-y-1 font-ui text-xs">
									<span className="text-muted-foreground">Question (optional)</span>
									<input
										type="text"
										value={initialQuestion}
										onChange={(e) => setInitialQuestion(e.target.value)}
										placeholder="What's unclear or worth unpacking?"
										className="w-full rounded-md border border-input bg-background px-2 py-1.5 text-xs text-foreground outline-none transition-[color,border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
									/>
								</label>
								<div className="flex justify-end">
									<Button type="submit" variant="default" size="xs" disabled={creatingThread}>
										{creatingThread ? <Loader2Icon className="size-3 animate-spin" /> : <SendIcon className="size-3" />}
										{creatingThread ? "Sending…" : "Start thread"}
									</Button>
								</div>
							</form>

							{discussError && (
								<p role="alert" className="font-ui text-xs text-error">
									{discussError}
								</p>
							)}

							{discussions.length === 0 ? (
								<p className="py-4 text-center font-ui text-xs text-muted-foreground">
									Highlight any passage or paste a quote above to ask a follow-up question.
								</p>
							) : (
								discussions.map((d) => {
									const draft = replyDrafts[d.id] ?? "";
									const sending = sendingReplyId === d.id;
									return (
										<div key={d.id} className="space-y-2 rounded-md border border-(--lh-border-subtle) bg-background p-2.5">
											<blockquote className="border-l-2 border-(--lh-border-subtle) pl-2.5 font-ui text-xs italic text-muted-foreground">
												{d.passageQuote}
											</blockquote>
											<div className="space-y-2">
												{d.messages.map((m) => (
													<div
														key={m.id}
														className={cn(
															"rounded-md px-2.5 py-1.5 text-xs",
															m.role === "user"
																? "bg-muted font-ui text-foreground"
																: "border border-(--lh-border-subtle) bg-card text-foreground",
														)}
													>
														{m.role === "assistant" ? (
															<MessageResponse>{m.content}</MessageResponse>
														) : (
															m.content
														)}
													</div>
												))}
											</div>
											<form
												className="flex items-center gap-1.5"
												onSubmit={(e) => {
													e.preventDefault();
													void handleSendReply(d.id);
												}}
											>
												<input
													type="text"
													value={draft}
													onChange={(e) =>
														setReplyDrafts((prev) => ({ ...prev, [d.id]: e.target.value }))
													}
													placeholder="Follow up…"
													className="min-w-0 flex-1 rounded-md border border-input bg-background px-2 py-1 font-ui text-xs text-foreground outline-none transition-[color,border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
												/>
												<Button type="submit" variant="outline" size="icon-xs" aria-label="Send reply" disabled={sending || !draft.trim()}>
													{sending ? <Loader2Icon className="size-3 animate-spin" /> : <SendIcon className="size-3" />}
												</Button>
											</form>
										</div>
									);
								})
							)}
						</div>
					</aside>
				)}
			</div>
		</div>
	);
}
