import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { repairStandaloneSvg } from "../src/server/repair-svg.ts";
import type { PiEngine } from "../src/agent/models.ts";
import type { VisualResult } from "../src/core/contracts.ts";

const BROKEN = `<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" fill="#fff"/></svg>`;
const FIXED = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="currentColor"/></svg>`;

function fakeEngine(): PiEngine {
	return {} as PiEngine;
}

describe("repairStandaloneSvg — chat-free inline SVG repair", () => {
	it("repairs via the visualMaker inlineRepair loop and returns { ok: true, svg } with no chatId", async () => {
		let seenInput: unknown = null;
		let seenChatId: unknown = "unset";
		const outcome = await repairStandaloneSvg(
			{ svg: BROKEN, hint: "A square" },
			{
				resolveVisualEngine: async () => fakeEngine(),
				runMaker: (async (input: { inlineRepair?: unknown }, opts: { chatId?: string }) => {
					seenInput = input;
					seenChatId = opts.chatId;
					return { svg: FIXED, notes: "Repaired." } as VisualResult;
				}) as never,
			},
		);
		assert.equal(outcome.ok, true);
		if (outcome.ok) {
			assert.equal(outcome.svg, FIXED);
			assert.deepEqual(outcome.body, { ok: true, svg: FIXED });
			assert.equal(outcome.status, 200);
		}
		assert.equal(seenChatId, undefined, "no chatId is passed to the maker — nothing is persisted");
		const input = seenInput as { inlineRepair?: { brokenSvg?: string; surroundingContext?: string } };
		assert.equal(input.inlineRepair?.brokenSvg, BROKEN);
		assert.equal(input.inlineRepair?.surroundingContext, "A square");
	});

	it("rejects an empty svg without invoking the maker", async () => {
		let called = false;
		const outcome = await repairStandaloneSvg(
			{ svg: "  " },
			{
				resolveVisualEngine: async () => fakeEngine(),
				runMaker: (async () => {
					called = true;
					return { svg: FIXED, notes: "" } as VisualResult;
				}) as never,
			},
		);
		assert.equal(outcome.ok, false);
		assert.equal(outcome.status, 400);
		assert.equal(called, false);
	});

	it("surfaces maker failure as a 502 with the failure note", async () => {
		const outcome = await repairStandaloneSvg(
			{ svg: BROKEN },
			{
				resolveVisualEngine: async () => fakeEngine(),
				runMaker: (async () => ({ svg: "", notes: "FAILED: could not draw" }) as VisualResult) as never,
			},
		);
		assert.equal(outcome.ok, false);
		if (!outcome.ok) {
			assert.equal(outcome.status, 502);
			assert.match(outcome.error, /could not draw/);
		}
	});

	it("propagates engine resolution failures (models not configured)", async () => {
		const outcome = await repairStandaloneSvg(
			{ svg: BROKEN },
			{
				resolveVisualEngine: async () => ({ status: 503, body: { error: "Models not configured", code: "models_not_configured" } }),
				runMaker: (async () => ({ svg: FIXED, notes: "" }) as VisualResult) as never,
			},
		);
		assert.equal(outcome.ok, false);
		assert.equal(outcome.status, 503);
		if (!outcome.ok) assert.equal(outcome.body.code, "models_not_configured");
	});
});
