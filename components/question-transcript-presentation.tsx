"use client";

import type { Ref } from "react";
import { ToolContentResponse } from "@/components/ai-elements/message";
import { useDisclosure } from "@/components/disclosure-store";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { TranscriptChevron, transcriptDisclosureTriggerClass } from "@/components/transcript-entry";
import { cn } from "@/lib/utils";

export const QUESTION_TRANSCRIPT_CARD = "rounded-xl border bg-card text-card-foreground";
export const QUESTION_NEUTRAL_STATUS_COLOR = "var(--muted-foreground)";

/** The posed content stays readable as Markdown, regardless of the outcome. */
export function QuestionTranscriptPrompt({ question, details, questionRef, detailsRef }: {
	question: string;
	details?: string;
	questionRef?: Ref<HTMLDivElement>;
	detailsRef?: Ref<HTMLDivElement>;
}) {
	return <>
		<div ref={questionRef} className="mb-3 font-medium">
			<ToolContentResponse>{question}</ToolContentResponse>
		</div>
		{details && <div ref={detailsRef} className="mb-3 text-sm text-muted-foreground">
			<ToolContentResponse>{details}</ToolContentResponse>
		</div>}
	</>;
}

/** Why and Answer share the same presentation and disclosure setting. */
export function QuestionDisclosure({ label, text }: { label: "Why" | "Answer"; text: string }) {
	const [open, setOpen] = useDisclosure("why");
	return (
		<div className="mt-2" data-testid={label === "Why" ? "tucked-explanation" : "tucked-answer"}>
			<button
				type="button"
				aria-expanded={open}
				onClick={event => {
					setOpen(v => !v);
					blurAfterPointerClick(event);
				}}
				className={cn(transcriptDisclosureTriggerClass, "w-fit font-medium")}
			>
				{open ? `Hide ${label.toLowerCase()}` : label}
				<TranscriptChevron />
			</button>
			{open && (
				// Twig's panel (border, px-3, muted/60). The --lh-prose-*/--font-prose
				// pins keep the markdown at this box's text-sm UI scale: unpinned, .lh-prose's
				// reading tokens (session prose size/leading/spacing, possibly a mono reading
				// font) dwarfed the label and read as monospace, and the label's trailing
				// space at that mismatched size glued "Why:" to the first word (mr-1 gap now).
				<div className="mt-1.5 rounded-lg border border-border/50 bg-muted/60 px-3 py-2 text-sm text-foreground/80 [--font-prose:var(--font-ui)] [--lh-prose-size:var(--text-sm)] [--lh-prose-leading:1.4] [--lh-prose-letter-spacing:normal] [--lh-prose-word-spacing:normal]">
					<span className="mr-1 font-medium text-muted-foreground">{`${label}:`}</span>
					{/* Keep the first paragraph next to its label; later paragraphs remain separate. */}
					<ToolContentResponse className="inline [&>p:first-child]:inline [&>p:first-child]:m-0">{text}</ToolContentResponse>
				</div>
			)}
		</div>
	);
}
