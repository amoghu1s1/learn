import { Hono } from "hono";

import * as settingsSectionRoute from "../../routes/settings/[section]/route.ts";
import * as settingsPromptSegmentRoute from "../../routes/settings/prompts/[...segment]/route.ts";
import * as settingsPromptsRoute from "../../routes/settings/prompts/route.ts";
import * as settingsRoute from "../../routes/settings/route.ts";

function promptSegmentsFromPath(pathname: string): string[] {
	const prefix = "/api/settings/prompts/";
	const tail = pathname.startsWith(prefix) ? pathname.slice(prefix.length) : "";
	if (!tail) return [];
	return tail.split("/").filter((s) => s.length > 0);
}

export const settingsRoutes = new Hono();

// Static & wildcard prompt routes before :section.
settingsRoutes.get("/api/settings/prompts", () => settingsPromptsRoute.GET());
settingsRoutes.put("/api/settings/prompts/*", (c) =>
	settingsPromptSegmentRoute.PUT(c.req.raw, {
		params: Promise.resolve({ segment: promptSegmentsFromPath(new URL(c.req.url).pathname) }),
	}),
);
settingsRoutes.delete("/api/settings/prompts/*", (c) =>
	settingsPromptSegmentRoute.DELETE(c.req.raw, {
		params: Promise.resolve({ segment: promptSegmentsFromPath(new URL(c.req.url).pathname) }),
	}),
);
settingsRoutes.get("/api/settings", () => settingsRoute.GET());
settingsRoutes.put("/api/settings/:section", (c) =>
	settingsSectionRoute.PUT(c.req.raw, {
		params: Promise.resolve({ section: c.req.param("section") }),
	}),
);
