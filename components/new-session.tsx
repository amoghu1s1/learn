"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "@/components/navigation";
import { SurfaceRegion, usePageSurfaceBoundary, useSurfaceChromeStyle } from "./page-surfaces";
import { RightPanelRegion, RightPanelRevealButton } from "./right-panel";
import { Conversation, ConversationContent, ConversationEmptyState } from "@/components/ai-elements/conversation";
import { Composer } from "@/components/composer";
import { DictationBar, joinDictation, useDictation } from "@/components/dictation";
import { useFieldCycle } from "@/components/field-cycle";
import { useOptionalInteractionLayers } from "./interaction-layers";
import { isInteractionScopeEligible } from "./input-focus";
import { SidebarToggle } from "@/components/sidebar";
import { SetupDialog } from "@/components/setup-dialog";
import { useModelSetup, selectedModelUnavailable, openModelPicker, ZeroKeysPill } from "@/components/setup-cta";
import { StatsBar } from "@/components/stats-bar";
import { ChainTableOverlay } from "@/components/chain-table.tsx";
import { ComposerActions, NodePickerControl } from "@/components/composer-actions";
import { OPENING_PROMPT_FAILURE } from "@/components/opening-prompt";
import { SessionStarter } from "@/components/start-session";
import type { CaptureClipboardSubmission } from "./submission-adapters";
import { PracticeDraftDials } from "@/components/practice-toolbar";
import {
	DEFAULT_PRACTICE_META,
	normalizeMistakeIds,
	normalizePracticeMeta,
	type ChatKind,
	type ChatSettings,
	type GraphSnapshot,
	type PracticeSessionMeta,
	type PracticeSettings,
} from "@/src/core";
import { graphPicksFor } from "@/components/session-kind-catalog";

/** The draft's pick set (owner round 10): the SAME shape the home pick
 *  bar lifts — resolved nodes as the learner SAW them at pick time. */
export type DraftPick = { id: string; name: string; statement: string };

/**
 * The sessionless draft view at /chat/new (owner, 2026-09-13): "+ New
 * session" opens THIS, never a created record — a session comes to exist
 * only when the learner sends the first message, and that message becomes
 * the session's title (the exact create-then-redirect contract the home
 * composer established). Visually identical to a fresh chat: same header
 * (title + probe chip), the same empty state, the same composer blob +
 * stats dock. The draft's model control binds the strong slot (the
 * new-session default); the created session is stamped from it
 * server-side (per-session models, owner 2026-09-28).
 */

const DOCK = "mx-auto w-full max-w-[46rem] px-4";

/**
 * Create, safely hand over the full opening draft, then return a short
 * /chat/<id> target. Storage/creation failures leave the caller's draft
 * intact. A per-composer starter reuses an already-created session on an
 * unchanged retry. The server stamps settings at birth; no settings PUT.
 */
export async function startDraftSession(
	text: string,
	fetchLike: typeof fetch,
	mode?: "practice" | "teach" | "architect" | `${string}:${string}`,
	picks?: readonly DraftPick[],
	starter = new SessionStarter(),
	settingsIdentity?: string,
	files: readonly File[] = [],
	signal?: AbortSignal,
	/** Whether the picks ride the create: native practice and teach always;
	 *  a plugin kind only when it offers graph picks (graphPicksFor). */
	graphPicks = mode === "practice" || mode === "teach",
	practice?: Partial<PracticeSessionMeta>,
): Promise<string | null> {
	const t = text.trim();
	if (!t && !files.length) return null;
	// THE PICKS RIDE THE CREATE (owner round 10): a draft seeded from the
	// pick bar creates its session WITH the graph context — the same
	// contract as the home screen's practice send (the marker with
	// [id] name: statement lines, target validation's truth set). Teach
	// takes the same picks (a targeted Teach session from graph nodes);
	// the server writes message[0] either way, and teach stays kind-less
	// on the wire (its default), so only the graphContext is added.
	// A practice-shaped plugin kind that records to the graph takes the same picks.
	const withPicks =
		graphPicks && picks && picks.length > 0 ? { graphContext: { propositions: picks } } : {};
	return starter.start(
		mode && mode !== "teach"
			? {
					title: t,
					kind: mode,
					...withPicks,
					...(mode === "practice" && practice ? { practice } : {}),
				}
			: { title: t, ...withPicks },
		fetchLike,
		settingsIdentity,
		files,
		signal,
	);
}

