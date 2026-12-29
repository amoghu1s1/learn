import path from "node:path";
import { Type } from "typebox";
import { Compile } from "typebox/compile";
import {
	CODING_DATA_DIRECTORY,
	codingTestsSchema,
	isSafeQuestionId,
	runTests,
} from "@/src/features/coding-questions";

export const dynamic = "force-dynamic";

const runRequestSchema = Type.Object(
	{
		questionId: Type.String({ pattern: "\\S" }),
		answer: Type.String(),
		tests: codingTestsSchema,
	},
	{ additionalProperties: false },
);

const validateRunRequest = Compile(runRequestSchema);

export async function POST(request: Request): Promise<Response> {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return Response.json({ error: "Invalid JSON body." }, { status: 400 });
	}

	if (!validateRunRequest.Check(body)) {
		return Response.json(
			{ error: "Invalid coding test run request. Expected { questionId, answer, tests }." },
			{ status: 400 },
		);
	}

	if (!isSafeQuestionId(body.questionId) || path.isAbsolute(body.questionId)) {
		return Response.json(
			{ error: "questionId must be a single safe path segment." },
			{ status: 400 },
		);
	}

	try {
		const result = await runTests({
			dataDirectory: CODING_DATA_DIRECTORY,
			questionId: body.questionId,
			answer: body.answer,
			tests: body.tests,
			signal: request.signal,
		});
		return Response.json(result);
	} catch (error) {
		if (error instanceof DOMException && error.name === "AbortError") {
			return Response.json({ error: "Test run aborted." }, { status: 499 });
		}
		const message = error instanceof Error ? error.message : String(error);
		return Response.json({ error: message }, { status: 500 });
	}
}
