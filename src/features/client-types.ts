import type { ComponentType, ReactNode } from "react";
import type { SvgIcon } from "../../components/icons.tsx";

export interface FeatureRouteDefinition {
	readonly path: string;
	readonly Component: ComponentType<any>;
}

export interface FeatureSidebarNavItem {
	readonly id: string;
	readonly label: string;
	readonly href: string;
	readonly icon: SvgIcon;
}

/**
 * Minimal static client-side feature contract (Rule of 2: only add a hook
 * when 2+ features actually use it). 100% browser-safe — zero Node imports.
 */

export interface RightPanelTabDefinition {
	readonly id: string;
	readonly label: string;
	readonly shortcut?: string;
	readonly Component: ComponentType<{ chatId?: string; focusRequestKey?: number }>;
}

export interface SelectionActionDefinition {
	readonly id: string;
	readonly label: string;
	readonly run: (ctx: { chatId: string; text: string; markdown?: string; messageId?: string }) => void | Promise<void>;
}

export interface FeatureShortcutDefinition {
	readonly id: string;
	readonly label: string;
	/** Canonical shortcut string, e.g. "mod+shift+n". */
	readonly binding: string;
	readonly run: (ctx: { openRightTab: (tabId: string, opts?: { focus?: boolean }) => void }) => void;
}

export interface ToolPartRenderProps {
	readonly chatId: string;
	readonly toolName: string;
	readonly toolCallId: string;
	readonly state: string;
	readonly input: unknown;
	readonly output?: unknown;
	readonly errorText?: string;
	readonly problemInput?: unknown;
	readonly reveal?: unknown;
}

export interface QuestionRendererEntry<
	TQuestionDock = any,
	TQuestionAnswered = any,
	TProblemDock = any,
	TProblemSubmitted = any,
> {
	readonly id: string;
	readonly questionDock: (props: TQuestionDock) => ReactNode;
	readonly questionAnswered: (props: TQuestionAnswered) => ReactNode;
	readonly problemDock: (props: TProblemDock) => ReactNode;
	readonly problemSubmitted: (props: TProblemSubmitted) => ReactNode;
}

export interface ClientFeature {
	readonly id: string;
	readonly rightPanelTabs?: readonly RightPanelTabDefinition[];
	readonly questionRenderers?: Readonly<Record<string, QuestionRendererEntry>>;
	readonly toolRenderers?: Readonly<Record<string, ComponentType<ToolPartRenderProps>>>;
	readonly selectionActions?: readonly SelectionActionDefinition[];
	readonly shortcuts?: readonly FeatureShortcutDefinition[];
	readonly routes?: readonly FeatureRouteDefinition[];
	readonly sidebarNavItems?: readonly FeatureSidebarNavItem[];
}
