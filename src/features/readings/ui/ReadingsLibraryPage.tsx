"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/client/api";
import { TopBar } from "@/components/top-bar";
import { HostDialog } from "@/components/host-dialog";
import { SettingsCard } from "@/components/settings/controls";
import { Link, useRouter } from "@/components/navigation";
import { Button } from "@/components/ui/button";
import { ChipButton } from "@/components/ui/chip-button";
import {
	BookOpenIcon,
	Loader2Icon,
	PlusIcon,
	SearchIcon,
	Trash2Icon,
	XIcon,
} from "@/components/icons";
import { cn } from "@/lib/utils";
import {
	READING_KIND_LABEL,
	READING_KINDS,
	type ReadingKind,
	type ReadingRecord,
	type ReadingSummaryItem,
} from "../contract.ts";
import {
	formatReadingTime,
	notifyReadingsChanged,
	readingKindBadgeClass,
	READINGS_CHANGED_EVENT,
	readingStatusBadgeClass,
	readingStatusLabel,
} from "./reading-events.ts";

/** Render a sanitized FTS snippet, splitting on `<mark>...</mark>` into
 *  highlighted `<mark>` elements — never rendering raw mark text. */
export function renderReadingSnippet(snippet: string) {
	const parts = snippet.split(/(<mark>[\s\S]*?<\/mark>)/g);
	return parts.map((part, index) => {
		const markMatch = part.match(/^<mark>([\s\S]*?)<\/mark>$/);
		if (markMatch) {
			return (
				<mark key={index} className="rounded-sm bg-warning/30 px-0.5 text-foreground">
					{markMatch[1]}
				</mark>
			);
		}
		// Defensive: strip any stray mark tags from plain segments.
		return <span key={index}>{part.replace(/<\/?mark>/g, "")}</span>;
	});
}

