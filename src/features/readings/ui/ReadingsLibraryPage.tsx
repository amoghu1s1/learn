"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/client/api";
import { TopBar } from "@/components/top-bar";
import { HostDialog } from "@/components/host-dialog";
import { SettingsCard } from "@/components/settings/controls";
import { Link, useRouter } from "@/components/navigation";
import { Button } from "@/components/ui/button";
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
				<div className="flex min-w-0 flex-1 items-center justify-between gap-3">
					<div className="flex min-w-0 items-center gap-2">
						<BookOpenIcon className="size-4 shrink-0 text-muted-foreground" />
						<h1 className="truncate font-serif text-lg font-medium text-foreground">Readings</h1>
					</div>
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => {
							setCreateError(null);
							setCreateOpen(true);
						}}
					>
						<PlusIcon className="size-3.5" />
						Generate Reading
					</Button>
				</div>
			</TopBar>

			<main className="flex min-w-0 flex-1 flex-col overflow-y-auto px-4 py-5 sm:px-6">
				<div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
					<div className="flex flex-wrap items-center gap-2">
						<div className="relative min-w-52 flex-1">
							<SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
							<input
								type="search"
								value={query}
								onChange={(e) => setQuery(e.target.value)}
								placeholder="Search readings…"
								className="w-full rounded-md border border-input bg-card py-1.5 pr-3 pl-8 font-ui text-sm text-foreground outline-none focus-visible:border-ring"
							/>
						</div>

						<div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filter by kind">
							<button
								type="button"
								onClick={() => setSelectedKind("all")}
								className={cn(
									"rounded-md px-2.5 py-1.5 font-ui text-xs transition-colors",
									selectedKind === "all"
										? "bg-accent text-foreground"
										: "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
								)}
							>
								All
							</button>
							{READING_KINDS.map((kind) => (
								<button
									key={kind}
									type="button"
									onClick={() => setSelectedKind(kind)}
									className={cn(
										"rounded-md px-2.5 py-1.5 font-ui text-xs transition-colors",
										selectedKind === kind
											? "bg-accent text-foreground"
											: "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
									)}
								>
									{READING_KIND_LABEL[kind]}
								</button>
							))}
						</div>
					</div>

					{error && (
						<p role="alert" className="rounded-md border border-error/40 bg-error/10 px-3 py-2 font-ui text-xs text-error">
							{error}
						</p>
					)}

					{loading ? (
						<SettingsCard className="py-8 text-center font-ui text-xs text-muted-foreground">
							Loading readings…
						</SettingsCard>
					) : items.length === 0 ? (
						<SettingsCard className="flex flex-col items-center gap-2 py-10 text-center">
							<BookOpenIcon className="size-5 text-muted-foreground" />
							<p className="font-ui text-sm font-medium text-foreground">No readings found</p>
							<p className="max-w-sm font-ui text-xs text-muted-foreground">
								Generate a primer, overview, deep dive, or recap — companion documents that never alter mastery evidence.
							</p>
							<Button
								type="button"
								variant="outline"
								size="sm"
								className="mt-2"
								onClick={() => setCreateOpen(true)}
							>
								<PlusIcon className="size-3.5" />
								Generate Reading
							</Button>
						</SettingsCard>
					) : (
						<SettingsCard className="px-0">
							{items.map((item) => {
								const busy = busyId === item.id;
								return (
									<article key={item.id} data-reading-row={item.id} className="flex items-start justify-between gap-3 px-4 py-3.5">
										<Link
											href={`/readings/${encodeURIComponent(item.id)}`}
											className="min-w-0 flex-1 space-y-1.5 group"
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
												<p className="line-clamp-2 font-ui text-xs text-muted-foreground">
													{item.snippet}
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
					className: "fixed inset-0 flex items-center justify-center bg-background/80 p-4 backdrop-blur-xs",
				}}
				frame={
					<div
						data-testid="generate-reading-dialog"
						className="w-full max-w-lg overflow-hidden rounded-xl border border-border bg-card p-5 lh-surface-dialog"
					/>
				}
			>
				<div className="mb-4 flex items-center justify-between gap-2">
					<h2 id="generate-reading-title" className="font-serif text-lg font-medium text-foreground">
						Generate Reading
					</h2>
					<Button type="button" variant="ghost" size="icon-xs" aria-label="Close" onClick={() => setCreateOpen(false)}>
						<XIcon className="size-4" />
					</Button>
				</div>

				<form onSubmit={(e) => void handleCreate(e)} className="space-y-3 font-ui text-xs">
					<div className="grid gap-3 sm:grid-cols-2">
						<label className="space-y-1">
							<span className="text-muted-foreground">Kind</span>
							<select
								value={formKind}
								onChange={(e) => setFormKind(e.target.value as ReadingKind)}
								className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus-visible:border-ring"
							>
								{READING_KINDS.map((k) => (
									<option key={k} value={k}>
										{READING_KIND_LABEL[k]}
									</option>
								))}
							</select>
						</label>
						<label className="space-y-1">
							<span className="text-muted-foreground">Title (optional)</span>
							<input
								type="text"
								value={formTitle}
								onChange={(e) => setFormTitle(e.target.value)}
								placeholder="Auto-titled if blank"
								className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus-visible:border-ring"
							/>
						</label>
					</div>

					<label className="block space-y-1">
						<span className="text-muted-foreground">Topic</span>
						<input
							type="text"
							value={formTopic}
							onChange={(e) => setFormTopic(e.target.value)}
							placeholder="e.g. Eigenvectors and change of basis"
							className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus-visible:border-ring"
						/>
					</label>

					<label className="block space-y-1">
						<span className="text-muted-foreground">Passage to unpack (optional)</span>
						<textarea
							rows={3}
							value={formPassage}
							onChange={(e) => setFormPassage(e.target.value)}
							placeholder="Paste an excerpt, proof step, or paragraph…"
							className="w-full resize-y rounded-md border border-input bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus-visible:border-ring"
						/>
					</label>

					<label className="block space-y-1">
						<span className="text-muted-foreground">Angle or request (optional)</span>
						<input
							type="text"
							value={formRequest}
							onChange={(e) => setFormRequest(e.target.value)}
							placeholder="e.g. Focus on geometric intuition before algebra"
							className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus-visible:border-ring"
						/>
					</label>

					{createError && (
						<p role="alert" className="text-xs text-error">
							{createError}
						</p>
					)}

					<div className="flex items-center justify-end gap-2 pt-2">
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
