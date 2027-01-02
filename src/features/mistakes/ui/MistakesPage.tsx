"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { parseDeepLinkQuery } from "@/src/core";
import { apiFetch } from "@/client/api";
import { TopBar } from "@/components/top-bar";
import { SettingsCard } from "@/components/settings/controls";
import { MessageResponse } from "@/components/ai-elements/message";
import { useRouter } from "@/components/navigation";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
	BookOpenIcon,
	CheckIcon,
	CircleXIcon,
	DumbbellIcon,
	Loader2Icon,
	PencilIcon,
	PlusIcon,
	RotateCcwIcon,
	SearchIcon,
	Trash2Icon,
	XIcon,
} from "@/components/icons";
import { cn } from "@/lib/utils";
import {
	MISTAKE_CAUSES,
	MISTAKE_STATUSES,
	type MistakeCause,
	type MistakeRecord,
	type MistakeStatus,
	type MistakeSubject,
} from "../contract.ts";
import { MISTAKES_CHANGED_EVENT, statusBadgeLabel } from "./mistake-events.ts";
import { LogMistakeDialog } from "./LogMistakeDialog.tsx";

/** Strip raw `Source: ... [Jump to message](/chat/...)` suffix, returning
 *  clean display text plus a real chat href when present. */
export function cleanMistakeProvenance(text: string): { text: string; href: string | null } {
	const linkMatch = text.match(/\[Jump to message\]\(([^)\s]+)\)/) ?? text.match(/(\/chat\/[^\s)]+)/);
	const href = linkMatch ? linkMatch[1]! : null;
	const cleaned = text
		.replace(/\n+\s*Source:\s*[^\n]*$/u, "")
		.replace(/\s*Source:\s*(?:side chat thread\s*\S+\s*·\s*)?(?:message\s*\S+\s*·\s*)?\[Jump to message\]\([^)]+\)\s*$/u, "")
		.trim();
	return { text: cleaned, href };
}