/** The pure shell (no router) — the render-test seam: the draft view's
 *  visible surface, assembled from the same pieces a fresh chat shows. */
/* FINISH-FIRST SEND + RUN-END FOCUS live in the shell (it owns the
 * dictation instance); the truth of the text stays in the parent, whose
 * send reads a REF mirror — see NewSession below. */
export function DraftShell({
	busy,
	text,
	onChange,
	onSend,
	startError = false,
	setupCta,
	mode = "teach",
	picks = [],
	onOpenPicker,
	onClearPicks,
	practiceMeta,
	onPracticeMetaChange,
	overlay,
	pluginKind,
	graphPicks = (mode === "practice" || mode === "teach") && !pluginKind,
}: {
	busy: boolean;
	text: string;
	onChange: (v: string) => void;
	onSend: (captureImages?: CaptureClipboardSubmission) => void;
	startError?: boolean;
	/** Draft presentation follows the chosen kind's shape. */
	mode?: "teach" | "practice" | "free";
	/** Whether the draft offers knowledge-graph picks: native teach and
	 *  practice, and practice-shaped plugin kinds that record to the graph
	 *  (graphPicksFor). */
	graphPicks?: boolean;
	/** A plugin session kind's draft (stage C, owner C3): titled "New
	 *  <label> session" while available; read-only with the stage-B notice
	 *  while its plugin is disabled or missing. Its shape arrives as `mode`. */
	pluginKind?: { label: string | null; pluginName: string; available: boolean };
	/** The first-run CTA (fix wave chunk B): the same "Set up your models"
	 *  affordance home carries, rendered above the draft shell — passed by
	 *  NewSession, which owns the configured state and the SetupDialog. */
	setupCta?: ReactNode;
	/** THE PICK BAR (owner round 10): the SAME pill the home screen
	 *  carries above its composer — dashed "Pick nodes" when empty,
	 *  count + Clear when picked. The draft screen has
	 *  no graph behind it, so the picker opens the standalone chain-table
	 *  overlay over fetched snapshot data (owned by NewSession). */
	picks?: DraftPick[];
	onOpenPicker?: () => void;
	onClearPicks?: () => void;
	practiceMeta?: PracticeSessionMeta;
	onPracticeMetaChange?: (next: PracticeSessionMeta) => void;
	/** THE PICKER SLOT (owner round 10b): the chain-table overlay hosts
	 *  INSIDE the content column's relative container — the same law as
	 *  the graph view (the overlay fills its column, never the sidebar).
	 *  Passed as a node so the pick state stays in NewSession. */
	overlay?: ReactNode;
}) {
	const controller = useOptionalInteractionLayers();
	const pathname = usePathname();
	const bodyRef = useRef<HTMLDivElement>(null);
	const frameRef = useRef<HTMLDivElement>(null);
	const panelRef = useRef<HTMLElement>(null);
	const surfaceTarget = usePageSurfaceBoundary({ active: pathname === "/chat/new", viewKey: `/chat/new:${mode}`, bodyRef, frameRef, panelRef, panelView: ["draft", mode === "teach" ? "teaching" : mode] });
	const chromeStyle = useSurfaceChromeStyle(surfaceTarget);
	// Voice dictation (STT wave, 2026-09-17): finals append at the end of the
	// draft text (via the parent's onChange — the truth lives there); the
	// strip lives in the stats bar's middle slot.
	// Tab navigates INTO the composer (owner, keyboard round 2026-10-06):
	// the only text field on this surface — the cycle's whole chain.
	const cycleComposer = useCallback((): readonly HTMLElement[] =>
		Array.from(document.querySelectorAll<HTMLElement>('[data-testid="composer"] [data-file-path-input]')),
		[]);
	useFieldCycle(cycleComposer);
	const dictation = useDictation({
		append: (t) => onChange(joinDictation(text, t)),
	});
	// A LIVE dictation keeps the composer sendable ("nothing gets lost"
	// round, owner 2026-10-01): the spoken text is deferred in the run's
	// buffer — Enter must reach the finish-first send, not be gated out by
	// an empty textarea. Nothing said → the send no-ops.
	const canSend = text.trim().length > 0 || dictation.active;
	/* FINISH DICTATION FIRST (owner, 2026-10-01): stop the run, let the
	 * last finals land through onChange, THEN call the parent's send —
	 * which reads its REF mirror, so the post-await timing of React's
	 * re-render cannot eat the dictated tail. */
	const handleSend = (captureImages?: CaptureClipboardSubmission) => {
		if (dictation.active) {
			// Failed transcription stays visible in the dictation bar, with the draft intact.
			void dictation.finish().then(() => onSend(captureImages), () => {});
			return;
		}
		onSend(captureImages);
	};
	/* Run end focuses the composer (owner, 2026-10-01): the hands are on
	 * the keyboard from the stop — falling edge of `active` only. */
	const composerInputRef = useRef<HTMLDivElement>(null);
	const emptyTitle = pluginKind ? (pluginKind.available && pluginKind.label ? `New ${pluginKind.label} session` : "New session") : mode === "practice" ? "New practice session" : "New session";
	const emptyDescription =
		mode === "free" ? undefined
			: mode === "teach" ? "The teacher will open by probing what you already know."
			: graphPicks
				? "Pick nodes from your knowledge graph, describe what you want to practice, or bring your own problem."
				: "Describe what you want to practice, or bring your own problem.";
	const dictationWasActiveRef = useRef(false);
	useEffect(() => {
		if (dictation.active) {
			dictationWasActiveRef.current = true;
		} else if (dictationWasActiveRef.current) {
			dictationWasActiveRef.current = false;
			if (isInteractionScopeEligible(composerInputRef.current, controller)) composerInputRef.current!.focus();
		}
	}, [dictation.active, controller]);
	return (
		/* CHROME-LESS CREATION SURFACE (owner round 11, 2026-10-05): the
		 * drafts join home's register — no TopBar, no title (the serif title
		 * always names a session; a draft has none). Home's proven pattern
		 * verbatim: a drag mask first in the DOM, a floating reopen toggle
		 * (the only pointer-events-auto spot), the empty state carrying the
		 * orientation. The chain picker then owns the column top exactly
		 * like the graph view's — no stacked bars. */
		<div ref={frameRef} data-page-frame="" className="flex h-dvh min-w-0">
			<div data-lh-panel="main" className="relative flex min-w-0 flex-1">
			{/* Window-drag strip — deliberately FIRST in the DOM (the mask
			    law: no-drag subtraction resolves by DOM order, so every
			    carved control later in the tree subtracts correctly). */}
			<div className="lh-drag absolute inset-x-0 top-0 h-13" aria-hidden="true" />
			<div className="flex min-w-0 flex-1 flex-col">
				<div ref={bodyRef} data-page-main-body="" className="relative flex min-h-0 flex-1">
					{/* The pointer-events pattern (953b22b): the sticky wrapper is
					    pointer-events-none so nothing here blocks the empty-state
					    area; the blob and the stats row re-enable it themselves. */}
					<div className="pointer-events-none sticky bottom-0 mt-auto w-full">
						<Conversation className="h-full min-w-0 flex-1" initial="instant">
							<ConversationContent className="min-h-full gap-0 p-0">
								{/* Twig's empty-state scale (serif title + capped description),
								    passed as children: Learn's ConversationEmptyState default
								    title style is shared chrome and stays untouched. */}
								<ConversationEmptyState>
									<div className="space-y-1">
										<h3 className="font-title text-xl tracking-tight text-foreground">{emptyTitle}</h3>
										{emptyDescription && (
											<p className="max-w-sm text-sm text-muted-foreground">{emptyDescription}</p>
										)}
									</div>
								</ConversationEmptyState>
							</ConversationContent>
						</Conversation>
						<div className="h-24 bg-gradient-to-t from-background via-background/85 to-transparent" />
						<div className="bg-background pb-4">
							<div className={DOCK}>
								{mode === "practice" && practiceMeta && onPracticeMetaChange && (
									<PracticeDraftDials
										meta={practiceMeta}
										onChange={onPracticeMetaChange}
										disabled={busy}
									/>
								)}
								{mode === "practice" && practiceMeta?.mistakeIds && practiceMeta.mistakeIds.length > 0 && (
									<p
										data-testid="practice-linked-mistakes-pill"
										className="pointer-events-auto mb-2 inline-flex items-center rounded-full border border-border bg-card px-2.5 py-0.5 font-ui text-xs text-muted-foreground"
									>
										Targeting {practiceMeta.mistakeIds.length} linked mistake{practiceMeta.mistakeIds.length === 1 ? "" : "s"}
									</p>
								)}
								<ComposerActions
									picker={(picks.length > 0 || graphPicks) && (
										<NodePickerControl count={picks.length} onOpen={onOpenPicker} onClear={onClearPicks} />
									)}
									setup={setupCta}
								/>
								{startError && <p role="alert" className="pointer-events-auto mb-2 text-sm text-destructive">{OPENING_PROMPT_FAILURE}</p>}
								{pluginKind && !pluginKind.available ? (
									<p role="status" data-testid="session-kind-unavailable" className="pointer-events-auto rounded-sm border border-border bg-card px-4 py-3 font-ui text-sm text-muted-foreground">
										This kind of session needs the &ldquo;{pluginKind.pluginName}&rdquo; plugin, which is disabled or not installed.
									</p>
								) : (
								<div data-attachment-composer="" className="pointer-events-auto overflow-hidden rounded-2xl border bg-card lh-surface-pop">
									<Composer
										busy={false}
										starting={busy}
										value={text}
										onChange={onChange}
										onSend={handleSend}
										onStop={() => {}}
										canSend={canSend}
										inputRef={composerInputRef}
										autoFocus
										onEscape={dictation.active ? dictation.cancel : undefined}
										// The opening question, same as the graph view's new-session
										// input (owner refinement round, 2026-09-24) — no lesson has
										// started yet, so the composer must not read like one is in
										// flight.
										placeholder={mode === "free" ? "Ask anything…" : mode === "practice" ? "What do you want to practice?" : "What do you want to learn?"}
									/>
								</div>
								)}
								<StatsBar
									dictationSlot={<DictationBar dictation={dictation} disabled={busy} />}
									turns={[]}
								/>
							</div>
						</div>
					</div>
					<SurfaceRegion target={surfaceTarget}>{overlay}</SurfaceRegion>
				</div>
			</div>
			{/* The floating reopen toggle — pointer-events-none except the
			    toggle itself (home's pattern), painted AFTER the overlay's
			    column so nothing of it blocks the canvas area. */}
			<header style={chromeStyle} className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2 px-3 py-2">
				<div className="pointer-events-auto">
					<SidebarToggle />
				</div>
				<RightPanelRevealButton target={surfaceTarget} floating />
			</header>
			</div>
			<RightPanelRegion regionRef={panelRef} />
		</div>
	);
}

