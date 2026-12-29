"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { HostMarkdown } from "@/components/host-markdown";
import { PathInput } from "@/components/path-input";
import { QuestionDockBar } from "@/components/question-dock";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { isReady, type CodingQuestionPayload } from "@/src/features/coding-questions/contract";
import { readTestResult, type CodingTestResult } from "@/src/features/coding-questions/test-result";
import { mountAnswerEditor, type CodeAnswerState, type CodeEditorHandle } from "./editor";
import { testResultBadge } from "./result-view";
import { CodingTestOutput } from "./CodingQuestionAnswered";

export interface CodingQuestionDockSubmission {
	answer: string;
	thinking?: string;
	testResult?: CodingTestResult;
}

export interface CodingQuestionDockProps {
	questionId: string;
	question: string;
	payload: CodingQuestionPayload;
	label?: string;
	questionType?: "predict" | "check";
	showThinking?: boolean;
	initialCode?: string;
	initialThinking?: string;
	expanded?: boolean;
	onExpand?: () => void;
	disabled?: boolean;
	/** When true, posts to /api/coding-questions/run on submit and attaches testResult. */
	runTestsOnSubmit?: boolean;
	onSubmit: (submission: CodingQuestionDockSubmission) => void | Promise<void>;
	onDismiss?: () => void;
}

async function runCodingTestsRequest(
	questionId: string,
	answer: string,
	tests: CodingQuestionPayload["tests"],
	signal?: AbortSignal,
): Promise<CodingTestResult> {
	const response = await fetch("/api/coding-questions/run", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ questionId, answer, tests }),
		signal,
	});
	const body: unknown = await response.json().catch(() => null);
	if (!response.ok) {
		const message =
			body && typeof body === "object" && "error" in body && typeof (body as { error: unknown }).error === "string"
				? (body as { error: string }).error
				: `Test runner request failed (${response.status}).`;
		return {
			status: "error",
			exitCode: null,
			stdout: "",
			stderr: "",
			stdoutTruncated: false,
			stderrTruncated: false,
			message,
		};
	}
	return (
		readTestResult(body) ?? {
			status: "error",
			exitCode: null,
			stdout: "",
			stderr: "",
			stdoutTruncated: false,
			stderrTruncated: false,
			message: "Test runner returned an unexpected response.",
		}
	);
}

