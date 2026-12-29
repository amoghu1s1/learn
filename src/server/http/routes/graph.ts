import { Hono } from "hono";

import * as graphCostsRoute from "../../routes/graph/costs/route.ts";
import * as graphCoverageExtractRoute from "../../routes/graph/coverage/extract/route.ts";
import * as graphImportRoute from "../../routes/graph/import/route.ts";
import * as graphNodeByIdRoute from "../../routes/graph/nodes/[id]/route.ts";
import * as graphPositionsRoute from "../../routes/graph/positions/route.ts";
import * as graphRenderSettingsRoute from "../../routes/graph/render-settings/route.ts";
import * as graphRoute from "../../routes/graph/route.ts";
import * as graphSourceFolderByIdRoute from "../../routes/graph/sources/folders/[id]/route.ts";
import * as graphSourcesRoute from "../../routes/graph/sources/route.ts";
import * as graphStatusRoute from "../../routes/graph/status/route.ts";

export const graphRoutes = new Hono();

graphRoutes.get("/api/graph", () => graphRoute.GET());
graphRoutes.get("/api/graph/costs", () => graphCostsRoute.GET());
graphRoutes.post("/api/graph/coverage/extract", (c) => graphCoverageExtractRoute.POST(c.req.raw));
graphRoutes.post("/api/graph/import", (c) => graphImportRoute.POST(c.req.raw));
graphRoutes.delete("/api/graph/nodes/:id", (c) =>
	graphNodeByIdRoute.DELETE(c.req.raw, { params: Promise.resolve({ id: c.req.param("id") }) }),
);
graphRoutes.put("/api/graph/positions", (c) => graphPositionsRoute.PUT(c.req.raw));
graphRoutes.get("/api/graph/render-settings", () => graphRenderSettingsRoute.GET());
graphRoutes.put("/api/graph/render-settings", (c) => graphRenderSettingsRoute.PUT(c.req.raw));
graphRoutes.delete("/api/graph/sources/folders/:id", (c) =>
	graphSourceFolderByIdRoute.DELETE(c.req.raw, {
		params: Promise.resolve({ id: c.req.param("id") }),
	}),
);
graphRoutes.get("/api/graph/sources", () => graphSourcesRoute.GET());
graphRoutes.post("/api/graph/sources", (c) => graphSourcesRoute.POST(c.req.raw));
graphRoutes.delete("/api/graph/sources", (c) => graphSourcesRoute.DELETE(c.req.raw));
graphRoutes.get("/api/graph/status", () => graphStatusRoute.GET());