/** A plugin kind's draft facts: label and availability, plus its shape and
 *  record while available. */
export interface DraftKind { label: string | null; pluginName: string; available: boolean; shape?: "teaching" | "practice" | "free"; record?: string }
export function NewSession({ initialConfigured, mode = "teach", initialKind }: {
	initialConfigured: boolean;
	mode?: ChatKind;
	/** Plugin kinds: the server's first-paint resolution (page.tsx). */
	initialKind?: DraftKind;
}) {
	const router = useRouter();
	const pluginKind: DraftKind | undefined = undefined;
	const pluginKindId = null;
	const shape = mode === "practice" ? "practice" : "teaching";
	// Teach takes knowledge-graph picks too (Phase 4 polish): a targeted
	// Teach session starts directly from picked nodes, exactly like
	// practice — the picks ride the create as graphContext either way.
	const graphPicks = graphPicksFor(mode) || mode === "teach";
	const [text, setText] = useState("");
	/* The draft MIRROR ("nothing gets lost" round, 2026-10-01): the shell's
	 * finish-first send calls THIS send after the dictation flush — which
	 * landed via setState and may not have re-rendered yet. The send reads
	 * the mirror; every write keeps it current. */
	const textRef = useRef("");
	const applyText = (v: string) => {
		textRef.current = v;
		setText(v);
	};
	const [practiceMeta, setPracticeMeta] = useState<PracticeSessionMeta>(DEFAULT_PRACTICE_META);
	const practiceMetaRef = useRef<PracticeSessionMeta>(DEFAULT_PRACTICE_META);
	const applyPracticeMeta = (next: PracticeSessionMeta) => {
		practiceMetaRef.current = next;
		setPracticeMeta(next);
	};
	useEffect(() => {
		if (mode !== "practice" || typeof window === "undefined") return;
		const ids = new URLSearchParams(window.location.search).get("mistakeIds")?.trim();
		if (!ids) return;
		// Structured linkage rides the create unconditionally — even when the
		// composer already holds draft text (the prompt below stays empty-only).
		const linkedIds = normalizeMistakeIds(ids.split(","));
		if (linkedIds.length > 0) {
			applyPracticeMeta(normalizePracticeMeta({ ...practiceMetaRef.current, mistakeIds: linkedIds }));
		}
		let cancelled = false;
		void fetch(`/api/mistakes/drill-prompt?ids=${encodeURIComponent(ids)}`)
			.then((r) => (r.ok ? (r.json() as Promise<{ prompt?: string }>) : null))
			.then((data) => {
				if (cancelled || !data?.prompt?.trim()) return;
				if (!textRef.current.trim()) applyText(data.prompt);
			})
			.catch(() => {
				/* unreachable mistakes API leaves the draft empty and usable */
			});
		return () => {
			cancelled = true;
		};
	}, [mode]);
	const [busy, setBusy] = useState(false);
	const startingRef = useRef<AbortController | null>(null);
	useLayoutEffect(() => () => startingRef.current?.abort(), []);
	const starterRef = useRef(new SessionStarter());
	const [startError, setStartError] = useState(false);
	// THE PICK BAR (owner round 10): the draft's lifted pick set + the
	// snapshot the standalone chain-table picker reads. Lazy — the graph
	// is fetched on FIRST open only, then reused.
	const [picks, setPicks] = useState<DraftPick[]>([]);
	const picksRef = useRef<DraftPick[]>([]);
	const applyPicks = (next: DraftPick[]) => {
		picksRef.current = next;
		setPicks(next);
	};
	useEffect(() => {
		if (mode !== "practice") return;
		let cancelled = false;
		void fetch("/api/settings")
			.then((r) => (r.ok ? (r.json() as Promise<{ practice?: PracticeSettings }>) : null))
			.then((data) => {
				if (cancelled || !data?.practice) return;
				const p = data.practice;
				// Settings dials must not wipe URL-linked mistakeIds attached above.
				applyPracticeMeta(
					normalizePracticeMeta({
						coaching: p.defaultCoaching,
						depth: p.defaultDepth,
						presentation: p.defaultPresentation,
						verifySolutions: p.defaultVerifySolutions,
						mistakeIds: practiceMetaRef.current.mistakeIds,
					}),
				);
			})
			.catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [mode]);
	const [pickerOpen, setPickerOpen] = useState(false);
	const [snapshot, setSnapshot] = useState<GraphSnapshot | null>(null);
	const openPicker = () => {
		if (snapshot) {
			setPickerOpen(true);
			return;
		}
		void fetch("/api/graph")
			.then((r) => r.json() as Promise<GraphSnapshot>)
			.then((snap) => {
				setSnapshot(snap);
				setPickerOpen(true);
			})
			.catch(() => {
				/* an unreachable graph leaves the draft usable — pickless */
			});
	};

	// First-run gate (model-slots wave, owner 2026-09-20): the send
	// INTERCEPTS into the setup flow while unconfigured — no defaults for
	// 33 providers, chats cannot start. The draft stays in the textarea;
	// Save stores the slots and never sends (owner ruling 2026-10-09) —
	// the learner sends the draft themselves.
	const { catalog, configured, zeroKeys } = useModelSetup(initialConfigured);
	const [setupOpen, setSetupOpen] = useState(false);

	const kindAvailable = true;
	const send = useCallback((captureImages?: CaptureClipboardSubmission) => {
		if (startingRef.current || !kindAvailable) return;
		const draft = textRef.current.trim();
		const files = captureImages?.().files ?? [];
		if (!draft && !files.length) return;
		if (!configured) {
			setSetupOpen(true);
			return;
		}
		// The pre-send KEY guards (owner interlude, no-orphan-chats): guard
		// BEFORE startDraftSession creates the record — a refused first
		// send would otherwise leave an orphan error-shell chat in the
		// sidebar. Zero providers opens connection setup; an unavailable
		// selection with another provider opens the ordinary Strong picker.
		// The server's admission gate remains the belt.
		if (zeroKeys) {
			setSetupOpen(true);
			return;
		}
		const strong = catalog?.slots.strong?.model;
		if (selectedModelUnavailable(catalog, strong ? `${strong.provider}:${strong.id}` : undefined)) {
			openModelPicker();
			return; // The learner replaces it explicitly, then sends again.
		}
		const start = new AbortController();
		startingRef.current = start;
		setBusy(true);
		setStartError(false);
		void startDraftSession(draft, fetch, mode === "teach" ? "teach" : mode === "practice" || pluginKindId ? (pluginKindId ?? "practice") : undefined, graphPicks ? picksRef.current : undefined,
			starterRef.current, JSON.stringify(catalog?.slots.strong), files, start.signal, graphPicks,
			mode === "practice" ? practiceMetaRef.current : undefined)
			.then((target) => {
				start.signal.throwIfAborted();
				if (target) router.push(target);
				else { startingRef.current = null; setBusy(false); }
			})
			.catch(() => {
				startingRef.current = null;
				setBusy(false);
				if (!start.signal.aborted) setStartError(true);
			});
	}, [router, configured, zeroKeys, catalog, mode, pluginKindId, kindAvailable, graphPicks]);

	return (
		<>
			<DraftShell
				busy={busy}
				startError={startError}
				text={text}
				onChange={applyText}
				onSend={send}
				mode={shape === "teaching" ? "teach" : shape}
				graphPicks={graphPicks}
				pluginKind={pluginKind}
				picks={picks}
				onOpenPicker={openPicker}
				onClearPicks={() => applyPicks([])}
				practiceMeta={practiceMeta}
				onPracticeMetaChange={applyPracticeMeta}
				overlay={
					// THE PICKER (owner round 10b): hosted INSIDE the content
					// column — absolute inset-0 resolves to the column's relative
					// container, the same confinement the graph view gives it;
					// never over the sidebar or the traffic lights.
					<ChainTableOverlay
						open={pickerOpen}
						nodes={snapshot?.propositions ?? []}
						chains={snapshot?.chains ?? []}
						sessions={snapshot?.sessions ?? {}}
						fileSources={snapshot?.fileSources ?? {}}
						onClose={() => setPickerOpen(false)}
						selectMode
						controlledSelection={new Set(picks.map((p) => p.id))}
						onSelectionChange={(ids) => {
							const byId = new Map((snapshot?.propositions ?? []).map((n) => [n.id, n]));
							const next: DraftPick[] = [];
							for (const id of ids) {
								const n = byId.get(id);
								if (n) next.push({ id: n.id, name: n.name, statement: n.statement });
							}
							applyPicks(next);
						}}
					/>
				}
				setupCta={
					zeroKeys ? (
						<ZeroKeysPill inline onOpen={() => setSetupOpen(true)} />
					) : (
						!configured && (
							<button
								type="button"
								data-testid="setup-cta"
								onClick={() => setSetupOpen(true)}
								className="rounded-sm border border-border bg-card px-3 py-1.5 font-ui text-xs text-foreground transition-colors hover:border-muted-foreground/50 hover:bg-accent cursor-pointer"
							>
								Set up your models
							</button>
						)
					)
				}
			/>
			{/* First-run setup: the send interception's landing surface — stage
			    1 is the self-contained first-key screen (zero-keys wave). */}
			<SetupDialog
				open={setupOpen}
				onClose={() => setSetupOpen(false)}
				onDone={() => {
					setSetupOpen(false);
					// Save only saves (owner ruling 2026-10-09): the draft
					// waits in the composer; the learner sends it.
				}}
				/>
		</>
	);
}