/** Active coding question dock wrapping the CodeMirror 6 editor and optional thinking field. */
export function CodingQuestionDock({
	questionId,
	question,
	payload,
	label = "Coding question",
	questionType,
	showThinking = true,
	initialCode,
	initialThinking = "",
	expanded = true,
	onExpand,
	disabled = false,
	runTestsOnSubmit = false,
	onSubmit,
	onDismiss,
}: CodingQuestionDockProps) {
	const editorHostRef = useRef<HTMLDivElement>(null);
	const handleRef = useRef<CodeEditorHandle | null>(null);
	const thinkingRef = useRef<HTMLDivElement>(null);
	const answerRef = useRef<CodeAnswerState>(
		initialCode !== undefined
			? { status: isReady(initialCode) ? "ready" : "unready", value: initialCode }
			: { status: "empty" },
	);
	const [answerReady, setAnswerReady] = useState(
		answerRef.current.status === "ready" || isReady(payload.starterCode ?? ""),
	);
	const [thinking, setThinking] = useState(initialThinking);
	const [submitting, setSubmitting] = useState(false);
	const [testing, setTesting] = useState(false);
	const [previewResult, setPreviewResult] = useState<CodingTestResult | null>(null);
	const statusId = useId();
	const active = expanded && !disabled && !submitting;

	useEffect(() => {
		const host = editorHostRef.current;
		if (!host) return;
		const controller = new AbortController();
		const handle = mountAnswerEditor(host, {
			input: { payload },
			answer: answerRef.current,
			active,
			signal: controller.signal,
			onChange(next) {
				answerRef.current = next;
				setAnswerReady(next.status === "ready");
			},
		});
		handleRef.current = handle;
		return () => {
			handleRef.current = null;
			controller.abort();
			handle.dispose();
		};
	}, [questionId, payload.language, payload.starterCode]);

	useEffect(() => {
		handleRef.current?.update({ answer: answerRef.current, active });
	}, [active]);

	const handleRunTests = useCallback(async () => {
		const current = answerRef.current;
		if (current.status !== "ready" || testing || submitting || disabled) return;
		setTesting(true);
		try {
			const result = await runCodingTestsRequest(questionId, current.value, payload.tests);
			setPreviewResult(result);
		} finally {
			setTesting(false);
		}
	}, [questionId, payload.tests, testing, submitting, disabled]);

	const handleSubmit = useCallback(async () => {
		const current = answerRef.current;
		if (current.status !== "ready" || submitting || disabled) return;
		setSubmitting(true);
		try {
			let testResult: CodingTestResult | undefined;
			if (runTestsOnSubmit) {
				testResult = await runCodingTestsRequest(questionId, current.value, payload.tests);
				setPreviewResult(testResult);
			}
			await onSubmit({
				answer: current.value,
				...(showThinking ? { thinking } : {}),
				...(testResult ? { testResult } : {}),
			});
		} finally {
			setSubmitting(false);
		}
	}, [questionId, payload.tests, runTestsOnSubmit, showThinking, thinking, submitting, disabled, onSubmit]);

	const handleEditorKeyDown = useCallback(
		(event: React.KeyboardEvent<HTMLDivElement>) => {
			if (!active) return;
			if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
				event.preventDefault();
				void handleSubmit();
				return;
			}
			if (event.key === "Tab" && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
				if (handleRef.current?.handleKeyDown("Tab") === "handled") {
					event.preventDefault();
				}
				return;
			}
			if (event.key === "Escape") {
				if (showThinking && thinkingRef.current) {
					event.preventDefault();
					thinkingRef.current.focus();
				} else if (document.activeElement instanceof HTMLElement) {
					document.activeElement.blur();
				}
			}
		},
		[active, handleSubmit, showThinking],
	);

	const heading = questionType === "predict" ? "Prediction" : label;
	const canSubmit = active && answerReady;

	return (
		<div data-testid="coding-question-dock">
			{!expanded && (
				<QuestionDockBar
					toolName="explain"
					question={question}
					toolLabel={label}
					variant={questionType === "check" ? "reveal" : "collapsed"}
					onExpand={() => onExpand?.()}
				/>
			)}
			<div className={expanded ? "dock-variant" : "invisible h-0 overflow-hidden"}>
				<div className="space-y-3 px-4 py-3">
					<div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{heading}</div>
					<div className="lh-coding-prompt">
						<HostMarkdown text={question} />
					</div>
					<div ref={editorHostRef} onKeyDown={handleEditorKeyDown} className="min-w-0" />
					{previewResult && (
						<div id={statusId} className="flex flex-col gap-1">
							<div className="inline-flex items-center gap-2">
								<StatusBadge {...testResultBadge(previewResult)} />
							</div>
							<CodingTestOutput result={previewResult} />
						</div>
					)}
				</div>
				<form
					onSubmit={(event) => {
						event.preventDefault();
						void handleSubmit();
					}}
					className="border-t border-border/60 p-1.5"
				>
					<div
						className={
							showThinking
								? "rounded-[10px] border border-border/70 bg-background/60 transition-colors focus-within:border-primary/50"
								: undefined
						}
					>
						{showThinking && (
							<>
								<div className="px-2.5 pt-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
									Your thinking
								</div>
								<PathInput
									ref={thinkingRef}
									value={thinking}
									onValueChange={setThinking}
									onKeyDown={(event) => {
										if (event.key === "Enter" && !event.altKey && (!event.shiftKey || event.metaKey || event.ctrlKey)) {
											event.preventDefault();
											void handleSubmit();
										}
									}}
									className="field-sizing-content lh-input max-h-48 min-h-10 w-full resize-none bg-transparent px-2.5 py-2 outline-none placeholder:text-muted-foreground/70"
									placeholder="Your thinking"
								/>
							</>
						)}
						<div className="flex items-center justify-between gap-2 p-1">
							<span aria-hidden className="pl-1.5 text-xs text-muted-foreground">
								⌘/Ctrl+↵ submits
							</span>
							<div className="ml-auto flex items-center gap-2">
								{onDismiss && (
									<Button type="button" variant="ghost" disabled={submitting || disabled} onClick={onDismiss}>
										Dismiss
									</Button>
								)}
								<Button
									type="button"
									variant="outline"
									disabled={!canSubmit || testing}
									onClick={() => void handleRunTests()}
								>
									{testing ? "Running…" : "Run tests"}
								</Button>
								<Button type="submit" disabled={!canSubmit} className="h-9 rounded-[6px] px-3.5 text-sm font-medium">
									{submitting ? "Submitting…" : "Submit answer"}
								</Button>
							</div>
						</div>
					</div>
				</form>
			</div>
		</div>
	);
}
