/**
 * Side Chats — pure browser-safe contract, validation, quoted-document framing,
 * and strict Spoiler Rule projection.
 *
 * Ported from Twig's `src/core/side-chat.ts` invariants:
 * - Side threads live in dedicated `side_chats` / `side_chat_messages` tables,
 *   never in main `messages` ("don't pollute the main flow").
 * - The visible lesson is handed over as a QUOTED DOCUMENT inside the first
 *   user turn, never as the model's own assistant history.
 * - SPOILER RULE: any open check (answerable question call with no result)
 *   and any active Practice v2 problem appear WITHOUT their hidden half — no
 *   answer key, explanation, committed answer, or model solution.
 *
 * Browser-safe: pure logic + types only, no node builtins.
 */

import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";
import { activeCompactionOf, keptIndexFor } from "../../core/compaction.ts";
import {
	activeProblemOf,
	failedOutputCallIds,
	isPracticePoseTool,
	PRACTICE_CONCLUDE_TOOL,
	questionCallsOf,
	SEND_TO_USER_TOOL,
	sendToUserText,
	userFacingTextOf,
	type LhMarkerMessage,
	type LhMessage,
} from "../../core/native-messages.ts";
import { QUESTION_TOOLS } from "../../core/pending.ts";
import { normalizeOptions, type QuestionAnswerData } from "../../core/question-core.ts";
import { messageMarkdown } from "../../core/session-markdown.ts";

// ─── Types ───────────────────────────────────────────────────────────────────

export type SideChatTier = "cheap" | "strong";

export interface SideChatAnchor {
	messageId: string;
	partId: string;
	blockIndex: number;
	blockText: string;
}

export interface SideChatMessage {
	id: string;
	threadId: string;
	role: "user" | "assistant";
	content: string;
	quotes: string[];
	modelId: string | null;
	tier: SideChatTier;
	createdAt: string;
}

export interface SideChatThread {
	id: string;
	chatId: string;
	anchor: SideChatAnchor;
	deliveredMsgCount: number;
	createdAt: string;
	updatedAt: string;
	messages: SideChatMessage[];
}

export interface SideModelTurn {
	role: "user" | "assistant";
	text: string;
}

export interface UndeliveredSideExchange {
	threadId: string;
	anchor: SideChatAnchor;
	deliveredMsgCount: number;
	totalMsgCount: number;
	messages: SideChatMessage[];
}

/** Map of threadId → new `delivered_msg_count` watermark. */
export type SideChatDeliveryCounts = Record<string, number>;

// ─── Limits ──────────────────────────────────────────────────────────────────

/** Longest question the route accepts (characters). */
export const SIDE_QUESTION_MAX_CHARS = 8_000;
/** At most this many attached quotes per question. */
export const SIDE_QUOTES_MAX = 5;
/** Each attached quote / anchor block is clipped to this many characters. */
export const SIDE_QUOTE_MAX_CHARS = 4_000;

// ─── Validation ──────────────────────────────────────────────────────────────

export class SideChatInputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "SideChatInputError";
	}
}

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

function clip(text: string, max: number): string {
	return text.length > max ? `${text.slice(0, max)}…` : text;
}

export function isSideChatTier(value: unknown): value is SideChatTier {
	return value === "cheap" || value === "strong";
}

export function parseSideTier(raw: unknown, fallback: SideChatTier = "cheap"): SideChatTier {
	if (raw === undefined || raw === null) return fallback;
	if (!isSideChatTier(raw)) {
		throw new SideChatInputError('tier must be "cheap" or "strong"');
	}
	return raw;
}

export function parseSideAnchor(raw: unknown): SideChatAnchor {
	if (!raw || typeof raw !== "object") {
		throw new SideChatInputError("anchor must be an object");
	}
	const a = raw as Record<string, unknown>;
	if (typeof a.messageId !== "string" || !ID_RE.test(a.messageId)) {
		throw new SideChatInputError("anchor.messageId is invalid");
	}
	const partId = typeof a.partId === "string" ? a.partId.trim() : "";
	if (!partId) {
		throw new SideChatInputError("anchor.partId must be non-empty");
	}
	if (!partId.startsWith(`${a.messageId}-t`) && !partId.startsWith(`${a.messageId}-p`) && !ID_RE.test(partId)) {
		throw new SideChatInputError("anchor.partId is invalid");
	}
	const blockIndex = a.blockIndex === undefined ? 0 : a.blockIndex;
	if (typeof blockIndex !== "number" || !Number.isSafeInteger(blockIndex) || blockIndex < 0) {
		throw new SideChatInputError("anchor.blockIndex must be a non-negative integer");
	}
	if (typeof a.blockText !== "string" || !a.blockText.trim()) {
		throw new SideChatInputError("anchor.blockText must be non-empty");
	}
	return {
		messageId: a.messageId,
		partId,
		blockIndex,
		blockText: clip(a.blockText.trim(), SIDE_QUOTE_MAX_CHARS),
	};
}

