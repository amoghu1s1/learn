import { getActiveProfileId, profileStorageKey } from "@/client/profile-storage";
import { panelIdentityKey, type PanelIdentity } from "./right-panel-layout";

/** A learner's last Pin/Unpin, independent of any page's open windows. Like
 * Side Questions, this preference lives in browser storage, not app layout. */
export function dockPreference(document: Document, identity: PanelIdentity) {
	const baseKey = `lh:page-widget-dock:${panelIdentityKey(identity)}`;
	return {
		prefersDocked() {
			try {
				const storage = document.defaultView?.localStorage;
				if (!storage) return false;
				const profileId = getActiveProfileId();
				const scoped = storage.getItem(profileStorageKey(baseKey, profileId));
				if (scoped !== null) return scoped === "docked";
				return profileId === "default" && storage.getItem(baseKey) === "docked";
			}
			catch { return false; }
		},
		remember(docked: boolean) {
			try { document.defaultView?.localStorage.setItem(profileStorageKey(baseKey), docked ? "docked" : "undocked"); }
			catch { /* Storage unavailable. */ }
		},
	};
}
