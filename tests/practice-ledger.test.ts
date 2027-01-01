import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { foldPracticeLedger, formatPracticeLedgerForPrompt } from "../src/core/practice-ledger.ts";
import { newCompactionMarker } from "../src/core/compaction.ts";
import {
	newGraphContextMessage,
	newMessageId,
	type LhMarkerMessage,
	type LhMessage,
} from "../src/core/native-messages.ts";

function thinkingMarker(
	problemCallId: string,
	text: string,
	action: "submit" | "ask" | "hint" | "show-solution" | "step-down" | "flag-bad" = "submit",
): LhMarkerMessage {
	return {
		id: newMessageId(),
		role: "custom",
		customType: "practice-thinking",
		content: text,
		display: true,
		details: { problemCallId, action },
		timestamp: Date.now(),
	};
}

function structuredSubmitMarker(problemCallId: string): LhMarkerMessage {
	return {
		id: newMessageId(),
		role: "custom",
		customType: "practice-structured-submit",
		content: "Matched 1/1",
		display: true,
		details: { problemCallId, format: "match", payload: {}, passed: true },
		timestamp: Date.now(),
	};
}

function poseCall(id: string, name: string, args: Record<string, unknown>, ok = true): LhMessage[] {
	return [
		{
			id: newMessageId(),
			role: "assistant",
			api: "faux",
			provider: "faux",
			model: "faux",
			usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
			stopReason: "toolUse",
			timestamp: 1,
			content: [{ type: "toolCall", id, name, arguments: args as never }],
		},
		{
			id: newMessageId(),
			role: "toolResult",
			toolCallId: id,
			toolName: name,
			content: [{ type: "text", text: "ok" }],
			isError: !ok,
			timestamp: 2,
		},
	];
}

function concludeCall(id: string, args: Record<string, unknown>): LhMessage[] {
	return [
		{
			id: newMessageId(),
			role: "assistant",
			api: "faux",
			provider: "faux",
			model: "faux",
			usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
			stopReason: "toolUse",
			timestamp: 3,
			content: [{ type: "toolCall", id, name: "conclude", arguments: args as never }],
		},
		{
			id: newMessageId(),
			role: "toolResult",
			toolCallId: id,
			toolName: "conclude",
			content: [{ type: "text", text: "Concluded." }],
			isError: false,
			timestamp: 4,
		},
	];
}

