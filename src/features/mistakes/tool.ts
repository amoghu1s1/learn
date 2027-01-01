/**
 * Agent-facing tools for the Mistakes vertical slice:
 * - `propose_mistake`: creates a pending mistake card (never evidence until saved).
 *   - Practice: auto-enriches problem context from `foldPracticeLedger(getMessages())`.
 *   - Teach: enforces strict Teach bar (only post-teaching `quiz`/`explain` checks allowed;
 *     diagnostic `probe` and untaught `predict` turns are refused).
 * - `list_mistakes`: two-stage bounded read tool (`detail: "summary"` → `ids: [...]`).
 */
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";
import type { ChatKind } from "../../core/contracts/chat.ts";
import {
	cleanToolCallIds,
	isPracticePoseTool,
	PRACTICE_CONCLUDE_TOOL,
	type LhMessage,
} from "../../core/native-messages.ts";
import { foldPracticeLedger } from "../../core/practice-ledger.ts";
import { invalidInputResult } from "../../agent/tool-execute.ts";
import {
	listMistakesInputSchema,
	proposeMistakeInputSchema,
	type ListMistakesInput,
	type MistakeRecord,
	type MistakeSummaryItem,
	type ProposeMistakeInput,
} from "./contract.ts";
import type { MistakesStore } from "./store.ts";

export const PROPOSE_MISTAKE_TOOL = "propose_mistake";
export const LIST_MISTAKES_TOOL = "list_mistakes";

export interface TeachCheckGateResult {
	readonly allowed: boolean;
	readonly reason?: string;
	readonly originToolCallId?: string;
	readonly activeNodeId?: string;
}

const TEACH_GRADED_TOOLS = new Set(["quiz", "explain", "coding_question", "coding_problem", "probe", "recall"]);

function findToolCallArgs(
	messages: readonly LhMessage[],
	toolCallId: string,
): { name: string; args: Record<string, unknown> } | null {
	for (let i = messages.length - 1; i >= 0; i--) {
		const m = messages[i]!;
		if ((m as { role?: string }).role !== "assistant") continue;
		const assistant = m as AssistantMessage;
		for (const block of assistant.content) {
			if (block.type === "toolCall" && block.id === toolCallId) {
				return {
					name: block.name,
					args: (block.arguments ?? {}) as Record<string, unknown>,
				};
			}
		}
	}
	return null;
}

/**
 * Strict Teach bar:
 * - Only post-teaching graded checks (`quiz` / `explain`) are eligible.
 * - Diagnostic `probe` turns (or anything before `probe_done`) are blocked.
 * - Untaught `predict` questions (`args.type === "predict"` or `details.questionType === "predict"`) are blocked.
 */
export function evaluateStrictTeachBar(messages: readonly LhMessage[]): TeachCheckGateResult {
	const hasProbeDone = messages.some((m) => {
		if ((m as { role?: string }).role !== "toolResult") return false;
		const res = m as ToolResultMessage;
		return res.toolName === "probe_done" && !res.isError;
	});

	for (let i = messages.length - 1; i >= 0; i--) {
		const m = messages[i]!;
		if ((m as { role?: string }).role !== "toolResult") continue;
		const res = m as ToolResultMessage;
		if (res.isError) continue;
		if (!TEACH_GRADED_TOOLS.has(res.toolName)) continue;

		const details = (res.details ?? {}) as Record<string, unknown>;
		const call = findToolCallArgs(messages, res.toolCallId);
		const callArgs = call?.args ?? {};

		if (res.toolName === "probe" || !hasProbeDone) {
			return {
				allowed: false,
				reason:
					"propose_mistake is blocked on diagnostic probe turns. Only post-teaching graded checks (quiz/explain/coding_question) can propose mistakes.",
			};
		}

		const isPredict = callArgs.type === "predict" || details.questionType === "predict";
		if (isPredict) {
			return {
				allowed: false,
				reason:
					"propose_mistake is blocked on untaught predict turns. Predictions test prior intuition before teaching and are never mistakes.",
			};
		}

		if (
			res.toolName === "quiz" ||
			res.toolName === "explain" ||
			res.toolName === "coding_question" ||
			res.toolName === "coding_problem"
		) {
			const nodeId = typeof callArgs.nodeId === "string" && callArgs.nodeId.trim() ? callArgs.nodeId.trim() : undefined;
			return {
				allowed: true,
				originToolCallId: res.toolCallId,
				...(nodeId ? { activeNodeId: nodeId } : {}),
			};
		}

		return {
			allowed: false,
			reason: `propose_mistake requires a post-teaching quiz, explain, or coding_question check (found "${res.toolName}").`,
		};
	}

	return {
		allowed: false,
		reason:
			"propose_mistake is blocked because no post-teaching graded check (quiz/explain/coding_question) has been answered yet in this session.",
	};
}

