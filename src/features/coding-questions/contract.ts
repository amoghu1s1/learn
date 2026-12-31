import { Type, type Static } from "typebox";
import { practiceProblemInputSchema } from "../../core/practice-problems.ts";
import type { CodingTests } from "./test-result.ts";

export const QUESTION_TYPE_ID = "code";
export const PROBLEM_TYPE_ID = "code";
export const CODING_QUESTION_TOOL_NAME = "coding_question";
/** Canonical tool name is `coding_question` everywhere (tool, registration, UI); the practice-problem spelling aliases it 1-to-1. */
export const CODING_PROBLEM_TOOL_NAME = CODING_QUESTION_TOOL_NAME;

export const codingLanguageSchema = Type.String({
	pattern: "\\S",
	description:
		"Language name or alias, such as python, javascript, typescript, c, cpp, or sql. Any language is permitted; unknown languages use a plain-text editor.",
});

export const codingStarterCodeSchema = Type.Optional(
	Type.String({
		description: "Optional code for the learner to edit. Omit or leave empty for a code-writing answer from scratch.",
	}),
);

export const codingModelSolutionSchema = Type.String({
	pattern: "\\S",
	description:
		"Required model solution, authored with the question. Markdown with fenced solution code and an optional explanation. Preserved and shown only after submission; not executed or automatically tested.",
});

export const codingTestsSchema = Type.Object(
	{
		program: Type.String({
			pattern: "\\S",
			description: "Installed executable name on the app's PATH or an explicit executable path. No implicit shell.",
		}),
		args: Type.Array(Type.String(), {
			description: "Literal argument vector; include the program's stdin-reading option. No shell expansion is performed by the runner.",
		}),
		code: Type.String({
			pattern: "\\S",
			description:
				"Complete test/driver code supplied to the program's stdin. Read the learner submission from answer.txt in the working directory. Exit 0 for tests passed; nonzero for tests failed. Handle any compilation in this code. No runtime/package installs or downloads.",
		}),
	},
	{
		additionalProperties: false,
		description:
			"Required test process recipe. Runs automatically after a valid submission, using installed user tools; nothing is installed or bundled.",
	},
);

export const codingQuestionPayloadSchema = Type.Object(
	{
		language: codingLanguageSchema,
		starterCode: codingStarterCodeSchema,
		modelSolution: codingModelSolutionSchema,
		tests: codingTestsSchema,
	},
	{ additionalProperties: false },
);

export const codingProblemPayloadSchema = Type.Object(
	{
		language: codingLanguageSchema,
		starterCode: codingStarterCodeSchema,
		tests: codingTestsSchema,
	},
	{ additionalProperties: false },
);

export const codingAnswerSchema = Type.String({ pattern: "\\S" });

export const codingQuestionToolParameters = Type.Object(
	{
		type: Type.Union([Type.Literal("predict"), Type.Literal("check")]),
		nodeId: Type.String({ pattern: "\\S" }),
		question: Type.String({ pattern: "\\S" }),
		payload: codingQuestionPayloadSchema,
	},
	{ additionalProperties: false },
);

export const codingProblemToolParameters = Type.Object(
	{
		...practiceProblemInputSchema.properties,
		payload: codingProblemPayloadSchema,
	},
	{ additionalProperties: false },
);

export type CodingPayload = {
	language: string;
	starterCode?: string;
	tests: CodingTests;
};

export type CodingQuestionPayload = CodingPayload & { modelSolution: string };

export type CodingQuestionToolInput = Static<typeof codingQuestionToolParameters>;
export type CodingProblemToolInput = Static<typeof codingProblemToolParameters>;

const executionInstructions =
	"On submission the exact learner code is written to answer.txt in a fresh working directory, and tests.code is sent unchanged to the standard input of tests.program with tests.args. Choose arguments that read a program from stdin, such as python3 with ['-'], node with ['-'], or a shell with ['-s']; use the test code to load answer.txt, create any small driver files, compile if needed, and actually check the answer. Exit 0 only when the supplied tests pass; a nonzero exit means tests failed. Runtimes/compilers must already be installed; never install or download runtimes, compilers, or packages, or change machine configuration. Executables are resolved through the application's PATH or an explicit path. The run has a 30-second limit and captures at most 64 KiB each of stdout and stderr. Temporary files are removed afterward. Any language is permitted; highlighting depends on the bundled catalog. After submission, review the learner's exact code, separate thinking, and recorded test outcome. Tests passed/failed are observations, not proof of correctness.";

