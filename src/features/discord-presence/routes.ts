/**
 * Hono sub-app mounted at /api/discord-presence.
 * GET /status, POST /report, POST /reconnect — see manager.ts for the
 * push policy; this module is validation + HTTP only.
 */
import { Hono } from "hono";
import { getDiscordPresenceManager, type DiscordPresenceManager, type WindowReport } from "./manager.ts";
import type { DiscordIpcStatus } from "./ipc.ts";

/** Wire status vocabulary for the settings UI (discord-section.tsx):
 *  internal IPC `ready` → `connected`, `disconnected` → `waiting`;
 *  the remaining statuses pass through unchanged. */
export type DiscordWireStatus = "connected" | "connecting" | "waiting" | "disabled" | "invalid-id";

export function toWireStatus(status: DiscordIpcStatus): DiscordWireStatus {
	switch (status) {
		case "ready": return "connected";
		case "disconnected": return "waiting";
		default: return status;
	}
}

function parseReport(body: unknown): { ok: true; report: WindowReport } | { ok: false; error: string } {
	if (!body || typeof body !== "object" || Array.isArray(body)) {
		return { ok: false, error: "Invalid JSON body" };
	}
	const raw = body as Record<string, unknown>;
	if (typeof raw.windowId !== "string" || !raw.windowId) return { ok: false, error: "windowId must be a non-empty string" };
	if (typeof raw.seq !== "number" || !Number.isInteger(raw.seq) || raw.seq < 0) return { ok: false, error: "seq must be a non-negative integer" };
	if (typeof raw.path !== "string") return { ok: false, error: "path must be a string" };
	for (const key of ["focused", "idle", "settingsOpen"] as const) {
		if (typeof raw[key] !== "boolean") return { ok: false, error: `${key} must be a boolean` };
	}
	if (raw.closing !== undefined && typeof raw.closing !== "boolean") {
		return { ok: false, error: "closing must be a boolean" };
	}
	return {
		ok: true,
		report: {
			windowId: raw.windowId,
			seq: raw.seq,
			path: raw.path,
			focused: raw.focused as boolean,
			idle: raw.idle as boolean,
			settingsOpen: raw.settingsOpen as boolean,
			...(typeof raw.closing === "boolean" ? { closing: raw.closing } : {}),
		},
	};
}

export function createDiscordPresenceRoutes(manager: DiscordPresenceManager = getDiscordPresenceManager()): Hono {
	const routes = new Hono();

	routes.get("/status", (c) => {
		c.header("Cache-Control", "no-store");
		const { status, ...rest } = manager.getStatus();
		return c.json({ ...rest, status: toWireStatus(status) });
	});

	routes.post("/report", async (c) => {
		const body = await c.req.json().catch(() => null);
		const parsed = parseReport(body);
		if (!parsed.ok) return c.json({ error: parsed.error }, 400);
		manager.report(parsed.report);
		return c.json({ ok: true });
	});

	routes.post("/reconnect", async (c) => {
		const status = await manager.reconnect();
		return c.json({ ok: true, status: toWireStatus(status) });
	});

	return routes;
}

export const discordPresenceRoutes = createDiscordPresenceRoutes();
