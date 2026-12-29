import { createElement, type ComponentType } from "react";
import type { ArtifactPartProps } from "@/src/core";
import type { ToolPartRenderProps } from "@/src/features/client-types";
import { FEATURE_TOOL_RENDERERS } from "@/src/features/client-registry";
import {
	artifactRenderers,
	artifactTranscriptEntryKind,
	artifactTranscriptKind,
	showsSettledArtifact,
} from "@/components/artifacts";

function adaptArtifactRenderer(Builtin: ComponentType<ArtifactPartProps>): ComponentType<ToolPartRenderProps> {
	return function ToolPartCard({ toolName, toolCallId, state, input, output, errorText, problemInput, reveal }: ToolPartRenderProps) {
		const part = {
			type: `tool-${toolName}`,
			state,
			toolCallId,
			input,
			output,
			...(errorText !== undefined ? { errorText } : {}),
			...(problemInput !== undefined ? { problemInput } : {}),
			...(reveal !== undefined ? { reveal } : {}),
		};
		return createElement(Builtin, { part });
	};
}

/** Built-in non-blocking inline tool cards, keyed by tool name. */
export const BUILTIN_TOOL_RENDERERS: Readonly<Record<string, ComponentType<ToolPartRenderProps>>> =
	Object.fromEntries(
		Object.entries(artifactRenderers).map(([toolName, Builtin]) => [
			toolName,
			adaptArtifactRenderer(Builtin),
		]),
	);

/** Built-in inline tool cards merged with feature-contributed tool renderers. */
export const TOOL_RENDERERS: Readonly<Record<string, ComponentType<ToolPartRenderProps>>> = {
	...BUILTIN_TOOL_RENDERERS,
	...FEATURE_TOOL_RENDERERS,
};

export function getToolRenderer(toolName: string | undefined): ComponentType<ToolPartRenderProps> | undefined {
	if (!toolName) return undefined;
	return TOOL_RENDERERS[toolName];
}

export { artifactTranscriptEntryKind, artifactTranscriptKind, showsSettledArtifact };