describe("foldPracticeLedger & formatPracticeLedgerForPrompt", () => {
	it("tracks targets, modes, retest queue add/clear, voided exclusion, and survives compaction", () => {
		const seed = newGraphContextMessage(
			[
				{ id: "t1", name: "Group order", statement: "Orders divide |G|" },
				{ id: "t2", name: "Cosets", statement: "Cosets partition G" },
			],
			[],
		);

		const messages: LhMessage[] = [
			seed,
			...poseCall("p1", "problem", { statement: "First problem on t1", mode: "recall", target: ["t1"], modelSolution: "S" }),
			thinkingMarker("p1", "hint pls", "hint"),
			thinkingMarker("p1", "my try", "submit"),
			...concludeCall("c1", { outcome: "surrendered", verdict: "Missed.", rung: "R3", missClass: "cue", retest: true }),
			newCompactionMarker("Compacted", { firstKeptMessageId: seed.id, tokensBefore: 1000, at: new Date(1000).toISOString() }),
			...poseCall("p2", "practice_check", { statement: "Bad question", mode: "discrimination", target: ["t2"], modelSolution: "S", options: [{ label: "A" }, { label: "B" }], correctAnswer: "A" }),
			thinkingMarker("p2", "", "flag-bad"),
			...concludeCall("c2", { outcome: "voided", verdict: "Malformed.", rung: null, missClass: null, retest: false }),
			...poseCall("p3", "practice_match", { statement: "Retest t1", mode: "discrimination", target: ["t1"], modelSolution: "S", categories: [{ id: "c", label: "C" }, { id: "d", label: "D" }], items: [{ id: "i", prompt: "P" }], correctMapping: { i: "c" } }),
			structuredSubmitMarker("p3"),
			...concludeCall("c3", { outcome: "solved", verdict: "Clean.", rung: null, missClass: null, retest: false }),
			...poseCall("p4", "problem", { statement: "Coset proof", mode: "composition", target: ["t2"], modelSolution: "S" }),
			thinkingMarker("p4", "attempt 1", "submit"),
			thinkingMarker("p4", "", "hint"),
			thinkingMarker("p4", "attempt 2", "submit"),
		];

		const ledger = foldPracticeLedger(messages);
		assert.equal(ledger.problemsAttempted, 2);
		assert.equal(ledger.problemsSolved, 1);
		assert.equal(ledger.problemsRevealed, 1);
		assert.equal(ledger.problemsVoided, 1);
		assert.equal(ledger.retestQueue.length, 0);

		const t1 = ledger.targets.find((t) => t.id === "t1")!;
		assert.equal(t1.status, "solid");
		assert.deepEqual(t1.modesTested, ["recall", "discrimination"]);
		assert.equal(t1.needsRetest, false);
		assert.equal(t1.highestRung, 3);

		const t2 = ledger.targets.find((t) => t.id === "t2")!;
		assert.equal(t2.status, "untested");
		assert.equal(t2.attempts, 0);

		assert.deepEqual(ledger.activeProblem, {
			toolCallId: "p4",
			toolName: "problem",
			attempts: 2,
			hints: 1,
		});

		const formatted = formatPracticeLedgerForPrompt(ledger, {
			coaching: "balanced",
			depth: "deep",
			presentation: "theory",
			verifySolutions: true,
		});
		assert.match(formatted, /Coaching = BALANCED/);
		assert.match(formatted, /2\+ attempts\/hints on this active problem/);
		assert.match(formatted, /Depth = DEEP MULTI-STEP/);
		assert.match(formatted, /Style = THEORY/);
		assert.match(formatted, /\[t1\] Group order: solid/);
	});

	it("clears untagged retests per matching topic without wiping unrelated untagged items, and ask skips attempts/hints", () => {
		const messages: LhMessage[] = [
			...poseCall("p_a", "problem", { statement: "Cosets Q1", topic: "Cosets", mode: "recall", modelSolution: "S" }),
			...concludeCall("c_a", { outcome: "surrendered", verdict: "Missed", rung: "R2", missClass: "cue", retest: true }),
			...poseCall("p_b", "problem", { statement: "Rings Q1", topic: "Rings", mode: "recall", modelSolution: "S" }),
			...concludeCall("c_b", { outcome: "surrendered", verdict: "Missed", rung: "R2", missClass: "cue", retest: true }),
			...poseCall("p_a2", "practice_check", { statement: "Cosets retest", topic: "cosets", mode: "recall", modelSolution: "S", options: [{ label: "A" }, { label: "B" }], correctAnswer: "A" }),
			...concludeCall("c_a2", { outcome: "solved", verdict: "Clean", rung: null, missClass: null, retest: false }),
			...poseCall("p_b2", "problem", { statement: "Rings follow-up", topic: "Rings", mode: "recall", modelSolution: "S" }),
			thinkingMarker("p_b2", "What notation is used for the ideal?", "ask"),
		];
		const ledger = foldPracticeLedger(messages);
		assert.deepEqual(ledger.retestQueue.map((r) => [r.topic, r.statement]), [["Rings", "Rings Q1"]]);
		assert.equal(ledger.activeProblem?.attempts, 0);
		assert.equal(ledger.activeProblem?.hints, 0);
	});

	it("clears multi-target retestQueue entries once all targets are solved across separate retests", () => {
		const messages: LhMessage[] = [
			...poseCall("p1", "problem", { statement: "Combined Q", target: ["t1", "t2"], mode: "composition", modelSolution: "S" }),
			...concludeCall("c1", { outcome: "surrendered", verdict: "Missed", rung: "R2", missClass: "cue", retest: true }),
			...poseCall("p2", "problem", { statement: "Retest t1", target: ["t1"], mode: "recall", modelSolution: "S" }),
			...concludeCall("c2", { outcome: "solved", verdict: "Clean", rung: null, missClass: null, retest: false }),
		];
		const midLedger = foldPracticeLedger(messages);
		assert.equal(midLedger.retestQueue.length, 1);
		assert.deepEqual(midLedger.retestQueue[0]!.targets, ["t2"]);

		messages.push(
			...poseCall("p3", "problem", { statement: "Retest t2", target: ["t2"], mode: "recall", modelSolution: "S" }),
			...concludeCall("c3", { outcome: "solved", verdict: "Clean", rung: null, missClass: null, retest: false }),
		);
		const finalLedger = foldPracticeLedger(messages);
		assert.equal(finalLedger.retestQueue.length, 0);
	});

	it("tracks per-topic mastery rows in free-form sessions without graph targets", () => {
		const messages: LhMessage[] = [
			...poseCall("p1", "problem", { statement: "Q1", topic: "Errors and approximations (Unit IV)", mode: "composition", modelSolution: "S" }),
			...concludeCall("c1", { outcome: "surrendered", verdict: "Missed", rung: "R3", missClass: "cue", retest: true }),
			...poseCall("p2", "practice_check", { statement: "Q2", topic: "Quadratic forms", mode: "recall", modelSolution: "S", options: [{ label: "A" }, { label: "B" }], correctAnswer: "A" }),
			...concludeCall("c2", { outcome: "solved", verdict: "Clean", rung: null, missClass: null, retest: false }),
			...poseCall("p3", "problem", { statement: "Q3", topic: "errors and approximations (unit iv)", mode: "recall", modelSolution: "S" }),
			...concludeCall("c3", { outcome: "solved", verdict: "Clean", rung: null, missClass: null, retest: false }),
		];
		const ledger = foldPracticeLedger(messages);
		assert.equal(ledger.targets.length, 0);
		assert.equal(ledger.topics.length, 2);
		const errTopic = ledger.topics[0]!;
		assert.equal(errTopic.name, "Errors and approximations (Unit IV)");
		assert.equal(errTopic.status, "solid");
		assert.equal(errTopic.attempts, 2);
		assert.deepEqual(errTopic.modesTested, ["composition", "recall"]);
		assert.equal(errTopic.needsRetest, false);
		const quadTopic = ledger.topics[1]!;
		assert.equal(quadTopic.name, "Quadratic forms");
		assert.equal(quadTopic.status, "solid");
		const formatted = formatPracticeLedgerForPrompt(ledger);
		assert.match(formatted, /Topics status:/);
		assert.match(formatted, /Errors and approximations \(Unit IV\): solid/);
	});

	it("folds coding_problem and coding_question poses into solid topics/targets", () => {
		const messages: LhMessage[] = [
			...poseCall("cp1", "coding_problem", { statement: "Sort it", topic: "Sorting", mode: "composition", modelSolution: "S", payload: { language: "python" } }),
			...concludeCall("cc1", { outcome: "solved", verdict: "Clean", rung: null, missClass: null, retest: false }),
			...poseCall("cq1", "coding_question", { statement: "Reverse it", topic: "Strings", mode: "composition", modelSolution: "S", payload: { language: "python" } }),
			...concludeCall("cc2", { outcome: "solved", verdict: "Clean", rung: null, missClass: null, retest: false }),
			...poseCall("cq2", "coding_question", { statement: "Write loop", target: ["t_code"], mode: "composition", modelSolution: "S", payload: { language: "python" } }),
			...concludeCall("cc3", { outcome: "solved", verdict: "Clean", rung: "R1", missClass: null, retest: false }),
		];
		const ledger = foldPracticeLedger(messages);
		assert.equal(ledger.problemsAttempted, 3);
		const sorting = ledger.topics.find((t) => t.name === "Sorting")!;
		assert.equal(sorting.status, "solid");
		assert.equal(sorting.attempts, 1);
		assert.equal(ledger.topics.find((t) => t.name === "Strings")?.status, "solid");
		const coded = ledger.targets.find((t) => t.id === "t_code")!;
		assert.equal(coded.status, "solid");
		assert.equal(coded.attempts, 1);
		assert.deepEqual(ledger.rungDistribution, { R0: 2, R1: 1 });
	});

	it("dedupes retest queue by (topic, sorted targets), keeps targetNames in step on partial clear, and tracks topic+target together", () => {
		const messages: LhMessage[] = [
			newGraphContextMessage([{ id: "t1", name: "Group order", statement: "s" }, { id: "t2", name: "Cosets", statement: "s" }], []),
			// Two shaky solves, same topic+targets, both retest:true.
			...poseCall("p1", "problem", { statement: "First shaky", topic: "Mixed", target: ["t1", "t2"], mode: "composition", modelSolution: "S" }),
			...concludeCall("c1", { outcome: "solvedWithHints", verdict: "Shaky", rung: "R2", missClass: "cue", retest: true }),
			...poseCall("p2", "coding_question", { statement: "Second shaky", topic: "mixed", target: ["t2", "t1"], mode: "recall", modelSolution: "S", payload: { language: "python" } }),
			...concludeCall("c2", { outcome: "solvedWithHints", verdict: "Shaky again", rung: "R3", missClass: "cue", retest: true }),
		];
		const ledger = foldPracticeLedger(messages);
		assert.equal(ledger.retestQueue.length, 1, "same (topic, target-set) updates the open retest instead of duplicating");
		assert.equal(ledger.retestQueue[0]!.problemCallId, "p2", "the entry is updated to the latest problem");
		assert.equal(ledger.retestQueue[0]!.statement, "Second shaky");
		assert.deepEqual([...ledger.retestQueue[0]!.targets].sort(), ["t1", "t2"]);
		// Topic state tracked alongside targets (no split-brain).
		const topic = ledger.topics.find((t) => t.name.toLowerCase() === "mixed")!;
		assert.ok(topic, "topic row exists even though targets were present");
		assert.equal(topic.attempts, 2);
		assert.equal(ledger.targets.find((t) => t.id === "t1")!.attempts, 2);

		// Partial clear: solving t1 alone shrinks targets AND targetNames.
		messages.push(
			...poseCall("p3", "problem", { statement: "Retest t1", target: ["t1"], mode: "recall", modelSolution: "S" }),
			...concludeCall("c3", { outcome: "solved", verdict: "Clean", rung: null, missClass: null, retest: false }),
		);
		const after = foldPracticeLedger(messages);
		assert.equal(after.retestQueue.length, 1);
		assert.deepEqual(after.retestQueue[0]!.targets, ["t2"]);
		assert.deepEqual(after.retestQueue[0]!.targetNames, ["Cosets"], "targetNames move with targets on partial clear");
	});

	it("tallies per-conclude rungDistribution: R0 clean solves, R1 and R2 on same topic both kept", () => {
		const seq: Array<[string, string, Record<string, unknown>]> = [
			["p1", "Errors", { outcome: "solved", rung: "R1" }],
			["p2", "Errors", { outcome: "solvedWithHints", rung: "R2" }],
			["p3", "Quadratics", { outcome: "solved", rung: null }],
			["p4", "Quadratics", { outcome: "solved", rung: null }],
			["p5", "Rings", { outcome: "solved", rung: null }],
		];
		const messages: LhMessage[] = seq.flatMap(([pid, topic, concl], i) => [
			...poseCall(pid, i === 4 ? "coding_question" : "problem", { statement: `Q${i}`, topic, mode: "recall", modelSolution: "S" }),
			...concludeCall(`c${i}`, { verdict: "v", missClass: null, retest: false, ...concl }),
		]);
		const ledger = foldPracticeLedger(messages);
		assert.equal(ledger.problemsAttempted, 5);
		assert.deepEqual(ledger.rungDistribution, { R0: 3, R1: 1, R2: 1 });
		assert.equal(Object.values(ledger.rungDistribution).reduce((a, b) => a + b, 0), 5);
		// Same-topic attempts: Errors took R1 then R2, ends shaky (not erased).
		const errors = ledger.topics.find((t) => t.name === "Errors")!;
		assert.equal(errors.attempts, 2);
		assert.equal(errors.highestRung, 2);
		assert.equal(errors.status, "shaky");
		assert.equal(ledger.topics.filter((t) => t.status === "solid").length, 2);

		// Single clean solve yields exactly R0: 1.
		const single = foldPracticeLedger([
			...poseCall("ps", "problem", { statement: "Only", topic: "Solo", mode: "recall", modelSolution: "S" }),
			...concludeCall("cs", { outcome: "solved", verdict: "Clean", rung: null, missClass: null, retest: false }),
		]);
		assert.deepEqual(single.rungDistribution, { R0: 1 });
	});
});
