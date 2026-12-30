"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/client/api";
import { Link } from "@/components/navigation";
import { MapIcon } from "@/components/icons";
import { cn } from "@/lib/utils";
import type { ChatLinkContext } from "../contract.ts";
import { NODE_TYPE_LABEL, nodeTypeBadgeClass } from "./path-ui-helpers.ts";

/**
 * Compact header chip shown in Teach/Practice chats linked to a Learning Path node.
 * Does NOT subscribe to useChatMessages() so it never causes per-token re-renders.
 */
export function NodeContextBanner({ chatId }: { chatId: string }) {
	const [link, setLink] = useState<ChatLinkContext | null>(null);

	useEffect(() => {
		let cancelled = false;
		setLink(null);
		if (!chatId) return;
		void apiFetch<{ link: ChatLinkContext | null }>(
			`/api/learning-paths/chat-link/${encodeURIComponent(chatId)}`,
		)
			.then((res) => {
				if (!cancelled) setLink(res.link ?? null);
			})
			.catch(() => {
				if (!cancelled) setLink(null);
			});
		return () => {
			cancelled = true;
		};
	}, [chatId]);

	if (!link) return null;

	return (
		<Link
			href={`/paths/${encodeURIComponent(link.path.id)}?node=${encodeURIComponent(link.node.id)}`}
			data-testid="node-context-banner"
			title={`Part of ${link.path.title}: ${link.node.title}`}
			className="lh-no-drag flex max-w-64 shrink-0 items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 text-xs text-foreground transition-colors hover:bg-accent"
		>
			<MapIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
			<span
				className={cn(
					"shrink-0 rounded-full border px-1.5 py-0 font-medium uppercase tracking-wide",
					nodeTypeBadgeClass(link.node.type),
				)}
			>
				{NODE_TYPE_LABEL[link.node.type]}
			</span>
			<span className="truncate font-medium">{link.node.title}</span>
		</Link>
	);
}
