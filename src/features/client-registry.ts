import type { ComponentType } from "react";
import type {
	ClientFeature,
	FeatureRouteDefinition,
	FeatureShortcutDefinition,
	FeatureSidebarNavItem,
	QuestionRendererEntry,
	RightPanelTabDefinition,
	SelectionActionDefinition,
	ToolPartRenderProps,
} from "./client-types.ts";
import { codingQuestionsClient } from "./coding-questions/ui/index.ts";
import { learningPathClient } from "./learning-path/ui/client.ts";
import { mistakesClient } from "./mistakes/ui/client.ts";
import { readingsClient } from "./readings/ui/client.ts";
import { sentenceReaderClient } from "./sentence-reader/ui/client.ts";
import { sessionNotesClient } from "./session-notes/ui/index.ts";
import { sideChatsClient } from "./side-chats/ui/client.ts";

/**
 * Static client-side feature registry.
 * Adding a new client feature is 1 import + 1 entry here.
 */
export const CLIENT_FEATURES: readonly ClientFeature[] = [
	codingQuestionsClient,
	learningPathClient,
	mistakesClient,
	readingsClient,
	sentenceReaderClient,
	sessionNotesClient,
	sideChatsClient,
];

export const FEATURE_RIGHT_PANEL_TABS: readonly RightPanelTabDefinition[] =
	CLIENT_FEATURES.flatMap((feature) => feature.rightPanelTabs ?? []);

export const FEATURE_QUESTION_RENDERERS: Readonly<Record<string, QuestionRendererEntry>> =
	CLIENT_FEATURES.reduce<Record<string, QuestionRendererEntry>>(
		(all, feature) => Object.assign(all, feature.questionRenderers),
		{},
	);

export const FEATURE_TOOL_RENDERERS: Readonly<Record<string, ComponentType<ToolPartRenderProps>>> =
	CLIENT_FEATURES.reduce<Record<string, ComponentType<ToolPartRenderProps>>>(
		(all, feature) => Object.assign(all, feature.toolRenderers),
		{},
	);

export const ALL_SELECTION_ACTIONS: readonly SelectionActionDefinition[] =
	CLIENT_FEATURES.flatMap((feature) => feature.selectionActions ?? []);

export const ALL_FEATURE_SHORTCUTS: readonly FeatureShortcutDefinition[] =
	CLIENT_FEATURES.flatMap((feature) => feature.shortcuts ?? []);

export const FEATURE_ROUTES: readonly FeatureRouteDefinition[] =
	CLIENT_FEATURES.flatMap((feature) => feature.routes ?? []);

/** Sidebar nav grid order (Twig parity): after Teaching | Practice, the
 *  2-col grid reads Readings | Mistakes, then Learning Paths. Only the
 *  sidebar export reorders — CLIENT_FEATURES (routes, panel tabs,
 *  shortcuts) keeps its registration order. Unknown items keep their
 *  relative order after the named ones. */
const SIDEBAR_NAV_ORDER: readonly string[] = ["readings", "mistakes", "learning-paths"];
const sidebarNavRank = (id: string): number => {
	const rank = SIDEBAR_NAV_ORDER.indexOf(id);
	return rank === -1 ? SIDEBAR_NAV_ORDER.length : rank;
};

export const FEATURE_SIDEBAR_NAV_ITEMS: readonly FeatureSidebarNavItem[] =
	CLIENT_FEATURES.flatMap((feature) => feature.sidebarNavItems ?? [])
		.sort((a, b) => sidebarNavRank(a.id) - sidebarNavRank(b.id));
