import { lazy } from "react";
import type { ClientFeature } from "../../client-types.ts";
import { CircleXIcon } from "@/components/icons";
import { requestOpenLogMistake } from "./mistake-events.ts";

const MistakesPage = lazy(() =>
	import("./MistakesPage.tsx").then((m) => ({ default: m.MistakesPage })),
);
const ProposeMistakeCard = lazy(() =>
	import("./ProposeMistakeCard.tsx").then((m) => ({ default: m.ProposeMistakeCard })),
);

/** Browser-safe mistakes feature client registration. */
export const mistakesClient: ClientFeature = {
	id: "mistakes",
	routes: [
		{
			path: "/mistakes",
			Component: MistakesPage,
		},
	],
	sidebarNavItems: [
		{
			id: "mistakes",
			label: "Mistakes",
			href: "/mistakes",
			icon: CircleXIcon,
		},
	],
	toolRenderers: {
		propose_mistake: ProposeMistakeCard,
	},
	selectionActions: [
		{
			id: "log-mistake",
			label: "Log Mistake",
			run: ({ chatId, text, markdown }) => {
				requestOpenLogMistake({
					chatId,
					sourceKind: "manual",
					whyHappened: markdown ?? text,
				});
			},
		},
	],
};

export {
	MISTAKES_CHANGED_EVENT,
	OPEN_LOG_MISTAKE_EVENT,
	requestOpenLogMistake,
	notifyMistakesChanged,
	type LogMistakePrefill,
} from "./mistake-events.ts";
