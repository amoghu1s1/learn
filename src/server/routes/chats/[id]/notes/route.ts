import { stores } from "../../../../index.ts";
import { SessionNotesValidationError } from "../../../../../features/session-notes/index.ts";

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export async function GET(
	_req: Request,
	ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
	const { id } = await ctx.params;
	if (!stores.chatStore.getChat(id)) {
		return Response.json({ error: "Not found" }, { status: 404 });
	}
	try {
		const snapshot = await stores.sessionNotesStore.read(id);
		return Response.json(snapshot, { status: 200 });
	} catch (error) {
		const status = error instanceof SessionNotesValidationError ? 400 : 500;
		return Response.json({ error: errorMessage(error) }, { status });
	}
}

export async function PUT(
	req: Request,
	ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
	const { id } = await ctx.params;
	if (!stores.chatStore.getChat(id)) {
		return Response.json({ error: "Not found" }, { status: 404 });
	}

	let body: unknown;
	try {
		body = await req.json();
	} catch {
		return Response.json({ error: "Expected a JSON request body." }, { status: 400 });
	}

	if (!body || typeof body !== "object" || Array.isArray(body)) {
		return Response.json({ error: "Expected a JSON object with text and expected." }, { status: 400 });
	}
	const { text, expected } = body as { text?: unknown; expected?: unknown };
	if (typeof text !== "string") {
		return Response.json({ error: "Expected note text as a string." }, { status: 400 });
	}
	if (expected !== null && typeof expected !== "string") {
		return Response.json({ error: "Expected note revision as a string or null." }, { status: 400 });
	}

	try {
		const result = await stores.sessionNotesStore.save(id, text, expected);
		return Response.json(result, { status: result.status === "conflict" ? 409 : 200 });
	} catch (error) {
		const status = error instanceof SessionNotesValidationError ? 400 : 500;
		return Response.json({ error: errorMessage(error) }, { status });
	}
}
