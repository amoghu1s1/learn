import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	activeProblemOf,
	isCodingToolName,
	isPracticePoseForSession,
	modelSolutionForConclude,
	needsContinuation,
	newMessageId,
	pendingQuestionOf,
	type LhMessage,
} from "../src/core/native-messages.ts";
import { projectView } from "../src/core/view.ts";
import { QUESTION_TOOLS } from "../src/core/pending.ts";
import { projectSessionEvidence } from "../src/core/session-evidence.ts";
import { sessionMarkdown } from "../src/core/session-markdown.ts";

const assistant = (id: string, calls: Array<{ id: string; name: string; arguments: Record<string, unknown> }>): LhMessage =>
	({
		id,
		role: "assistant",
		api: "faux",
		provider: "faux",
		model: "faux",
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
		stopReason: "toolUse",
		timestamp: 1,
		content: calls.map((c) => ({ type: "toolCall", ...c, arguments: c.arguments as never })),
	}) as unknown as LhMessage;

const result = (callId: string, name: string, details: unknown = null, isError = false): LhMessage =>
	({
		id: newMessageId(),
		role: "toolResult",
		toolCallId: callId,
		toolName: name,
		content: [{ type: "text", text: "ok" }],
		details,
		isError,
		timestamp: 2,
	}) as unknown as LhMessage;

const practiceCodingArgs = {
	statement: "Write double(x)",
	mode: "composition",
	modelSolution: "CODE SOLUTION",
	payload: { language: "python", tests: { program: "python3", args: ["-"], code: "pass" } },
};
const teachCodingArgs = {
	type: "check",
	nodeId: "n1",
	question: "Write a loop",
	payload: { language: "python", modelSolution: "TEACH SOLUTION", tests: { program: "python3", args: ["-"], code: "pass" } },
};

const posePair = (callId: string, name: string, args: Record<string, unknown>): LhMessage[] => [
	assistant(`a_${callId}`, [{ id: callId, name, arguments: args }]),
	result(callId, name),
];
const concludePair = (callId: string, outcome = "solved"): LhMessage[] => [
	assistant(`a_${callId}`, [{ id: callId, name: "conclude", arguments: { outcome, verdict: "v", rung: null, missClass: null, retest: false } }]),
	result(callId, "conclude"),
];

