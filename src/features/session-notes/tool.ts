import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "typebox";
import type { SessionNotesStore } from "./types.ts";

export const GET_SESSION_NOTES_TOOL = "get_session_notes";

/** Hard cap on the chatPrompt injection; the full text stays behind the tool. */
export const SESSION_NOTES_PROMPT_MAX_CHARS = 500;

export const getSessionNotesToolParameters = Type.Object(
	{},
	{ additionalProperties: false },
);

export interface SessionNotesToolDeps {
	readonly store: Pick<SessionNotesStore, "read">;
	readonly chatId: string;
}

/**
 * Bounded, sync-safe summary of the learner's session notes for `chatPrompt`:
 * heading titles plus a short preview, capped at
 * `SESSION_NOTES_PROMPT_MAX_CHARS`. Returns `null` when there are no notes.
 */
/** Strip leading YAML frontmatter and fenced code / svg / script blocks so
 *  neither fake headings inside them nor raw markup leak into the preview. */
function stripNotesMarkupForPrompt(text: string): string {
	return text
		.replace(/^\s*---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, "")
		.replace(/<svg\b[^>]*>[\s\S]*?<\/svg\s*>/gi, " ")
		.replace(/<svg\b[^>]*>[\s\S]*$/gi, " ")
		.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
		.replace(/```[^\n]*\n[\s\S]*?(?:```|$)/g, " ")
		.replace(/~~~[^\n]*\n[\s\S]*?(?:~~~|$)/g, " ")
		// Inline HTML tags are markup too; their inner text stays prose.
		.replace(/<\/?[A-Za-z][^>]*>/g, " ");
}

export function buildSessionNotesPrompt(text: string): string | null {
	if (!text.trim()) return null;
	const cleaned = stripNotesMarkupForPrompt(text);
	if (!cleaned.trim()) return null;
	const headings = [...cleaned.matchAll(/^#{1,6}[ \t]+(.+?)[ \t]*$/gm)]
		.map((match) => match[1]?.trim() ?? "")
		.filter((heading) => heading.length > 0)
		.slice(0, 8);
	const collapsed = cleaned.replace(/\s+/g, " ").trim();
	const preview = collapsed.length > 240 ? `${collapsed.slice(0, 240)}…` : collapsed;
	const lines = [
		"## Session Notes",
		"The learner has jotted the following in Session Notes for this chat. Call `get_session_notes` for the full text.",
		...(headings.length > 0 ? [`Headings: ${headings.join("; ")}`] : []),
		`Preview: ${preview}`,
	];
	const prompt = lines.join("\n");
	if (prompt.length <= SESSION_NOTES_PROMPT_MAX_CHARS) return prompt;
	return `${prompt.slice(0, SESSION_NOTES_PROMPT_MAX_CHARS - 1)}…`;
}

/** Read-only Pi tool returning the current chat's full session notes Markdown. */
export function createGetSessionNotesTool(
	deps: SessionNotesToolDeps,
): AgentTool<typeof getSessionNotesToolParameters> {
	return {
		name: GET_SESSION_NOTES_TOOL,
		label: GET_SESSION_NOTES_TOOL,
		description:
			"Read the learner's own Session Notes for this chat (the full Markdown text they jotted there). Returns \"No session notes yet.\" when empty.",
		parameters: getSessionNotesToolParameters,
		execute: async (_toolCallId, _input, signal) => {
			if (signal?.aborted) throw new Error("Operation aborted");
			const snapshot = await deps.store.read(deps.chatId);
			const text = snapshot.text;
			return {
				content: [
					{
						type: "text",
						text: text.trim() ? text : "No session notes yet.",
					},
				],
				details: { chatId: deps.chatId, chars: text.length },
			};
		},
	};
}

export function createSessionNotesTools(
	deps: SessionNotesToolDeps,
): Record<string, AgentTool<any>> {
	return { [GET_SESSION_NOTES_TOOL]: createGetSessionNotesTool(deps) };
}
