"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/client/api";
import { TopBar } from "@/components/top-bar";
import { SettingsCard } from "@/components/settings/controls";
import { Link, useRouter } from "@/components/navigation";
import { Button } from "@/components/ui/button";
import {
	ArrowRightIcon,
	Loader2Icon,
	MapIcon,
	PlusIcon,
	SparklesIcon,
	Trash2Icon,
	XIcon,
} from "@/components/icons";
import { cn } from "@/lib/utils";
import type { LearningPathDetail, LearningPathListItem } from "../contract.ts";
import {
	LEARNING_PATHS_CHANGED_EVENT,
	formatRelativeDate,
	notifyLearningPathsChanged,
} from "./path-ui-helpers.ts";

export function PathsLibraryPage() {
	const router = useRouter();
	const [paths, setPaths] = useState<LearningPathListItem[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [busyId, setBusyId] = useState<string | null>(null);

	// Inline "+ New Path" form state
	const [createOpen, setCreateOpen] = useState(false);
	const [title, setTitle] = useState("");
	const [goal, setGoal] = useState("");
	const [sourceTitle, setSourceTitle] = useState("");
	const [launchArchitect, setLaunchArchitect] = useState(true);
	const [creating, setCreating] = useState(false);
	const [createError, setCreateError] = useState<string | null>(null);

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
					...(sourceTitle.trim() ? { sourceSpine: [{ title: sourceTitle.trim() }] } : {}),
					architectChatId,
				}),
			});
			setTitle("");
			setGoal("");
			setSourceTitle("");
			setCreateOpen(false);
			notifyLearningPathsChanged();
			router.push(`/paths/${encodeURIComponent(created.path.id)}`);
		} catch (err) {
			setCreateError(err instanceof Error ? err.message : "Could not create learning path.");
		} finally {
			setCreating(false);
		}
	};

	const handleDelete = async (id: string, pathTitle: string) => {
		if (!window.confirm(`Delete "${pathTitle}" and its nodes? Linked chats will be kept.`)) {
			return;
		}
		setBusyId(id);
		setError(null);
		try {
			await apiFetch(`/api/learning-paths/${encodeURIComponent(id)}`, { method: "DELETE" });
			setPaths((prev) => prev.filter((item) => item.id !== id));
			notifyLearningPathsChanged();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not delete learning path.");
		} finally {
			setBusyId(null);
		}
	};

	return (
		<div className="flex h-dvh min-w-0 flex-col bg-background">
			<TopBar>
				<div className="flex min-w-0 flex-1 items-center justify-between gap-3">
					<div className="flex min-w-0 items-center gap-2">
						<MapIcon className="size-4 shrink-0 text-muted-foreground" />
						<h1 className="truncate font-serif text-lg font-medium text-foreground">
							Learning Paths
						</h1>
					</div>
					<Button
						type="button"
						variant={createOpen ? "ghost" : "outline"}
						size="sm"
						onClick={() => {
							setCreateError(null);
							setCreateOpen((open) => !open);
						}}
					>
						{createOpen ? <XIcon className="size-3.5" /> : <PlusIcon className="size-3.5" />}
						{createOpen ? "Cancel" : "+ New Path"}
					</Button>
				</div>
			</TopBar>

			<main className="flex min-w-0 flex-1 flex-col overflow-y-auto px-4 py-5 sm:px-6">
				<div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
					{createOpen && (
						<SettingsCard className="p-4">
							<form onSubmit={(e) => void handleCreate(e)} className="flex flex-col gap-3">
								<div className="flex items-center gap-2">
									<SparklesIcon className="size-4 text-primary" />
									<h2 className="font-serif text-base font-medium text-foreground">
										New Learning Path
									</h2>
								</div>
								<label className="flex flex-col gap-1">
									<span className="font-ui text-xs font-medium text-foreground">Title</span>
									<input
										type="text"
										value={title}
										onChange={(e) => setTitle(e.target.value)}
										placeholder="e.g. Operating Systems Foundations"
										className="h-9 rounded-md border border-border bg-background px-3 font-ui text-sm text-foreground outline-none focus:border-primary"
										autoFocus
									/>
								</label>
								<label className="flex flex-col gap-1">
									<span className="font-ui text-xs font-medium text-foreground">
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
								<label className="flex flex-col gap-1">
									<span className="font-ui text-xs font-medium text-foreground">
										Canonical source spine (optional)
									</span>
									<input
										type="text"
										value={sourceTitle}
										onChange={(e) => setSourceTitle(e.target.value)}
										placeholder="e.g. OSTEP (Arpaci-Dusseau)"
										className="h-9 rounded-md border border-border bg-background px-3 font-ui text-sm text-foreground outline-none focus:border-primary"
									/>
								</label>
								<label className="flex cursor-pointer items-center gap-2 font-ui text-xs text-muted-foreground">
									<input
										type="checkbox"
										checked={launchArchitect}
										onChange={(e) => setLaunchArchitect(e.target.checked)}
										className="rounded-sm border-border accent-primary"
									/>
									Create a native Architect chat to design the curriculum with me
								</label>
								{createError && (
									<p className="font-ui text-xs text-destructive">{createError}</p>
								)}
								<div className="flex items-center justify-end gap-2 pt-1">
									<Button
										type="button"
										variant="ghost"
										size="sm"
										disabled={creating}
										onClick={() => setCreateOpen(false)}
									>
										Cancel
									</Button>
									<Button type="submit" size="sm" disabled={creating}>
										{creating && <Loader2Icon className="size-3.5 animate-spin" />}
										Create Path
									</Button>
								</div>
							</form>
						</SettingsCard>
					)}

					{error && (
						<div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 font-ui text-xs text-destructive">
							{error}
						</div>
					)}

					{loading ? (
						<SettingsCard className="py-10 text-center font-ui text-xs text-muted-foreground">
							<Loader2Icon className="mx-auto mb-2 size-4 animate-spin" />
							Loading learning paths…
						</SettingsCard>
					) : paths.length === 0 ? (
						<SettingsCard className="flex flex-col items-center gap-2 py-12 text-center">
							<MapIcon className="size-6 text-muted-foreground" />
							<p className="font-serif text-base text-foreground">No learning paths yet</p>
							<p className="max-w-md font-ui text-xs text-muted-foreground">
								Build an ungated curriculum anchored in a canonical source, with holistic maps,
								contrast nodes, and live links to your Teach, Practice, Mistakes, and Readings.
							</p>
							<Button
								type="button"
								variant="outline"
								size="sm"
								className="mt-2"
								onClick={() => setCreateOpen(true)}
							>
								<PlusIcon className="size-3.5" />
								New Path
							</Button>
						</SettingsCard>
					) : (
						<div className="grid gap-3 sm:grid-cols-2">
							{paths.map((item) => {
								const total = Math.max(item.nodeCount, 1);
								const consolidatedPct = Math.round(
									(item.statusCounts.consolidated / total) * 100,
								);
								const inProgressPct = Math.round(
									(item.statusCounts.in_progress / total) * 100,
								);
								return (
									<SettingsCard
										key={item.id}
										className="flex flex-col justify-between gap-3 p-4 transition-colors hover:border-foreground/30"
									>
										<div className="flex flex-col gap-2">
											<div className="flex items-start justify-between gap-2">
												<Link
													href={`/paths/${encodeURIComponent(item.id)}`}
													className="min-w-0 flex-1 font-serif text-base font-medium text-foreground transition-colors hover:text-primary"
												>
													{item.title}
												</Link>
												<Button
													type="button"
													variant="ghost"
													size="icon-xs"
													disabled={busyId === item.id}
													aria-label={`Delete ${item.title}`}
													onClick={() => void handleDelete(item.id, item.title)}
												>
													{busyId === item.id ? (
														<Loader2Icon className="size-3.5 animate-spin" />
													) : (
														<Trash2Icon className="size-3.5 text-muted-foreground hover:text-destructive" />
													)}
												</Button>
											</div>
											{item.goal && (
												<p className="line-clamp-2 font-ui text-xs text-muted-foreground">
													{item.goal}
												</p>
											)}
											{item.sourceSpine.length > 0 && (
												<p className="truncate font-ui text-xs text-muted-foreground">
													Spine: {item.sourceSpine.map((s) => s.title).join(" · ")}
												</p>
											)}
										</div>

										<div className="flex flex-col gap-2">
											{/* Ungated epistemic status bar: zero streaks or due dates */}
											<div className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted">
												{consolidatedPct > 0 && (
													<div
														className="h-full bg-primary transition-all"
														style={{ width: `${consolidatedPct}%` }}
													/>
												)}
												{inProgressPct > 0 && (
													<div
														className="h-full bg-foreground/40 transition-all"
														style={{ width: `${inProgressPct}%` }}
													/>
												)}
											</div>
											<div className="flex flex-wrap items-center justify-between gap-2 font-ui text-xs text-muted-foreground">
												<span>
													{item.statusCounts.consolidated} consolidated ·{" "}
													{item.statusCounts.in_progress} in progress ·{" "}
													{item.statusCounts.unstarted} unstarted
												</span>
												{item.pendingPivotCount > 0 && (
													<span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-medium text-primary">
														{item.pendingPivotCount} pivot
														{item.pendingPivotCount === 1 ? "" : "s"}
													</span>
												)}
											</div>
											<div className="flex items-center justify-between border-t border-border pt-2 font-ui text-xs">
												<span className="text-muted-foreground">
													Updated {formatRelativeDate(item.updatedAt)}
												</span>
												<Link
													href={`/paths/${encodeURIComponent(item.id)}`}
													className={cn(
														"inline-flex items-center gap-1 font-medium text-foreground transition-colors hover:text-primary",
													)}
												>
													Open Studio
													<ArrowRightIcon className="size-3.5" />
												</Link>
											</div>
										</div>
									</SettingsCard>
								);
							})}
						</div>
					)}
				</div>
			</main>
		</div>
	);
}
