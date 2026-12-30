"use client";

/**
 * Shared top bar for every surface:
 * - h-15 (60px) — matches the sidebar's wordmark band, one border line.
 * - select-none — pointer interactions don't accidentally highlight the title.
 * - SidebarToggle FIRST when enabled (reopens the sidebar when collapsed).
 * - border-b border-border px-3, gap-3 rhythm.
 */

import type { ReactNode } from "react";
import { SidebarToggle } from "@/components/sidebar";

export function TopBar({
	drag: _drag = true,
	onMouseDown,
	children,
	sidebarToggle = true,
	companionReveal,
}: {
	/** Retained for caller compatibility; Electron window dragging is omitted in web builds. */
	drag?: boolean;
	onMouseDown?: React.MouseEventHandler<HTMLElement>;
	children?: ReactNode;
	/** Picker/companion chrome: omits the sidebar toggle. */
	sidebarToggle?: boolean;
	/** Optional host reveal, kept reachable ahead of overflowing main controls. */
	companionReveal?: ReactNode;
}) {
	void _drag;
	return (
		<header
			onMouseDown={onMouseDown}
			className={`flex h-15 shrink-0 select-none items-center gap-3 border-b border-border px-3${companionReveal ? " w-full min-w-0 max-w-full" : ""}`}
		>
			{companionReveal ? (
				<>
					<div data-top-bar-flow="" className="contents">
						{sidebarToggle && <SidebarToggle />}
						{children}
					</div>
					{companionReveal}
				</>
			) : (
				<>
					{sidebarToggle && <SidebarToggle />}
					{children}
				</>
			)}
		</header>
	);
}