export const instructions =
	"When a teaching prediction or understanding check calls for writing or editing code, you may use coding_question. Specify the language, optionally supply starter code, and always supply tests:{program,args,code} and modelSolution. Write modelSolution as Markdown with the model code in a fenced code block and an optional explanation; author it with the question, not after seeing the learner's answer. It is preserved with the question and revealed only in the answered transcript, not executed or automatically checked. " +
	executionInstructions;

export const practiceInstructions =
	"When a practice problem calls for writing or editing code, use coding_question. Supply the host's statement, mode, optional target, and committed modelSolution, plus payload:{language,starterCode?,tests:{program,args,code}}. Write modelSolution as Markdown with fenced solution code and an optional explanation; commit it when posing, not after seeing learner submissions. Never execute the model solution. " +
	executionInstructions +
	" A practice problem accepts repeated submissions. Test results are per-submission observations, not the final assessment and not an automatic conclusion. Review the code, separate thinking and test observations, and allow revisions. Only the existing conclude tool records your final assessment and closes the problem; the host then reveals the original committed modelSolution. Do not reveal it before conclusion.";

export interface CodingQuestionDefinition {
	id: typeof QUESTION_TYPE_ID;
	label: string;
	contractVersion: 1;
	showThinking: true;
	questionSchema: typeof codingQuestionPayloadSchema;
	answerSchema: typeof codingAnswerSchema;
	teach: {
		toolName: typeof CODING_QUESTION_TOOL_NAME;
		description: string;
	};
}

export interface CodingProblemDefinition {
	id: typeof PROBLEM_TYPE_ID;
	label: string;
	contractVersion: 1;
	tool: {
		toolName: typeof CODING_PROBLEM_TOOL_NAME;
		description: string;
	};
	problemSchema: typeof codingProblemPayloadSchema;
	submissionSchema: typeof codingAnswerSchema;
}

export const definition: CodingQuestionDefinition = {
	id: QUESTION_TYPE_ID,
	label: "Coding question",
	contractVersion: 1,
	showThinking: true,
	questionSchema: codingQuestionPayloadSchema,
	answerSchema: codingAnswerSchema,
	teach: {
		toolName: CODING_QUESTION_TOOL_NAME,
		description:
			"Ask the learner to write or edit code. Supply a language, optional starter code, required tests:{program,args,code}, and a required Markdown modelSolution containing fenced solution code and an optional explanation. On submission the tests run against answer.txt using installed user tools, then you receive the full code, separate thinking, and test outcome. Tests passed/failed do not mean correct/incorrect.",
	},
};

export const problemDefinition: CodingProblemDefinition = {
	id: PROBLEM_TYPE_ID,
	label: "Coding problem",
	contractVersion: 1,
	tool: {
		toolName: CODING_PROBLEM_TOOL_NAME,
		description:
			"Pose a coding practice problem with required tests:{program,args,code}, a language, and optional starter code in payload. Commit the Markdown modelSolution in the host's common field. Each submission runs tests against answer.txt and returns observations, not a final assessment. Allow revisions and use the existing conclude tool to assess and close the problem.",
	},
	problemSchema: codingProblemPayloadSchema,
	submissionSchema: codingAnswerSchema,
};

/** Narrow the public plain-schema payload without relying on a TypeBox-only static brand. */
export function readTests(payload: unknown): CodingTests {
	if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
		throw new Error("Coding question payload is unavailable.");
	}
	const tests = (payload as Record<string, unknown>).tests;
	if (tests === null || typeof tests !== "object" || Array.isArray(tests)) {
		throw new Error("Coding question test recipe is unavailable.");
	}
	const recipe = tests as Record<string, unknown>;
	if (
		typeof recipe.program !== "string" ||
		!/\S/.test(recipe.program) ||
		!Array.isArray(recipe.args) ||
		!recipe.args.every((arg) => typeof arg === "string") ||
		typeof recipe.code !== "string" ||
		!/\S/.test(recipe.code)
	) {
		throw new Error("Coding question test recipe is invalid.");
	}
	return { program: recipe.program, args: recipe.args, code: recipe.code };
}

/** Validate that a questionId/problemId is a single safe path segment. */
export function isSafeQuestionId(questionId: string): boolean {
	return (
		questionId.length > 0 &&
		questionId !== "." &&
		questionId !== ".." &&
		!/[/\\\0]/u.test(questionId)
	);
}

/** Readiness is not correctness, and must never trim the actual answer. */
export function isReady(code: string): boolean {
	return /\S/.test(code);
}

export function normalizeLineEndings(code: string): string {
	return code.replace(/\r\n?/g, "\n");
}
