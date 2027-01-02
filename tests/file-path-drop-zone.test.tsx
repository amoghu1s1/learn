import React, { act } from "react";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import { parseHTML } from "linkedom";
import { FilePathDropZone } from "../components/file-path-drop-zone.tsx";
import { useDictationTarget } from "../components/dictation.tsx";
import { PathInput } from "../components/path-input.tsx";
import { readPathInput, restorePathSelection } from "../components/path-input-dom.ts";
import { quoteFilePath } from "../src/core/file-paths.ts";

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => { await cleanup?.(); cleanup = undefined; });

async function fixture({
	claimed = true,
	onContentRoot,
	upload = async (files: File[]) => files.map((file, i) => `/data/attachments/id${i}/${file.name}`),
}: {
	claimed?: boolean;
	onContentRoot?: (element: HTMLElement | null) => void;
	upload?: (files: File[]) => Promise<string[]>;
} = {}) {
	const { window: win, document: doc } = parseHTML("<html><body><div id='root'></div></body></html>");
	let active: Element = doc.body;
	Object.defineProperty(doc, "activeElement", { get: () => active });
	const selection = {
		anchorNode: null as Node | null, anchorOffset: 0, focusNode: null as Node | null, focusOffset: 0,
		setBaseAndExtent(anchorNode: Node, anchorOffset: number, focusNode: Node, focusOffset: number) {
			Object.assign(this, { anchorNode, anchorOffset, focusNode, focusOffset });
		},
	};
	Object.assign(doc, { getSelection: () => selection, oninput: null });
	win.HTMLElement.prototype.focus = function () { active = this; };
	const uploads: File[][] = [];
	const appends: string[] = [];
	let submits = 0;
	let value = "readthis";
	const previous = new Map<string, PropertyDescriptor | undefined>();
	for (const [name, next] of Object.entries({
		React, window: win, document: doc, Node: win.Node, HTMLElement: win.HTMLElement, Element: win.Element,
		Event: win.Event, CustomEvent: win.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true,
		fetch: async (url: string | URL | Request, init?: RequestInit) => {
			assert.equal(String(url), "/api/attachments");
			assert.equal(init?.method, "POST");
			const form = init?.body as FormData;
			const files = form.getAll("files").filter((entry): entry is File => entry instanceof File);
			uploads.push(files);
			const paths = await upload(files);
			return Response.json({ paths });
		},
	})) {
		previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
		Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: next });
	}
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(doc.getElementById("root")!);
	function Harness() {
		useDictationTarget((text) => appends.push(text), claimed);
		return <>
			<aside data-testid="sidebar">Sidebar</aside>
			<FilePathDropZone onContentRoot={onContentRoot}>
				<form onSubmit={(event) => { event.preventDefault(); submits++; }}>
					<PathInput data-testid="editor" value={value} onValueChange={(next) => { value = next; draw(); }} />
					<button type="button" data-testid="elsewhere">Elsewhere</button>
					<div data-testid="content">Content away from the input</div>
				</form>
			</FilePathDropZone>
		</>;
	}
	function draw() { root.render(<Harness />); }
	await act(async () => { draw(); });
	cleanup = async () => {
		await act(async () => { root.unmount(); });
		for (const [name, descriptor] of previous) {
			if (descriptor) Object.defineProperty(globalThis, name, descriptor);
			else delete (globalThis as Record<string, unknown>)[name];
		}
	};
	const editor = doc.querySelector<HTMLElement>('[data-testid="editor"]')!;
	function file(name: string) {
		return new File(["synthetic bytes"], name, { type: "application/pdf" });
	}
	function transfer(files: File[], types = ["Files"]) {
		return {
			types,
			files: Object.assign([...files], { item: (index: number) => files[index] ?? null }),
			items: files.map((f) => ({ kind: "file", type: f.type, getAsFile: () => f })),
			dropEffect: "none",
		};
	}
	async function event(type: string, dataTransfer = transfer([]), target: Element = doc.querySelector('[data-testid="content"]')!) {
		const evt = Object.assign(new win.Event(type, { bubbles: true, cancelable: true }), { dataTransfer });
		await act(async () => {
			target.dispatchEvent(evt);
			await Promise.resolve();
			await Promise.resolve();
		});
		return evt;
	}
	return {
		doc, editor, appends, uploads, file, transfer, event,
		get value() { return value; },
		get submits() { return submits; },
		get status() { return doc.querySelector('[role="status"]')?.textContent ?? ""; },
		focusEditor(offset: number) {
			editor.focus();
			restorePathSelection(editor, { anchor: offset, focus: offset });
			doc.dispatchEvent(new win.Event("selectionchange"));
		},
	};
}

