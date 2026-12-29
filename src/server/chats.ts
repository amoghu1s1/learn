import { extractionError, isChatExtractionRunning } from "../agent/subagents/extraction.ts";
import { coverageOf } from "../core/coverage.ts";
import { titleFromPrompt, type ChatRecord } from "../core/contracts.ts";
import { stores } from "./stores.ts";
import { projectNativePoseMessages } from "./antigravity-pose.ts";

export const { createChat, getChat } = stores.chatStore;
export const listChats = () => stores.chatStore.listChats(record => projectNativePoseMessages(record));
export { titleFromPrompt };
export { deleteChatSession, type ChatDeleteOutcome } from "./chat-deletion.ts";
export type { ChatDeleteMode, ChatDeletionStats } from "../core/graph-deletion.ts";

/** The per-session ring and popover read. Uncovered stays derived from the
 * fingerprinted transcript and its coverage ledger, never dual-tracked. */
export interface SessionCoverage {
	totalMessages: number;
	coveredCount: number;
	uncoveredCount: number;
	coveredTokens: number;
	uncoveredTokens: number;
	/** True while a chat-kind extraction run is registered or starting for this session. */
	running: boolean;
	/** ISO of the newest fold in this session's coverage rows; null before any. */
	lastFoldedAt: string | null;
	/** Last sanitized extraction failure for this session; null when clear. */
	lastError: string | null;
}

/** The per-session coverage block (see SessionCoverage). Null when the
 *  chat doesn't exist — callers own the 404. */
export async function sessionCoverage(chatId: string): Promise<SessionCoverage | null> {
	const record = stores.chatStore.getChat(chatId);
	if (!record) return null;
	return sessionCoverageOf(record);
}

/** Compute coverage for a native chat record against the graph coverage ledger. */
export function sessionCoverageOf(record: ChatRecord): SessionCoverage {
	const chatId = record.id;
	const entries = record.kind === "practice" ? [] : stores.coverage.read();
	const cov = coverageOf(record.messages, entries, chatId);
	let lastFoldedAt: string | null = null;
	for (const entry of entries) {
		if (entry.chatId !== chatId) continue;
		if (lastFoldedAt === null || entry.foldedAt > lastFoldedAt) lastFoldedAt = entry.foldedAt;
	}
	return {
		totalMessages: cov.slots.length,
		coveredCount: cov.coveredCount,
		uncoveredCount: cov.uncoveredCount,
		coveredTokens: cov.coveredTokens,
		uncoveredTokens: cov.uncoveredTokens,
		running: isChatExtractionRunning(chatId),
		lastFoldedAt,
		lastError: extractionError(chatId),
	};
}