describe("coding pose recognition helpers", () => {
	it("isCodingToolName covers both spellings; isPracticePoseForSession admits coding only in practice", () => {
		assert.equal(isCodingToolName("coding_question"), true);
		assert.equal(isCodingToolName("coding_problem"), true);
		assert.equal(isCodingToolName("problem"), false);
		assert.equal(isPracticePoseForSession("coding_question", "practice"), true);
		assert.equal(isPracticePoseForSession("coding_problem", "practice"), true);
		assert.equal(isPracticePoseForSession("coding_question", "teach"), false);
		assert.equal(isPracticePoseForSession("problem", "teach"), true, "native poses are practice poses in any session fold");
		assert.ok((QUESTION_TOOLS as readonly string[]).includes("coding_question"));
	});

	it("activeProblemOf recognizes a practice coding pose but never a teach coding question", () => {
		const practice = posePair("cp1", "coding_question", practiceCodingArgs);
		assert.equal(activeProblemOf(practice)?.toolCallId, "cp1", "shape fallback recognizes the practice pose");
		assert.equal(activeProblemOf(practice, false, "practice")?.toolCallId, "cp1");
		assert.equal(activeProblemOf(practice, false, "teach"), null, "kind=teach never treats coding as a practice pose");
		const teach = posePair("tq1", "coding_question", teachCodingArgs);
		assert.equal(activeProblemOf(teach), null, "teach-shaped coding_question is not an active problem");
		assert.equal(activeProblemOf(teach, false, "teach"), null);
	});

	it("conclude reveals the CODING pose's own solution, not the previous problem's", () => {
		const messages = [
			...posePair("p1", "problem", { statement: "First", mode: "recall", modelSolution: "FIRST SOLUTION" }),
			...concludePair("c1"),
			...posePair("cp2", "coding_question", practiceCodingArgs),
			...concludePair("c2", "movedOn"),
		];
		assert.equal(modelSolutionForConclude(messages, "c2"), "CODE SOLUTION");
		assert.equal(modelSolutionForConclude(messages, "c1"), "FIRST SOLUTION");
		const view = projectView(messages);
		const conclude = view.flatMap((m) => m.parts).find((p) => p.toolCallId === "c2")!;
		assert.equal(conclude.reveal, "CODE SOLUTION", "the view join carries the coding pose's commitment");
	});

	it("needsContinuation: a coding pose ack (even in a mixed batch) owes no phantom turn", () => {
		assert.equal(needsContinuation(posePair("cp1", "coding_question", practiceCodingArgs)), false);
		const mixed = [
			assistant("a_mix", [
				{ id: "r1", name: "read", arguments: {} },
				{ id: "cp9", name: "coding_question", arguments: practiceCodingArgs },
			]),
			result("r1", "read", { ok: true }),
			result("cp9", "coding_question"),
		];
		assert.equal(needsContinuation(mixed), false, "mixed batch ending on the coding pose ack stops cleanly");
	});

	it("pendingQuestionOf mounts the TEACH coding dock natively and ignores the practice pose", () => {
		const teachPose = [assistant("a_tq", [{ id: "tq1", name: "coding_question", arguments: teachCodingArgs }])];
		const pending = pendingQuestionOf(teachPose);
		assert.equal(pending?.tool, "coding_question");
		assert.equal(pending?.toolCallId, "tq1");
		const practicePose = posePair("cp1", "coding_question", practiceCodingArgs);
		assert.equal(pendingQuestionOf(practicePose), null, "practice-shaped coding is the practice dock's, not a teach question");
	});

	it("the view never flips a teach coding placeholder to output-available (no modelSolution leak)", () => {
		const messages = posePair("tq1", "coding_question", teachCodingArgs);
		const part = projectView(messages).flatMap((m) => m.parts).find((p) => p.type === "tool-coding_question")!;
		assert.equal(part.state, "input-available", "placeholder ack ignored; the dock owns the dangling call");
		assert.equal(part.output, undefined);
	});

	it("evidence + markdown include practice_check/practice_match/coding practice poses", () => {
		const messages: LhMessage[] = [
			...posePair("p1", "problem", { statement: "Plain problem", mode: "recall", modelSolution: "PLAIN" }),
			...concludePair("c1"),
			...posePair("pc1", "practice_check", { statement: "Pick one", mode: "recall", modelSolution: "CHECK", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }], correctAnswer: "a" }),
			...concludePair("c2"),
			...posePair("pm1", "practice_match", { statement: "Match them", mode: "discrimination", modelSolution: "MATCH", categories: [{ id: "x", label: "X" }], items: [{ id: "i", prompt: "P" }], correctMapping: { i: "x" } }),
			...concludePair("c3"),
			...posePair("cp1", "coding_question", practiceCodingArgs),
			...concludePair("c4", "movedOn"),
		];
		const evidence = projectSessionEvidence({ id: "chat1", kind: "practice", messages } as never);
		const problems = evidence!.events.filter((e) => e.kind === "problem");
		assert.deepEqual(problems.map((e) => e.text), ["Plain problem", "Pick one", "Match them", "Write double(x)"]);
		const outcomes = evidence!.events.filter((e) => e.kind === "outcome");
		assert.equal(outcomes.at(-1)?.revealText, "CODE SOLUTION");

		const md = sessionMarkdown(messages);
		assert.match(md, /Code problem/);
		assert.match(md, /Write double\(x\)/);
		assert.match(md, /Pick one/);
		assert.match(md, /Match them/);
		assert.match(md, /CODE SOLUTION/, "conclude reveals the coding pose's top-level modelSolution");
	});
});
