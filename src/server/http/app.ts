import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Hono } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";
import { resolveSettings, slotsConfigured } from "../../core/index.ts";
import { apiRequestRefusal } from "../desktop-access.ts";
import {
	compactionInFlight,
	firstComposerModel,
	getChat,
	isTurnRunning,
	projectChatClientMessages,
	readDispatchJobStatuses,
	readSettingsRecord,
	readThemeBoot,
	turnFailure,
} from "../index.ts";

import * as activityAbortRoute from "../routes/activity/abort/route.ts";
import * as activityRoute from "../routes/activity/route.ts";
import * as antigravityRoute from "../routes/antigravity/route.ts";
import * as attachmentsRoute from "../routes/attachments/route.ts";
import * as chatRoute from "../routes/chat/route.ts";
import * as chatArtifactUiRoute from "../routes/chats/[id]/artifact-ui/route.ts";
import * as chatDismissRoute from "../routes/chats/[id]/dismiss/route.ts";
import * as chatImageRoute from "../routes/chats/[id]/images/[snapshotId]/route.ts";
import * as chatMarkdownRoute from "../routes/chats/[id]/markdown/route.ts";
import * as chatNotesRoute from "../routes/chats/[id]/notes/route.ts";
import * as chatByIdRoute from "../routes/chats/[id]/route.ts";
import * as chatSettingsRoute from "../routes/chats/[id]/settings/route.ts";
import * as chatSteerRoute from "../routes/chats/[id]/steer/route.ts";
import * as chatStreamRoute from "../routes/chats/[id]/stream/route.ts";
import * as chatsRoute from "../routes/chats/route.ts";
import * as codingQuestionsRunRoute from "../routes/coding-questions/run/route.ts";
import * as customProviderRoute from "../routes/custom-provider/route.ts";
import * as eventsRoute from "../routes/events/route.ts";
import * as ftsSearchRoute from "../routes/fts-search/route.ts";
import * as graphCostsRoute from "../routes/graph/costs/route.ts";
import * as graphCoverageExtractRoute from "../routes/graph/coverage/extract/route.ts";
import * as graphImportRoute from "../routes/graph/import/route.ts";
import * as graphNodeByIdRoute from "../routes/graph/nodes/[id]/route.ts";
import * as graphPositionsRoute from "../routes/graph/positions/route.ts";
import * as graphRenderSettingsRoute from "../routes/graph/render-settings/route.ts";
import * as graphRoute from "../routes/graph/route.ts";
import * as graphSourceFolderByIdRoute from "../routes/graph/sources/folders/[id]/route.ts";
import * as graphSourcesRoute from "../routes/graph/sources/route.ts";
import * as graphStatusRoute from "../routes/graph/status/route.ts";
import * as jobsRoute from "../routes/jobs/route.ts";
import * as keyByIdRoute from "../routes/keys/[id]/route.ts";
import * as keysRoute from "../routes/keys/route.ts";
import * as modelsRoute from "../routes/models/route.ts";
import * as searchRoute from "../routes/search/route.ts";
import * as settingsSectionRoute from "../routes/settings/[section]/route.ts";
import * as settingsPromptSegmentRoute from "../routes/settings/prompts/[...segment]/route.ts";
import * as settingsPromptsRoute from "../routes/settings/prompts/route.ts";
import * as settingsRoute from "../routes/settings/route.ts";
import * as sttCustomKeyRoute from "../routes/stt/custom-key/route.ts";
import * as sttTokenRoute from "../routes/stt/token/route.ts";
import * as sttTranscribeEngineRoute from "../routes/stt/transcribe/[engine]/route.ts";
import * as themeByIdRoute from "../routes/themes/[id]/route.ts";
import * as themesRoute from "../routes/themes/route.ts";