export function MistakesPage() {
	const router = useRouter();
	const [items, setItems] = useState<MistakeRecord[]>([]);
	const [subjects, setSubjects] = useState<MistakeSubject[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);

	const [selectedSubject, setSelectedSubject] = useState<string>("__all__");
	const [selectedCause, setSelectedCause] = useState<MistakeCause | "">("");
	const [selectedStatus, setSelectedStatus] = useState<MistakeStatus>("saved");
	const [query, setQuery] = useState("");
	const [debouncedQuery, setDebouncedQuery] = useState("");

	const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
	const [logOpen, setLogOpen] = useState(false);

	const [editingId, setEditingId] = useState<string | null>(null);
	const [editConcept, setEditConcept] = useState("");
	const [editSubject, setEditSubject] = useState("General");
	const [editCause, setEditCause] = useState<MistakeCause>("Misconception");
	const [editWhy, setEditWhy] = useState("");
	const [editAvoid, setEditAvoid] = useState("");
	const [busyId, setBusyId] = useState<string | null>(null);

	const [renamingSubject, setRenamingSubject] = useState<string | null>(null);
	const [renameDraft, setRenameDraft] = useState("");

	const [deepLinkMistakeId, setDeepLinkMistakeId] = useState<string | null>(null);
	const [highlightedMistakeId, setHighlightedMistakeId] = useState<string | null>(null);
	const deepLinkLookupDoneRef = useRef(false);

	// Deep link (?mistake=<id> from search): resolve the target's status so
	// the status/subject/cause filters cannot hide it, then strip the query.
	useEffect(() => {
		if (typeof window === "undefined") return;
		const mistakeId = parseDeepLinkQuery(window.location.search).mistake;
		if (!mistakeId) return;
		setDeepLinkMistakeId(mistakeId);
		const url = new URL(window.location.href);
		url.searchParams.delete("mistake");
		window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
		void (async () => {
			try {
				const res = await apiFetch<{ items: MistakeRecord[] }>(`/api/mistakes?ids=${encodeURIComponent(mistakeId)}`);
				const target = res.items[0];
				if (target) {
					setSelectedStatus(target.status);
					setSelectedSubject("__all__");
					setSelectedCause("");
					setQuery("");
					setDebouncedQuery("");
				}
			} catch {
				// Fall through: the scroll effect gives up once the lookup settles.
			} finally {
				deepLinkLookupDoneRef.current = true;
			}
		})();
	}, []);

	useEffect(() => {
		if (!deepLinkMistakeId || loading) return;
		if (!items.some((m) => m.id === deepLinkMistakeId)) {
			if (deepLinkLookupDoneRef.current) setDeepLinkMistakeId(null);
			return;
		}
		const el = document.querySelector<HTMLElement>(`[data-mistake-id="${CSS.escape(deepLinkMistakeId)}"]`);
		el?.scrollIntoView({ block: "center" });
		setHighlightedMistakeId(deepLinkMistakeId);
		setDeepLinkMistakeId(null);
		const timer = setTimeout(() => setHighlightedMistakeId(null), 2500);
		return () => clearTimeout(timer);
	}, [deepLinkMistakeId, items, loading]);

	useEffect(() => {
		const timer = setTimeout(() => setDebouncedQuery(query.trim()), 180);
		return () => clearTimeout(timer);
	}, [query]);

	const fetchAll = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const params = new URLSearchParams();
			if (selectedStatus) params.set("status", selectedStatus);
			if (selectedStatus === "deleted") params.set("includeDeleted", "true");
			if (selectedSubject !== "__all__") params.set("subject", selectedSubject);
			if (selectedCause) params.set("cause", selectedCause);
			if (debouncedQuery) params.set("q", debouncedQuery);

			const [listRes, subjRes] = await Promise.all([
				apiFetch<{ items: MistakeRecord[] }>(`/api/mistakes?${params.toString()}`),
				apiFetch<{ subjects: MistakeSubject[] }>(
					`/api/mistakes/subjects?status=${encodeURIComponent(selectedStatus)}`,
				),
			]);
			setItems(listRes.items);
			setSubjects(subjRes.subjects);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to load mistakes.");
		} finally {
			setLoading(false);
		}
	}, [selectedStatus, selectedSubject, selectedCause, debouncedQuery]);

	useEffect(() => {
		void fetchAll();
	}, [fetchAll]);

	useEffect(() => {
		const onChanged = () => {
			void fetchAll();
		};
		window.addEventListener(MISTAKES_CHANGED_EVENT, onChanged);
		return () => window.removeEventListener(MISTAKES_CHANGED_EVENT, onChanged);
	}, [fetchAll]);

	const totalCount = useMemo(
		() => subjects.reduce((sum, s) => sum + s.count, 0),
		[subjects],
	);

	const toggleSelect = (id: string) => {
		setSelectedIds((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	};

	const startDrill = () => {
		if (selectedIds.size === 0) return;
		const ids = Array.from(selectedIds).join(",");
		router.push(`/chat/new?mode=practice&mistakeIds=${encodeURIComponent(ids)}`);
	};

	const startEdit = (m: MistakeRecord) => {
		setEditingId(m.id);
		setEditConcept(m.concept);
		setEditSubject(m.subject);
		setEditCause(m.cause);
		setEditWhy(m.whyHappened);
		setEditAvoid(m.howToAvoid);
	};

	const saveEdit = async (id: string) => {
		if (!editConcept.trim() || !editWhy.trim() || !editAvoid.trim()) {
			setError("Concept, why it happened, and how to avoid are required.");
			return;
		}
		setBusyId(id);
		setError(null);
		try {
			await apiFetch<{ mistake: MistakeRecord }>(`/api/mistakes/${encodeURIComponent(id)}`, {
				method: "PATCH",
				body: JSON.stringify({
					concept: editConcept.trim(),
					subject: editSubject.trim() || "General",
					cause: editCause,
					whyHappened: editWhy.trim(),
					howToAvoid: editAvoid.trim(),
				}),
			});
			setEditingId(null);
			await fetchAll();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not save edits.");
		} finally {
			setBusyId(null);
		}
	};

	const updateStatus = async (id: string, status: MistakeStatus) => {
		setBusyId(id);
		setError(null);
		try {
			await apiFetch<{ mistake: MistakeRecord }>(`/api/mistakes/${encodeURIComponent(id)}`, {
				method: "PATCH",
				body: JSON.stringify({ status }),
			});
			await fetchAll();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not update mistake status.");
		} finally {
			setBusyId(null);
		}
	};

	const handleDelete = async (id: string) => {
		setBusyId(id);
		setError(null);
		try {
			await apiFetch<{ mistake: MistakeRecord }>(`/api/mistakes/${encodeURIComponent(id)}`, {
				method: "DELETE",
			});
			setSelectedIds((prev) => {
				const next = new Set(prev);
				next.delete(id);
				return next;
			});
			await fetchAll();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not delete mistake.");
		} finally {
			setBusyId(null);
		}
	};

	const handleRestore = async (id: string) => {
		setBusyId(id);
		setError(null);
		try {
			await apiFetch<{ mistake: MistakeRecord }>(`/api/mistakes/${encodeURIComponent(id)}/restore`, {
				method: "POST",
			});
			await fetchAll();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not restore mistake.");
		} finally {
			setBusyId(null);
		}
	};

	const handleDeepDive = async (mistakeId: string) => {
		setBusyId(mistakeId);
		setError(null);
		try {
			const res = await apiFetch<{ reading: { id: string } }>("/api/readings?async=true", {
				method: "POST",
				body: JSON.stringify({ kind: "deep-dive", mistakeId }),
			});
			router.push(`/readings/${encodeURIComponent(res.reading.id)}`);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not start deep dive reading.");
		} finally {
			setBusyId(null);
		}
	};

	const commitSubjectRename = async (oldName: string) => {
		const nextName = renameDraft.trim();
		if (!nextName || nextName === oldName) {
			setRenamingSubject(null);
			return;
		}
		setError(null);
		try {
			await apiFetch(`/api/mistakes/subjects/${encodeURIComponent(oldName)}`, {
				method: "PATCH",
				body: JSON.stringify({ newName: nextName }),
			});
			setRenamingSubject(null);
			if (selectedSubject === oldName) setSelectedSubject(nextName);
			await fetchAll();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not rename subject.");
		}
	};

	return (
		<div className="flex h-dvh min-w-0 flex-col bg-background">
			<TopBar>
				<div className="flex min-w-0 flex-1 items-center gap-1.5">
					<span className="flex min-w-0 items-center gap-1.5 font-ui text-sm font-medium text-foreground">
						<CircleXIcon className="size-4 shrink-0 text-primary" />
						<span className="truncate">Mistakes</span>
					</span>
				</div>
			</TopBar>

			<div className="flex min-h-0 flex-1 overflow-hidden">
				<aside className="hidden w-56 shrink-0 flex-col border-r border-(--lh-border-subtle) bg-background p-3 md:flex">
					<p className="mb-2 px-2 font-ui text-xs font-medium text-muted-foreground">Subjects</p>
					<nav className="flex-1 space-y-0.5 overflow-y-auto">
						<button
							type="button"
							onClick={() => setSelectedSubject("__all__")}
							className={cn(
								"flex w-full items-center justify-between rounded-md px-2 py-1.5 font-ui text-sm transition-colors",
								selectedSubject === "__all__"
									? "bg-accent font-medium text-foreground"
									: "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
							)}
						>
							<span className="truncate">All subjects</span>
							<span className="font-mono text-xs text-muted-foreground tabular-nums">{totalCount}</span>
						</button>
						{subjects.map((subject) => (
							<div key={subject.name} className="group flex items-center gap-1">
								{renamingSubject === subject.name ? (
									<form
										className="flex w-full items-center gap-1 px-1 py-0.5"
										onSubmit={(e) => {
											e.preventDefault();
											void commitSubjectRename(subject.name);
										}}
									>
										<input
											autoFocus
											type="text"
											value={renameDraft}
											onChange={(e) => setRenameDraft(e.target.value)}
											onKeyDown={(e) => {
												if (e.key === "Escape") setRenamingSubject(null);
											}}
											className="min-w-0 flex-1 rounded-sm border border-input bg-card px-1.5 py-0.5 font-ui text-xs text-foreground outline-none transition-[color,border-color,box-shadow] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
										/>
										<Button type="submit" variant="ghost" size="icon-xs" aria-label="Save subject name">
											<CheckIcon className="size-3" />
										</Button>
									</form>
								) : (
									<>
										<button
											type="button"
											onClick={() => setSelectedSubject(subject.name)}
											className={cn(
												"flex min-w-0 flex-1 items-center justify-between rounded-md px-2 py-1.5 font-ui text-sm transition-colors",
												selectedSubject === subject.name
													? "bg-accent font-medium text-foreground"
													: "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
											)}
										>
											<span className="truncate">{subject.name}</span>
											<span className="font-mono text-xs text-muted-foreground tabular-nums">{subject.count}</span>
										</button>
										<Button
											type="button"
											variant="ghost"
											size="icon-xs"
											aria-label={`Rename or merge ${subject.name}`}
											className="opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
											onClick={() => {
												setRenamingSubject(subject.name);
												setRenameDraft(subject.name);
											}}
										>
											<PencilIcon className="size-3" />
										</Button>
									</>
								)}
							</div>
						))}
					</nav>
					<p className="mt-3 px-2 font-ui text-xs text-muted-foreground">
						Rename a subject to an existing name to merge them.
					</p>
				</aside>

				<main className="flex min-w-0 flex-1 flex-col overflow-y-auto px-4 py-6 sm:px-6">
					<div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
						<header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 border-b border-(--lh-border-subtle) pb-4">
							<div className="space-y-1.5">
								<h1 className="font-title text-2xl tracking-tight text-foreground">
									Mistakes
								</h1>
								<p className="font-ui text-sm text-muted-foreground">
									Every miss, with why. Read the pattern, then the rule that prevents it next time.
								</p>
							</div>
							{selectedIds.size > 0 ? (
								<Button type="button" variant="default" size="sm" className="shrink-0" onClick={startDrill}>
									<DumbbellIcon className="size-3.5" />
									Drill selected ({selectedIds.size})
								</Button>
							) : (
								<Button type="button" variant="default" size="sm" className="shrink-0" onClick={() => setLogOpen(true)}>
									<PlusIcon className="size-3.5" />
									Log Mistake
								</Button>
							)}
						</header>

						<div className="flex flex-wrap items-center gap-2 rounded-xl border border-(--lh-border-subtle) bg-card p-2.5">
							<div className="relative min-w-44 flex-1">
								<SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
								<input
									type="search"
									value={query}
									onChange={(e) => setQuery(e.target.value)}
									placeholder="Search mistakes…"
									aria-label="Search mistakes"
									className="h-8 w-full rounded-md border border-(--lh-border-subtle) bg-background pr-3 pl-8 font-ui text-xs text-foreground outline-none transition-[color,border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
								/>
							</div>

							<SegmentedControl
								ariaLabel="Filter by status"
								value={selectedStatus}
								onChange={setSelectedStatus}
								options={MISTAKE_STATUSES.map((s) => ({
									value: s,
									label: s === "deleted" ? "Deleted" : statusBadgeLabel(s),
								}))}
							/>

							<select
								aria-label="Filter by cause"
								value={selectedCause}
								onChange={(e) => setSelectedCause(e.target.value as MistakeCause | "")}
								className="h-8 rounded-md border border-(--lh-border-subtle) bg-background px-2 font-ui text-xs text-foreground outline-none transition-[color,border-color,box-shadow] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
							>
								<option value="">All causes</option>
								{MISTAKE_CAUSES.map((c) => (
									<option key={c} value={c}>
										{c}
									</option>
								))}
							</select>

							<select
								aria-label="Filter by subject"
								value={selectedSubject}
								onChange={(e) => setSelectedSubject(e.target.value)}
								className="h-8 rounded-md border border-(--lh-border-subtle) bg-background px-2 font-ui text-xs text-foreground outline-none transition-[color,border-color,box-shadow] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 md:hidden"
							>
								<option value="__all__">All subjects</option>
								{subjects.map((s) => (
									<option key={s.name} value={s.name}>
										{s.name} ({s.count})
									</option>
								))}
							</select>
						</div>

						{error && (
							<p role="alert" className="rounded-lg border border-error/40 bg-error/10 px-3 py-2 font-ui text-xs text-error">
								{error}
							</p>
						)}

						{loading ? (
							<div className="flex items-center justify-center gap-2 py-12 font-ui text-xs text-muted-foreground">
								<Loader2Icon className="size-3.5 animate-spin" />
								Loading mistakes…
							</div>
						) : items.length === 0 ? (
							<div className="lh-enter-rise flex flex-col items-center gap-2 rounded-xl border border-dashed border-(--lh-border-subtle) bg-card px-6 py-12 text-center">
								<CircleXIcon className="size-6 text-muted-foreground" />
								<p className="mt-1 font-ui text-sm font-medium text-foreground">No mistakes yet</p>
								<p className="max-w-md font-ui text-xs text-muted-foreground">
									{selectedStatus === "deleted"
										? "Deleted mistakes stay here for 7 days so you can restore them."
										: "Log a mistake manually or save a proposed mistake card during Teach or Practice."}
								</p>
								<Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => setLogOpen(true)}>
									<PlusIcon className="size-3.5" />
									Log Mistake
								</Button>
							</div>
						) : (
							<SettingsCard className="border-(--lh-border-subtle) px-0">
								{items.map((m) => {
									const checked = selectedIds.has(m.id);
									const isEditing = editingId === m.id;
									const busy = busyId === m.id;
									return (
										<article key={m.id} data-mistake-id={m.id} data-mistake-row={m.id} className={cn("group/mistake-row px-6 py-5 transition-colors hover:bg-accent/40", highlightedMistakeId === m.id && "bg-accent/60")}>
											{isEditing ? (
												<div className="space-y-2.5 font-ui text-xs">
													<div className="grid gap-2 sm:grid-cols-3">
														<label className="space-y-1 sm:col-span-2">
															<span className="text-muted-foreground">Concept</span>
															<input
																type="text"
																value={editConcept}
																onChange={(e) => setEditConcept(e.target.value)}
																className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-sm text-foreground outline-none transition-[color,border-color,box-shadow] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
															/>
														</label>
														<label className="space-y-1">
															<span className="text-muted-foreground">Subject</span>
															<input
																type="text"
																value={editSubject}
																onChange={(e) => setEditSubject(e.target.value)}
																className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-sm text-foreground outline-none transition-[color,border-color,box-shadow] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
															/>
														</label>
													</div>
													<label className="block space-y-1">
														<span className="text-muted-foreground">Cause</span>
														<select
															value={editCause}
															onChange={(e) => setEditCause(e.target.value as MistakeCause)}
															className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-sm text-foreground outline-none transition-[color,border-color,box-shadow] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
														>
															{MISTAKE_CAUSES.map((c) => (
																<option key={c} value={c}>
																	{c}
																</option>
															))}
														</select>
													</label>
													<label className="block space-y-1">
														<span className="text-muted-foreground">Why it happened</span>
														<textarea
															rows={3}
															value={editWhy}
															onChange={(e) => setEditWhy(e.target.value)}
															className="w-full resize-y rounded-md border border-input bg-background px-2.5 py-1.5 text-sm text-foreground outline-none transition-[color,border-color,box-shadow] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
														/>
													</label>
													<label className="block space-y-1">
														<span className="text-muted-foreground">How to avoid</span>
														<textarea
															rows={2}
															value={editAvoid}
															onChange={(e) => setEditAvoid(e.target.value)}
															className="w-full resize-y rounded-md border border-input bg-background px-2.5 py-1.5 text-sm text-foreground outline-none transition-[color,border-color,box-shadow] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
														/>
													</label>
													<div className="flex items-center justify-end gap-2">
														<Button type="button" variant="ghost" size="xs" disabled={busy} onClick={() => setEditingId(null)}>
															Cancel
														</Button>
														<Button type="button" variant="default" size="xs" disabled={busy} onClick={() => void saveEdit(m.id)}>
															<CheckIcon className="size-3" />
															Save
														</Button>
													</div>
												</div>
											) : (
												<div className="flex items-start gap-3">
													{m.status !== "deleted" && (
														<input
															type="checkbox"
															aria-label={`Select ${m.concept}`}
															checked={checked}
															onChange={() => toggleSelect(m.id)}
															className={cn(
																"mt-1.5 size-4 shrink-0 rounded-sm border border-input accent-foreground transition-opacity focus-visible:opacity-100",
																checked
																	? "opacity-100"
																	: "opacity-30 group-hover/mistake-row:opacity-100 hover:opacity-100",
															)}
														/>
													)}
													<div className="min-w-0 flex-1 space-y-3.5">
														<div className="flex flex-wrap items-center justify-between gap-2">
															<div className="flex min-w-0 flex-wrap items-center gap-2">
																<h2 className="truncate font-ui text-base font-medium leading-snug text-foreground">{m.concept}</h2>
																<span className="font-ui text-xs text-muted-foreground">
																	{m.cause}
																</span>
																<span className="font-ui text-xs text-muted-foreground">
																	{m.subject}
																</span>
																{m.status !== "saved" && (
																	<span className="font-ui text-xs text-muted-foreground">
																		{statusBadgeLabel(m.status)}
																	</span>
																)}
															</div>
															<div className="flex shrink-0 items-center gap-1.5">
																{m.status === "pending" && (
																	<>
																		<Button type="button" variant="ghost" size="xs" className="text-muted-foreground hover:text-foreground" disabled={busy} onClick={() => void updateStatus(m.id, "dismissed")}>
																			<XIcon className="size-3" />
																			Dismiss
																		</Button>
																		<Button type="button" variant="default" size="xs" disabled={busy} onClick={() => void updateStatus(m.id, "saved")}>
																			<CheckIcon className="size-3" />
																			Save
																		</Button>
																	</>
																)}
																{m.status === "dismissed" && (
																	<Button type="button" variant="outline" size="xs" disabled={busy} onClick={() => void updateStatus(m.id, "saved")}>
																		<CheckIcon className="size-3" />
																		Save
																	</Button>
																)}
																{m.status === "saved" && (
																	<Button
																		type="button"
																		variant="ghost"
																		size="xs"
																		className="text-muted-foreground hover:text-foreground"
																		disabled={busy}
																		onClick={() => void handleDeepDive(m.id)}
																	>
																		{busy ? (
																			<Loader2Icon className="size-3 animate-spin" />
																		) : (
																			<BookOpenIcon className="size-3" />
																		)}
																		Deep dive
																	</Button>
																)}
																{m.status === "deleted" ? (
																	<Button type="button" variant="outline" size="xs" disabled={busy} onClick={() => void handleRestore(m.id)}>
																		<RotateCcwIcon className="size-3" />
																		Restore
																	</Button>
																) : (
																	<>
																		<Button type="button" variant="ghost" size="icon-xs" aria-label={`Edit ${m.concept}`} disabled={busy} onClick={() => startEdit(m)}>
																			<PencilIcon className="size-3.5" />
																		</Button>
																		<Button type="button" variant="ghost" size="icon-xs" aria-label={`Delete ${m.concept}`} disabled={busy} onClick={() => void handleDelete(m.id)}>
																			<Trash2Icon className="size-3.5" />
																		</Button>
																	</>
																)}
															</div>
														</div>

														{m.problemStatement && (cleanMistakeProvenance(m.problemStatement).text || cleanMistakeProvenance(m.problemStatement).href) && (
															<div className="space-y-1">
																<p className="font-ui text-xs font-medium text-muted-foreground">Problem</p>
																<div className="text-sm text-foreground">
																	{cleanMistakeProvenance(m.problemStatement).text && (
																		<MessageResponse>{cleanMistakeProvenance(m.problemStatement).text}</MessageResponse>
																	)}
																	{cleanMistakeProvenance(m.problemStatement).href && (
																		<a
																			href={cleanMistakeProvenance(m.problemStatement).href!}
																			className="font-ui text-xs text-primary underline"
																		>
																			Jump to message
																		</a>
																	)}
																</div>
															</div>
														)}
														<div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
															<div className="space-y-1">
																<p className="font-ui text-xs font-medium text-muted-foreground">Why it happened</p>
																<div className="text-sm text-foreground">
																	<MessageResponse>{cleanMistakeProvenance(m.whyHappened).text}</MessageResponse>
																	{cleanMistakeProvenance(m.whyHappened).href && (
																		<a href={cleanMistakeProvenance(m.whyHappened).href!} className="font-ui text-xs text-primary underline">
																			Jump to message
																		</a>
																	)}
																</div>
															</div>
															<div className="space-y-1">
																<p className="font-ui text-xs font-medium text-muted-foreground">How to avoid</p>
																<div className="text-sm text-foreground">
																	<MessageResponse>{cleanMistakeProvenance(m.howToAvoid).text}</MessageResponse>
																</div>
															</div>
														</div>
													</div>
												</div>
											)}
										</article>
									);
								})}
							</SettingsCard>
						)}
					</div>
				</main>
			</div>

			<LogMistakeDialog open={logOpen} onOpenChange={setLogOpen} onCreated={() => void fetchAll()} />
		</div>
	);
}
