import assert from "node:assert/strict";
import { access, mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { Compile } from "typebox/compile";
import { PATHS } from "../config.ts";
import {
	CODING_DATA_DIRECTORY,
	CODING_PROBLEM_TOOL_NAME,
	CODING_QUESTION_TOOL_NAME,
	PROBLEM_TYPE_ID,
	QUESTION_TYPE_ID,
	codingQuestionToolParameters,
	codingProblemToolParameters,
	codingQuestionsServer,
	createCodingQuestionTool,
	definition,
	gradeCodingAnswer,
	instructions,
	isReady,
	isSafeQuestionId,
	normalizeLineEndings,
	practiceInstructions,
	problemDefinition,
	processCodingSubmission,
	readTestResult,
	readTests,
	recordedTestResult,
	runTests,
	type CodingTestResult,
	type CodingTests,
} from "../src/features/coding-questions/index.ts";

const questionPayload = Compile(definition.questionSchema);
const problemPayload = Compile(problemDefinition.problemSchema);
const answerSchema = Compile(definition.answerSchema);
const questionToolParams = Compile(codingQuestionToolParameters);
const problemToolParams = Compile(codingProblemToolParameters);

const sampleTests: CodingTests = {
	program: process.execPath,
	args: ["-"],
	code: "process.exit(0);",
};
const modelSolution = "```js\nfunction answer() { return 42; }\n```\n\nReturn 42.";

async function tempFixture(t: TestContext) {
	const root = await mkdtemp(path.join(os.tmpdir(), "coding-inline-test-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	return { dataDirectory: path.join(root, "coding-questions"), questionId: "q-inline-1" };
}

test("contract exports and role-scoped instructions match the inline specification", () => {
	assert.equal(QUESTION_TYPE_ID, "code");
	assert.equal(PROBLEM_TYPE_ID, "code");
	assert.equal(CODING_QUESTION_TOOL_NAME, "coding_question");
	assert.equal(CODING_PROBLEM_TOOL_NAME, "coding_question");
	assert.equal(CODING_PROBLEM_TOOL_NAME, CODING_QUESTION_TOOL_NAME);
	assert.equal(definition.teach.toolName, "coding_question");
	assert.equal(problemDefinition.tool.toolName, "coding_question");
	assert.match(practiceInstructions, /use coding_question\./);
	assert.doesNotMatch(practiceInstructions, /coding_problem/);
	assert.deepEqual(
		Object.keys(codingQuestionsServer.teacherTools?.({ nodeExists: () => true }) ?? {}),
		["coding_question"],
	);
	assert.equal(definition.showThinking, true);
	assert.match(instructions, /answer\.txt/);
	assert.match(instructions, /modelSolution/);
	assert.match(practiceInstructions, /repeated submissions/);
	assert.match(practiceInstructions, /Only the existing conclude tool/);
	assert.equal(CODING_DATA_DIRECTORY, path.join(PATHS.data, "coding-questions"));
});

test("contract schemas validate coding question and problem payloads and tool parameters", () => {
	assert.equal(questionPayload.Check({ language: "javascript", tests: sampleTests, modelSolution }), true);
	assert.equal(questionPayload.Check({ language: "unknown-lang", starterCode: "", tests: sampleTests, modelSolution }), true);
	assert.equal(questionPayload.Check({ language: " ", tests: sampleTests, modelSolution }), false);
	assert.equal(questionPayload.Check({ language: "js", tests: sampleTests, modelSolution: "   " }), false);
	assert.equal(questionPayload.Check({ language: "js", tests: { program: "node", args: [1], code: "x" }, modelSolution }), false);
	assert.equal(questionPayload.Check({ language: "js", tests: sampleTests, modelSolution, extra: true }), false);

	assert.equal(problemPayload.Check({ language: "python", tests: sampleTests }), true);
	assert.equal(problemPayload.Check({ language: "python", starterCode: "pass", tests: sampleTests }), true);
	assert.equal(problemPayload.Check({ language: "python", tests: sampleTests, modelSolution }), false);
	assert.equal(problemPayload.Check({ language: "python" }), false);

	assert.equal(
		questionToolParams.Check({
			type: "check",
			nodeId: "n1",
			question: "Write a function returning 42.",
			payload: { language: "javascript", tests: sampleTests, modelSolution },
		}),
		true,
	);
	assert.equal(
		questionToolParams.Check({
			type: "invalid",
			nodeId: "n1",
			question: "Q",
			payload: { language: "js", tests: sampleTests, modelSolution },
		}),
		false,
	);

	assert.equal(
		problemToolParams.Check({
			statement: "Implement double(x).",
			mode: "recall",
			modelSolution,
			payload: { language: "javascript", tests: sampleTests },
		}),
		true,
	);
	assert.equal(
		problemToolParams.Check({
			statement: "Implement double(x).",
			mode: "composition",
			target: ["n1"],
			modelSolution,
			payload: { language: "javascript", starterCode: "function double(x) {}", tests: sampleTests },
		}),
		true,
	);
});

test("readTests, isSafeQuestionId, isReady, and normalizeLineEndings enforce boundaries", () => {
	const recipe = { program: "/usr/bin/node", args: ["-"], code: "  console.log(1)\r\n" };
	assert.deepEqual(readTests({ language: "js", tests: recipe }), recipe);
	for (const bad of [
		undefined,
		null,
		[],
		{},
		{ tests: null },
		{ tests: { program: " ", args: [], code: "x" } },
		{ tests: { program: "node", args: [1], code: "x" } },
		{ tests: { program: "node", args: [], code: " \n" } },
	]) {
		assert.throws(() => readTests(bad), /unavailable|invalid/);
	}

	assert.equal(isSafeQuestionId("q-123"), true);
	for (const badId of ["", ".", "..", "../up", "a/b", "a\\b", "a\0b"]) {
		assert.equal(isSafeQuestionId(badId), false);
	}

	for (const empty of ["", " ", "\t\n\r", "\u00a0"]) {
		assert.equal(isReady(empty), false);
		assert.equal(answerSchema.Check(empty), false);
	}
	for (const code of ["0", "  return x;\n"]) {
		assert.equal(isReady(code), true);
		assert.equal(answerSchema.Check(code), true);
		assert.equal(normalizeLineEndings(code), code);
	}
	assert.equal(normalizeLineEndings("a\r\nb\rc\n"), "a\nb\nc\n");
});

test("readTestResult and recordedTestResult validate without coercion", () => {
	const passed: CodingTestResult = {
		status: "passed",
		exitCode: 0,
		stdout: " ok \n",
		stderr: "",
		stdoutTruncated: false,
		stderrTruncated: false,
	};
	assert.equal(readTestResult(passed), passed);
	assert.equal(readTestResult({ ...passed, status: "failed", exitCode: 1 })?.status, "failed");
	assert.equal(readTestResult({ ...passed, status: "error", exitCode: null, message: "missing" })?.status, "error");
	for (const invalid of [
		undefined,
		null,
		"passed",
		{},
		{ ...passed, status: "correct" },
		{ ...passed, exitCode: 1 },
		{ ...passed, status: "failed", exitCode: 0 },
		{ ...passed, status: "failed", exitCode: null },
		{ ...passed, stdout: 42 },
		{ ...passed, stderrTruncated: "no" },
		{ ...passed, message: 123 },
	]) {
		assert.equal(readTestResult(invalid), null);
	}

	assert.deepEqual(recordedTestResult({ result: passed }), passed);
	assert.equal(recordedTestResult({ error: "Runner exploded" }).status, "error");
	assert.equal(recordedTestResult({ error: "Runner exploded" }).message, "Runner exploded");
	assert.equal(recordedTestResult({ result: { bad: true } }).message, "Saved test result is unavailable.");
});

test("runTests executes a Node snippet against answer.txt, handles pass/fail/errors, and cleans up", async (t) => {
	const f = await tempFixture(t);
	const driver = [
		"const fs = require('node:fs');",
		"const code = fs.readFileSync('answer.txt', 'utf8');",
		"const fn = new Function(code + '; return double;')();",
		"if (fn(21) !== 42) { process.stderr.write('expected 42'); process.exit(1); }",
		"process.stdout.write('42 ok');",
	].join("\n");

	const passResult = await runTests({
		...f,
		answer: "function double(x) { return x * 2; }",
		tests: { program: process.execPath, args: ["-"], code: driver },
	});
	assert.deepEqual(passResult, {
		status: "passed",
		exitCode: 0,
		stdout: "42 ok",
		stderr: "",
		stdoutTruncated: false,
		stderrTruncated: false,
	});
	assert.deepEqual(await readdir(path.join(f.dataDirectory, "test-runs", f.questionId)), []);

	const failResult = await runTests({
		...f,
		answer: "function double(x) { return x + 1; }",
		tests: { program: process.execPath, args: ["-"], code: driver },
	});
	assert.deepEqual(failResult, {
		status: "failed",
		exitCode: 1,
		stdout: "",
		stderr: "expected 42",
		stdoutTruncated: false,
		stderrTruncated: false,
	});

	const missingResult = await runTests({
		...f,
		answer: "x",
		tests: { program: "nonexistent-binary-coding-inline-test", args: [], code: "x" },
	});
	assert.equal(missingResult.status, "error");
	assert.equal(missingResult.exitCode, null);
	assert.match(missingResult.message ?? "", /launch/i);

	await assert.rejects(
		runTests({ ...f, questionId: "../escape", answer: "x", tests: sampleTests }),
		/safe path segment/,
	);

	const controller = new AbortController();
	controller.abort();
	const abortDir = path.join(f.dataDirectory, "aborted");
	await assert.rejects(
		runTests({ dataDirectory: abortDir, questionId: "q1", answer: "x", tests: sampleTests, signal: controller.signal }),
		{ name: "AbortError" },
	);
	await assert.rejects(access(abortDir));
});

test("practiceTools registers a PracticeGate-gated practice-shaped coding_question pose", async () => {
	const { practiceTools, createPracticeGate } = await import("../src/agent/tools/practice.ts");
	const ctx = {
		chatId: "practice-chat",
		chatStore: { getChat: () => ({ messages: [], kind: "practice" }) },
	};
	const gate = createPracticeGate(ctx as never);
	const tools = practiceTools(ctx as never, gate);
	const coding = tools.coding_question!;
	assert.equal(coding.name, "coding_question");
	// Practice shape: host statement/mode/modelSolution + payload{language,tests}.
	const params = coding.parameters as unknown as { properties: Record<string, unknown> };
	assert.deepEqual(Object.keys(params.properties).sort(), ["mode", "modelSolution", "payload", "statement", "target", "topic"]);
	const payloadProps = (params.properties.payload as { properties: Record<string, unknown> }).properties;
	assert.deepEqual(Object.keys(payloadProps).sort(), ["language", "starterCode", "tests"], "practice payload carries no modelSolution — it is top-level");
	const pose = {
		statement: "Write double(x).",
		mode: "composition" as const,
		modelSolution: "```py\ndef double(x): return 2*x\n```",
		payload: { language: "python", tests: sampleTests },
	};
	const ok = await coding.execute("call-code-1", pose);
	assert.equal((ok as { isError?: boolean }).isError, undefined, "first coding pose admits through the gate");
	assert.equal((ok as { terminate?: boolean }).terminate, true, "the pose ack is the terminal problemResult");
	assert.equal((ok as { details?: unknown }).details, null);
	const second = await coding.execute("call-code-2", pose);
	assert.equal((second as { isError?: boolean }).isError, true, "second pose rejected while one is active");
	const concluded = await tools.conclude!.execute("call-conc", { outcome: "solved", verdict: "Clean", rung: null, missClass: null, retest: false });
	assert.equal((concluded as { isError?: boolean }).isError, undefined);
	const afterConclude = await coding.execute("call-code-3", pose);
	assert.equal((afterConclude as { isError?: boolean }).isError, true, "no new pose in the same turn after a non-voided conclude");
});

test("gradeCodingAnswer, processCodingSubmission, and createCodingQuestionTool work directly", async (t) => {
	const f = await tempFixture(t);
	const payload = {
		language: "javascript",
		modelSolution,
		tests: {
			program: process.execPath,
			args: ["-"],
			code: "const s = require('node:fs').readFileSync('answer.txt', 'utf8'); process.exit(s.trim() === '42' ? 0 : 2);",
		},
	};

	const graded = await gradeCodingAnswer({
		questionId: f.questionId,
		answer: "42",
		payload,
		dataDirectory: f.dataDirectory,
	});
	assert.equal(graded.status, "passed");

	const submitted = await processCodingSubmission({
		problemId: f.questionId,
		submission: "41",
		payload,
		dataDirectory: f.dataDirectory,
	});
	assert.equal(submitted.status, "failed");
	assert.equal(submitted.exitCode, 2);

	assert.throws(
		() => gradeCodingAnswer({ questionId: f.questionId, answer: 42, payload, dataDirectory: f.dataDirectory }),
		/strings/,
	);

	const tool = createCodingQuestionTool({ nodeExists: (id) => id === "live-node" });
	assert.equal(tool.name, "coding_question");
	const badNode = await tool.execute("call-1", {
		type: "check",
		nodeId: "missing",
		question: "Write 42",
		payload,
	});
	assert.equal((badNode as { isError?: boolean }).isError, true);

	const okPose = await tool.execute("call-2", {
		type: "check",
		nodeId: "live-node",
		question: "Write 42",
		payload,
	});
	assert.equal((okPose as { terminate?: boolean }).terminate, true);
});
