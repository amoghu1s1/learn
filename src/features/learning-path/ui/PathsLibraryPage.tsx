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
	Loader2Icon,
	PaperclipIcon,
	PlusIcon,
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
			const uploadedPaths = await uploadAttachments(fileList, {
				query: "?extract=true&purpose=learning-path",
				preferExtracted: true,
			});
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
		let architectChatId: string | null = null;
		let createdPathId: string | null = null;
		try {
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
			createdPathId = created.path.id;
			if (architectChatId && (sources.length > 0 || goal.trim())) {
				// Awaited (not fire-and-forget) so failures surface instead of
				// silently opening an unprimed Architect chat.
				try {
					await apiFetch("/api/chat", {
						method: "POST",
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify({
							chatId: architectChatId,
							input: {
								type: "text",
								text: buildArchitectOpeningPrompt(trimmedTitle, goal, sources),
							},
						}),
					});
				} catch (primeErr) {
					setError(
						primeErr instanceof Error
							? `Path created, but the Architect couldn't be primed: ${primeErr.message}`
							: "Path created, but the Architect couldn't be primed.",
					);
				}
			}
			setCreateOpen(false);
			resetCreateForm();
			notifyLearningPathsChanged();
			router.push(`/paths/${encodeURIComponent(created.path.id)}`);
		} catch (err) {
			const message = err instanceof Error ? err.message : "Could not create learning path.";
			// Path creation failed after the Architect chat was minted: clean
			// the orphan chat up instead of leaving it in the chat list.
			if (architectChatId && !createdPathId) {
				try {
					await apiFetch(`/api/chats/${encodeURIComponent(architectChatId)}`, {
						method: "DELETE",
					});
				} catch (cleanupErr) {
					setCreateError(
						`${message} (also could not clean up the orphan Architect chat: ${
							cleanupErr instanceof Error ? cleanupErr.message : "unknown error"
						})`,
					);
					return;
				}
			}
			setCreateError(message);
		} finally {
			setCreating(false);
		}
	};

	const handleExportJson = async (item: LearningPathListItem) => {
		setError(null);
		try {
			const res = await apiFetch<Record<string, unknown>>(
				`/api/learning-paths/${encodeURIComponent(item.id)}/export-json`,
			);
			downloadJson(`${slugifyFilename(item.title)}.json`, res);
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
				<span className="flex min-w-0 items-center gap-1.5 font-ui text-sm font-medium text-foreground">
					<WaypointsIcon className="size-4 text-primary" />
					<span className="truncate">Learning Paths</span>
				</span>
			</TopBar>

			<main className="flex min-w-0 flex-1 flex-col overflow-y-auto px-6 py-5">
				<div className="mx-auto flex w-full max-w-7xl flex-col gap-4">
					{/* Editorial header (Twig library-view.ts) */}
					<header className="lp-lib-header">
						<div className="lp-lib-title-col">
							<h1 className="lp-editorial-title font-title text-2xl tracking-tight text-foreground">Learning Paths</h1>
							<p className="max-w-xl font-ui text-sm text-muted-foreground">
								Source-grounded curricula with ungated mastery, error watchpoints, and
								interactive generative artifacts.
							</p>
						</div>
						<Button
							type="button"
							size="sm"
							className="shrink-0"
							onClick={openCreateDialog}
						>
							<PlusIcon className="size-3.5" />
							New Path
						</Button>
					</header>

					{/* Search & Sort toolbar */}
					<div className="flex flex-wrap items-center justify-between gap-3">
						<div className="min-w-0 flex-1 sm:max-w-md">
							<input
								type="search"
								value={searchQuery}
								onChange={(e) => setSearchQuery(e.target.value)}
								placeholder="Filter paths by title, goal, source, or tag…"
								aria-label="Filter learning paths"
								className="h-9 w-full rounded-md border border-(--lh-border-subtle) bg-card px-3 font-ui text-sm text-foreground outline-none transition-[color,border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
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
						<div className="lh-enter-rise flex flex-col items-center justify-center gap-2 rounded-xl border border-(--lh-border-subtle) bg-card py-14 font-ui text-sm text-muted-foreground">
							<Loader2Icon className="size-4 animate-spin" />
							Loading learning paths…
						</div>
					) : paths.length === 0 ? (
						<div className="lp-empty-card lh-enter-rise">
							<h2 className="font-title text-xl tracking-tight text-foreground">
								Design your first source-grounded learning path
							</h2>
							<p className="max-w-lg font-ui text-sm text-muted-foreground">
								Anchor a curriculum to local PDFs, notes, syllabi, or a canonical textbook — then
								explore it in the Studio with Teach, Practice, Mistakes, and Readings linked live.
							</p>
							<Button
								type="button"
								size="sm"
								onClick={openCreateDialog}
							>
								<SparklesIcon className="size-3.5" />
								New path
							</Button>
						</div>
					) : filteredPaths.length === 0 ? (
						<div className="lp-empty-filter font-ui text-sm text-muted-foreground">
							No learning paths match this filter.
						</div>
					) : (
						<div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
							{filteredPaths.map((item) => {
								const total = Math.max(1, item.nodeCount);
								const consolidatedPct = (item.statusCounts.consolidated / total) * 100;
								const inProgressPct = (item.statusCounts.in_progress / total) * 100;
								const unstartedPct = (item.statusCounts.unstarted / total) * 100;
								const firstSpine = item.sourceSpine[0];
								const extraSpines = Math.max(0, item.sourceSpine.length - 1);

								return (
									<article key={item.id} className="lp-path-card">
										<button
											type="button"
											onClick={() => router.push(`/paths/${encodeURIComponent(item.id)}`)}
											className="lp-path-card-main"
										>
											<div className="lp-card-top">
												{firstSpine ? (
													<span className="lp-pill lp-pill-neutral">{formatSpinePill(firstSpine)}</span>
												) : (
													<span className="lp-pill lp-pill-subtle">No source spine</span>
												)}
												{extraSpines > 0 && (
													<span className="lp-pill lp-pill-subtle">+{extraSpines} more</span>
												)}
											</div>

											<h2 className="lp-card-title font-title">{item.title}</h2>

											{item.goal && <p className="lp-card-goal">{item.goal}</p>}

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

											<div className="lp-card-meta">
												<span className="lp-mono text-muted-foreground">
													{item.statusCounts.consolidated}/{item.nodeCount} consolidated ·{" "}
													{item.moduleCount ?? item.modules?.length ?? 0} mod
												</span>
												{(item.watchpointCount ?? 0) > 0 && (
													<span className="lp-pill lp-pill-error">
														{item.watchpointCount} watchpoint
														{item.watchpointCount === 1 ? "" : "s"}
													</span>
												)}
												{item.pendingPivotCount > 0 && (
													<span className="lp-pill lp-pill-warning">
														{item.pendingPivotCount} pivot
														{item.pendingPivotCount === 1 ? "" : "s"}
													</span>
												)}
											</div>
										</button>

										<footer className="lp-card-foot">
											<Button
												type="button"
												variant="ghost"
												size="xs"
												onClick={() => void handleExportJson(item)}
											>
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
					className: "fixed inset-0 z-50 flex items-center justify-center bg-background/75 p-4 backdrop-blur-xs",
				}}
				frame={
					<div className="lh-surface-dialog lh-enter-pop flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-(--lh-border-subtle) bg-card" />
				}
			>
				<form onSubmit={(e) => void handleCreate(e)} className="flex min-h-0 flex-1 flex-col">
					<div className="flex items-center justify-between gap-3 border-b border-(--lh-border-subtle) px-6 py-4">
						<div className="flex min-w-0 items-center gap-3">
							<span className="lh-surface-sunken flex size-8 shrink-0 items-center justify-center rounded-lg border border-(--lh-border-subtle) text-primary">
								<SparklesIcon className="size-4" />
							</span>
							<h2 className="font-title text-xl tracking-tight text-foreground">New learning path</h2>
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

					<div className="flex flex-1 flex-col gap-5 overflow-y-auto px-6 py-5">
						<label className="flex flex-col gap-1.5">
							<span className="font-ui text-xs font-medium text-muted-foreground">
								Title
							</span>
							<input
								type="text"
								value={title}
								onChange={(e) => setTitle(e.target.value)}
								placeholder="e.g. Operating Systems Foundations"
								className="h-9 rounded-md border border-input bg-background px-3 font-ui text-sm text-foreground outline-none transition-[color,border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
								autoFocus
							/>
						</label>

						<label className="flex flex-col gap-1.5">
							<span className="font-ui text-xs font-medium text-muted-foreground">
								Goal (optional)
							</span>
							<textarea
								value={goal}
								onChange={(e) => setGoal(e.target.value)}
								placeholder="What should this path help you understand and do?"
								rows={2}
								className="resize-y rounded-md border border-input bg-background px-3 py-2 font-ui text-sm text-foreground outline-none transition-[color,border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
							/>
						</label>

						{/* Source spine & file-linking */}
						<div className="flex flex-col gap-2.5">
							<div className="flex items-center justify-between gap-2">
								<span className="font-ui text-xs font-medium text-muted-foreground">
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
								className={`flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-dashed px-3.5 py-3 transition-colors ${
									dragArmed
										? "border-ring bg-accent/40"
										: "lh-surface-sunken border-(--lh-border-subtle)"
								}`}
							>
								<div className="flex min-w-0 items-center gap-2.5 font-ui text-xs text-muted-foreground">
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
									className="h-9 rounded-md border border-input bg-background px-2.5 font-ui text-xs text-foreground outline-none transition-[color,border-color,box-shadow] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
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
									className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 font-ui text-xs text-foreground outline-none transition-[color,border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
								/>
								<Button
									type="button"
									variant="outline"
									size="sm"
									className="h-9 shrink-0"
									onClick={handleAddManualSource}
								>
									Add
								</Button>
							</div>

							{sources.length > 0 && (
								<div className="flex flex-wrap gap-1.5 pt-0.5">
									{sources.map((entry, idx) => (
										<span
											key={`${entry.refId ?? entry.title}-${idx}`}
											className="lh-surface-sunken inline-flex max-w-full items-center gap-1.5 rounded-md border border-(--lh-border-subtle) px-2.5 py-1 font-ui text-xs text-foreground"
										>
											<span className="border-r border-(--lh-border-subtle) pr-1.5 font-mono text-xs text-muted-foreground">
												{sourceSpineKindLabel(entry)}
											</span>
											<span className="max-w-52 truncate">{entry.title}</span>
											<button
												type="button"
												aria-label={`Remove ${entry.title}`}
												onClick={() => handleRemoveSource(idx)}
												className="cursor-pointer rounded-sm text-muted-foreground outline-none transition-colors hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring/30"
											>
												<XIcon className="size-3" />
											</button>
										</span>
									))}
								</div>
							)}
						</div>

						<label className="lh-surface-sunken flex cursor-pointer items-center gap-2.5 rounded-lg border border-(--lh-border-subtle) px-3 py-2.5 font-ui text-xs text-foreground">
							<input
								type="checkbox"
								checked={launchArchitect}
								onChange={(e) => setLaunchArchitect(e.target.checked)}
								className="rounded-sm border-input accent-primary outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
							/>
							<span>Create a native Architect chat primed with my goal and linked sources</span>
						</label>

						{createError && (
							<p role="alert" className="font-ui text-xs text-destructive">
								{createError}
							</p>
						)}
					</div>

					<div className="lh-surface-sunken flex items-center justify-end gap-2 border-t border-(--lh-border-subtle) px-6 py-3.5">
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
					className: "fixed inset-0 z-50 flex items-center justify-center bg-background/75 p-4 backdrop-blur-xs",
				}}
				frame={
					<div className="lh-surface-dialog lh-enter-pop flex w-full max-w-md flex-col overflow-hidden rounded-xl border border-(--lh-border-subtle) bg-card" />
				}
			>
				<div className="flex flex-col gap-2 px-6 py-5">
					<h2 className="font-title text-xl tracking-tight text-foreground">
						Delete &ldquo;{deleteTarget?.title}&rdquo;?
					</h2>
					<p className="font-ui text-sm text-muted-foreground">
						This removes the learning path and its nodes. Your linked Teaching and Practice
						chats, Readings, and Mistakes are never deleted.
					</p>
				</div>
				<div className="lh-surface-sunken flex items-center justify-end gap-2 border-t border-(--lh-border-subtle) px-6 py-3.5">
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
