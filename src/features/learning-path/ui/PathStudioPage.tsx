"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch } from "@/client/api";
import { TopBar } from "@/components/top-bar";
import { SettingsCard } from "@/components/settings/controls";
import { Link } from "@/components/navigation";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
	ArrowLeftIcon,
	DownloadIcon,
	Loader2Icon,
	MessageSquareIcon,
	PlusIcon,
	SparklesIcon,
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

	const fetchPath = useCallback(async () => {
		setLoading(true);
		setError(null);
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
			setError(err instanceof Error ? err.message : "Failed to load learning path.");
		} finally {
			setLoading(false);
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

	return (
		<div className="flex h-dvh min-w-0 flex-col bg-background">
			{/* Top Studio Header Bar (Twig path-studio.ts) */}
			<TopBar>
				<div className="flex min-w-0 flex-1 items-center justify-between gap-2">
					<div className="flex min-w-0 items-center gap-2">
						<Link
							href="/paths"
							className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 font-ui text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
						>
							<ArrowLeftIcon className="size-3.5" />
							Library
						</Link>
						<h1 className="truncate font-title text-lg font-bold text-(--lh-ink-code)">
							{path?.title ?? "Path Studio"}
						</h1>
						{path && (
							<span className="hidden shrink-0 rounded-full border border-(--lh-border-subtle) bg-card px-2.5 py-0.5 font-mono text-xs font-semibold text-foreground sm:inline-block">
								{statusCounts.consolidated}/{path.nodes.length} consolidated
							</span>
						)}
					</div>

					<div className="flex shrink-0 items-center gap-2">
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
							<Button
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => downloadJson(`${slugifyFilename(path.title)}.json`, path)}
							>
								<DownloadIcon className="size-3.5" />
								<span className="hidden lg:inline">Export JSON</span>
							</Button>
						)}
						<a
							href={`/api/learning-paths/${encodeURIComponent(id)}/export`}
							className="inline-flex h-8 items-center gap-1.5 rounded-md border border-(--lh-border-subtle) bg-card px-2.5 font-ui text-xs font-medium text-foreground transition-colors hover:bg-accent"
						>
							<DownloadIcon className="size-3.5" />
							<span className="hidden lg:inline">Export MD</span>
						</a>
						<Button
							type="button"
							variant={addOpen ? "ghost" : "outline"}
							size="sm"
							onClick={() => setAddOpen((o) => !o)}
						>
							{addOpen ? <XIcon className="size-3.5" /> : <PlusIcon className="size-3.5" />}
							<span className="hidden sm:inline">{addOpen ? "Cancel" : "Add node"}</span>
						</Button>
						<Button
							type="button"
							variant={dockOpen ? "outline" : "default"}
							size="sm"
							aria-label={dockOpen ? "Hide Inspector" : "Show Inspector"}
							onClick={() => setDockOpen((o) => !o)}
						>
							<span className="hidden sm:inline">
								{dockOpen ? "Hide Inspector" : "Show Inspector"}
							</span>
						</Button>
					</div>
				</div>
			</TopBar>

			{/* Split-Screen Studio Body */}
			<div className="flex min-h-0 flex-1 gap-4 overflow-hidden p-4">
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
						<div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-border bg-card py-14 font-ui text-sm text-muted-foreground">
							<Loader2Icon className="size-4 animate-spin" />
							Loading path studio…
						</div>
					) : !path ? (
						<div className="rounded-xl border border-border bg-card py-14 text-center font-ui text-sm text-muted-foreground">
							Learning path not found.
						</div>
					) : path.nodes.length === 0 ? (
						<div className="flex flex-col items-start gap-3 rounded-xl border border-border bg-card p-7">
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
						className="flex h-full w-full max-w-sm shrink-0 flex-col overflow-hidden rounded-xl border border-(--lh-border-subtle) bg-card"
					>
						<div className="flex items-center justify-between gap-2 border-b border-(--lh-border-subtle) px-4 py-3">
							<SegmentedControl<RightTab>
								ariaLabel="Studio dock tab"
								size="sm"
								fullWidth
								value={rightTab}
								onChange={setRightTab}
								options={[
									{ value: "node", label: "Node" },
									{ value: "workspace", label: `Workspace (${path.sourceSpine.length})` },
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

						<div className="flex-1 overflow-y-auto px-4 py-4">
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
								/>
							)}
						</div>
					</aside>
				)}
			</div>
		</div>
	);
}
