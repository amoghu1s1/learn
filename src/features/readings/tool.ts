/**
 * Consent-gated `suggest_reading` agent tool.
 *
 * Returns a slim offer payload for the UI to render as an opt-in card.
 * NEVER triggers generation, writes to `readings`, or spends tokens until
 * the learner explicitly clicks to generate the reading.
 */
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { invalidInputResult, toToolResult } from "../../agent/tool-execute.ts";
import {
	SUGGEST_READING_TOOL,
	suggestReadingInputSchema,
	type SuggestReadingInput,
	type SuggestReadingOfferPayload,
} from "./contract.ts";

export { SUGGEST_READING_TOOL };

export const SUGGEST_READING_ACK =
	"Reading offer shown to the learner. Nothing is generated unless they click to opt in, and they may never read it: never assume they read it and never treat it as mastery evidence.";

export interface SuggestReadingToolContext {
	readonly chatId: string;
	readonly hasPlanNode?: (nodeId: string) => boolean;
}

export function createReadingTools(ctx: SuggestReadingToolContext): Record<string, AgentTool<any>> {
	const tool: AgentTool<typeof suggestReadingInputSchema> = {
		name: SUGGEST_READING_TOOL,
		label: SUGGEST_READING_TOOL,
		description:
			"Offer the learner an optional standalone reading (primer, overview, deep-dive, or recap) displayed as an opt-in card beside the lesson. " +
			"Calling this tool does NOT generate the reading or spend tokens — nothing runs until the learner clicks. " +
			"Use sparingly when a companion document genuinely helps; never replace interactive teaching.",
		parameters: suggestReadingInputSchema,
		execute: async (_callId, raw) => {
			const input = raw as SuggestReadingInput;
			const problems: string[] = [];
			const title = input.title?.trim() ?? "";
			const why = input.why?.trim() ?? "";
			if (!title) problems.push("title is required");
			if (!why) problems.push("why is required");
			if (input.kind === "deep-dive" && input.planNodeId && ctx.hasPlanNode && !ctx.hasPlanNode(input.planNodeId)) {
				problems.push(`planNodeId "${input.planNodeId}" was not found in this session's plan`);
			}
			if (problems.length > 0) {
				return invalidInputResult(SUGGEST_READING_TOOL, problems);
			}

			const offer: SuggestReadingOfferPayload = {
				offered: true,
				generated: false,
				kind: input.kind,
				title,
				why,
				chatId: ctx.chatId,
				planNodeId: input.planNodeId?.trim() || null,
				passage: input.passage?.trim() || null,
			};

			return {
				...toToolResult(SUGGEST_READING_ACK),
				details: offer,
			};
		},
	};

	return {
		[SUGGEST_READING_TOOL]: tool,
	};
}
