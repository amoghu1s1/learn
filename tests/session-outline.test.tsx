import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { extractSessionHeadings, extractSessionQuestions, SessionOutlineChip } from "../components/session-outline";
import type { LhViewMessage } from "../src/core";

describe("extractSessionQuestions", () => {
	it("indexes Practice pose cards with conclude badges, drops voided poses, and preserves Teach cards", () => {
		const messages = [
			{
				id: "m1",
				role: "assistant",
				parts: [
					{
						type: "tool-quiz",
						toolCallId: "q1",
						state: "output-available",
						output: { kind: "quiz", questionText: "What is 2+2?", correct: true },
					},
					{
						type: "tool-practice_check",
						toolCallId: "pc1",
						state: "output-available",
						input: { topic: "Mod arithmetic", statement: "Check $4 \\equiv 0 \\pmod 2$" },
					},
					{
						type: "tool-conclude",
						toolCallId: "c1",
						state: "output-available",
						input: { outcome: "solved" },
					},
					{
						type: "tool-problem",
						toolCallId: "p_void",
						state: "output-available",
						input: { statement: "Bad question to void" },
					},
					{
						type: "tool-conclude",
						toolCallId: "c_void",
						state: "output-available",
						input: { outcome: "voided" },
					},
					{
						type: "tool-practice_match",
						toolCallId: "pm1",
						state: "input-available",
						input: { statement: "Match categories" },
					},
				],
			},
		] as unknown as LhViewMessage[];

		const items = extractSessionQuestions(messages);
		assert.deepEqual(
			items.map((it) => ({ cardId: it.cardId, kindLabel: it.kindLabel, badge: it.badge, excerpt: it.excerpt })),
			[
				{ cardId: "q1", kindLabel: "Check", badge: "correct", excerpt: "What is 2+2?" },
				{ cardId: "pc1", kindLabel: "Check #1", badge: "solved", excerpt: "Mod arithmetic" },
				{ cardId: "pm1", kindLabel: "Match #2", badge: undefined, excerpt: "Match categories" },
			],
		);
	});

	it("indexes practice coding poses, pops the stack on ANY conclude, and never re-badges the previous pose", () => {
		const messages = [
			{
				id: "m3",
				role: "assistant",
				parts: [
					{ type: "tool-coding_question", toolCallId: "code1", state: "input-available", input: { statement: "Write double(x)", mode: "composition" } },
					{ type: "tool-conclude", toolCallId: "cc1", state: "output-available", input: { outcome: "solved" } },
					{ type: "tool-coding_problem", toolCallId: "code2", state: "input-available", input: { topic: "Sorting", statement: "Sort it" } },
					{ type: "tool-conclude", toolCallId: "cc2", state: "output-available", input: { outcome: "surrendered" } },
					{ type: "tool-problem", toolCallId: "p_after", state: "input-available", input: { topic: "Rings" } },
					{ type: "tool-conclude", toolCallId: "cc3", state: "output-available", input: { outcome: "movedOn" } },
				],
			},
		] as unknown as LhViewMessage[];

		const items = extractSessionQuestions(messages);
		assert.deepEqual(
			items.map((it) => ({ cardId: it.cardId, kindLabel: it.kindLabel, badge: it.badge })),
			[
				{ cardId: "code1", kindLabel: "Code #1", badge: "solved" },
				{ cardId: "code2", kindLabel: "Code #2", badge: "surrendered" },
				{ cardId: "p_after", kindLabel: "Problem #3", badge: "moved on" },
			],
			"each conclude badges its own pose; the stack pops every time",
		);
	});

	it("indexes an answered Teach coding_question card from its question text", () => {
		const messages = [
			{
				id: "m4",
				role: "assistant",
				parts: [
					{
						type: "tool-coding_question",
						toolCallId: "teach1",
						state: "output-available",
						input: { type: "check", nodeId: "n1", question: "Write a loop", payload: { language: "python", modelSolution: "secret" } },
						output: { answer: "for i in x: pass" },
					},
				],
			},
		] as unknown as LhViewMessage[];
		const items = extractSessionQuestions(messages);
		assert.deepEqual(
			items.map((it) => ({ cardId: it.cardId, kindLabel: it.kindLabel, excerpt: it.excerpt })),
			[{ cardId: "teach1", kindLabel: "Code", excerpt: "Write a loop" }],
		);
	});

	it("maps Practice conclude outcomes to readable outline badges", () => {
		const messages = [
			{
				id: "m2",
				role: "assistant",
				parts: [
					{ type: "tool-problem", toolCallId: "p1", state: "output-available", input: { topic: "Cosets" } },
					{ type: "tool-conclude", toolCallId: "c1", state: "output-available", input: { outcome: "solvedWithHints" } },
					{ type: "tool-practice_check", toolCallId: "pc2", state: "output-available", input: { topic: "Sylow" } },
					{ type: "tool-conclude", toolCallId: "c2", state: "output-available", input: { outcome: "movedOn" } },
					{ type: "tool-problem", toolCallId: "pcode1", state: "output-available", input: { topic: "GCD" } },
					{ type: "tool-conclude", toolCallId: "c3", state: "output-available", input: { outcome: "surrendered" } },
				],
			},
		] as unknown as LhViewMessage[];

		const items = extractSessionQuestions(messages);
		assert.deepEqual(
			items.map((it) => ({ cardId: it.cardId, badge: it.badge })),
			[
				{ cardId: "p1", badge: "hints" },
				{ cardId: "pc2", badge: "moved on" },
				{ cardId: "pcode1", badge: "surrendered" },
			],
		);
	});
});

describe("extractSessionHeadings", () => {
	it("reads markdown headings per native message, ignoring fenced code", () => {
		const messages = [
			{
				id: "group1",
				role: "assistant",
				parts: [
					{ type: "text", id: "m1-t0", text: "## Alpha **start**\nbody\n```\n# Not a heading\n```\n### Beta `code`\n##### Too deep" },
					{ type: "text", id: "m1-t1", text: "# Gamma" },
					{ type: "text", id: "m2-t0", text: "no headings here" },
				],
			},
			{ id: "u1", role: "user", parts: [{ type: "text", text: "# Learner words" }] },
		] as unknown as LhViewMessage[];

		assert.deepEqual(extractSessionHeadings(messages), [
			{ id: "m1#h0", level: 2, text: "Alpha start", messageId: "m1", indexInMessage: 0 },
			{ id: "m1#h1", level: 3, text: "Beta code", messageId: "m1", indexInMessage: 1 },
			{ id: "m1#h2", level: 1, text: "Gamma", messageId: "m1", indexInMessage: 2 },
		]);
	});
});

describe("SessionOutlineChip", () => {
	it("renders the closed Outline trigger with no popover", () => {
		const html = renderToStaticMarkup(
			<SessionOutlineChip
				messages={[]}
				planTree={null}
				planJumpTargets={new Map()}
				onJumpMessage={() => {}}
				onJumpHeading={() => {}}
				onJumpCard={() => {}}
			/>,
		);
		assert.match(html, /data-testid="session-outline-chip"/);
		assert.match(html, /Outline/);
		assert.doesNotMatch(html, /session-outline-popover/);
	});
});
