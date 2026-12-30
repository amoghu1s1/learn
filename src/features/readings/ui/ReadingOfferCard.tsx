"use client";

import { useState } from "react";
import type { ToolPartRenderProps } from "../../client-types.ts";
import { apiFetch } from "@/client/api";
import { useOptionalChatActions } from "@/components/chat/ChatSessionContext";
import { useRouter } from "@/components/navigation";
import { Button } from "@/components/ui/button";
import { BookOpenIcon, ExternalLinkIcon, Loader2Icon } from "@/components/icons";
import { cn } from "@/lib/utils";
import {
	READING_KIND_LABEL,
	type ReadingKind,
	type ReadingRecord,
	type SuggestReadingInput,
	type SuggestReadingOfferPayload,
} from "../contract.ts";
import {
	notifyReadingsChanged,
	readingKindBadgeClass,
	requestOpenReadingInPanel,
} from "./reading-events.ts";

function extractOffer(
	input: unknown,
	output: unknown,
	fallbackChatId: string,
): {
	kind: Exclude<ReadingKind, "node">;
	title: string;
	why: string;
	chatId: string;
	planNodeId: string | null;
	passage: string | null;
} | null {
	if (output && typeof output === "object") {
		const raw = "details" in output ? (output as { details?: unknown }).details : output;
		if (raw && typeof raw === "object") {
			const obj = raw as Partial<SuggestReadingOfferPayload>;
			if (obj.offered === true && obj.kind && obj.title) {
				return {
					kind: obj.kind,
					title: obj.title,
					why: obj.why ?? "",
					chatId: obj.chatId ?? fallbackChatId,
					planNodeId: obj.planNodeId ?? null,
					passage: obj.passage ?? null,
				};
			}
		}
	}

	if (input && typeof input === "object") {
		const raw = input as Partial<SuggestReadingInput>;
		if (raw.kind && raw.title) {
			return {
				kind: raw.kind,
				title: raw.title,
				why: raw.why ?? "",
				chatId: fallbackChatId,
				planNodeId: raw.planNodeId ?? null,
				passage: raw.passage ?? null,
			};
		}
	}

	return null;
}

/**
 * Consent-gated inline transcript card for `suggest_reading`.
 * NEVER triggers generation automatically — only POSTs to /api/readings when
 * the learner explicitly clicks "Generate reading".
 */
export function ReadingOfferCard({ chatId, state, input, output, errorText }: ToolPartRenderProps) {
	const router = useRouter();
	const chatActions = useOptionalChatActions();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [generatedId, setGeneratedId] = useState<string | null>(null);

	if (state === "output-error") {
		return errorText ? (
			<div
				data-testid="reading-offer-error"
				className="my-2 rounded-lg border border-border bg-card px-3.5 py-2.5 font-ui text-xs text-muted-foreground"
			>
				{errorText}
			</div>
		) : null;
	}

	const offer = extractOffer(input, output, chatId);
	if (!offer) return null;

	const openReading = (readingId: string) => {
		requestOpenReadingInPanel(readingId);
		if (chatActions?.openRightTab) {
			chatActions.openRightTab("readings", { focus: false });
		} else {
			router.push(`/readings/${encodeURIComponent(readingId)}`);
		}
	};

	const handleGenerate = async () => {
		setBusy(true);
		setError(null);
		try {
			const res = await apiFetch<{ reading: ReadingRecord }>("/api/readings?async=true", {
				method: "POST",
				body: JSON.stringify({
					kind: offer.kind,
					title: offer.title,
					chatId: offer.chatId,
					...(offer.planNodeId ? { planNodeId: offer.planNodeId } : {}),
					...(offer.passage ? { passage: offer.passage } : {}),
				}),
			});
			setGeneratedId(res.reading.id);
			notifyReadingsChanged(res.reading);
			openReading(res.reading.id);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not start reading generation.");
		} finally {
			setBusy(false);
		}
	};

	return (
		<div
			data-testid="reading-offer-card"
			className="my-2 flex flex-col gap-2 rounded-lg border border-dashed border-(--lh-border-subtle) bg-card px-4 py-3"
		>
			<div className="flex flex-wrap items-center gap-2">
				<BookOpenIcon className="size-3.5 shrink-0 text-muted-foreground" />
				<span className="font-ui text-xs font-medium text-muted-foreground">Optional reading</span>
				<span
					className={cn(
						"inline-flex items-center rounded-sm border px-1.5 py-0.5 font-ui text-xs font-medium",
						readingKindBadgeClass(offer.kind),
					)}
				>
					{READING_KIND_LABEL[offer.kind]}
				</span>
			</div>

			<div className="font-ui text-sm font-medium text-foreground">{offer.title}</div>
			{offer.why && <p className="font-ui text-xs text-muted-foreground">{offer.why}</p>}

			{offer.passage && (
				<blockquote className="border-l-2 border-border pl-3 font-ui text-xs italic text-muted-foreground">
					{offer.passage}
				</blockquote>
			)}

			<div className="flex flex-wrap items-center gap-2 pt-1">
				{generatedId ? (
					<>
						<Button type="button" variant="default" size="xs" onClick={() => openReading(generatedId)}>
							<BookOpenIcon className="size-3" />
							Open reading
						</Button>
						<Button
							type="button"
							variant="outline"
							size="xs"
							onClick={() => router.push(`/readings/${encodeURIComponent(generatedId)}`)}
						>
							<ExternalLinkIcon className="size-3" />
							Full page
						</Button>
					</>
				) : (
					<Button
						type="button"
						variant="default"
						size="xs"
						data-testid="reading-offer-accept"
						disabled={busy}
						onClick={() => void handleGenerate()}
					>
						{busy ? <Loader2Icon className="size-3 animate-spin" /> : <BookOpenIcon className="size-3" />}
						{busy ? "Starting…" : "Generate reading"}
					</Button>
				)}
				<span className="font-ui text-xs text-muted-foreground">
					Not generated until you click · not mastery evidence
				</span>
			</div>

			{error && (
				<p role="alert" className="font-ui text-xs text-error">
					{error}
				</p>
			)}
		</div>
	);
}
