/**
 * Side Chats — non-blocking, tool-less streaming runner.
 *
 * Defaults to the `cheap` (Fast) model slot via Learn's `resolveRoleSpec` /
 * `piEngineForSpec`, and supports `tier: "strong"` for 1-click "Retry with Strong".
 * Completely independent of main-turn liveness: never claims turn locks, never
 * touches `messages`, never triggers extraction or compaction.
 */
import { normalizeContext, type AssistantMessageEvent, type Message } from "@earendil-works/pi-ai";
import { piEngineForSpec, type PiEngine } from "../../agent/models.ts";
import { resolveRoleSpec } from "../../core/settings-resolution.ts";
import { ROLE_SLOT, type UserSettings } from "../../core/settings.ts";
import type { SideChatTier, SideModelTurn } from "./contract.ts";

export interface ResolveSideChatEngineDeps {
	readSettings: () => UserSettings | null;
}

export interface ResolvedSideChatEngine {
	engine: PiEngine;
	tier: SideChatTier;
	modelId: string;
}

/**
 * Resolves a side-chat engine for the requested tier:
 * - `"cheap"` (default / Fast): prefers `researcher` (cheap slot), falls back to `teacher` (strong slot).
 * - `"strong"` (Retry with Strong): prefers `teacher` (strong slot), falls back to `researcher` (cheap slot).
 */
export function resolveSideChatEngine(
	tier: SideChatTier,
	deps: ResolveSideChatEngineDeps,
): ResolvedSideChatEngine | undefined {
	const settings = deps.readSettings();
	const roleOrder: ReadonlyArray<{ role: "researcher" | "teacher"; resolvedTier: SideChatTier }> =
		tier === "strong"
			? [
					{ role: "teacher", resolvedTier: "strong" },
					{ role: "researcher", resolvedTier: "cheap" },
				]
			: [
					{ role: "researcher", resolvedTier: "cheap" },
					{ role: "teacher", resolvedTier: "strong" },
				];

	for (const candidate of roleOrder) {
		const spec = resolveRoleSpec(candidate.role, settings);
		if (!spec) continue;
		const engine = piEngineForSpec(
			spec,
			true,
			undefined,
			() => deps.readSettings()?.models?.[ROLE_SLOT[candidate.role]]?.cacheRetention,
		);
		return {
			engine,
			tier: candidate.resolvedTier,
			modelId: `${engine.model.provider}:${engine.model.id}`,
		};
	}

	return undefined;
}

function turnsToPiMessages(turns: readonly SideModelTurn[], model: PiEngine["model"]): Message[] {
	const now = Date.now();
	return turns.map((turn, index): Message => {
		if (turn.role === "user") {
			return {
				role: "user",
				content: turn.text,
				timestamp: now + index,
			};
		}
		return {
			role: "assistant",
			content: [{ type: "text", text: turn.text }],
			api: model.api,
			provider: model.provider,
			model: model.id,
			usage: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 0,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason: "stop",
			timestamp: now + index,
		};
	});
}

export interface StreamSideChatOptions {
	engine: PiEngine;
	systemPrompt: string;
	turns: readonly SideModelTurn[];
	signal?: AbortSignal;
	onDelta: (delta: string, fullText: string) => void;
}

export interface StreamSideChatResult {
	text: string;
	outcome: "done" | "aborted" | "error";
	errorMessage?: string;
}

/**
 * Streams a single tool-less assistant reply from `engine.streamFn`.
 * Emits incremental text deltas via `onDelta(delta, fullText)`.
 */
export async function streamSideChatReply(opts: StreamSideChatOptions): Promise<StreamSideChatResult> {
	if (opts.signal?.aborted) {
		return { text: "", outcome: "aborted" };
	}

	const messages = turnsToPiMessages(opts.turns, opts.engine.model);
	let fullText = "";

	try {
		const stream = await opts.engine.streamFn(
			opts.engine.model,
			normalizeContext({ systemPrompt: opts.systemPrompt, messages }),
			{ signal: opts.signal },
		);

		for await (const event of stream as AsyncIterable<AssistantMessageEvent>) {
			if (event.type === "text_delta" && event.delta) {
				fullText += event.delta;
				opts.onDelta(event.delta, fullText);
			} else if (event.type === "error") {
				const errMsg = event.error?.errorMessage ?? "The side-chat model call failed.";
				return { text: fullText, outcome: opts.signal?.aborted ? "aborted" : "error", errorMessage: errMsg };
			}
		}

		// If the stream returned a non-streaming assistant message result without emitting text_delta
		if (!fullText && typeof (stream as { result?: () => Promise<{ content?: unknown; stopReason?: string; errorMessage?: string }> }).result === "function") {
			const final = await (stream as { result: () => Promise<{ content?: unknown; stopReason?: string; errorMessage?: string }> }).result();
			if (final?.stopReason === "error") {
				return { text: "", outcome: "error", errorMessage: final.errorMessage ?? "The side-chat model call failed." };
			}
			if (final?.stopReason === "aborted") {
				return { text: "", outcome: "aborted" };
			}
			if (Array.isArray(final?.content)) {
				for (const block of final.content as Array<{ type?: string; text?: string }>) {
					if (block.type === "text" && typeof block.text === "string" && block.text) {
						fullText += block.text;
						opts.onDelta(block.text, fullText);
					}
				}
			}
		}

		if (opts.signal?.aborted) {
			return { text: fullText, outcome: "aborted" };
		}
		return { text: fullText, outcome: "done" };
	} catch (error) {
		if (opts.signal?.aborted || (error instanceof Error && error.name === "AbortError")) {
			return { text: fullText, outcome: "aborted" };
		}
		return {
			text: fullText,
			outcome: "error",
			errorMessage: error instanceof Error ? error.message : String(error),
		};
	}
}