test("drop uploads files to /api/attachments and inserts returned paths at the focused editor caret", async () => {
	const f = await fixture({
		upload: async () => ["/data/attachments/a/course notes.pdf", "/data/attachments/b/board.png"],
	});
	f.focusEditor(4);
	const files = [f.file("course notes.pdf"), f.file("board.png")];
	const dropped = await f.event("drop", f.transfer(files));
	assert.equal(dropped.defaultPrevented, true);
	assert.equal(f.uploads.length, 1);
	assert.deepEqual(f.uploads[0]!.map((x) => x.name), ["course notes.pdf", "board.png"]);
	const expected = ["/data/attachments/a/course notes.pdf", "/data/attachments/b/board.png"].map(quoteFilePath).join(" ");
	assert.equal(f.value, `read ${expected} this`);
	assert.equal(readPathInput(f.editor), f.value);
	assert.equal(f.doc.activeElement === f.editor, true);
	assert.deepEqual(f.appends, []);
	assert.equal(f.status, "");
	assert.equal(f.submits, 0);
});

test("unfocused drop appends returned paths to the primary input target", async () => {
	const f = await fixture({ upload: async () => ["/data/attachments/a/notes.pdf"] });
	f.focusEditor(4);
	f.doc.querySelector<HTMLElement>('[data-testid="elsewhere"]')!.focus();
	await f.event("drop", f.transfer([f.file("notes.pdf")]));
	assert.deepEqual(f.appends, [quoteFilePath("/data/attachments/a/notes.pdf")]);
	assert.equal(f.value, "readthis");
});

test("upload errors and empty responses show a dismissible notice without mutating the draft", async () => {
	const f = await fixture({ upload: async () => { throw new Error("Upload failed (413)"); } });
	await f.event("drop", f.transfer([f.file("big.pdf")]));
	assert.match(f.status, /Upload failed/);
	assert.equal(f.value, "readthis");
	await act(async () => { f.doc.querySelector<HTMLElement>('[aria-label="Dismiss attachment notice"]')!.click(); });
	assert.equal(f.status, "");
});

test("a dropped directory explains folders can't be dropped in the browser instead of 'No files were dropped'", async () => {
	const f = await fixture();
	const transfer = f.transfer([]);
	(transfer as { items: unknown }).items = [{
		kind: "file",
		type: "",
		getAsFile: () => null,
		webkitGetAsEntry: () => ({ isDirectory: true, isFile: false, name: "course", fullPath: "/course" }),
	}];
	await f.event("drop", transfer);
	assert.match(f.status, /Folders can't be dropped in the browser — use the paperclip → Reference folder, or paste the folder's absolute path\./);
	assert.equal(f.uploads.length, 0);
	assert.deepEqual(f.appends, []);
	assert.equal(f.value, "readthis");
});

test("non-file drags stay native; sidebar file drops prevent navigation without uploading", async () => {
	const f = await fixture();
	const plain = f.transfer([], ["text/plain"]);
	for (const type of ["dragenter", "dragover", "drop"]) {
		assert.equal((await f.event(type, plain)).defaultPrevented, false);
	}
	const sidebar = f.doc.querySelector('[data-testid="sidebar"]')!;
	assert.equal((await f.event("drop", f.transfer([f.file("notes.pdf")]), sidebar)).defaultPrevented, true);
	assert.equal(f.uploads.length, 0);
	assert.deepEqual(f.appends, []);
});

test("nested enter/leave depth keeps the drop indicator until the zone is left", async () => {
	const f = await fixture();
	const transfer = f.transfer([f.file("notes.pdf")]);
	await f.event("dragenter", transfer);
	await f.event("dragenter", transfer);
	assert.match(f.doc.querySelector('[data-testid="file-path-drop-indicator"]')!.textContent!, /Drop to attach files/);
	await f.event("dragleave", transfer);
	assert.ok(f.doc.querySelector('[data-testid="file-path-drop-indicator"]'));
	await f.event("dragleave", transfer);
	assert.equal(f.doc.querySelector('[data-testid="file-path-drop-indicator"]') === null, true);
});

test("the host content root reports the real main column and clears on unmount", async () => {
	const seen: (HTMLElement | null)[] = [];
	const f = await fixture({ onContentRoot: (element) => { seen.push(element); } });
	const main = f.doc.querySelector<HTMLElement>("main")!;
	assert.deepEqual(seen, [main]);
	await cleanup!();
	cleanup = undefined;
	assert.deepEqual(seen, [main, null]);
});

test("production AppShell places the sidebar outside its content-only drop zone", () => {
	const source = readFileSync(new URL("../components/sidebar.tsx", import.meta.url), "utf8");
	const shell = source.slice(source.indexOf("export function AppShell("));
	assert.match(shell, /<SessionsSidebar\s*\/>\s*<FilePathDropZone\b[^>]*>\{children\}<\/FilePathDropZone>/);
	assert.doesNotMatch(shell, /<FilePathDropZone\b[^>]*>[\s\S]*<SessionsSidebar/);
});
