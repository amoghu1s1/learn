import { lazy } from "react";
import type { ClientFeature } from "../../client-types.ts";
import { apiFetch } from "@/client/api";
import { BookOpenIcon } from "@/components/icons";
import type { ReadingRecord } from "../contract.ts";
import { notifyReadingsChanged, requestOpenReadingInPanel } from "./reading-events.ts";

const ReadingOfferCard = lazy(() =>
	import("./ReadingOfferCard.tsx").then((m) => ({ default: m.ReadingOfferCard })),
);
const ReadingsLibraryPage = lazy(() =>
	import("./ReadingsLibraryPage.tsx").then((m) => ({ default: m.ReadingsLibraryPage })),
);
const ReadingRoutePage = lazy(() =>
	import("./ReadingRoutePage.tsx").then((m) => ({ default: m.ReadingRoutePage })),
);
const ReadingsPanelTab = lazy(() =>
	import("./ReadingsPanelTab.tsx").then((m) => ({ default: m.ReadingsPanelTab })),
);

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

export {
	READINGS_CHANGED_EVENT,
	OPEN_READING_IN_PANEL_EVENT,
	notifyReadingsChanged,
	requestOpenReadingInPanel,
} from "./reading-events.ts";
