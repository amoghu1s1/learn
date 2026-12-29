import { closeLiveAcpSession } from "../agent/antigravity/acp-agent.ts";
import { abortExtraction, abortGraphChatExtraction, clearExtractionError, isChatExtractionRunning } from "../agent/subagents/extraction.ts";
import { isJobLive } from "../agent/subagents/aborts.ts";
import type { SavedChatRecord } from "../core/contracts.ts";
import { deleteChatTraces, type ChatDeleteMode, type ChatDeletionStats } from "../core/graph-deletion.ts";
import { deletionPending, reserveChatDeletion, type ChatDeletionReservation } from "./chat-deletion-reservation.ts";
import { SERVER_FEATURES } from "../features/server-registry.ts";
import { graphRevision } from "./graph.ts";
import { discardChatDeliveries } from "./jobs.ts";
import { stores } from "./stores.ts";
import { isTurnRunning } from "./turn-liveness.ts";
import { clearTurnFailure } from "./turn-runs.ts";

const WIND_DOWN_TIMEOUT_MS = 10_000;
const WIND_DOWN_POLL_MS = 50;

type Effect = "not_attempted" | "completed" | "possibly_partial";
interface ChatDeletionEntry {
	chatId: string;
	coverage: { status: Effect; removedRows: number; skipped: string[] };
	purge: Effect | "not_requested";
	source: "kept" | "deleted" | "delete_failed";
}
export interface DeletionReport {
	graph: Effect;
	chats: ChatDeletionEntry[];
}
export function deletionReport(chatIds: readonly string[]): DeletionReport {
	return { graph: "not_attempted", chats: chatIds.map(chatId => ({ chatId, coverage: { status: "not_attempted", removedRows: 0, skipped: [] }, purge: "not_requested", source: "kept" })) };
}

export class ChatDeletionError extends Error {
	constructor(message: string, public readonly status: 404 | 409 | 500 | 503, public readonly code: string,
		public readonly chatId?: string, public readonly jobIds?: string[], public readonly report?: DeletionReport) { super(message); }
}

export function runningWorkBlocker(chatId: string): ChatDeletionError | null {
	if (isTurnRunning(chatId)) return new ChatDeletionError("A turn is running in this session — try again when it finishes", 409, "turn_in_flight", chatId, []);
	// A legacy terminal result waiting for delivery is not running computation.
	const runningJobs = stores.jobStore.listJobs(chatId).filter(job => job.status === "running" && (!job.result || isJobLive(job.id)));
	return runningJobs.length ? new ChatDeletionError("Background jobs are still running in this session — try again when they finish", 409,
		"jobs_running", chatId, runningJobs.map(job => job.id)) : null;
}

export function extractionWindingDown(chatId: string): ChatDeletionError {
	return new ChatDeletionError("The session's extraction is still winding down — try again in a moment", 503, "extraction_winding_down", chatId);
}

async function windDown(chatIds: readonly string[]): Promise<void> {
	for (const id of chatIds) if (isChatExtractionRunning(id)) abortExtraction(id);
	const deadline = Date.now() + WIND_DOWN_TIMEOUT_MS;
	for (let active = chatIds.find(isChatExtractionRunning); active !== undefined; active = chatIds.find(isChatExtractionRunning)) {
		if (Date.now() > deadline) throw extractionWindingDown(active);
		await new Promise(resolve => setTimeout(resolve, WIND_DOWN_POLL_MS));
	}
}

export function requireDeletionReservation(chatIds: readonly string[]): ChatDeletionReservation {
	const reservation = reserveChatDeletion(chatIds);
	if (!reservation) throw new ChatDeletionError(deletionPending.error, 409, deletionPending.code);
	return reservation;
}

const notFound = (id: string) => new ChatDeletionError("No such session", 404, "not_found", id);

interface DeletePlan { chat: SavedChatRecord; entry: ChatDeletionEntry }

function requireCurrent(reservation: ChatDeletionReservation, chat: SavedChatRecord): SavedChatRecord {
	reservation.requireActive(chat.id);
	const current = stores.chatStore.getChat(chat.id);
	if (!current) throw notFound(chat.id);
	return current;
}

/** Single and folder deletion share reservation, wind-down and failure
 * semantics. */
