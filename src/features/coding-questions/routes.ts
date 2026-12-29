import path from "node:path";
import { Hono } from "hono";
import { Type } from "typebox";
import { Compile } from "typebox/compile";
import { codingTestsSchema, isSafeQuestionId } from "./contract.ts";
import { runTests } from "./runner.ts";
import { CODING_DATA_DIRECTORY } from "./tool.ts";

const runRequestSchema = Type.Object(
	{
		questionId: Type.String({ pattern: "\\S" }),
		answer: Type.String(),
		tests: codingTestsSchema,
	},
	{ additionalProperties: false },
);

const validateRunRequest = Compile(runRequestSchema);

export const codingQuestionsRoutes = new Hono().post("/run", async (c) => {
	let body: unknown;
	try {
		body = await c.req.json();
	} catch {
		return c.json({ error: "Invalid JSON body." }, 400);
	}

	if (!validateRunRequest.Check(body)) {
		return c.json(
			{ error: "Invalid coding test run request. Expected { questionId, answer, tests }." },
			400,
		);
	}

	if (!isSafeQuestionId(body.questionId) || path.isAbsolute(body.questionId)) {
		return c.json(
			{ error: "questionId must be a single safe path segment." },
			400,
		);
	}

	try {
		const result = await runTests({
			dataDirectory: CODING_DATA_DIRECTORY,
			questionId: body.questionId,
			answer: body.answer,
			tests: body.tests,
			signal: c.req.raw.signal,
		});
		return c.json(result);
	} catch (error) {
		if (error instanceof DOMException && error.name === "AbortError") {
			return Response.json({ error: "Test run aborted." }, { status: 499 });
		}
		const message = error instanceof Error ? error.message : String(error);
		return c.json({ error: message }, 500);
	}
});
