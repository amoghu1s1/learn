import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Hono, type Context } from "hono";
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

	// Static assets & SPA fallback (when dist/client/index.html exists).
	// index.html must never be heuristically/statically cached: a stale copy
	// points at pre-rebuild hashed chunks (deleted on rebuild), so the app
	// fails to boot and the profile switcher vanishes until a hard reload.
	const INDEX_CACHE_CONTROL = "no-store, no-cache, must-revalidate";
	const ASSET_CACHE_CONTROL = "public, max-age=31536000, immutable";
	const clientDist = resolve("dist/client");
	const indexHtmlPath = resolve(clientDist, "index.html");
	if (existsSync(indexHtmlPath)) {
		const serveIndex = (c: Context) => {
			if (c.req.path.startsWith("/api/")) {
				return c.json({ error: "Not found" }, 404);
			}
			const template = readFileSync(indexHtmlPath, "utf8");
			return c.html(injectBootIntoHtml(template), 200, { "Cache-Control": INDEX_CACHE_CONTROL });
		};
		// Explicit index routes BEFORE the static middleware, otherwise
		// serveStatic({ root }) serves "/" -> index.html directly (no
		// Cache-Control, no boot injection) and this handler never runs.
		app.get("/", serveIndex);
		app.get("/index.html", serveIndex);
		// Hashed Vite chunks are immutable; any index.html that still reaches
		// serveStatic (e.g. directory index on HEAD) gets no-store too.
		app.use("/assets/*", serveStatic({
			root: "./dist/client",
			onFound: (_path, c) => c.header("Cache-Control", ASSET_CACHE_CONTROL),
		}));
		app.use("/*", serveStatic({
			root: "./dist/client",
			onFound: (path, c) => {
				if (path.endsWith("index.html")) c.header("Cache-Control", INDEX_CACHE_CONTROL);
			},
		}));
		app.get("*", serveIndex);
	}

	return app;
}
