"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { ImageContent } from "@earendil-works/pi-ai";
import { HostMarkdown } from "@/components/host-markdown";
import { ThinkingBlock } from "@/components/thinking-block";
import { StatusBadge } from "@/components/ui/status-badge";
import {
	readTestResult,
	recordedTestResult,
	type CodingRecordedOutcome,
	type CodingTestResult,
} from "@/src/features/coding-questions/test-result";
import { mountAnswered } from "./editor";
import { hasTestOutput, testResultBadge } from "./result-view";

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

/** Expandable stdout/stderr/message disclosure matching the native quiz disclosure style. */
export function CodingTestOutput({ result }: { result: CodingTestResult }) {
	const [open, setOpen] = useState(false);
	const bodyId = useId();
	if (!hasTestOutput(result)) return null;
	return (
		<div className="lh-coding-test-result" data-test-status={result.status}>
			<div className="lh-coding-disclosure lh-coding-test-output">
				<button
					type="button"
					aria-expanded={open}
					aria-controls={bodyId}
					onClick={() => setOpen((prev) => !prev)}
				>
					{open ? "Hide test output" : "Test output"}
				</button>
				{open && (
					<div id={bodyId} className="lh-coding-disclosure__body">
						{result.message && <p>{result.message}</p>}
						{(
							[
								["Stdout", result.stdout, result.stdoutTruncated],
								["Stderr", result.stderr, result.stderrTruncated],
							] as const
						).map(([heading, text, truncated]) => (
							<div key={heading}>
								{text !== "" && (
									<div className="lh-coding-question">
										<div className="lh-coding-question__header">{heading}</div>
										<pre>{text}</pre>
									</div>
								)}
								{truncated && <p>{heading} truncated at 64 KiB.</p>}
							</div>
						))}
					</div>
				)}
			</div>
		</div>
	);
}

/** Expandable model solution rendered through HostMarkdown. */
export function CodingModelSolution({ modelSolution }: { modelSolution?: string }) {
	const [open, setOpen] = useState(false);
	const bodyId = useId();
	if (typeof modelSolution !== "string" || !/\S/.test(modelSolution)) return null;
	return (
		<div className="lh-coding-disclosure lh-coding-model-solution">
			<button
				type="button"
				aria-expanded={open}
				aria-controls={bodyId}
				onClick={() => setOpen((prev) => !prev)}
			>
				{open ? "Hide model solution" : "Model solution"}
			</button>
			{open && (
				<div id={bodyId} className="lh-coding-disclosure__body">
					<HostMarkdown text={modelSolution} />
				</div>
			)}
		</div>
	);
}

/** Read-only CodeMirror view used by answered questions and submitted problems. */
export function ReadOnlyCodeView({ language, code }: { language: string; code: string }) {
	const hostRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const host = hostRef.current;
		if (!host) return;
		const controller = new AbortController();
		const dispose = mountAnswered(host, {
			input: { payload: { language } },
			answer: code,
			signal: controller.signal,
		});
		return () => {
			controller.abort();
			dispose();
		};
	}, [language, code]);
	return <div ref={hostRef} className="min-w-0" />;
}

export interface CodingQuestionAnsweredProps {
	label?: string;
	question: string;
	language: string;
	answer: string;
	modelSolution?: string;
	grading?: CodingRecordedOutcome | CodingTestResult;
	thinking?: string;
	thinkingImages?: readonly Readonly<ImageContent>[];
}

/** Saved/graded coding question card for the session transcript. */
export function CodingQuestionAnswered({
	label = "Coding question",
	question,
	language,
	answer,
	modelSolution,
	grading,
	thinking,
	thinkingImages,
}: CodingQuestionAnsweredProps) {
	const result = grading !== undefined ? normalizeOutcome(grading) : undefined;
	return (
		<div data-testid="coding-question-answered" className="rounded-2xl border bg-card px-4 py-3">
			<div className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
				{label}
				{result && <StatusBadge {...testResultBadge(result)} />}
			</div>
			<div className="lh-coding-prompt">
				<HostMarkdown text={question} />
			</div>
			<ReadOnlyCodeView language={language} code={answer} />
			{(thinking !== undefined || Boolean(thinkingImages?.length)) && (
				<ThinkingBlock
					testId="your-thinking"
					label="YOUR THINKING"
					text={thinking ?? ""}
					images={thinkingImages}
					inCard
				/>
			)}
			{result && <CodingTestOutput result={result} />}
			<CodingModelSolution modelSolution={modelSolution} />
		</div>
	);
}
