import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { Usage } from "@earendil-works/pi-ai";
import {
	createArchitectAgent,
	createFreeAgent,
	createPracticeAgent,
	createProberAgent,
	createTeacherAgent,
	type AgentBuildOptions,
	type TeachingAgent,
} from "../agent/teacher-agent.ts";
import { piEngineForSpec, type DispatchTransportPolicy, type PiEngine } from "../agent/models.ts";
import { reconstructRequestCause } from "../core/native-messages.ts";
import { createJobRunner } from "../agent/subagents/runner.ts";
import { createExtractionPipeline } from "../agent/subagents/extraction.ts";
import { verifyPracticeProblem } from "../agent/subagents/practice-verifier.ts";
import { normalizePracticeMeta } from "../core/contracts/practice.ts";
import type { ModelRole } from "../../config.ts";
import {
	deliverJobResult,
	noteSteersDurable,
	reconcileUserSteers,
	registerLiveAgent,
	restoreUncommittedAutomatic,
	retainJobSteer,
	setJobRespawn,
	setTurnRunner,
	settleSteers,
	steerLiveChat,
	unregisterLiveAgent,
} from "./jobs.ts";
import { runPiTurn } from "./pi/ui-stream.ts";
import { NativeConfirmedInputs } from "./pi/native-confirmed-inputs.ts";
import { setFileAccessPolicy } from "../agent/tools/file-access.ts";
import { fileAccessPolicy } from "./file-access.ts";
import { collectToolCallIds } from "./pi/call-ids.ts";
import { providerEventNote } from "../agent/provider-events.ts";
import { effectiveSettings, stores } from "./stores.ts";
import { sessionShapeOf, type ConversationPhase } from "../core/session-kinds.ts";
import { searchAvailable, searchProvider } from "./search.ts";
import { prepareSubmissionImages, prepareSubmissionImageChannels, submissionImagePolicyKey } from "./submission-images.ts";
import { providerKeyPresent } from "./keys.ts";
import { ANTIGRAVITY_LEARNER_WRITE_FAILED, ANTIGRAVITY_PROVIDER } from "../core/contracts/antigravity.ts";
import { AcpLearnerWriteError, closeLiveAcpSession } from "../agent/antigravity/acp-agent.ts";
import { markUnsynchronizedNativePose, nativePoseError, NativePoseSettlementError, settleNativeResume } from "./antigravity-pose.ts";
import {
	extractionEnabled,
	graphToolsEnabled,
	resolveConversationSpec,
	resolveRoleSpec,
} from "../core/settings-resolution.ts";
import { modelsNotConfigured, providerKeyMissing as providerKeyMissingEnvelope, ROLE_SLOT, type ModelSlotName, type ProviderKeyMissing } from "../core/settings.ts";
import { beginTurn, endTurn, isTurnRunning } from "./turn-liveness.ts";
import { claimPreparingTurn, type TurnPreparation } from "./turn-preparation.ts";
import { chatDeletionReserved, deletionPendingResponse } from "./chat-deletion-reservation.ts";
import { applyParkedDismissal } from "./dismissal-park.ts";
import { savedSessionMemory } from "./session-query/evidence.ts";
import { clearForegroundTurnRequirement, registerTurn, rememberTurnFailure, requireForegroundTurn, settledTurnResponse, turnFailure, turnRequiresForeground, unregisterTurn } from "./turn-runs.ts";
import { normalizePracticeAppend, persistTurn, triggerExtraction, TurnPersistenceError } from "./turn-service.ts";
import { hasUnresolvedQuestion, isNeutralTailMarker, nativePoseSources, questionCallsOf } from "../core/native-messages.ts";
import { composeInstructions, type AgentSessionKind } from "../agent/teacher-agent.ts";
import { ensureCompacted, kickCompaction, effectiveThresholdTokens, compactionInFlight } from "./compaction.ts";
import { catalogContextLimits, refreshConnectionCatalog } from "./model-catalog.ts";
import { emit } from "../core/events.ts";
import { phaseAt3 } from "../core/phases.ts";
import { asAgentMessages, type LhMessage } from "../core/native-messages.ts";
import { QUERY_SESSIONS_TOOL, QUESTION_TOOLS } from "../core/pending.ts";
import {
	ChatInputError,
	assertNativeSubmissionTarget,
	failedResponseAtEnd,
	inputAppends,
	parseChatInput,
	questionRecoveryAppends,
	retryDrops, hasPendingAcpLearnerWriteFailure,
	type SubmissionOccurrence,
	type TurnInput,
} from "../core/input-events.ts";
import { steerDelivered } from "../core/contracts.ts";
import type { CallUsage, ChatRecord } from "../core/contracts.ts";
import { SERVER_FEATURES } from "../features/server-registry.ts";
import { getSideChatStore } from "../features/side-chats/index.ts";

/**
 * One chat turn over the server-owned native record. Framework-free (plain
 * Request/Response) so tests can drive it directly with a scripted faux
 * engine — the Next route handler in app/api/chat is a one-line wrapper.
 *
 * THE INPUT-EVENTS CONTRACT (Wave B, owner ruling 2026-09-26): POST /api/chat
 * carries {chatId, input} — one explicit event (text / answer / verdict /
 * continue), never a client transcript. The server owns the record; this
 * module is the TURN COMPOSITION ROOT: it turns the event into native
 * record appends (core/input-events.ts), builds the agent from the record
 * (the record IS the agent state — state.messages = record.messages,
 * continue()), and runs the turn as a background object (pi/ui-stream.ts).
 * Wake-pipeline steers ride the same composition (TurnInput's steer kind).
 *
 * THE SAME COMPOSITION serves both entry points: client requests and the
 * wake pipeline's server-side steers (src/server/jobs.ts) — one code path
 * for write-ahead persistence, turn liveness, and the turn services.
 */

/** Fresh check only at new background-run admission; never cancel a run
 * already in progress when the opt-in is switched off. */
function connectionBackgroundAllowed(provider: string): boolean {
	return provider !== ANTIGRAVITY_PROVIDER || providerKeyPresent(provider);
}

function settlementErrorText(error: unknown): string {
	return error instanceof TurnPersistenceError || error instanceof NativePoseSettlementError ? error.message : "An error occurred.";
}

/** A final learner result can wake a whole tool batch, not just its call.
 * Supply exact source occurrences and already-saved results to ACP; the new
 * result stays in current input, outside the bounded historical handoff. */
