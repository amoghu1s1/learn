import { ModelsNotConfiguredError, ProviderKeyMissingError } from "@/src/core";
import {
	chatDeletionReserved,
	deletionPendingResponse,
	extraction,
	ExtractionStageUnavailableError,
	formatExtractionError,
	getChat,
} from "@/src/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return Response.json({ error: "Invalid JSON body" }, { status: 400 });
	}
	if (!body || typeof body !== "object" || Array.isArray(body)) {
		return Response.json({ error: "Body must be {chatId: string}" }, { status: 400 });
	}
	const chatId = (body as { chatId?: unknown }).chatId;
	if (typeof chatId !== "string" || chatId === "") {
		return Response.json({ error: "Body must be {chatId: string}" }, { status: 400 });
	}
	const record = getChat(chatId);
	if (!record) {
		return Response.json({ error: "Unknown chat" }, { status: 404 });
	}
	if (chatDeletionReserved(chatId)) return deletionPendingResponse();
	if (record.kind === "practice") {
		return Response.json({ error: "Practice sessions do not extract into the knowledge graph." }, { status: 400 });
	}
	try {
		const started = await extraction.startExtraction(chatId);
		if (started.status === "deletion_pending") return deletionPendingResponse();
		if (started.status === "already_running") {
			return Response.json({ error: "An extraction run is already in flight for this session" }, { status: 409 });
		}
		if (started.status === "not_found") {
			return Response.json({ error: "Unknown chat" }, { status: 404 });
		}
		if (started.status === "nothing_uncovered" || started.status === "cancelled") {
			return Response.json({ started: false }, { status: 200 });
		}
		void started.done.catch((err: unknown) => {
			console.error(`[chat ${chatId}] manual extraction failed:`, err);
		});
		return Response.json({ started: true }, { status: 202 });
	} catch (err: unknown) {
		if (err instanceof ModelsNotConfiguredError) {
			return Response.json(err.envelope, { status: 503 });
		}
		if (err instanceof ProviderKeyMissingError) {
			return Response.json(err.envelope, { status: 503 });
		}
		if (err instanceof ExtractionStageUnavailableError) {
			return Response.json({ error: err.message, code: "model_unavailable" }, { status: 503 });
		}
		console.error(`[chat ${chatId}] manual extraction failed to start:`, err);
		return Response.json({ error: formatExtractionError(err) }, { status: 503 });
	}
}
