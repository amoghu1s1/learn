"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/client/api";
import { Link } from "@/components/navigation";
import { Button } from "@/components/ui/button";
import { BookOpenIcon, ExternalLinkIcon, Loader2Icon, PlusIcon } from "@/components/icons";
import { cn } from "@/lib/utils";
import {
	READING_KIND_LABEL,
	type ReadingKind,
	type ReadingRecord,
	type ReadingSummaryItem,
} from "../contract.ts";
import {
	formatReadingTime,
	notifyReadingsChanged,
	OPEN_READING_IN_PANEL_EVENT,
	readingKindBadgeClass,
	READINGS_CHANGED_EVENT,
	readingStatusBadgeClass,
	readingStatusLabel,
} from "./reading-events.ts";
import { ReadingDetailView } from "./ReadingDetailView.tsx";

export interface ReadingsPanelTabProps {
	/** Supplied by RightPanelHost when mounted inside a chat session. */
	readonly chatId?: string;
	readonly focusRequestKey?: number;
}

/**
 * Side-by-side Readings tab for RightPanelHost.
 * Strictly zero subscription to `useChatMessages()` so live streaming never
 * re-renders the reader.
 */
export function ReadingsPanelTab({ chatId }: ReadingsPanelTabProps) {
	const [scope, setScope] = useState<"chat" | "all">(chatId ? "chat" : "all");
	const [items, setItems] = useState<ReadingSummaryItem[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [generatingKind, setGeneratingKind] = useState<ReadingKind | null>(null);

	const fetchList = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const params = new URLSearchParams({ limit: "40" });
			if (scope === "chat" && chatId) {
				params.set("chatId", chatId);
			}
			const res = await apiFetch<{ items: ReadingSummaryItem[] }>(`/api/readings?${params.toString()}`);
			setItems(res.items ?? []);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to load readings.");
		} finally {
			setLoading(false);
		}
	}, [scope, chatId]);

	useEffect(() => {
		void fetchList();
	}, [fetchList]);

	useEffect(() => {
		const onChanged = () => {
			void fetchList();
		};
		const onOpen = (e: Event) => {
			const detail = (e as CustomEvent<{ readingId?: string }>).detail;
			if (detail?.readingId) {
				setSelectedId(detail.readingId);
			}
		};
		window.addEventListener(READINGS_CHANGED_EVENT, onChanged);
		window.addEventListener(OPEN_READING_IN_PANEL_EVENT, onOpen);
		return () => {
			window.removeEventListener(READINGS_CHANGED_EVENT, onChanged);
			window.removeEventListener(OPEN_READING_IN_PANEL_EVENT, onOpen);
		};
	}, [fetchList]);

	const quickGenerate = async (kind: Extract<ReadingKind, "primer" | "overview" | "recap">) => {
		if (!chatId) return;
		setGeneratingKind(kind);
		setError(null);
		try {
			const res = await apiFetch<{ reading: ReadingRecord }>("/api/readings?async=true", {
				method: "POST",
				body: JSON.stringify({ kind, chatId }),
			});
			notifyReadingsChanged(res.reading);
			setSelectedId(res.reading.id);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not generate reading.");
		} finally {
			setGeneratingKind(null);
		}
	};

	if (selectedId) {
		return (
			<div className="flex h-full min-h-0 flex-col bg-background">
				<ReadingDetailView
					readingId={selectedId}
					compact
					onBack={() => setSelectedId(null)}
					onDeleted={() => {
						setSelectedId(null);
						void fetchList();
					}}
				/>
			</div>
		);
	}

	return (
		<div className="flex h-full min-h-0 flex-col bg-background">
			<div className="flex items-center justify-between gap-2 border-b border-(--lh-border-subtle) px-3 py-2">
				<div className="flex items-center gap-1">
					{chatId && (
						<>
							<button
								type="button"
								onClick={() => setScope("chat")}
								className={cn(
									"rounded-md px-2 py-1 font-ui text-xs transition-colors",
									scope === "chat"
										? "bg-accent text-foreground"
										: "text-muted-foreground hover:text-foreground",
								)}
							>
								This chat
							</button>
							<button
								type="button"
								onClick={() => setScope("all")}
								className={cn(
									"rounded-md px-2 py-1 font-ui text-xs transition-colors",
									scope === "all"
										? "bg-accent text-foreground"
										: "text-muted-foreground hover:text-foreground",
								)}
							>
								Library
							</button>
						</>
					)}
					{!chatId && (
						<span className="font-ui text-xs font-medium text-foreground">Readings</span>
					)}
				</div>
				<Link
					href="/readings"
					aria-label="Open Readings library"
					className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
				>
					<ExternalLinkIcon className="size-3.5" />
				</Link>
			</div>

			{chatId && (
				<div className="flex flex-wrap items-center gap-1.5 border-b border-(--lh-border-subtle) px-3 py-2">
					{(["primer", "overview", "recap"] as const).map((kind) => (
						<Button
							key={kind}
							type="button"
							variant="outline"
							size="xs"
							disabled={generatingKind !== null}
							onClick={() => void quickGenerate(kind)}
						>
							{generatingKind === kind ? (
								<Loader2Icon className="size-3 animate-spin" />
							) : (
								<PlusIcon className="size-3" />
							)}
							{READING_KIND_LABEL[kind]}
						</Button>
					))}
				</div>
			)}

			<div className="min-h-0 flex-1 overflow-y-auto p-3">
				{error && (
					<p role="alert" className="mb-2 rounded-md border border-error/40 bg-error/10 px-2.5 py-2 font-ui text-xs text-error">
						{error}
					</p>
				)}

				{loading ? (
					<div className="flex items-center justify-center py-8 font-ui text-xs text-muted-foreground">
						<Loader2Icon className="mr-2 size-3.5 animate-spin" />
						Loading readings…
					</div>
				) : items.length === 0 ? (
					<div className="flex flex-col items-center gap-2 py-8 text-center">
						<BookOpenIcon className="size-5 text-muted-foreground" />
						<p className="font-ui text-xs font-medium text-foreground">
							{scope === "chat" ? "No readings for this session yet" : "No readings yet"}
						</p>
						<p className="max-w-xs font-ui text-xs text-muted-foreground">
							{scope === "chat"
								? "Generate a primer, overview, or recap above, or highlight any passage in the chat."
								: "Readings you generate from Teach, Practice, or Mistakes appear here."}
						</p>
					</div>
				) : (
					<div className="space-y-2">
						{items.map((item) => (
							<button
								key={item.id}
								type="button"
								onClick={() => setSelectedId(item.id)}
								className="flex w-full flex-col gap-1.5 rounded-lg border border-(--lh-border-subtle) bg-card p-3 text-left transition-colors hover:bg-accent/50"
							>
								<div className="flex flex-wrap items-center justify-between gap-1.5">
									<span
										className={cn(
											"inline-flex items-center rounded-sm border px-1.5 py-0.5 font-ui text-xs font-medium",
											readingKindBadgeClass(item.kind),
										)}
									>
										{READING_KIND_LABEL[item.kind]}
									</span>
									<span
										className={cn(
											"inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5 font-ui text-xs",
											readingStatusBadgeClass(item.status),
										)}
									>
										{item.status === "generating" && <Loader2Icon className="size-2.5 animate-spin" />}
										{readingStatusLabel(item.status)}
									</span>
								</div>
								<div className="line-clamp-2 font-ui text-xs font-medium text-foreground">
									{item.title}
								</div>
								<div className="font-ui text-xs text-muted-foreground">
									{formatReadingTime(item.updatedAt)}
								</div>
							</button>
						))}
					</div>
				)}
			</div>
		</div>
	);
}