function nativeAnswerBatch(messages: readonly LhMessage[], input: TurnInput, appends: readonly LhMessage[]) {
	const submitted = appends[0];
	if (appends.length !== 1 || submitted?.role !== "toolResult") return;
	let target: SubmissionOccurrence | undefined;
	if (input.type === "answer") {
		const pending = questionCallsOf(messages).find(call => call.status === "answerable");
		if (pending?.toolCallId === submitted.toolCallId && pending.tool === submitted.toolName) {
			target = { messageId: pending.messageId, contentIndex: pending.contentIndex, toolCallId: pending.toolCallId, toolName: pending.tool };
		}
	}
	if (!target) return;
	const ownerAt = messages.findIndex(message => message.id === target.messageId);
	const owner = messages[ownerAt];
	if (owner?.role !== "assistant") return;

	const tail = messages.slice(ownerAt + 1);
	const end = tail.findIndex(message => message.role !== "toolResult" && !isNeutralTailMarker(message));
	const adjacent = end < 0 ? tail : tail.slice(0, end);
	const calls: SubmissionOccurrence[] = [];
	const resultMessageIds: string[] = [];
	for (const [contentIndex, call] of owner.content.entries()) {
		if (call.type !== "toolCall") continue;
		const occurrence = { messageId: owner.id, contentIndex, toolCallId: call.id, toolName: call.name };
		if (occurrence.messageId === target.messageId && occurrence.contentIndex === target.contentIndex && occurrence.toolCallId === target.toolCallId && occurrence.toolName === target.toolName) {
			calls.push(occurrence);
			continue;
		}
		const results = adjacent.filter(result => result.role === "toolResult" && result.toolCallId === call.id && result.toolName === call.name &&
			(result.isError || !(QUESTION_TOOLS as readonly string[]).includes(call.name) || result.details != null));
		if (results.length !== 1 || owner.content.some((other, index) => index !== contentIndex && other.type === "toolCall" && other.id === call.id && other.name === call.name)) continue;
		calls.push(occurrence);
		resultMessageIds.push(results[0]!.id);
	}
	return { calls, resultMessageIds };
}

const jobRunner = createJobRunner({
	chatStore: stores.chatStore,
	jobStore: stores.jobStore,
	deliver: deliverJobResult,
	// BYOK (owner, 2026-09-22): job engines resolve the chain — role
	// override → slot → NOTHING — read FRESH per job (a settings PUT
	// between dispatch and spawn lands); an empty chain flows through as
	// undefined and the runner refuses the spawn honestly.
	engineFor: resolveEngine,
	prepareEngine: (role) => resolveStageProvider(role) === ANTIGRAVITY_PROVIDER
		? refreshConnectionCatalog(ANTIGRAVITY_PROVIDER) : undefined,
	// Key-presence gate (provider-key interlude, 2026-09-25): the runner
	// reads the resolved engine's provider and asks THIS check (the agent
	// layer may not read the key store); a missing key refuses the spawn
	// with the 503-envelope family instead of dying mid-run.
	providerKeyMissing: (provider, tier) =>
		providerKeyPresent(provider) ? null : providerKeyMissingEnvelope(provider, [tier]),
	// Search port wave (2026-09-20): the researcher's web_search runs on the
	// injected port — resolved FRESH per job (key rotations land immediately).
	// null = honestly unavailable; the dispatch-level drop (below) uses the
	// same signal so keyless servers never see the research tool at all.
	searchProvider,
});
/** The app's ONE extraction pipeline instance — both front doors share it:
 *  quiz-triggered session runs (turn-service) and notes imports
 *  (/api/graph/import) hit the same single-flight registry. */
export const extraction = createExtractionPipeline({
	...stores,
	canRunChatExtraction: (chatId) => !chatDeletionReserved(chatId),
	getChunkTokens: () => effectiveSettings().graph.extractionChunkTokens,
	stageProvider: (role) => resolveStageProvider(role),
	prepareStages: () => {
		const providers = [resolveStageProvider("extractor"), resolveStageProvider("auditor")];
		// Do not contact a catalog when one stage has no configured model.
		if (providers.some((provider) => !provider)) return undefined;
		if (!providers.includes(ANTIGRAVITY_PROVIDER)) return undefined;
		return refreshConnectionCatalog(ANTIGRAVITY_PROVIDER);
	},
	// BYOK (owner, 2026-09-22): the extraction stages resolve the chain —
	// role override → slot → NOTHING — read FRESH per stage call; an empty
	// chain flows through as undefined and the pipeline refuses the run
	// with the typed ModelsNotConfiguredError. Direct test values still win.
	engineFor: resolveEngine,
	// Key-presence gate (provider-key interlude, 2026-09-25): same check
	// the job runner gets — a stage engine whose provider key is gone
	// refuses BEFORE any batch runs (the typed throw), never mid-run.
	providerKeyMissing: (provider, tier) =>
		providerKeyPresent(provider) ? null : providerKeyMissingEnvelope(provider, [tier]),
});


// Wake-pipeline wiring (contracts.ts "THE ASYNC PROTOCOL" §4): the pipeline
// delivers its steers through THIS composition root (one event: the steer
// marker, appended natively under the turn claim), and crash recovery
// re-spawns orphaned sub-agent loops through THIS runner.
setTurnRunner(async (chatId, input, canDeliver) => {
	const res = await handleChatInput(chatId, input, undefined, canDeliver);
	// Drive the stream to completion server-side — nobody else will read it,
	// and onFinish (persist, extraction, endTurn) only runs when it drains.
	await res.arrayBuffer().catch(() => undefined);
	return res.status;
});
/** The settings-resolved engine for one role — BYOK (owner, 2026-09-22):
 *  the chain (role override → slot → NOTHING) may end empty, and undefined
 *  flows through to the per-need refusal gates (runner/extraction), read
 *  FRESH so a settings PUT between dispatch and spawn lands. */
function resolveStageProvider(role: ModelRole): string | undefined {
	return resolveRoleSpec(role, stores.settingsStore.readSettings())?.provider;
}

function resolveEngine(role: ModelRole, assertDispatch?: () => void, sessionSignal?: AbortSignal, transportPolicy?: DispatchTransportPolicy): PiEngine | undefined {
	const spec = resolveRoleSpec(role, stores.settingsStore.readSettings());
	return spec ? piEngineForSpec(spec, true, undefined, retentionForSlot(ROLE_SLOT[role]), assertDispatch, sessionSignal, transportPolicy) : undefined;
}

/** Slot policy is independent of model overrides. Read fresh per operation,
 * including parked conversations, background loops and compaction. */
function retentionForSlot(slot: ModelSlotName) {
	return () => stores.settingsStore.readSettings()?.models?.[slot]?.cacheRetention;
}

setJobRespawn((jobId, canUseSession, sessionSignal) => void jobRunner.runJob(jobId, undefined, canUseSession, sessionSignal));
// The learner-filesystem policy (file-access wave): every tool registry is
// built in this composition root, so the seam is installed here — the
// tools read it fresh per call (allowed folders + the app's private paths).
setFileAccessPolicy(fileAccessPolicy);

/** The route-facing entry: parse {chatId, input} and run one turn. */
export async function handleChatRequest(
	req: Request,
	buildAgent?: (opts: AgentBuildOptions & { teaching: boolean; phase: ConversationPhase }) => TeachingAgent,
): Promise<Response> {
	let body: { chatId?: unknown; input?: unknown } | null;
	try {
		body = await req.json();
	} catch {
		return Response.json({ error: "Invalid JSON body" }, { status: 400 });
	}
	if (body === null) return Response.json({ error: "Invalid JSON body" }, { status: 400 });
	const chatId = typeof body.chatId === "string" ? body.chatId : "";
	if (!chatId) return Response.json({ error: "Unknown chat" }, { status: 404 });
	let input: TurnInput;
	try {
		input = parseChatInput(body.input);
	} catch (err) {
		if (err instanceof ChatInputError) {
			return Response.json({ error: err.message }, { status: 400 });
		}
		throw err;
	}
	return handleChatInput(chatId, input, buildAgent);
}

/**
 * The turn composition: one input event → native record appends → one
 * agent turn as a background object. Also the wake pipeline's entry
 * (TurnInput's steer kind appends the marker under the same claim).
 */
