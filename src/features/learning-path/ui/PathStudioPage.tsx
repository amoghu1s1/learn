"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch } from "@/client/api";
import { TopBar } from "@/components/top-bar";
import { SettingsCard } from "@/components/settings/controls";
import { Link } from "@/components/navigation";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
	Loader2Icon,
	MessageSquareIcon,
	PlusIcon,
	SparklesIcon,
	WaypointsIcon,
	XIcon,
} from "@/components/icons";
import {
	NODE_TYPES,
	type LearningPathDetail,
	type LearningPathNodeRecord,
	type LearningPathPivotRecord,
	type NodeType,
} from "../contract.ts";
import { TopologyMap, type StudioViewMode } from "./TopologyMap.tsx";
import { NodeCommandCenter } from "./NodeCommandCenter.tsx";
import { WorkspacePane } from "./WorkspacePane.tsx";
import { ArchitectPane } from "./ArchitectPane.tsx";
import {
	NODE_TYPE_LABEL,
	downloadJson,
	notifyLearningPathsChanged,
	slugifyFilename,
} from "./path-ui-helpers.ts";

type RightTab = "node" | "workspace" | "architect";

export function PathStudioPage({ id }: { id: string }) {
	const [path, setPath] = useState<LearningPathDetail | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [viewMode, setViewMode] = useState<StudioViewMode>("topology");
	const [rightTab, setRightTab] = useState<RightTab>("node");
	const [dockOpen, setDockOpen] = useState(true);
	const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
	const [architectPrefill, setArchitectPrefill] = useState<string | null>(null);

	// Inline Add Node panel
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
		if (paramNode) {
			setSelectedNodeId(paramNode);
			setRightTab("node");
			setDockOpen(true);
		}
	}, [id]);

	const fetchPath = useCallback(async (silent = false) => {
		if (!silent) {
			setLoading(true);
			setError(null);
		}
		try {
			const res = await apiFetch<{ path: LearningPathDetail }>(
				`/api/learning-paths/${encodeURIComponent(id)}`,
			);
			setPath(res.path);
			setSelectedNodeId((prev) => {
				if (prev && res.path.nodes.some((n) => n.id === prev)) return prev;
				return res.path.nodes[0]?.id ?? null;
			});
		} catch (err) {
			if (!silent) setError(err instanceof Error ? err.message : "Failed to load learning path.");
		} finally {
			if (!silent) setLoading(false);
		}
	}, [id]);

	useEffect(() => {
		void fetchPath();
	}, [fetchPath]);

	const statusCounts = useMemo(() => {
		const counts = { unstarted: 0, in_progress: 0, consolidated: 0 };
		if (!path) return counts;
		for (const n of path.nodes) {
			counts[n.status] = (counts[n.status] ?? 0) + 1;
		}
		return counts;
	}, [path]);

	const handleSelectNode = (nodeId: string) => {
		setSelectedNodeId(nodeId);
		setRightTab("node");
		if (!dockOpen) setDockOpen(true);
	};

	const handleDiscussPivot = (
		pivot: LearningPathPivotRecord,
		node: LearningPathNodeRecord,
	) => {
		setArchitectPrefill(
			`Let's discuss the pending ${pivot.pivotType} pivot on node "${node.title}": ${pivot.diagnosis}`,
		);
		setRightTab("architect");
		setDockOpen(true);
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
			setRightTab("node");
			setDockOpen(true);
			notifyLearningPathsChanged();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not add node.");
		} finally {
			setAddingNode(false);
		}
	};

	const workspaceItemCount = path
		? path.sourceSpine.length + 1 + path.artifacts.length
		: 0;

	return (
		<div className="flex h-dvh min-w-0 flex-col bg-background">
			<TopBar>
				<div className="flex min-w-0 flex-1 items-center gap-2">
					<Link
						href="/paths"
						className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 font-ui text-sm font-medium text-foreground transition-colors hover:bg-accent/60"
					>
						<WaypointsIcon className="size-4 text-primary" />
						Learning Paths
					</Link>
					<span aria-hidden="true" className="text-foreground/70">/</span>
					<span className="truncate font-ui text-sm font-medium text-foreground">
						{path?.title ?? "Path Studio"}
					</span>
				</div>
			</TopBar>

			<div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden px-6 pt-5 pb-4">
				{/* Studio header band (Twig .lp-studio-header) */}
				<header className="lp-studio-header">
					<div className="lp-studio-header-left">
						<h1 className="lp-studio-title font-title text-2xl">{path?.title ?? "Path Studio"}</h1>
					</div>

					<div className="lp-studio-header-right">
						{path && (
							<span className="lp-pill lp-pill-neutral shrink-0">
								{statusCounts.consolidated}/{path.nodes.length} consolidated
							</span>
						)}
						{path && (
							<SegmentedControl<StudioViewMode>
								ariaLabel="Path layout view"
								size="sm"
								value={viewMode}
								onChange={setViewMode}
								options={[
									{ value: "topology", label: "Topology" },
									{ value: "lanes", label: "Lanes" },
								]}
							/>
						)}
						{path && (
							<div className="flex items-center gap-0.5" aria-label="Export and inspector">
								<Button
									type="button"
									variant="ghost"
									size="xs"
									className="text-foreground/70 hover:text-foreground"
									onClick={() => downloadJson(`${slugifyFilename(path.title)}.json`, path)}
								>
									Export JSON
								</Button>
								<a
									href={`/api/learning-paths/${encodeURIComponent(id)}/export`}
									download
									aria-label="Export path study sheet (Markdown)"
									title="Path Study Sheet — Markdown export"
									className="inline-flex h-6 items-center gap-1.5 rounded-md px-2 font-ui text-xs font-medium text-foreground/70 transition-colors hover:bg-accent hover:text-foreground"
								>
									Export MD
								</a>
								<Button
									type="button"
									variant="ghost"
									size="xs"
									className="text-foreground/70 hover:text-foreground"
									aria-label={dockOpen ? "Hide Inspector" : "Show Inspector"}
									onClick={() => setDockOpen((o) => !o)}
								>
									<span className="hidden sm:inline">
										{dockOpen ? "Hide Inspector" : "Show Inspector"}
									</span>
									<span className="sm:hidden">Inspector</span>
								</Button>
							</div>
						)}
						<span aria-hidden="true" className="hidden h-5 w-px bg-border sm:block" />
						<Button
							type="button"
							variant={addOpen ? "ghost" : "default"}
							size="sm"
							className={addOpen ? undefined : "bg-primary text-primary-foreground hover:bg-primary/90"}
							onClick={() => setAddOpen((o) => !o)}
						>
							{addOpen ? <XIcon className="size-3.5" /> : <PlusIcon className="size-3.5" />}
							{addOpen ? "Cancel" : "Add node"}
						</Button>
					</div>
				</header>

				{/* Split-Screen Studio Body */}
				<div className="flex min-h-0 flex-1 gap-4 overflow-hidden">
				{/* Left Main Stage: Topology / Lanes */}
				<main className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto">
					{error && (
						<div
							role="alert"
							className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 font-ui text-xs text-destructive"
						>
							{error}
						</div>
					)}

					{addOpen && (
						<SettingsCard className="p-4">
							<form onSubmit={(e) => void handleAddNode(e)} className="flex flex-col gap-3">
								<h2 className="font-serif text-base font-medium text-foreground">Add node</h2>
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
										Add node
									</Button>
								</div>
							</form>
						</SettingsCard>
					)}

					{loading ? (
						<div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-(--lh-border-subtle) bg-card py-14 font-ui text-sm text-muted-foreground">
							<Loader2Icon className="size-4 animate-spin" />
							Loading path studio…
						</div>
					) : !path ? (
						<div className="rounded-xl border border-(--lh-border-subtle) bg-card py-14 text-center font-ui text-sm text-muted-foreground">
							Learning path not found.
						</div>
					) : path.nodes.length === 0 ? (
						<div className="lp-empty-card">
							<MessageSquareIcon className="size-5 text-muted-foreground" />
							<h2 className="font-serif text-xl font-medium text-foreground">No nodes yet</h2>
							<p className="max-w-lg font-ui text-sm text-muted-foreground">
								Add nodes directly, attach source files in the Workspace tab, or use the Architect
								tab to design a source-grounded curriculum.
							</p>
							<div className="flex flex-wrap gap-2">
								<Button type="button" size="sm" onClick={() => setAddOpen(true)}>
									<PlusIcon className="size-3.5" />
									Add node
								</Button>
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={() => {
										setRightTab("architect");
										setDockOpen(true);
									}}
								>
									<SparklesIcon className="size-3.5 text-primary" />
									Open Architect tab
								</Button>
							</div>
						</div>
					) : (
						<TopologyMap
							path={path}
							mode={viewMode}
							selectedNodeId={selectedNodeId}
							onSelectNode={handleSelectNode}
						/>
					)}
				</main>

				{/* Right 3-Tab Studio Dock (Node | Workspace | Architect) */}
				{dockOpen && path && (
					<aside
						aria-label="Path inspector, workspace, and architect"
						className="lp-studio-dock h-full shrink-0 overflow-hidden"
					>
						<div className="lp-dock-header">
							<SegmentedControl<RightTab>
								ariaLabel="Studio dock tab"
								size="sm"
								fullWidth
								value={rightTab}
								onChange={setRightTab}
								options={[
									{ value: "node", label: "Node" },
									{ value: "workspace", label: `Workspace (${workspaceItemCount})` },
									{ value: "architect", label: "Architect" },
								]}
							/>
							<Button
								type="button"
								variant="ghost"
								size="icon-xs"
								aria-label="Close dock"
								onClick={() => setDockOpen(false)}
							>
								<XIcon className="size-4" />
							</Button>
						</div>

						<div className={`lp-dock-content min-h-0 flex-1 ${rightTab === "architect" ? "overflow-hidden" : "overflow-y-auto"}`}>
							{rightTab === "node" && (
								<NodeCommandCenter
									pathId={path.id}
									nodeId={selectedNodeId}
									allNodes={path.nodes}
									onSelectNode={handleSelectNode}
									onDiscussPivot={handleDiscussPivot}
									onPathMutated={() => void fetchPath()}
								/>
							)}
							{rightTab === "workspace" && (
								<WorkspacePane path={path} onPathUpdated={(next) => setPath(next)} />
							)}
							{rightTab === "architect" && (
								<ArchitectPane
									path={path}
									prefillPrompt={architectPrefill}
									onPrefillConsumed={() => setArchitectPrefill(null)}
									onPathUpdated={(next) => setPath(next)}
									onRefresh={() => void fetchPath(true)}
								/>
							)}
						</div>
					</aside>
				)}
				</div>
			</div>
		</div>
	);
}
