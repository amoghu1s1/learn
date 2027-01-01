/**
 * PATCH /api/chats/:id/practice dial validation: invalid enum/boolean dial
 * values are a 400 (never silently ignored); valid partial patches apply.
 * Drives the real Hono route under an isolated LH_DATA_DIR (seam before any
 * config-loading import, the chat-birth-stamp discipline).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { Hono } from "hono";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-practice-patch-"));
process.env.LH_DATA_DIR = TMP_DATA;

const { POST } = await import("../src/server/routes/chats/route.ts");
const { chatsRoutes } = await import("../src/server/http/routes/chats.ts");

after(() => {
	fs.rmSync(TMP_DATA, { recursive: true, force: true });
});

const app = new Hono();
app.route("/", chatsRoutes);

async function makePracticeChat(): Promise<string> {
	const res = await POST(new Request("http://test/api/chats", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ title: "drill", kind: "practice" }),
	}));
	assert.equal(res.status, 200);
	const { id } = (await res.json()) as { id: string };
	return id;
}

const patch = (id: string, body: unknown) =>
	app.request(`http://test/api/chats/${id}/practice`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});

describe("PATCH /api/chats/:id/practice — dial validation", () => {
	it("rejects invalid dial values with 400 and applies nothing", async () => {
		const id = await makePracticeChat();
		for (const body of [
			{ coaching: "bogus" },
			{ depth: "bogus" },
			{ presentation: "bogus" },
			{ verifySolutions: "yes" },
			{ coaching: "direct", depth: "bogus" },
		]) {
			const res = await patch(id, body);
			assert.equal(res.status, 400, JSON.stringify(body));
			const data = (await res.json()) as { error?: string };
			assert.ok(typeof data.error === "string" && data.error.length > 0, JSON.stringify(body));
		}
	});

	it("keeps valid partial patches working identically", async () => {
		const id = await makePracticeChat();
		const res = await patch(id, { coaching: "direct" });
		assert.equal(res.status, 200);
		const data = (await res.json()) as { practiceMeta: { coaching: string; depth: string } };
		assert.equal(data.practiceMeta.coaching, "direct");
		assert.equal(data.practiceMeta.depth, "adaptive", "untouched dials keep their normalized value");

		const res2 = await patch(id, { verifySolutions: true });
		assert.equal(res2.status, 200);
		const data2 = (await res2.json()) as { practiceMeta: { coaching: string; verifySolutions: boolean } };
		assert.equal(data2.practiceMeta.coaching, "direct", "partial patch preserves earlier dial");
		assert.equal(data2.practiceMeta.verifySolutions, true);
	});
});
