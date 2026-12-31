"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import type { LearningPathDetail, LearningPathNodeRecord } from "../contract.ts";
import {
	NODE_STATUS_LABEL,
	NODE_TYPE_LABEL,
	formatAnchor,
	nodeTypeBadgeClass,
} from "./path-ui-helpers.ts";

export type StudioViewMode = "topology" | "lanes";

export interface TopologyMapProps {
	readonly path: LearningPathDetail;
	readonly mode: StudioViewMode;
	readonly selectedNodeId: string | null;
	readonly onSelectNode: (nodeId: string) => void;
}

interface EdgeSpec {
	readonly from: string;
	readonly to: string;
	readonly kind: "interleave" | "bridge";
}

function collectEdges(path: LearningPathDetail): EdgeSpec[] {
	const edges: EdgeSpec[] = [];
	const seen = new Set<string>();
	const nodeSet = new Set(path.nodes.map((n) => n.id));
	for (const node of path.nodes) {
		for (const priorId of node.interleaveIds) {
			if (!nodeSet.has(priorId) || priorId === node.id) continue;
			const key = `${priorId}->${node.id}`;
			if (seen.has(key)) continue;
			seen.add(key);
			edges.push({
				from: priorId,
				to: node.id,
				kind: node.type === "bridge" ? "bridge" : "interleave",
			});
		}
	}
	// Also draw accepted pivot bridge edges if the pivot had a source nodeId
	for (const pivot of path.pivots) {
		if (pivot.status === "accepted" && pivot.nodeId && nodeSet.has(pivot.nodeId)) {
			const insertedNodeId = (
				pivot as typeof pivot & { insertedNodeId?: string | null }
			).insertedNodeId;
			let inserted = insertedNodeId
				? path.nodes.find((n) => n.id === insertedNodeId)
				: undefined;
			if (!inserted) {
				// Legacy rows without insertedNodeId: fall back to title matching.
				const proposedTitle = pivot.proposedNode?.title;
				if (!proposedTitle) continue;
				inserted = path.nodes.find(
					(n) => n.id !== pivot.nodeId && n.title === proposedTitle && n.type === "bridge",
				);
			}
			if (!inserted) continue;
			const key = `${pivot.nodeId}->${inserted.id}`;
			if (seen.has(key)) continue;
			seen.add(key);
			edges.push({ from: pivot.nodeId, to: inserted.id, kind: "bridge" });
		}
	}
	return edges;
}

