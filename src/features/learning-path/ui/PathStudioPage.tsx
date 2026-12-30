"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch } from "@/client/api";
import { TopBar } from "@/components/top-bar";
import { SettingsCard } from "@/components/settings/controls";
import { Link, useRouter } from "@/components/navigation";
import { Button } from "@/components/ui/button";
import {
	ArrowLeftIcon,
	DownloadIcon,
	LayersIcon,
	Loader2Icon,
	MapIcon,
	MessageSquareIcon,
	PlusIcon,
	SparklesIcon,
	XIcon,
} from "@/components/icons";
import { cn } from "@/lib/utils";
import {
	NODE_TYPES,
	type LearningPathDetail,
	type LearningPathNodeRecord,
	type NodeType,
} from "../contract.ts";
import { NodeCommandCenter } from "./NodeCommandCenter.tsx";
import {
	NODE_STATUS_LABEL,
	NODE_TYPE_LABEL,
	nodeStatusBadgeClass,
	nodeTypeBadgeClass,
	notifyLearningPathsChanged,
} from "./path-ui-helpers.ts";

type StudioView = "topology" | "lanes";

export function PathStudioPage({ id }: { id: string }) {
	const router = useRouter();
	const [path, setPath] = useState<LearningPathDetail | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [viewMode, setViewMode] = useState<StudioView>("topology");
	const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
	const [launchingArchitect, setLaunchingArchitect] = useState(false);

	// Inline "+ Add Node" form
	const [addOpen, setAddOpen] = useState(false);
	const [nodeTitle, setNodeTitle] = useState("");
	const [nodeType, setNodeType] = useState<NodeType>("concept");
	const [nodeModuleIdx, setNodeModuleIdx] = useState(0);
	const [nodeGoal, setNodeGoal] = useState("");
	const [nodeAnchor, setNodeAnchor] = useState("");
	const [addingNode, setAddingNode] = useState(false);

	// Honor ?node=<id> when navigating back from NodeContextBanner
	useEffect(() => {
		if (typeof window === "undefined") return;
		const paramNode = new URLSearchParams(window.location.search).get("node");
		if (paramNode) setSelectedNodeId(paramNode);
	}, [id]);

	const fetchPath = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const res = await apiFetch<{ path: LearningPathDetail }>(
				`/api/learning-paths/${encodeURIComponent(id)}`,
			);
			setPath(res.path);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to load learning path.");
		} finally {
			setLoading(false);
		}
	}, [id]);

	useEffect(() => {
		void fetchPath();
	}, [fetchPath]);

	const modules = useMemo(() => {
		if (!path) return [];
		const grouped = new Map<number, LearningPathNodeRecord[]>();
		for (const node of path.nodes) {
			const list = grouped.get(node.moduleIdx) ?? [];
			list.push(node);
			grouped.set(node.moduleIdx, list);
		}
		return Array.from(grouped.entries())
			.sort(([a], [b]) => a - b)
			.map(([moduleIdx, nodes]) => ({
				moduleIdx,
				nodes: nodes.sort((a, b) => a.nodeIdx - b.nodeIdx),
			}));
	}, [path]);

	const pendingPivotCountByNode = useMemo(() => {
		const map = new Map<string, number>();
		if (!path) return map;
		for (const pivot of path.pivots) {
			if (pivot.status === "pending" && pivot.nodeId) {
				map.set(pivot.nodeId, (map.get(pivot.nodeId) ?? 0) + 1);
			}
		}
		return map;
	}, [path]);

	const handleOpenArchitect = async () => {
		if (!path) return;
		if (path.architectChatId) {
			router.push(`/chat/${encodeURIComponent(path.architectChatId)}`);
			return;
		}
		setLaunchingArchitect(true);
		setError(null);
		try {
			const chatRes = await apiFetch<{ id: string }>("/api/chats", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					title: `Architect: ${path.title}`,
					kind: "architect",
				}),
			});
			await apiFetch(`/api/learning-paths/${encodeURIComponent(path.id)}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ architectChatId: chatRes.id }),
			});
			setPath((prev) => (prev ? { ...prev, architectChatId: chatRes.id } : prev));
			router.push(`/chat/${encodeURIComponent(chatRes.id)}`);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not launch Architect chat.");
		} finally {
			setLaunchingArchitect(false);
		}
	};

	const handleAddNode = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!path || !nodeTitle.trim()) {
			setError("Node title is required.");
			return;
		}
		setAddingNode(true);
		setError(null);
		try {
			const res = await apiFetch<{ node: LearningPathNodeRecord }>(
				`/api/learning-paths/${encodeURIComponent(path.id)}/nodes`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						title: nodeTitle.trim(),
						type: nodeType,
						moduleIdx: Number.isFinite(nodeModuleIdx) ? Math.max(0, nodeModuleIdx) : 0,
						...(nodeGoal.trim() ? { goal: nodeGoal.trim() } : {}),
						...(nodeAnchor.trim() ? { anchor: nodeAnchor.trim() } : {}),
					}),
				},
			);
			setPath((prev) => (prev ? { ...prev, nodes: [...prev.nodes, res.node] } : prev));
			setNodeTitle("");
			setNodeGoal("");
			setNodeAnchor("");
			setAddOpen(false);
			setSelectedNodeId(res.node.id);
			notifyLearningPathsChanged();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not add node.");
		} finally {
			setAddingNode(false);
		}
	};

	const statusCounts = useMemo(() => {
		const counts = { unstarted: 0, in_progress: 0, consolidated: 0 };
		if (!path) return counts;
		for (const n of path.nodes) {
			counts[n.status] = (counts[n.status] ?? 0) + 1;
		}
		return counts;
	}, [path]);

	return (
		<div className="flex h-dvh min-w-0 flex-col bg-background">
			<TopBar>
				<div className="flex min-w-0 flex-1 items-center justify-between gap-2">
					<div className="flex min-w-0 items-center gap-2">
						<Link
							href="/paths"
							className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 font-ui text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
						>
							<ArrowLeftIcon className="size-3.5" />
							Paths
						</Link>
						<span className="text-muted-foreground">/</span>
						<h1 className="truncate font-serif text-base font-medium text-foreground">
							{path?.title ?? "Path Studio"}
						</h1>
					</div>
					<div className="flex shrink-0 items-center gap-2">
						<a
							href={`/api/learning-paths/${encodeURIComponent(id)}/export`}
							className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 font-ui text-xs font-medium text-foreground transition-colors hover:bg-accent"
						>
							<DownloadIcon className="size-3.5" />
							Export Study Sheet
						</a>
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={launchingArchitect || !path}
							onClick={() => void handleOpenArchitect()}
						>
							{launchingArchitect ? (
								<Loader2Icon className="size-3.5 animate-spin" />
							) : (
								<SparklesIcon className="size-3.5 text-primary" />
							)}
							{path?.architectChatId ? "Open Architect" : "Launch Architect"}
						</Button>
						<Button
							type="button"
							variant={addOpen ? "ghost" : "default"}
							size="sm"
							onClick={() => setAddOpen((open) => !open)}
						>
							{addOpen ? <XIcon className="size-3.5" /> : <PlusIcon className="size-3.5" />}
							{addOpen ? "Cancel" : "+ Add Node"}
						</Button>
					</div>
				</div>
			</TopBar>

			<div className="flex min-h-0 flex-1 overflow-hidden">
				{/* Main curriculum canvas */}
				<main className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-5 sm:px-6">
					{error && (
						<div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 font-ui text-xs text-destructive">
							{error}
						</div>
					)}

					{addOpen && (
						<SettingsCard className="p-4">
							<form onSubmit={(e) => void handleAddNode(e)} className="flex flex-col gap-3">
								<h2 className="font-serif text-base font-medium text-foreground">Add Node</h2>
								<div className="grid gap-3 sm:grid-cols-3">
									<label className="flex flex-col gap-1 sm:col-span-2">
										<span className="font-ui text-xs font-medium text-foreground">Title</span>
										<input
											type="text"
											value={nodeTitle}
											onChange={(e) => setNodeTitle(e.target.value)}
											placeholder="e.g. Processes vs Threads"
											className="h-9 rounded-md border border-border bg-background px-3 font-ui text-sm text-foreground outline-none focus:border-primary"
											autoFocus
										/>
									</label>
									<label className="flex flex-col gap-1">
										<span className="font-ui text-xs font-medium text-foreground">Type</span>
										<select
											value={nodeType}
											onChange={(e) => setNodeType(e.target.value as NodeType)}
											className="h-9 rounded-md border border-border bg-background px-2 font-ui text-sm text-foreground outline-none focus:border-primary"
										>
											{NODE_TYPES.map((t) => (
												<option key={t} value={t}>
													{NODE_TYPE_LABEL[t]}
												</option>
											))}
										</select>
									</label>
								</div>
								<div className="grid gap-3 sm:grid-cols-3">
									<label className="flex flex-col gap-1">
										<span className="font-ui text-xs font-medium text-foreground">
											Module index
										</span>
										<input
											type="number"
											min={0}
											value={nodeModuleIdx}
											onChange={(e) => setNodeModuleIdx(Number(e.target.value))}
											className="h-9 rounded-md border border-border bg-background px-3 font-ui text-sm text-foreground outline-none focus:border-primary"
										/>
									</label>
									<label className="flex flex-col gap-1 sm:col-span-2">
										<span className="font-ui text-xs font-medium text-foreground">
											Source anchor (optional)
										</span>
										<input
											type="text"
											value={nodeAnchor}
											onChange={(e) => setNodeAnchor(e.target.value)}
											placeholder="e.g. OSTEP Ch. 26"
											className="h-9 rounded-md border border-border bg-background px-3 font-ui text-sm text-foreground outline-none focus:border-primary"
										/>
									</label>
								</div>
								<label className="flex flex-col gap-1">
									<span className="font-ui text-xs font-medium text-foreground">
										Goal (optional)
									</span>
									<input
										type="text"
										value={nodeGoal}
										onChange={(e) => setNodeGoal(e.target.value)}
										placeholder="One clear learning objective for this node"
										className="h-9 rounded-md border border-border bg-background px-3 font-ui text-sm text-foreground outline-none focus:border-primary"
									/>
								</label>
								<div className="flex items-center justify-end gap-2">
									<Button
										type="button"
										variant="ghost"
										size="sm"
										disabled={addingNode}
										onClick={() => setAddOpen(false)}
									>
										Cancel
									</Button>
									<Button type="submit" size="sm" disabled={addingNode}>
										{addingNode && <Loader2Icon className="size-3.5 animate-spin" />}
										Add Node
									</Button>
								</div>
							</form>
						</SettingsCard>
					)}

					{loading ? (
						<SettingsCard className="py-12 text-center font-ui text-xs text-muted-foreground">
							<Loader2Icon className="mx-auto mb-2 size-4 animate-spin" />
							Loading path studio…
						</SettingsCard>
					) : !path ? (
						<SettingsCard className="py-12 text-center font-ui text-xs text-muted-foreground">
							Learning path not found.
						</SettingsCard>
					) : (
						<>
							{/* Summary bar */}
							<div className="flex flex-wrap items-center justify-between gap-3">
								<div className="flex flex-col gap-1">
									{path.goal && (
										<p className="max-w-3xl font-ui text-xs leading-relaxed text-muted-foreground">
											{path.goal}
										</p>
									)}
									<div className="flex flex-wrap items-center gap-2 font-ui text-xs text-muted-foreground">
										<span>
											{path.nodes.length} node{path.nodes.length === 1 ? "" : "s"}
										</span>
										<span>·</span>
										<span>{statusCounts.consolidated} consolidated</span>
										<span>·</span>
										<span>{statusCounts.in_progress} in progress</span>
										<span>·</span>
										<span>{statusCounts.unstarted} unstarted</span>
										{path.sourceSpine.length > 0 && (
											<>
												<span>·</span>
												<span>Spine: {path.sourceSpine.map((s) => s.title).join(", ")}</span>
											</>
										)}
									</div>
								</div>

								{/* View Switcher: Topology / Lanes */}
								<div className="inline-flex rounded-md border border-border bg-muted p-0.5 font-ui text-xs">
									<button
										type="button"
										onClick={() => setViewMode("topology")}
										className={cn(
											"inline-flex cursor-pointer items-center gap-1 rounded-sm px-2.5 py-1 font-medium transition-colors",
											viewMode === "topology"
												? "bg-card text-foreground"
												: "text-muted-foreground hover:text-foreground",
										)}
									>
										<MapIcon className="size-3.5" />
										Topology
									</button>
									<button
										type="button"
										onClick={() => setViewMode("lanes")}
										className={cn(
											"inline-flex cursor-pointer items-center gap-1 rounded-sm px-2.5 py-1 font-medium transition-colors",
											viewMode === "lanes"
												? "bg-card text-foreground"
												: "text-muted-foreground hover:text-foreground",
										)}
									>
										<LayersIcon className="size-3.5" />
										Lanes
									</button>
								</div>
							</div>

							{/* Curriculum Nodes grouped by moduleIdx */}
							{modules.length === 0 ? (
								<SettingsCard className="flex flex-col items-center gap-2 py-12 text-center">
									<MessageSquareIcon className="size-6 text-muted-foreground" />
									<p className="font-serif text-base text-foreground">No nodes yet</p>
									<p className="max-w-md font-ui text-xs text-muted-foreground">
										Add nodes directly or open the native Architect chat to design a source-grounded
										curriculum.
									</p>
									<div className="mt-2 flex gap-2">
										<Button type="button" size="sm" onClick={() => setAddOpen(true)}>
											<PlusIcon className="size-3.5" />
											Add Node
										</Button>
										<Button
											type="button"
											variant="outline"
											size="sm"
											onClick={() => void handleOpenArchitect()}
										>
											<SparklesIcon className="size-3.5 text-primary" />
											{path.architectChatId ? "Open Architect" : "Launch Architect"}
										</Button>
									</div>
								</SettingsCard>
							) : viewMode === "topology" ? (
								<div className="flex flex-col gap-5 rounded-xl border border-border bg-muted/30 p-4">
									{modules.map((mod) => (
										<section key={mod.moduleIdx} className="flex flex-col gap-2.5">
											<h2 className="font-ui text-xs font-medium uppercase tracking-wide text-muted-foreground">
												Module {mod.moduleIdx + 1}
											</h2>
											<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
												{mod.nodes.map((node) => {
													const selected = selectedNodeId === node.id;
													const pivotCount = pendingPivotCountByNode.get(node.id) ?? 0;
													return (
														<button
															key={node.id}
															type="button"
															data-testid={`path-node-card-${node.id}`}
															onClick={() => setSelectedNodeId(node.id)}
															className={cn(
																"flex cursor-pointer flex-col gap-2 rounded-lg border bg-card p-3 text-left transition-colors",
																selected
																	? "border-primary bg-accent/40"
																	: "border-border hover:border-foreground/40",
															)}
														>
															<div className="flex flex-wrap items-center justify-between gap-1.5">
																<span
																	className={cn(
																		"rounded-full border px-2 py-0.5 font-ui text-xs font-medium uppercase tracking-wide",
																		nodeTypeBadgeClass(node.type),
																	)}
																>
																	{NODE_TYPE_LABEL[node.type]}
																</span>
																<span
																	className={cn(
																		"rounded-full border px-2 py-0.5 font-ui text-xs",
																		nodeStatusBadgeClass(node.status),
																	)}
																>
																	{NODE_STATUS_LABEL[node.status]}
																</span>
															</div>
															<div className="font-serif text-sm font-medium leading-snug text-foreground">
																{node.title}
															</div>
															{node.goal && (
																<p className="line-clamp-2 font-ui text-xs text-muted-foreground">
																	{node.goal}
																</p>
															)}
															<div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 font-ui text-xs text-muted-foreground">
																<span className="truncate">{node.anchor || "No anchor"}</span>
																{pivotCount > 0 && (
																	<span className="shrink-0 rounded-full border border-primary/40 bg-primary/10 px-1.5 py-0 font-medium text-primary">
																		{pivotCount} pivot{pivotCount === 1 ? "" : "s"}
																	</span>
																)}
															</div>
														</button>
													);
												})}
											</div>
										</section>
									))}
								</div>
							) : (
								<div className="flex flex-col gap-3">
									{modules.map((mod) => (
										<SettingsCard key={mod.moduleIdx} className="p-0">
											<div className="border-b border-border px-4 py-2 font-ui text-xs font-medium uppercase tracking-wide text-muted-foreground">
												Module {mod.moduleIdx + 1}
											</div>
											<div className="divide-y divide-border">
												{mod.nodes.map((node) => {
													const selected = selectedNodeId === node.id;
													const pivotCount = pendingPivotCountByNode.get(node.id) ?? 0;
													return (
														<button
															key={node.id}
															type="button"
															onClick={() => setSelectedNodeId(node.id)}
															className={cn(
																"flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors",
																selected ? "bg-accent/50" : "hover:bg-accent/30",
															)}
														>
															<div className="flex min-w-0 items-center gap-2.5">
																<span
																	className={cn(
																		"shrink-0 rounded-full border px-2 py-0.5 font-ui text-xs font-medium uppercase tracking-wide",
																		nodeTypeBadgeClass(node.type),
																	)}
																>
																	{NODE_TYPE_LABEL[node.type]}
																</span>
																<span className="truncate font-serif text-sm font-medium text-foreground">
																	{node.title}
																</span>
																{pivotCount > 0 && (
																	<span className="shrink-0 rounded-full border border-primary/40 bg-primary/10 px-1.5 py-0 font-ui text-xs font-medium text-primary">
																		{pivotCount} pivot{pivotCount === 1 ? "" : "s"}
																	</span>
																)}
															</div>
															<span
																className={cn(
																	"shrink-0 rounded-full border px-2 py-0.5 font-ui text-xs",
																	nodeStatusBadgeClass(node.status),
																)}
															>
																{NODE_STATUS_LABEL[node.status]}
															</span>
														</button>
													);
												})}
											</div>
										</SettingsCard>
									))}
								</div>
							)}
						</>
					)}
				</main>

				{/* Live Node Command Center Drawer */}
				{selectedNodeId && path && (
					<NodeCommandCenter
						pathId={path.id}
						nodeId={selectedNodeId}
						onClose={() => setSelectedNodeId(null)}
						onPathMutated={() => void fetchPath()}
					/>
				)}
			</div>
		</div>
	);
}
