import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	createFauxCore,
	fauxAssistantMessage,
	fauxToolCall,
	type AssistantMessage,
	type FauxResponseStep,
	type TranscriptContext,
} from "@earendil-works/pi-ai";
import type { PiEngine } from "../src/agent/models.ts";
import { createPracticeGate, problemTool } from "../src/agent/tools/practice.ts";
import { verifyPracticeProblem } from "../src/agent/subagents/practice-verifier.ts";
import {
	gradePracticeCheck,
	gradePracticeMatch,
	normalizeOptions,
	practiceCheckInputProblems,
	practiceMatchInputProblems,
	repairPracticeCheckDisplay,
} from "../src/core/index.ts";

function scripted(steps: FauxResponseStep[]): PiEngine {
	const faux = createFauxCore({});
	faux.setResponses(
		steps.map((step) => async (ctx: TranscriptContext): Promise<AssistantMessage> =>
			typeof step === "function" ? await step(ctx, undefined, undefined as never, undefined as never) : step,
		),
	);
	return { model: faux.getModel(), streamFn: faux.streamSimple };
}

describe("Practice v2 multi-format grading, validation, and verifier", () => {
	it("grades practice_check single & multi-select accurately", () => {
		const input = {
			options: [{ label: "Prime" }, { label: "Even", value: "even" }, { label: "Odd" }],
			correctAnswer: ["Prime", "even"],
		};
		assert.equal(gradePracticeCheck(input, ["Prime", "even"]).correct, true);
		const partial = gradePracticeCheck(input, ["Prime"]);
		assert.equal(partial.correct, false);
		assert.deepEqual(partial.missedValues, ["even"]);

		const extra = gradePracticeCheck(input, ["Prime", "even", "Odd"]);
		assert.equal(extra.correct, false);
		assert.deepEqual(extra.extraValues, ["Odd"]);
	});

	it("grades practice_match and validates mapping integrity", () => {
		const matchInput = {
			statement: "Classify each property.",
			mode: "discrimination" as const,
			categories: [
				{ id: "c1", label: "Group axiom" },
				{ id: "c2", label: "Ring axiom" },
			],
			items: [
				{ id: "i1", prompt: "Identity exists" },
				{ id: "i2", prompt: "Distributivity" },
			],
			modelSolution: "Identity is group; distributivity links both operations.",
			correctMapping: { i1: "c1", i2: "c2" },
		};
		assert.deepEqual(practiceMatchInputProblems(matchInput), []);
		assert.equal(gradePracticeMatch(matchInput, { i1: "c1", i2: "c2" }).correct, true);
		const partial = gradePracticeMatch(matchInput, { i1: "c1", i2: "c1" });
		assert.equal(partial.correct, false);
		assert.deepEqual(partial.perItem, { i1: true, i2: false });
		assert.deepEqual(partial.score, { right: 1, total: 2 });

		assert.ok(practiceCheckInputProblems({ statement: "", modelSolution: "S", options: [], correctAnswer: "x" }).length > 0);
	});

	it("verifyPracticeProblem flags mismatch and PracticeGate caps retries at 1 per turn", async () => {
		let verifyCount = 0;
		const gate = createPracticeGate({
			chatId: "x",
			chatStore: { getChat: () => ({ messages: [], kind: "practice" }) },
			verifyProblem: async () => {
				verifyCount++;
				return { ok: false, issue: "Committed answer contradicts statement." };
			},
		});
		const tool = problemTool(gate);
		const first = await tool.execute("c1", { statement: "2+2=?", mode: "recall", modelSolution: "5" } as never);
		assert.equal(first.isError, true);
		assert.match((first.content[0] as { text: string }).text, /verification flagged an issue/i);

		// Second pose in the same turn bypasses verification due to 1-retry cap
		const second = await tool.execute("c2", { statement: "2+2=?", mode: "recall", modelSolution: "4" } as never);
		assert.equal(second.isError, undefined);
		assert.equal(verifyCount, 1);

		// Direct unit test of verifyPracticeProblem with faux engine
		const fauxVerifier = scripted([
			() => fauxAssistantMessage([fauxToolCall("submit_verification", { ok: false, issue: "Sign error" }, { id: "v1" })], { stopReason: "toolUse" }),
		]);
		const res = await verifyPracticeProblem(fauxVerifier, {
			toolName: "problem",
			statement: "Solve x+1=0",
			modelSolution: "x=1",
		});
		assert.deepEqual(res, { ok: false, issue: "Sign error" });
	});

	it("preserves grading when math repair modifies a practice_check option label without explicit value", () => {
		const repaired = repairPracticeCheckDisplay({
			statement: "Which equals one half?",
			mode: "recall",
			options: [{ label: "$\\\\frac{1}{2}$" }, { label: "$\\\\frac{1}{3}$" }],
			correctAnswer: "$\\\\frac{1}{2}$",
			modelSolution: "Half is $\\\\frac{1}{2}$.",
		});
		assert.equal(repaired.options[0]!.label, "$\\frac{1}{2}$");
		const normalized = normalizeOptions(repaired.options);
		const grade = gradePracticeCheck(repaired, [normalized[0]!.value]);
		assert.equal(grade.correct, true);
	});
});
