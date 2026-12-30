"use client";

import { DumbbellIcon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { NATIVE_KIND_CATALOG, type KindCatalog } from "@/components/session-kind-catalog";
import type { ChatKind } from "@/src/core";

/** The session top bar names the exact kind. */
export function SessionKindTag({ kind }: { kind: ChatKind }) {
	if (kind !== "practice") return null;
	return (
		<span data-testid="session-kind-tag"
			className={cn("pointer-events-none flex shrink-0 select-none items-center gap-1 text-xs font-medium uppercase tracking-wide text-muted-foreground")}>
			<DumbbellIcon aria-hidden className="size-3 shrink-0" />
			<span className="truncate">Practice</span>
		</span>
	);
}

/** The live native kind catalog. */
export function useKindCatalog(): KindCatalog {
	return NATIVE_KIND_CATALOG;
}