export interface CreateSideThreadInput {
	anchor: SideChatAnchor;
}

export function parseCreateSideThreadInput(raw: unknown): CreateSideThreadInput {
	if (!raw || typeof raw !== "object") {
		throw new SideChatInputError("body must be an object");
	}
	const body = raw as Record<string, unknown>;
	return { anchor: parseSideAnchor(body.anchor ?? body) };
}

export interface SideMessageInput {
	content: string;
	quotes: string[];
	tier: SideChatTier;
}

export function parseSideMessageInput(raw: unknown): SideMessageInput {
	if (!raw || typeof raw !== "object") {
		throw new SideChatInputError("body must be an object");
	}
	const body = raw as Record<string, unknown>;
	const rawContent = typeof body.content === "string" ? body.content : typeof body.text === "string" ? body.text : "";
	const content = rawContent.trim();
	if (!content) {
		throw new SideChatInputError("content must be a non-empty string");
	}
	if (content.length > SIDE_QUESTION_MAX_CHARS) {
		throw new SideChatInputError(`content exceeds ${SIDE_QUESTION_MAX_CHARS} characters`);
	}
	const quotesRaw = body.quotes ?? [];
	if (!Array.isArray(quotesRaw) || quotesRaw.some((q) => typeof q !== "string")) {
		throw new SideChatInputError("quotes must be an array of strings");
	}
	const quotes = (quotesRaw as string[]).map((q) => q.trim()).filter(Boolean);
	if (quotes.length > SIDE_QUOTES_MAX) {
		throw new SideChatInputError(`at most ${SIDE_QUOTES_MAX} quotes per question`);
	}
	const tier = parseSideTier(body.tier, "cheap");
	return {
		content,
		quotes: quotes.map((q) => clip(q, SIDE_QUOTE_MAX_CHARS)),
		tier,
	};
}

/** How many `-t<n>` text parts view projection mints for an assistant message. */
function textPartCount(assistant: AssistantMessage, failedOutputs: ReadonlySet<string>): number {
	const failedGeneration = assistant.stopReason === "error" || assistant.stopReason === "aborted";
	let n = 0;
	for (const block of assistant.content) {
		if (block.type === "text") n++;
		else if (block.type === "toolCall" && block.name === SEND_TO_USER_TOOL) {
			if (failedGeneration || failedOutputs.has(block.id)) continue;
			if (sendToUserText(block) !== undefined) n++;
		}
	}
	return n;
}

/** Coding poses: canonical `coding_question` plus its legacy `coding_problem` spelling. */
export const CODING_POSE_TOOLS: ReadonlySet<string> = new Set(["coding_question", "coding_problem"]);

function isCodingPoseTool(name: string): boolean {
	return CODING_POSE_TOOLS.has(name);
}

function isPoseToolForSideChat(name: string): boolean {
	return isPracticePoseTool(name) || isCodingPoseTool(name);
}

/** Checks whether `anchor` points at settled teacher prose in the chat record. */
export function anchorPointsAtProse(messages: readonly LhMessage[], anchor: SideChatAnchor): boolean {
	const message = messages.find((m) => m.id === anchor.messageId);
	if (!message || message.role !== "assistant") return false;
	const assistant = message as AssistantMessage;
	if (assistant.stopReason === "pending" || assistant.stopReason === "error" || assistant.stopReason === "aborted") {
		return false;
	}
	const failed = failedOutputCallIds(messages);
	if (!anchor.partId?.trim()) return false;
	if (anchor.partId.startsWith(`${anchor.messageId}-p`)) {
		const callId = anchor.partId.slice(`${anchor.messageId}-p`.length);
		if (!callId || failed.has(callId)) return false;
		return assistant.content.some(
			(block) =>
				block.type === "toolCall" &&
				block.id === callId &&
				(isPoseToolForSideChat(block.name) || block.name === PRACTICE_CONCLUDE_TOOL || block.name === "practice_summary"),
		);
	}
	if (anchor.partId.startsWith(`${anchor.messageId}-t`)) {
		const suffix = anchor.partId.slice(`${anchor.messageId}-t`.length);
		if (!/^\d+$/.test(suffix)) return false;
		return Number(suffix) < textPartCount(assistant, failed);
	}
	return true;
}

