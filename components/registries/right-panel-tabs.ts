import { SessionNotesPanel, type SessionNotesPanelProps } from "@/components/session-notes";

export type RightPanelTabId = "plan" | "notes";

export interface RightPanelTabDefinition {
	id: RightPanelTabId;
	label: string;
	shortcut?: string;
}

/** Direct right-panel tab registry (replaces plugin panel contributions). */
export const RIGHT_PANEL_TABS: readonly RightPanelTabDefinition[] = [
	{ id: "plan", label: "Plan" },
	{ id: "notes", label: "Notes", shortcut: "mod+shift+n" },
];

export interface NotesTabComponent {
	component: (props: SessionNotesPanelProps) => React.ReactNode;
}

export const RIGHT_PANEL_TAB_COMPONENTS = {
	notes: SessionNotesPanel,
} as const;

export function getRightPanelTab(id: RightPanelTabId): RightPanelTabDefinition | undefined {
	return RIGHT_PANEL_TABS.find((tab) => tab.id === id);
}
