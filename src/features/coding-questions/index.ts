import type { ServerFeature } from "../server-types.ts";
import { CODING_QUESTION_TOOL_NAME, instructions, practiceInstructions } from "./contract.ts";
import { codingQuestionsRoutes } from "./routes.ts";
import { createCodingQuestionTool } from "./tool.ts";

export const codingQuestionsServer: ServerFeature = {
	id: "coding-questions",
	mountRoutes: (app) => {
		app.route("/api/coding-questions", codingQuestionsRoutes);
	},
	teacherTools: (ctx) => ({
		[CODING_QUESTION_TOOL_NAME]: createCodingQuestionTool({ nodeExists: ctx.nodeExists }),
	}),
	prompts: {
		teacher: instructions,
		practice: practiceInstructions,
	},
};

export {
	QUESTION_TYPE_ID,
	PROBLEM_TYPE_ID,
	CODING_QUESTION_TOOL_NAME,
	CODING_PROBLEM_TOOL_NAME,
	codingLanguageSchema,
	codingStarterCodeSchema,
	codingModelSolutionSchema,
	codingTestsSchema,
	codingQuestionPayloadSchema,
	codingProblemPayloadSchema,
	codingAnswerSchema,
	codingQuestionToolParameters,
	codingProblemToolParameters,
	instructions,
	practiceInstructions,
	definition,
	problemDefinition,
	readTests,
	isSafeQuestionId,
	isReady,
	normalizeLineEndings,
	type CodingPayload,
	type CodingQuestionPayload,
	type CodingQuestionToolInput,
	type CodingProblemToolInput,
	type CodingQuestionDefinition,
	type CodingProblemDefinition,
} from "./contract.ts";

export { runTests } from "./runner.ts";

export {
	readTestResult,
	recordedTestResult,
	type CodingTests,
	type CodingTestResult,
	type CodingRecordedOutcome,
} from "./test-result.ts";

export {
	CODING_DATA_DIRECTORY,
	gradeCodingAnswer,
	processCodingSubmission,
	createCodingQuestionTool,
	codingQuestionTool,
	type GradeCodingAnswerInput,
	type ProcessCodingSubmissionInput,
	type CreateCodingQuestionToolOptions,
} from "./tool.ts";
