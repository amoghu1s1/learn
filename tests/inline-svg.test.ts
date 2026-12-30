import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fs from "node:fs";
import path from "node:path";
import {
	cleanRepairedInlineSvg,
	extractInlineSvgContext,
	findInlineSvgInMessages,
	prepareInlineSvgForRender,
	repairInlineSvgDeterministically,
	replaceInlineSvgInMarkdown,
	replaceInlineSvgInMessages,
	type LhMessage,
	type LhViewMessage,
} from "../src/core/index.ts";
import { sanitizeSvg, SvgRejectedError } from "../src/agent/subagents/svg-sanitize.ts";
import { effectivePromptSegments } from "../src/agent/prompt-segments.ts";
import { figureHint } from "../components/artifacts/inline-svg-figure.tsx";
import {
	buildSvgEscalationPrompt,
	detectSettledSvgUpgrades,
	extractSvgStructuralIntent,
	matchSettledEscalation,
} from "../components/svg-escalation.ts";

describe("svg-sanitize", () => {
	it("strips script, foreignObject, SMIL animation elements, and on* handlers", () => {
		const raw = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" onload="alert(1)">
			<script>alert(2)</script>
			<foreignObject><div onclick="alert(3)">html</div></foreignObject>
			<animate attributeName="x" from="0" to="10" dur="1s"/>
			<circle cx="50" cy="50" r="20" onclick="alert(4)" fill="red"/>
		</svg>`;
		const out = sanitizeSvg(raw);
		assert.doesNotMatch(out, /<script\b/i);
		assert.doesNotMatch(out, /<foreignObject\b/i);
		assert.doesNotMatch(out, /<animate\b/i);
		assert.doesNotMatch(out, /\bonload\s*=/i);
		assert.doesNotMatch(out, /\bonclick\s*=/i);
		assert.match(out, /<circle\b/i);
	});

	it("strips external href (including namespaced aliases) and keeps safe #fragment / data:image/", () => {
		const raw = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:h="http://www.w3.org/1999/xlink" xmlns:xlink="http://www.w3.org/1999/xlink">
			<image href="https://example.com/evil.png"/>
			<image h:href="file:///etc/passwd"/>
			<image xlink:href="javascript:alert(1)"/>
			<use href="#arrow"/>
			<image href="data:image/png;base64,AAAA"/>
		</svg>`;
		const out = sanitizeSvg(raw);
		assert.doesNotMatch(out, /example\.com/i);
		assert.doesNotMatch(out, /\/etc\/passwd/i);
		assert.doesNotMatch(out, /javascript:/i);
		assert.match(out, /href="#arrow"/i);
		assert.match(out, /data:image\/png;base64,AAAA/i);
	});

	it("strips xml:base and unsafe CSS url() / @import / backslash escapes", () => {
		const raw = `<svg xmlns="http://www.w3.org/2000/svg" xml:base="https://evil.invalid/">
			<style>@import url("https://evil.invalid/a.css");</style>
			<style>text{fill:blue;}</style>
			<rect width="10" height="10" style="fill: url(https://evil.invalid/x.svg)"/>
			<rect width="10" height="10" fill="url(#grad)"/>
		</svg>`;
		const out = sanitizeSvg(raw);
		assert.doesNotMatch(out, /xml:base/i);
		assert.doesNotMatch(out, /@import/i);
		assert.doesNotMatch(out, /evil\.invalid/i);
		assert.match(out, /fill:blue/i);
		assert.match(out, /url\(#grad\)/i);
	});

	it("rejects DTDs, entity declarations, stylesheet PIs, and non-svg roots", () => {
		assert.throws(() => sanitizeSvg(`<!DOCTYPE svg><svg xmlns="http://www.w3.org/2000/svg"/>`), SvgRejectedError);
		assert.throws(() => sanitizeSvg(`<!ENTITY x "y"><svg xmlns="http://www.w3.org/2000/svg"/>`), SvgRejectedError);
		assert.throws(() => sanitizeSvg(`<?xml-stylesheet href="x.css"?><svg xmlns="http://www.w3.org/2000/svg"/>`), SvgRejectedError);
		assert.throws(() => sanitizeSvg(`<div>not an svg</div>`), SvgRejectedError);
		assert.throws(() => sanitizeSvg(`<svg xmlns="http://www.w3.org/1999/xhtml"/>`), SvgRejectedError);
	});

	it("adds missing xmlns and normalizes &nbsp; to &#160;", () => {
		const out = sanitizeSvg(`<svg width="80" height="40"><text>A&nbsp;B</text></svg>`);
		assert.match(out, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
		assert.doesNotMatch(out, /&nbsp;/);
		assert.match(out, /&#160;|\u00a0/);
	});
});

describe("inline-svg-repair", () => {
	it("deterministically adds xmlns, converts &nbsp;, synthesizes viewBox, and normalizes dark strokes", () => {
		const raw = `<svg width="200" height="100"><line x1="0" y1="0" x2="100" y2="50" stroke="#000"/><text>F&nbsp;net</text></svg>`;
		const repaired = repairInlineSvgDeterministically(raw);
		assert.match(repaired, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
		assert.match(repaired, /viewBox="0 0 200 100"/);
		assert.match(repaired, /stroke="currentColor"/);
		assert.match(repaired, /F&#160;net/);
		assert.doesNotMatch(repaired, /&nbsp;/);
	});

	it("does not overwrite existing xmlns or viewBox", () => {
		const raw = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 2 2" width="120" height="120"><circle r="1" stroke="#3b82f6"/></svg>`;
		const repaired = repairInlineSvgDeterministically(raw);
		assert.equal((repaired.match(/xmlns=/g) ?? []).length, 1);
		assert.equal((repaired.match(/viewBox=/g) ?? []).length, 1);
		assert.match(repaired, /viewBox="-1 -1 2 2"/);
		assert.match(repaired, /stroke="#3b82f6"/);
	});

	it("keeps &nbsp; intact inside comments and CDATA", () => {
		const raw = `<svg width="10" height="10"><!-- &nbsp; --><![CDATA[&nbsp;]]><text>A&nbsp;B</text></svg>`;
		const repaired = repairInlineSvgDeterministically(raw);
		assert.match(repaired, /<!-- &nbsp; -->/);
		assert.match(repaired, /<!\[CDATA\[&nbsp;\]\]>/);
		assert.match(repaired, /<text>A&#160;B<\/text>/);
	});

	it("wraps prepared render SVG with stage ink style and deterministic fixes", () => {
		const rendered = prepareInlineSvgForRender(`<svg width="40" height="20"><path d="M0 0L40 20" stroke="#000000"/></svg>`);
		assert.match(rendered, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
		assert.match(rendered, /viewBox="0 0 40 20"/);
		assert.match(rendered, /<style>svg\{color:#1f2328;/);
		assert.match(rendered, /stroke="currentColor"/);
	});

	it("replaces a matching ```svg fence in markdown and preserves surrounding prose", () => {
		const original = `<svg width="10" height="10"><circle r="4"/></svg>`;
		const replacement = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle r="5"/></svg>`;
		const md = `Before.\n\n\`\`\`svg\n${original}\n\`\`\`\n\nAfter.`;
		const updated = replaceInlineSvgInMarkdown(md, original, replacement);
		assert.equal(updated.replaced, true);
		assert.match(updated.markdown, /^Before\./);
		assert.match(updated.markdown, /After\.$/);
		assert.match(updated.markdown, /r="5"/);

		const ctx = extractInlineSvgContext(md, original);
		assert.match(ctx, /Before\./);
		assert.match(ctx, /After\./);
	});

	it("locates and replaces an inline SVG inside assistant messages", () => {
		const original = `<svg width="20" height="20"><rect width="20" height="20"/></svg>`;
		const repaired = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><rect width="18" height="18"/></svg>`;
		const messages = [
			{
				id: "m1",
				role: "assistant",
				content: [{ type: "text", text: `Look:\n\`\`\`svg\n${original}\n\`\`\`` }],
			} as unknown as LhMessage,
		];
		const located = findInlineSvgInMessages(messages, { messageId: "m1", originalSvg: original });
		assert.ok(located);
		assert.equal(located.messageId, "m1");
		const res = replaceInlineSvgInMessages(messages, { messageId: "m1", originalSvg: original, repairedSvg: repaired });
		assert.equal(res.replaced, true);
		const block = (res.messages[0] as { content: { text: string }[] }).content[0]!;
		assert.match(block.text, /width="18"/);
	});

	it("cleans fenced repaired SVG output", () => {
		const cleaned = cleanRepairedInlineSvg("```svg\n<svg width=\"10\" height=\"10\"></svg>\n```");
		assert.equal(cleaned, `<svg width="10" height="10"></svg>`);
		assert.equal(cleanRepairedInlineSvg("<div>not svg</div>"), null);
	});
});

describe("figureHint & escalation prompts", () => {
	it("extracts <title> first, decodes entities, strips quotes, and truncates to ~60 chars", () => {
		assert.equal(figureHint(`<svg><title>Free-body &amp; &quot;friction&quot;</title><text>Ignored</text></svg>`), "Free-body & friction");
		const longTitle = "A".repeat(80);
		const truncated = figureHint(`<svg><title>${longTitle}</title></svg>`);
		assert.ok(truncated && truncated.length <= 60 && truncated.endsWith("…"));
	});

	it("falls back to first three <text> labels when <title> is absent", () => {
		assert.equal(figureHint(`<svg><text>mg</text><text>N</text><text>f</text><text>Extra</text></svg>`), "mg, N, f");
		assert.equal(figureHint(`<svg><circle r="5"/></svg>`), null);
	});

	it("extracts structural intent and builds visual/demo escalation prompts", () => {
		const svg = `<svg><title>Inclined Plane</title><line x1="0" y1="0" x2="10" y2="0"/><line x1="0" y1="0" x2="10" y2="5"/><circle cx="5" cy="2" r="1"/><text>mg</text><text>N</text></svg>`;
		const intent = extractSvgStructuralIntent(svg);
		assert.ok(intent);
		assert.match(intent, /2 lines/);
		assert.match(intent, /1 circle/);
		assert.match(intent, /labels: mg, N/);

		const visualPrompt = buildSvgEscalationPrompt("visual", "Inclined Plane", svg);
		assert.match(visualPrompt, /Inclined Plane/);
		assert.match(visualPrompt, /visual/);

		const demoPrompt = buildSvgEscalationPrompt("demo", "Inclined Plane", svg);
		assert.match(demoPrompt, /Inclined Plane/);
		assert.match(demoPrompt, /demo/);
		assert.match(demoPrompt, /2 lines/);
	});

	it("detects settled visual/demo upgrades for auto-collapse", () => {
		const svg = `<svg><title>Damped Oscillator</title><path d="M0 0L10 10"/></svg>`;
		const hint = figureHint(svg)!;
		const demoSteer = buildSvgEscalationPrompt("demo", hint, svg);

		const messages = [
			{ id: "u1", role: "user", parts: [{ type: "text", text: demoSteer }] },
			{
				id: "a1",
				role: "assistant",
				parts: [
					{
						type: "tool-demo",
						state: "output-available",
						input: { title: "Damped Oscillator", brief: "Interactive damped oscillator slider" },
						output: { ok: true },
					},
				],
			},
		] as unknown as LhViewMessage[];

		const settled = detectSettledSvgUpgrades(messages);
		assert.equal(matchSettledEscalation(hint, settled), "demo");
		assert.equal(matchSettledEscalation("Unrelated Figure", settled), null);
	});
});

describe("3-tier visual routing prompt contract", () => {
	it("is present in 40-formatting.md, 50-demos.md, and composed teacher prompts", () => {
		const formatting = fs.readFileSync(path.join(process.cwd(), "src/agent/prompts/shared/40-formatting.md"), "utf8");
		const demos = fs.readFileSync(path.join(process.cwd(), "src/agent/prompts/teacher/50-demos.md"), "utf8");
		for (const doc of [formatting, demos]) {
			assert.match(doc, /Napkin Sketch/);
			assert.match(doc, /Drafting Table/);
			assert.match(doc, /Lab Bench/);
			assert.match(doc, /<= 12/);
			assert.match(doc, /placeholder/i);
		}

		const teacherSegments = effectivePromptSegments("teacher", {});
		const combined = teacherSegments.map((s) => s.sourceText).join("\n\n");
		assert.match(combined, /Visual Routing Law/);
		assert.match(combined, /Napkin Sketch/);
		assert.match(combined, /Drafting Table/);
		assert.match(combined, /Lab Bench/);
	});
});