/** The session's composed system prompt size (compaction's estimate). */
function sessionPromptTokens(kind: "teach" | "practice" | "architect", switches: Record<string, boolean>, evidenceEnabled: boolean): number {
	const agentKind = kind === "practice" ? "practice" : kind === "architect" ? "architect" : "teacher";
	const prompt = composeInstructions(agentKind, switches, evidenceEnabled);
	return Math.ceil(prompt.length / 4);
}

function turnPhaseOf(kind: "teach" | "practice" | "architect", shape: "teaching" | "practice", messages: readonly LhMessage[]): ConversationPhase {
	if (kind === "architect") return "architect";
	if (shape === "practice") return "practice";
	const pseudo = messages.map((m) => ({
		parts: m.role === "assistant" ? m.content.filter((b) => b.type === "toolCall").map((b) => ({ type: `tool-${b.name}`, state: "output-available", input: b.arguments }))
			: m.role === "toolResult" ? [{ type: `tool-${m.toolName}`, state: m.isError ? "output-error" : "output-available", output: m.details }]
			: [],
	}));
	const p = phaseAt3(pseudo);
	return p === "probe" ? "probe" : "teach";
}

function agentSessionKind(kind: "teach" | "practice" | "architect"): AgentSessionKind {
	return { id: kind };
}

