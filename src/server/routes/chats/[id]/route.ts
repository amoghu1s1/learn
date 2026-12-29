import { compactionInFlight, deleteChatSession, getChat, isTurnRunning, projectChatClientMessages, sessionCost, sessionCoverageOf, stores, turnFailure, type ChatDeleteMode } from "../../../index.ts";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	if (new URL(req.url).searchParams.get("view") === "stats") {
		const chat = getChat(id);
		return chat ? Response.json({ turns: chat.turns, pricing: sessionCost(chat) })
			: Response.json({ error: "Not found" }, { status: 404 });
	}
	const chat = getChat(id);
	if (!chat) return Response.json({ error: "Not found" }, { status: 404 });
	const { imageSnapshots: _imageSnapshots, antigravityResume: _nativeSession, ...record } = chat;
	const { messages } = projectChatClientMessages(chat);
	return Response.json({
		...record,
		messages,
		pricing: sessionCost(chat),
		turnInFlight: isTurnRunning(id),
		turnError: turnFailure(id),
		compacting: compactionInFlight(id),
		coverage: sessionCoverageOf(chat),
	});
}

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	if (!getChat(id)) return Response.json({ error: "Not found" }, { status: 404 });
	const body = (await req.json().catch(() => null)) as { title?: unknown } | null;
	if (typeof body?.title !== "string" || body.title.trim() === "") {
		return Response.json({ error: "title must be a non-empty string" }, { status: 400 });
	}
	const record = stores.chatStore.renameChat(id, body.title.trim());
	return Response.json({ title: record.title });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const mode = new URL(req.url).searchParams.get("mode");
	if (mode !== "preserve" && mode !== "purge") {
		return Response.json(
			{ error: 'mode is required and must be "preserve" or "purge"', code: "bad_mode" },
			{ status: 400 },
		);
	}
	const outcome = await deleteChatSession(id, mode as ChatDeleteMode);
	if (!outcome.ok) {
		return Response.json(
			{
				error: outcome.error,
				code: outcome.code,
				...(outcome.jobIds ? { jobIds: outcome.jobIds } : {}),
				...(outcome.report ? { report: outcome.report } : {}),
			},
			{ status: outcome.status },
		);
	}
	return Response.json({
		ok: true,
		mode: outcome.mode,
		stats: outcome.stats,
		jobsRemoved: outcome.jobsRemoved,
		graphRevision: outcome.graphRevision,
		report: outcome.report,
	});
}
