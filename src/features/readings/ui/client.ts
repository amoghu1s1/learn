import type { ClientFeature } from "../../client-types.ts";
import { apiFetch } from "@/client/api";
import { BookOpenIcon } from "@/components/icons";
import type { ReadingRecord } from "../contract.ts";
import { ReadingOfferCard } from "./ReadingOfferCard.tsx";
import { ReadingsLibraryPage } from "./ReadingsLibraryPage.tsx";
import { ReadingRoutePage } from "./ReadingRoutePage.tsx";
import { ReadingsPanelTab } from "./ReadingsPanelTab.tsx";
import { notifyReadingsChanged, requestOpenReadingInPanel } from "./reading-events.ts";

function navigateTo(url: string): void {
	if (typeof window === "undefined") return;
	window.history.pushState(null, "", url);
	window.dispatchEvent(new PopStateEvent("popstate"));
}

/** Browser-safe readings feature client registration. */
export const readingsClient: ClientFeature = {
	id: "readings",
	routes: [
		{
			path: "/readings",
			Component: ReadingsLibraryPage,
		},
		{
			path: "/readings/:id",
			Component: ReadingRoutePage,
		},
	],
	sidebarNavItems: [
		{
			id: "readings",
			label: "Readings",
			href: "/readings",
			icon: BookOpenIcon,
		},
	],
	rightPanelTabs: [
		{
			id: "readings",
			label: "Readings",
			Component: ReadingsPanelTab,
		},
	],
	toolRenderers: {
		suggest_reading: ReadingOfferCard,
	},
	selectionActions: [
		{
			id: "generate-deep-dive",
			label: "Generate Deep Dive",
			run: async ({ chatId, text }) => {
				const res = await apiFetch<{ reading: ReadingRecord }>("/api/readings?async=true", {
					method: "POST",
					body: JSON.stringify({
						kind: "deep-dive",
						chatId,
						passage: text,
					}),
				});
				notifyReadingsChanged(res.reading);
				requestOpenReadingInPanel(res.reading.id);
				navigateTo(`/readings/${encodeURIComponent(res.reading.id)}`);
			},
		},
	],
};

export { ReadingsLibraryPage } from "./ReadingsLibraryPage.tsx";
export { ReadingRoutePage } from "./ReadingRoutePage.tsx";
export { ReadingDetailView } from "./ReadingDetailView.tsx";
export { ReadingOfferCard } from "./ReadingOfferCard.tsx";
export { ReadingsPanelTab } from "./ReadingsPanelTab.tsx";
export {
	READINGS_CHANGED_EVENT,
	OPEN_READING_IN_PANEL_EVENT,
	notifyReadingsChanged,
	requestOpenReadingInPanel,
} from "./reading-events.ts";
