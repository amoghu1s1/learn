import { ChatInputError, dismissAppends, emit, parseDismissInput } from "../../../../../core/index.ts";
import { chatDeletionReserved, deletionPendingResponse, getChat, isTurnRunning, parkDismissal, stores } from "../../../../index.ts";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
	const { id } = await ctx.params;
	const initial = getChat(id);
	if (!initial) return Response.json({ error: "Unknown chat" }, { status: 404 });
	if (chatDeletionReserved(id)) return deletionPendingResponse();

	let input;
	try {
		const body = (await req.json().catch(() => null)) as { input?: unknown } | null;
		input = parseDismissInput(body?.input ?? null);
	} catch (err) {
		if (err instanceof ChatInputError) return Response.json({ error: err.message }, { status: 400 });
		throw err;
	}

	const chat = getChat(id);
	if (!chat) return Response.json({ error: "Unknown chat" }, { status: 404 });
	if (chatDeletionReserved(id)) return deletionPendingResponse();

	if (isTurnRunning(id)) {
		parkDismissal(id, input);
		return Response.json({ ok: true, parked: true }, { status: 202 });
	}

	let appends;
	try {
		appends = dismissAppends(chat, input);
	} catch (err) {
		if (err instanceof ChatInputError) return Response.json({ error: err.message }, { status: 400 });
		throw err;
	}

	stores.chatStore.saveMessages(id, [...chat.messages, ...appends]);
	emit("record-changed", { chatId: id });
	return Response.json({ ok: true });
}
