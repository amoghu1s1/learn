import type { Hono } from "hono";
import type { AgentTool } from "@earendil-works/pi-agent-core";

/**
 * Minimal static server-side feature contract (Rule of 2: only add a hook
 * when 2+ features actually use it). Node-only — never imported by UI code.
 */
export interface ServerFeature {
	readonly id: string;
	/** Mount the feature's Hono sub-app onto the root app. */
	mountRoutes?: (app: Hono) => void;
	/** Optional Pi tools added to teacher sessions. */
	teacherTools?: (ctx: { nodeExists: (id: string) => boolean }) => Record<string, AgentTool<any>>;
	/** Optional Pi tools added to practice sessions. */
	practiceTools?: () => Record<string, AgentTool<any>>;
	/** Optional system-prompt snippets appended to teacher / practice agents. */
	prompts?: {
		teacher?: string;
		practice?: string;
	};
	/** Optional cleanup hook when a chat is deleted (beyond SQLite ON DELETE CASCADE). */
	onDeleteChat?: (chatId: string) => void | Promise<void>;
}
