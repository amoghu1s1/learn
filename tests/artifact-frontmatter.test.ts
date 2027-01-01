import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { stripLeadingFrontmatter, splitReaderUnits } from "../src/features/sentence-reader/parser.ts";
import { createLearningPathTools, isMetaSummaryArtifactContent } from "../src/features/learning-path/tool.ts";
import { isMetaSummaryArtifactContent as isMetaFromFramework } from "../src/features/learning-path/framework.ts";
import { stripMarkdownForPreview } from "../src/features/learning-path/ui/path-ui-helpers.ts";

const FRONTMATTER_BODY = [
	"---",
	'id: "5caeddb8-3a51-47e8-9d95-64dbc87c83d3"',
	"kind: session_artifact",
	'title: "How a C Program Becomes Execution — Relational Map"',
	'addedAt: "2026-12-27T02:37:14.534Z"',
	"links:",
	"  - to: c7688ac2-a8c2-466a-a8d0-2b5a96d605a5",
	"    rel: produced_by",
	"---",
	"# Relational Map: How a C Program Becomes Execution",
	"",
	"Source code becomes a running program through linked stages.",
	"",
].join("\n");

describe("artifact frontmatter stripping", () => {
	it("stripLeadingFrontmatter removes only the leading YAML block", () => {
		const stripped = stripLeadingFrontmatter(FRONTMATTER_BODY);
		assert.ok(stripped.startsWith("# Relational Map"));
		assert.ok(!stripped.includes("session_artifact"));
		assert.ok(!stripped.includes("produced_by"));
		// Sentence Reader never surfaces the metadata either.
		const units = splitReaderUnits(FRONTMATTER_BODY);
		assert.match(units[0]!.markdown, /^# Relational Map/);
		assert.ok(units.some((u) => u.markdown.includes("Source code becomes a running program")));
	});

	it("NodeCommandCenter strips frontmatter for both preview and Sentence Reader", () => {
		const src = fs.readFileSync(
			path.resolve(import.meta.dirname, "../src/features/learning-path/ui/NodeCommandCenter.tsx"),
			"utf8",
		);
		assert.ok(src.includes("stripLeadingFrontmatter(a.contentMd)"), "preview/reader must strip");
		// Both call sites: reader markdown and the preview paragraph.
		assert.equal(src.split("stripLeadingFrontmatter(a.contentMd)").length - 1, 2);
		assert.ok(!src.includes("markdown: a.contentMd"), "raw contentMd must not reach the reader");
	});

	it("framework exports the shared meta guard; previews strip markdown syntax", () => {
		assert.equal(isMetaFromFramework, isMetaSummaryArtifactContent);
		assert.equal(isMetaFromFramework("Saved X after doing Y."), true);
		const cleaned = stripMarkdownForPreview("# H $a+b$ <svg>x</svg> [t](http://x) `code`");
		assert.ok(!cleaned.includes("#") && !cleaned.includes("$") && !cleaned.includes("svg") && !cleaned.includes("http://"));
		assert.match(cleaned, /a\+b/);
	});

	it("routes, ArchitectPane and NodeCommandCenter wire the Fix-B guards", () => {
		const read = (p: string) => fs.readFileSync(path.resolve(import.meta.dirname, p), "utf8");
		const routes = read("../src/features/learning-path/routes.ts");
		assert.ok(routes.includes("isMetaSummaryArtifactContent(body.contentMd"));
		assert.ok(routes.includes("stripLeadingFrontmatter(row.content_md)"));
		assert.ok(routes.includes('chat?.kind === "architect"'));
		const arch = read("../src/features/learning-path/ui/ArchitectPane.tsx");
		for (const name of ["create_learning_path", "update_learning_path", "propose_pivot", "get_path_health", "get_learning_path", "list_path_sources", "read_path_source_chunk", "list_path_readings", "read_reading_chunk"]) {
			assert.ok(arch.includes(`"${name}"`), `ArchitectPane missing ${name}`);
		}
		assert.ok(arch.includes("[Learning Path:"));
		assert.ok(arch.includes("visibleCount"));
		const ncc = read("../src/features/learning-path/ui/NodeCommandCenter.tsx");
		assert.ok(ncc.includes("stripMarkdownForPreview"));
		assert.ok(ncc.includes("Legacy meta-summary"));
		assert.ok(ncc.includes('r.status !== "failed"'));
		const studio = read("../src/features/learning-path/ui/PathStudioPage.tsx");
		assert.ok(studio.includes("path.sourceSpine.length") && !studio.includes("sourceSpine.length + 1"));
	});

	it("prompt.md forbids meta-summary artifacts", () => {
		const prompt = fs.readFileSync(
			path.resolve(import.meta.dirname, "../src/features/learning-path/prompt.md"),
			"utf8",
		);
		assert.ok(prompt.includes("NEVER save a meta-summary"));
		assert.ok(prompt.includes('"Saved X after doing Y"'));
	});
});

describe("save_path_artifact meta-summary guard", () => {
	it("detects the two real junk 'Saved …' bodies, not real artifacts", () => {
		assert.equal(
			isMetaSummaryArtifactContent(
				"Saved C23 Edit-Compile-Run & Diagnostics Reference after fixing compiler warnings, syntax errors, and linker undefined-reference errors under -std=c23 -Wall -Wextra -Wpedantic -Werror -lm.",
			),
			true,
		);
		assert.equal(
			isMetaSummaryArtifactContent(
				"Saved relational map linking source code, #include headers, preprocessing, compilation/delimiters, linking, OS execution at main, and runtime undefined behavior; all 6 plan nodes verified.",
			),
			true,
		);
		// Real (multi-block / headed / fenced) artifacts pass, even if they mention saving.
		assert.equal(isMetaSummaryArtifactContent("# Map\n\n- source\n- linking\n"), false);
		assert.equal(isMetaSummaryArtifactContent("```c\nint main(void){return 0;}\n```"), false);
		assert.equal(isMetaSummaryArtifactContent("Saved lookup: `malloc` pairs with `free`.\n\nUse it in cleanup paths."), false);
		assert.equal(isMetaSummaryArtifactContent(""), false);
	});

	it("tool rejects a 'Saved …' summary and never calls store.saveArtifact", async () => {
		let saved = 0;
		const fakeStore = {
			getChatLink: () => ({ path: { id: "p1" }, node: { id: "n1" } }),
			saveArtifact: (..._args: unknown[]) => {
				saved += 1;
				return { id: "a1" };
			},
		};
		const tools = createLearningPathTools({
			store: fakeStore as unknown as Parameters<typeof createLearningPathTools>[0]["store"],
			chatId: "chat-1",
			kind: "teach",
		});
		const tool = tools["save_path_artifact"]!;
		const rejected = await tool.execute("call-1", {
			kind: "note",
			title: "Compiling, Warnings, and Reading Diagnostics — Artifact",
			contentMd:
				"Saved C23 Edit-Compile-Run & Diagnostics Reference after fixing compiler warnings, syntax errors, and linker undefined-reference errors under -std=c23 -Wall -Wextra -Wpedantic -Werror -lm.",
		} as never);
		assert.equal(saved, 0);
		assert.equal((rejected as { isError?: boolean }).isError, true);
		assert.match(
			(rejected.content[0] as { text: string }).text,
			/meta-summary/,
		);

		const accepted = await tool.execute("call-2", {
			kind: "retrieval_cue",
			title: "Diagnostics cue",
			contentMd: "# Diagnostics\n\n- warning: fix the code\n- error: fix the syntax\n",
		} as never);
		assert.equal(saved, 1);
		assert.notEqual((accepted as { isError?: boolean }).isError, true);
	});
});
