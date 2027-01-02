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
	ProfileBusyError,
	ProfileError,
	archiveProfile,
	createProfile,
	listProfiles,
	permanentlyDeleteArchivedProfile,
	renameProfile,
	restoreProfile,
	switchProfile,
} from "../../profiles.ts";
import type { Context } from "hono";
import { repairStandaloneSvg } from "../../repair-svg.ts";

function profileError(c: Context, err: unknown) {
	if (err instanceof ProfileBusyError) {
		return c.json(
			{ error: err.message, busy: true, busyReasons: err.busyReasons },
			409,
			{ "Cache-Control": "no-store" },
		);
	}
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
	const activeProfileId = listProfiles().activeId;
	return {
		activeProfileId,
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

// ─── Standalone inline-SVG repair ──────────────────────────────────────────
// Decoupled from any chat record: repairs a figure in place and returns the
// repaired SVG for the caller to swap locally (Readings, Practice cards,
// Sentence Reader). The persisted chat-scoped repair stays at
// POST /api/chats/:id/repair-svg. Body: { svg: string, hint?: string }
// (the chat route's { input: { source, ... } } shape is also accepted).
systemRoutes.post("/api/repair-svg", async (c) => {
	const body = await readJsonBody(c);
	const nested = (body.input && typeof body.input === "object" ? (body.input as Record<string, unknown>) : {}) as Record<string, unknown>;
	const svg =
		typeof body.svg === "string"
			? body.svg
			: typeof nested.source === "string"
				? nested.source
				: typeof nested.svg === "string"
					? nested.svg
					: "";
	const hint =
		typeof body.hint === "string"
			? body.hint
			: typeof nested.hint === "string"
				? nested.hint
				: typeof body.surroundingContext === "string"
					? body.surroundingContext
					: undefined;
	if (!svg.trim()) {
		return c.json({ error: "input must be { svg: string, hint?: string }" }, 400, { "Cache-Control": "no-store" });
	}
	const outcome = await repairStandaloneSvg({ svg, ...(hint ? { hint } : {}) }, { abortSignal: c.req.raw.signal });
	// 499 (client cancelled) is outside Hono's ContentfulStatusCode union;
	// the cast is type-only — the runtime status is passed through verbatim.
	return c.json(outcome.body, outcome.status as 200, { "Cache-Control": "no-store" });
});

// ─── In-App Profiles ───────────────────────────────────────────────────────
systemRoutes.get("/api/profiles", (c) => c.json(listProfiles(), 200, { "Cache-Control": "no-store" }));

systemRoutes.post("/api/profiles", async (c) => {
	try {
		const body = await readJsonBody(c);
		const profile = createProfile({
			name: typeof body.name === "string" ? body.name : "",
			mode: body.mode as "fresh" | "copy-settings" | "clone" | undefined,
			sourceId: typeof body.sourceId === "string" ? body.sourceId : undefined,
		});
		return c.json({ profile, ...listProfiles() }, 201, { "Cache-Control": "no-store" });
	} catch (err) {
		return profileError(c, err);
	}
});

systemRoutes.post("/api/profiles/switch", async (c) => {
	const body = await readJsonBody(c);
	const id = typeof body.id === "string" ? body.id : "";
	const result = await switchProfile(id);
	if (!result.ok) {
		const busy = "busy" in result && result.busy;
		return c.json(
			busy
				? { ok: false, busy: true, busyReasons: result.busyReasons, error: result.error }
				: { ok: false, error: result.error },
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

systemRoutes.post("/api/profiles/:archiveId/restore", (c) => {
	try {
		const profile = restoreProfile(c.req.param("archiveId"));
		return c.json({ ok: true, profile, ...listProfiles() }, 200, { "Cache-Control": "no-store" });
	} catch (err) {
		return profileError(c, err);
	}
});

systemRoutes.delete("/api/profiles/:id", (c) => {
	try {
		const id = c.req.param("id");
		if (c.req.query("permanent") === "1") {
			const result = permanentlyDeleteArchivedProfile(id);
			return c.json({ ok: true, ...result, ...listProfiles() }, 200, { "Cache-Control": "no-store" });
		}
		const archivedProfile = archiveProfile(id);
		return c.json({ ok: true, archivedProfile, ...listProfiles() }, 200, { "Cache-Control": "no-store" });
	} catch (err) {
		return profileError(c, err);
	}
});
