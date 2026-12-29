import type { LucideIcon } from "lucide-react";
import type { CapturedSelection } from "./selection-text";

export interface SelectionActionAvailability {
	disabledLabel: string | null;
	busy: boolean;
}

/** The single host toolbar entry. */
export interface SelectionAction {
	key: string;
	name: string;
	ariaLabel?: string;
	icon?: LucideIcon | string;
	availability(capture: CapturedSelection): SelectionActionAvailability | null;
	/** Synchronous admission. True dismisses the matching selection. */
	invoke(capture: CapturedSelection): boolean;
}

/** Native actions have the same availability/admission contract. */
export function nativeSelectionAction({ id, visible, disabledLabel, onSelect, ...chrome }: {
	id: string; name: string; ariaLabel?: string; icon: LucideIcon;
	visible?: (capture: CapturedSelection) => boolean;
	disabledLabel?: (capture: CapturedSelection) => string | null;
	onSelect: (capture: CapturedSelection) => boolean;
}): SelectionAction {
	const availability = (capture: CapturedSelection) => visible && !visible(capture) ? null : { disabledLabel: disabledLabel?.(capture) ?? null, busy: false };
	return { ...chrome, key: `core/${id}`, availability, invoke: capture => {
		const state = availability(capture);
		return !!state && !state.disabledLabel && onSelect(capture);
	} };
}

export function selectionActionsFor(core: readonly SelectionAction[]): SelectionAction[] {
	return [...core];
}
