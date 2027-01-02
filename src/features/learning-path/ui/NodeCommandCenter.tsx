"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiFetch } from "@/client/api";
import { stashOpeningPrompt } from "@/components/opening-prompt";
import { Link, useRouter } from "@/components/navigation";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
	AlertTriangleIcon,
	BookOpenIcon,
	BookOpenTextIcon,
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
	type LearningPathPivotRecord,
	type NodeCommandCenter as NodeCommandCenterData,
	type NodeStatus,
} from "../contract.ts";
import {
	ARTIFACT_KIND_OPTIONS,
	LEARNING_PATHS_CHANGED_EVENT,
	NODE_STATUS_LABEL,
	NODE_TYPE_LABEL,
	formatAnchor,
	formatRelativeDate,
	nodeTypeBadgeClass,
	stripMarkdownForPreview,
	summarizeRungs,
} from "./path-ui-helpers.ts";
import { isMetaSummaryArtifactContent } from "../framework.ts";
import { mistakeHref } from "@/src/core";
import { MISTAKES_CHANGED_EVENT } from "@/src/features/mistakes/ui/mistake-events";
import { requestOpenSentenceReader } from "@/src/features/sentence-reader/ui/reader-events";
import { stripLeadingFrontmatter } from "@/src/features/sentence-reader/parser.ts";

export interface NodeCommandCenterProps {
	readonly pathId: string;
	readonly nodeId: string | null;
	readonly allNodes?: readonly LearningPathNodeRecord[];
	readonly onSelectNode?: (nodeId: string) => void;
	readonly onDiscussPivot?: (pivot: LearningPathPivotRecord, node: LearningPathNodeRecord) => void;
	readonly onPathMutated: () => void;
}

