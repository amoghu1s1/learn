import path from "node:path";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { PATHS } from "../../../config.ts";
import { invalidInputResult, questionResult } from "../../agent/tool-execute.ts";
import {
	CODING_QUESTION_TOOL_NAME,
	codingQuestionToolParameters,
	definition,
	readTests,
} from "./contract.ts";
import { runTests } from "./runner.ts";
import type { CodingTestResult, CodingTests } from "./test-result.ts";

/** Default working-directory root for inline coding-question test runs. */
export const CODING_DATA_DIRECTORY = path.join(/* turbopackIgnore: true */ PATHS.data, "coding-questions");

export interface GradeCodingAnswerInput {
	questionId: string;
	answer: unknown;
	/** Provide either a parsed `tests` recipe or the raw question `payload`. */
	tests?: CodingTests;
	payload?: unknown;
	/** Override the working-directory root (defaults to `PATHS.data/coding-questions`). */
	dataDirectory?: string;
	signal?: AbortSignal;
}

/** Grade a coding question answer by executing its test recipe locally. */
export function gradeCodingAnswer(input: GradeCodingAnswerInput): Promise<CodingTestResult> {
	if (typeof input.answer !== "string") {
		throw new Error("Coding answers must be strings.");
	}
	const tests = input.tests ?? readTests(input.payload);
	return runTests({
		dataDirectory: input.dataDirectory ?? CODING_DATA_DIRECTORY,
		questionId: input.questionId,
		answer: input.answer,
		tests,
		signal: input.signal,
	});
}

export interface ProcessCodingSubmissionInput {
	problemId: string;
	submission: unknown;
	tests?: CodingTests;
	payload?: unknown;
	dataDirectory?: string;
	signal?: AbortSignal;
}

/** Process a coding practice problem submission using the shared local runner. */
export function processCodingSubmission(input: ProcessCodingSubmissionInput): Promise<CodingTestResult> {
	if (typeof input.submission !== "string") {
		throw new Error("Coding submissions must be strings.");
	}
	return gradeCodingAnswer({
		questionId: input.problemId,
		answer: input.submission,
		tests: input.tests,
		payload: input.payload,
		dataDirectory: input.dataDirectory,
		signal: input.signal,
	});
}

export interface CreateCodingQuestionToolOptions {
	/** Optional live-plan validation matching the host's teach question gate. */
	nodeExists?: (nodeId: string) => boolean;
}

/** Direct Pi AgentTool builder for `coding_question`. */
export function createCodingQuestionTool(
	options: CreateCodingQuestionToolOptions = {},
): AgentTool<typeof codingQuestionToolParameters> {
	return {
		name: CODING_QUESTION_TOOL_NAME,
		label: definition.label,
		description: definition.teach.description,
		parameters: codingQuestionToolParameters,
		executionMode: "sequential",
		execute: async (_toolCallId, input, signal) => {
			if (signal?.aborted) throw new Error("Operation aborted");
			if (options.nodeExists && !options.nodeExists(input.nodeId)) {
				return invalidInputResult(CODING_QUESTION_TOOL_NAME, [
					"nodeId must identify a live node in this session's plan map.",
				]);
			}
			return questionResult();
		},
	};
}

/** Default `coding_question` Pi AgentTool instance without a live node validator. */
export const codingQuestionTool = createCodingQuestionTool();