function escapeHtmlAttr(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/"/g, "&quot;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

function readBootPayload() {
	const themeBoot = readThemeBoot();
	const record = readSettingsRecord();
	return {
		themeBoot,
		configured: slotsConfigured(record?.models),
		rendering: resolveSettings(record ?? null).graph.rendering,
		composerModelSeed: firstComposerModel(record?.models),
	};
}

function injectBootIntoHtml(html: string): string {
	const boot = readBootPayload();
	const { theme, vars } = boot.themeBoot;
	const inlineVars = Object.entries(vars)
		.map(([k, v]) => `${k}: ${v}`)
		.join("; ");
	const safeJson = JSON.stringify(boot)
		.replace(/<\/script/gi, "<\\/script")
		.replace(/\u2028/g, "\\u2028")
		.replace(/\u2029/g, "\\u2029");

	let out = html.replace(/<html\b([^>]*)>/i, (_match, rawAttrs: string) => {
		let attrs = rawAttrs;
		const mode = escapeHtmlAttr(theme.mode);
		if (/\bclass\s*=\s*"([^"]*)"/i.test(attrs)) {
			attrs = attrs.replace(/\bclass\s*=\s*"([^"]*)"/i, (_m, cls: string) => {
				const parts = new Set(cls.split(/\s+/).filter(Boolean));
				parts.add(mode);
				return `class="${Array.from(parts).join(" ")}"`;
			});
		} else if (/\bclass\s*=\s*'([^']*)'/i.test(attrs)) {
			attrs = attrs.replace(/\bclass\s*=\s*'([^']*)'/i, (_m, cls: string) => {
				const parts = new Set(cls.split(/\s+/).filter(Boolean));
				parts.add(mode);
				return `class="${Array.from(parts).join(" ")}"`;
			});
		} else {
			attrs += ` class="${mode}"`;
		}

		const escapedVars = escapeHtmlAttr(inlineVars);
		if (/\bstyle\s*=\s*"([^"]*)"/i.test(attrs)) {
			attrs = attrs.replace(/\bstyle\s*=\s*"([^"]*)"/i, (_m, existing: string) => {
				const trimmed = existing.trim().replace(/;$/, "");
				return `style="${trimmed ? `${trimmed}; ` : ""}${escapedVars}"`;
			});
		} else {
			attrs += ` style="${escapedVars}"`;
		}
		return `<html${attrs}>`;
	});

	const scriptTag = `<script>window.__LH_BOOT__=${safeJson}</script>`;
	if (/<\/head>/i.test(out)) {
		out = out.replace(/<\/head>/i, `${scriptTag}\n</head>`);
	} else {
		out = `${scriptTag}\n${out}`;
	}
	return out;
}

function promptSegmentsFromPath(pathname: string): string[] {
	const prefix = "/api/settings/prompts/";
	const tail = pathname.startsWith(prefix) ? pathname.slice(prefix.length) : "";
	if (!tail) return [];
	return tail.split("/").filter((s) => s.length > 0);
}

