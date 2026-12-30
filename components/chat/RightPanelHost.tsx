"use client";

import { memo } from "react";
import { XIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { getRightPanelTab } from "@/components/registries/right-panel-tabs";
import { useOptionalChatActions, useRightPanel } from "./ChatSessionContext";

/**
 * Uniform host for any active tab registered in `RIGHT_PANEL_TABS`.
 * Subscribes ONLY to `useRightPanel()` and `useOptionalChatActions()`, NEVER
 * to `useChatMessages()`, so streaming tokens cause 0 re-renders of
 * RightPanelHost, SessionNotesTab, or PlanPanelTab.
 */
export const RightPanelHost = memo(function RightPanelHost() {
	const { activeTab, focusKey } = useRightPanel();
	const actions = useOptionalChatActions();

	const tab = getRightPanelTab(activeTab ?? undefined);
	if (!tab) return null;

	const TabComponent = tab.Component;
	return (
		<aside
			data-testid="right-panel-host"
			data-active-tab={tab.id}
			className="flex h-full min-h-0 w-[22rem] shrink-0 flex-col border-l border-border bg-background"
		>
			<div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-3">
				<span className="font-ui text-xs font-medium uppercase tracking-wide text-muted-foreground">
					{tab.label}
				</span>
				<Button
					type="button"
					variant="ghost"
					size="icon"
					className="size-7"
					aria-label={`Close ${tab.label}`}
					onClick={() => actions?.closeRightPanel?.()}
				>
					<XIcon className="size-3.5" aria-hidden="true" />
				</Button>
			</div>
			<div className="flex min-h-0 flex-1 flex-col overflow-hidden">
				<TabComponent chatId={actions?.chatId} focusRequestKey={focusKey} />
			</div>
		</aside>
	);
});
