"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/client/api";
import { HostDialog } from "@/components/host-dialog";
import { Button } from "@/components/ui/button";
import { CheckIcon, XIcon } from "@/components/icons";
import { MISTAKE_CAUSES, type MistakeCause, type MistakeRecord } from "../contract.ts";
import {
	notifyMistakesChanged,
	OPEN_LOG_MISTAKE_EVENT,
	type LogMistakePrefill,
} from "./mistake-events.ts";

/**
 * Prefill provenance beyond `LogMistakePrefill`: the shared prefill type has
 * no `sourceMessageId`/`pathNodeId`, so callers (e.g. Side Chat) ride them
 * along at runtime; read them defensively here.
 */
type LogMistakePrefillWithProvenance = LogMistakePrefill & {
	sourceMessageId?: string;
	pathNodeId?: string;
	threadId?: string;
};

function readProvenance(prefill: LogMistakePrefill): {
	sourceMessageId?: string;
	pathNodeId?: string;
	threadId?: string;
} {
	const extra = prefill as LogMistakePrefillWithProvenance;
	return {
		sourceMessageId: typeof extra.sourceMessageId === "string" && extra.sourceMessageId.trim() ? extra.sourceMessageId.trim() : undefined,
		pathNodeId: typeof extra.pathNodeId === "string" && extra.pathNodeId.trim() ? extra.pathNodeId.trim() : undefined,
		threadId: typeof extra.threadId === "string" && extra.threadId.trim() ? extra.threadId.trim() : undefined,
	};
}

/** Append a provenance suffix unless the text already carries it; keeps the
 *  2000-char `problemStatement` cap of POST /api/mistakes. */
function withProvenanceSuffix(
	text: string | null,
	suffix: string,
): string | null {
	if (!suffix) return text;
	if (text && text.includes(suffix)) return text;
	const budget = Math.max(0, 2000 - suffix.length - 2);
	const base = text && text.length > budget ? `${text.slice(0, budget)}…` : text;
	return base ? `${base}\n\n${suffix}` : suffix;
}

export interface LogMistakeDialogProps {
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
	initialPrefill?: LogMistakePrefill;
	onCreated?: (mistake: MistakeRecord) => void;
}

/**
 * Modal for manual mistake logging.
 * Works both controlled (`open`/`onOpenChange`) and globally via the
 * `OPEN_LOG_MISTAKE_EVENT` window event dispatched by `selectionActions`.
 */
