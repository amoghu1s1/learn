"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "@/client/api";
import { TopBar } from "@/components/top-bar";
import { HostDialog } from "@/components/host-dialog";
import { uploadAttachments } from "@/components/file-path-drop-zone";
import { useRouter } from "@/components/navigation";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
	DownloadIcon,
	Loader2Icon,
	PaperclipIcon,
	PlusIcon,
	SearchIcon,
	SparklesIcon,
	Trash2Icon,
	UploadIcon,
	WaypointsIcon,
	XIcon,
} from "@/components/icons";
import type {
	LearningPathDetail,
	LearningPathListItem,
	SourceSpineEntry,
} from "../contract.ts";
import {
	LEARNING_PATHS_CHANGED_EVENT,
	SOURCE_KIND_OPTIONS,
	basenameOfPath,
	downloadJson,
	formatRelativeDate,
	formatSpinePill,
	notifyLearningPathsChanged,
	slugifyFilename,
	sourceSpineKindLabel,
} from "./path-ui-helpers.ts";

type SortKey = "updated" | "title";

function buildArchitectOpeningPrompt(
	title: string,
	goal: string,
	sources: readonly SourceSpineEntry[],
): string {
	const lines: string[] = [
		`Help me design the learning path "${title}".`,
	];
	if (goal.trim()) {
		lines.push("", `Goal: ${goal.trim()}`);
	}
	if (sources.length > 0) {
		lines.push("", "Attached / linked source spine:");
		for (const s of sources) {
			const meta = [s.kind, s.author, s.edition].filter(Boolean).join(", ");
			const loc = s.refId ? ` (${s.refId})` : "";
			lines.push(`- ${s.title}${meta ? ` [${meta}]` : ""}${loc}`);
		}
		lines.push(
			"",
			"Please read the linked source files where accessible and propose an ungated curriculum with holistic, concept, contrast, skill, and checkpoint nodes.",
		);
	} else {
		lines.push(
			"",
			"No source files attached yet — please suggest canonical textbooks/references and propose an ungated curriculum with holistic, concept, contrast, skill, and checkpoint nodes.",
		);
	}
	return lines.join("\n");
}

