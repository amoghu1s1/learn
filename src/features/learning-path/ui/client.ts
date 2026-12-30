import type { ClientFeature } from "../../client-types.ts";
import { MapIcon } from "@/components/icons";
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
			label: "Paths",
			href: "/paths",
			icon: MapIcon,
		},
	],
};

export { PathsLibraryPage } from "./PathsLibraryPage.tsx";
export { PathStudioPage } from "./PathStudioPage.tsx";
export { NodeCommandCenter } from "./NodeCommandCenter.tsx";
export { NodeContextBanner } from "./NodeContextBanner.tsx";
export {
	LEARNING_PATHS_CHANGED_EVENT,
	notifyLearningPathsChanged,
} from "./path-ui-helpers.ts";
