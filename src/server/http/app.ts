import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Hono } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";
import { SERVER_FEATURES } from "../../features/server-registry.ts";
import { apiRequestRefusal } from "../desktop-access.ts";
import { chatsRoutes } from "./routes/chats.ts";
import { graphRoutes } from "./routes/graph.ts";
import { modelsRoutes } from "./routes/models.ts";
import { settingsRoutes } from "./routes/settings.ts";
import { sttRoutes } from "./routes/stt.ts";
import { injectBootIntoHtml, systemRoutes } from "./routes/system.ts";
import { themesRoutes } from "./routes/themes.ts";
import { initProfiles } from "../profiles.ts";

export function createHonoApp(): Hono {
	// Point the active profile dir at the persisted active profile before
	// the first getDb() (idempotent reload; boot calls this once).
	initProfiles();
	const app = new Hono();

	// Security middleware (replaces Next.js proxy.ts)
	app.use("/api/*", async (c, next) => {
		const refusal = apiRequestRefusal(c.req.raw);
		if (refusal) {
			return c.json({ error: refusal }, 403, { "Cache-Control": "no-store" });
		}
		await next();
	});

	// Core domain routers
	for (const routes of [chatsRoutes, graphRoutes, settingsRoutes, modelsRoutes, sttRoutes, themesRoutes, systemRoutes]) {
		app.route("/", routes);
	}

	// Feature sub-apps
	for (const feature of SERVER_FEATURES) feature.mountRoutes?.(app);

	// Unknown API route fallback
	app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

	// Static assets & SPA fallback (when dist/client/index.html exists)
	const clientDist = resolve("dist/client");
	const indexHtmlPath = resolve(clientDist, "index.html");
	if (existsSync(indexHtmlPath)) {
		app.use("/assets/*", serveStatic({ root: "./dist/client" }));
		app.use("/*", serveStatic({ root: "./dist/client" }));
		app.get("*", (c) => {
			if (c.req.path.startsWith("/api/")) {
				return c.json({ error: "Not found" }, 404);
			}
			const template = readFileSync(indexHtmlPath, "utf8");
			return c.html(injectBootIntoHtml(template), 200, { "Cache-Control": "no-store" });
		});
	}

	return app;
}
