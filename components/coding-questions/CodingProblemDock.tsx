"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PracticeDock } from "@/components/practice-dock";
import { isReady, type CodingPayload } from "@/src/features/coding-questions/contract";
import { readTestResult, type CodingTestResult } from "@/src/features/coding-questions/test-result";
import { mountSubmissionEditor, type CodeAnswerState, type CodeProblemEditorHandle } from "./editor";

export interface CodingProblemDockSubmission {
	submission: string;
	thinking: string;
	testResult?: CodingTestResult;
}

export interface CodingProblemDockProps {
	problemId: string;
	problemCallId: string;
	statement: string;
	payload: CodingPayload;
	initialCode?: string;
	initialThinking?: string;
	expanded: boolean;
	onExpand: () => void;
	preparing?: boolean;
	compactionRunning?: boolean;
	/** When true, posts to /api/coding-questions/run on submit and attaches testResult. */
	runTestsOnSubmit?: boolean;
	onEscape?: () => void;
	onSubmit: (submission: CodingProblemDockSubmission) => void | Promise<void>;
}

/** Practice-mode coding problem dock wrapping the shared PracticeDock chrome. */
export function CodingProblemDock({
	problemId,
	problemCallId,
	statement,
	payload,
	initialCode,
	initialThinking = "",
	expanded,
	onExpand,
	preparing = false,
	compactionRunning = false,
	runTestsOnSubmit = false,
	onEscape,
	onSubmit,
}: CodingProblemDockProps) {
	const editorHostRef = useRef<HTMLDivElement>(null);
	const handleRef = useRef<CodeProblemEditorHandle | null>(null);
	const submissionRef = useRef<CodeAnswerState>(
		initialCode !== undefined
			? { status: isReady(initialCode) ? "ready" : "unready", value: initialCode }
			: { status: "empty" },
	);
	const [submissionReady, setSubmissionReady] = useState(
		submissionRef.current.status === "ready" || isReady(payload.starterCode ?? ""),
	);
	const [thinking, setThinking] = useState(initialThinking);
	const [submitting, setSubmitting] = useState(false);
	const thinkingRef = useRef(thinking);
	thinkingRef.current = thinking;
	const active = expanded && !preparing && !submitting;

	useEffect(() => {
		const host = editorHostRef.current;
		if (!host) return;
		const controller = new AbortController();
		const handle = mountSubmissionEditor(host, {
			input: { payload },
			submission: submissionRef.current,
			active,
			signal: controller.signal,
			onChange(next) {
				submissionRef.current = next;
				setSubmissionReady(next.status === "ready");
			},
		});
		handleRef.current = handle;
		return () => {
			handleRef.current = null;
			controller.abort();
			handle.dispose();
		};
	}, [problemId, payload.language, payload.starterCode]);

	useEffect(() => {
		handleRef.current?.update({ submission: submissionRef.current, active });
	}, [active]);

	const handleSubmit = useCallback(
		async (captureThinking?: () => string, clearThinking?: (captured: string) => void) => {
			const current = submissionRef.current;
			if (current.status !== "ready" || submitting || preparing || compactionRunning) return;
			const capturedThinking = captureThinking ? captureThinking() : thinkingRef.current;
			setSubmitting(true);
			try {
				let testResult: CodingTestResult | undefined;
				if (runTestsOnSubmit) {
					const response = await fetch("/api/coding-questions/run", {
						method: "POST",
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify({ questionId: problemId, answer: current.value, tests: payload.tests }),
					});
					const body: unknown = await response.json().catch(() => null);
					testResult =
						(response.ok ? readTestResult(body) : null) ?? {
							status: "error",
							exitCode: null,
							stdout: "",
							stderr: "",
							stdoutTruncated: false,
							stderrTruncated: false,
							message: `Test runner request failed (${response.status}).`,
						};
				}
				await onSubmit({
					submission: current.value,
					thinking: capturedThinking,
					...(testResult ? { testResult } : {}),
				});
				if (clearThinking) clearThinking(capturedThinking);
				else setThinking("");
			} finally {
				setSubmitting(false);
			}
		},
		[problemId, payload.tests, runTestsOnSubmit, submitting, preparing, compactionRunning, onSubmit],
	);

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
			}
		},
		[active, handleSubmit],
	);

	return (
		<div data-testid="coding-problem-dock">
			<PracticeDock
				problemCallId={problemCallId}
				input={{ statement }}
				expanded={expanded}
				onExpand={onExpand}
				onSubmit={() => {}}
				preparing={preparing || submitting}
				compactionRunning={compactionRunning}
				onEscape={onEscape}
				customInput={{
					thinking,
					onThinkingChange: setThinking,
					ready: active && submissionReady,
					editor: (
						<div className="px-4 py-2">
							<div ref={editorHostRef} onKeyDown={handleEditorKeyDown} className="min-w-0" />
						</div>
					),
					prepare: (captureThinking, clearThinking) => {
						void handleSubmit(captureThinking, clearThinking);
					},
				}}
			/>
		</div>
	);
}