// ─── Lesson Document Projection (Quoted Document + Spoiler Rule) ─────────────

function quizHeading(answer: QuestionAnswerData, tool: string): string {
	if (tool === "probe") return "Probe";
	if (tool === "recall") return "Recall question";
	if (tool === "explain") return "Explain question";
	if (tool === "ask_user_question") return "Question to the learner";
	return answer.questionType === "predict" ? "Prediction question" : "Check question";
}

/** An ANSWERED question in full: options with the key, learner answer, verdict, explanation/committed answer. */
function answeredQuestionMarkdown(result: ToolResultMessage): string | null {
	const answer = result.details as QuestionAnswerData | undefined;
	if (!answer || typeof answer !== "object" || typeof answer.questionText !== "string") return null;
	const lines: string[] = [`### ${quizHeading(answer, result.toolName)} (answered)`];
	if (typeof answer.readingThinking === "string" && answer.readingThinking.trim()) {
		lines.push(`*The learner's notes while reading, before this question:* ${answer.readingThinking.trim()}`);
	}
	lines.push(`**Q:** ${answer.questionText}`);
	if (answer.dismissed) {
		lines.push("The learner skipped this question.");
		return lines.join("\n\n");
	}
	const chosen = new Set((answer.answers ?? []).map((a) => a.index));
	const correct = new Set(answer.correctIndices ?? []);
	const isQuiz = answer.kind === "quiz";
	if (answer.options && answer.options.length > 0) {
		lines.push(
			answer.options
				.map((o) => {
					const marks = [
						isQuiz && correct.has(o.index) ? "correct" : "",
						chosen.has(o.index) ? "chosen by the learner" : "",
					].filter(Boolean);
					return `- ${o.label}${marks.length > 0 ? ` *(${marks.join(", ")})*` : ""}`;
				})
				.join("\n"),
		);
	}
	if (answer.other) lines.push(`The learner wrote their own option: "${answer.other}"`);
	if (answer.text) lines.push(`The learner answered: "${answer.text}"`);
	if (answer.dontKnow) lines.push('The learner answered "I don\'t know".');
	if (isQuiz && !answer.dontKnow && typeof answer.correct === "boolean") {
		lines.push(`Verdict: ${answer.correct ? "correct" : "incorrect"}.`);
	}
	if (typeof answer.confidence === "number") {
		lines.push(`The learner's stated confidence: ${answer.confidence}%.`);
	}
	const thinking = answer.thinking ?? answer.note;
	if (typeof thinking === "string" && thinking.trim()) {
		lines.push(`*The learner's thinking:* ${thinking.trim()}`);
	}
	if (answer.explanation) lines.push(`**Explanation shown to the learner:** ${answer.explanation}`);
	if (answer.committed) lines.push(`**The teacher's committed answer, shown to the learner:** ${answer.committed}`);
	return lines.join("\n\n");
}

/**
 * STRICT SPOILER RULE: An OPEN question renders ONLY the learner-visible half
 * (prompt + details + option labels). Answer keys (`correctIndex`/`correctIndices`/
 * `isCorrect`), `explanation`, `committed`, and `modelSolution` are NEVER emitted.
 */
function openQuestionMarkdown(tool: string, input: unknown): string | null {
	if (!input || typeof input !== "object") return null;
	const args = input as Record<string, unknown>;
	const question = typeof args.question === "string" ? args.question.trim() : "";
	if (!question) return null;
	const lines = [
		"### OPEN question — the learner has not answered it yet (its answer key is hidden from you)",
		`**Q:** ${question}`,
	];
	const details = typeof args.details === "string" ? args.details.trim() : "";
	if (details) lines.push(details);
	if (tool !== "explain" && tool !== "recall") {
		const options = normalizeOptions(args.options as Parameters<typeof normalizeOptions>[0]);
		if (options.length > 0) {
			lines.push(options.map((o) => `- ${o.label}`).join("\n"));
		}
	}
	return lines.join("\n\n");
}

/**
 * STRICT SPOILER RULE: An active Practice v2 problem pose renders ONLY its
 * `statement` — never `modelSolution`, `solution`, `explanation`, `answer`,
 * or `committed` fields.
 */