export function ReadingsLibraryPage() {
	const router = useRouter();
	const [items, setItems] = useState<ReadingSummaryItem[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);

	const [selectedKind, setSelectedKind] = useState<ReadingKind | "all">("all");
	const [query, setQuery] = useState("");
	const [debouncedQuery, setDebouncedQuery] = useState("");
	const [busyId, setBusyId] = useState<string | null>(null);

	// Generate modal state
	const [createOpen, setCreateOpen] = useState(false);
	const [formKind, setFormKind] = useState<ReadingKind>("overview");
	const [formTitle, setFormTitle] = useState("");
	const [formTopic, setFormTopic] = useState("");
	const [formPassage, setFormPassage] = useState("");
	const [formRequest, setFormRequest] = useState("");
	const [creating, setCreating] = useState(false);
	const [createError, setCreateError] = useState<string | null>(null);

	useEffect(() => {
		const timer = setTimeout(() => setDebouncedQuery(query.trim()), 180);
		return () => clearTimeout(timer);
	}, [query]);

	const fetchReadings = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const params = new URLSearchParams();
			if (selectedKind !== "all") params.set("kind", selectedKind);
			if (debouncedQuery) params.set("q", debouncedQuery);
			const res = await apiFetch<{ items: ReadingSummaryItem[] }>(`/api/readings?${params.toString()}`);
			setItems(res.items ?? []);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to load readings.");
		} finally {
			setLoading(false);
		}
	}, [selectedKind, debouncedQuery]);

	useEffect(() => {
		void fetchReadings();
	}, [fetchReadings]);

	useEffect(() => {
		const onChanged = () => {
			void fetchReadings();
		};
		window.addEventListener(READINGS_CHANGED_EVENT, onChanged);
		return () => window.removeEventListener(READINGS_CHANGED_EVENT, onChanged);
	}, [fetchReadings]);

	const handleDelete = async (id: string) => {
		setBusyId(id);
		setError(null);
		try {
			await apiFetch(`/api/readings/${encodeURIComponent(id)}`, { method: "DELETE" });
			setItems((prev) => prev.filter((item) => item.id !== id));
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not delete reading.");
		} finally {
			setBusyId(null);
		}
	};

	const handleCreate = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!formTopic.trim() && !formPassage.trim()) {
			setCreateError("Provide a topic or a passage to generate a reading.");
			return;
		}
		setCreating(true);
		setCreateError(null);
		try {
			const res = await apiFetch<{ reading: ReadingRecord }>("/api/readings?async=true", {
				method: "POST",
				body: JSON.stringify({
					kind: formKind,
					...(formTitle.trim() ? { title: formTitle.trim() } : {}),
					...(formTopic.trim() ? { topic: formTopic.trim() } : {}),
					...(formPassage.trim() ? { passage: formPassage.trim() } : {}),
					...(formRequest.trim() ? { request: formRequest.trim() } : {}),
				}),
			});
			setCreateOpen(false);
			setFormTitle("");
			setFormTopic("");
			setFormPassage("");
			setFormRequest("");
			notifyReadingsChanged(res.reading);
			router.push(`/readings/${encodeURIComponent(res.reading.id)}`);
		} catch (err) {
			setCreateError(err instanceof Error ? err.message : "Could not generate reading.");
		} finally {
			setCreating(false);
		}
	};

	return (
		<div className="flex h-dvh min-w-0 flex-col bg-background">
			<TopBar>
				<span className="flex min-w-0 items-center gap-1.5 font-ui text-sm font-medium text-foreground">
					<BookOpenIcon className="size-4 shrink-0 text-primary" />
					<span className="truncate">Readings</span>
				</span>
			</TopBar>

			<main className="flex min-w-0 flex-1 flex-col overflow-y-auto px-4 py-6 sm:px-6">
				<div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
					<header className="flex flex-wrap items-end justify-between gap-4 border-b border-(--lh-border-subtle) pb-4">
						<div className="min-w-0 space-y-1">
							<h1 className="font-title text-2xl tracking-tight text-foreground">Readings</h1>
							<p className="max-w-xl font-ui text-sm text-muted-foreground">
								Companion primers, overviews, deep dives, and recaps — generated from a frozen
								snapshot, never affecting mastery.
							</p>
						</div>
						<Button
							type="button"
							size="sm"
							className="shrink-0"
							onClick={() => {
								setCreateError(null);
								setCreateOpen(true);
							}}
						>
							<PlusIcon className="size-3.5" />
							Generate reading
						</Button>
					</header>
					<div className="flex flex-col gap-2.5 rounded-xl border border-(--lh-border-subtle) bg-card p-2.5">
						<div className="flex flex-wrap items-center gap-2">
							<div className="relative min-w-48 flex-1">
								<SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
								<input
									type="search"
									value={query}
									onChange={(e) => setQuery(e.target.value)}
									placeholder="Search readings…"
									aria-label="Search readings"
									className="h-8 w-full rounded-md border border-(--lh-border-subtle) bg-background pr-3 pl-8 font-ui text-xs text-foreground outline-none transition-[color,border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
								/>
							</div>
						</div>
						<div className="flex flex-wrap items-center gap-1 border-t border-(--lh-border-subtle) pt-2" role="group" aria-label="Filter by kind">
							<ChipButton
								variant="outline"
								size="sm"
								aria-pressed={selectedKind === "all"}
								onClick={() => setSelectedKind("all")}
							>
								All
							</ChipButton>
							{READING_KINDS.map((kind) => (
								<ChipButton
									key={kind}
									variant="outline"
									size="sm"
									aria-pressed={selectedKind === kind}
									onClick={() => setSelectedKind(kind)}
								>
									{READING_KIND_LABEL[kind]}
								</ChipButton>
							))}
						</div>
					</div>

					{error && (
						<p role="alert" className="rounded-lg border border-error/40 bg-error/10 px-3 py-2 font-ui text-xs text-error">
							{error}
						</p>
					)}

					{loading ? (
						<div className="flex items-center justify-center gap-2 py-12 font-ui text-xs text-muted-foreground">
							<Loader2Icon className="size-3.5 animate-spin" />
							Loading readings…
						</div>
					) : items.length === 0 ? (
						<div className="lh-enter-rise flex flex-col items-center gap-2 rounded-xl border border-dashed border-(--lh-border-subtle) bg-card px-6 py-12 text-center">
							<BookOpenIcon className="size-6 text-muted-foreground" />
							<p className="mt-1 font-ui text-sm font-medium text-foreground">No readings yet</p>
							<p className="max-w-sm font-ui text-xs text-muted-foreground">
								Generate a primer, overview, deep dive, or recap — companion documents that never alter mastery evidence.
							</p>
							<Button
								type="button"
								size="sm"
								className="mt-2"
								onClick={() => setCreateOpen(true)}
							>
								<PlusIcon className="size-3.5" />
								Generate reading
							</Button>
						</div>
					) : (
						<SettingsCard className="border-(--lh-border-subtle) px-0 transition-colors hover:border-border">
							{items.map((item) => {
								const busy = busyId === item.id;
								return (
									<article key={item.id} data-reading-row={item.id} className="flex items-start justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-accent/40">
										<Link
											href={`/readings/${encodeURIComponent(item.id)}`}
											className="group min-w-0 flex-1 space-y-1.5"
										>
											<div className="flex flex-wrap items-center gap-2">
												<h2 className="truncate font-ui text-sm font-medium text-foreground group-hover:underline">
													{item.title}
												</h2>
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
											{item.snippet && (
												<p className="line-clamp-2 font-ui text-xs leading-relaxed text-muted-foreground">
													{renderReadingSnippet(item.snippet)}
												</p>
											)}
											<p className="font-ui text-xs text-muted-foreground">
												Updated {formatReadingTime(item.updatedAt)}
											</p>
										</Link>

										<Button
											type="button"
											variant="ghost"
											size="icon-xs"
											aria-label={`Delete ${item.title}`}
											disabled={busy}
											onClick={() => void handleDelete(item.id)}
										>
											<Trash2Icon className="size-3.5" />
										</Button>
									</article>
								);
							})}
						</SettingsCard>
					)}
				</div>
			</main>

			<HostDialog
				open={createOpen}
				onClose={() => setCreateOpen(false)}
				aria-labelledby="generate-reading-title"
				backdropProps={{
					className: "fixed inset-0 flex items-center justify-center bg-background/75 p-4 backdrop-blur-xs",
				}}
				frame={
					<div
						data-testid="generate-reading-dialog"
						className="lh-surface-dialog lh-enter-pop flex w-full max-w-lg flex-col overflow-hidden rounded-xl border border-(--lh-border-subtle) bg-card"
					/>
				}
			>
				<div className="flex items-center justify-between gap-2 border-b border-(--lh-border-subtle) px-6 py-4">
					<h2 id="generate-reading-title" className="font-title text-xl tracking-tight text-foreground">
						Generate Reading
					</h2>
					<Button type="button" variant="ghost" size="icon-xs" aria-label="Close" onClick={() => setCreateOpen(false)}>
						<XIcon className="size-4" />
					</Button>
				</div>

				<form onSubmit={(e) => void handleCreate(e)} className="flex flex-col font-ui text-xs">
					<div className="space-y-4 px-6 py-5">
						<div className="grid gap-3 sm:grid-cols-2">
							<label className="space-y-1.5">
								<span className="font-medium text-muted-foreground">Kind</span>
								<select
									value={formKind}
									onChange={(e) => setFormKind(e.target.value as ReadingKind)}
									className="h-9 w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-sm text-foreground outline-none transition-[color,border-color,box-shadow] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
								>
									{READING_KINDS.map((k) => (
										<option key={k} value={k}>
											{READING_KIND_LABEL[k]}
										</option>
									))}
								</select>
							</label>
							<label className="space-y-1.5">
								<span className="font-medium text-muted-foreground">Title (optional)</span>
								<input
									type="text"
									value={formTitle}
									onChange={(e) => setFormTitle(e.target.value)}
									placeholder="Auto-titled if blank"
									className="h-9 w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm text-foreground outline-none transition-[color,border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
								/>
							</label>
						</div>

						<label className="block space-y-1.5">
							<span className="font-medium text-muted-foreground">Topic</span>
							<input
								type="text"
								value={formTopic}
								onChange={(e) => setFormTopic(e.target.value)}
								placeholder="e.g. Eigenvectors and change of basis"
								className="h-9 w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm text-foreground outline-none transition-[color,border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
							/>
						</label>

						<label className="block space-y-1.5">
							<span className="font-medium text-muted-foreground">Passage to unpack (optional)</span>
							<textarea
								rows={3}
								value={formPassage}
								onChange={(e) => setFormPassage(e.target.value)}
								placeholder="Paste an excerpt, proof step, or paragraph…"
								className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground outline-none transition-[color,border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
							/>
						</label>

						<label className="block space-y-1.5">
							<span className="font-medium text-muted-foreground">Angle or request (optional)</span>
							<input
								type="text"
								value={formRequest}
								onChange={(e) => setFormRequest(e.target.value)}
								placeholder="e.g. Focus on geometric intuition before algebra"
								className="h-9 w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm text-foreground outline-none transition-[color,border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
							/>
						</label>

						{createError && (
							<p role="alert" className="text-xs text-error">
								{createError}
							</p>
						)}
					</div>

					<div className="lh-surface-sunken flex items-center justify-end gap-2 border-t border-(--lh-border-subtle) px-6 py-3.5">
						<Button type="button" variant="ghost" size="sm" disabled={creating} onClick={() => setCreateOpen(false)}>
							Cancel
						</Button>
						<Button type="submit" variant="default" size="sm" disabled={creating}>
							{creating ? <Loader2Icon className="size-3.5 animate-spin" /> : <BookOpenIcon className="size-3.5" />}
							{creating ? "Starting…" : "Generate"}
						</Button>
					</div>
				</form>
			</HostDialog>
		</div>
	);
}