export function NodeCommandCenter({
	pathId,
	nodeId,
	allNodes = [],
	onSelectNode,
	onDiscussPivot,
	onPathMutated,
}: NodeCommandCenterProps) {
	const router = useRouter();
	const [data, setData] = useState<NodeCommandCenterData | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [busyAction, setBusyAction] = useState<string | null>(null);
	const [selectedReadingId, setSelectedReadingId] = useState("");

	// Link Existing… session picker
	const [linkPickerOpen, setLinkPickerOpen] = useState(false);
	const [linkSearch, setLinkSearch] = useState("");
	const [availableChats, setAvailableChats] = useState<
		Array<{ chatId: string; title: string; kind: string; linkedNodeTitle?: string }>
	>([]);
	const [loadingAvailable, setLoadingAvailable] = useState(false);

	// Attach existing reading picker
	const [readingPickerOpen, setReadingPickerOpen] = useState(false);
	const [readingSearch, setReadingSearch] = useState("");
	const [availableReadings, setAvailableReadings] = useState<
		Array<{ id: string; title: string; kind: string; linkedNodeTitle?: string }>
	>([]);
	const [loadingAvailableReadings, setLoadingAvailableReadings] = useState(false);

	// Inline "Add artifact" form
	const [artifactOpen, setArtifactOpen] = useState(false);
	const [artifactKind, setArtifactKind] = useState("retrieval_cue");
	const [artifactTitle, setArtifactTitle] = useState("");
	const [artifactContent, setArtifactContent] = useState("");
	const [confirmingDeleteArtifactId, setConfirmingDeleteArtifactId] = useState<string | null>(null);

	const loadCommandCenter = useCallback(async () => {
		if (!nodeId) {
			setData(null);
			setLoading(false);
			return;
		}
		setLoading(true);
		setError(null);
		try {
			const res = await apiFetch<{ commandCenter: NodeCommandCenterData }>(
				`/api/learning-paths/${encodeURIComponent(pathId)}/nodes/${encodeURIComponent(nodeId)}/command-center`,
			);
			setData(res.commandCenter);
			setSelectedReadingId((prev) => {
				const readings = res.commandCenter.readings;
				if (prev && readings.some((r) => r.id === prev)) return prev;
				return readings[0]?.id ?? "";
			});
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to load node command center.");
		} finally {
			setLoading(false);
		}
	}, [pathId, nodeId]);

	useEffect(() => {
		void loadCommandCenter();
	}, [loadCommandCenter]);

	// Live watchpoints: a mistake resolving elsewhere (either bus event)
	// refreshes this node's unresolved set. In-flight guard coalesces the
	// paired dispatches from notifyMistakesChanged into one refetch.
	const refreshingRef = useRef(false);
	useEffect(() => {
		const onChanged = () => {
			if (refreshingRef.current) return;
			refreshingRef.current = true;
			void loadCommandCenter().finally(() => {
				refreshingRef.current = false;
			});
		};
		window.addEventListener(MISTAKES_CHANGED_EVENT, onChanged);
		window.addEventListener(LEARNING_PATHS_CHANGED_EVENT, onChanged);
		return () => {
			window.removeEventListener(MISTAKES_CHANGED_EVENT, onChanged);
			window.removeEventListener(LEARNING_PATHS_CHANGED_EVENT, onChanged);
		};
	}, [loadCommandCenter]);

	const handleStatusChange = async (status: NodeStatus) => {
		if (!data || !nodeId || data.node.status === status) return;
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
		if (!nodeId) return;
		setBusyAction(`chat:${kind}`);
		setError(null);
		try {
			const res = await apiFetch<{ chat: { id: string; title: string }; openingPrompt?: string }>(
				`/api/learning-paths/${encodeURIComponent(pathId)}/nodes/${encodeURIComponent(nodeId)}/start-chat`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ kind }),
				},
			);
			const nodeTitle = data?.node.title ?? allNodes.find((n) => n.id === nodeId)?.title ?? "this node";
			const openingPrompt =
				res.openingPrompt?.trim() ||
				(kind === "teach"
					? `Begin teaching "${nodeTitle}" using the learning path context.`
					: `Start a practice session on "${nodeTitle}" using the learning path context.`);
			// Stash BEFORE navigating so useChatController fires the opening
			// turn the instant /chat/:id opens — the session starts teaching
			// (or posing practice) instead of landing on an empty composer.
			stashOpeningPrompt(res.chat.id, openingPrompt, false);
			onPathMutated();
			router.push(`/chat/${encodeURIComponent(res.chat.id)}`);
		} catch (err) {
			setError(err instanceof Error ? err.message : `Could not start ${kind} chat.`);
			setBusyAction(null);
		}
	};

	const handleToggleLinkPicker = async () => {
		if (linkPickerOpen) {
			setLinkPickerOpen(false);
			return;
		}
		setLinkPickerOpen(true);
		setLoadingAvailable(true);
		setError(null);
		try {
			const [res, pathRes] = await Promise.all([
				apiFetch<{ chats: Array<{ id: string; title: string; kind?: string }> }>("/api/chats"),
				apiFetch<{ path: { nodes?: Array<{ id: string; title: string }>; chatLinks?: Array<{ chatId: string; nodeId: string }> } }>(
					`/api/learning-paths/${encodeURIComponent(pathId)}`,
				).catch(() => null),
			]);
			const linkedIds = new Set((data?.linkedChats ?? []).map((c) => c.chatId));
			const nodeTitleById = new Map(
				(pathRes?.path.nodes ?? allNodes).map((n) => [n.id, n.title] as const),
			);
			const linkedToOtherNode = new Map<string, string>();
			for (const link of pathRes?.path.chatLinks ?? []) {
				if (link.nodeId !== nodeId) {
					linkedToOtherNode.set(link.chatId, nodeTitleById.get(link.nodeId) ?? link.nodeId);
				}
			}
			setAvailableChats(
				(res.chats ?? [])
					.filter((ch) => ch.id && !linkedIds.has(ch.id) && ch.kind !== "architect")
					.map((ch) => ({
						chatId: ch.id,
						title: ch.title || ch.id,
						kind: ch.kind ?? "teach",
						...(linkedToOtherNode.has(ch.id)
							? { linkedNodeTitle: linkedToOtherNode.get(ch.id) }
							: {}),
					})),
			);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not load available sessions.");
		} finally {
			setLoadingAvailable(false);
		}
	};

	const handleLinkExisting = async (chatId: string) => {
		if (!nodeId) return;
		setBusyAction(`link:${chatId}`);
		setError(null);
		try {
			await apiFetch(
				`/api/learning-paths/${encodeURIComponent(pathId)}/nodes/${encodeURIComponent(nodeId)}/chats`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ chatId }),
				},
			);
			setLinkPickerOpen(false);
			await loadCommandCenter();
			onPathMutated();
		} catch (err) {
			if (err instanceof ApiError && err.status === 409) {
				setError(err.message || "That session is already linked to another node.");
				await loadCommandCenter();
				// Refresh the picker so the conflicting session is now badged/disabled.
				setLinkPickerOpen(false);
			} else {
				setError(err instanceof Error ? err.message : "Could not link existing session.");
			}
		} finally {
			setBusyAction(null);
		}
	};

	const handleUnlinkChat = async (chatId: string) => {
		if (!nodeId) return;
		setBusyAction(`unlink:${chatId}`);
		setError(null);
		try {
			await apiFetch(
				`/api/learning-paths/${encodeURIComponent(pathId)}/nodes/${encodeURIComponent(nodeId)}/chats/${encodeURIComponent(chatId)}`,
				{ method: "DELETE" },
			);
			await loadCommandCenter();
			onPathMutated();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not unlink session.");
		} finally {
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
					...(data.node.anchor ? { anchor: data.node.anchor } : {}),
					...(data.node.preRead ? { preRead: data.node.preRead } : {}),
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

	const handleToggleReadingPicker = async () => {
		if (readingPickerOpen) {
			setReadingPickerOpen(false);
			return;
		}
		setReadingPickerOpen(true);
		setLoadingAvailableReadings(true);
		setError(null);
		try {
			const res = await apiFetch<{
				items: Array<{ id: string; title: string; kind?: string; pathNodeId?: string | null }>;
			}>("/api/readings");
			const linkedIds = new Set((data?.readings ?? []).map((r) => r.id));
			const nodeTitleById = new Map(allNodes.map((n) => [n.id, n.title] as const));
			setAvailableReadings(
				(res.items ?? [])
					.filter((r) => r.id && !linkedIds.has(r.id))
					.map((r) => ({
						id: r.id,
						title: r.title || r.id,
						kind: r.kind ?? "reading",
						...(r.pathNodeId && r.pathNodeId !== nodeId
							? { linkedNodeTitle: nodeTitleById.get(r.pathNodeId) ?? r.pathNodeId }
							: {}),
					})),
			);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not load available readings.");
		} finally {
			setLoadingAvailableReadings(false);
		}
	};

	const handleAttachReading = async (readingId: string) => {
		if (!nodeId) return;
		setBusyAction(`attach-reading:${readingId}`);
		setError(null);
		try {
			await apiFetch(
				`/api/learning-paths/${encodeURIComponent(pathId)}/nodes/${encodeURIComponent(nodeId)}/readings`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ readingId }),
				},
			);
			setReadingPickerOpen(false);
			await loadCommandCenter();
			onPathMutated();
		} catch (err) {
			if (err instanceof ApiError && err.status === 409) {
				setError(err.message || "That reading is already attached to another node.");
				await loadCommandCenter();
				setReadingPickerOpen(false);
			} else {
				setError(err instanceof Error ? err.message : "Could not attach reading.");
			}
		} finally {
			setBusyAction(null);
		}
	};

	const handleDetachReading = async (readingId: string) => {
		if (!nodeId) return;
		setBusyAction(`detach-reading:${readingId}`);
		setError(null);
		try {
			await apiFetch(
				`/api/learning-paths/${encodeURIComponent(pathId)}/nodes/${encodeURIComponent(nodeId)}/readings/${encodeURIComponent(readingId)}`,
				{ method: "DELETE" },
			);
			await loadCommandCenter();
			onPathMutated();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not detach reading.");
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
		if (!nodeId || !artifactTitle.trim()) {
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

	const handleDeleteArtifact = async (artifactId: string) => {
		setBusyAction(`delete-artifact:${artifactId}`);
		setError(null);
		try {
			await apiFetch(`/api/learning-paths/${encodeURIComponent(pathId)}/artifacts/${encodeURIComponent(artifactId)}`, {
				method: "DELETE",
			});
			setConfirmingDeleteArtifactId(null);
			await loadCommandCenter();
			onPathMutated();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not delete artifact.");
		} finally {
			setBusyAction(null);
		}
	};

	if (!nodeId) {
		return (
			<div className="flex flex-col gap-2 rounded-lg border border-dashed border-(--lh-border-subtle) bg-(--lh-surface-sunken) p-4">
				<h3 className="font-ui text-xs font-bold uppercase tracking-wide text-muted-foreground">
					Select a node
				</h3>
				<p className="font-ui text-xs leading-relaxed text-muted-foreground">
					Choose any node in the map to inspect its canonical anchor, launch Teaching or Practice
					sessions, check R0–R5 mastery, view Mistakes watchpoints, and attach Readings.
				</p>
			</div>
		);
	}

	if (error && !data) {
		return (
			<div
				role="alert"
				className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 font-ui text-xs text-destructive"
			>
				{error}
			</div>
		);
	}

	if (loading && !data) {
		return (
			<div className="flex items-center justify-center gap-2 py-10 font-ui text-xs text-muted-foreground">
				<Loader2Icon className="size-4 animate-spin" />
				Loading node details…
			</div>
		);
	}

	if (!data) {
		return (
			<p className="py-8 text-center font-ui text-xs text-muted-foreground">
				Node data unavailable.
			</p>
		);
	}

	const nodeById = new Map(allNodes.map((n) => [n.id, n]));
	const filteredAvailableChats = availableChats.filter((c) => {
		const q = linkSearch.trim().toLowerCase();
		return !q || c.title.toLowerCase().includes(q);
	});
	const filteredAvailableReadings = availableReadings.filter((r) => {
		const q = readingSearch.trim().toLowerCase();
		return !q || r.title.toLowerCase().includes(q);
	});

	return (
		<div data-testid="node-command-center" className="flex flex-col gap-3">
			{error && (
				<div
					role="alert"
					className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 font-ui text-xs text-destructive"
				>
					{error}
				</div>
			)}

			{/* 1. Header & Ungated Progression */}
			<header className="flex flex-col gap-2">
				<div className="flex flex-wrap items-center gap-1.5">
					<span
						className={cn(
							"rounded-full border px-2 py-0.5 font-mono text-xs font-semibold",
							nodeTypeBadgeClass(data.node.type),
						)}
					>
						{NODE_TYPE_LABEL[data.node.type]}
					</span>
					<span className="font-mono text-xs text-muted-foreground">
						M{data.node.moduleIdx + 1} · N{data.node.nodeIdx + 1}
					</span>
					{data.unresolvedMistakes.length > 0 && (
						<span className="lp-pill lp-pill-error">
							{data.unresolvedMistakes.length} unresolved
						</span>
					)}
				</div>

				<h2 className="font-title text-xl tracking-tight leading-snug text-foreground">
					{data.node.title}
				</h2>

				{data.node.goal && (
					<p className="font-ui text-xs leading-relaxed text-muted-foreground">
						{data.node.goal}
					</p>
				)}

				<SegmentedControl<NodeStatus>
					ariaLabel="Node progression"
					size="sm"
					fullWidth
					disabled={busyAction !== null}
					value={data.node.status}
					onChange={(next) => void handleStatusChange(next)}
					options={NODE_STATUSES.map((s) => ({
						value: s,
						label: NODE_STATUS_LABEL[s],
					}))}
				/>
			</header>

			{/* 2. Pending Advisory Pivots (never silently restructure) */}
			{data.pendingPivots.length > 0 && (
				<section className="flex flex-col gap-2">
					{data.pendingPivots.map((pivot) => (
						<div key={pivot.id} className="lp-pivot-banner">
							<div className="flex items-center justify-between gap-2">
								<span className="font-ui text-xs font-semibold text-foreground">
									Advisory {pivot.pivotType} pivot
								</span>
								<span className="font-mono text-xs text-muted-foreground">
									{formatRelativeDate(pivot.createdAt)}
								</span>
							</div>
							<p className="font-ui text-xs leading-relaxed text-muted-foreground">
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
							<div className="flex flex-wrap items-center gap-1.5 pt-0.5">
								<Button
									type="button"
									size="sm"
									disabled={busyAction !== null}
									onClick={() => void handleResolvePivot(pivot.id, "accepted")}
								>
									<CheckIcon className="size-3.5" />
									Accept
								</Button>
								{onDiscussPivot && (
									<Button
										type="button"
										variant="outline"
										size="sm"
										onClick={() => onDiscussPivot(pivot, data.node)}
									>
										Discuss
									</Button>
								)}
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
				</section>
			)}

			{/* 3. Study Sessions */}
			<section className="flex flex-col gap-2 border-t border-(--lh-border-subtle) pt-3">
				<h3 className="font-ui text-xs font-bold uppercase tracking-wide text-muted-foreground">
					Study sessions
				</h3>
				<div className="flex flex-wrap items-center gap-2">
					<Button
						type="button"
						size="sm"
						disabled={busyAction !== null}
						onClick={() => void handleStartChat("teach")}
					>
						{busyAction === "chat:teach" ? (
							<Loader2Icon className="size-3.5 animate-spin" />
						) : (
							<MessageSquareIcon className="size-3.5" />
						)}
						Start Teaching
					</Button>
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={busyAction !== null}
						onClick={() => void handleStartChat("practice")}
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
						variant="ghost"
						size="sm"
						disabled={busyAction !== null}
						onClick={() => void handleToggleLinkPicker()}
					>
						Link Existing…
					</Button>
				</div>

				{linkPickerOpen && (
					<div className="flex flex-col gap-2 rounded-lg border border-(--lh-border-subtle) bg-(--lh-surface-sunken) p-3">
						<input
							type="search"
							value={linkSearch}
							onChange={(e) => setLinkSearch(e.target.value)}
							placeholder="Filter sessions by title…"
							aria-label="Filter available sessions"
							className="h-8 w-full rounded-md border border-input bg-background px-2 font-ui text-xs text-foreground outline-none transition-[color,border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
						/>
						{loadingAvailable ? (
							<p className="font-ui text-xs text-muted-foreground">Loading available sessions…</p>
						) : filteredAvailableChats.length === 0 ? (
							<p className="font-ui text-xs text-muted-foreground">
								{availableChats.length === 0
									? "No unlinked Teaching or Practice chats available."
									: "No sessions match your filter."}
							</p>
						) : (
							<div className="flex flex-col gap-1.5">
								{filteredAvailableChats.map((s) => (
									<div
										key={s.chatId}
										className="flex items-center gap-2 font-ui text-xs"
									>
										<span className="min-w-0 flex-1 truncate font-medium text-foreground">
											{s.title}
										</span>
										<span className="shrink-0 rounded-full border border-(--lh-border-subtle) bg-card px-2 py-0 font-mono text-xs text-muted-foreground">
											{s.kind === "teach" ? "teaching" : s.kind}
										</span>
										{s.linkedNodeTitle && (
											<span className="shrink-0 rounded-full border border-warning/40 bg-warning/10 px-2 py-0 font-mono text-xs text-warning">
												Linked to {s.linkedNodeTitle}
											</span>
										)}
										<Button
											type="button"
											variant="ghost"
											size="xs"
											disabled={busyAction !== null || Boolean(s.linkedNodeTitle)}
											title={s.linkedNodeTitle ? `Already linked to ${s.linkedNodeTitle}` : undefined}
											onClick={() => void handleLinkExisting(s.chatId)}
										>
											{busyAction === `link:${s.chatId}` && (
												<Loader2Icon className="size-3 animate-spin" />
											)}
											Link
										</Button>
									</div>
								))}
							</div>
						)}
					</div>
				)}

				{data.linkedChats.length > 0 && (
					<div className="flex flex-col gap-1.5 pt-1">
						{data.linkedChats.map((c) => (
							<div
								key={c.chatId}
								className="flex items-center gap-2 rounded-lg border border-(--lh-border-subtle) bg-(--lh-surface-sunken) px-3 py-2 font-ui text-xs"
							>
								<Link
									href={`/chat/${encodeURIComponent(c.chatId)}`}
									className="min-w-0 flex-1 truncate font-medium text-foreground transition-colors hover:text-primary"
								>
									{c.title}
								</Link>
								<span className="shrink-0 rounded-full border border-(--lh-border-subtle) bg-card px-2 py-0 font-mono text-xs text-muted-foreground">
									{c.kind === "teach" ? "teaching" : c.kind}
								</span>
								<Button
									type="button"
									variant="ghost"
									size="xs"
									disabled={busyAction !== null}
									onClick={() => void handleUnlinkChat(c.chatId)}
								>
									{busyAction === `unlink:${c.chatId}` && (
										<Loader2Icon className="size-3 animate-spin" />
									)}
									Unlink
								</Button>
							</div>
						))}
					</div>
				)}
			</section>

			{/* 4. Canonical Anchor, Reading & Optional Pre-Read */}
			<section className="flex flex-col gap-2 border-t border-(--lh-border-subtle) pt-3">
				<h3 className="font-ui text-xs font-bold uppercase tracking-wide text-muted-foreground">
					Canonical anchor & reading
				</h3>
				{data.node.anchor && (
					<p className="lp-anchor-box font-mono text-xs text-foreground">
						{formatAnchor(data.node.anchor)}
					</p>
				)}
				<div className="flex items-center gap-2">
					<select
						value={selectedReadingId}
						onChange={(e) => setSelectedReadingId(e.target.value)}
						aria-label="Linked reading"
						className="h-8 min-w-0 flex-1 rounded-md border border-(--lh-border-subtle) bg-(--lh-surface-sunken) px-2 font-ui text-xs text-foreground outline-none transition-[color,border-color,box-shadow] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
					>
						{data.readings.length === 0 ? (
							<option value="">No linked reading</option>
						) : (
							data.readings.map((r) => (
								<option key={r.id} value={r.id}>
									{r.title}
								</option>
							))
						)}
					</select>
					<Button
						type="button"
						variant="outline"
						size="xs"
						disabled={!selectedReadingId}
						onClick={() => {
							if (selectedReadingId) {
								router.push(`/readings/${encodeURIComponent(selectedReadingId)}`);
							}
						}}
					>
						<BookOpenIcon className="size-3" />
						Open in Reader
					</Button>
				</div>
				<aside className="lp-callout">
					{data.node.preRead && (
						<>
							<div className="font-ui text-xs font-semibold text-foreground">
								Optional light pre-reading
							</div>
							<p className="mt-0.5 font-ui text-xs text-muted-foreground">{data.node.preRead}</p>
						</>
					)}
					<div className={data.node.preRead ? "mt-2" : undefined}>
						<Button
							type="button"
							variant="ghost"
							size="xs"
							disabled={busyAction !== null}
							onClick={() => void handleGeneratePrimer()}
						>
							{busyAction === "primer" ? (
								<Loader2Icon className="size-3 animate-spin" />
							) : (
								<SparklesIcon className="size-3" />
							)}
							Primer
						</Button>
					</div>
				</aside>
			</section>

			{/* 5. Interleaved Prior Nodes */}
			{data.node.interleaveIds.length > 0 && (
				<section className="flex flex-col gap-2 border-t border-(--lh-border-subtle) pt-3">
					<h3 className="font-ui text-xs font-bold uppercase tracking-wide text-muted-foreground">
						Interleaved prior nodes
					</h3>
					<div className="flex flex-wrap gap-1.5">
						{data.node.interleaveIds.map((priorId) => {
							const prior = nodeById.get(priorId);
							if (!prior) return null;
							return (
								<Button
									key={priorId}
									type="button"
									variant="outline"
									size="sm"
									onClick={() => onSelectNode?.(prior.id)}
								>
									{prior.title}
								</Button>
							);
						})}
					</div>
				</section>
			)}

			{/* 6. Practice v2 Mastery Summary (R0–R5) */}
			<section className="flex flex-col gap-2 border-t border-(--lh-border-subtle) pt-3">
				<h3 className="flex items-center gap-1.5 font-ui text-xs font-bold uppercase tracking-wide text-muted-foreground">
					<DumbbellIcon className="size-3.5" />
					Practice mastery (R0–R5)
				</h3>
				{data.practiceSummaries.length === 0 ? (
					<p className="font-ui text-xs text-muted-foreground">
						No Practice v2 sessions linked yet.
					</p>
				) : (
					<div className="flex flex-col gap-2">
						{data.practiceSummaries.map((ps) => {
							const summary = summarizeRungs(
								ps as typeof ps & {
									statusDistribution?: Readonly<Record<string, number>>;
									outcomeDistribution?: Readonly<Record<string, number>>;
								},
							);
							return (
								<div
									key={ps.chatId}
									className="flex flex-col gap-2 rounded-lg border border-(--lh-border-subtle) bg-(--lh-surface-sunken) p-3"
								>
									<div className="flex items-center justify-between gap-2">
										<Link
											href={`/chat/${encodeURIComponent(ps.chatId)}`}
											className="truncate font-ui text-xs font-medium text-foreground hover:text-primary"
										>
											{ps.title}
										</Link>
										<span className="shrink-0 font-mono text-xs text-muted-foreground">
											{ps.retestQueueCount} open retest
											{ps.retestQueueCount === 1 ? "" : "s"}
										</span>
									</div>
									<div className="flex flex-wrap gap-1.5 font-mono text-xs">
										<span className="rounded-md border border-success/40 bg-success/10 px-1.5 py-0.5 text-success">
											{summary.solid} solid
										</span>
										<span className="rounded-md border border-warning/40 bg-warning/10 px-1.5 py-0.5 text-warning">
											{summary.shaky} shaky
										</span>
										<span className="rounded-md border border-destructive/40 bg-destructive/10 px-1.5 py-0.5 text-destructive">
											{summary.missed} missed
										</span>
									</div>
									{(typeof ps.attemptCount === "number" ||
										typeof ps.missCount === "number" ||
										typeof ps.resolvedTargetCount === "number") && (
										<p className="font-mono text-xs text-muted-foreground">
											{typeof ps.resolvedTargetCount === "number" &&
												`${ps.resolvedTargetCount} resolved`}
											{typeof ps.resolvedTargetCount === "number" &&
												(typeof ps.attemptCount === "number" || typeof ps.missCount === "number") &&
												" · "}
											{typeof ps.attemptCount === "number" && `${ps.attemptCount} attempts`}
											{typeof ps.attemptCount === "number" && typeof ps.missCount === "number" && " · "}
											{typeof ps.missCount === "number" && `${ps.missCount} misses`}
										</p>
									)}
									<div className="grid grid-cols-6 gap-1 text-center font-mono text-xs">
										{summary.rungs.map((r) => (
											<div
												key={r.rung}
												className={cn(
													"rounded-sm border px-1 py-0.5",
													r.count > 0
														? "border-foreground/30 bg-muted text-foreground"
														: "border-border bg-card text-muted-foreground",
												)}
											>
												<div>{r.rung}</div>
												<div className="font-semibold">{r.count}</div>
											</div>
										))}
									</div>
								</div>
							);
						})}
					</div>
				)}
			</section>

			{/* 7. Unresolved Mistakes Watchpoints */}
			<section className="flex flex-col gap-2 border-t border-(--lh-border-subtle) pt-3">
				<div className="flex items-center justify-between gap-2">
					<h3 className="flex items-center gap-1.5 font-ui text-xs font-bold uppercase tracking-wide text-muted-foreground">
						<AlertTriangleIcon className="size-3.5" />
						Mistakes watchpoints ({data.unresolvedMistakes.length})
					</h3>
					<Link href="/mistakes" className="font-ui text-xs text-primary hover:underline">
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
								href={mistakeHref(m.id)}
								className="flex flex-col gap-1 rounded-lg border border-(--lh-border-subtle) bg-(--lh-surface-sunken) p-2.5 transition-colors hover:border-(--lh-accent)"
							>
								<div className="flex items-center justify-between gap-2">
									<span className="truncate font-ui text-xs font-medium text-foreground">
										{stripMarkdownForPreview(m.concept)}
									</span>
									<span className="shrink-0 rounded-full border border-destructive/40 bg-destructive/10 px-2 py-0 font-mono text-xs text-destructive">
										{m.cause}
									</span>
								</div>
								<p className="line-clamp-2 font-ui text-xs text-muted-foreground">
									{stripMarkdownForPreview(m.howToAvoid || m.whyHappened)}
								</p>
							</Link>
						))}
					</div>
				)}
			</section>

			{/* 8. Attached Readings */}
			<section className="flex flex-col gap-2 border-t border-(--lh-border-subtle) pt-3">
				<div className="flex items-center justify-between gap-2">
					<h3 className="flex items-center gap-1.5 font-ui text-xs font-bold uppercase tracking-wide text-muted-foreground">
						<BookOpenIcon className="size-3.5" />
						Attached readings ({data.readings.filter((r) => r.status !== "failed").length})
					</h3>
					<Button
						type="button"
						variant="ghost"
						size="xs"
						disabled={busyAction !== null}
						onClick={() => void handleToggleReadingPicker()}
					>
						{readingPickerOpen ? <XIcon className="size-3.5" /> : <PlusIcon className="size-3.5" />}
						{readingPickerOpen ? "Cancel" : "Attach existing…"}
					</Button>
				</div>

				{readingPickerOpen && (
					<div className="flex flex-col gap-2 rounded-lg border border-(--lh-border-subtle) bg-(--lh-surface-sunken) p-3">
						<input
							type="search"
							value={readingSearch}
							onChange={(e) => setReadingSearch(e.target.value)}
							placeholder="Filter readings by title…"
							aria-label="Filter available readings"
							className="h-8 w-full rounded-md border border-input bg-background px-2 font-ui text-xs text-foreground outline-none transition-[color,border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
						/>
						{loadingAvailableReadings ? (
							<p className="font-ui text-xs text-muted-foreground">Loading available readings…</p>
						) : filteredAvailableReadings.length === 0 ? (
							<p className="font-ui text-xs text-muted-foreground">
								{availableReadings.length === 0
									? "No unattached readings available."
									: "No readings match your filter."}
							</p>
						) : (
							<div className="flex flex-col gap-1.5">
								{filteredAvailableReadings.map((r) => (
									<div key={r.id} className="flex items-center gap-2 font-ui text-xs">
										<span className="min-w-0 flex-1 truncate font-medium text-foreground">{r.title}</span>
										<span className="shrink-0 rounded-full border border-(--lh-border-subtle) bg-card px-2 py-0 font-mono text-xs text-muted-foreground">
											{r.kind}
										</span>
										{r.linkedNodeTitle && (
											<span className="shrink-0 rounded-full border border-warning/40 bg-warning/10 px-2 py-0 font-mono text-xs text-warning">
												Attached to {r.linkedNodeTitle}
											</span>
										)}
										<Button
											type="button"
											variant="ghost"
											size="xs"
											disabled={busyAction !== null || Boolean(r.linkedNodeTitle)}
											title={r.linkedNodeTitle ? `Already attached to ${r.linkedNodeTitle}` : undefined}
											onClick={() => void handleAttachReading(r.id)}
										>
											{busyAction === `attach-reading:${r.id}` && (
												<Loader2Icon className="size-3 animate-spin" />
											)}
											Attach
										</Button>
									</div>
								))}
							</div>
						)}
					</div>
				)}

				{data.readings.length === 0 ? (
					<p className="font-ui text-xs text-muted-foreground">
						No readings attached yet. Click Primer above to generate one, or attach an existing reading.
					</p>
				) : (
					<div className="flex flex-col gap-1.5">
						{data.readings.map((r) => (
							<div
								key={r.id}
								className="flex items-center justify-between gap-2 rounded-lg border border-(--lh-border-subtle) bg-(--lh-surface-sunken) px-3 py-2 font-ui text-xs"
							>
								<Link
									href={`/readings/${encodeURIComponent(r.id)}`}
									className="min-w-0 flex-1 truncate font-medium text-foreground transition-colors hover:text-primary"
								>
									{r.title}
								</Link>
								<span className="shrink-0 rounded-full border border-border bg-muted px-2 py-0 font-mono text-xs text-muted-foreground">
									{r.kind}
								</span>
								{r.status !== "ready" && (
									<span className="shrink-0 rounded-full border border-warning/40 bg-warning/10 px-2 py-0 font-mono text-xs text-warning">
										{r.status}
									</span>
								)}
								<Button
									type="button"
									variant="ghost"
									size="xs"
									disabled={busyAction !== null}
									onClick={() => void handleDetachReading(r.id)}
								>
									{busyAction === `detach-reading:${r.id}` && (
										<Loader2Icon className="size-3 animate-spin" />
									)}
									Unlink
								</Button>
							</div>
						))}
					</div>
				)}
			</section>

			{/* 9. Saved Artifacts */}
			<section className="flex flex-col gap-2 border-t border-(--lh-border-subtle) pt-3">
				<div className="flex items-center justify-between gap-2">
					<h3 className="flex items-center gap-1.5 font-ui text-xs font-bold uppercase tracking-wide text-muted-foreground">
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
						{artifactOpen ? "Cancel" : "Add artifact"}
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
							aria-label="Artifact kind"
							className="h-8 rounded-md border border-input bg-card px-2 font-ui text-xs text-foreground outline-none transition-[color,border-color,box-shadow] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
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
							className="h-8 rounded-md border border-input bg-card px-2 font-ui text-xs text-foreground outline-none transition-[color,border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
						/>
						<textarea
							value={artifactContent}
							onChange={(e) => setArtifactContent(e.target.value)}
							placeholder="Markdown content, retrieval cue, or code snippet…"
							rows={3}
							className="resize-y rounded-md border border-input bg-card px-2 py-1.5 font-ui text-xs text-foreground outline-none transition-[color,border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
						/>
						<div className="flex justify-end">
							<Button type="submit" size="sm" disabled={busyAction !== null}>
								{busyAction === "artifact" ? (
									<Loader2Icon className="size-3.5 animate-spin" />
								) : (
									<FilePlus2Icon className="size-3.5" />
								)}
								Save artifact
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
								className="flex flex-col gap-1 rounded-lg border border-(--lh-border-subtle) bg-(--lh-surface-sunken) p-2.5"
							>
								<div className="flex items-center justify-between gap-2">
									<span className="truncate font-ui text-xs font-medium text-foreground">
										{a.title}
									</span>
									<div className="flex shrink-0 items-center gap-1.5">
										{a.contentMd && (
											<button
												type="button"
												data-testid="artifact-sentence-reader-open"
												onClick={() =>
													requestOpenSentenceReader({
														sourceKind: "path_artifact",
														sourceId: a.id,
														title: a.title,
														markdown: stripLeadingFrontmatter(a.contentMd),
													})
												}
												className="inline-flex items-center gap-1 rounded border border-border bg-card px-1.5 py-0.5 font-ui text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
											>
												<BookOpenTextIcon className="size-3" />
												Read
											</button>
										)}
										{isMetaSummaryArtifactContent(a.contentMd) && (
											<span className="shrink-0 rounded-full border border-warning/40 bg-warning/10 px-2 py-0 font-mono text-xs text-warning">
												Legacy meta-summary
											</span>
										)}
										<span className="shrink-0 rounded-full border border-border bg-muted px-2 py-0 font-mono text-xs text-muted-foreground">
											{a.kind}
										</span>
										<Button
											type="button"
											variant="ghost"
											size="xs"
											disabled={busyAction !== null}
											onClick={() => {
												if (confirmingDeleteArtifactId === a.id) {
													void handleDeleteArtifact(a.id);
												} else {
													setConfirmingDeleteArtifactId(a.id);
												}
											}}
											onBlur={() => {
												if (confirmingDeleteArtifactId === a.id) setConfirmingDeleteArtifactId(null);
											}}
											className={confirmingDeleteArtifactId === a.id ? "text-destructive" : undefined}
										>
											{busyAction === `delete-artifact:${a.id}` && (
												<Loader2Icon className="size-3 animate-spin" />
											)}
											{confirmingDeleteArtifactId === a.id ? "Confirm delete" : "Delete"}
										</Button>
									</div>
								</div>
								{a.contentMd && (
									<p className="line-clamp-3 whitespace-pre-wrap font-ui text-xs text-muted-foreground">
										{isMetaSummaryArtifactContent(a.contentMd)
											? "Saved as a completion note — not study content."
											: stripMarkdownForPreview(stripLeadingFrontmatter(a.contentMd))}
									</p>
								)}
							</div>
						))}
					</div>
				)}
			</section>

			{onDiscussPivot && (
				<div className="flex items-center gap-1.5 border-t border-(--lh-border-subtle) pt-3 font-ui text-xs text-muted-foreground">
					<SparklesIcon className="size-3.5 text-primary" />
					<span>Need to restructure this node? Use the Architect tab.</span>
				</div>
			)}
		</div>
	);
}
