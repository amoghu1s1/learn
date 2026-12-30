"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/client/api";
import { Link, useRouter } from "@/components/navigation";
import { Button } from "@/components/ui/button";
import {
	AlertTriangleIcon,
	BookOpenIcon,
	CheckIcon,
	DumbbellIcon,
	FilePlus2Icon,
	FileTextIcon,
	Loader2Icon,
	MessageSquareIcon,
	PlusIcon,
	SparklesIcon,
	XIcon,
} from "@/components/icons";
import { cn } from "@/lib/utils";
import {
	NODE_STATUSES,
	type LearningPathArtifactRecord,
	type LearningPathNodeRecord,
	type NodeCommandCenter as NodeCommandCenterData,
	type NodeStatus,
} from "../contract.ts";
import {
	ARTIFACT_KIND_OPTIONS,
	NODE_STATUS_LABEL,
	NODE_TYPE_LABEL,
	formatRelativeDate,
	nodeStatusBadgeClass,
	nodeTypeBadgeClass,
	summarizeRungs,
} from "./path-ui-helpers.ts";

export interface NodeCommandCenterProps {
	readonly pathId: string;
	readonly nodeId: string;
	readonly onClose: () => void;
	readonly onPathMutated: () => void;
}

export function NodeCommandCenter({
	pathId,
	nodeId,
	onClose,
	onPathMutated,
}: NodeCommandCenterProps) {
	const router = useRouter();
	const [data, setData] = useState<NodeCommandCenterData | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [busyAction, setBusyAction] = useState<string | null>(null);

	// "+ Add Artifact" form
	const [artifactOpen, setArtifactOpen] = useState(false);
	const [artifactKind, setArtifactKind] = useState("retrieval_cue");
	const [artifactTitle, setArtifactTitle] = useState("");
	const [artifactContent, setArtifactContent] = useState("");

	const loadCommandCenter = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const res = await apiFetch<{ commandCenter: NodeCommandCenterData }>(
				`/api/learning-paths/${encodeURIComponent(pathId)}/nodes/${encodeURIComponent(nodeId)}/command-center`,
			);
			setData(res.commandCenter);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to load node command center.");
		} finally {
			setLoading(false);
		}
	}, [pathId, nodeId]);

	useEffect(() => {
		void loadCommandCenter();
	}, [loadCommandCenter]);

	const handleStatusChange = async (status: NodeStatus) => {
		if (!data || data.node.status === status) return;
		setBusyAction(`status:${status}`);
		setError(null);
		try {
			const res = await apiFetch<{ node: LearningPathNodeRecord }>(
				`/api/learning-paths/${encodeURIComponent(pathId)}/nodes/${encodeURIComponent(nodeId)}`,
				{
					method: "PATCH",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ status }),
				},
			);
			setData((prev) => (prev ? { ...prev, node: res.node } : prev));
			onPathMutated();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not update node status.");
		} finally {
			setBusyAction(null);
		}
	};

	const handleStartChat = async (kind: "teach" | "practice") => {
		setBusyAction(`chat:${kind}`);
		setError(null);
		try {
			const res = await apiFetch<{ chat: { id: string; title: string } }>(
				`/api/learning-paths/${encodeURIComponent(pathId)}/nodes/${encodeURIComponent(nodeId)}/start-chat`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ kind }),
				},
			);
			onPathMutated();
			router.push(`/chat/${encodeURIComponent(res.chat.id)}`);
		} catch (err) {
			setError(err instanceof Error ? err.message : `Could not start ${kind} chat.`);
			setBusyAction(null);
		}
	};

	const handleGeneratePrimer = async () => {
		if (!data) return;
		setBusyAction("primer");
		setError(null);
		try {
			const res = await apiFetch<{ reading: { id: string } }>("/api/readings?async=true", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					kind: "primer",
					pathNodeId: data.node.id,
					topic: data.node.title,
				}),
			});
			await loadCommandCenter();
			if (res.reading?.id) {
				router.push(`/readings/${encodeURIComponent(res.reading.id)}`);
			}
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not generate primer reading.");
		} finally {
			setBusyAction(null);
		}
	};

	const handleResolvePivot = async (pivotId: string, decision: "accepted" | "dismissed") => {
		setBusyAction(`pivot:${pivotId}`);
		setError(null);
		try {
			await apiFetch(
				`/api/learning-paths/${encodeURIComponent(pathId)}/pivots/${encodeURIComponent(pivotId)}/resolve`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ decision, insertProposedNode: decision === "accepted" }),
				},
			);
			await loadCommandCenter();
			onPathMutated();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not resolve pivot.");
		} finally {
			setBusyAction(null);
		}
	};

	const handleAddArtifact = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!artifactTitle.trim()) {
			setError("Artifact title is required.");
			return;
		}
		setBusyAction("artifact");
		setError(null);
		try {
			const res = await apiFetch<{ artifact: LearningPathArtifactRecord }>(
				`/api/learning-paths/${encodeURIComponent(pathId)}/nodes/${encodeURIComponent(nodeId)}/artifacts`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						kind: artifactKind,
						title: artifactTitle.trim(),
						contentMd: artifactContent.trim(),
					}),
				},
			);
			setData((prev) =>
				prev ? { ...prev, artifacts: [res.artifact, ...prev.artifacts] } : prev,
			);
			setArtifactTitle("");
			setArtifactContent("");
			setArtifactOpen(false);
			onPathMutated();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not save artifact.");
		} finally {
			setBusyAction(null);
		}
	};

	return (
		<aside
			aria-label="Node Command Center"
			data-testid="node-command-center"
			className="flex h-full w-full max-w-md shrink-0 flex-col border-l border-border bg-card"
		>
			{/* Header */}
			<div className="flex items-start justify-between gap-2 border-b border-border px-4 py-3">
				<div className="min-w-0 flex-1">
					{data ? (
						<div className="flex flex-col gap-1">
							<div className="flex flex-wrap items-center gap-1.5">
								<span
									className={cn(
										"rounded-full border px-2 py-0.5 font-ui text-xs font-medium uppercase tracking-wide",
										nodeTypeBadgeClass(data.node.type),
									)}
								>
									{NODE_TYPE_LABEL[data.node.type]}
								</span>
								<span className="font-ui text-xs text-muted-foreground">
									Module {data.node.moduleIdx + 1} · Node {data.node.nodeIdx + 1}
								</span>
							</div>
							<h2 className="font-serif text-lg font-medium leading-snug text-foreground">
								{data.node.title}
							</h2>
						</div>
					) : (
						<span className="font-ui text-xs text-muted-foreground">Node Command Center</span>
					)}
				</div>
				<Button
					type="button"
					variant="ghost"
					size="icon-xs"
					aria-label="Close command center"
					onClick={onClose}
				>
					<XIcon className="size-4" />
				</Button>
			</div>

			{/* Body */}
			<div className="flex flex-1 flex-col gap-5 overflow-y-auto px-4 py-4">
				{error && (
					<div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 font-ui text-xs text-destructive">
						{error}
					</div>
				)}

				{loading ? (
					<div className="flex items-center justify-center gap-2 py-12 font-ui text-xs text-muted-foreground">
						<Loader2Icon className="size-4 animate-spin" />
						Loading node details…
					</div>
				) : !data ? (
					<p className="py-8 text-center font-ui text-xs text-muted-foreground">
						Node data unavailable.
					</p>
				) : (
					<>
						{/* Status Selector (ungated) */}
						<section className="flex flex-col gap-2">
							<h3 className="font-ui text-xs font-medium uppercase tracking-wide text-muted-foreground">
								Status (ungated)
							</h3>
							<div className="flex flex-wrap gap-1.5">
								{NODE_STATUSES.map((status) => {
									const active = data.node.status === status;
									return (
										<button
											key={status}
											type="button"
											disabled={busyAction !== null}
											onClick={() => void handleStatusChange(status)}
											className={cn(
												"cursor-pointer rounded-full border px-2.5 py-1 font-ui text-xs font-medium transition-colors disabled:cursor-default",
												active
													? nodeStatusBadgeClass(status)
													: "border-border bg-background text-muted-foreground hover:text-foreground",
											)}
										>
											{NODE_STATUS_LABEL[status]}
										</button>
									);
								})}
							</div>
						</section>

						{/* Goal / Anchor / Pre-Read */}
						{(data.node.goal || data.node.anchor || data.node.preRead) && (
							<section className="flex flex-col gap-2 rounded-lg border border-border bg-background p-3">
								{data.node.goal && (
									<div>
										<div className="font-ui text-xs font-medium text-muted-foreground">Goal</div>
										<p className="mt-0.5 font-ui text-xs leading-relaxed text-foreground">
											{data.node.goal}
										</p>
									</div>
								)}
								{data.node.anchor && (
									<div>
										<div className="font-ui text-xs font-medium text-muted-foreground">
											Source anchor
										</div>
										<p className="mt-0.5 font-ui text-xs text-foreground">{data.node.anchor}</p>
									</div>
								)}
								{data.node.preRead && (
									<div>
										<div className="font-ui text-xs font-medium text-muted-foreground">
											Pre-read
										</div>
										<p className="mt-0.5 font-ui text-xs text-foreground">{data.node.preRead}</p>
									</div>
								)}
							</section>
						)}

						{/* Quick Launchers */}
						<section className="flex flex-col gap-2">
							<h3 className="font-ui text-xs font-medium uppercase tracking-wide text-muted-foreground">
								Launch
							</h3>
							<div className="grid grid-cols-3 gap-2">
								<Button
									type="button"
									variant="default"
									size="sm"
									disabled={busyAction !== null}
									onClick={() => void handleStartChat("teach")}
									className="w-full"
								>
									{busyAction === "chat:teach" ? (
										<Loader2Icon className="size-3.5 animate-spin" />
									) : (
										<MessageSquareIcon className="size-3.5" />
									)}
									Start Teach
								</Button>
								<Button
									type="button"
									variant="outline"
									size="sm"
									disabled={busyAction !== null}
									onClick={() => void handleStartChat("practice")}
									className="w-full"
								>
									{busyAction === "chat:practice" ? (
										<Loader2Icon className="size-3.5 animate-spin" />
									) : (
										<DumbbellIcon className="size-3.5" />
									)}
									Start Practice
								</Button>
								<Button
									type="button"
									variant="outline"
									size="sm"
									disabled={busyAction !== null}
									onClick={() => void handleGeneratePrimer()}
									className="w-full"
								>
									{busyAction === "primer" ? (
										<Loader2Icon className="size-3.5 animate-spin" />
									) : (
										<BookOpenIcon className="size-3.5" />
									)}
									Primer
								</Button>
							</div>
						</section>

						{/* Advisory Pending Pivots */}
						{data.pendingPivots.length > 0 && (
							<section className="flex flex-col gap-2">
								<h3 className="flex items-center gap-1.5 font-ui text-xs font-medium uppercase tracking-wide text-primary">
									<SparklesIcon className="size-3.5" />
									Advisory Pivots ({data.pendingPivots.length})
								</h3>
								<div className="flex flex-col gap-2">
									{data.pendingPivots.map((pivot) => (
										<div
											key={pivot.id}
											className="flex flex-col gap-2 rounded-lg border border-primary/40 bg-primary/5 p-3"
										>
											<div className="flex items-center justify-between gap-2">
												<span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-ui text-xs font-medium uppercase tracking-wide text-primary">
													{pivot.pivotType}
												</span>
												<span className="font-ui text-xs text-muted-foreground">
													{formatRelativeDate(pivot.createdAt)}
												</span>
											</div>
											<p className="font-ui text-xs leading-relaxed text-foreground">
												{pivot.diagnosis}
											</p>
											{pivot.proposedNode && (
												<p className="font-ui text-xs text-muted-foreground">
													Proposed node:{" "}
													<span className="font-medium text-foreground">
														{pivot.proposedNode.title}
													</span>{" "}
													({pivot.proposedNode.type})
												</p>
											)}
											<div className="flex items-center gap-2 pt-1">
												<Button
													type="button"
													size="sm"
													disabled={busyAction !== null}
													onClick={() => void handleResolvePivot(pivot.id, "accepted")}
												>
													<CheckIcon className="size-3.5" />
													Accept
												</Button>
												<Button
													type="button"
													variant="ghost"
													size="sm"
													disabled={busyAction !== null}
													onClick={() => void handleResolvePivot(pivot.id, "dismissed")}
												>
													Dismiss
												</Button>
											</div>
										</div>
									))}
								</div>
							</section>
						)}

						{/* Practice v2 Mastery Summary */}
						<section className="flex flex-col gap-2">
							<h3 className="flex items-center gap-1.5 font-ui text-xs font-medium uppercase tracking-wide text-muted-foreground">
								<DumbbellIcon className="size-3.5" />
								Practice Mastery (R0–R5)
							</h3>
							{data.practiceSummaries.length === 0 ? (
								<p className="font-ui text-xs text-muted-foreground">
									No Practice v2 sessions linked yet.
								</p>
							) : (
								<div className="flex flex-col gap-2">
									{data.practiceSummaries.map((ps) => {
										const summary = summarizeRungs(ps.rungDistribution);
										return (
											<div
												key={ps.chatId}
												className="flex flex-col gap-2 rounded-lg border border-border bg-background p-3"
											>
												<div className="flex items-center justify-between gap-2">
													<Link
														href={`/chat/${encodeURIComponent(ps.chatId)}`}
														className="truncate font-ui text-xs font-medium text-foreground hover:text-primary"
													>
														{ps.title}
													</Link>
													<span className="shrink-0 font-ui text-xs text-muted-foreground">
														{ps.retestQueueCount} open retest
														{ps.retestQueueCount === 1 ? "" : "s"}
													</span>
												</div>
												<div className="flex flex-wrap gap-1.5 font-ui text-xs">
													<span className="rounded-md border border-primary/40 bg-primary/10 px-1.5 py-0.5 text-primary">
														{summary.solid} solid
													</span>
													<span className="rounded-md border border-border bg-accent px-1.5 py-0.5 text-accent-foreground">
														{summary.shaky} shaky
													</span>
													<span className="rounded-md border border-destructive/40 bg-destructive/10 px-1.5 py-0.5 text-destructive">
														{summary.missed} missed
													</span>
												</div>
												<div className="grid grid-cols-6 gap-1 text-center font-ui text-xs">
													{summary.rungs.map((r) => (
														<div
															key={r.rung}
															className={cn(
																"rounded-sm border px-1 py-0.5",
																r.count > 0
																	? "border-foreground/30 bg-muted text-foreground"
																	: "border-border bg-background text-muted-foreground",
															)}
														>
															<div>{r.rung}</div>
															<div className="font-medium">{r.count}</div>
														</div>
													))}
												</div>
											</div>
										);
									})}
								</div>
							)}
						</section>

						{/* Unresolved Mistakes Watchpoints */}
						<section className="flex flex-col gap-2">
							<div className="flex items-center justify-between gap-2">
								<h3 className="flex items-center gap-1.5 font-ui text-xs font-medium uppercase tracking-wide text-muted-foreground">
									<AlertTriangleIcon className="size-3.5" />
									Mistakes Watchpoints ({data.unresolvedMistakes.length})
								</h3>
								<Link
									href="/mistakes"
									className="font-ui text-xs text-primary hover:underline"
								>
									Open Mistakes
								</Link>
							</div>
							{data.unresolvedMistakes.length === 0 ? (
								<p className="font-ui text-xs text-muted-foreground">
									No unresolved mistakes linked to this node.
								</p>
							) : (
								<div className="flex flex-col gap-1.5">
									{data.unresolvedMistakes.map((m) => (
										<Link
											key={m.id}
											href="/mistakes"
											className="flex flex-col gap-1 rounded-lg border border-border bg-background p-2.5 transition-colors hover:border-foreground/30"
										>
											<div className="flex items-center justify-between gap-2">
												<span className="truncate font-ui text-xs font-medium text-foreground">
													{m.concept}
												</span>
												<span className="shrink-0 rounded-full border border-border bg-muted px-1.5 py-0 font-ui text-xs text-muted-foreground">
													{m.cause}
												</span>
											</div>
											<p className="line-clamp-2 font-ui text-xs text-muted-foreground">
												{m.howToAvoid || m.whyHappened}
											</p>
										</Link>
									))}
								</div>
							)}
						</section>

						{/* Attached Readings */}
						<section className="flex flex-col gap-2">
							<h3 className="flex items-center gap-1.5 font-ui text-xs font-medium uppercase tracking-wide text-muted-foreground">
								<BookOpenIcon className="size-3.5" />
								Readings ({data.readings.length})
							</h3>
							{data.readings.length === 0 ? (
								<p className="font-ui text-xs text-muted-foreground">
									No readings attached yet. Click Primer above to generate one.
								</p>
							) : (
								<div className="flex flex-col gap-1.5">
									{data.readings.map((r) => (
										<Link
											key={r.id}
											href={`/readings/${encodeURIComponent(r.id)}`}
											className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2 font-ui text-xs transition-colors hover:border-foreground/30"
										>
											<span className="truncate font-medium text-foreground">{r.title}</span>
											<span className="shrink-0 rounded-full border border-border bg-muted px-1.5 py-0 text-muted-foreground">
												{r.kind}
											</span>
										</Link>
									))}
								</div>
							)}
						</section>

						{/* Linked Chats */}
						<section className="flex flex-col gap-2">
							<h3 className="flex items-center gap-1.5 font-ui text-xs font-medium uppercase tracking-wide text-muted-foreground">
								<MessageSquareIcon className="size-3.5" />
								Linked Chats ({data.linkedChats.length})
							</h3>
							{data.linkedChats.length === 0 ? (
								<p className="font-ui text-xs text-muted-foreground">
									No chats linked to this node yet.
								</p>
							) : (
								<div className="flex flex-col gap-1.5">
									{data.linkedChats.map((c) => (
										<Link
											key={c.chatId}
											href={`/chat/${encodeURIComponent(c.chatId)}`}
											className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2 font-ui text-xs transition-colors hover:border-foreground/30"
										>
											<span className="truncate font-medium text-foreground">{c.title}</span>
											<span className="shrink-0 rounded-full border border-border bg-muted px-1.5 py-0 uppercase text-muted-foreground">
												{c.kind}
											</span>
										</Link>
									))}
								</div>
							)}
						</section>

						{/* Artifacts */}
						<section className="flex flex-col gap-2">
							<div className="flex items-center justify-between gap-2">
								<h3 className="flex items-center gap-1.5 font-ui text-xs font-medium uppercase tracking-wide text-muted-foreground">
									<FileTextIcon className="size-3.5" />
									Artifacts ({data.artifacts.length})
								</h3>
								<Button
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => setArtifactOpen((o) => !o)}
								>
									{artifactOpen ? <XIcon className="size-3.5" /> : <PlusIcon className="size-3.5" />}
									{artifactOpen ? "Cancel" : "+ Add Artifact"}
								</Button>
							</div>

							{artifactOpen && (
								<form
									onSubmit={(e) => void handleAddArtifact(e)}
									className="flex flex-col gap-2 rounded-lg border border-border bg-background p-3"
								>
									<select
										value={artifactKind}
										onChange={(e) => setArtifactKind(e.target.value)}
										className="h-8 rounded-md border border-border bg-card px-2 font-ui text-xs text-foreground outline-none focus:border-primary"
									>
										{ARTIFACT_KIND_OPTIONS.map((opt) => (
											<option key={opt.value} value={opt.value}>
												{opt.label}
											</option>
										))}
									</select>
									<input
										type="text"
										value={artifactTitle}
										onChange={(e) => setArtifactTitle(e.target.value)}
										placeholder="Artifact title"
										className="h-8 rounded-md border border-border bg-card px-2 font-ui text-xs text-foreground outline-none focus:border-primary"
									/>
									<textarea
										value={artifactContent}
										onChange={(e) => setArtifactContent(e.target.value)}
										placeholder="Markdown content, retrieval cue, or code snippet…"
										rows={3}
										className="rounded-md border border-border bg-card px-2 py-1.5 font-ui text-xs text-foreground outline-none focus:border-primary"
									/>
									<div className="flex justify-end">
										<Button type="submit" size="sm" disabled={busyAction !== null}>
											{busyAction === "artifact" ? (
												<Loader2Icon className="size-3.5 animate-spin" />
											) : (
												<FilePlus2Icon className="size-3.5" />
											)}
											Save Artifact
										</Button>
									</div>
								</form>
							)}

							{data.artifacts.length === 0 ? (
								<p className="font-ui text-xs text-muted-foreground">No saved artifacts yet.</p>
							) : (
								<div className="flex flex-col gap-1.5">
									{data.artifacts.map((a) => (
										<div
											key={a.id}
											className="flex flex-col gap-1 rounded-lg border border-border bg-background p-2.5"
										>
											<div className="flex items-center justify-between gap-2">
												<span className="truncate font-ui text-xs font-medium text-foreground">
													{a.title}
												</span>
												<span className="shrink-0 rounded-full border border-border bg-muted px-1.5 py-0 font-ui text-xs text-muted-foreground">
													{a.kind}
												</span>
											</div>
											{a.contentMd && (
												<p className="line-clamp-3 whitespace-pre-wrap font-ui text-xs text-muted-foreground">
													{a.contentMd}
												</p>
											)}
										</div>
									))}
								</div>
							)}
						</section>
					</>
				)}
			</div>
		</aside>
	);
}
