import {
	chainsForSelection,
	formatChainLine,
	isPracticeCoachingLevel,
	isPracticeDepth,
	isPracticePresentation,
	newGraphContextMessage,
	normalizeMistakeIds,
	normalizePracticeMeta,
	type ChatListItem,
	type GraphContextPick,
} from "../../../core/index.ts";
import { compactionInFlight, createChat, isTurnRunning, listChats, readSettingsRecord, stores, titleFromPrompt } from "../../index.ts";

export async function GET() {
	const chats: ChatListItem[] = listChats().map((c) => ({
		...c,
		busy: isTurnRunning(c.id),
		compacting: compactionInFlight(c.id),
	}));
	return Response.json({ chats });
}

export async function POST(req: Request) {
	// Empty/whitespace bodies keep the historic `{}` default (existing empty-POST
	// callers/tests); a non-empty malformed or non-object body is a 400 rather
	// than silently creating an orphan chat from a typo'd payload.
	const rawBody = await req.text().catch(() => "");
	let body: { title?: unknown; kind?: unknown; graphContext?: unknown; practice?: unknown };
	if (!rawBody.trim()) {
		body = {};
	} else {
		let parsed: unknown;
		try {
			parsed = JSON.parse(rawBody);
		} catch {
			return Response.json({ error: "Invalid JSON body" }, { status: 400 });
		}
		if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
			return Response.json({ error: "Invalid JSON body" }, { status: 400 });
		}
		body = parsed as { title?: unknown; kind?: unknown; graphContext?: unknown; practice?: unknown };
	}
	const title = typeof body.title === "string" ? body.title : "";
	const chatTitle = titleFromPrompt(title || "Untitled session");
	if (body.kind !== undefined && body.kind !== "teach" && body.kind !== "practice" && body.kind !== "architect") {
		return Response.json({ error: "Unknown or unavailable session kind", code: "session-kind-unavailable" }, { status: 400 });
	}
	const chat = createChat(chatTitle, body.kind === "practice" || body.kind === "architect" ? body.kind : undefined);
	const settingsRecord = readSettingsRecord();
	const strong = settingsRecord?.models?.strong;
	if (strong?.model) {
		stores.chatStore.saveSettings(chat.id, {
			model: { provider: strong.model.provider, id: strong.model.id },
			thinkingLevel: strong.thinkingLevel,
		});
	}
	if (body.kind === "practice" && body.practice && typeof body.practice === "object") {
		const rawPractice = body.practice as Record<string, unknown>;
		const defaults = settingsRecord?.practice;
		const next = normalizePracticeMeta(
			{
				...(isPracticeCoachingLevel(rawPractice.coaching) ? { coaching: rawPractice.coaching } : {}),
				...(isPracticeDepth(rawPractice.depth) ? { depth: rawPractice.depth } : {}),
				...(isPracticePresentation(rawPractice.presentation) ? { presentation: rawPractice.presentation } : {}),
				...(typeof rawPractice.verifySolutions === "boolean" ? { verifySolutions: rawPractice.verifySolutions } : {}),
				...(Array.isArray(rawPractice.mistakeIds) ? { mistakeIds: normalizeMistakeIds(rawPractice.mistakeIds) } : {}),
			},
			{
				coaching: defaults?.defaultCoaching,
				depth: defaults?.defaultDepth,
				presentation: defaults?.defaultPresentation,
				verifySolutions: defaults?.defaultVerifySolutions,
			},
		);
		stores.chatStore.savePracticeMeta?.(chat.id, next);
	}
	const rawPicks = (body.graphContext as { propositions?: unknown } | undefined)?.propositions;
	const picks: GraphContextPick[] = Array.isArray(rawPicks)
		? rawPicks
				.filter(
					(p): p is GraphContextPick =>
						typeof p === "object" &&
						p !== null &&
						typeof (p as GraphContextPick).id === "string" &&
						typeof (p as GraphContextPick).name === "string" &&
						typeof (p as GraphContextPick).statement === "string",
				)
				.slice(0, 64)
		: [];
	if (picks.length > 0) {
		const byId = new Map(stores.graphStore.readNodes().map((n) => [n.id, n]));
		const pickedNodes = picks.map((p) => byId.get(p.id)).filter((n) => n !== undefined);
		const chainLines = chainsForSelection(pickedNodes, stores.graphStore.readChains()).map((c) =>
			formatChainLine(c, Object.fromEntries(byId)),
		);
		stores.chatStore.saveMessages(chat.id, [newGraphContextMessage(picks, chainLines)]);
	}
	return Response.json({ id: chat.id, title: chat.title });
}
