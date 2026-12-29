import type {
	RightPanelTabDefinition as ClientRightPanelTabDefinition,
} from "@/src/features/client-types";
import { FEATURE_RIGHT_PANEL_TABS } from "@/src/features/client-registry";

import { PlanPanelTab } from "@/components/chat/PlanPanelTab";

export type RightPanelTabDefinition = ClientRightPanelTabDefinition;
export type RightPanelTabId = RightPanelTabDefinition["id"];

const BUILTIN_RIGHT_PANEL_TABS: readonly RightPanelTabDefinition[] = [
	{
		id: "plan",
		label: "Plan",
		Component: PlanPanelTab,
	},
];

/** Unified right-panel tab registry: built-ins plus feature-contributed tabs. */
export const RIGHT_PANEL_TABS: readonly RightPanelTabDefinition[] = [
	...BUILTIN_RIGHT_PANEL_TABS,
	...FEATURE_RIGHT_PANEL_TABS,
];

export const RIGHT_PANEL_TAB_COMPONENTS: Readonly<Record<string, RightPanelTabDefinition["Component"]>> =
	Object.fromEntries(RIGHT_PANEL_TABS.map((tab) => [tab.id, tab.Component]));

export function getRightPanelTab(id: string | undefined): RightPanelTabDefinition | undefined {
	if (!id) return undefined;
	return RIGHT_PANEL_TABS.find((tab) => tab.id === id);
}
