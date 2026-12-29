"use client";

import { memo, useId } from "react";
import { PlanDiagram, PlanLayoutProbe, usePlanLayout } from "@/components/plan-block";
import { useAppearance } from "@/components/settings/appearance";
import type { PlanNodeStatus } from "@/src/core";
import { useChatTree, useOptionalChatActions } from "./ChatSessionContext";

export interface PlanPanelTabProps {
	chatId?: string;
	focusRequestKey?: number;
}

/**
 * Right-panel tab wrapper for the live lesson plan.
 * Subscribes ONLY to `useChatTree()` (never `useChatMessages()`), so streaming
 * prose tokens never trigger re-renders of the plan tab.
 */
export const PlanPanelTab = memo(function PlanPanelTab(_props: PlanPanelTabProps) {
	const tree = useChatTree();
	const actions = useOptionalChatActions();
	const markerId = useId().replace(/[^a-zA-Z0-9-]/g, "");
	const plan = usePlanLayout(tree);
	const { appearance } = useAppearance();

	if (!tree) {
		return (
			<div
				data-testid="plan-panel-empty"
				className="flex h-full items-center justify-center p-4 text-sm text-muted-foreground"
			>
				No plan yet for this session.
			</div>
		);
	}

	const statusOf = (_id: string): PlanNodeStatus => "upcoming";

	return (
		<div
			data-testid="plan-panel-tab"
			data-chat-id={actions?.chatId}
			className="relative flex h-full min-h-0 flex-1 flex-col overflow-auto p-3"
		>
			<PlanDiagram
				layout={plan.layout}
				nodes={tree.nodes}
				edges={tree.edges}
				statusOf={statusOf}
				markerId={markerId}
				pad={16}
				textCap={appearance.proseFontSize}
				monochrome
			/>
			<PlanLayoutProbe probe={plan.probe} />
		</div>
	);
});
