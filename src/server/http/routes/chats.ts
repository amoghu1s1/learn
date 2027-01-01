import { Hono } from "hono";
import {
	isPracticeCoachingLevel,
	isPracticeDepth,
	isPracticePresentation,
	normalizePracticeMeta,
	slotsConfigured,
} from "../../../core/index.ts";
import {
	compactionInFlight,
	firstComposerModel,
	getChat,
	isTurnRunning,
	projectChatClientMessages,
	readDispatchJobStatuses,
	readSettingsRecord,
	stores,
	turnFailure,
} from "../../index.ts";

import * as chatRoute from "../../routes/chat/route.ts";
import * as chatArtifactUiRoute from "../../routes/chats/[id]/artifact-ui/route.ts";
import * as chatDismissRoute from "../../routes/chats/[id]/dismiss/route.ts";
import * as chatImageRoute from "../../routes/chats/[id]/images/[snapshotId]/route.ts";
import * as chatMarkdownRoute from "../../routes/chats/[id]/markdown/route.ts";
import * as chatRepairSvgRoute from "../../routes/chats/[id]/repair-svg/route.ts";
import * as chatByIdRoute from "../../routes/chats/[id]/route.ts";
import * as chatSettingsRoute from "../../routes/chats/[id]/settings/route.ts";
import * as chatSteerRoute from "../../routes/chats/[id]/steer/route.ts";
import * as chatStreamRoute from "../../routes/chats/[id]/stream/route.ts";
import * as chatsRoute from "../../routes/chats/route.ts";

export const chatsRoutes = new Hono();

chatsRoutes.post("/api/chat", (c) => chatRoute.POST(c.req.raw));
chatsRoutes.get("/api/chats", () => chatsRoute.GET());
chatsRoutes.post("/api/chats", (c) => chatsRoute.POST(c.req.raw));

chatsRoutes.get("/api/chats/:id/boot", (c) => {
	const id = c.req.param("id");
	const chat = getChat(id);
	if (!chat) {
		return c.json({ error: "Not found" }, 404, { "Cache-Control": "no-store" });
	}
	const record = readSettingsRecord();
	const inFlight = isTurnRunning(chat.id);
	const practiceDefaults = record?.practice;
	const practiceMeta = chat.kind === "practice"
		? normalizePracticeMeta(chat.practiceMeta, {
				coaching: practiceDefaults?.defaultCoaching,
				depth: practiceDefaults?.defaultDepth,
				presentation: practiceDefaults?.defaultPresentation,
				verifySolutions: practiceDefaults?.defaultVerifySolutions,
			})
		: undefined;
	const seedJson = JSON.stringify({
		messages: projectChatClientMessages(chat, inFlight).messages,
		jobs: readDispatchJobStatuses(chat.id),
		modelDisplay: firstComposerModel(record?.models, chat.settings),
	});
	return c.json(
		{
			chatId: chat.id,
			title: chat.title,
			kind: chat.kind ?? "teach",
			hasRecord: chat.kind !== "practice",
			...(practiceMeta ? { practiceMeta } : {}),
			seedJson,
			initialError: turnFailure(chat.id),
			initialConfigured: slotsConfigured(record?.models),
			initiallyInFlight: inFlight,
			initiallyCompacting: compactionInFlight(chat.id),
		},
		200,
		{ "Cache-Control": "no-store" },
	);
});

chatsRoutes.post("/api/chats/:id/artifact-ui", (c) =>
	chatArtifactUiRoute.POST(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
);
chatsRoutes.post("/api/chats/:id/dismiss", (c) =>
	chatDismissRoute.POST(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
);
chatsRoutes.get("/api/chats/:id/images/:snapshotId", (c) =>
	chatImageRoute.GET(c.req.raw, {
		params: Promise.resolve({
			id: c.req.param("id"),
			snapshotId: c.req.param("snapshotId"),
		}),
	}),
);
chatsRoutes.get("/api/chats/:id/markdown", (c) =>
	chatMarkdownRoute.GET(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
);
chatsRoutes.put("/api/chats/:id/settings", (c) =>
	chatSettingsRoute.PUT(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
);
chatsRoutes.patch("/api/chats/:id/practice", async (c) => {
	const id = c.req.param("id");
	const chat = getChat(id);
	if (!chat) return c.json({ error: "Not found" }, 404);
	if (chat.kind !== "practice") {
		return c.json({ error: "Not a practice session" }, 400);
	}
	const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
	if (!body || typeof body !== "object") {
		return c.json({ error: "Invalid JSON body" }, 400);
	}
	// Reject invalid dials instead of silently ignoring them (a typo'd value
	// must not look like the dial was applied). Absent fields stay a valid
	// partial patch; the actual dial fields are coaching/depth/presentation/
	// verifySolutions (progression/difficulty/verification in audit parlance).
	if ("coaching" in body && !isPracticeCoachingLevel(body.coaching)) {
		return c.json({ error: "Invalid coaching" }, 400);
	}
	if ("depth" in body && !isPracticeDepth(body.depth)) {
		return c.json({ error: "Invalid depth" }, 400);
	}
	if ("presentation" in body && !isPracticePresentation(body.presentation)) {
		return c.json({ error: "Invalid presentation" }, 400);
	}
	if ("verifySolutions" in body && typeof body.verifySolutions !== "boolean") {
		return c.json({ error: "Invalid verifySolutions" }, 400);
	}
	const defaults = readSettingsRecord()?.practice;
	const current = normalizePracticeMeta(chat.practiceMeta, {
		coaching: defaults?.defaultCoaching,
		depth: defaults?.defaultDepth,
		presentation: defaults?.defaultPresentation,
		verifySolutions: defaults?.defaultVerifySolutions,
	});
	const next = normalizePracticeMeta(
		{
			...(isPracticeCoachingLevel(body.coaching) ? { coaching: body.coaching } : {}),
			...(isPracticeDepth(body.depth) ? { depth: body.depth } : {}),
			...(isPracticePresentation(body.presentation) ? { presentation: body.presentation } : {}),
			...(typeof body.verifySolutions === "boolean" ? { verifySolutions: body.verifySolutions } : {}),
		},
		current,
	);
	stores.chatStore.savePracticeMeta?.(id, next);
	return c.json({ practiceMeta: next });
});
chatsRoutes.post("/api/chats/:id/repair-svg", (c) =>
	chatRepairSvgRoute.POST(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
);
chatsRoutes.post("/api/chats/:id/steer", (c) =>
	chatSteerRoute.POST(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
);
chatsRoutes.get("/api/chats/:id/stream", (c) =>
	chatStreamRoute.GET(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
);
chatsRoutes.get("/api/chats/:id", (c) =>
	chatByIdRoute.GET(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
);
chatsRoutes.put("/api/chats/:id", (c) =>
	chatByIdRoute.PUT(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
);
chatsRoutes.delete("/api/chats/:id", (c) =>
	chatByIdRoute.DELETE(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
);