export function TopologyMap({
	path,
	mode,
	selectedNodeId,
	onSelectNode,
}: TopologyMapProps) {
	const canvasRef = useRef<HTMLDivElement>(null);
	const svgRef = useRef<SVGSVGElement>(null);
	const cardRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
	const [hoveredId, setHoveredId] = useState<string | null>(null);
	const [focusedId, setFocusedId] = useState<string | null>(null);
	const [edgePaths, setEdgePaths] = useState<Array<EdgeSpec & { d: string }>>([]);
	const [svgSize, setSvgSize] = useState<{ width: number; height: number }>({
		width: 1,
		height: 1,
	});

	const modules = useMemo(() => {
		const grouped = new Map<number, LearningPathNodeRecord[]>();
		for (const node of path.nodes) {
			const bucket = grouped.get(node.moduleIdx);
			if (bucket) bucket.push(node);
			else grouped.set(node.moduleIdx, [node]);
		}
		return Array.from(grouped.entries())
			.sort(([a], [b]) => a - b)
			.map(([moduleIdx, nodes]) => ({
				moduleIdx,
				nodes: nodes.slice().sort((a, b) => a.nodeIdx - b.nodeIdx),
			}));
	}, [path.nodes]);

	const gridIds = useMemo(() => modules.map((m) => m.nodes.map((n) => n.id)), [modules]);

	const pendingPivotCountByNode = useMemo(() => {
		const map = new Map<string, number>();
		for (const pivot of path.pivots) {
			if (pivot.status === "pending" && pivot.nodeId) {
				map.set(pivot.nodeId, (map.get(pivot.nodeId) ?? 0) + 1);
			}
		}
		return map;
	}, [path.pivots]);

	const chatCountByNode = useMemo(() => {
		const map = new Map<string, number>();
		for (const link of path.chatLinks) {
			map.set(link.nodeId, (map.get(link.nodeId) ?? 0) + 1);
		}
		return map;
	}, [path.chatLinks]);

	const moduleTitleByIdx = useMemo(() => {
		const map = new Map<number, string>();
		for (const mod of path.modules ?? []) {
			const raw = mod as unknown as { idx?: unknown; moduleIdx?: unknown; title?: unknown };
			const idx =
				typeof raw.idx === "number" ? raw.idx : typeof raw.moduleIdx === "number" ? raw.moduleIdx : null;
			if (idx !== null && typeof raw.title === "string" && raw.title.trim().length > 0) {
				map.set(idx, raw.title);
			}
		}
		return map;
	}, [path.modules]);

	const moduleGoalByIdx = useMemo(() => {
		const map = new Map<number, string>();
		for (const mod of path.modules ?? []) {
			const raw = mod as unknown as { idx?: unknown; moduleIdx?: unknown; goal?: unknown };
			const idx =
				typeof raw.idx === "number" ? raw.idx : typeof raw.moduleIdx === "number" ? raw.moduleIdx : null;
			if (idx !== null && typeof raw.goal === "string" && raw.goal.trim().length > 0) {
				map.set(idx, raw.goal.trim());
			}
		}
		return map;
	}, [path.modules]);

	const edges = useMemo(() => collectEdges(path), [path]);

	const focusId = hoveredId ?? focusedId;
	const neighbors = useMemo(() => {
		if (!focusId || mode !== "topology") return null;
		const set = new Set<string>([focusId]);
		for (const e of edges) {
			if (e.from === focusId || e.to === focusId) {
				set.add(e.from);
				set.add(e.to);
			}
		}
		return set;
	}, [focusId, mode, edges]);

	const recomputeEdges = useCallback(() => {
		const canvas = canvasRef.current;
		if (!canvas || mode !== "topology") return;
		const base = canvas.getBoundingClientRect();
		const width = Math.max(canvas.scrollWidth, base.width, 1);
		const height = Math.max(canvas.scrollHeight, base.height, 1);
		setSvgSize({ width, height });

		const next: Array<EdgeSpec & { d: string }> = [];
		for (const edge of edges) {
			const fromCard = cardRefs.current.get(edge.from);
			const toCard = cardRefs.current.get(edge.to);
			if (!fromCard || !toCard) continue;
			const a = fromCard.getBoundingClientRect();
			const b = toCard.getBoundingClientRect();
			if (a.width === 0 && b.width === 0) continue;

			const ax = a.left - base.left - canvas.clientLeft + canvas.scrollLeft;
			const ay = a.top - base.top - canvas.clientTop + canvas.scrollTop;
			const bx = b.left - base.left - canvas.clientLeft + canvas.scrollLeft;
			const by = b.top - base.top - canvas.clientTop + canvas.scrollTop;

			const sameColumn = Math.abs(ax - bx) < 40;
			let d: string;
			if (sameColumn) {
				const x1 = ax + a.width;
				const y1 = ay + a.height * 0.5;
				const x2 = bx + b.width;
				const y2 = by + b.height * 0.5;
				const maxRight = Math.max(0, width - x1 - 4);
				const bulge = Math.min(18, maxRight, Math.max(12, Math.abs(y2 - y1) * 0.16));
				d = `M ${x1} ${y1} C ${x1 + bulge} ${y1}, ${x2 + bulge} ${y2}, ${x2} ${y2}`;
			} else {
				const leftToRight = ax < bx;
				const x1 = leftToRight ? ax + a.width : ax;
				const y1 = ay + a.height * 0.5;
				const x2 = leftToRight ? bx : bx + b.width;
				const y2 = by + b.height * 0.5;
				const dx = Math.max(36, Math.abs(x2 - x1) * 0.45);
				const c1x = leftToRight ? x1 + dx : x1 - dx;
				const c2x = leftToRight ? x2 - dx : x2 + dx;
				d = `M ${x1} ${y1} C ${c1x} ${y1}, ${c2x} ${y2}, ${x2} ${y2}`;
			}
			next.push({ ...edge, d });
		}
		setEdgePaths(next);
	}, [edges, mode]);

	useEffect(() => {
		if (mode !== "topology") return;
		const raf = requestAnimationFrame(recomputeEdges);
		const canvas = canvasRef.current;
		const observer =
			typeof ResizeObserver === "function" && canvas
				? new ResizeObserver(() => requestAnimationFrame(recomputeEdges))
				: null;
		if (observer && canvas) observer.observe(canvas);
		const fonts = (document as Document & { fonts?: { ready?: Promise<unknown> } }).fonts;
		if (fonts?.ready) {
			void fonts.ready.then(() => requestAnimationFrame(recomputeEdges));
		}
		return () => {
			cancelAnimationFrame(raf);
			observer?.disconnect();
		};
	}, [mode, recomputeEdges, modules]);

	const handleKeyDown = (
		e: React.KeyboardEvent<HTMLButtonElement>,
		colIdx: number,
		rowIdx: number,
	) => {
		if (gridIds.length === 0) return;
		const col = gridIds[colIdx] ?? [];
		let targetId: string | undefined;
		if (e.key === "ArrowDown" && col.length > 0) {
			e.preventDefault();
			targetId = col[(rowIdx + 1) % col.length];
		} else if (e.key === "ArrowUp" && col.length > 0) {
			e.preventDefault();
			targetId = col[(rowIdx - 1 + col.length) % col.length];
		} else if (e.key === "ArrowRight") {
			e.preventDefault();
			const nextCol = gridIds[(colIdx + 1) % gridIds.length];
			targetId = nextCol?.[Math.min(rowIdx, nextCol.length - 1)];
		} else if (e.key === "ArrowLeft") {
			e.preventDefault();
			const prevCol = gridIds[(colIdx - 1 + gridIds.length) % gridIds.length];
			targetId = prevCol?.[Math.min(rowIdx, prevCol.length - 1)];
		}
		if (targetId) cardRefs.current.get(targetId)?.focus();
	};

	const renderNodeCard = (
		node: LearningPathNodeRecord,
		colIdx: number,
		rowIdx: number,
	) => {
		const isSelected = node.id === selectedNodeId;
		const pivotCount = pendingPivotCountByNode.get(node.id) ?? 0;
		const chatCount = chatCountByNode.get(node.id) ?? 0;
		const watchpointCount = node.unresolvedMistakeCount ?? 0;
		const isNeighbor = Boolean(neighbors && node.id !== focusId && neighbors.has(node.id));
		const isDimmed = Boolean(neighbors && !neighbors.has(node.id));
		return (
			<button
				key={node.id}
				ref={(el) => {
					if (el) cardRefs.current.set(node.id, el);
					else cardRefs.current.delete(node.id);
				}}
				type="button"
				data-node-id={node.id}
				data-testid={`path-node-card-${node.id}`}
				aria-pressed={isSelected}
				onClick={() => onSelectNode(node.id)}
				onMouseEnter={() => setHoveredId(node.id)}
				onMouseLeave={() => setHoveredId((prev) => (prev === node.id ? null : prev))}
				onFocus={() => setFocusedId(node.id)}
				onBlur={() => setFocusedId((prev) => (prev === node.id ? null : prev))}
				onKeyDown={(e) => handleKeyDown(e, colIdx, rowIdx)}
				className={cn(
					"lp-node-card",
					isSelected && "is-selected",
					pivotCount > 0 && "has-pivot",
					isNeighbor && "is-neighbor",
					isDimmed && "is-dimmed",
				)}
			>
				<div className="lp-node-card-head">
					<span
						className={cn(
							"inline-block rounded-full border px-2 py-0.5 font-mono text-xs font-semibold",
							nodeTypeBadgeClass(node.type),
						)}
					>
						{NODE_TYPE_LABEL[node.type]}
					</span>
					<span
						className={cn(
							"lp-prog-dot is-" + node.status,
							node.status === "unstarted" && "text-muted-foreground",
						)}
					>
						{NODE_STATUS_LABEL[node.status]}
					</span>
				</div>
				<div className="lp-node-card-title font-ui text-foreground">{node.title}</div>
				{node.anchor && (
					<div className="lp-node-card-anchor font-mono">{formatAnchor(node.anchor)}</div>
				)}
				{(chatCount > 0 || pivotCount > 0 || watchpointCount > 0) && (
					<div className="lp-node-card-foot">
						{chatCount > 0 && (
							<span className="font-mono text-xs text-muted-foreground">
								{chatCount} chat{chatCount === 1 ? "" : "s"}
							</span>
						)}
						{watchpointCount > 0 && (
							<span className="lp-pill lp-pill-error">{watchpointCount} watchpoint</span>
						)}
						{pivotCount > 0 && (
							<span className="lp-pill lp-pill-warning">
								Pivot{pivotCount > 1 ? ` (${pivotCount})` : ""}
							</span>
						)}
					</div>
				)}
			</button>
		);
	};

	if (mode === "topology") {
		return (
			<div
				ref={canvasRef}
				aria-label="Path topology map"
				className="lp-topology-canvas"
			>
				<svg
					ref={svgRef}
					aria-hidden="true"
					className="lp-topology-edges"
					width={svgSize.width}
					height={svgSize.height}
					viewBox={`0 0 ${Math.max(1, svgSize.width)} ${Math.max(1, svgSize.height)}`}
				>
					{edgePaths.map((edge) => {
						const touches = focusId ? edge.from === focusId || edge.to === focusId : false;
						return (
							<path
								key={`${edge.from}->${edge.to}`}
								d={edge.d}
								className={cn(
									"lp-edge",
									edge.kind === "bridge" && "lp-edge-bridge",
									focusId && (touches ? "is-active" : "is-dimmed"),
								)}
							/>
						);
					})}
				</svg>

				<div className="lp-topology-columns">
					{modules.map((mod, colIdx) => {
						const consolidated = mod.nodes.filter((n) => n.status === "consolidated").length;
						const moduleTitle =
							moduleTitleByIdx.get(mod.moduleIdx) ?? `Module ${mod.moduleIdx + 1}`;
						return (
							<section
								key={mod.moduleIdx}
								aria-label={moduleTitle}
								className="lp-module-col"
							>
								<header className="lp-module-header">
									<span className="lp-module-idx font-mono text-xs">M{mod.moduleIdx + 1}</span>
									<h3 className="lp-module-title font-ui">{moduleTitle}</h3>
									<span className="font-mono text-xs text-muted-foreground">
										{consolidated}/{mod.nodes.length}
									</span>
								</header>
								<div className="lp-module-nodes">
									{mod.nodes.map((node, rowIdx) => renderNodeCard(node, colIdx, rowIdx))}
								</div>
							</section>
						);
					})}
				</div>
			</div>
		);
	}

	return (
		<div aria-label="Path module lanes" className="lp-lanes-stack">
			{modules.map((mod, colIdx) => {
				const consolidated = mod.nodes.filter((n) => n.status === "consolidated").length;
				const moduleTitle =
					moduleTitleByIdx.get(mod.moduleIdx) ?? `Module ${mod.moduleIdx + 1}`;
				const moduleGoal = moduleGoalByIdx.get(mod.moduleIdx);
				return (
					<section
						key={mod.moduleIdx}
						aria-label={moduleTitle}
						className="lp-lane"
					>
						<header className="lp-module-header">
							<span className="lp-module-idx font-mono text-xs">M{mod.moduleIdx + 1}</span>
							<h3 className="lp-module-title font-ui">{moduleTitle}</h3>
							<span className="font-mono text-xs text-muted-foreground">
								{consolidated}/{mod.nodes.length}
							</span>
						</header>
						{moduleGoal && (
							<p className="lp-module-goal font-ui text-xs text-muted-foreground">{moduleGoal}</p>
						)}
						<div className="lp-lane-grid">
							{mod.nodes.map((node, rowIdx) => renderNodeCard(node, colIdx, rowIdx))}
						</div>
					</section>
				);
			})}
		</div>
	);
}
