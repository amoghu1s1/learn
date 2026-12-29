"use client";

import { useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type RefObject } from "react";
import { useInteractionLayers } from "./interaction-layers";
import { findSurfaceBoundary, registerSurfaceBoundary, type SurfaceTarget } from "./surface-targets";
import { pageSurfaceRank } from "./page-surface-frame";
import type { PanelViewKey } from "./right-panel-layout";

/** A re-entered (even hide-retained) view always receives a fresh target. */
export function usePageSurfaceBoundary({ active, viewKey, bodyRef, frameRef, panelRef, panelView }: {
	active: boolean;
	viewKey: string;
	bodyRef: RefObject<HTMLElement | null>;
	frameRef?: RefObject<HTMLElement | null>;
	panelRef?: RefObject<HTMLElement | null>;
	panelView?: PanelViewKey;
	panelAvailable?: boolean;
	readSessionPanel?: () => unknown;
}): SurfaceTarget | undefined {
	const controller = useInteractionLayers();
	const latest = useRef({ panelView }); latest.current = { panelView };
	const layoutKey = panelView && JSON.stringify(panelView);
	const [current, setCurrent] = useState<{ viewKey: string; target: SurfaceTarget }>();
	useLayoutEffect(() => {
		if (!active || !bodyRef.current) return;
		const lifetime = new AbortController();
		const boundary = registerSurfaceBoundary(bodyRef.current, lifetime.signal, controller, frameRef?.current ?? bodyRef.current, panelRef?.current, latest.current.panelView);
		setCurrent({ viewKey, target: boundary.target });
		return () => lifetime.abort();
	}, [active, viewKey, layoutKey, bodyRef, frameRef, panelRef, controller]);
	return active && current?.viewKey === viewKey && findSurfaceBoundary(current.target) ? current.target : undefined;
}

/** Floating page chrome shares its own page surfaces' integer rank. */
export function useSurfaceChromeStyle(target: SurfaceTarget | undefined): CSSProperties | undefined {
	const controller = useInteractionLayers();
	const layers = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getServerSnapshot);
	const boundary = findSurfaceBoundary(target);
	let order = 0;
	for (const layer of layers) {
		const root = layer.rootRef.current;
		if (root?.hasAttribute("data-page-surface") && boundary?.stack?.contains(root)) order = Math.max(order, layer.order);
	}
	return order ? { zIndex: pageSurfaceRank(order) } : undefined;
}

/** Geometry and coverage for page views, without a separate stacking context. */
export function SurfaceRegion({ target, children }: { target: SurfaceTarget | undefined; children?: ReactNode }) {
	const controller = useInteractionLayers();
	const [stack, setStack] = useState<HTMLDivElement | null>(null);
	useLayoutEffect(() => {
		const boundary = findSurfaceBoundary(target);
		if (!boundary || !stack) return;
		boundary.stack = stack;
		const retained = new Map<HTMLElement, { inert: string | null; hidden: string | null }>();
		const restore = (element: HTMLElement) => {
			const original = retained.get(element);
			if (!original) return;
			for (const [name, value] of [["inert", original.inert], ["aria-hidden", original.hidden]] as const) {
				if (value === null) element.removeAttribute(name); else element.setAttribute(name, value);
			}
			retained.delete(element);
		};
		const reconcile = () => {
			const views = controller.getSnapshot().filter(layer => layer.kind === "view" && !!layer.rootRef.current && stack.contains(layer.rootRef.current));
			const foreground = views.at(-1)?.rootRef.current;
			const covered = new Set<HTMLElement>();
			if (foreground) {
				for (const child of boundary.body.children) if (child !== stack && child instanceof HTMLElement) covered.add(child);
				for (const view of views) if (view.rootRef.current && view.rootRef.current !== foreground) covered.add(view.rootRef.current);
			}
			for (const element of retained.keys()) if (!covered.has(element)) restore(element);
			for (const element of covered) {
				if (!retained.has(element)) retained.set(element, { inert: element.getAttribute("inert"), hidden: element.getAttribute("aria-hidden") });
				element.setAttribute("inert", "");
				element.setAttribute("aria-hidden", "true");
			}
		};
		const remember = (event: FocusEvent) => {
			const element = event.target;
			if (!(element instanceof HTMLElement)) return;
			const owner = controller.ownerOf(element)?.rootRef.current;
			boundary.remembered.set(owner && stack.contains(owner) ? owner : boundary.body, element);
		};
		boundary.body.addEventListener("focusin", remember);
		const focused = boundary.body.ownerDocument.activeElement;
		if (focused instanceof HTMLElement && boundary.body.contains(focused)) boundary.remembered.set(boundary.body, focused);
		const unsubscribe = controller.subscribe(reconcile);
		reconcile();
		return () => {
			unsubscribe();
			boundary.body.removeEventListener("focusin", remember);
			if (boundary.stack === stack) boundary.stack = null;
			for (const element of retained.keys()) restore(element);
		};
	}, [target, stack, controller]);
	return <div ref={setStack} data-session-surface-region="" className="pointer-events-none absolute inset-0">
		{children}
		<div data-session-surface-mounts="" style={{ display: "contents" }} />
	</div>;
}
