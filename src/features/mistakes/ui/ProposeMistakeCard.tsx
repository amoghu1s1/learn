"use client";

import { useEffect, useState } from "react";
import type { ToolPartRenderProps } from "../../client-types.ts";
import { apiFetch } from "@/client/api";
import { MessageResponse } from "@/components/ai-elements/message";
import { Button } from "@/components/ui/button";
import {
	AlertTriangleIcon,
	CheckIcon,
	PencilIcon,
	Undo2Icon,
	XIcon,
} from "@/components/icons";
import { cn } from "@/lib/utils";
import {
	MISTAKE_CAUSES,
	type MistakeCause,
	type MistakeRecord,
	type ProposeMistakeInput,
} from "../contract.ts";
import { causeBadgeClass, notifyMistakesChanged, statusBadgeClass, statusBadgeLabel } from "./mistake-events.ts";

function isMistakeRecord(value: unknown): value is MistakeRecord {
	if (!value || typeof value !== "object") return false;
	const v = value as Record<string, unknown>;
	return (
		typeof v.id === "string" &&
		typeof v.concept === "string" &&
		typeof v.cause === "string" &&
		typeof v.whyHappened === "string" &&
		typeof v.howToAvoid === "string" &&
		typeof v.status === "string"
	);
}

function extractRecord(output: unknown): MistakeRecord | null {
	if (isMistakeRecord(output)) return output;
	if (output && typeof output === "object" && "details" in output) {
		const details = (output as { details?: unknown }).details;
		if (isMistakeRecord(details)) return details;
	}
	return null;
}

function extractRefusal(output: unknown, errorText?: string): string | null {
	if (errorText && errorText.trim()) return errorText.trim();
	if (output && typeof output === "object") {
		const obj = output as Record<string, unknown>;
		if (obj.refused === true && typeof obj.reason === "string" && obj.reason.trim()) {
			return obj.reason.trim();
		}
		if (typeof obj.error === "string" && obj.error.trim()) {
			return obj.error.trim();
		}
	}
	return null;
}

