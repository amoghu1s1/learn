import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
	flattenPaletteSections,
	groupPaletteItems,
	type PaletteItem,
} from "../components/command-palette.tsx";

function item(id: string, category: PaletteItem["category"]): PaletteItem {
	return {
		id,
		category,
		title: id,
		searchFields: [id],
		execution: { kind: "route", href: "/" },
	};
}

describe("command palette ordering", () => {
	it("flattened section order is the render order (Enter/highlight agree)", () => {
		// Ungrouped order deliberately differs from SECTION_ORDER.
		const visible = [item("theme:1", "theme"), item("chat:1", "chat"), item("action:1", "action"), item("chat:2", "chat")];
		const ordered = flattenPaletteSections(groupPaletteItems(visible));
		assert.deepEqual(
			ordered.map((i) => i.id),
			["action:1", "chat:1", "chat:2", "theme:1"],
		);
		// Highlighted index 0 must be the first rendered row (action), not visible[0].
		assert.equal(ordered[0]!.id, "action:1");
		assert.notEqual(visible[0]!.id, ordered[0]!.id);
	});

	it("Enter/arrows use orderedItems and no fresh-empty-array or clamping-effect loop remains", () => {
		const src = fs.readFileSync(path.join(process.cwd(), "components/command-palette.tsx"), "utf8");
		assert.ok(src.includes("orderedItems[safeActiveIndex]"), "Enter must index orderedItems");
		assert.ok(!src.includes("visibleItems[activeIndex]"), "Enter must not index ungrouped items");
		assert.ok(src.includes("flattenPaletteSections(sections)"));
		assert.ok(!src.includes("setFtsResults([])"), "no fresh [] on every effect run");
		assert.ok(!src.includes("setActiveIndex((idx) =>"), "no active-index clamping effect");
		assert.ok(src.includes("EMPTY_FTS_RESULTS"));
	});
});
