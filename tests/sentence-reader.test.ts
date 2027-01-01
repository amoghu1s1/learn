import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { Hono } from "hono";
import {
	clampUnitIndex,
	DEFAULT_READER_PREFS,
	extractSvgSource,
	isReaderDyslexiaActive,
	nextSpotlightMode,
	parseReaderPrefs,
	READER_DYSLEXIA_PRESET,
	splitReaderUnits,
	stripLeadingFrontmatter,
} from "../src/features/sentence-reader/parser.ts";
import { createReaderProgressRoutes } from "../src/features/sentence-reader/routes.ts";
import { deriveReaderCapabilities } from "../src/features/sentence-reader/ui/reader-events.ts";
import { createSqliteReaderProgressStore } from "../src/features/sentence-reader/store.ts";
import { applySchema } from "../src/store/sqlite/schema.ts";

function createTestDb(): DatabaseSync {
	const db = new DatabaseSync(":memory:");
	db.exec("PRAGMA foreign_keys = ON;");
	applySchema(db);
	return db;
}

describe("sentence-reader parser", () => {
	it("splits prose into inline sentences while preserving abbreviations and spans", () => {
		const md =
			"Dr. Smith showed that e.g. $x = 1.5$ holds true. See Fig. 2 and `a.b()` for details! Wait for it.";
		const units = splitReaderUnits(md);
		assert.equal(units.length, 3);
		assert.equal(units[0]!.kind, "prose");
		assert.equal(units[0]!.inline, true);
		assert.equal(units[0]!.startsBlock, true);
		assert.match(units[0]!.markdown, /^Dr\. Smith/);
		assert.match(units[0]!.markdown, /\$x = 1\.5\$/);
		assert.equal(units[1]!.inline, true);
		assert.equal(units[1]!.startsBlock, false);
		assert.match(units[1]!.markdown, /`a\.b\(\)`/);
		assert.equal(units[2]!.markdown, "Wait for it.");
	});

	it("emits fenced svg, display math, and code blocks as atomic units", () => {
		const md = [
			"Intro sentence.",
			"",
			"```svg",
			'<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" /></svg>',
			"```",
			"",
			"$$",
			"E = mc^2",
			"$$",
			"",
			"$$a^2 + b^2 = c^2$$",
			"",
			"```ts",
			"const x = 1; // sentence. two.",
			"```",
			"",
			"Closing line.",
		].join("\n");

		const units = splitReaderUnits(md);
		assert.deepEqual(
			units.map((u) => u.kind),
			["prose", "svg", "math", "math", "code", "prose"],
		);
		for (const u of units.slice(1, 5)) {
			assert.equal(u.inline, false);
			assert.equal(u.startsBlock, true);
		}
		assert.equal(
			extractSvgSource(units[1]!.markdown),
			'<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" /></svg>',
		);
		assert.equal(extractSvgSource(units[4]!.markdown), null);
	});

	it("never leaks contained/inline/unclosed svg fences as prose units", () => {
		const cases = [
			"> Before.\n> ```svg\n> <svg><circle/></svg>\n> ```\n> After.",
			"- Before.\n  ```svg\n  <svg><circle/></svg>\n  ```\n  After.",
			"Before. ```svg <svg></svg> ``` After.",
			"Before.\n\n```svg\n<svg></svg>",
		];
		for (const md of cases) {
			const units = splitReaderUnits(md);
			for (const u of units) {
				assert.ok(!u.markdown.includes("<svg"), `raw svg leaked as ${u.kind}: ${u.markdown}`);
				assert.ok(!/```\s*svg/i.test(u.markdown) || u.kind === "svg", `svg fence leaked as ${u.kind}: ${u.markdown}`);
			}
			assert.ok(units.some((u) => u.markdown.includes("Before")), "surrounding prose survives");
		}
	});

	it("keeps prose trailing a top-level svg closing fence as its own unit", () => {
		const units = splitReaderUnits("Before.\n```svg\n<svg></svg>\n``` After.");
		assert.deepEqual(units.map((u) => u.kind), ["prose", "svg", "prose"]);
		assert.equal(extractSvgSource(units[1]!.markdown), "<svg></svg>");
		assert.equal(units[2]!.markdown, "After.");
	});

	it("balances emphasis delimiters across sentence breaks", () => {
		const units = splitReaderUnits("**First sentence. Second sentence.**");
		assert.equal(units.length, 2);
		assert.equal(units[0]!.markdown, "**First sentence.**");
		assert.equal(units[1]!.markdown, "**Second sentence.**");
	});

	it("strips leading YAML frontmatter but keeps mid-document --- thematic breaks", () => {
		const fm = [
			"---",
			'id: "5caeddb8-3a51-47e8-9d95-64dbc87c83d3"',
			"kind: session_artifact",
			'title: "How a C Program Becomes Execution — Relational Map"',
			'addedAt: "2026-12-27T02:37:14.534Z"',
			"links:",
			"  - to: c7688ac2-a8c2-466a-a8d0-2b5a96d605a5",
			"    rel: produced_by",
			"---",
			"",
			"# Relational Map",
			"",
			"First real sentence.",
			"",
			"---",
			"",
			"After the break.",
			"",
		].join("\n");
		assert.equal(stripLeadingFrontmatter(fm).startsWith("# Relational Map"), true);
		const units = splitReaderUnits(fm);
		const joined = units.map((u) => u.markdown).join("\n");
		assert.ok(!joined.includes("session_artifact"), "frontmatter kind must not leak");
		assert.ok(!joined.includes("produced_by"), "frontmatter links must not leak");
		assert.ok(!/^id:/m.test(joined), "frontmatter id must not leak");
		assert.match(units[0]!.markdown, /^# Relational Map/);
		assert.ok(units.some((u) => u.markdown.includes("First real sentence.")));
		assert.ok(units.some((u) => u.kind === "rule"), "mid-document --- stays a rule unit");
		assert.ok(units.some((u) => u.markdown.includes("After the break.")));

		// No frontmatter at index 0 / no kv block: untouched (leading rule preserved).
		const plain = "---\n\nA leading rule, not frontmatter.\n\nSecond sentence.\n";
		assert.equal(stripLeadingFrontmatter(plain), plain);
		const plainUnits = splitReaderUnits(plain);
		assert.equal(plainUnits[0]!.kind, "rule");
		// CRLF frontmatter also strips.
		assert.equal(stripLeadingFrontmatter("---\r\nid: x\r\n---\r\nBody."), "Body.");
	});

	it("cycles spotlight modes and parses reader prefs safely", () => {
		assert.equal(nextSpotlightMode("blur"), "dim");
		assert.equal(nextSpotlightMode("dim"), "hide");
		assert.equal(nextSpotlightMode("hide"), "off");
		assert.equal(nextSpotlightMode("off"), "blur");

		assert.deepEqual(parseReaderPrefs(null), DEFAULT_READER_PREFS);
		assert.deepEqual(parseReaderPrefs("{not-json"), DEFAULT_READER_PREFS);
		// The user's exact defaults: Blur reveal with Spotlight on, Lexend
		// 24px at 2.05 line / 0.05em letter / 0.15em word — dyslexia preset Off.
		assert.deepEqual(DEFAULT_READER_PREFS, {
			spotlightMode: "blur",
			fontSize: 24,
			fontFamily: "Lexend",
			lineHeight: 2.05,
			letterSpacing: 0.05,
			wordSpacing: 0.15,
			columnWidth: 46,
		});
		const parsed = parseReaderPrefs(
			JSON.stringify({ spotlightMode: "dim", fontSize: 99, columnWidth: 10 }),
		);
		assert.equal(parsed.spotlightMode, "dim");
		assert.equal(parsed.fontSize, 32);
		assert.equal(parsed.columnWidth, 32);

		assert.equal(isReaderDyslexiaActive(READER_DYSLEXIA_PRESET), true);
		assert.equal(isReaderDyslexiaActive(DEFAULT_READER_PREFS), false);

		assert.equal(clampUnitIndex(-5, 10), 0);
		assert.equal(clampUnitIndex(4, 10), 4);
		assert.equal(clampUnitIndex(99, 10), 9);
		assert.equal(clampUnitIndex(3, 0), 0);
	});
});

describe("reader capabilities", () => {
	it("derives canAsk/canNote from chatId and always allows LogMistake", () => {
		assert.deepEqual(deriveReaderCapabilities({}), {
			canAsk: false,
			canNote: false,
			canLogMistake: true,
		});
		assert.deepEqual(deriveReaderCapabilities({ chatId: "c1" }), {
			canAsk: true,
			canNote: true,
			canLogMistake: true,
		});
		// Explicit flags win over chatId inference.
		assert.deepEqual(deriveReaderCapabilities({ chatId: "c1", canAsk: false, canNote: false, canLogMistake: false }), {
			canAsk: false,
			canNote: false,
			canLogMistake: false,
		});
		assert.deepEqual(deriveReaderCapabilities({ canAsk: true }), {
			canAsk: true,
			canNote: false,
			canLogMistake: true,
		});
	});
});

describe("reader_progress SQLite store & routes", () => {
	it("persists and updates resume position per sourceKind and sourceId", () => {
		const db = createTestDb();
		const store = createSqliteReaderProgressStore(db);

		assert.equal(store.getProgress("chat", "msg_1"), 0);
		const saved = store.saveProgress("chat", "msg_1", 7);
		assert.equal(saved.lastUnitIndex, 7);
		assert.equal(store.getProgress("chat", "msg_1"), 7);

		// Different sourceKind with same sourceId is isolated.
		assert.equal(store.getProgress("reading", "msg_1"), 0);
		store.saveProgress("reading", "msg_1", 3);
		assert.equal(store.getProgress("reading", "msg_1"), 3);

		// Upsert updates existing row.
		store.saveProgress("chat", "msg_1", 12);
		assert.equal(store.getProgress("chat", "msg_1"), 12);
		db.close();
	});

	it("serves GET and PUT /api/reader/progress/:sourceKind/:sourceId with validation", async () => {
		const db = createTestDb();
		const store = createSqliteReaderProgressStore(db);
		const app = new Hono();
		app.route("/api/reader/progress", createReaderProgressRoutes({ getStore: () => store }));

		const initialRes = await app.request("/api/reader/progress/path_artifact/art_1");
		assert.equal(initialRes.status, 200);
		assert.deepEqual(await initialRes.json(), { lastUnitIndex: 0 });

		const putRes = await app.request("/api/reader/progress/path_artifact/art_1", {
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ lastUnitIndex: 5 }),
		});
		assert.equal(putRes.status, 200);
		const putBody = (await putRes.json()) as { lastUnitIndex: number };
		assert.equal(putBody.lastUnitIndex, 5);

		const getRes = await app.request("/api/reader/progress/path_artifact/art_1");
		assert.equal(getRes.status, 200);
		assert.deepEqual(await getRes.json(), { lastUnitIndex: 5 });

		// Validation errors.
		const badKind = await app.request("/api/reader/progress/unknown/art_1");
		assert.equal(badKind.status, 400);

		const badIndex = await app.request("/api/reader/progress/chat/c_1", {
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ lastUnitIndex: -1 }),
		});
		assert.equal(badIndex.status, 400);

		const nonInt = await app.request("/api/reader/progress/chat/c_1", {
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ lastUnitIndex: 1.5 }),
		});
		assert.equal(nonInt.status, 400);

		db.close();
	});
});

describe("zero TTS / read-aloud invariant", () => {
	it("contains no TTS or speechSynthesis references in src/features/sentence-reader/", () => {
		const root = path.resolve(import.meta.dirname, "../src/features/sentence-reader");
		const files: string[] = [];
		const walk = (dir: string) => {
			for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
				const full = path.join(dir, entry.name);
				if (entry.isDirectory()) walk(full);
				else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name)) files.push(full);
			}
		};
		walk(root);
		assert.ok(files.length >= 6);

		const forbidden = [
			/speechSynthesis/i,
			/SpeechSynthesisUtterance/i,
			/elevenlabs/i,
			/\bspeechText\b/,
			/\/api\/tts\b/i,
			/\bautoRead\b/,
			/\bTTS_VOICES\b/,
			/ReaderSpeaker/,
		];

		for (const file of files) {
			const content = fs.readFileSync(file, "utf8");
			for (const pattern of forbidden) {
				assert.equal(
					pattern.test(content),
					false,
					`Forbidden TTS reference ${pattern} found in ${path.relative(root, file)}`,
				);
			}
		}
	});
});
