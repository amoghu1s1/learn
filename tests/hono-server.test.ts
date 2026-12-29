import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createHonoApp } from "../src/server/http/app.ts";

describe("Hono server (Phase 4A)", () => {
	const app = createHonoApp();

	it("GET /api/boot returns themeBoot, configured, rendering, composerModelSeed", async () => {
		const res = await app.request("http://localhost:3001/api/boot");
		assert.equal(res.status, 200);
		const body = (await res.json()) as Record<string, unknown>;
		assert.ok("themeBoot" in body);
		assert.ok("configured" in body);
		assert.ok("rendering" in body);
		assert.ok("composerModelSeed" in body);
	});

	it("GET /api/themes/boot returns theme boot payload", async () => {
		const res = await app.request("http://localhost:3001/api/themes/boot");
		assert.equal(res.status, 200);
		const body = (await res.json()) as { theme?: { mode?: string }; vars?: Record<string, string> };
		assert.ok(body.theme);
		assert.ok(body.theme.mode === "light" || body.theme.mode === "dark");
		assert.ok(body.vars && typeof body.vars === "object");
	});

	it("GET /api/models returns 200 JSON", async () => {
		const res = await app.request("http://localhost:3001/api/models");
		assert.equal(res.status, 200);
		const body = await res.json();
		assert.ok(body && typeof body === "object");
	});

	it("GET /api/chats returns 200 { chats: [...] }", async () => {
		const res = await app.request("http://localhost:3001/api/chats");
		assert.equal(res.status, 200);
		const body = (await res.json()) as { chats?: unknown };
		assert.ok(Array.isArray(body.chats));
	});

	it("GET /api/fts-search?q=test returns 200 JSON", async () => {
		const res = await app.request("http://localhost:3001/api/fts-search?q=test");
		assert.equal(res.status, 200);
		const body = await res.json();
		assert.ok(body && typeof body === "object");
	});

	it("GET /api/chats/nonexistent/boot returns 404", async () => {
		const res = await app.request("http://localhost:3001/api/chats/nonexistent/boot");
		assert.equal(res.status, 404);
		const body = (await res.json()) as { error?: string };
		assert.equal(body.error, "Not found");
	});

	it("rejects cross-origin POST /api/chats with 403 CSRF refusal", async () => {
		const res = await app.request("http://localhost:3001/api/chats", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Origin: "https://evil.example.com",
				"Sec-Fetch-Site": "cross-site",
			},
			body: JSON.stringify({}),
		});
		assert.equal(res.status, 403);
		assert.equal(res.headers.get("cache-control"), "no-store");
		const body = (await res.json()) as { error?: string };
		assert.ok(typeof body.error === "string" && body.error.length > 0);
	});
});
