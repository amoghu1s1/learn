// Shortcuts persist in localStorage in the browser. Keep the exported hooks
// so settings UI and startup stay stable without the Electron device-file layer.
export const shortcutsUnsaved = (_win: Window): boolean => false;

export function watchShortcutsUnsaved(_changed: () => void): () => void {
	return () => {};
}

export function keepShortcutsAcrossLaunches(_win: Window & typeof globalThis): void {}