export interface PracticeEnrichment {
	problemStatement?: string;
	nodeIds?: string[];
	topic?: string;
	rung?: string;
	missClass?: string;
	originToolCallId?: string;
}

/** Auto-enrich a Practice mistake draft from `foldPracticeLedger` + latest pose/conclude. */
export function extractPracticeEnrichment(messages: readonly LhMessage[]): PracticeEnrichment {
	const ledger = foldPracticeLedger(messages);
	const cleanIds = cleanToolCallIds(messages);

	let problemStatement: string | undefined;
	let nodeIds: string[] | undefined;
	let topic: string | undefined;
	let rung: string | undefined;
	let missClass: string | undefined;
	let originToolCallId: string | undefined;

	for (let i = messages.length - 1; i >= 0; i--) {
		const m = messages[i]!;
		if ((m as { role?: string }).role !== "assistant") continue;
		const assistant = m as AssistantMessage;
		for (let bi = assistant.content.length - 1; bi >= 0; bi--) {
			const block = assistant.content[bi]!;
			if (block.type !== "toolCall" || !cleanIds.has(block.id)) continue;
			const args = (block.arguments ?? {}) as Record<string, unknown>;

			if (block.name === PRACTICE_CONCLUDE_TOOL) {
				if (!originToolCallId) originToolCallId = block.id;
				if (!rung && typeof args.rung === "string" && args.rung.trim()) rung = args.rung.trim();
				if (!missClass && typeof args.missClass === "string" && args.missClass.trim()) {
					missClass = args.missClass.trim();
				}
				continue;
			}

			if (
				isPracticePoseTool(block.name) ||
				block.name === "coding_question" ||
				block.name === "coding_problem"
			) {
				if (!originToolCallId) originToolCallId = block.id;
				// Coding poses carry `question` (and/or `statement`).
				const statementArg = typeof args.statement === "string" && args.statement.trim() ? args.statement.trim() : null;
				const questionArg = typeof args.question === "string" && args.question.trim() ? args.question.trim() : null;
				if (!problemStatement && (statementArg || questionArg)) {
					problemStatement = statementArg ?? questionArg!;
				}
				if (!topic && typeof args.topic === "string" && args.topic.trim()) {
					topic = args.topic.trim();
				}
				if (!nodeIds && Array.isArray(args.target)) {
					const ids = args.target.filter((v): v is string => typeof v === "string" && v.length > 0);
					if (ids.length > 0) nodeIds = [...new Set(ids)];
				}
				if (!nodeIds && Array.isArray(args.nodeIds)) {
					const ids = args.nodeIds.filter((v): v is string => typeof v === "string" && v.length > 0);
					if (ids.length > 0) nodeIds = [...new Set(ids)];
				}
				if (!nodeIds && typeof args.nodeId === "string" && args.nodeId.trim()) {
					nodeIds = [args.nodeId.trim()];
				}
				if (problemStatement) break;
			}
		}
		if (problemStatement && rung) break;
	}

	if (!nodeIds && ledger.targets.length > 0) {
		nodeIds = ledger.targets.map((t) => t.id);
	}
	if (!topic && ledger.topics.length > 0) {
		topic = ledger.topics[ledger.topics.length - 1]?.name;
	}
	if (!rung) {
		const highest = [...ledger.targets, ...ledger.topics]
			.map((t) => t.highestRung)
			.filter((r): r is number => r !== null)
			.sort((a, b) => b - a)[0];
		if (highest !== undefined) rung = `R${highest}`;
	}

	return {
		...(problemStatement ? { problemStatement } : {}),
		...(nodeIds ? { nodeIds } : {}),
		...(topic ? { topic } : {}),
		...(rung ? { rung } : {}),
		...(missClass ? { missClass } : {}),
		...(originToolCallId ? { originToolCallId } : {}),
	};
}

