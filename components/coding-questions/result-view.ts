import { mountDisclosure } from "./disclosure.ts";
import {
	recordedTestResult,
	type CodingRecordedOutcome,
	type CodingTestResult,
} from "../../src/features/coding-questions/test-result.ts";

export interface CodingBadgeDescriptor {
	text: string;
	color?: string;
}

export interface CodingBadgeAdapter {
	mountBadge(
		container: HTMLElement,
		props: CodingBadgeDescriptor,
		options: { signal: AbortSignal },
	): { dispose(): void };
}

export function testResultBadge({ status }: CodingTestResult): CodingBadgeDescriptor {
	if (status === "passed") return { text: "Tests passed", color: "var(--lh-success)" };
	if (status === "failed") return { text: "Tests failed", color: "var(--lh-error)" };
	return { text: "Could not run tests" };
}

export function formatTestBadge(outcome: Readonly<CodingRecordedOutcome>): CodingBadgeDescriptor {
	return testResultBadge(recordedTestResult(outcome));
}

/** Check whether a CodingTestResult carries expandable output or message content. */
export function hasTestOutput(result: CodingTestResult): boolean {
	return (
		result.stdout !== "" ||
		result.stderr !== "" ||
		Boolean(result.message) ||
		result.stdoutTruncated ||
		result.stderrTruncated
	);
}

/** Output stays in the provided container; optionally mounts a badge via adapter. */
export function mountTestResult(
	container: HTMLElement,
	ui: CodingBadgeAdapter | undefined,
	result: CodingTestResult,
	signal: AbortSignal,
	legacyBadge?: { headerContainer?: HTMLElement },
): () => void {
	if (signal.aborted) return () => {};
	const document = container.ownerDocument;
	const root = document.createElement("div");
	root.className = "lh-coding-test-result";
	root.dataset.testStatus = result.status;
	const badgeRoot = legacyBadge && ui ? document.createElement("span") : undefined;
	if (badgeRoot) {
		badgeRoot.className = "lh-coding-test-result__badge";
		badgeRoot.dataset.testStatus = result.status;
		(legacyBadge?.headerContainer ?? root).append(badgeRoot);
	}
	container.append(root);
	let badge: { dispose(): void } | undefined;
	let outputCleanup: (() => void) | undefined;
	let disposed = false;
	const dispose = () => {
		if (disposed) return;
		disposed = true;
		signal.removeEventListener("abort", dispose);
		try {
			outputCleanup?.();
		} finally {
			try {
				badge?.dispose();
			} finally {
				badgeRoot?.remove();
				root.remove();
			}
		}
	};
	signal.addEventListener("abort", dispose, { once: true });
	try {
		if (badgeRoot && ui) {
			badge = ui.mountBadge(badgeRoot, testResultBadge(result), { signal });
			if (disposed) {
				badge.dispose();
				return dispose;
			}
		}
		if (hasTestOutput(result)) {
			outputCleanup = mountDisclosure(root, "test-output", "Test output", signal, (body) => {
				if (result.message) {
					const message = document.createElement("p");
					message.textContent = result.message;
					body.append(message);
				}
				for (const [label, text, truncated] of [
					["Stdout", result.stdout, result.stdoutTruncated],
					["Stderr", result.stderr, result.stderrTruncated],
				] as const) {
					if (text !== "") {
						const block = document.createElement("div");
						block.className = "lh-coding-question";
						const heading = document.createElement("div");
						heading.className = "lh-coding-question__header";
						heading.textContent = label;
						const output = document.createElement("pre");
						output.textContent = text;
						block.append(heading, output);
						body.append(block);
					}
					if (truncated) {
						const notice = document.createElement("p");
						notice.textContent = `${label} truncated at 64 KiB.`;
						body.append(notice);
					}
				}
			});
			if (disposed) outputCleanup();
		}
	} catch (error) {
		dispose();
		throw error;
	}
	return dispose;
}
