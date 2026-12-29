import { Hono } from "hono";
import { slotsConfigured } from "../../../core/index.ts";
import {
	compactionInFlight,
	firstComposerModel,
	getChat,
	isTurnRunning,
	projectChatClientMessages,
	readDispatchJobStatuses,
	readSettingsRecord,
	turnFailure,
} from "../../index.ts";

import * as chatRoute from "../../routes/chat/route.ts";
import * as chatArtifactUiRoute from "../../routes/chats/[id]/artifact-ui/route.ts";
import * as chatDismissRoute from "../../routes/chats/[id]/dismiss/route.ts";
import * as chatImageRoute from "../../routes/chats/[id]/images/[snapshotId]/route.ts";
import * as chatMarkdownRoute from "../../routes/chats/[id]/markdown/route.ts";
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
