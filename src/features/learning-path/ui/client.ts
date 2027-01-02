import { lazy } from "react";
import type { ClientFeature } from "../../client-types.ts";
import { WaypointsIcon } from "@/components/icons";

const PathsLibraryPage = lazy(() =>
	import("./PathsLibraryPage.tsx").then((m) => ({ default: m.PathsLibraryPage })),
);
const PathStudioPage = lazy(() =>
	import("./PathStudioPage.tsx").then((m) => ({ default: m.PathStudioPage })),
);

/** Browser-safe learning paths feature client registration. */
export const learningPathClient: ClientFeature = {
	id: "learning-path",
	routes: [
		{
			path: "/paths",
			Component: PathsLibraryPage,
		},
		{
			path: "/paths/:id",
			Component: PathStudioPage,
		},
	],
	sidebarNavItems: [
		{
			id: "learning-paths",
			label: "Learning Paths",
			href: "/paths",
			icon: WaypointsIcon,
		},
	],
};

export {
	LEARNING_PATHS_CHANGED_EVENT,
	notifyLearningPathsChanged,
} from "./path-ui-helpers.ts";
