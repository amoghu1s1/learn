/**
 * Reading generator & passage discussion runners.
 *
 * Uses Learn's model resolver (`resolveRoleSpec` + `piEngineForSpec`) and
 * `runSubagent` with an explicit `engine?: PiEngine` injection seam for tests.
 *
 * STRICT DOCTRINE FENCE:
 * - Readings and passage discussions NEVER write to the Knowledge Graph
 *   (`graph_nodes`, `graph_chains`, `graph_checkpoints`, `graph_coverage`)
 *   or any mastery/rung ledger.
 * - Only `readings` and `reading_discussions` rows are written.
 */
import type { PiEngine } from "../../agent/models.ts";
import { piEngineForSpec } from "../../agent/models.ts";
import type { RunAcpBinary } from "../../agent/antigravity/acp-agent.ts";
import { runSubagent } from "../../agent/subagents/pi-run.ts";
import { resolveRoleSpec } from "../../core/settings-resolution.ts";
import { modelsNotConfigured, ROLE_SLOT, type UserSettings } from "../../core/settings.ts";
import type {
	ReadingDiscussionRecord,
	ReadingKind,
	ReadingRecord,
	ReadingSnapshot,
} from "./contract.ts";
import type { ReadingsStore } from "./store.ts";

export interface ResolveEngineDeps {
	readSettings: () => UserSettings | null;
}

/**
 * Learn's `resolveEngine` pattern for Readings: prefers the `researcher` role
 * (cheap slot override), falls back to `teacher` (strong slot).
 */
export function resolveReadingsEngine(deps: ResolveEngineDeps): PiEngine | undefined {
	const settings = deps.readSettings();
	const researcherSpec = resolveRoleSpec("researcher", settings);
	if (researcherSpec) {
		return piEngineForSpec(
			researcherSpec,
			true,
			undefined,
			() => deps.readSettings()?.models?.[ROLE_SLOT.researcher]?.cacheRetention,
		);
	}
	const teacherSpec = resolveRoleSpec("teacher", settings);
	if (teacherSpec) {
		return piEngineForSpec(
			teacherSpec,
			true,
			undefined,
			() => deps.readSettings()?.models?.[ROLE_SLOT.teacher]?.cacheRetention,
		);
	}
	return undefined;
}

export function composeReadingSystemPrompt(kind: ReadingKind): string {
	const kindGuide: Record<ReadingKind, string> = {
		primer:
			"Write a clear, concise PRIMER introducing the essential terms, mental models, and notation before the learner enters the lesson. Put terms in dependency order with crisp 1–3 sentence definitions.",
		overview:
			"Write an OVERVIEW mapping the whole topic section by section. Show how the parts connect without fully deriving upcoming steps.",
		"deep-dive":
			"Write a focused DEEP DIVE explaining the mechanism, intuition, and subtle edge cases behind the target concept, passage, or mistake.",
		recap:
			"Write a structured RECAP consolidating what the session actually built, key takeaways, and common traps to keep in mind.",
		node:
			"Write a focused DEEP DIVE synthesizing the listed knowledge-map propositions and reasoning chains into a clean standalone reference.",
	};

	return [
		"You are Learn's reading writer. You produce calm, clear, standalone companion documents in Markdown (with LaTeX math when helpful).",
		kindGuide[kind],
		"Rules:",
		"- Start directly with the prose (or a brief intro). Do not repeat the document title as an H1 heading.",
		"- Never fabricate citations or URLs.",
		"- Never claim the learner has mastered anything; readings are optional enrichment, not assessment.",
		"- Respect the frozen snapshot below. When `upcoming` topics are listed, you may name them for orientation, but do not derive them prematurely.",
	].join("\n\n");
}