function problemMarkdown(args: Record<string, unknown> | undefined, open: boolean): string | null {
	// Practice poses carry `statement`; teach coding questions carry `question`.
	// Only the learner-visible prompt is emitted — never modelSolution/solution.
	const raw = typeof args?.statement === "string" ? args.statement : typeof args?.question === "string" ? args.question : "";
	const statement = raw.trim();
	if (!statement) return null;
	return open
		? `### OPEN problem — the learner is working on it now (its solution is hidden from you)\n\n${statement}`
		: `### Problem\n\n${statement}`;
}

/**
 * Projects the lesson transcript into a single quoted markdown document for the
 * side model. Honors active compaction cuts while preserving open assessments
 * that predate the cut, and enforces the strict Spoiler Rule on every open quiz
 * check and active Practice v2 problem.
 */
export function sideChatLessonDocument(messages: readonly LhMessage[]): string {
	const blocks: string[] = [];
	let start = 0;
	const marker = activeCompactionOf(messages);
	if (marker) {
		const kept = keptIndexFor(messages, marker);
		if (kept >= 0) {
			start = kept;
			blocks.push(`### Summary of the earlier part of the session\n\n${marker.content}`);
		}
	}

	const calls = new Map<string, { name: string; args: Record<string, unknown> | undefined }>();
	for (const m of messages) {
		if (m.role !== "assistant") continue;
		for (const block of (m as AssistantMessage).content) {
			if (block.type === "toolCall") {
				calls.set(block.id, {
					name: block.name,
					args: block.arguments as Record<string, unknown> | undefined,
				});
			}
		}
	}

	const openQuestions = new Set(
		questionCallsOf(messages)
			.filter((c) => c.status === "answerable")
			.map((c) => c.toolCallId),
	);
	const activeProblem = activeProblemOf(messages)?.toolCallId ?? null;
	// A coding pose stays "open" (spoiler-free) until a conclude closes it —
	// activeProblemOf only tracks practice poses, so track the last coding
	// pose not followed by a conclude here.
	let activeCodingPose: string | null = null;
	for (const m of messages) {
		if (m.role !== "assistant") continue;
		for (const block of (m as AssistantMessage).content) {
			if (block.type !== "toolCall") continue;
			if (isCodingPoseTool(block.name)) activeCodingPose = block.id;
			else if (block.name === PRACTICE_CONCLUDE_TOOL) activeCodingPose = null;
		}
	}
	const failedOutputs = failedOutputCallIds(messages);

	// Retain open assessments that predate an active compaction cut (still spoiler-free).
	for (let index = 0; index < start; index++) {
		const m = messages[index]!;
		if (m.role === "assistant") {
			for (const block of (m as AssistantMessage).content) {
				if (block.type === "toolCall" && openQuestions.has(block.id)) {
					const open = openQuestionMarkdown(block.name, block.arguments);
					if (open) blocks.push(open);
				}
			}
		} else if (m.role === "toolResult" && !m.isError && (m.toolCallId === activeProblem || m.toolCallId === activeCodingPose) && isPoseToolForSideChat(m.toolName)) {
			const md = problemMarkdown(calls.get(m.toolCallId)?.args, true);
			if (md) blocks.push(md);
		}
	}

	for (let index = start; index < messages.length; index++) {
		const m = messages[index]!;
		if (m.role === "user") {
			for (const text of userFacingTextOf(m.content)) {
				const trimmed = text.trim();
				if (trimmed) blocks.push(`### Learner\n\n${trimmed}`);
			}
		} else if (m.role === "assistant") {
			const assistant = m as AssistantMessage;
			for (const text of userFacingTextOf(assistant.content, failedOutputs)) {
				const trimmed = text.trim();
				if (trimmed) blocks.push(`### Teacher\n\n${trimmed}`);
			}
			for (const block of assistant.content) {
				if (block.type === "toolCall" && openQuestions.has(block.id)) {
					const open = openQuestionMarkdown(block.name, block.arguments);
					if (open) blocks.push(open);
				}
			}
		} else if (m.role === "toolResult") {
			const result = m as ToolResultMessage;
			if (result.isError) continue;
			// Pose tools first: `coding_question` is also a QUESTION_TOOL, and
			// its pose entry (statement only, spoiler-free) must not be
			// swallowed by the answered-question branch.
			if (isPoseToolForSideChat(result.toolName)) {
				const active = result.toolCallId === activeProblem || result.toolCallId === activeCodingPose;
				const md = problemMarkdown(calls.get(result.toolCallId)?.args, active);
				if (md) blocks.push(md);
			} else if ((QUESTION_TOOLS as readonly string[]).includes(result.toolName)) {
				const md = answeredQuestionMarkdown(result);
				if (md) blocks.push(md);
			} else if (result.toolName === PRACTICE_CONCLUDE_TOOL) {
				const md = messageMarkdown(m, m.id, false, {
					messages,
					calls,
					failedOutputCalls: failedOutputs,
				});
				if (md) blocks.push(md);
			}
		} else if (m.role === "custom") {
			const custom = m as LhMarkerMessage;
			if (custom.customType === "practice-thinking") {
				const text = (custom.details as { text?: unknown } | null)?.text;
				if (typeof text === "string" && text.trim()) {
					blocks.push(`### Learner (thinking on the problem)\n\n${text.trim()}`);
				}
			}
		}
	}

	return blocks.join("\n\n");
}