export async function deleteReservedChats<T>(
	chatIds: readonly string[], _mode: ChatDeleteMode,
	beforeEffects: (pluginPurge: boolean) => (() => void) | undefined,
	finish: (plans: readonly DeletePlan[], reservation: ChatDeletionReservation, report: DeletionReport) => T | Promise<T>,
): Promise<T> {
	const reservation = requireDeletionReservation(chatIds);
	const report = deletionReport(chatIds);
	let releaseScope: (() => void) | undefined;
	try {
		const chats = chatIds.map(id => {
			const chat = stores.chatStore.getChat(id);
			if (!chat) throw notFound(id);
			const work = runningWorkBlocker(id);
			if (work) throw work;
			return chat;
		});
		// Latch Graph transport cancellation in the reservation's synchronous step.
		for (const id of chatIds) abortGraphChatExtraction(id);
		const plans: DeletePlan[] = chats.map((chat, index) => ({
			chat,
			entry: report.chats[index]!,
		}));
		await windDown(chatIds);
		releaseScope = beforeEffects(false);
		for (const plan of plans) {
			plan.chat = requireCurrent(reservation, plan.chat);
			const work = runningWorkBlocker(plan.chat.id);
			if (work) throw work;
			if (isChatExtractionRunning(plan.chat.id)) throw extractionWindingDown(plan.chat.id);
		}
		try { return await finish(plans, reservation, report); }
		catch (error) { throw deletionIoFailure(error, report); }
	} finally {
		releaseScope?.();
		reservation.release();
	}
}

export function deletionIoFailure(error: unknown, report: DeletionReport): ChatDeletionError {
	console.error("[deletion] host deletion could not finish:", error);
	return new ChatDeletionError("Could not finish source deletion. Some entries may already have been removed; refresh or retry.", 500,
		"deletion_failed", undefined, undefined, report);
}

export function markGraphDeletion<T>(report: DeletionReport, mutate: () => T): T {
	report.graph = "possibly_partial";
	const result = mutate();
	report.graph = "completed";
	return result;
}

/** Delete chat jobs, chat record, and associated session notes. */
export async function deleteReservedChatRecord(chat: SavedChatRecord, reservation: ChatDeletionReservation, entry: ChatDeletionEntry): Promise<number> {
	const requireActive = () => reservation.requireActive(chat.id);
	requireActive();
	if (entry.coverage.status === "not_attempted") {
		entry.coverage = { status: "completed", removedRows: 0, skipped: [] };
	}
	requireActive();
	const jobsRemoved = stores.jobStore.deleteJobsForChat(chat.id);
	if (!stores.chatStore.deleteChat(chat.id)) {
		entry.source = "delete_failed";
		throw new Error("Could not remove the selected session record");
	}
	entry.source = "deleted";
	for (const feature of SERVER_FEATURES) await feature.onDeleteChat?.(chat.id);
	// Retire local ownership only after a real unlink. Native CLI history is not application data.
	void closeLiveAcpSession(chat.id);
	discardChatDeliveries(chat.id);
	clearTurnFailure(chat.id);
	clearExtractionError(chat.id);
	return jobsRemoved;
}

export type ChatDeleteOutcome =
	| { ok: false; status: number; code: string; error: string; jobIds?: string[]; report?: DeletionReport }
	| { ok: true; mode: ChatDeleteMode; stats: ChatDeletionStats; jobsRemoved: number; graphRevision: number; report: DeletionReport };

export async function deleteChatSession(chatId: string, mode: ChatDeleteMode): Promise<ChatDeleteOutcome> {
	try {
		return await deleteReservedChats([chatId], mode, () => undefined, async ([plan], reservation, report) => {
			const stats = markGraphDeletion(report, () => deleteChatTraces(stores, chatId, mode));
			const jobsRemoved = await deleteReservedChatRecord(plan!.chat, reservation, plan!.entry);
			return { ok: true, mode, stats, jobsRemoved, graphRevision: graphRevision(), report };
		});
	} catch (error) {
		const outcome = error instanceof ChatDeletionError ? error : deletionIoFailure(error, deletionReport([chatId]));
		return { ok: false, status: outcome.status, code: outcome.code, error: outcome.message,
			...(outcome.jobIds ? { jobIds: outcome.jobIds } : {}), ...(outcome.report ? { report: outcome.report } : {}) };
	}
}
