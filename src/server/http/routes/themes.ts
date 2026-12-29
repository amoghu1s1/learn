import { Hono } from "hono";
import { readThemeBoot } from "../../index.ts";

import * as themeByIdRoute from "../../routes/themes/[id]/route.ts";
import * as themesRoute from "../../routes/themes/route.ts";

export const themesRoutes = new Hono();

// Boot payload before the :id route.
themesRoutes.get("/api/themes/boot", (c) => c.json(readThemeBoot(), 200, { "Cache-Control": "no-store" }));
themesRoutes.get("/api/themes", () => themesRoute.GET());
themesRoutes.post("/api/themes", (c) => themesRoute.POST(c.req.raw));
themesRoutes.delete("/api/themes/:id", (c) =>
	themeByIdRoute.DELETE(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
);