export function LogMistakeDialog({
	open: controlledOpen,
	onOpenChange,
	initialPrefill,
	onCreated,
}: LogMistakeDialogProps = {}) {
	const [internalOpen, setInternalOpen] = useState(false);
	const isControlled = controlledOpen !== undefined;
	const open = isControlled ? controlledOpen : internalOpen;

	const [concept, setConcept] = useState(initialPrefill?.concept ?? "");
	const [subject, setSubject] = useState(initialPrefill?.subject ?? "General");
	const [cause, setCause] = useState<MistakeCause>("Misconception");
	const [whyHappened, setWhyHappened] = useState(initialPrefill?.whyHappened ?? "");
	const [howToAvoid, setHowToAvoid] = useState(initialPrefill?.howToAvoid ?? "");
	const [problemStatement, setProblemStatement] = useState(initialPrefill?.problemStatement ?? "");
	const [chatId, setChatId] = useState<string | undefined>(initialPrefill?.chatId);
	const [sourceMessageId, setSourceMessageId] = useState<string | undefined>(() =>
		initialPrefill ? readProvenance(initialPrefill).sourceMessageId : undefined,
	);
	const [pathNodeId, setPathNodeId] = useState<string | undefined>(() =>
		initialPrefill ? readProvenance(initialPrefill).pathNodeId : undefined,
	);
	const [threadId, setThreadId] = useState<string | undefined>(() =>
		initialPrefill ? readProvenance(initialPrefill).threadId : undefined,
	);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const setOpen = (next: boolean) => {
		if (isControlled) onOpenChange?.(next);
		else setInternalOpen(next);
	};

	const applyPrefill = (prefill: LogMistakePrefill) => {
		setConcept(prefill.concept ?? "");
		setSubject(prefill.subject ?? "General");
		setCause("Misconception");
		setWhyHappened(prefill.whyHappened ?? "");
		setHowToAvoid(prefill.howToAvoid ?? "");
		setProblemStatement(prefill.problemStatement ?? "");
		setChatId(prefill.chatId);
		const provenance = readProvenance(prefill);
		setSourceMessageId(provenance.sourceMessageId);
		setPathNodeId(provenance.pathNodeId);
		setThreadId(provenance.threadId);
		setError(null);
	};

	useEffect(() => {
		if (isControlled) return;
		const handler = (event: Event) => {
			const detail = (event as CustomEvent<LogMistakePrefill>).detail ?? {};
			applyPrefill(detail);
			setInternalOpen(true);
		};
		window.addEventListener(OPEN_LOG_MISTAKE_EVENT, handler);
		return () => window.removeEventListener(OPEN_LOG_MISTAKE_EVENT, handler);
	}, [isControlled]);

	useEffect(() => {
		if (open && initialPrefill) {
			applyPrefill(initialPrefill);
		}
	}, [open, initialPrefill]);

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!concept.trim() || !whyHappened.trim() || !howToAvoid.trim()) {
			setError("Concept, why it happened, and how to avoid are required.");
			return;
		}
		setBusy(true);
		setError(null);
		try {
			// POST /api/mistakes supports chatId + pathNodeId but has no
			// sourceMessageId field, so that provenance (and the side-chat
			// thread id) is preserved in the problemStatement reference.
			const provenanceRefs = [
				threadId ? `side chat thread ${threadId}` : null,
				sourceMessageId ? `message ${sourceMessageId}` : null,
				sourceMessageId && chatId
					? `[Jump to message](/chat/${encodeURIComponent(chatId)}?msg=${encodeURIComponent(sourceMessageId)})`
					: null,
			].filter(Boolean);
			const provenanceSuffix =
				provenanceRefs.length > 0 &&
				!(sourceMessageId && problemStatement.includes(sourceMessageId))
					? `Source: ${provenanceRefs.join(" · ")}`
					: "";
			const finalProblemStatement = withProvenanceSuffix(
				problemStatement.trim() || null,
				provenanceSuffix,
			);
			const res = await apiFetch<{ mistake: MistakeRecord }>("/api/mistakes", {
				method: "POST",
				body: JSON.stringify({
					concept: concept.trim(),
					subject: subject.trim() || "General",
					cause,
					whyHappened: whyHappened.trim(),
					howToAvoid: howToAvoid.trim(),
					problemStatement: finalProblemStatement,
					chatId: chatId ?? null,
					pathNodeId: pathNodeId ?? null,
					sourceKind: "manual",
					status: "saved",
				}),
			});
			notifyMistakesChanged(res.mistake);
			onCreated?.(res.mistake);
			applyPrefill({});
			setOpen(false);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not save mistake.");
		} finally {
			setBusy(false);
		}
	};

	return (
		<HostDialog
			open={open}
			onClose={() => setOpen(false)}
			aria-labelledby="log-mistake-dialog-title"
			backdropProps={{
				className: "fixed inset-0 flex items-center justify-center bg-background/75 p-4 backdrop-blur-xs",
			}}
			frame={
				<div
					data-testid="log-mistake-dialog"
					className="lh-surface-dialog lh-enter-pop flex w-full max-w-lg flex-col overflow-hidden rounded-xl border border-(--lh-border-subtle) bg-card"
				/>
			}
		>
			<div className="flex items-center justify-between border-b border-(--lh-border-subtle) px-6 py-4">
				<h2 id="log-mistake-dialog-title" className="font-title text-xl tracking-tight text-foreground">
					Log Mistake
				</h2>
				<Button type="button" variant="ghost" size="icon-xs" aria-label="Close" onClick={() => setOpen(false)}>
					<XIcon className="size-4" />
				</Button>
			</div>

			<form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col font-ui text-xs">
				<div className="space-y-4 px-6 py-5">
					<div className="grid gap-3 sm:grid-cols-3">
						<label className="space-y-1.5 sm:col-span-2">
							<span className="font-medium text-muted-foreground">Concept</span>
							<input
								type="text"
								required
								value={concept}
								onChange={(e) => setConcept(e.target.value)}
								placeholder="e.g. Static friction on an incline"
								className="h-9 w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm text-foreground outline-none transition-[color,border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
							/>
						</label>
						<label className="space-y-1.5">
							<span className="font-medium text-muted-foreground">Subject</span>
							<input
								type="text"
								value={subject}
								onChange={(e) => setSubject(e.target.value)}
								placeholder="General"
								className="h-9 w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm text-foreground outline-none transition-[color,border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
							/>
						</label>
					</div>

					<label className="block space-y-1.5">
						<span className="font-medium text-muted-foreground">Cause</span>
						<select
							value={cause}
							onChange={(e) => setCause(e.target.value as MistakeCause)}
							className="h-9 w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm text-foreground outline-none transition-[color,border-color,box-shadow] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
						>
							{MISTAKE_CAUSES.map((c) => (
								<option key={c} value={c}>
									{c}
								</option>
							))}
						</select>
					</label>

					<label className="block space-y-1.5">
						<span className="font-medium text-muted-foreground">Why it happened (first-person)</span>
						<textarea
							rows={3}
							required
							value={whyHappened}
							onChange={(e) => setWhyHappened(e.target.value)}
							placeholder="I assumed..."
							className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground outline-none transition-[color,border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
						/>
					</label>

					<label className="block space-y-1.5">
						<span className="font-medium text-muted-foreground">How to avoid (cue + action)</span>
						<textarea
							rows={2}
							required
							value={howToAvoid}
							onChange={(e) => setHowToAvoid(e.target.value)}
							placeholder="When I see..., I will..."
							className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground outline-none transition-[color,border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
						/>
					</label>

					<label className="block space-y-1.5">
						<span className="font-medium text-muted-foreground">Problem / context (optional)</span>
						<textarea
							rows={2}
							value={problemStatement}
							onChange={(e) => setProblemStatement(e.target.value)}
							placeholder="Optional excerpt or problem statement"
							className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground outline-none transition-[color,border-color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
						/>
					</label>

					{error && (
						<p role="alert" className="text-xs text-destructive">
							{error}
						</p>
					)}
				</div>

				<div className="lh-surface-sunken flex items-center justify-end gap-2 border-t border-(--lh-border-subtle) px-6 py-3.5">
					<Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setOpen(false)}>
						Cancel
					</Button>
					<Button type="submit" variant="default" size="sm" disabled={busy}>
						<CheckIcon className="size-3.5" />
						Save Mistake
					</Button>
				</div>
			</form>
		</HostDialog>
	);
}