// ─── Quoted-Document Turn Construction ───────────────────────────────────────

function quoteBlocks(quotes: readonly string[] | undefined): string {
	return (quotes ?? []).map((q) => `<quote>\n${q}\n</quote>`).join("\n\n");
}

export function sideQuestionText(message: Pick<SideChatMessage, "content" | "quotes">): string {
	const quotes = quoteBlocks(message.quotes);
	return [quotes ? `The learner highlighted:\n\n${quotes}` : "", `Side question: ${message.content}`]
		.filter(Boolean)
		.join("\n\n");
}

export function sideAnchorContext(anchor: Pick<SideChatAnchor, "blockText">): string {
	return `The learner opened this side question on the following passage of the lesson:\n\n<passage>\n${anchor.blockText}\n</passage>`;
}

export function sideInitialContext(anchor: Pick<SideChatAnchor, "blockText">, lessonDocument: string): string {
	return [
		`<lesson>\n${lessonDocument || "(The session has no teaching content yet.)"}\n</lesson>`,
		sideAnchorContext(anchor),
	].join("\n\n");
}

/**
 * Builds alternating user/assistant turns for the side model.
 * The quoted lesson document and anchor passage ALWAYS ride inside the FIRST
 * user turn so the side model never mistakes the main teacher's prose for its
 * own prior assistant messages.
 */
export function sideChatModelTurns(
	thread: Pick<SideChatThread, "anchor" | "messages">,
	lessonDocument: string,
): SideModelTurn[] {
	const turns: SideModelTurn[] = [];
	for (let i = 0; i < thread.messages.length; i++) {
		const message = thread.messages[i]!;
		if (message.role === "user") {
			const parts: string[] = [];
			if (i === 0) parts.push(sideInitialContext(thread.anchor, lessonDocument));
			parts.push(sideQuestionText(message));
			turns.push({ role: "user", text: parts.join("\n\n") });
		} else {
			turns.push({ role: "assistant", text: message.content.trim() || "(No answer was produced.)" });
		}
	}
	return turns;
}

// ─── Main-Turn Reference Context (Delivery Watermarks) ───────────────────────

/**
 * Formats undelivered side-chat exchanges as attributed reference context for
 * the next main teacher/practice turn without polluting transcript history.
 */
export function formatUndeliveredSideExchanges(exchanges: readonly UndeliveredSideExchange[]): string | null {
	if (exchanges.length === 0) return null;
	const sections = exchanges.map((exchange) => {
		const lines = [
			`### Side thread \`${exchange.threadId}\` (anchored passage)`,
			`> ${exchange.anchor.blockText.replace(/\n/g, "\n> ")}`,
		];
		for (const msg of exchange.messages) {
			const speaker = msg.role === "user" ? "Learner" : `Side helper (${msg.tier})`;
			const quotes = msg.quotes.length > 0
				? msg.quotes.map((q) => `> Quoted: ${q.replace(/\n/g, "\n> ")}`).join("\n") + "\n"
				: "";
			lines.push(`${speaker}:\n${quotes}${msg.content.trim()}`);
		}
		return lines.join("\n\n");
	});
	return [
		"## Recent Side-Chat Exchanges (reference only)",
		"The learner asked the side helper these clarification questions beside the lesson. Use them as background context only — do not treat them as turns in the main transcript or re-teach answered points unless the learner asks.",
		...sections,
	].join("\n\n");
}