export async function handleChatInput(
	chatId: string,
	input: TurnInput,
	buildAgent?: (opts: AgentBuildOptions & { teaching: boolean; phase: ConversationPhase }) => TeachingAgent,
	canDeliverWake?: () => boolean,
): Promise<Response> {
	const saved = stores.chatStore.getChat(chatId);
	const unknownChat = () => Response.json({ error: "Unknown chat" }, { status: 404 });
	if (!saved) return unknownChat();
	if (chatDeletionReserved(chatId)) return deletionPendingResponse();
	const nativeKind: "teach" | "practice" | "architect" =
		saved.kind === "practice" ? "practice" : saved.kind === "architect" ? "architect" : "teach";
	const bindingCurrent = (current: ChatRecord | null) => canDeliverWake?.() !== false && !!current && current.createdAt === saved.createdAt && current.kind === saved.kind;
	const sessionSignal: AbortSignal | undefined = undefined;
	const canUseSession: (() => boolean) | undefined = undefined;
	const assertSessionDispatch: (() => void) | undefined = undefined;
	const bindingChanged = () => Response.json({ error: "The saved session changed." }, { status: 409 });
	const shape = sessionShapeOf(nativeKind);
	if (chatDeletionReserved(chatId)) return deletionPendingResponse();
	const initialRecord = stores.chatStore.getChat(chatId);
	if (!initialRecord) return unknownChat();
	if (chatDeletionReserved(chatId)) return deletionPendingResponse();
	if (!bindingCurrent(initialRecord)) return bindingChanged();
	let record = initialRecord;
	const backgroundInput = input.type === "continue" || input.type === "steers";
	const failedLearnerWake = () => Response.json({ error: ANTIGRAVITY_LEARNER_WRITE_FAILED }, { status: 403 });
	if (backgroundInput && hasPendingAcpLearnerWriteFailure(record.messages)) return failedLearnerWake();

	const capturedSession = { createdAt: record.createdAt, kind: record.kind };
	const freshSubmission = input.type === "text" || input.type === "thinking" || input.type === "practice-structured-submit" || input.type === "answer";
	const nativePoseAdmission = (candidate: typeof record) => {
		if (!freshSubmission) return;
		return nativePoseError(candidate);
	};
	const preliminaryPoseError = nativePoseAdmission(record);
	if (preliminaryPoseError) return Response.json({ error: preliminaryPoseError }, { status: 409 });
	try {
		if (input.type !== "steers") assertNativeSubmissionTarget(record.messages, input);
	}
	catch (err) {
		if (err instanceof ChatInputError) return Response.json({ error: err.message }, { status: 400 });
		throw err;
	}

	// Refuse an ineligible Retry before catalog refresh, compaction, or any
	// turn/write effects. Revalidate after the awaited gates below too.
	if (input.type === "retry") {
		try {
			retryDrops(record.messages);
		} catch (err) {
			if (err instanceof ChatInputError) return Response.json({ error: err.message }, { status: 400 });
			throw err;
		}
	}

	if (input.type === "retry-question") {
		try { questionRecoveryAppends(record.messages, input); }
		catch (err) {
			if (err instanceof ChatInputError) return Response.json({ error: err.message }, { status: 400 });
			throw err;
		}
	}

	// THE UNIVERSAL TURN GATE (BYOK, owner, 2026-09-22): a turn needs the
	// CONVERSATION chain — the chat's own model override over the strong
	// slot — and there is no factory floor; when both are empty the turn
	// refuses honestly with the machine-readable 503 envelope (new sessions
	// and continuing ones alike — wake-pipeline turns ride this same path).
	// Placement is deliberate: BEFORE beginTurn (no liveness effects), the
	// write-ahead persist (nothing durable changes), and every downstream
	// resolution (jobs/extraction gate per-need on their own tiers).
	const effective = effectiveSettings();
	const conversation = resolveConversationSpec(record.settings, effective.models.strong);
	if (!conversation) {
		const envelope = modelsNotConfigured(["strong"]);
		console.info(`[chat ${chatId}] turn refused — ${JSON.stringify(envelope)}`);
		return Response.json(envelope, { status: 503 });
	}

	// THE KEY-PRESENCE GATE (provider-key interlude, owner, 2026-09-25): a
	// pinned model is not enough — its PROVIDER's key must be present, or
	// the turn dies mid-stream masked to a generic error. Truth is env-first
	// (providerKeyPresent reads what pi-ai would read at request time), so
	// an env-shadowed key passes. Same placement discipline as the models
	// gate: BEFORE beginTurn (no liveness effects) and the write-ahead
	// persist (nothing durable changes); wake-pipeline turns ride the same
	// path. The affected tier is strong — the conversation chain's own tier
	// (a chat.model override still resolves through it).
	if (conversation.provider === ANTIGRAVITY_PROVIDER) await refreshConnectionCatalog(conversation.provider);
	const refreshed = stores.chatStore.getChat(chatId);
	if (!refreshed) return Response.json({ error: "Unknown chat" }, { status: 404 });
	const poseError = nativePoseAdmission(refreshed);
	if (poseError) return Response.json({ error: poseError }, { status: 409 });
	if (!providerKeyPresent(conversation.provider)) {
		const envelope = providerKeyMissingEnvelope(conversation.provider, ["strong"]);
		console.info(`[chat ${chatId}] turn refused — ${JSON.stringify(envelope)}`);
		return Response.json(envelope, { status: 503 });
	}

	// THE COMPACTION GATE (owner round 14, 2026-10-05 — the structural
	// ruling: NOTHING model-facing for this chat interleaves with a
	// running compaction): await any in-flight compaction (the settle
	// kick usually finished inside the learner's answer pause), and if
	// the record is STILL over threshold, compact synchronously — this
	// request waits. Skipped under tests (the extraction precedent);
	// placement mirrors the BYOK/key gates — BEFORE appends and
	// beginTurn, no liveness effects — and the record re-reads after
	// because compaction appends the marker.
	const callPurpose = { background: input.type === "steers" || (input.type === "continue" && reconstructRequestCause(record.messages) !== "foreground") };
	let conversationEngine: PiEngine;
	let compactionEngine: PiEngine;
	try {
		conversationEngine = piEngineForSpec(conversation, () => callPurpose.background, undefined, retentionForSlot("strong"));
		compactionEngine = conversation.provider === ANTIGRAVITY_PROVIDER ? conversationEngine : piEngineForSpec(conversation, true, undefined, retentionForSlot("strong"), assertSessionDispatch, sessionSignal);
	}
	catch { return Response.json({ error: "The selected model is unavailable." }, { status: 503 }); }
	const capturedPolicy = submissionImagePolicyKey(conversationEngine);
	const capturedConversation = JSON.stringify(conversation);
	try {
		switch (input.type) {
			case "text": case "thinking":
				input = { ...input, images: await prepareSubmissionImages(input.images, conversationEngine) };
				break;
			case "answer":
				break;
		}
	} catch (err) {
		if (err instanceof ChatInputError) return Response.json({ error: err.message }, { status: 400 });
		throw err;
	}
	const modelIdForCompaction = `${conversationEngine.model.provider}:${conversationEngine.model.id}`;
	const contextWindow = catalogContextLimits().get(modelIdForCompaction);
	const thresholdTokens = effectiveThresholdTokens(effective.compaction?.thresholdTokens, contextWindow);
	const systemPromptTokens = sessionPromptTokens(nativeKind, effective.agent.prompts, effective.agent.tools[QUERY_SESSIONS_TOOL] !== false);
	const estimateModel = effective.compaction.includeReasoning ? conversationEngine.model : undefined;
	const nativeConversation = !buildAgent && conversation.provider === ANTIGRAVITY_PROVIDER;
	const writeOptions = nativeConversation ? { nativeSettlement: true } : undefined;
	const settleDismissal = () => applyParkedDismissal(stores.chatStore, chatId, writeOptions);
	await ensureCompacted(
		{
			chatStore: stores.chatStore,
			engine: compactionEngine,
			canStart: () => !chatDeletionReserved(chatId) && !isTurnRunning(chatId) && connectionBackgroundAllowed(conversation.provider),
			modelId: modelIdForCompaction,
			kind: turnPhaseOf(nativeKind, shape, record.messages),
			includeReasoning: effective.compaction.includeReasoning,
			thresholdTokens,
			systemPromptTokens,
		},
		chatId,
	);
	const compactedRecord = stores.chatStore.getChat(chatId);
	if (!compactedRecord) return unknownChat();
	if (!bindingCurrent(compactedRecord)) return bindingChanged();
	record = compactedRecord;
	// Never send the visible failed input without a learner action, even
	// after a turn-less dismissal. An existing job wake parks on 403.
	if (backgroundInput && hasPendingAcpLearnerWriteFailure(record.messages)) return failedLearnerWake();
	// Final admission seam: every image/preflight await is over. Resolve via
	// the SAME conversation chain, never a parallel role catalog. No await
	// may intervene before the save-only write or beginTurn/write below.
	const staleSubmission = () => Response.json({ code: "submission-stale", error: "The submission target or selected model changed. Your input has been kept." }, { status: 412 });
	const submissionIsCurrent = (checkModel = true) => {
		if (!freshSubmission) return true;
		if (record.createdAt !== capturedSession.createdAt || record.kind !== capturedSession.kind || nativePoseAdmission(record)) return false;
		try {
			if (checkModel) {
				const spec = resolveConversationSpec(record.settings, effectiveSettings().models.strong);
				if (!spec || JSON.stringify(spec) !== capturedConversation) return false;
				const checked = piEngineForSpec(spec, () => callPurpose.background, undefined, retentionForSlot("strong"));
				if (submissionImagePolicyKey(checked) !== capturedPolicy || checked.level !== conversationEngine.level) return false;
			}
			if (input.type !== "steers") assertNativeSubmissionTarget(record.messages, input);
		} catch { return false; }
		return true;
	};
	if (!submissionIsCurrent()) return staleSubmission();
	// Recompute Retry eligibility on current truth, still before beginTurn.
	// A compaction marker or another writer may have landed during awaits.
	// These omissions affect ONLY the agent context, never the saved record.
	let retryOmissions = new Set<string>();
	if (input.type === "retry") {
		try {
			retryOmissions = retryDrops(record.messages);
		} catch (err) {
			if (err instanceof ChatInputError) return Response.json({ error: err.message }, { status: 400 });
			throw err;
		}
	}

	// The input's native appends (pure; the honest 400 for an answer with no
	// pending question call). Computed BEFORE beginTurn so a refused input
	// leaves no liveness effects; read against the CURRENT record. Wave C:
	// the idle wake carries EVERY queued marker (steerDelivered filters a
	// re-fire of an already-landed one) - with claimSteers gone, this wake
	// input is the only steer appender; in-run delivery rides pi's own
	// follow-up queue and never builds an input event at all.
	let preparation: TurnPreparation | undefined;
	let turnClaimed = false;
	let handedOff = false;
	let inputSaved = false;
	const releaseOwnership = () => {
		if (preparation) preparation.finish();
		else { endTurn(chatId); unregisterTurn(chatId); }
	};
	// The entire owned region includes grading, persistence and construction.
	// Every pre-handoff exit closes waiting views and releases its own claim.
	try {
	let appends;
	try {
		if (chatDeletionReserved(chatId)) return deletionPendingResponse();
		if (compactionInFlight(chatId))
			return Response.json({ error: "A turn is already running for this session" }, { status: 409 });
		appends = input.type === "steers"
			? input.steers.filter((s) => !steerDelivered(record.messages, s.id))
			: inputAppends({ ...record, shape }, input);
	} catch (err) {
		if (err instanceof ChatInputError) {
			return Response.json({ error: err.message }, { status: 400 });
		}
		throw err;
	}

	// THE PARALLEL-QUESTION GATE (owner, 2026-10-03 — the deepseek parallel
	// batch incident): an answer that leaves a SIBLING question dangling
	// defers its wake. The dock advances to the next question (the client's
	// optimistic result + record-changed carry the view); the LAST answer
	// fires the one reaction turn with every result ADJACENT to its calling
	// assistant message — the provider shape law (a tool result appended
	// after an intervening assistant message is rejected, which stranded
	// the sibling question permanently pre-fix). Nothing else can generate
	// while a question dangles (job wakes wait, continuation folds refuse,
	// the composer gates), so adjacency holds by construction.
	if (input.type === "answer" && hasUnresolvedQuestion([...record.messages, ...appends])) {
		const merged = [...record.messages, ...appends];
		try { stores.chatStore.saveMessages(chatId, merged, writeOptions); inputSaved = true; }
		catch (err) {
			console.error(`[chat ${chatId}] write-ahead persist failed:`, err);
			return new Response("Your input could not be saved. Please try again.", { status: 500 });
		}
		emit("record-changed", { chatId });
		return settledTurnResponse(); // the cheap terminal — no beginTurn, no turn
	}

	// A job wake or browser continuation may have entered preflight before
	// an overlapping lesson refused replay. Gate both at actual turn entry.
	const automaticTurn = input.type === "steers" || input.type === "continue";
	if (automaticTurn && turnRequiresForeground(chatId)) {
		if (input.type === "steers") return Response.json({ error: "Automatic follow-up remains deferred in its queue." }, { status: 403 });
		const saved = stores.chatStore.getChat(chatId);
		const refusal = saved && failedResponseAtEnd(saved.messages)?.errorMessage;
		return new Response(refusal ?? turnFailure(chatId) ?? "Switch this lesson to another provider to continue.", { status: 403 });
	}

	// One turn per chat, ever. A second request while a turn runs means a
	// stale/remounted client raced a live one — letting it through would
	// double-run the teacher and clobber the first turn's persist.
	if (!preparation && !beginTurn(chatId)) {
		console.info(`[chat ${chatId}] turn already in flight — request rejected`);
		return Response.json({ error: "A turn is already running for this session" }, { status: 409 });
	}

	turnClaimed = true;

	// Write-ahead persistence: the input's native appends go on disk BEFORE
	// the turn starts - the learner's answer is durable the instant the
	// request arrives, and any remount, second tab, or server crash reads
	// truth instead of the pre-answer record. (Wave C: the wake's markers
	// ride this same write-ahead - the pump de-queued them at fire, so this
	// is the ONLY copy ever appended.)
	const merged = [...record.messages, ...appends];
	// Retry preserves every persisted attempt. Pi needs a non-assistant
	// tail to start continue(), so its temporary history omits the trailing
	// failures only. Count that SAME temporary prefix at settlement, or the
	// retained failures would make persistTurn skip genuinely new output.
	const agentMessages = input.type === "retry" ? merged.filter((m) => !retryOmissions.has(m.id)) : merged;
	const assertNativeWork: (() => void) | undefined = undefined;
	const guardedAutomatic = !!assertNativeWork && (input.type === "continue" || input.type === "steers");
	const nativeAdmission = guardedAutomatic && input.type === "steers" ? Promise.withResolvers<boolean>() : undefined;
	let persistBaseCount = guardedAutomatic ? record.messages.length : agentMessages.length;
	try {
		// Other providers append to the canonical record without mutating its
		// native session. Keep the saved hint; AGY re-proves it before reuse.
		if (!buildAgent && conversation.provider !== ANTIGRAVITY_PROVIDER) void closeLiveAcpSession(chatId);
		if (!guardedAutomatic) {
			stores.chatStore.saveMessages(chatId, merged, writeOptions);
			inputSaved = true;
		}
	} catch (err) {
		console.error(`[chat ${chatId}] write-ahead persist failed:`, err);
		return new Response("Your input could not be saved. Please try again.", { status: 500 });
	}
	// Visibility bookkeeping is not the canonical save. Its failure must
	// neither misreport a saved input as lost nor prevent the turn running.
	try {
		if (!guardedAutomatic) noteSteersDurable(chatId, merged);
	} catch (err) {
		console.error(`[chat ${chatId}] input visibility bookkeeping failed:`, err);
	}

	// MONEY CHANNEL (wave 4): one collector per request, fed by the agent's
	// message_end events. Every model call's usage lands in the chat record's
	// append-only turns log at onFinish — idempotent per turn id.
	const turnUsageId = crypto.randomUUID();
	const steps: CallUsage[] = [];
	const collectUsage = (usage: Usage) => {
		steps.push({
			inputTokens: usage.input,
			outputTokens: usage.output,
			cacheReadTokens: usage.cacheRead,
			cacheWriteTokens: usage.cacheWrite,
			cacheWrite1hTokens: usage.cacheWrite1h ?? 0,
			// Optional in pi's Usage — persisted as 0, never dropped.
			reasoningTokens: usage.reasoning ?? 0,
		});
	};

	// AGENT CONSTRUCTION BRANCH (docs/archive/probe-teach-split.md §2): the transcript
	// is the seam — a probe_done call in the record means the probe is
	// concluded: build the TEACHER (planning + the full toolset). Otherwise
	// the session is still probing: build the PROBER (quiz/ask + probe_done).
	// Both share this whole composition (write-ahead persist, liveness,
	// steers, usage, extraction) — only the agent differs.
	const phase = turnPhaseOf(nativeKind, shape, agentMessages);
	const teaching = phase === "teach";
	// BYOK (owner, 2026-09-22): the conversation chain was resolved by the
	// turn gate above (chat.model override → strong slot → refused) — the
	// engine build is pure from here; thinking levels clamp natively.
	// (Built once above the compaction gate; reused verbatim.)
	const engine = conversationEngine;
	// Provider-qualified stamp (model slots wave): matches the price table's
	// provider:id keys.
	const modelId = `${engine.model.provider}:${engine.model.id}`;
	// Tests inject a factory: the agent is stateless per turn, so each
	// request builds a fresh one off the record — the factory mirrors that
	// seam exactly. Wave B: the record IS the agent state (native messages;
	// the record's id field strips at the wire in toLlmMessages).
	// CROSS-STREAM SEAM (P2 reconciliation, 2026-09-19): `toolToggles`
	// rides the build opts as the user-level DELTA map (absent key =
	// enabled). The main-session query port is injected here, never in the
	// side-chat or background composition paths.
	const nativeAcp = nativeConversation;
	const nativeInputs = nativeAcp ? new NativeConfirmedInputs(guardedAutomatic ? record.messages : agentMessages) : undefined;
	let nativeWorkRevoked = false;
	let guardedNativeOutput = guardedAutomatic;
	let foregroundNativeCount = 0;
	const rememberForegroundPrefix = (prefix?: readonly AgentMessage[]) => {
		if (prefix) foregroundNativeCount = prefix.filter(message => (message as { role: string }).role !== "system").length;
	};
	const allowNativePublication = () => !nativeWorkRevoked;
	const nativeInputStart = () => {
		const savedCount = agentMessages.length - appends.length;
		// A deferred practice dismissal can append a synthetic conclude call.
		// Render its call in the handoff and keep the result with current input.
		const generatedCall = appends.findLastIndex(message => message.role === "assistant");
		// Retry/Continue already have their runnable input on disk. Keep the
		// restored tail, including its whole tool-result batch, in current input.
		const boundary = generatedCall >= 0 ? savedCount + generatedCall + 1
			: input.type === "retry" || input.type === "continue" ? agentMessages.findLastIndex(message => message.role === "assistant") + 1
			: savedCount;
		return agentMessages.slice(0, boundary).filter(message => (message as { role: string }).role !== "system").length;
	};
	const inputStart = nativeAcp ? nativeInputStart() : 0;
	const requiredBatch = nativeAcp ? nativeAnswerBatch(record.messages, input, appends) : undefined;
	const featureChatKind = agentSessionKind(nativeKind).id;
	const featureNodeExists = (nodeId: string) =>
		stores.chatStore.getChat(chatId)?.tree?.nodes.some((n) => n.id === nodeId) ?? false;
	const featureGetMessages = () => stores.chatStore.getChat(chatId)?.messages ?? record.messages;
	const featureChatTools = Object.assign(
		{},
		...SERVER_FEATURES.map((feature) =>
			feature.chatTools?.({
				chatId,
				kind: featureChatKind,
				nodeExists: featureNodeExists,
				getMessages: featureGetMessages,
			}) ?? {},
		),
	);
	const sideChatStore = featureChatKind === "teach" || featureChatKind === "practice" ? getSideChatStore() : undefined;
	const pendingSideExchanges = sideChatStore ? sideChatStore.readUndeliveredSideExchanges(chatId) : [];
	const pendingSideCounts = pendingSideExchanges.length > 0
		? Object.fromEntries(pendingSideExchanges.map((ex) => [ex.threadId, ex.totalMsgCount]))
		: undefined;
	const featureChatPrompts = SERVER_FEATURES
		.map((feature) => feature.chatPrompt?.({ chatId, kind: featureChatKind }))
		.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
		.map((s) => s.trim());
	const featureChatPrompt = featureChatPrompts.length > 0 ? featureChatPrompts.join("\n\n---\n\n") : undefined;
	const agentOpts: AgentBuildOptions = {
		engine,
		callPurpose,
		...(Object.keys(featureChatTools).length > 0 ? { extraTools: featureChatTools } : {}),
		...(featureChatPrompt ? { extraSystemPrompt: featureChatPrompt } : {}),
		...(nativeAcp ? {
			acpResume: {
				resume: stores.chatStore.getChat(chatId)?.antigravityResume,
				invalidateResume: () => stores.chatStore.saveAntigravityResume(chatId),
				historyHandoff: {
					inputStart, tutoringReplay: true, requiredBatch,
					onReplayRefused: () => requireForegroundTurn(chatId),
				},
				...(assertNativeWork ? {
					authority: guardedAutomatic ? { assertCurrent: assertNativeWork, signal: sessionSignal } : undefined,
					steerAuthority: {
						assertCurrent: assertNativeWork, signal: sessionSignal,
						isAutomatic: (message: AgentMessage) => message.role === "custom" &&
							["probe-handoff", "subagent-steer", "subagent-abort"].includes(message.customType),
					},
					onPromptAuthorityChanged: (guarded: boolean) => { guardedNativeOutput = guarded; },
					onAuthorityLost: (prefix?: readonly AgentMessage[]) => {
						nativeWorkRevoked = true;
						rememberForegroundPrefix(prefix);
						nativeAdmission?.resolve(false);
					},
				} : {}),
			},
			onNativePromptDispatched: (messages) => {
				// Use this write's confirmed source for input delivery only. A
				// delayed receipt must not change the live publication authority.
				nativeInputs?.notePrompt(messages);
				nativeAdmission?.resolve(true);
			},
		} : {}),
		messages: asAgentMessages(agentMessages),
		validateContext: () => {},
		onUsage: collectUsage,
		toolToggles: effective.agent.tools,
		sessionMemory: savedSessionMemory,
		chatId,
		promptSwitches: effective.agent.prompts,
		sessionKind: agentSessionKind(nativeKind),
	};
	// PRACTICE BRANCH (owner design, 2026-10-04): a practice-shaped
	// session (native practice or a practice-shaped plugin kind) builds
	// the practitioner from turn 1 — no prober→teacher split, no
	// plan/question tools; problem + conclude and the practice side-tool registry.
	// buildAgent stays honored (the test seam is uniform across kinds).
	const constructed: TeachingAgent = buildAgent
		? buildAgent({ ...agentOpts, teaching, phase })
		: phase === "architect"
			? createArchitectAgent({
					...agentOpts,
					// Architect chats receive only the Architect prompt + SERVER_FEATURES chatTools for kind "architect".
					...(agentOpts.extraSystemPrompt ? { extraSystemPrompt: agentOpts.extraSystemPrompt } : {}),
					sessionMemory: undefined,
				})
		: phase === "practice"
			? (() => {
					const practiceDefaults = effective.practice;
					const practiceMeta = normalizePracticeMeta(record.practiceMeta, {
						coaching: practiceDefaults.defaultCoaching,
						depth: practiceDefaults.defaultDepth,
						presentation: practiceDefaults.defaultPresentation,
						verifySolutions: practiceDefaults.defaultVerifySolutions,
					});
					const verifierEngine = practiceMeta.verifySolutions ? resolveEngine("auditor") : undefined;
					return createPracticeAgent(
						{
							chatId,
							chatStore: stores.chatStore,
							graphNodes: () => stores.graphStore.readNodes(),
							getPracticeMeta: () => practiceMeta,
							...(verifierEngine
								? {
										verifyProblem: (req, signal) => verifyPracticeProblem(verifierEngine, req, signal),
								  }
								: {}),
							jobs: {
								chatId,
								jobStore: stores.jobStore,
								spawn: (job, input) => void jobRunner.runJob(job.id, input, canUseSession, sessionSignal),
								searchAvailable,
							},
							...(graphToolsEnabled(effective) ? { graph: { chatStore: stores.chatStore, graphStore: stores.graphStore } } : {}),
						},
						agentOpts,
					);
				})()
			: phase === "teach"
			? createTeacherAgent(
					{
						chatId,
						chatStore: stores.chatStore,
						jobStore: stores.jobStore,
						spawn: (job, input) => void jobRunner.runJob(job.id, input, canUseSession, sessionSignal),
						// The registry drop's signal (2026-09-20): no live engine
						// = no research tool in the teacher's registry.
						searchAvailable,
					},
					agentOpts,
				)
			: createProberAgent(
					{
						chatId,
						chatStore: stores.chatStore,
						deliver: (steer) => void deliverJobResult(steer),
						// Fix wave (2026-09-20): the prober carries research + pdf
						// dispatch (owner ruling — phase-omnipresent), so its ctx
						// needs the same job wiring as the teacher's.
						jobStore: stores.jobStore,
						spawn: (job, input) => void jobRunner.runJob(job.id, input, canUseSession, sessionSignal),
						searchAvailable,
						// The map reader (wave 7): the prober reads the learner's
						// knowledge graph through tools when the gate opens —
						// graph master switch AND the agent.graphTools toggle.
						...(graphToolsEnabled(effective) ? { graphStore: stores.graphStore } : {}),
					},
					agentOpts,
				);

	// A test-injected agent gets no usage collector (tests assert the
	// transcript, not the money channel); when it's ours, usage flows through
	// the factory's subscription (wired above via onUsage).
	try {
		// THE TURN AS A BACKGROUND OBJECT (owner ruling, 2026-09-25):
		// runPiTurn executes decoupled from this response — the POST stream
		// is just the FIRST subscriber (a view). A client disconnect can no
		// longer abort the turn; the remote kill is the abort channel, and
		// late views reattach via GET /api/chats/[id]/stream.
		// Wave C (owner correction, 2026-09-26 — steering): register the live
		// agent BEFORE runPiTurn — the loop's start steering-poll drains the
		// queue SYNCHRONOUSLY inside that call, so a later registration would
		// miss it. Registration also steers any pending registry markers into
		// this run: a marker parked behind a just-answered quiz rides THIS
		// run's first LLM call (the native replacement for continuation
		// coalescing). Settlement still cannot beat the flow below: it needs
		// a streamed response, which never happens inside the constructor.
		registerLiveAgent(chatId, constructed, !automaticTurn,
			input.type === "steers" ? new Set(appends.map((message) => message.id)) : undefined,
			canUseSession);
		// Debug recorder run marker (owner, 2026-10-04): correlates the
		// JSONL event stream with the record's turns; no-op unless
		// LH_PROVIDER_EVENTS=1.
		providerEventNote(chatId, "turn", `run start (base: ${agentMessages.length} messages)`);
		let stampedThisTurn: readonly LhMessage[] = [];
		let learnerWriteFailure: AcpLearnerWriteError | undefined;
		const persistLearnerWriteFailure = (): LhMessage[] => {
			if (!learnerWriteFailure) return [];
			const saved = stores.chatStore.getChat(chatId);
			if (!saved || saved.createdAt !== capturedSession.createdAt || saved.kind !== capturedSession.kind) return [];
			const existing = new Set(saved.messages.map(message => message.id));
			const input = learnerWriteFailure.input.filter(message => !existing.has((message as LhMessage).id));
			// This local failure is the learner's own turn, even if the run
			// the input tried to join lost authority. No provider output belongs
			// to it. Ordinary Retry omits just this empty failed response.
			return persistTurn(stores.chatStore, chatId, 0, [...input, learnerWriteFailure.failure], false, writeOptions);
		};
		const settleRevokedNativeWork = (turnMessages: readonly AgentMessage[] = []) => {
			// The initial learner prompt (if any) owns only its completed prefix.
			// No live automatic marker/result, capture, extraction or resume ref
			// belongs to this settlement; accounting is content-free.
			let stamped: readonly LhMessage[] = [];
			try {
				void closeLiveAcpSession(chatId);
				const prefix = turnMessages.slice(0, foregroundNativeCount).filter(message => nativeInputs?.retain(message) ?? true);
				if (prefix.length > persistBaseCount) stamped = persistTurn(stores.chatStore, chatId, persistBaseCount, prefix, false, writeOptions);
				persistLearnerWriteFailure();
				const saved = stores.chatStore.getChat(chatId);
				if (saved && steps.length) stores.chatStore.appendTurnUsage(chatId, {
					id: turnUsageId,
					messageId: stamped.find(message => message.role === "assistant")?.id ?? turnUsageId,
					at: new Date().toISOString(), model: modelId, steps,
				}, writeOptions);
			} catch (error) { console.error(`[chat ${chatId}] native cancellation settlement failed`, error); }
			finally {
				nativeAdmission?.resolve(false);
				releaseOwnership();
				unregisterLiveAgent(chatId);
				const persisted = stores.chatStore.getChat(chatId)?.messages ?? [];
				reconcileUserSteers(chatId, persisted);
				settleSteers(chatId, persisted, true, constructed);
			}
		};
		const handle = runPiTurn({
			agent: constructed,
			...(canUseSession ? { retainMessage: (message: AgentMessage) => retainJobSteer(chatId, message) } : {}),
			...(assertNativeWork ? {
				allowPublish: allowNativePublication,
				localFailureText(error: unknown) {
					if (!(error instanceof AcpLearnerWriteError)) return;
					learnerWriteFailure = error;
					rememberTurnFailure(chatId, error.message);
					return error.message;
				},
			} : {}),
			// The coalescing window seam (COMPACTION LAW, 2026-10-09): tests
			// tighten it via LH_UPDATE_FLUSH_MS; production rides the 100ms
			// default in ui-stream.
			...(process.env.LH_UPDATE_FLUSH_MS ? { updateFlushMs: Number(process.env.LH_UPDATE_FLUSH_MS) } : {}),
			// THE LACAN FIX (2026-10-04): seed the uniquifier with every
			// tool-call id the record already holds — a provider that resets
			// ids per response (DeepSeek) then gets fresh unique ids for this
			// turn's calls at the wire boundary, on the wire, in the record,
			// and in the next turn's context alike.
			usedToolCallIds: new Set(collectToolCallIds(merged)),
			// Stream-level failures are provider/transport internals — masked,
			// like the SDK defaults. Tool-input validation messages never
			// route through here: they ride the error-result path and reach the
			// transcript directly (the retry context the model saw).
			onError: (error) => {
				console.error(`[chat ${chatId}] turn error:`, error);
				return "An error occurred.";
			},
			onSettleError: settlementErrorText,
			onSettleFailure: (error, reportedErrorText) => {
				if (preparation && !preparation.isCurrent()) return;
				if (!allowNativePublication()) { settleRevokedNativeWork(); return; }
				nativeAdmission?.resolve(false);
				let nativeFailures;
				if (nativeAcp) {
					void closeLiveAcpSession(chatId);
					try { stores.chatStore.saveAntigravityResume(chatId); }
					catch (cacheError) { console.error("Could not invalidate Antigravity resume cache", cacheError); }
					nativeFailures = error instanceof NativePoseSettlementError ? error.nativeFailures : markUnsynchronizedNativePose(stores.chatStore, chatId, stampedThisTurn).nativeFailures;
				}
				// POST only acknowledges acceptance; the submitter may attach
				// after this turn has already failed and left the registry.
				rememberTurnFailure(chatId, reportedErrorText ?? settlementErrorText(error), nativeFailures);
				try { settleDismissal(); }
				catch (dismissalError) { console.error(`[chat ${chatId}] parked dismissal failed:`, dismissalError); }
				finally { releaseOwnership(); unregisterLiveAgent(chatId); }
				// The canonical save may have succeeded before later bookkeeping
				// threw. Reconcile against actual durability, never replay input
				// merely because usage/extraction/other settlement work failed.
				const persisted = stores.chatStore.getChat(chatId)?.messages ?? [];
				reconcileUserSteers(chatId, persisted);
				settleSteers(chatId, persisted, true, constructed);
			},
			onFinish: (turnMessages, isAborted) => {
				if (preparation && !preparation.isCurrent()) return;
				if (!allowNativePublication()) { settleRevokedNativeWork(turnMessages); return; }
				nativeAdmission?.resolve(false);
				const admittedMessages = turnMessages.filter((message) => {
					return nativeInputs?.retain(message) ?? true;
				});
				const stamped = persistTurn(stores.chatStore, chatId, persistBaseCount, admittedMessages, isAborted, writeOptions);
				stampedThisTurn = stamped;
				// Side-chat delivery watermark: ack ONLY now that the main turn
				// persisted successfully. Marking earlier (before the run)
				// permanently dropped undelivered exchanges whenever the
				// turn failed or was aborted before producing output.
				if (!isAborted && sideChatStore && pendingSideCounts) {
					try {
						sideChatStore.markSideExchangesDelivered(chatId, pendingSideCounts);
					} catch (markError) {
						console.error(`[chat ${chatId}] side-chat delivery marking failed:`, markError);
					}
				}
				noteSteersDurable(chatId, stores.chatStore.getChat(chatId)?.messages ?? stamped);
				// usage log append (idempotent per turn id) — the stats bar
				// refolds this on the client after the turn settles. The
				// provenance message is the turn's FIRST new assistant message.
				const response = stamped.find((m) => (m as { role?: string }).role === "assistant");
				if (response && steps.length > 0) {
					stores.chatStore.appendTurnUsage(chatId, {
						id: turnUsageId,
						messageId: response.id,
						at: new Date().toISOString(),
						model: modelId,
						steps,
					}, writeOptions);
				}
				// GRAPH GATE (settings-storage wave, 2026-09-19): the write channel —
				// extraction, its auditor — dies with the master switch.
				// PRACTICE (owner, 2026-10-04): practice sessions write nothing —
				// no extraction, no graph, no coverage (v1: the session itself
				// is the deliverable). Expressed as "no record kind" (session/
				// record kinds, stage A): the chat's kind names the coverage
				// ledger it folds into, or none.
				// Resolve the saved record afresh. A missing record never prevents
				// the chat from settling; it just has no extraction admission.
				const settledRecord = stores.chatStore.getChat(chatId);
				if (settledRecord && bindingCurrent(settledRecord) && settledRecord.kind !== "practice" && settledRecord.kind !== "architect") {
					const graph = effectiveSettings().graph;
					if (extractionEnabled(graph)) {
						const canUseRecord = (current: ChatRecord) => bindingCurrent(current) && extractionEnabled(effectiveSettings().graph);
						triggerExtraction({ chatStore: stores.chatStore, coverage: stores.coverage }, extraction, chatId, graph.extractionChunkTokens, canUseRecord, sessionSignal);
					}
				}
				// PARKED DISMISSAL (owner, 2026-10-04): a dismissal that arrived
				// mid-turn was parked by the dismiss route (202); now that
				// persistTurn has landed the turn's messages, apply it against
				// real truth — BEFORE endTurn, so "turn-settled" guarantees a
				// subsequent fetch reads the dismissal already in the record
				// (the same ordering law as persistTurn itself).
				settleDismissal();
				// A warm ACP session is only a cache of the canonical transcript.
				// Publish its verified identity after every durable settlement write
				// and before relinquishing turn ownership.
				let localFailure: LhMessage[] = [];
				try {
					if (nativeAcp) {
						const selection = { modelId: engine.model.id, thinkingLevel: engine.level ?? "off" } as const;
						settleNativeResume(stores.chatStore, chatId, selection, isAborted, stamped);
					}
				} finally {
					// Commit any synchronized prefix before appending input that
					// never reached ACP, so Retry can use the normal delta.
					localFailure = persistLearnerWriteFailure();
				}
				// Any helper activity after the last model call stays pending;
				// settlement never injects it behind the agent's context.
				// LAST: a poller that sees not-in-flight must read an already-persisted
				// record — endTurn only after persistTurn has done its job.
				releaseOwnership();
				// Wave C steer settlement: the live agent is dead (no more
				// followUp handoffs) - reconcile the steer registry against
				// what this run actually persisted (in-run injections
				// resolve; stranded markers return to pending), then let
				// the pump take any stragglers down the idle wake.
				unregisterLiveAgent(chatId);
				settleSteers(chatId, stamped, false, constructed);
				// Composer steers (2026-10-03): delivered ids dropped, stranded
				// ones stay parked for the chat's next run (the registry is the
				// stranding safety net — the agent's undrained copy died above).
				reconcileUserSteers(chatId, [...stamped, ...localFailure]);
				// THE SETTLE KICK (owner round 14): the turn settled — if the
				// projection is now over threshold, the summary starts in the
				// background, INSIDE the learner's reading/answering pause
				// (question/problem poses end runs, so this moment is always a
				// between-runs window). The next turn's ensureCompacted gate
				// awaits whatever this leaves running; a lost engine or a
				// beneath-threshold record is a silent no-op. Skipped under
				// tests (the extraction precedent — scripted chats are
				// fixtures; the service itself is pinned directly).
				if (process.env.NODE_ENV !== "test")
					kickCompaction(() => {
						const fresh = effectiveSettings();
						const spec = resolveConversationSpec(stores.chatStore.getChat(chatId)?.settings, fresh.models.strong);
						if (!spec || spec.provider === ANTIGRAVITY_PROVIDER || !connectionBackgroundAllowed(spec.provider)) return null;
						let kickEngine: PiEngine;
						try { kickEngine = piEngineForSpec(spec, true, undefined, retentionForSlot("strong"), assertSessionDispatch, sessionSignal); } catch { return null; }
						const kickModelId = `${kickEngine.model.provider}:${kickEngine.model.id}`;
						const freshRecord = stores.chatStore.getChat(chatId);
						if (!freshRecord || !bindingCurrent(freshRecord)) return null;
						return {
							chatStore: stores.chatStore,
							engine: kickEngine,
							canStart: () => !chatDeletionReserved(chatId) && !isTurnRunning(chatId) && connectionBackgroundAllowed(spec.provider),
							modelId: kickModelId,
							kind: turnPhaseOf(nativeKind, shape, freshRecord.messages),
							includeReasoning: fresh.compaction.includeReasoning,
							thresholdTokens: effectiveThresholdTokens(
								fresh.compaction?.thresholdTokens,
								catalogContextLimits().get(kickModelId),
							),
							systemPromptTokens: sessionPromptTokens(nativeKind, fresh.agent.prompts, fresh.agent.tools[QUERY_SESSIONS_TOOL] !== false),
						};
					}, chatId);
			},
		});
		// The turn is now a live background object: register it so any view
		// can reattach (GET /api/chats/[id]/stream) or remotely abort it
		// (POST /api/activity/abort, kind "turn"). Registration after the
		// runPiTurn call is race-free: the agent loop only ticks in later
		// microtasks, so settle (and thus unregister) cannot beat us here.
		if (preparation) preparation.handoff(handle);
		else registerTurn(chatId, handle);
		if (!automaticTurn && isTurnRunning(chatId)) clearForegroundTurnRequirement(chatId);
		handedOff = true;
		// CONNECTION DIET B (owner, 2026-10-10 — the parallel-session freeze
		// postmortem): the POST no longer holds the turn's SSE stream open for
		// its whole duration. It acknowledges acceptance and CLOSES; the
		// submitter attaches through GET /api/chats/[id]/stream — the same
		// universal reattach wire a returning visitor uses. The browser's
		// 6-connections-per-origin pool is the scarce resource. A graded
		// submission is the explicit exception: its POST stays open through
		// grading and the canonical save, then closes before teacher output. The
		// turn itself is a server-side process (ruling 2026-09-25) — it never
		// needed this connection, only a view did.
		const stagedAdmission = nativeAdmission?.promise;
		if (stagedAdmission && !(await stagedAdmission)) return Response.json({ error: "Automatic follow-up remains deferred in its queue." }, { status: 403 });
		return Response.json({ ok: true });
	} catch (err) {
		console.error(`[chat ${chatId}] turn failed to start:`, err);
		if (preparation && inputSaved) {
			// The answer and outcome are already durable. Report the later
			// teacher failure through the existing retained stream notice.
			rememberTurnFailure(chatId, "Failed to start the turn");
			return Response.json({ ok: true });
		}
		return Response.json({ error: "Failed to start the turn" }, { status: 500 });
	}
	} catch (err) {
		if (preparation && inputSaved) {
			console.error(`[chat ${chatId}] accepted answer continuation failed:`, err);
			rememberTurnFailure(chatId, "Failed to start the turn");
			return Response.json({ ok: true });
		}
		if (err instanceof ChatInputError) return Response.json({ error: err.message }, { status: 400 });
		if (preparation?.signal.aborted) {
			return Response.json({ error: preparation.signal.reason instanceof Error ? preparation.signal.reason.message : "Question unavailable" }, { status: 409 });
		}
		if (turnClaimed) {
			console.error(`[chat ${chatId}] turn failed to start:`, err);
			return Response.json({ error: "Failed to start the turn" }, { status: 500 });
		}
		throw err;
	} finally {
		if (turnClaimed && !handedOff) {
			try {
				if (!preparation || preparation.isCurrent()) settleDismissal();
			} catch (err) { console.error(`[chat ${chatId}] parked dismissal failed:`, err); }
			finally {
				if (!preparation || preparation.isCurrent()) unregisterLiveAgent(chatId);
				releaseOwnership();
			}
		}
	}
}
