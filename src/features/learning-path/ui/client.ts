import type { ClientFeature } from "../../client-types.ts";
import { WaypointsIcon } from "@/components/icons";
import { PathsLibraryPage } from "./PathsLibraryPage.tsx";
import { PathStudioPage } from "./PathStudioPage.tsx";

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

export { PathsLibraryPage } from "./PathsLibraryPage.tsx";
export { PathStudioPage } from "./PathStudioPage.tsx";
export { TopologyMap } from "./TopologyMap.tsx";
export { NodeCommandCenter } from "./NodeCommandCenter.tsx";
export { WorkspacePane } from "./WorkspacePane.tsx";
export { ArchitectPane } from "./ArchitectPane.tsx";
export { NodeContextBanner } from "./NodeContextBanner.tsx";
export {
	LEARNING_PATHS_CHANGED_EVENT,
	notifyLearningPathsChanged,
} from "./path-ui-helpers.ts";
