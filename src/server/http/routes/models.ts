import { Hono } from "hono";

import * as antigravityRoute from "../../routes/antigravity/route.ts";
import * as customProviderRoute from "../../routes/custom-provider/route.ts";
import * as keyByIdRoute from "../../routes/keys/[id]/route.ts";
import * as keysRoute from "../../routes/keys/route.ts";
import * as modelsRoute from "../../routes/models/route.ts";

export const modelsRoutes = new Hono();

modelsRoutes.get("/api/models", () => modelsRoute.GET());
modelsRoutes.post("/api/models", () => modelsRoute.POST());
modelsRoutes.get("/api/keys", () => keysRoute.GET());
modelsRoutes.put("/api/keys/:id", (c) =>
	keyByIdRoute.PUT(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
);
modelsRoutes.delete("/api/keys/:id", (c) =>
	keyByIdRoute.DELETE(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
);
modelsRoutes.get("/api/antigravity", (c) => antigravityRoute.GET(c.req.raw));
modelsRoutes.get("/api/custom-provider", (c) => customProviderRoute.GET(c.req.raw));
modelsRoutes.post("/api/custom-provider", (c) => customProviderRoute.POST(c.req.raw));
modelsRoutes.patch("/api/custom-provider", (c) => customProviderRoute.PATCH(c.req.raw));
modelsRoutes.delete("/api/custom-provider", (c) => customProviderRoute.DELETE(c.req.raw));
