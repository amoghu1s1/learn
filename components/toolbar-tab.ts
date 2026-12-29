type ToolbarTabClaimer = (event: KeyboardEvent) => boolean;

let toolbarClaimer: ToolbarTabClaimer | null = null;

export function ownToolbarTab(claimer: ToolbarTabClaimer): () => void {
	toolbarClaimer = claimer;
	return () => {
		if (toolbarClaimer === claimer) toolbarClaimer = null;
	};
}

export function claimToolbarTab(event: KeyboardEvent): boolean {
	return toolbarClaimer ? toolbarClaimer(event) : false;
}