export function ProposeMistakeCard({ state, input, output, errorText }: ToolPartRenderProps) {
	const initialRecord = extractRecord(output);
	const [record, setRecord] = useState<MistakeRecord | null>(initialRecord);
	const [editing, setEditing] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const [draftConcept, setDraftConcept] = useState(initialRecord?.concept ?? "");
	const [draftCause, setDraftCause] = useState<MistakeCause>(initialRecord?.cause ?? "Misconception");
	const [draftSubject, setDraftSubject] = useState(initialRecord?.subject ?? "General");
	const [draftWhy, setDraftWhy] = useState(initialRecord?.whyHappened ?? "");
	const [draftAvoid, setDraftAvoid] = useState(initialRecord?.howToAvoid ?? "");

	useEffect(() => {
		if (!initialRecord) return;
		setRecord((prev) => (prev && prev.id === initialRecord.id ? prev : initialRecord));
	}, [initialRecord?.id]);

	const refusal = extractRefusal(output, errorText);
	if (state === "output-error" || (refusal && !record)) {
		return (
			<div
				data-testid="propose-mistake-refused"
				className="my-2 flex items-start gap-2.5 rounded-lg border border-border bg-card px-3.5 py-2.5 font-ui text-xs text-muted-foreground"
			>
				<AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />
				<span>{refusal ?? "Mistake proposal was skipped for this turn."}</span>
			</div>
		);
	}

	if (!record) {
		const pendingInput = (input ?? {}) as Partial<ProposeMistakeInput>;
		return (
			<div
				data-testid="propose-mistake-loading"
				className="my-2 rounded-lg border border-(--lh-border-subtle) lh-surface-sunken px-4 py-3 font-ui text-xs text-muted-foreground"
			>
				<div className="flex items-center gap-2">
					<AlertTriangleIcon className="size-3.5 text-warning" />
					<span className="font-medium text-foreground">
						{pendingInput.concept ? `Proposing mistake: ${pendingInput.concept}` : "Proposing mistake card…"}
					</span>
				</div>
			</div>
		);
	}

	const beginEdit = () => {
		setDraftConcept(record.concept);
		setDraftCause(record.cause);
		setDraftSubject(record.subject);
		setDraftWhy(record.whyHappened);
		setDraftAvoid(record.howToAvoid);
		setError(null);
		setEditing(true);
	};

	const patchMistake = async (patch: Record<string, unknown>) => {
		setBusy(true);
		setError(null);
		try {
			const res = await apiFetch<{ mistake: MistakeRecord }>(`/api/mistakes/${encodeURIComponent(record.id)}`, {
				method: "PATCH",
				body: JSON.stringify(patch),
			});
			setRecord(res.mistake);
			notifyMistakesChanged(res.mistake);
			return res.mistake;
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not update mistake card.");
			return null;
		} finally {
			setBusy(false);
		}
	};

	const handleRestore = async () => {
		setBusy(true);
		setError(null);
		try {
			if (record.status === "deleted") {
				const res = await apiFetch<{ mistake: MistakeRecord }>(
					`/api/mistakes/${encodeURIComponent(record.id)}/restore`,
					{ method: "POST" },
				);
				setRecord(res.mistake);
				notifyMistakesChanged(res.mistake);
			} else {
				const res = await apiFetch<{ mistake: MistakeRecord }>(
					`/api/mistakes/${encodeURIComponent(record.id)}`,
					{
						method: "PATCH",
						body: JSON.stringify({ status: "pending" }),
					},
				);
				setRecord(res.mistake);
				notifyMistakesChanged(res.mistake);
			}
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not undo mistake change.");
		} finally {
			setBusy(false);
		}
	};

	const handleSaveEdit = async () => {
		if (!draftConcept.trim() || !draftWhy.trim() || !draftAvoid.trim()) {
			setError("Concept, why it happened, and how to avoid are required.");
			return;
		}
		const updated = await patchMistake({
			concept: draftConcept.trim(),
			cause: draftCause,
			subject: draftSubject.trim() || "General",
			whyHappened: draftWhy.trim(),
			howToAvoid: draftAvoid.trim(),
		});
		if (updated) setEditing(false);
	};

	return (
		<div
			data-testid="propose-mistake-card"
			data-mistake-id={record.id}
			data-mistake-status={record.status}
			className="my-2 overflow-hidden rounded-lg border border-(--lh-border-subtle) bg-card lh-surface-pop"
		>
			<div className="flex flex-wrap items-center justify-between gap-2 border-b border-(--lh-border-subtle) px-4 py-2.5">
				<div className="flex min-w-0 flex-wrap items-center gap-2">
					<AlertTriangleIcon className="size-3.5 shrink-0 text-warning" />
					<span className="truncate font-ui text-sm font-medium text-foreground">{record.concept}</span>
					<span
						className={cn(
							"inline-flex items-center rounded-sm border px-1.5 py-0.5 font-ui text-xs font-medium",
							causeBadgeClass(record.cause),
						)}
					>
						{record.cause}
					</span>
					<span className="rounded-sm border border-(--lh-border-subtle) bg-muted px-1.5 py-0.5 font-ui text-xs text-muted-foreground">
						{record.subject}
					</span>
					{record.rung && (
						<span className="rounded-sm border border-(--lh-border-subtle) bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
							{record.rung}
						</span>
					)}
				</div>
				<span
					className={cn(
						"inline-flex items-center rounded-sm border px-1.5 py-0.5 font-ui text-xs",
						statusBadgeClass(record.status),
					)}
				>
					{statusBadgeLabel(record.status)}
				</span>
			</div>

			<div className="space-y-3 px-4 py-3">
				{editing ? (
					<div className="space-y-2.5 font-ui text-xs">
						<div className="grid gap-2 sm:grid-cols-3">
							<label className="space-y-1 sm:col-span-2">
								<span className="text-muted-foreground">Concept</span>
								<input
									type="text"
									value={draftConcept}
									onChange={(e) => setDraftConcept(e.target.value)}
									className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus-visible:border-ring"
								/>
							</label>
							<label className="space-y-1">
								<span className="text-muted-foreground">Subject</span>
								<input
									type="text"
									value={draftSubject}
									onChange={(e) => setDraftSubject(e.target.value)}
									className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus-visible:border-ring"
								/>
							</label>
						</div>
						<label className="block space-y-1">
							<span className="text-muted-foreground">Cause</span>
							<select
								value={draftCause}
								onChange={(e) => setDraftCause(e.target.value as MistakeCause)}
								className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus-visible:border-ring"
							>
								{MISTAKE_CAUSES.map((c) => (
									<option key={c} value={c}>
										{c}
									</option>
								))}
							</select>
						</label>
						<label className="block space-y-1">
							<span className="text-muted-foreground">Why it happened (Markdown/LaTeX supported)</span>
							<textarea
								rows={3}
								value={draftWhy}
								onChange={(e) => setDraftWhy(e.target.value)}
								className="w-full resize-y rounded-md border border-input bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus-visible:border-ring"
							/>
						</label>
						<label className="block space-y-1">
							<span className="text-muted-foreground">How to avoid (cue + action, Markdown/LaTeX supported)</span>
							<textarea
								rows={2}
								value={draftAvoid}
								onChange={(e) => setDraftAvoid(e.target.value)}
								className="w-full resize-y rounded-md border border-input bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus-visible:border-ring"
							/>
						</label>
						<div className="flex items-center justify-end gap-2 pt-1">
							<Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setEditing(false)}>
								Cancel
							</Button>
							<Button type="button" variant="default" size="sm" disabled={busy} onClick={() => void handleSaveEdit()}>
								<CheckIcon className="size-3.5" />
								Save edits
							</Button>
						</div>
					</div>
				) : (
					<>
						<div className="space-y-1">
							<p className="font-ui text-xs font-medium text-muted-foreground">Why it happened</p>
							<div className="text-sm text-foreground">
								<MessageResponse>{record.whyHappened}</MessageResponse>
							</div>
						</div>
						<div className="space-y-1 rounded-md border border-(--lh-border-subtle) lh-surface-sunken px-3 py-2">
							<p className="font-ui text-xs font-medium text-muted-foreground">How to avoid</p>
							<div className="text-sm text-foreground">
								<MessageResponse>{record.howToAvoid}</MessageResponse>
							</div>
						</div>
					</>
				)}

				{error && (
					<p role="alert" className="font-ui text-xs text-destructive">
						{error}
					</p>
				)}
			</div>

			{!editing && (
				<div className="flex flex-wrap items-center justify-between gap-2 border-t border-(--lh-border-subtle) px-4 py-2">
					<div className="flex items-center gap-1.5">
						<Button type="button" variant="ghost" size="xs" disabled={busy} onClick={beginEdit}>
							<PencilIcon className="size-3" />
							Edit
						</Button>
					</div>
					<div className="flex items-center gap-1.5">
						{record.status === "pending" && (
							<>
								<Button
									type="button"
									variant="outline"
									size="xs"
									disabled={busy}
									onClick={() => void patchMistake({ status: "dismissed" })}
								>
									<XIcon className="size-3" />
									Dismiss
								</Button>
								<Button
									type="button"
									variant="default"
									size="xs"
									disabled={busy}
									onClick={() => void patchMistake({ status: "saved" })}
								>
									<CheckIcon className="size-3" />
									Save
								</Button>
							</>
						)}
						{record.status !== "pending" && (
							<Button type="button" variant="outline" size="xs" disabled={busy} onClick={() => void handleRestore()}>
								<Undo2Icon className="size-3" />
								Undo
							</Button>
						)}
					</div>
				</div>
			)}
		</div>
	);
}
