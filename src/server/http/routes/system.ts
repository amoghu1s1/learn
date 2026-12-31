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
import {
	ProfileError,
	createProfile,
	deleteProfile,
	listProfiles,
	renameProfile,
	switchProfile,
} from "../../profiles.ts";
import type { Context } from "hono";

function profileError(c: Context, err: unknown) {
	if (err instanceof ProfileError) {
		return c.json({ error: err.message }, err.status as 400 | 404 | 409 | 500, { "Cache-Control": "no-store" });
	}
	return c.json({ error: "Profiles request failed." }, 500, { "Cache-Control": "no-store" });
}

async function readJsonBody(c: Context): Promise<Record<string, unknown>> {
	try {
		const body = (await c.req.json()) as unknown;
		return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
	} catch {
		return {};
	}
}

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

// ─── In-App Profiles ───────────────────────────────────────────────────────
systemRoutes.get("/api/profiles", (c) => c.json(listProfiles(), 200, { "Cache-Control": "no-store" }));

systemRoutes.post("/api/profiles", async (c) => {
	try {
		const body = await readJsonBody(c);
		const profile = createProfile(typeof body.name === "string" ? body.name : "");
		return c.json({ profile, ...listProfiles() }, 201, { "Cache-Control": "no-store" });
	} catch (err) {
		return profileError(c, err);
	}
});

systemRoutes.post("/api/profiles/switch", async (c) => {
	const body = await readJsonBody(c);
	const id = typeof body.id === "string" ? body.id : "";
	const result = switchProfile(id);
	if (!result.ok) {
		const busy = "busy" in result && result.busy;
		return c.json(
			busy ? { ok: false, busy: true, error: result.error } : { ok: false, error: result.error },
			busy ? 409 : 404,
			{ "Cache-Control": "no-store" },
		);
	}
	return c.json({ ok: true, ...listProfiles() }, 200, { "Cache-Control": "no-store" });
});

systemRoutes.patch("/api/profiles/:id", async (c) => {
	try {
		const body = await readJsonBody(c);
		const profile = renameProfile(c.req.param("id"), typeof body.name === "string" ? body.name : "");
		return c.json({ profile, ...listProfiles() }, 200, { "Cache-Control": "no-store" });
	} catch (err) {
		return profileError(c, err);
	}
});

systemRoutes.delete("/api/profiles/:id", (c) => {
	try {
		deleteProfile(c.req.param("id"));
		return c.json({ ok: true, ...listProfiles() }, 200, { "Cache-Control": "no-store" });
	} catch (err) {
		return profileError(c, err);
	}
});
