import type { RIGHT_PANEL_LAYOUT_KEY } from "../lib/right-panel-layout-codec.cjs";
import type { SHORTCUTS_KEY } from "../lib/shortcuts-codec.cjs";
import type { STRUCTURE_FILTERS_KEY } from "../lib/structure-filters-codec.cjs";

type UIPreferenceKey = typeof RIGHT_PANEL_LAYOUT_KEY | typeof STRUCTURE_FILTERS_KEY | typeof SHORTCUTS_KEY;
export interface UIPreference {
	read(): string | null | Promise<string | null>;
	write(raw: string): void | Promise<void>;
}

export function uiPreference(document: Document, key: UIPreferenceKey): UIPreference {
	const win = document.defaultView;
	return {
		read: () => win?.localStorage.getItem(key) ?? null,
		write: raw => win?.localStorage.setItem(key, raw),
	};
}