function formatSummaryList(items: readonly MistakeSummaryItem[]): string {
	if (items.length === 0) return "No mistakes match those filters.";
	const lines = [`${items.length} mistake${items.length === 1 ? "" : "s"} (summary — call list_mistakes with ids: [...] for full notes):`];
	for (const item of items) {
		const topic = item.topic ? ` · ${item.topic}` : "";
		lines.push(`- ${item.id} · ${item.status} · ${item.subject} · ${item.cause}${topic}: ${item.concept}`);
	}
	return lines.join("\n");
}

function formatFullList(items: readonly MistakeRecord[]): string {
	if (items.length === 0) return "No mistakes found for those filters/ids.";
	const lines: string[] = [];
	for (const m of items) {
		const meta = [m.status, m.sourceKind, m.subject, m.cause, m.topic].filter(Boolean).join(" · ");
		lines.push(`### ${m.concept} (${m.id})`);
		lines.push(`Meta: ${meta}`);
		if (m.rung) lines.push(`Rung: ${m.rung}`);
		if (m.missClass) lines.push(`Miss class: ${m.missClass}`);
		if (m.problemStatement) lines.push(`Problem: ${m.problemStatement}`);
		lines.push(`Why it happened: ${m.whyHappened}`);
		lines.push(`How to avoid: ${m.howToAvoid}`);
		lines.push("");
	}
	return lines.join("\n").trim();
}

export interface MistakeToolDeps {
	readonly store: MistakesStore;
	readonly chatId: string;
	readonly kind: ChatKind;
	readonly getMessages: () => readonly LhMessage[];
	/** Learning-Path node linked to this chat (`learning_path_chats`), when
	 *  the wiring supplies it. Takes precedence over the Teach gate's active
	 *  node and fills Practice's otherwise-empty `pathNodeId`, so mistakes
	 *  logged in a Path session surface as Watchpoints (LP-C / P0 #8). */
	readonly getPathNodeId?: () => string | null | undefined;
}

/** Node id linked to `chatId` in `learning_path_chats`, or null when the chat
 *  is not a Learning Path child chat (or the table is absent). */
export function getPathNodeIdFromDb(
	db: { prepare: import("node:sqlite").DatabaseSync["prepare"] },
	chatId: string,
): string | null {
	try {
		const row = db
			.prepare("SELECT node_id FROM learning_path_chats WHERE chat_id = ?")
			.get(chatId) as { node_id?: unknown } | undefined;
		return typeof row?.node_id === "string" && row.node_id.trim() ? row.node_id : null;
	} catch {
		return null;
	}
}

