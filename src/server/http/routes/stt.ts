import { Hono } from "hono";

import * as sttCustomKeyRoute from "../../routes/stt/custom-key/route.ts";
import * as sttTokenRoute from "../../routes/stt/token/route.ts";
import * as sttTranscribeEngineRoute from "../../routes/stt/transcribe/[engine]/route.ts";

export const sttRoutes = new Hono();

sttRoutes.get("/api/stt/custom-key", (c) => sttCustomKeyRoute.GET(c.req.raw));
sttRoutes.put("/api/stt/custom-key", (c) => sttCustomKeyRoute.PUT(c.req.raw));
sttRoutes.delete("/api/stt/custom-key", (c) => sttCustomKeyRoute.DELETE(c.req.raw));
sttRoutes.get("/api/stt/token", () => sttTokenRoute.GET());
sttRoutes.post("/api/stt/transcribe/:engine", (c) =>
	sttTranscribeEngineRoute.POST(c.req.raw, {
		params: Promise.resolve({ engine: c.req.param("engine") }),
	}),
);
