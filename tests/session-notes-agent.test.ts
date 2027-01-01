import assert from "node:assert/strict";
import { test } from "node:test";
import {
	GET_SESSION_NOTES_TOOL,
	SESSION_NOTES_PROMPT_MAX_CHARS,
	buildSessionNotesPrompt,
	createGetSessionNotesTool,
	createSessionNotesTools,
	sessionNotesServer,
	type SessionNotesStore,
} from "../src/features/session-notes/index.ts";

function fakeStore(text: string): Pick<SessionNotesStore, "read"> {
	return {
		read: async (_chatId: string) => ({ text, revision: text ? "a".repeat(64) : null }),
	};
}

test("buildSessionNotesPrompt injects headings + preview for non-empty notes", () => {
	const prompt = buildSessionNotesPrompt("# Derivatives\nRemember the power rule.\n\n## Limits\nepsilon-delta later.");
	assert.ok(prompt);
	assert.match(prompt, /## Session Notes/);
	assert.match(prompt, /Headings: Derivatives; Limits/);
	assert.match(prompt, /Preview: # Derivatives Remember the power rule\./);
	assert.match(prompt, /get_session_notes/);
});

test("buildSessionNotesPrompt strips frontmatter, fences and svg before headings/preview", () => {
	const prompt = buildSessionNotesPrompt([
		"---",
		"title: SECRET_FRONTMATTER",
		"# FakeFrontmatterHeading",
		"---",
		"# Real Heading",
		"Real preview text about derivatives.",
		"```ts",
		"# FakeFenceHeading",
		"const SECRET_CODE = 1;",
		"```",
		'<svg width="10"><text>SECRET_SVG</text></svg>',
		"<div>HTML prose survives</div>",
	].join("\n"));
	assert.ok(prompt);
	assert.match(prompt, /Headings: Real Heading/);
	assert.match(prompt, /Real preview text about derivatives\./);
	for (const secret of ["SECRET_FRONTMATTER", "FakeFrontmatterHeading", "FakeFenceHeading", "SECRET_CODE", "SECRET_SVG", "```", "<svg", "<div>"]) {
		assert.equal(prompt.includes(secret), false, secret);
	}
	// Notes that are ONLY frontmatter/fences have no previewable prose.
	assert.equal(buildSessionNotesPrompt("---\ntitle: x\n---\n```\ncode\n```"), null);
	assert.equal(buildSessionNotesPrompt('<svg><path d="x"/></svg>'), null);
});

test("buildSessionNotesPrompt returns null for empty or whitespace-only notes", () => {
	assert.equal(buildSessionNotesPrompt(""), null);
	assert.equal(buildSessionNotesPrompt("  \n\t\n"), null);
});

test("buildSessionNotesPrompt is bounded on oversized notes", () => {
	const huge = `# ${"Heading ".repeat(50)}\n${"word ".repeat(2000)}`;
	const prompt = buildSessionNotesPrompt(huge);
	assert.ok(prompt);
	assert.ok(prompt.length <= SESSION_NOTES_PROMPT_MAX_CHARS, `prompt length ${prompt.length}`);
	assert.match(prompt, /get_session_notes/);
});

test("get_session_notes tool returns the full notes text", async () => {
	const text = "# Full notes\nline one\nline two";
	const tool = createGetSessionNotesTool({ store: fakeStore(text), chatId: "chat-1" });
	assert.equal(tool.name, "get_session_notes");
	assert.equal(GET_SESSION_NOTES_TOOL, "get_session_notes");
	const result = await tool.execute("call-1", {}, undefined);
	assert.equal(result.content[0]?.type, "text");
	assert.equal((result.content[0] as { text: string }).text, text);
});

test("get_session_notes tool reports empty notes", async () => {
	const tool = createGetSessionNotesTool({ store: fakeStore(""), chatId: "chat-1" });
	const result = await tool.execute("call-1", {}, undefined);
	assert.equal((result.content[0] as { text: string }).text, "No session notes yet.");
});

test("sessionNotesServer registers chatPrompt and the get_session_notes chat tool", () => {
	assert.equal(typeof sessionNotesServer.chatPrompt, "function");
	assert.equal(typeof sessionNotesServer.chatTools, "function");
	const tools = createSessionNotesTools({ store: fakeStore("x"), chatId: "chat-1" });
	assert.deepEqual(Object.keys(tools), ["get_session_notes"]);
	const registered = sessionNotesServer.chatTools?.({
		chatId: "chat-1",
		kind: "teach",
		nodeExists: () => true,
		getMessages: () => [],
	});
	assert.deepEqual(Object.keys(registered ?? {}), ["get_session_notes"]);
	assert.equal(registered?.[GET_SESSION_NOTES_TOOL]?.name, "get_session_notes");
});