export function createMistakeTools(deps: MistakeToolDeps): Record<string, AgentTool<any>> {
	const proposeTool: AgentTool<typeof proposeMistakeInputSchema> = {
		name: PROPOSE_MISTAKE_TOOL,
		label: PROPOSE_MISTAKE_TOOL,
		description:
			"Propose a candidate mistake card for the learner to Save, edit, or Dismiss. " +
			"In Practice, enriches problem context automatically from the session ledger. " +
			"In Teach, strictly allowed ONLY after a post-teaching graded check (quiz/explain) — never on probe or untaught predict turns.",
		parameters: proposeMistakeInputSchema,
		execute: async (_callId, raw) => {
			const input = raw as ProposeMistakeInput;
			const messages = deps.getMessages();

			const problems: string[] = [];
			if (!input.concept?.trim()) problems.push("concept must be non-empty");
			if (!input.whyHappened?.trim()) problems.push("whyHappened must be non-empty");
			if (!input.howToAvoid?.trim()) problems.push("howToAvoid must be non-empty");
			if (problems.length > 0) return invalidInputResult(PROPOSE_MISTAKE_TOOL, problems);

			if (deps.kind === "practice") {
				const enriched = extractPracticeEnrichment(messages);
				const record = deps.store.create({
					status: "pending",
					sourceKind: "practice",
					chatId: deps.chatId,
					originToolCallId: input.originToolCallId ?? enriched.originToolCallId ?? null,
					// Prefer the derived Learning Path chat link over any
					// model-supplied value; store.create also auto-links by chatId.
					pathNodeId: deps.getPathNodeId?.() ?? input.pathNodeId ?? null,
					subject: input.subject ?? "General",
					concept: input.concept,
					cause: input.cause,
					whyHappened: input.whyHappened,
					howToAvoid: input.howToAvoid,
					problemStatement: input.problemStatement ?? enriched.problemStatement ?? null,
					nodeIds: enriched.nodeIds ?? [],
					topic: input.topic ?? enriched.topic ?? null,
					missClass: input.missClass ?? enriched.missClass ?? null,
					rung: input.rung ?? enriched.rung ?? null,
				});
				return {
					content: [{ type: "text", text: `Proposed mistake card ${record.id} ("${record.concept}" · ${record.cause}). Wait for the learner to Save or Dismiss it.` }],
					details: record,
				};
			}

			if (deps.kind === "teach") {
				const gate = evaluateStrictTeachBar(messages);
				if (!gate.allowed) {
					return {
						content: [{ type: "text", text: gate.reason ?? "propose_mistake refused by strict Teach bar." }],
						details: { refused: true, reason: gate.reason },
						isError: true,
					};
				}
				const record = deps.store.create({
					status: "pending",
					sourceKind: "teach",
					chatId: deps.chatId,
					originToolCallId: input.originToolCallId ?? gate.originToolCallId ?? null,
					// Prefer derived chat link; never write the Teach plan slug
					// (gate.activeNodeId) into pathNodeId/nodeIds.
					pathNodeId: deps.getPathNodeId?.() ?? input.pathNodeId ?? null,
					subject: input.subject ?? "General",
					concept: input.concept,
					cause: input.cause,
					whyHappened: input.whyHappened,
					howToAvoid: input.howToAvoid,
					problemStatement: input.problemStatement ?? null,
					nodeIds: [],
					topic: input.topic ?? null,
					missClass: input.missClass ?? null,
					rung: input.rung ?? null,
				});
				return {
					content: [{ type: "text", text: `Proposed mistake card ${record.id} ("${record.concept}" · ${record.cause}). Wait for the learner to Save or Dismiss it.` }],
					details: record,
				};
			}

			return {
				content: [{ type: "text", text: `propose_mistake is not enabled in "${deps.kind}" sessions.` }],
				details: { refused: true },
				isError: true,
			};
		},
	};

	const listTool: AgentTool<typeof listMistakesInputSchema> = {
		name: LIST_MISTAKES_TOOL,
		label: LIST_MISTAKES_TOOL,
		description:
			"Read the learner's mistakes using a two-stage bounded query. " +
			"Stage 1: call with detail: 'summary' (default) to scan compact one-liners with IDs. " +
			"Stage 2: call with ids: [...] to read full notes for selected mistakes.",
		parameters: listMistakesInputSchema,
		execute: async (_callId, raw) => {
			const input = raw as ListMistakesInput;
			const limit = Math.min(50, Math.max(1, Math.trunc(input.limit ?? 20)));
			const filter = {
				query: input.query,
				subject: input.subject,
				cause: input.cause,
				status: input.status,
				sourceKind: input.sourceKind,
				chatId: input.chatId,
				pathNodeId: input.pathNodeId,
				ids: input.ids,
				limit,
			};

			if ((input.ids && input.ids.length > 0) || input.detail === "full") {
				const records = deps.store.list(filter);
				return {
					content: [{ type: "text", text: formatFullList(records) }],
					details: { detail: "full", count: records.length, items: records },
				};
			}

			const summaries = deps.store.listSummary(filter);
			return {
				content: [{ type: "text", text: formatSummaryList(summaries) }],
				details: { detail: "summary", count: summaries.length, items: summaries },
			};
		},
	};

	return {
		[PROPOSE_MISTAKE_TOOL]: proposeTool,
		[LIST_MISTAKES_TOOL]: listTool,
	};
}