export function createHonoApp(): Hono {
	const app = new Hono();

	// Security middleware (replaces Next.js proxy.ts)
	app.use("/api/*", async (c, next) => {
		const refusal = apiRequestRefusal(c.req.raw);
		if (refusal) {
			return c.json({ error: refusal }, 403, { "Cache-Control": "no-store" });
		}
		await next();
	});

	// --- Lightweight SPA boot endpoints ---
	app.get("/api/themes/boot", (c) => c.json(readThemeBoot(), 200, { "Cache-Control": "no-store" }));
	app.get("/api/boot", (c) => c.json(readBootPayload(), 200, { "Cache-Control": "no-store" }));
	app.get("/api/chats/:id/boot", (c) => {
		const id = c.req.param("id");
		const chat = getChat(id);
		if (!chat) {
			return c.json({ error: "Not found" }, 404, { "Cache-Control": "no-store" });
		}
		const record = readSettingsRecord();
		const inFlight = isTurnRunning(chat.id);
		const seedJson = JSON.stringify({
			messages: projectChatClientMessages(chat, inFlight).messages,
			jobs: readDispatchJobStatuses(chat.id),
			modelDisplay: firstComposerModel(record?.models, chat.settings),
		});
		return c.json(
			{
				chatId: chat.id,
				title: chat.title,
				kind: chat.kind ?? "teach",
				hasRecord: chat.kind !== "practice",
				seedJson,
				initialError: turnFailure(chat.id),
				initialConfigured: slotsConfigured(record?.models),
				initiallyInFlight: inFlight,
				initiallyCompacting: compactionInFlight(chat.id),
			},
			200,
			{ "Cache-Control": "no-store" },
		);
	});

	// --- Migrated API routes (all 43 handlers from app/api/**/route.ts) ---

	// Activity & Events
	app.get("/api/activity", () => activityRoute.GET());
	app.post("/api/activity/abort", (c) => activityAbortRoute.POST(c.req.raw));
	app.get("/api/events", () => eventsRoute.GET());

	// Antigravity & Attachments & Coding Questions
	app.get("/api/antigravity", (c) => antigravityRoute.GET(c.req.raw));
	app.post("/api/attachments", (c) => attachmentsRoute.POST(c.req.raw));
	app.post("/api/coding-questions/run", (c) => codingQuestionsRunRoute.POST(c.req.raw));

	// Chat & Chats
	app.post("/api/chat", (c) => chatRoute.POST(c.req.raw));
	app.get("/api/chats", () => chatsRoute.GET());
	app.post("/api/chats", (c) => chatsRoute.POST(c.req.raw));

	app.post("/api/chats/:id/artifact-ui", (c) =>
		chatArtifactUiRoute.POST(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
	);
	app.post("/api/chats/:id/dismiss", (c) =>
		chatDismissRoute.POST(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
	);
	app.get("/api/chats/:id/images/:snapshotId", (c) =>
		chatImageRoute.GET(c.req.raw, {
			params: Promise.resolve({
				id: c.req.param("id"),
				snapshotId: c.req.param("snapshotId"),
			}),
		}),
	);
	app.get("/api/chats/:id/markdown", (c) =>
		chatMarkdownRoute.GET(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
	);
	app.get("/api/chats/:id/notes", (c) =>
		chatNotesRoute.GET(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
	);
	app.put("/api/chats/:id/notes", (c) =>
		chatNotesRoute.PUT(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
	);
	app.put("/api/chats/:id/settings", (c) =>
		chatSettingsRoute.PUT(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
	);
	app.post("/api/chats/:id/steer", (c) =>
		chatSteerRoute.POST(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
	);
	app.get("/api/chats/:id/stream", (c) =>
		chatStreamRoute.GET(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
	);
	app.get("/api/chats/:id", (c) =>
		chatByIdRoute.GET(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
	);
	app.put("/api/chats/:id", (c) =>
		chatByIdRoute.PUT(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
	);
	app.delete("/api/chats/:id", (c) =>
		chatByIdRoute.DELETE(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
	);

	// Custom provider
	app.get("/api/custom-provider", (c) => customProviderRoute.GET(c.req.raw));
	app.post("/api/custom-provider", (c) => customProviderRoute.POST(c.req.raw));
	app.patch("/api/custom-provider", (c) => customProviderRoute.PATCH(c.req.raw));
	app.delete("/api/custom-provider", (c) => customProviderRoute.DELETE(c.req.raw));

	// Search & Jobs
	app.get("/api/fts-search", (c) => ftsSearchRoute.GET(c.req.raw));
	app.get("/api/search", () => searchRoute.GET());
	app.get("/api/jobs", (c) => jobsRoute.GET(c.req.raw));

	// Graph
	app.get("/api/graph", () => graphRoute.GET());
	app.get("/api/graph/costs", () => graphCostsRoute.GET());
	app.post("/api/graph/coverage/extract", (c) => graphCoverageExtractRoute.POST(c.req.raw));
	app.post("/api/graph/import", (c) => graphImportRoute.POST(c.req.raw));
	app.delete("/api/graph/nodes/:id", (c) =>
		graphNodeByIdRoute.DELETE(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
	);
	app.put("/api/graph/positions", (c) => graphPositionsRoute.PUT(c.req.raw));
	app.get("/api/graph/render-settings", () => graphRenderSettingsRoute.GET());
	app.put("/api/graph/render-settings", (c) => graphRenderSettingsRoute.PUT(c.req.raw));
	app.delete("/api/graph/sources/folders/:id", (c) =>
		graphSourceFolderByIdRoute.DELETE(c.req.raw, {
			params: Promise.resolve({ id: c.req.param("id") }),
		}),
	);
	app.get("/api/graph/sources", () => graphSourcesRoute.GET());
	app.post("/api/graph/sources", (c) => graphSourcesRoute.POST(c.req.raw));
	app.delete("/api/graph/sources", (c) => graphSourcesRoute.DELETE(c.req.raw));
	app.get("/api/graph/status", () => graphStatusRoute.GET());

	// Keys & Models
	app.get("/api/keys", () => keysRoute.GET());
	app.put("/api/keys/:id", (c) =>
		keyByIdRoute.PUT(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
	);
	app.delete("/api/keys/:id", (c) =>
		keyByIdRoute.DELETE(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
	);
	app.get("/api/models", () => modelsRoute.GET());
	app.post("/api/models", () => modelsRoute.POST());

	// Settings (static & wildcard prompt routes before :section)
	app.get("/api/settings/prompts", () => settingsPromptsRoute.GET());
	app.put("/api/settings/prompts/*", (c) =>
		settingsPromptSegmentRoute.PUT(c.req.raw, {
			params: Promise.resolve({ segment: promptSegmentsFromPath(new URL(c.req.url).pathname) }),
		}),
	);
	app.delete("/api/settings/prompts/*", (c) =>
		settingsPromptSegmentRoute.DELETE(c.req.raw, {
			params: Promise.resolve({ segment: promptSegmentsFromPath(new URL(c.req.url).pathname) }),
		}),
	);
	app.get("/api/settings", () => settingsRoute.GET());
	app.put("/api/settings/:section", (c) =>
		settingsSectionRoute.PUT(c.req.raw, {
			params: Promise.resolve({ section: c.req.param("section") }),
		}),
	);

	// STT
	app.get("/api/stt/custom-key", (c) => sttCustomKeyRoute.GET(c.req.raw));
	app.put("/api/stt/custom-key", (c) => sttCustomKeyRoute.PUT(c.req.raw));
	app.delete("/api/stt/custom-key", (c) => sttCustomKeyRoute.DELETE(c.req.raw));
	app.get("/api/stt/token", () => sttTokenRoute.GET());
	app.post("/api/stt/transcribe/:engine", (c) =>
		sttTranscribeEngineRoute.POST(c.req.raw, {
			params: Promise.resolve({ engine: c.req.param("engine") }),
		}),
	);

	// Themes
	app.get("/api/themes", () => themesRoute.GET());
	app.post("/api/themes", (c) => themesRoute.POST(c.req.raw));
	app.delete("/api/themes/:id", (c) =>
		themeByIdRoute.DELETE(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
	);

	// Unknown API route fallback
	app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

	// --- Static assets & SPA fallback (when dist/client/index.html exists) ---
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
			const html = injectBootIntoHtml(template);
			return c.html(html, 200, { "Cache-Control": "no-store" });
		});
	}

	return app;
}
