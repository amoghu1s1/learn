import type { ServerFeature } from "../server-types.ts";
import { discordPresenceRoutes } from "./routes.ts";

export * from "./ipc.ts";
export * from "./activity.ts";
export {
	WindowRegistry,
	DiscordPresenceManager,
	getDiscordPresenceManager,
	startDiscordPresence,
	stopDiscordPresence,
	onDiscordSettingsUpdated,
	WINDOW_STALE_MS,
	MAX_WINDOWS,
	type WindowReport,
	type WindowEntry,
	type DiscordPresenceStatus,
	type DiscordPresenceDeps,
} from "./manager.ts";
export { createDiscordPresenceRoutes, discordPresenceRoutes } from "./routes.ts";

/**
 * Mounts the HTTP surface only. The IPC connection itself is started by
 * startDiscordPresence() from the server entry — never here, so unit tests
 * mounting the app stay isolated.
 */
export const discordPresenceServer: ServerFeature = {
	id: "discord-presence",
	mountRoutes: (app) => {
		app.route("/api/discord-presence", discordPresenceRoutes);
	},
};
