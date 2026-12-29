export interface CodingDisposable {
	dispose(): void;
}

export interface CodingMarkdownAdapter {
	mountMarkdown(
		container: HTMLElement,
		props: { text: string },
		options: { signal: AbortSignal },
	): CodingDisposable;
}

/** Render the saved prompt through the host Markdown adapter. */
export function mountSavedQuestion(
	container: HTMLElement,
	ui: CodingMarkdownAdapter,
	question: string,
	signal: AbortSignal,
): () => void {
	if (signal.aborted) return () => {};
	const root = container.ownerDocument.createElement("div");
	root.className = "lh-coding-prompt";
	container.append(root);
	let markdown: CodingDisposable | undefined;
	let disposed = false;
	const dispose = () => {
		if (disposed) return;
		disposed = true;
		signal.removeEventListener("abort", dispose);
		try {
			markdown?.dispose();
		} finally {
			root.remove();
		}
	};
	signal.addEventListener("abort", dispose, { once: true });
	try {
		markdown = ui.mountMarkdown(root, { text: question }, { signal });
		if (disposed) markdown.dispose();
	} catch (error) {
		dispose();
		throw error;
	}
	return dispose;
}
