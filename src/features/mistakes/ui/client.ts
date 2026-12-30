import type { ClientFeature } from "../../client-types.ts";
import { AlertTriangleIcon } from "@/components/icons";
import { MistakesPage } from "./MistakesPage.tsx";
import { ProposeMistakeCard } from "./ProposeMistakeCard.tsx";
import { requestOpenLogMistake } from "./mistake-events.ts";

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
			icon: AlertTriangleIcon,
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

export { MistakesPage } from "./MistakesPage.tsx";
export { ProposeMistakeCard } from "./ProposeMistakeCard.tsx";
export { LogMistakeDialog } from "./LogMistakeDialog.tsx";
export {
	MISTAKES_CHANGED_EVENT,
	OPEN_LOG_MISTAKE_EVENT,
	requestOpenLogMistake,
	notifyMistakesChanged,
	type LogMistakePrefill,
} from "./mistake-events.ts";