export function composeDiscussionSystemPrompt(): string {
	return [
		"You are Learn's reading companion. The learner is reading a companion document and selected a passage to ask about.",
		"Answer their question directly, clearly, and concisely in Markdown (with LaTeX math when helpful).",
		"Rules:",
		"- Stay anchored to the quoted passage and the reading context, while answering honestly if the learner asks to go a step deeper.",
		"- Do not modify the lesson plan, graph, or mastery state.",
		"- Do not fabricate URLs or sources.",
	].join("\n\n");
}

export function readingTaskText(input: {
	kind: ReadingKind;
	title: string;
	snapshot: ReadingSnapshot;
}): string {
	const s = input.snapshot;
	const sections: string[] = [`# Task\n\nTitle: ${input.title}\nKind: ${input.kind}`];

	if (s.request) {
		sections.push(`# Learner request\n\n${s.request}`);
	}
	if (s.mistake) {
		const m = s.mistake;
		sections.push(
			[
				"# Targeted mistake (deep dive)",
				`- Concept: ${m.concept} (${m.subject})`,
				`- Cause: ${m.cause}`,
				`- Why it happened: ${m.whyHappened}`,
				`- How to avoid: ${m.howToAvoid}`,
				...(m.problemStatement ? [`- Original problem: ${m.problemStatement}`] : []),
				...(m.topic ? [`- Topic: ${m.topic}`] : []),
				"",
				"Write a targeted deep dive that resolves the exact misconception/trap behind this mistake and shows a fresh worked contrast.",
			].join("\n"),
		);
	}
	if (s.pathNode) {
		sections.push(
			[
				"# Learning path node (pre-read primer)",
				`- Node ID: ${s.pathNode.id}`,
				...(s.pathNode.title ? [`- Title: ${s.pathNode.title}`] : []),
				...(s.pathNode.summary ? [`- Summary: ${s.pathNode.summary}`] : []),
			].join("\n"),
		);
	}
	if (s.topic) {
		sections.push(`# Topic\n\n${s.topic}`);
	}
	if (s.sessionTitle) {
		sections.push(`# Session\n\n${s.sessionTitle}`);
	}
	if (s.focus) {
		sections.push(`# Focus\n\n${s.focus.title}${s.focus.summary ? ` — ${s.focus.summary}` : ""}`);
	}
	if (s.passage) {
		sections.push(`# Selected passage\n\n> ${s.passage.replace(/\n/g, "\n> ")}`);
	}
	if (s.upcoming && s.upcoming.length > 0) {
		sections.push(
			`# Not yet reached in the lesson (name only — do not derive)\n\n${s.upcoming.map((t) => `- ${t}`).join("\n")}`,
		);
	}
	if (s.assessment) {
		sections.push(`# Learner baseline\n\n${s.assessment}`);
	}
	if (s.plan) {
		sections.push(`# Lesson plan\n\n${s.plan}`);
	}
	if (s.propositions && s.propositions.length > 0) {
		sections.push(
			`# Propositions\n\n${s.propositions.map((p) => `- **${p.name}** — ${p.statement}`).join("\n")}`,
		);
	}
	if (s.chains && s.chains.length > 0) {
		sections.push(`# Reasoning chains\n\n${s.chains.map((c) => `- ${c}`).join("\n")}`);
	}
	if (s.transcript) {
		sections.push(
			`# Session transcript${s.transcriptTrimmed ? " (trimmed to opening + recent stretch)" : ""}\n\n<transcript>\n${s.transcript}\n</transcript>`,
		);
	}

	return sections.join("\n\n");
}

export function discussionTaskText(
	reading: Pick<ReadingRecord, "title" | "kind" | "contentMd" | "snapshot">,
	discussion: Pick<ReadingDiscussionRecord, "passageQuote" | "messages">,
	question: string,
): string {
	const sections: string[] = [
		`# Reading\n\nTitle: ${reading.title} (${reading.kind})\n\n<reading>\n${reading.contentMd.trim()}\n</reading>`,
		`# Selected passage\n\n> ${discussion.passageQuote.replace(/\n/g, "\n> ")}`,
	];

	const prior = discussion.messages.slice(-12);
	if (prior.length > 0) {
		sections.push(
			`# Earlier messages in this passage thread\n\n${prior
				.map((m) => `**${m.role === "user" ? "Learner" : "Companion"}:** ${m.content}`)
				.join("\n\n")}`,
		);
	}

	sections.push(`# Learner's question\n\n${question}`);
	return sections.join("\n\n");
}

