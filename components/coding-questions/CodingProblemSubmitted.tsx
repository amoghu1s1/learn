"use client";

import type { ImageContent } from "@earendil-works/pi-ai";
import { SubmittedImages } from "@/components/submitted-images";
import { ThinkingBlock } from "@/components/thinking-block";
import { StatusBadge } from "@/components/ui/status-badge";
import {
	readTestResult,
	recordedTestResult,
	type CodingRecordedOutcome,
	type CodingTestResult,
} from "@/src/features/coding-questions/test-result";
import { testResultBadge } from "./result-view";
import { CodingTestOutput, ReadOnlyCodeView } from "./CodingQuestionAnswered";

function normalizeOutcome(outcome: CodingRecordedOutcome | CodingTestResult): CodingTestResult {
	const direct = readTestResult(outcome);
	if (direct) return direct;
	if (outcome && typeof outcome === "object" && ("result" in outcome || "error" in outcome)) {
		return recordedTestResult(outcome as CodingRecordedOutcome);
	}
	return {
		status: "error",
		exitCode: null,
		stdout: "",
		stderr: "",
		stdoutTruncated: false,
		stderrTruncated: false,
		message: "Saved test result is unavailable.",
	};
}

export interface CodingProblemSubmittedProps {
	label?: string;
	language: string;
	submission: string;
	processing?: CodingRecordedOutcome | CodingTestResult;
	thinking?: string;
	submissionImages?: readonly Readonly<ImageContent>[];
	thinkingImages?: readonly Readonly<ImageContent>[];
}

/** Submitted coding practice problem card for the session transcript. */
export function CodingProblemSubmitted({
	label = "Coding problem",
	language,
	submission,
	processing,
	thinking = "",
	submissionImages,
	thinkingImages,
}: CodingProblemSubmittedProps) {
	const result = processing !== undefined ? normalizeOutcome(processing) : undefined;
	return (
		<div data-testid="coding-problem-submitted" className="rounded-2xl border bg-card px-4 py-3">
			<div className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
				{label}
				{result && <StatusBadge {...testResultBadge(result)} />}
			</div>
			<ReadOnlyCodeView language={language} code={submission} />
			<SubmittedImages images={submissionImages} />
			{(thinking !== "" || Boolean(thinkingImages?.length)) && (
				<ThinkingBlock label="YOUR THINKING" text={thinking} images={thinkingImages} inCard />
			)}
			{result && <CodingTestOutput result={result} />}
		</div>
	);
}