export function PathsLibraryPage() {
	const router = useRouter();
	const [paths, setPaths] = useState<LearningPathListItem[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [searchQuery, setSearchQuery] = useState("");
	const [sortKey, setSortKey] = useState<SortKey>("updated");

	// New path creation modal state
	const [createOpen, setCreateOpen] = useState(false);
	const [title, setTitle] = useState("");
	const [goal, setGoal] = useState("");
	const [sources, setSources] = useState<SourceSpineEntry[]>([]);
	const [manualKind, setManualKind] = useState<"file" | "textbook" | "url">("file");
	const [manualValue, setManualValue] = useState("");
	const [uploadingFiles, setUploadingFiles] = useState(false);
	const [dragArmed, setDragArmed] = useState(false);
	const [launchArchitect, setLaunchArchitect] = useState(true);
	const [creating, setCreating] = useState(false);
	const [createError, setCreateError] = useState<string | null>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);

	// Delete confirmation dialog state
	const [deleteTarget, setDeleteTarget] = useState<LearningPathListItem | null>(null);
	const [deleting, setDeleting] = useState(false);

	const fetchPaths = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const res = await apiFetch<{ paths: LearningPathListItem[] }>("/api/learning-paths");
			setPaths(res.paths ?? []);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to load learning paths.");
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void fetchPaths();
	}, [fetchPaths]);

	useEffect(() => {
		const onChanged = () => {
			void fetchPaths();
		};
		window.addEventListener(LEARNING_PATHS_CHANGED_EVENT, onChanged);
		return () => window.removeEventListener(LEARNING_PATHS_CHANGED_EVENT, onChanged);
	}, [fetchPaths]);

	const filteredPaths = useMemo(() => {
		const q = searchQuery.trim().toLowerCase();
		const matching = paths.filter((p) => {
			if (!q) return true;
			const spineMatch = p.sourceSpine.some(
				(s) =>
					s.title.toLowerCase().includes(q) ||
					(s.author ?? "").toLowerCase().includes(q) ||
					(s.refId ?? "").toLowerCase().includes(q),
			);
			return (
				p.title.toLowerCase().includes(q) ||
				p.goal.toLowerCase().includes(q) ||
				spineMatch
			);
		});
		return matching.slice().sort((a, b) =>
			sortKey === "title"
				? a.title.localeCompare(b.title)
				: b.updatedAt.localeCompare(a.updatedAt),
		);
	}, [paths, searchQuery, sortKey]);

	const resetCreateForm = () => {
		setTitle("");
		setGoal("");
		setSources([]);
		setManualValue("");
		setManualKind("file");
		setCreateError(null);
		setDragArmed(false);
	};

	const openCreateDialog = () => {
		resetCreateForm();
		setCreateOpen(true);
	};

	const handleUploadFiles = async (fileList: File[]) => {
		if (fileList.length === 0 || uploadingFiles) return;
		setUploadingFiles(true);
		setCreateError(null);
		try {
			const uploadedPaths = await uploadAttachments(fileList);
			const nextEntries: SourceSpineEntry[] = uploadedPaths.map((p) => ({
				title: basenameOfPath(p),
				kind: "file",
				refId: p,
			}));
			setSources((prev) => {
				const existingRefs = new Set(prev.map((e) => e.refId).filter(Boolean));
				return [
					...prev,
					...nextEntries.filter((e) => !e.refId || !existingRefs.has(e.refId)),
				];
			});
		} catch (err) {
			setCreateError(
				err instanceof Error ? err.message : "Could not upload selected files.",
			);
		} finally {
			setUploadingFiles(false);
		}
	};

	const handleAddManualSource = () => {
		const raw = manualValue.trim();
		if (!raw) return;
		const entry: SourceSpineEntry =
			manualKind === "file"
				? { title: basenameOfPath(raw), kind: "file", refId: raw }
				: manualKind === "url"
					? { title: raw, kind: "url", refId: raw }
					: { title: raw, kind: "textbook" };
		setSources((prev) => [...prev, entry]);
		setManualValue("");
	};

	const handleRemoveSource = (index: number) => {
		setSources((prev) => prev.filter((_, i) => i !== index));
	};

	const handleCreate = async (e: React.FormEvent) => {
		e.preventDefault();
		const trimmedTitle = title.trim();
		if (!trimmedTitle) {
			setCreateError("Give your learning path a title.");
			return;
		}
		setCreating(true);
		setCreateError(null);
		try {
			let architectChatId: string | null = null;
			if (launchArchitect) {
				const chatRes = await apiFetch<{ id: string }>("/api/chats", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						title: `Architect: ${trimmedTitle}`,
						kind: "architect",
					}),
				});
				architectChatId = chatRes.id;
			}
			const created = await apiFetch<{ path: LearningPathDetail }>("/api/learning-paths", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					title: trimmedTitle,
					...(goal.trim() ? { goal: goal.trim() } : {}),
					...(sources.length > 0 ? { sourceSpine: sources } : {}),
					architectChatId,
				}),
			});
			if (architectChatId && (sources.length > 0 || goal.trim())) {
				// Fire-and-forget initial context message so the native Architect chat opens primed
				void apiFetch("/api/chat", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						chatId: architectChatId,
						input: {
							type: "text",
							text: buildArchitectOpeningPrompt(trimmedTitle, goal, sources),
						},
					}),
				}).catch(() => {});
			}
			setCreateOpen(false);
			resetCreateForm();
			notifyLearningPathsChanged();
			router.push(`/paths/${encodeURIComponent(created.path.id)}`);
		} catch (err) {
			setCreateError(
				err instanceof Error ? err.message : "Could not create learning path.",
			);
		} finally {
			setCreating(false);
		}
	};

	const handleExportJson = async (item: LearningPathListItem) => {
		setError(null);
		try {
			const res = await apiFetch<{ path: LearningPathDetail }>(
				`/api/learning-paths/${encodeURIComponent(item.id)}`,
			);
			downloadJson(`${slugifyFilename(item.title)}.json`, res.path);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not export learning path JSON.");
		}
	};

	const confirmDelete = async () => {
		if (!deleteTarget) return;
		setDeleting(true);
		setError(null);
		try {
			await apiFetch(`/api/learning-paths/${encodeURIComponent(deleteTarget.id)}`, {
				method: "DELETE",
			});
			setPaths((prev) => prev.filter((item) => item.id !== deleteTarget.id));
			setDeleteTarget(null);
			notifyLearningPathsChanged();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not delete learning path.");
		} finally {
			setDeleting(false);
		}
	};

	return (
		<div className="flex h-dvh min-w-0 flex-col bg-background">
			<TopBar>
				<div className="flex min-w-0 flex-1 items-center gap-2">
					<WaypointsIcon className="size-4 shrink-0 text-muted-foreground" />
					<span className="truncate font-title text-xl font-bold text-foreground">
						Learning Paths
					</span>
				</div>
			</TopBar>

			<main className="flex min-w-0 flex-1 flex-col overflow-y-auto px-5 py-6 sm:px-8">
				<div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
					{/* Editorial header (Twig library-view.ts) */}
					<header className="flex flex-wrap items-end justify-between gap-4 border-b border-(--lh-border-subtle) pb-4">
						<div className="flex flex-col gap-1">
							<h1 className="font-title text-2xl font-bold tracking-tight text-(--lh-ink-code)">
								Learning Paths
							</h1>
							<p className="font-ui text-sm text-muted-foreground">
								Source-grounded curricula with ungated mastery, error watchpoints, and
								interactive generative artifacts.
							</p>
						</div>
						<Button type="button" size="sm" onClick={openCreateDialog}>
							<PlusIcon className="size-3.5" />
							New Path
						</Button>
					</header>

					{/* Search & Sort toolbar */}
					<div className="flex flex-wrap items-center justify-between gap-3">
						<div className="relative min-w-0 flex-1 sm:max-w-md">
							<SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
							<input
								type="search"
								value={searchQuery}
								onChange={(e) => setSearchQuery(e.target.value)}
								placeholder="Filter paths by title, goal, source, or tag..."
								aria-label="Filter learning paths"
								className="h-9 w-full rounded-md border border-(--lh-border-subtle) bg-(--lh-surface-sunken) pr-3 pl-9 font-ui text-sm text-foreground outline-none transition-colors focus:border-(--lh-accent)"
							/>
						</div>
						<SegmentedControl<SortKey>
							ariaLabel="Sort learning paths"
							value={sortKey}
							onChange={setSortKey}
							options={[
								{ value: "updated", label: "Recently updated" },
								{ value: "title", label: "Title A–Z" },
							]}
						/>
					</div>

					{error && (
						<div
							role="alert"
							className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 font-ui text-sm text-destructive"
						>
							{error}
						</div>
					)}

					{loading ? (
						<div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-border bg-card py-14 font-ui text-sm text-muted-foreground">
							<Loader2Icon className="size-4 animate-spin" />
							Loading learning paths…
						</div>
					) : paths.length === 0 ? (
						<div className="flex flex-col items-start gap-3 rounded-xl border border-border bg-card p-7">
							<h2 className="font-serif text-xl font-medium text-foreground">
								Design your first source-grounded learning path
							</h2>
							<p className="max-w-lg font-ui text-sm text-muted-foreground">
								Anchor a curriculum to local PDFs, notes, syllabi, or a canonical textbook — then
								explore it in the Studio with Teach, Practice, Mistakes, and Readings linked live.
							</p>
							<Button type="button" size="sm" onClick={openCreateDialog}>
								<SparklesIcon className="size-3.5" />
								New path
							</Button>
						</div>
					) : filteredPaths.length === 0 ? (
						<div className="rounded-lg border border-dashed border-border bg-muted/40 p-5 font-ui text-sm text-muted-foreground">
							No learning paths match this filter.
						</div>
					) : (
						<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
							{filteredPaths.map((item) => {
								const total = Math.max(1, item.nodeCount);
								const consolidatedPct = (item.statusCounts.consolidated / total) * 100;
								const inProgressPct = (item.statusCounts.in_progress / total) * 100;
								const unstartedPct = (item.statusCounts.unstarted / total) * 100;
								const firstSpine = item.sourceSpine[0];
								const extraSpines = Math.max(0, item.sourceSpine.length - 1);

								return (
									<article
										key={item.id}
										className="flex flex-col overflow-hidden rounded-xl border border-(--lh-border-subtle) bg-card transition-colors hover:border-(--lh-accent)"
									>
										<button
											type="button"
											onClick={() => router.push(`/paths/${encodeURIComponent(item.id)}`)}
											className="flex flex-1 cursor-pointer flex-col gap-2.5 p-4 text-left"
										>
											<div className="flex flex-wrap items-center gap-1.5">
												{firstSpine ? (
													<span className="max-w-full truncate rounded-full border border-(--lh-border-subtle) bg-card px-2.5 py-0.5 font-mono text-xs font-semibold text-foreground">
														{formatSpinePill(firstSpine)}
													</span>
												) : (
													<span className="rounded-full border border-(--lh-border-subtle) bg-card px-2.5 py-0.5 font-mono text-xs text-muted-foreground">
														No source spine
													</span>
												)}
												{extraSpines > 0 && (
													<span className="rounded-full border border-(--lh-border-subtle) bg-background px-2 py-0.5 font-mono text-xs text-muted-foreground">
														+{extraSpines} more
													</span>
												)}
											</div>

											<h2 className="font-title text-base font-bold leading-snug text-(--lh-ink-code)">
												{item.title}
											</h2>

											{item.goal && (
												<p className="line-clamp-2 font-ui text-sm text-muted-foreground">
													{item.goal}
												</p>
											)}

											{/* Honest segmented distribution bar (zero percentage pressure) */}
											<div
												className="lp-dist-strip mt-auto"
												aria-label={`${item.statusCounts.consolidated} consolidated, ${item.statusCounts.in_progress} in progress, ${item.statusCounts.unstarted} unstarted`}
											>
												{consolidatedPct > 0 && (
													<span
														className="lp-dist-seg is-consolidated"
														style={{ width: `${consolidatedPct}%` }}
													/>
												)}
												{inProgressPct > 0 && (
													<span
														className="lp-dist-seg is-progress"
														style={{ width: `${inProgressPct}%` }}
													/>
												)}
												{unstartedPct > 0 && (
													<span
														className="lp-dist-seg is-unstarted"
														style={{ width: `${unstartedPct}%` }}
													/>
												)}
											</div>

											<div className="flex flex-wrap items-center gap-1.5 pt-0.5">
												<span className="font-mono text-xs text-muted-foreground">
													{item.statusCounts.consolidated}/{item.nodeCount} consolidated ·{" "}
													{formatRelativeDate(item.updatedAt)}
												</span>
												{item.pendingPivotCount > 0 && (
													<span className="rounded-full border border-warning/45 bg-(--lh-surface-sunken) px-2 py-0.5 font-mono text-xs font-semibold text-warning">
														{item.pendingPivotCount} pivot
														{item.pendingPivotCount === 1 ? "" : "s"}
													</span>
												)}
											</div>
										</button>

										<footer className="flex items-center justify-end gap-1 border-t border-(--lh-border-subtle) bg-(--lh-surface-sunken) px-3 py-2">
											<Button
												type="button"
												variant="ghost"
												size="xs"
												onClick={() => void handleExportJson(item)}
											>
												<DownloadIcon className="size-3" />
												Export JSON
											</Button>
											<a
												href={`/api/learning-paths/${encodeURIComponent(item.id)}/export`}
												className="inline-flex h-6 items-center gap-1 rounded-md px-2 font-ui text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
											>
												Export MD
											</a>
											<Button
												type="button"
												variant="ghost"
												size="xs"
												aria-label={`Delete ${item.title}`}
												onClick={() => setDeleteTarget(item)}
												className="text-muted-foreground hover:text-destructive"
											>
												<Trash2Icon className="size-3" />
												Delete
											</Button>
										</footer>
									</article>
								);
							})}
						</div>
					)}
				</div>
			</main>

			{/* New Learning Path Dialog with file-linking / source-attachment support */}
			<HostDialog
				open={createOpen}
				onClose={() => {
					if (creating) return "blocked";
					setCreateOpen(false);
					return "closed";
				}}
				aria-label="New learning path"
				backdropProps={{
					className: "fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4",
				}}
				frame={
					<div className="lh-surface-dialog flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-border bg-card" />
				}
			>
				<form onSubmit={(e) => void handleCreate(e)} className="flex min-h-0 flex-1 flex-col">
					<div className="flex items-center justify-between gap-2 border-b border-border px-5 py-4">
						<div className="flex items-center gap-2">
							<SparklesIcon className="size-4 text-primary" />
							<h2 className="font-serif text-lg font-medium text-foreground">New learning path</h2>
						</div>
						<Button
							type="button"
							variant="ghost"
							size="icon-xs"
							aria-label="Close dialog"
							disabled={creating}
							onClick={() => setCreateOpen(false)}
						>
							<XIcon className="size-4" />
						</Button>
					</div>

					<div className="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
						<label className="flex flex-col gap-1.5">
							<span className="font-ui text-xs font-medium uppercase tracking-wide text-muted-foreground">
								Title
							</span>
							<input
								type="text"
								value={title}
								onChange={(e) => setTitle(e.target.value)}
								placeholder="e.g. Operating Systems Foundations"
								className="h-9 rounded-md border border-border bg-background px-3 font-ui text-sm text-foreground outline-none focus:border-primary"
								autoFocus
							/>
						</label>

						<label className="flex flex-col gap-1.5">
							<span className="font-ui text-xs font-medium uppercase tracking-wide text-muted-foreground">
								Goal (optional)
							</span>
							<textarea
								value={goal}
								onChange={(e) => setGoal(e.target.value)}
								placeholder="What should this path help you understand and do?"
								rows={2}
								className="rounded-md border border-border bg-background px-3 py-2 font-ui text-sm text-foreground outline-none focus:border-primary"
							/>
						</label>

						{/* Source spine & file-linking */}
						<div className="flex flex-col gap-2.5">
							<div className="flex items-center justify-between gap-2">
								<span className="font-ui text-xs font-medium uppercase tracking-wide text-muted-foreground">
									Linked files & source spine
								</span>
								<span className="font-mono text-xs text-muted-foreground">
									{sources.length} attached
								</span>
							</div>

							{/* Drop zone + upload button */}
							<div
								onDragOver={(e) => {
									e.preventDefault();
									setDragArmed(true);
								}}
								onDragLeave={(e) => {
									const related = e.relatedTarget as Node | null;
									if (related && e.currentTarget.contains(related)) return;
									setDragArmed(false);
								}}
								onDrop={(e) => {
									e.preventDefault();
									setDragArmed(false);
									const files = Array.from(e.dataTransfer.files);
									void handleUploadFiles(files);
								}}
								className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed px-3 py-2.5 transition-colors ${
									dragArmed
										? "border-primary bg-primary/5"
										: "border-border bg-muted/40"
								}`}
							>
								<div className="flex min-w-0 items-center gap-2 font-ui text-xs text-muted-foreground">
									<UploadIcon className="size-4 shrink-0" />
									<span className="truncate">
										{uploadingFiles
											? "Uploading files…"
											: "Drop PDFs, notes, or syllabi here"}
									</span>
								</div>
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
									disabled={uploadingFiles}
									onClick={() => fileInputRef.current?.click()}
								>
									{uploadingFiles ? (
										<Loader2Icon className="size-3.5 animate-spin" />
									) : (
										<PaperclipIcon className="size-3.5" />
									)}
									Attach files
								</Button>
							</div>

							{/* Manual path / textbook / URL entry */}
							<div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
								<select
									value={manualKind}
									onChange={(e) =>
										setManualKind(e.target.value as "file" | "textbook" | "url")
									}
									aria-label="Source type"
									className="h-9 rounded-md border border-border bg-background px-2 font-ui text-xs text-foreground outline-none focus:border-primary"
								>
									{SOURCE_KIND_OPTIONS.map((opt) => (
										<option key={opt.value} value={opt.value}>
											{opt.label}
										</option>
									))}
								</select>
								<input
									type="text"
									value={manualValue}
									onChange={(e) => setManualValue(e.target.value)}
									onKeyDown={(e) => {
										if (e.key === "Enter") {
											e.preventDefault();
											handleAddManualSource();
										}
									}}
									placeholder={
										manualKind === "file"
											? "/path/to/syllabus.pdf or textbook.md"
											: manualKind === "url"
												? "https://..."
												: "e.g. OSTEP (Arpaci-Dusseau)"
									}
									className="h-9 min-w-0 flex-1 rounded-md border border-border bg-background px-3 font-ui text-xs text-foreground outline-none focus:border-primary"
								/>
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={handleAddManualSource}
								>
									Add
								</Button>
							</div>

							{sources.length > 0 && (
								<div className="flex flex-wrap gap-1.5 pt-1">
									{sources.map((entry, idx) => (
										<span
											key={`${entry.refId ?? entry.title}-${idx}`}
											className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 font-ui text-xs text-foreground"
										>
											<span className="font-mono text-xs text-muted-foreground">
												{sourceSpineKindLabel(entry)}
											</span>
											<span className="max-w-52 truncate">{entry.title}</span>
											<button
												type="button"
												aria-label={`Remove ${entry.title}`}
												onClick={() => handleRemoveSource(idx)}
												className="cursor-pointer rounded-full text-muted-foreground transition-colors hover:text-destructive"
											>
												<XIcon className="size-3" />
											</button>
										</span>
									))}
								</div>
							)}
						</div>

						<label className="flex cursor-pointer items-center gap-2 font-ui text-xs text-muted-foreground">
							<input
								type="checkbox"
								checked={launchArchitect}
								onChange={(e) => setLaunchArchitect(e.target.checked)}
								className="rounded-sm border-border accent-primary"
							/>
							Create a native Architect chat primed with my goal and linked sources
						</label>

						{createError && (
							<p role="alert" className="font-ui text-xs text-destructive">
								{createError}
							</p>
						)}
					</div>

					<div className="flex items-center justify-end gap-2 border-t border-border bg-muted/40 px-5 py-3">
						<Button
							type="button"
							variant="ghost"
							size="sm"
							disabled={creating}
							onClick={() => setCreateOpen(false)}
						>
							Cancel
						</Button>
						<Button type="submit" size="sm" disabled={creating || uploadingFiles}>
							{creating && <Loader2Icon className="size-3.5 animate-spin" />}
							Create path
						</Button>
					</div>
				</form>
			</HostDialog>

			{/* Delete Confirmation Dialog */}
			<HostDialog
				open={deleteTarget !== null}
				onClose={() => {
					if (deleting) return "blocked";
					setDeleteTarget(null);
					return "closed";
				}}
				aria-label="Delete learning path"
				backdropProps={{
					className: "fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4",
				}}
				frame={
					<div className="lh-surface-dialog flex w-full max-w-md flex-col gap-4 rounded-xl border border-border bg-card p-5" />
				}
			>
				<div className="flex flex-col gap-2">
					<h2 className="font-serif text-lg font-medium text-foreground">
						Delete &ldquo;{deleteTarget?.title}&rdquo;?
					</h2>
					<p className="font-ui text-sm text-muted-foreground">
						This removes the learning path and its nodes. Your linked Teaching and Practice
						chats, Readings, and Mistakes are never deleted.
					</p>
				</div>
				<div className="flex items-center justify-end gap-2">
					<Button
						type="button"
						variant="ghost"
						size="sm"
						disabled={deleting}
						onClick={() => setDeleteTarget(null)}
					>
						Cancel
					</Button>
					<Button
						type="button"
						variant="destructive"
						size="sm"
						disabled={deleting}
						onClick={() => void confirmDelete()}
					>
						{deleting && <Loader2Icon className="size-3.5 animate-spin" />}
						Delete path
					</Button>
				</div>
			</HostDialog>
		</div>
	);
}
