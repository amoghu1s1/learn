import { Hono } from "hono";
import { resolveSettings, slotsConfigured } from "../../../core/index.ts";
import { firstComposerModel, readSettingsRecord, readThemeBoot } from "../../index.ts";

import * as activityAbortRoute from "../../routes/activity/abort/route.ts";
import * as activityRoute from "../../routes/activity/route.ts";
import * as attachmentsRoute from "../../routes/attachments/route.ts";
import * as pickFolderRoute from "../../routes/attachments/pick-folder.ts";
import * as eventsRoute from "../../routes/events/route.ts";
import * as ftsSearchRoute from "../../routes/fts-search/route.ts";
import * as jobsRoute from "../../routes/jobs/route.ts";
import * as searchRoute from "../../routes/search/route.ts";

function escapeHtmlAttr(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/"/g, "&quot;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

export function readBootPayload() {
	const themeBoot = readThemeBoot();
	const record = readSettingsRecord();
	return {
		themeBoot,
		configured: slotsConfigured(record?.models),
		rendering: resolveSettings(record ?? null).graph.rendering,
		composerModelSeed: firstComposerModel(record?.models),
	};
}

export function injectBootIntoHtml(html: string): string {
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

export const systemRoutes = new Hono();

systemRoutes.get("/api/boot", (c) => c.json(readBootPayload(), 200, { "Cache-Control": "no-store" }));
systemRoutes.get("/api/activity", () => activityRoute.GET());
systemRoutes.post("/api/activity/abort", (c) => activityAbortRoute.POST(c.req.raw));
systemRoutes.get("/api/jobs", (c) => jobsRoute.GET(c.req.raw));
systemRoutes.get("/api/events", () => eventsRoute.GET());
systemRoutes.post("/api/attachments", (c) => attachmentsRoute.POST(c.req.raw));
systemRoutes.post("/api/attachments/pick-folder", (c) => pickFolderRoute.POST(c.req.raw));
systemRoutes.get("/api/fts-search", (c) => ftsSearchRoute.GET(c.req.raw));
systemRoutes.get("/api/search", () => searchRoute.GET());