export interface ReadingRunnerDeps {
	store: ReadingsStore;
	/** Explicit engine injection seam (tests & custom callers). */
	engine?: PiEngine;
	/** Dynamic resolver using Learn's settings (used when `engine` is omitted). */
	resolveEngine?: () => PiEngine | undefined;
	/**
	 * Awaited before engine resolution. Production wiring refreshes the
	 * Antigravity catalog here (mirroring chat-handler's `prepareEngine`),
	 * so a cold catalog cannot make `piEngineForSpec` throw before the
	 * managed-ACP path in `runSubagent` ever gets the engine.
	 */
	prepareEngine?: () => Promise<void>;
	/** Offline native ACP fixture; analogous to an injected Pi stream. */
	runAcp?: RunAcpBinary;
	signal?: AbortSignal;
}

function pickEngine(deps: { engine?: PiEngine; resolveEngine?: () => PiEngine | undefined }): PiEngine | undefined {
	return deps.engine ?? deps.resolveEngine?.();
}

/**
 * Generates markdown content for a reading record and persists the result
 * strictly to `readings` (never touching Knowledge Graph or mastery tables).
 */
export async function runReadingGeneration(
	readingId: string,
	deps: ReadingRunnerDeps,
): Promise<ReadingRecord | null> {
	const existing = deps.store.get(readingId);
	if (!existing) return null;

	let engine: PiEngine | undefined;
	try {
		await deps.prepareEngine?.();
		engine = pickEngine(deps);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return deps.store.update(readingId, {
			status: "failed",
			errorText: message,
		});
	}
	if (!engine) {
		return deps.store.update(readingId, {
			status: "failed",
			errorText: modelsNotConfigured([ROLE_SLOT.researcher]).error,
		});
	}

	try {
		const result = await runSubagent([], {
			role: "researcher",
			engine,
			runAcp: deps.runAcp,
			systemPrompt: composeReadingSystemPrompt(existing.kind),
			prompt: readingTaskText({
				kind: existing.kind,
				title: existing.title,
				snapshot: existing.snapshot,
			}),
			maxTurns: 2,
			abortSignal: deps.signal,
		});
		const contentMd = result.text.trim();
		if (!contentMd) {
			return deps.store.update(readingId, {
				status: "failed",
				errorText: "Reading generator returned empty content.",
			});
		}
		return deps.store.update(readingId, {
			status: "ready",
			contentMd,
			errorText: null,
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return deps.store.update(readingId, {
			status: "failed",
			errorText: message,
		});
	}
}

/**
 * Generates a companion reply for a passage discussion thread and appends it
 * strictly to `reading_discussions` (never touching Knowledge Graph or mastery tables).
 */
export async function runPassageDiscussionReply(
	reading: ReadingRecord,
	discussion: ReadingDiscussionRecord,
	question: string,
	deps: ReadingRunnerDeps,
): Promise<ReadingDiscussionRecord | null> {
	await deps.prepareEngine?.();
	const engine = pickEngine(deps);
	if (!engine) {
		return deps.store.getDiscussion(discussion.id);
	}

	const result = await runSubagent([], {
		role: "researcher",
		engine,
		runAcp: deps.runAcp,
		systemPrompt: composeDiscussionSystemPrompt(),
		prompt: discussionTaskText(reading, discussion, question),
		maxTurns: 2,
		abortSignal: deps.signal,
	});
	const reply = result.text.trim();
	if (!reply) {
		return deps.store.getDiscussion(discussion.id);
	}
	return deps.store.appendDiscussionMessage(discussion.id, {
		role: "assistant",
		content: reply,
	});
}
