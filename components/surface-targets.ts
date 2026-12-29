import type { PanelViewKey } from "./right-panel-layout";
import type { InteractionLayersController } from "./interaction-layers";
import { rightPanelState, type RightPanelState } from "./right-panel-state";

/** Opaque handle identifying a mounted page surface instance. */
export type SurfaceTarget = Readonly<Record<string, never>>;

/** Private, live view-instance registry. Tokens carry no serializable routing data. */
export interface SurfaceBoundary {
	target: SurfaceTarget;
	frame: HTMLElement;
	body: HTMLElement;
	stack: HTMLElement | null;
	rightPanel?: RightPanelState;
	/** Layout identity is host-private and stable; the target itself never persists. */
	panelView?: PanelViewKey;
	signal: AbortSignal;
	controller: InteractionLayersController;
	remembered: WeakMap<HTMLElement, HTMLElement>;
}

const boundaries = new WeakMap<SurfaceTarget, SurfaceBoundary>();
const currentPages = new WeakMap<Document, SurfaceBoundary>();

export function registerSurfaceBoundary(body: HTMLElement, signal: AbortSignal, controller: InteractionLayersController, frame: HTMLElement = body, panel?: HTMLElement | null, panelView?: PanelViewKey): SurfaceBoundary {
	const target = Object.freeze({}) as SurfaceTarget;
	const HtmlElement = body.ownerDocument.defaultView?.HTMLElement;
	const stack = Array.from(body.children).find((child): child is HTMLElement =>
		!!HtmlElement && child instanceof HtmlElement && child.isConnected && child.hasAttribute("data-session-surface-region") &&
		Array.from(child.children).some(mount => mount instanceof HtmlElement && mount.hasAttribute("data-session-surface-mounts")));
	const ownPanel = panel?.isConnected && panel.parentElement === frame && frame.contains(body) && panel.hasAttribute("data-right-panel") ? panel : undefined;
	const boundary: SurfaceBoundary = { target, frame, body, stack: stack ?? null, rightPanel: ownPanel ? rightPanelState(ownPanel, controller) : undefined, panelView, signal, controller, remembered: new WeakMap() };
	if (signal.aborted) return boundary;
	boundary.rightPanel?.bindPageLifetime(signal, panelView);
	boundaries.set(target, boundary);
	currentPages.set(body.ownerDocument, boundary);
	signal.addEventListener("abort", () => {
		boundaries.delete(target);
		if (currentPages.get(body.ownerDocument) === boundary) currentPages.delete(body.ownerDocument);
	}, { once: true });
	return boundary;
}

export function findSurfaceBoundary(target: SurfaceTarget | undefined): SurfaceBoundary | undefined {
	if (!target) return;
	const boundary = boundaries.get(target);
	return boundary && !boundary.signal.aborted && boundary.body.isConnected ? boundary : undefined;
}

/** Capture the active page once; never fall back to an older retained page. */
export function findCurrentSurfaceBoundary(document: Document): SurfaceBoundary | undefined {
	return findSurfaceBoundary(currentPages.get(document)?.target);
}

export function requireSurfaceBoundary(target: SurfaceTarget | undefined): SurfaceBoundary {
	const boundary = findSurfaceBoundary(target);
	if (!boundary?.stack?.isConnected) throw new Error("Surface target is no longer active");
	return boundary;
}
